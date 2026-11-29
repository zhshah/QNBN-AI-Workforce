// The app's live events, streamed to Microsoft Fabric (server/fabric.js): telemetry every 30 seconds, the AI's detections
// as they change, every mission step, finished missions and conversations, messages and check-ins. Rows carry ids, counts
// and states only: no transcripts, message text, phone numbers or document numbers leave the app.
import path from "node:path";
import { hotelClock, realMinutes } from "./clock.js";
import { config, showcaseOf } from "./config.js";
import { crm, hotelToday } from "./crm.js";
import { designer } from "./designer.js";
import { facility, GRID_KG_CO2 } from "./facility.js";
import { fabric } from "./fabric.js";
import { CHANNELS } from "./guestbooking.js";
import { mailer } from "./mailer.js";
import { RATES } from "./mission-value.js";
import { addDays, reservations } from "./reservations.js";
import { sms } from "./sms.js";
import { readJson, writeQueue } from "./store.js";
import { whatsapp } from "./whatsapp.js";
import { workflows } from "./workflows.js";
import { checkins } from "./checkin.js";
import { DEFAULT_ASSETS } from "./facility-assets.js";
import { fleet } from "./fleet.js";
import { streamValue } from "./value.js";
import { telemetry } from "./telemetry.js";

const KIND = Object.fromEntries(DEFAULT_ASSETS.map((a) => [a.id, a.kind]));

// Facility ticks are 5 seconds apart: one telemetry row per metric every 30 seconds.
const TELEMETRY_EVERY = 6;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
// Staff time a mission would take by hand (the same estimates as the value rules in mission-value.js).
const STAFF_MINUTES = { maintenance: 20, airport_transfer: 30, late_arrival: 25, late_checkout: 15, waitlist_offer: 20, guest_request: 12, it_incident: 25, staff_cover: 45, facility_maintenance: 40, custom: 15, frontier_medical: 60, frontier_group: 150, frontier_occasion: 90 };
// A conversation's AI summary (sentiment, languages, topics) arrives a few seconds after it ends: wait for it this long.
const NOTES_WAIT_MS = 90_000;
// The reservation ledger's daily snapshot: where it got to today, so a restart never streams a reservation twice a day.
const LEDGER_FILE = path.join(import.meta.dirname, "..", "data", "fabric-ledger.json");
const LEDGER_BATCH = 500;
const LEDGER_DAYS = 30;

const tierOf = (guestId) => (guestId ? (crm.get(guestId)?.loyalty?.tier ?? "") : "");
const metricOf = (asset, key) => asset?.metrics.find((m) => m.key === key)?.value ?? null;

function streamFacility() {
  let ticks = 0;
  const detections = new Map();
  facility.on("tick", (v) => {
    for (const d of v.insights) {
      const key = `${d.state}|${d.severity}|${d.mission?.id ?? ""}`;
      if (detections.get(d.id) === key) continue;
      detections.set(d.id, key);
      fabric.write("Detections", { Timestamp: v.at, DetectionId: d.id, AssetId: d.assetId, Category: d.category, Severity: d.severity, State: d.state, Title: d.title, Confidence: d.confidence, ValueQar: d.valueQar, MissionId: d.mission?.id ?? "", Agent: d.agent });
    }
    if (ticks++ % TELEMETRY_EVERY) return;
    const rows = [];
    for (const a of v.assets) {
      for (const m of a.metrics) rows.push({ Timestamp: v.at, AssetId: a.id, Asset: a.name, Kind: a.kind, Zone: a.zone, SystemName: a.system, Metric: m.key, Label: m.label, Value: m.value, Unit: m.unit, State: m.state });
    }
    fabric.write("Telemetry", rows);
    const byId = Object.fromEntries(v.assets.map((a) => [a.id, a]));
    fabric.write("PlantState", {
      Timestamp: v.at,
      OutdoorC: v.weather.outdoorC,
      CoolingLoadPct: v.weather.coolingLoad,
      OccupancyPct: v.occupancy,
      LoadKw: v.energy.loadKw,
      SolarKw: v.energy.solarKw,
      GridKw: v.energy.gridKw,
      ChillerKw: v.energy.chillerKw,
      EvKw: metricOf(byId.ev, "kw"),
      WaterFlowM3h: metricOf(byId["water-roof"], "flow"),
      DieselLitres: byId.diesel?.litres ?? null,
      AutonomyH: byId.diesel?.autonomyH ?? null,
      WifiClients: metricOf(byId.wifi, "clients"),
      CostQarPerHour: metricOf(byId.energy, "cost"),
      Co2KgPerHour: Math.round(v.energy.gridKw * GRID_KG_CO2 * 10) / 10,
      OpenDetections: v.summary.open,
    });
  });
}

function streamMissions() {
  // What has been streamed per mission: its status, each step's status and its CRM records. Missions already there at
  // start are known.
  const seen = new Map();
  const written = (w) => Object.entries(w.crm?.records ?? {}).filter(([, r]) => r?.id).map(([key]) => key);
  const remember = (w) => seen.set(w.id, { status: w.status, steps: new Map(w.steps.map((s) => [s.key, s.status])), final: FINAL.has(w.status), crm: new Set(written(w)) });
  for (const w of workflows.list()) remember(w);
  workflows.on("reset", () => seen.clear());
  workflows.on("workflow", (w) => {
    const before = seen.get(w.id);
    // The mission's Dynamics 365 case and booking: Fabric analytics join to the CRM records on these keys.
    const c = w.crm?.case;
    const keys = { CaseNumber: c?.number ?? "", CaseId: c?.id ?? "", BookingRef: c?.bookingRef ?? "", Queue: c?.routedTo ?? (c?.number ? c.queue : "") };
    const base = { MissionId: w.id, Type: w.type, Label: w.label, Lead: w.lead, Trigger: w.trigger, Status: w.status, StatusText: w.statusText, GuestId: w.guestId ?? "", ...keys };
    const rows = [];
    if (!before || before.status !== w.status) rows.push({ ...base, Timestamp: w.updatedAt, Step: "", StepTitle: "", StepStatus: "", Actor: w.lead });
    for (const s of w.steps) {
      if (before?.steps.get(s.key) === s.status || (!before && s.status === "pending")) continue;
      rows.push({ ...base, Timestamp: s.at ?? w.updatedAt, Step: s.key, StepTitle: s.title, StepStatus: s.status, Actor: s.actor === "booking" ? w.lead : s.actor });
    }
    // Each record written to Dynamics 365 (case registered, task, note, booking update, logged call or email, resolution).
    for (const op of w.crm?.ops ?? []) {
      if (op.state !== "done" || op.external || !w.crm.records?.[op.key]?.id || before?.crm.has(op.key)) continue;
      rows.push({ ...base, Timestamp: op.at ?? w.updatedAt, Step: `crm:${op.key}`, StepTitle: op.title, StepStatus: "done", Actor: op.actor ?? w.lead });
    }
    if (rows.length) fabric.write("MissionEvents", rows);
    if (FINAL.has(w.status) && !before?.final) {
      const actors = new Set([w.lead, ...w.steps.filter((s) => s.status === "done").map((s) => (s.actor === "booking" ? w.lead : s.actor)), ...w.calls.map((c) => c.agent)]);
      const minutes = (Date.parse(w.updatedAt) - Date.parse(w.createdAt)) / 60_000;
      fabric.write("Missions", {
        Timestamp: w.updatedAt,
        MissionId: w.id,
        Type: w.type,
        Label: w.label,
        Title: w.title,
        Lead: w.lead,
        Trigger: w.trigger,
        Status: w.status,
        StartedAt: w.createdAt,
        DurationMin: Math.round(minutes * 10) / 10,
        Steps: w.steps.length,
        Calls: w.calls.length,
        Emails: w.emails.length,
        Agents: [...actors].filter((a) => a && !/[:@]/.test(a)),
        GuestId: w.guestId ?? "",
        GuestTier: tierOf(w.guestId),
        StaffMinutes: w.status === "completed" ? (STAFF_MINUTES[w.type] ?? 15) : 0,
        ...keys,
      });
    }
    remember(w);
  });
}

function streamConversations() {
  const done = new Set(crm.listConversations().filter((c) => c.status !== "live").map((c) => c.id));
  const waiting = new Map();
  const write = (c) => {
    clearTimeout(waiting.get(c.id));
    waiting.delete(c.id);
    if (done.has(c.id)) return;
    done.add(c.id);
    const notes = c.aiNotes;
    fabric.write("Conversations", {
      Timestamp: c.endedAt ?? new Date().toISOString(),
      ConversationId: c.id,
      Channel: c.channel,
      Purpose: c.purpose,
      AgentKey: c.agentKey ?? "concierge",
      Agent: c.agentName ?? "",
      GuestId: c.guestId ?? "",
      GuestTier: tierOf(c.guestId),
      Language: (notes?.languages ?? []).join(", "),
      DurationSec: c.durationSec ?? 0,
      Turns: c.transcript?.length ?? 0,
      Actions: c.actions?.length ?? 0,
      CrmWrites: c.actions?.filter((a) => a.crm).length ?? 0,
      Handoffs: c.actions?.filter((a) => a.handoff).length ?? 0,
      Outcome: c.outcome ?? "",
      Sentiment: notes?.sentiment ?? "",
      Topics: notes?.topics ?? [],
      AiGuest: Boolean(c.aiGuest || c.simulated || c.counterpart?.includes("AI stand-in")),
    });
  };
  crm.on("conversation", (c) => {
    if (c.status !== "completed" || done.has(c.id)) return;
    if (c.aiNotes || (c.transcript?.length ?? 0) <= 1) return write(c);
    if (!waiting.has(c.id)) waiting.set(c.id, setTimeout(() => write(crm.getConversation(c.id) ?? c), NOTES_WAIT_MS).unref());
  });
}

function streamMessages() {
  const sent = new Set();
  const settled = { email: new Set(["sent", "failed", "preview", "simulated"]), chat: new Set(["sent", "delivered", "read", "failed", "preview", "held", "handset", "received", "simulated"]) };
  for (const e of mailer.list()) sent.add(`email:${e.id}`);
  for (const m of whatsapp.list()) sent.add(`whatsapp:${m.id}`);
  for (const m of sms.list()) sent.add(`sms:${m.id}`);
  const write = (channel, m, kind, agentKey, direction) => {
    const key = `${channel}:${m.id}`;
    if (sent.has(key) || !settled[channel === "email" ? "email" : "chat"].has(m.status)) return;
    sent.add(key);
    fabric.write("Messages", { Timestamp: m.sentAt ?? m.createdAt ?? new Date().toISOString(), MessageId: m.id, Channel: channel, Direction: direction, Kind: kind ?? "", AgentKey: agentKey ?? "", GuestId: m.guestId ?? "", Status: m.status });
  };
  mailer.on("email", (e) => write("email", e, e.kind, e.agentKey, "outbound"));
  whatsapp.on("message", (m) => write("whatsapp", m, m.kind, m.agentKey, m.direction === "in" ? "inbound" : "outbound"));
  sms.on("message", (m) => write("sms", m, m.kind, m.agentKey, m.direction === "in" ? "inbound" : "outbound"));
}

function streamAssets() {
  let last = null;
  const write = () => {
    const { rows, source, database } = designer.facilityRegistry();
    const signature = JSON.stringify(rows ?? []);
    if (!rows?.length || signature === last) return;
    last = signature;
    const at = new Date().toISOString();
    fabric.write("Assets", rows.map((a) => ({ Timestamp: at, AssetId: a.id, Name: a.name, Kind: KIND[a.id] ?? "", Zone: a.zone, SystemName: a.system, Spec: a.spec, Sensors: a.sensors, Registry: source === "sql" ? `Azure SQL · ${database ?? ""}` : source })));
  };
  write();
  designer.on("change", write);
}

/** Every change to a guest's booking, as it happens (Bookings): the same stay the GuestBooking table shows in Dynamics 365. */
function streamBookings() {
  const DAY = 86_400_000;
  const extrasOf = (g) => (g.reservations ?? []).filter((r) => r.status !== "cancelled").reduce((s, r) => s + (r.price ?? 0), 0) + (g.booking.modifications ?? []).reduce((s, m) => s + (m.extraTotal ?? 0), 0);
  const stateOf = (g) => {
    const b = g.booking;
    return { ref: b.confirmation, status: b.status, roomType: b.roomType, roomNumber: b.roomNumber ?? "", checkIn: b.checkIn, checkOut: b.checkOut, extras: extrasOf(g) };
  };
  const seen = new Map(crm.list().map((g) => [g.id, stateOf(g)]));
  const eventOf = (before, now) => {
    if (!before || before.ref !== now.ref) return "created";
    if (before.status !== now.status) return { CheckedIn: "checked_in", CheckedOut: "checked_out", NoShow: "no_show", Cancelled: "cancelled" }[now.status] ?? "status_changed";
    if (before.roomType !== now.roomType) return "upgraded";
    if (before.checkOut !== now.checkOut) return "extended";
    if (now.extras > before.extras) return "extras_sold";
    if (before.roomNumber !== now.roomNumber) return "room_assigned";
    return null;
  };
  const write = (g, event) => {
    const b = g.booking;
    const nights = Math.max(1, Math.round((Date.parse(b.checkOut) - Date.parse(b.checkIn)) / DAY));
    fabric.write("Bookings", {
      Timestamp: new Date().toISOString(),
      BookingRef: b.confirmation,
      GuestId: g.id,
      Event: event,
      Status: b.status,
      RoomType: b.roomType,
      RoomNumber: b.roomNumber ?? "",
      CheckIn: `${b.checkIn}T00:00:00Z`,
      CheckOut: `${b.checkOut}T00:00:00Z`,
      Nights: nights,
      Adults: b.adults ?? 1,
      Children: b.children ?? 0,
      Channel: b.selfCheckIn ? "Self check-in" : (b.channel ?? "Direct"),
      RatePlan: b.ratePlan ?? "",
      NightlyRateQar: b.nightlyRate ?? null,
      TotalQar: (b.nightlyRate ?? 0) * nights + extrasOf(g),
      ExtrasQar: extrasOf(g),
      Tier: g.loyalty?.tier ?? "",
      Nationality: g.nationality ?? "",
    });
  };
  crm.on("guest", (g) => {
    if (!g?.booking?.confirmation) return;
    const now = stateOf(g);
    const event = eventOf(seen.get(g.id), now);
    seen.set(g.id, now);
    if (event) write(g, event);
  });
  // A demo reset or a new hotel day re-creates the bookings: each one is streamed as it is now.
  crm.on("reset", () => {
    for (const g of crm.list()) {
      seen.set(g.id, stateOf(g));
      if (g.booking?.confirmation) write(g, "created");
    }
  });
  // Today's bookings at start, once per hotel day, so the Eventhouse always has the current stays.
  let day = null;
  const daily = () => {
    if (day === hotelToday()) return;
    day = hotelToday();
    for (const g of crm.list()) if (g.booking?.confirmation) write(g, "snapshot");
  };
  setTimeout(daily, 30_000).unref();
  setInterval(daily, 10 * 60_000).unref();
}

/**
 * The reservation ledger once per hotel day (Bookings, event "snapshot"): every booking in house, arriving or leaving from
 * today to 30 days ahead, with its status at the time, in batches of 500 a few seconds apart. A showcase day takes a
 * second snapshot just before its window, with every guest checked in.
 */
function streamLedger() {
  const save = writeQueue(LEDGER_FILE, "fabric");
  let running = false;
  const run = async () => {
    if (running || !fabric.has("Bookings")) return;
    running = true;
    try {
      const today = hotelToday();
      const saved = await readJson(LEDGER_FILE);
      // Once taken, the window's snapshot stays the day's (a demo clock moved back does not start them over).
      const show = showcaseOf(today);
      const windowTaken = saved?.day === today && saved.phase === "window";
      const phase = windowTaken || (show && Math.min(realMinutes(), hotelClock.minutes()) >= show.from - 20) ? "window" : "day";
      let done = saved?.day === today && (saved.phase ?? "day") === phase ? (saved.done ?? 0) : 0;
      const rows = reservations.overlapping(today, addDays(today, LEDGER_DAYS), { today, now: hotelClock.minutes() }).sort((a, b) => (a.id < b.id ? -1 : 1));
      while (done < rows.length) {
        const at = new Date().toISOString();
        fabric.write(
          "Bookings",
          rows.slice(done, done + LEDGER_BATCH).map((r) => ({
            Timestamp: at,
            BookingRef: r.confirmation,
            GuestId: r.id,
            Event: "snapshot",
            Status: r.status,
            RoomType: r.roomType,
            RoomNumber: r.roomNumber ?? "",
            CheckIn: `${r.checkIn}T00:00:00Z`,
            CheckOut: `${r.checkOut}T00:00:00Z`,
            Nights: r.nights,
            Adults: r.adults,
            Children: r.children,
            Channel: CHANNELS[r.channel]?.label ?? r.channel,
            RatePlan: r.ratePlan,
            NightlyRateQar: r.nightlyRate,
            TotalQar: r.total,
            ExtrasQar: r.extrasRevenue,
            Tier: r.loyalty.tier,
            Nationality: r.guest.nationality,
          })),
        );
        await fabric.flush();
        done = Math.min(rows.length, done + LEDGER_BATCH);
        await save(JSON.stringify({ day: today, phase, done, total: rows.length }));
        if (done < rows.length) await new Promise((resolve) => setTimeout(resolve, 15_000));
      }
    } finally {
      running = false;
    }
  };
  const tick = () => run().catch((error) => console.error("[fabric] reservation ledger snapshot:", error.message));
  setTimeout(tick, 90_000).unref();
  setInterval(tick, 10 * 60_000).unref();
}

// The systems the agents keep in sync: every call to them is an integration event (AI model calls are not).
const INTEGRATIONS = new Set(["d365-service", "d365-sales", "d365-cc", "d365", "m365", "acs-sms", "acs-whatsapp", "acs-email", "acs-calls", "sql", "fabric-query"]);

/** Every call to Dynamics 365, Microsoft 365, ACS, Azure SQL and Fabric queries (IntegrationEvents). */
function streamIntegration() {
  telemetry.on("call", (c) => {
    if (!INTEGRATIONS.has(c.service) || c.count > 1) return;
    fabric.write("IntegrationEvents", { Timestamp: new Date().toISOString(), Service: c.service, Operation: c.op ?? "", Ok: c.ok, Status: c.status, DurationMs: c.ms, Error: c.error ?? "" });
  });
}

/** Every asset's health and the AI's prediction for it, every 5 minutes (FleetHealth). */
function streamFleet() {
  const write = () => {
    const v = fleet.view();
    fabric.write(
      "FleetHealth",
      v.assets.map((a) => ({ Timestamp: v.at, AssetId: a.id, Asset: a.name, Class: a.classLabel, Zone: a.zone, SystemName: a.system, Metric: a.metric.key, Value: a.metric.value, Unit: a.metric.unit, Health: a.health, RulDays: a.rulDays, FailureProb: a.failureProb, TrendPerDay: a.trendPerDay, State: a.state })),
    );
  };
  setTimeout(write, 20_000).unref();
  setInterval(write, 5 * 60_000).unref();
}

const vendorName = (po) => (typeof po?.vendor === "string" ? po.vendor : (po?.vendor?.name ?? ""));
const FOLIO_CATEGORY = { room: "Room", dining: "Food & beverage", restaurant: "Food & beverage", spa: "Spa", transport: "Transfer", airport_transfer: "Transfer", late_checkout: "Late check-out", no_show: "No-show" };
const FOLIO_AGENT = { late_checkout: "finance", no_show: "finance", transport: "transport", restaurant: "concierge", spa: "concierge", airport_transfer: "concierge" };

/**
 * The guests' folios as they change (FolioPostings): every new charge and payment, the room upgrades and extensions the
 * concierge sold, and the first night of a room the front office agent resold from the waitlist. Charges an agent made
 * (a mission's fee, a booking the AI made) are posted by "AI agent".
 */
function streamPostings() {
  const seen = new Set();
  const post = (key, fields) => {
    if (seen.has(key)) return;
    seen.add(key);
    fabric.write("FolioPostings", { Timestamp: new Date().toISOString(), PostingId: key, Kind: "charge", Method: "", Postings: 1, PostedBy: "AI agent", Agent: "", MissionId: "", BookingRef: "", GuestId: "", RoomType: "", Channel: "", ...fields });
  };
  const itemsOf = (g) => {
    const b = g.booking ?? {};
    const base = { GuestId: g.id, BookingRef: b.confirmation ?? "", RoomType: b.roomType ?? "" };
    const ai = (c) => Boolean(c.workflowId) || ["restaurant", "spa", "airport_transfer"].includes(c.category);
    return [
      ...(g.folio?.charges ?? []).map((c) => [`LIVE-${g.id}-${c.id}`, { ...base, Category: FOLIO_CATEGORY[c.category] ?? "Other", Outlet: c.description?.split(/ [-·] /)[0]?.slice(0, 60) ?? "", AmountQar: c.amount, PostedBy: ai(c) && c.source !== "Designer" ? "AI agent" : "Front desk", Agent: ai(c) && c.source !== "Designer" ? (FOLIO_AGENT[c.category] ?? "concierge") : "", MissionId: c.workflowId ?? "" }]),
      ...(g.folio?.payments ?? []).map((p) => [`LIVE-${g.id}-P-${p.date}-${p.amount}-${String(p.description ?? "").slice(0, 24)}`, { ...base, Kind: "payment", Category: "Payment", Outlet: "Front office", Method: /guarantee/i.test(p.description ?? "") ? "Card guarantee" : "Card", AmountQar: p.amount, PostedBy: p.workflowId ? "AI agent" : "Front desk", Agent: p.workflowId ? "finance" : "", MissionId: p.workflowId ?? "" }]),
      ...(b.modifications ?? []).filter((m) => m.source === "AI agent" && m.extraTotal).map((m) => [`LIVE-${g.id}-${m.id}`, { ...base, Category: /upgrade/i.test(m.type ?? "") ? "Upgrade" : "Room", Outlet: "Rooms", AmountQar: m.extraTotal, Agent: "concierge" }]),
    ];
  };
  const resaleOf = (w) => (w.type === "waitlist_offer" && w.status === "completed" && (w.data?.offer?.rate ?? w.data?.booking?.total) ? [[`LIVE-${w.id}-WL`, { Category: "Room", Outlet: "Rooms", AmountQar: w.data.offer?.rate ?? w.data.booking.total, Agent: "frontoffice", MissionId: w.id, Channel: CHANNELS.ai.label }]] : []);
  // What is there at start (and after a reset, the seeded folios) was there before: only what happens from now on.
  const settle = () => {
    for (const g of crm.list()) for (const [key] of itemsOf(g)) seen.add(key);
  };
  settle();
  for (const w of workflows.list()) for (const [key] of resaleOf(w)) seen.add(key);
  crm.on("reset", settle);
  crm.on("guest", (g) => {
    if (g?.id) for (const [key, fields] of itemsOf(g)) post(key, fields);
  });
  workflows.on("workflow", (w) => {
    for (const [key, fields] of resaleOf(w)) post(key, fields);
  });
}

/** Purchase orders the finance agent raised and the invoices it matched (Procurement), as they are decided. */
function streamProcurement() {
  const seen = new Set();
  const category = (w) => (w.type === "airport_transfer" ? "Guest transport" : w.data?.insight?.action?.kind === "fuel" ? "Fuel" : "Engineering & parts");
  const docsOf = (w) => {
    const po = w.data?.po;
    if (!po?.number) return [];
    const docs = [];
    if (po.approval) {
      const hours = po.draftedAt && po.approval.at ? Math.round(((Date.parse(po.approval.at) - Date.parse(po.draftedAt)) / 3_600_000) * 100) / 100 : null;
      docs.push([`po:${po.number}`, { Kind: "purchase_order", DocumentId: po.number, PoNumber: po.number, InvoiceNumber: "", Supplier: vendorName(po), Category: category(w), AmountQar: po.total, Status: po.approval.rejected ? "rejected" : "approved", Approval: po.approval.by ?? "", HandledBy: "AI agent", Agent: "finance", MissionId: w.id, MatchResult: "", CycleHours: hours }]);
    }
    const inv = w.data?.invoice;
    if (inv?.status) {
      const ok = inv.status === "approved_for_payment";
      docs.push([`inv:${po.number}:${inv.number ?? ""}:${inv.status}`, { Kind: "invoice", DocumentId: `INV-${po.number}`, PoNumber: po.number, InvoiceNumber: inv.number ?? "", Supplier: inv.vendor ?? vendorName(po), Category: category(w), AmountQar: inv.amount ?? po.total, Status: inv.status, Approval: ok ? "Matched to the order" : "Held for the Finance Manager", HandledBy: "AI agent", Agent: "finance", MissionId: w.id, MatchResult: ok ? "Full match" : String(inv.statusText ?? "Exception").slice(0, 80), CycleHours: inv.receivedAt ? Math.round(((Date.now() - Date.parse(inv.receivedAt)) / 3_600_000) * 100) / 100 : null }]);
    }
    return docs;
  };
  for (const w of workflows.list()) for (const [key] of docsOf(w)) seen.add(key);
  workflows.on("workflow", (w) => {
    for (const [key, row] of docsOf(w)) {
      if (seen.has(key)) continue;
      seen.add(key);
      fabric.write("Procurement", { Timestamp: new Date().toISOString(), ...row });
    }
  });
}

/** Ratings guests gave the concierge after their stay (GuestFeedback) and housekeeping jobs the agents arranged (Housekeeping). */
function streamGuestCare() {
  const rated = new Set();
  const feedbackOf = (g) => (g?.requests ?? []).filter((r) => r.category === "feedback");
  const settle = () => {
    for (const g of crm.list()) for (const r of feedbackOf(g)) rated.add(`${g.id}:${r.id}`);
  };
  settle();
  crm.on("reset", settle);
  crm.on("guest", (g) => {
    for (const r of feedbackOf(g)) {
      if (rated.has(`${g.id}:${r.id}`)) continue;
      rated.add(`${g.id}:${r.id}`);
      // Only a score the guest said in numbers is charted (the AI is asked to record "x out of 5" or "x/5").
      const csat = Number(/\b([1-5])\s*(?:\/|out of)\s*5\b/i.exec(r.details ?? "")?.[1]) || null;
      if (!csat) continue;
      const nps = { 5: 9, 4: 8, 3: 6, 2: 4, 1: 2 }[csat];
      const b = g.booking ?? {};
      fabric.write("GuestFeedback", { Timestamp: r.createdAt ?? new Date().toISOString(), FeedbackId: `LIVE-${r.id}`, BookingRef: b.confirmation ?? "", GuestId: g.id, SurveyChannel: "AI phone call", BookingChannel: b.channel ?? "Direct", Nationality: g.nationality ?? "", RoomType: b.roomType ?? "", Tier: g.loyalty?.tier ?? "", Nights: b.checkIn && b.checkOut ? Math.max(1, Math.round((Date.parse(b.checkOut) - Date.parse(b.checkIn)) / 86_400_000)) : null, Csat: csat, Nps: nps, NpsGroup: nps >= 9 ? "Promoter" : nps >= 7 ? "Passive" : "Detractor", Sentiment: csat >= 4 ? "positive" : csat === 3 ? "neutral" : "negative", Themes: [], Recovered: false, MissionId: "" });
    }
  });
  const done = new Set(workflows.list().filter((w) => FINAL.has(w.status)).map((w) => w.id));
  workflows.on("reset", () => done.clear());
  workflows.on("workflow", (w) => {
    if (w.status !== "completed" || done.has(w.id)) return;
    done.add(w.id);
    const housekeeping = w.type === "guest_request" && ["housekeeping", "laundry"].includes(w.data?.request?.category);
    if (!housekeeping && w.type !== "late_checkout") return;
    const guest = w.guestId ? crm.get(w.guestId) : null;
    const room = String(w.data?.room ?? guest?.booking?.roomNumber ?? "");
    const minutes = Math.round(((Date.parse(w.updatedAt) - Date.parse(w.createdAt)) / 60_000) * 10) / 10;
    fabric.write("Housekeeping", { Timestamp: w.updatedAt, TaskId: `LIVE-${w.id}`, TaskType: housekeeping ? "Guest request" : "Departure clean", RoomNumber: room, RoomType: guest?.booking?.roomType ?? "", Floor: Number(room.slice(0, -2)) || null, Attendant: "", Priority: housekeeping ? "Rush" : "Normal", Trigger: housekeeping ? "Guest request" : "Late check-out", StartedAt: w.createdAt, DurationMin: minutes, TurnaroundMin: null, Inspection: "", BookingRef: guest?.booking?.confirmation ?? "", MissionId: w.id });
  });
}

/** Shifts the HR agent covered with a standby colleague (Workforce). */
function streamShifts() {
  const done = new Set(workflows.list().filter((w) => FINAL.has(w.status)).map((w) => w.id));
  workflows.on("reset", () => done.clear());
  workflows.on("workflow", (w) => {
    if (w.type !== "staff_cover" || w.status !== "completed" || done.has(w.id)) return;
    done.add(w.id);
    const s = w.data?.shift ?? {};
    const hour = Number(String(s.start ?? "07:00").slice(0, 2));
    fabric.write("Workforce", { Timestamp: w.updatedAt, Department: s.department ?? "Housekeeping", Shift: hour < 12 ? "Morning" : hour < 20 ? "Evening" : "Night", Planned: 1, Present: 1, Absent: 1, CoveredStandby: 1, CoveredOvertime: 0, CoveredAgency: 0, Uncovered: 0, HoursWorked: s.hours ?? 8, OvertimeHours: 0, AiHoursReturned: Math.round((STAFF_MINUTES.staff_cover / 60) * 100) / 100, MissionId: w.id });
  });
}

// The AI services the app measures (server/telemetry.js) and the model each one runs.
const AI_SERVICES = {
  openai: ["Azure OpenAI · chat", config.chat.deployment || "chat model"],
  voicelive: ["Voice Live · real-time voice", config.voiceLive.model || "realtime model"],
  embeddings: ["Azure OpenAI · embeddings", config.embeddings.deployment || "embeddings"],
  search: ["Azure AI Search · hybrid", "semantic + vector"],
  docintel: ["Document Intelligence", "prebuilt-idDocument · prebuilt-invoice"],
  speech: ["Azure Speech · avatar", "avatar + neural voices"],
};

/** Every 15 minutes, what each AI service did since the last time (AiUsage): requests, tokens, latency, errors and cost. */
function streamAiUsage() {
  const CHAT = new Set(["whatsapp", "sms", "email"]);
  let last = telemetry.today();
  let since = Date.now();
  const write = () => {
    const now = telemetry.today();
    const services = telemetry.snapshot().services;
    const before = now.day === last.day ? last.services : {};
    // Voice minutes: the calls that ended since the last write (the value rules price voice per call minute).
    const calls = crm.listConversations().filter((c) => !CHAT.has(c.channel) && c.endedAt && Date.parse(c.endedAt) >= since);
    const voiceMinutes = calls.reduce((s, c) => s + (c.durationSec ?? 0) / 60, 0);
    const rows = [];
    for (const [key, [service, model]] of Object.entries(AI_SERVICES)) {
      const a = now.services[key] ?? {};
      const b = before[key] ?? {};
      const delta = (field) => Math.max(0, (a[field] ?? 0) - (b[field] ?? 0));
      const voice = key === "voicelive";
      const requests = voice ? calls.length : delta("calls");
      if (!requests && !delta("tokensIn") && !delta("tokensOut")) continue;
      const cost = key === "openai" ? (delta("tokensIn") / 1e6) * RATES.chatInPerMillion + (delta("tokensOut") / 1e6) * RATES.chatOutPerMillion : voice ? voiceMinutes * RATES.aiCostPerCallMinute : key === "embeddings" ? ((delta("tokensIn") + delta("tokensOut")) / 1e6) * RATES.embeddingsPerMillion : 0;
      const s = services[key] ?? {};
      rows.push({ Timestamp: new Date().toISOString(), Service: service, Model: model, Requests: requests, TokensIn: delta("tokensIn"), TokensOut: delta("tokensOut"), AudioMinutes: voice ? Math.round(voiceMinutes * 100) / 100 : 0, Errors: delta("errors"), Throttled: s.throttled15m ?? 0, LatencyP50Ms: s.p50 ?? null, LatencyP95Ms: s.p95 ?? null, CostQar: Math.round(cost * 10_000) / 10_000 });
    }
    if (rows.length) fabric.write("AiUsage", rows);
    last = now;
    since = Date.now();
  };
  setInterval(write, 15 * 60_000).unref();
}

/** Starts streaming (when Fabric is configured): call once the app's data is loaded. */
export function startFabricFeed() {
  if (!fabric.enabled) return false;
  fabric.start();
  streamFacility();
  streamMissions();
  streamConversations();
  streamMessages();
  streamAssets();
  streamFleet();
  streamValue();
  streamBookings();
  streamLedger();
  streamIntegration();
  streamPostings();
  streamProcurement();
  streamGuestCare();
  streamShifts();
  streamAiUsage();
  checkins.on("checkin", (row) => fabric.write("CheckIns", row));
  return true;
}
