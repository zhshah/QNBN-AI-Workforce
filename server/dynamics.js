import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import path from "node:path";
import { auditLog } from "./audit-log.js";
import { config } from "./config.js";
import { hotelClock } from "./clock.js";
import { crm, fullName, hotelToday, nextGuestNumber } from "./crm.js";
import { Dataverse, DataverseError, odataString } from "./dataverse.js";
import { flavourOf } from "./dataverse-only.js";
import { BOOKING_COLUMNS, BOOKINGS, CHANNELS, CHECK_IN, HOTEL_APP, LANGUAGES, ROOMS, SENTIMENT, SOURCE, STATUS as BOOKING_STATUS, TIERS } from "./guestbooking.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { addDays, reservations } from "./reservations.js";
import { ROOM_TYPES } from "./seed-data.js";
import { readJson, writeQueue } from "./store.js";
import { workflows } from "./workflows.js";
import { mailer } from "./mailer.js";
import { whatsapp } from "./whatsapp.js";
import { sms } from "./sms.js";
import { CASE_BOOKING, CATEGORIES as CASE_CATEGORIES, crmMode, crmPlan, DEPARTMENTS, departmentOf, dueAt, missionCasesIn, priorityOf, SUBJECT_ROOT } from "./crm-ops.js";
import { dynamicsHealth, offline } from "./d365-health.js";

// Every booking is compared with Dynamics 365 this often; a difference is written again (drift repaired).
const RECONCILE_MS = 10 * 60_000;
const MESSAGE_LABEL = { email: "Email", whatsapp: "WhatsApp", sms: "SMS" };
const SETTLED = new Set(["sent", "delivered", "read", "received"]);

const FILE = path.join(import.meta.dirname, "..", "data", "dynamics.json");
// What the reservation ledger last wrote to the GuestBooking table (a hash per booking), so unchanged rows are skipped.
const LEDGER_FILE = path.join(import.meta.dirname, "..", "data", "dynamics-ledger.json");
// The ledger's bookings from two weeks back to three weeks ahead (and at least to the end of October), six at a time,
// at most ten a second: well inside Dataverse's limits, so live booking syncs are never held up.
const LEDGER = { daysBack: 14, daysAhead: 21, until: "2026-10-31", concurrency: 6, batch: 60, perSecond: 10, firstMs: 120_000, everyMs: 24 * 3_600_000, pauseMs: 60_000 };
const POLL_MS = 30_000;
// A conversation's AI summary is written right after it ends; it is logged without one after this long.
const NOTES_WAIT_MS = 90_000;
// A mission's case is resolved after its last call has ended (a call still going after this long no longer holds it).
const CALL_HOLD_MS = 20 * 60_000;
const RECENT_MS = 24 * 3_600_000;
const RETURN = { Prefer: "return=representation" };
const FORMATTED = { Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' };
const BY = "_modifiedby_value@OData.Community.Display.V1.FormattedValue";
// The console's CRM pages read Dynamics 365 live: an answer is reused for 30 seconds and a page waits at most 8 seconds.
const READ = { cacheMs: 30_000, timeoutMs: 8000, max: 400 };

const LABEL = { sales: "Dynamics 365 Sales", service: "Dynamics 365 Customer Service", contactCenter: "Dynamics 365 Contact Center" };
// What each line of the integration feed did, as the audit log says it.
const FEED_ACTION = { task: "Created a task in Dynamics 365", message: "Logged a message in Dynamics 365", reconcile: "Reconciled Dynamics 365 with the app", ledger: "Wrote the reservation ledger to Dynamics 365", contact: "Created a contact in Dynamics 365", booking: "Wrote a booking to Dynamics 365", activity: "Logged a conversation in Dynamics 365", opportunity: "Won an opportunity in Dynamics 365", case: "Created a case in Dynamics 365", "case-closed": "Closed a case in Dynamics 365", handoff: "Queued a case in Dynamics 365", "handoff-closed": "Took a case closed in Dynamics 365", notes: "Took notes written in Dynamics 365", import: "Took a change made in Dynamics 365" };
const ENV_KEYS = Object.keys(LABEL);
const TOTALS_MS = 5 * 60_000;
const EVENTS = 40;
const APP = { sales: "msdynce_saleshub", service: "msdyn_CustomerServiceWorkspace", contactCenter: "msdyn_CustomerServiceWorkspace" };
// Each environment's app IDs are read from its own app list (appmodules) once it is connected.
const APP_ID = {};
const APP_NAME = { msdynce_saleshub: "Sales Hub", msdyn_CustomerServiceWorkspace: "Customer Service workspace" };
export const QUEUE = { missions: "Al Thuraya AI missions", relations: "Al Thuraya Guest Relations" };
const VIEWS = { sales: ["contact", "Al Thuraya hotel guests"], service: ["incident", "Al Thuraya AI mission cases"], contactCenter: ["incident", "Al Thuraya AI hand-offs to people"] };
const HOTEL_ACCOUNT = "AT-HOTEL";
// Where a Dataverse environment lives, from its host (org.crm4.dynamics.com): Link to Microsoft Fabric needs a capacity there.
const REGION = { crm: "United States", crm2: "South America", crm3: "Canada", crm4: "Europe", crm5: "Asia Pacific", crm6: "Australia", crm7: "Japan", crm8: "India", crm11: "United Kingdom", crm12: "France", crm14: "South Africa", crm15: "United Arab Emirates" };
const FABRIC_LINK_MS = 10 * 60_000;

// Missions that are service work for a guest or the building (staff cover and waitlist resale are not cases).
const CASE_TYPES = new Set(["maintenance", "it_incident", "guest_request", "airport_transfer", "late_checkout", "late_arrival", "facility_maintenance", "custom", "staff_cover", "waitlist_offer", "frontier_medical", "frontier_group", "frontier_occasion"]);
const PROBLEMS = new Set(["maintenance", "it_incident", "facility_maintenance"]);
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const CASE_ORIGIN = { phone: 1, inbound: 1, agent: 1, email: 2, concierge: 3, whatsapp: 3, sms: 3 };
const IOT_ORIGIN = 700610000;
const MISSION_STATUS = { working: "In progress", waiting_handoff: "Starts when the conversation ends", waiting_call: "Waiting for a call", needs_attention: "Needs attention", completed: "Completed", rejected: "Rejected", cancelled: "Cancelled" };
const STEP_MARK = { done: "✓", running: "▶", waiting: "…", pending: "○", failed: "✗", skipped: "–" };
const TRIGGER = { conversation: "a guest conversation", watch: "the AI watch (hotel rules)", iot: "an IoT prediction from the building sensors", operator: "an operator in the console", d365: "a booking made or changed in Dynamics 365", record: "a Dynamics 365 record that matched a designed process", autonomy: "autonomous operations", signal: "the autopilot (a hotel signal)" };

const CHANNEL = { phone: "AI phone call", inbound: "AI phone call (incoming)", agent: "AI agent call", concierge: "Lobby avatar conversation", whatsapp: "WhatsApp chat with the AI concierge", sms: "SMS chat with the AI concierge", email: "Email conversation with the AI concierge" };
const DURING = { phone: "a phone call", inbound: "an incoming phone call", agent: "an agent call", concierge: "a lobby avatar conversation", whatsapp: "a WhatsApp chat", sms: "an SMS chat", email: "an email conversation" };
const CHATS = new Set(["whatsapp", "sms", "email"]);
const INCOMING = new Set(["inbound", "concierge", "whatsapp", "sms", "email"]);
const STAY = { Reserved: "Reserved", CheckedIn: "Checked in", CheckedOut: "Checked out", NoShow: "No-show" };
const UPSELL = { spa: "Spa", airport_transfer: "Airport transfer", restaurant: "Dining" };

// ---- Dynamics 365 → the app: bookings and guest details people create or change in Dynamics 365 ----
// Rows the app wrote carry "Synced from the app on" within moments of their last change (any app instance, any identity);
// a booking row changed well after that, or never synced, was made by a person (or a flow) in Dynamics 365.
const IMPORT = { lookbackMs: 24 * 3_600_000, contactLookbackMs: 10 * 60_000, appWriteMs: 90_000, recent: 30 };
// What a person may change, by column, and the app field it lands in (in this order: room type before its rate).
const BOOKING_IN = { cr9ef_salutation: "title", cr9ef_firstname: "firstName", cr9ef_lastname: "lastName", cr9ef_email: "email", cr9ef_mobilephone: "phone", cr9ef_nationality: "nationality", cr9ef_language: "language", cr9ef_loyaltytier: "tier", cr9ef_bookingstatus: "status", cr9ef_roomtype: "roomType", cr9ef_nightlyrate: "nightlyRate", cr9ef_roomnumber: "roomNumber", cr9ef_arrivaldate: "checkIn", cr9ef_departuredate: "checkOut", cr9ef_adults: "adults", cr9ef_children: "children", cr9ef_arrivalflight: "flight" };
const CONTACT_IN = { salutation: "title", firstname: "firstName", lastname: "lastName", emailaddress1: "email", mobilephone: "phone", thur_nationality: "nationality", thur_language: "languageText", thur_loyaltytier: "tierText" };
const COLUMN_LABEL = { ...Object.fromEntries(BOOKING_COLUMNS.map((c) => [c.schema.toLowerCase(), c.label])), salutation: "Title", firstname: "First name", lastname: "Last name", emailaddress1: "Email", mobilephone: "Mobile phone", thur_nationality: "Nationality", thur_language: "Language", thur_loyaltytier: "Loyalty tier" };
const reverse = (choices) => Object.fromEntries(Object.entries(choices).map(([key, c]) => [c.value, key]));
const FROM = { status: reverse(BOOKING_STATUS), room: reverse(ROOMS), tier: reverse(TIERS), language: reverse(LANGUAGES), channel: reverse(CHANNELS) };
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const FICTIONAL = /^\+1425555\d{4}$/;
const phoneIn = (value) => {
  const phone = String(value ?? "").replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{6,14}$/.test(phone) ? phone : null;
};
const dateIn = (value) => (/^\d{4}-\d{2}-\d{2}/.test(String(value ?? "")) ? String(value).slice(0, 10) : null);
/** The same value in Dynamics 365 and the app (empty is empty, dates by day, numbers by value). */
function same(a, b) {
  const norm = (v) => (v === undefined || v === null || v === "" ? null : typeof v === "string" ? (dateIn(v) && v.length > 10 ? dateIn(v) : v.trim()) : v);
  const x = norm(a);
  const y = norm(b);
  return x === y || (typeof x === "number" && typeof y === "number" && Math.abs(x - y) < 0.005);
}

/** One value a person set in Dynamics 365 into the app's guest; false when it can't be used (and so is not taken). */
function setField(g, field, raw) {
  const b = g.booking;
  const s = typeof raw === "string" ? raw.trim() : raw;
  switch (field) {
    case "title":
      g.title = clip(s ?? "", 20);
      return true;
    case "firstName":
    case "lastName":
      if (!s) return false;
      g[field] = clip(s, 40);
      return true;
    case "email":
      if (s && !EMAIL.test(s)) return false;
      g.email = s ?? "";
      return true;
    case "phone": {
      // The presenter's phone shows in Dynamics 365 as a fictional 555 number: that one is never taken back.
      const phone = phoneIn(s);
      if (!phone || FICTIONAL.test(phone)) return false;
      g.phone = phone;
      return true;
    }
    case "nationality":
      g.nationality = clip(s ?? "", 60);
      return true;
    case "language":
    case "languageText": {
      const language = field === "language" ? FROM.language[s] : { arabic: "ar", english: "en" }[String(s ?? "").toLowerCase()];
      if (!language) return false;
      g.language = language;
      return true;
    }
    case "tier":
    case "tierText": {
      const tier = field === "tier" ? FROM.tier[s] : TIERS[s] ? s : null;
      if (!tier) return false;
      g.loyalty = { ...g.loyalty, tier };
      return true;
    }
    case "status":
      if (!b || !FROM.status[s]) return false;
      b.status = FROM.status[s];
      return true;
    case "roomType":
      if (!b || !FROM.room[s]) return false;
      b.roomType = FROM.room[s];
      b.nightlyRate = ROOM_TYPES[b.roomType];
      return true;
    case "nightlyRate":
      if (!b || !(s > 0)) return false;
      b.nightlyRate = s;
      return true;
    case "roomNumber":
      if (!b) return false;
      b.roomNumber = s ? clip(String(s), 10) : null;
      return true;
    case "checkIn":
    case "checkOut":
      if (!b || !dateIn(s)) return false;
      b[field] = dateIn(s);
      return true;
    case "adults":
      if (!b || !(s > 0)) return false;
      b.adults = s;
      return true;
    case "children":
      if (!b) return false;
      b.children = Math.max(0, s ?? 0);
      return true;
    case "flight":
      if (!b) return false;
      b.arrival = { ...b.arrival, flight: s || null };
      return true;
    default:
      return false;
  }
}

const digest = (value) => createHash("sha1").update(JSON.stringify(value)).digest("hex");
const later = (a, b) => (a > b ? a : b);
const humanize = (value) => String(value ?? "").replace(/_/g, " ");
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const byGuestId = (guestId) => `thur_guestid=${odataString(guestId)}`;
// D365_SKIP_GUESTS are never mirrored; a test copy with D365_ONLY_GUESTS mirrors those guests only.
// A record another CRM keeps ("rep:…", a client's representative) never goes to the hotel's Dynamics 365.
const skipped = (guestId) => Boolean(guestId) && (String(guestId).includes(":") || config.dynamics.skipGuests.has(guestId) || (config.dynamics.onlyGuests.size > 0 && !config.dynamics.onlyGuests.has(guestId)));
const testMode = () => config.dynamics.onlyGuests.size > 0;
const tagged = (text) => (config.dynamics.testTag ? `${config.dynamics.testTag} ${text}` : text);

/**
 * The roles (sales, service, contactCenter) to write to or read from once per environment: the first of each address
 * (one environment can serve Sales and Customer Service), leaving out an environment without the hotel's tables.
 */
export function distinctRoles(envs, keys) {
  const seen = new Set();
  return keys.filter((key) => {
    const env = envs[key];
    const address = env && dynamicsHealth.key(env.url);
    if (!env || env.hotel === false || seen.has(address)) return false;
    seen.add(address);
    return true;
  });
}
const FICTIONAL_PHONE = "+1 425 555 0100";
const digitsOf = (value) => String(value ?? "").replace(/\D/g, "");
const fictionalPhone = (guest) => (guest ? `+1 425 555 01${guest.id.slice(-2)}` : FICTIONAL_PHONE);

/** The guest's phone for Dynamics 365: the presenter's demo phone shows as the guest's fictional 555-01xx number. */
function phoneOf(guest) {
  if (!guest.phone) return null;
  if (config.demoGuestPhone && guest.phone === config.demoGuestPhone) return fictionalPhone(guest);
  return guest.phone;
}

/**
 * Free text for Dynamics 365 (AI summaries, mission steps, hand-off reasons) with the real phones the demo rings (the
 * presenter's phone that stands in for the guests, colleagues' and partners' phones) shown as fictional 555-01xx numbers.
 */
function masked(text, guest = null) {
  if (!text) return text;
  const demo = digitsOf(config.demoGuestPhone);
  const real = [demo, ...Object.values(CONTACTS).map((c) => digitsOf(c.phone))].filter((d) => d.length >= 8);
  if (!real.length) return text;
  const same = (a, b) => a.endsWith(b) || b.endsWith(a);
  return text.replace(/\+?\d[\d\s().-]{5,}\d/g, (match) => {
    const d = digitsOf(match);
    if (d.length < 7 || !real.some((r) => same(r, d))) return match;
    return demo && same(demo, d) ? fictionalPhone(guest) : FICTIONAL_PHONE;
  });
}

function contactRecord(guest) {
  const b = guest.booking;
  return {
    thur_guestid: guest.id,
    salutation: guest.title ?? null,
    firstname: guest.firstName,
    lastname: guest.lastName,
    emailaddress1: guest.email || null,
    mobilephone: phoneOf(guest),
    thur_loyaltytier: guest.loyalty?.tier ?? null,
    thur_loyaltynumber: guest.loyalty?.number ?? null,
    thur_bookingref: b?.confirmation ?? null,
    thur_roomtype: b?.roomType ?? null,
    thur_roomnumber: b?.roomNumber ?? null,
    thur_arrival: b?.checkIn ?? null,
    thur_departure: b?.checkOut ?? null,
    thur_staystatus: STAY[b?.status] ?? b?.status ?? null,
    thur_nationality: guest.nationality ?? null,
    thur_language: guest.language === "ar" ? "Arabic" : "English",
    thur_preferences: guest.preferences?.length ? guest.preferences.join("; ") : null,
  };
}

function missionText(w) {
  const lead = AGENTS[w.lead];
  const guest = w.guestId ? crm.get(w.guestId) : null;
  const room = w.data?.room ?? guest?.booking?.roomNumber;
  const lines = [
    `${w.label ?? humanize(w.type)} · mission ${w.id}${lead ? ` · led by ${lead.name} (${lead.title}), AI agent` : ""}`,
    `${DEPARTMENTS[departmentOf(w)].name} · ${CASE_CATEGORIES[w.type] ?? "Mission"}`,
    `Started by ${TRIGGER[w.trigger] ?? humanize(w.trigger)}${w.sourceChannel ? ` (${humanize(w.sourceChannel)})` : ""}${w.clock ? ` at ${w.clock} hotel time` : ""}.`,
    guest ? `Guest: ${fullName(guest)}${room ? ` · room ${room}` : ""} · ${guest.booking?.confirmation ?? ""}` : room ? `Room ${room}` : "",
    `Status: ${MISSION_STATUS[w.status] ?? humanize(w.status)}${w.statusText ? ` · ${w.statusText}` : ""}`,
    "",
    "Steps:",
    ...(w.steps ?? []).map((s) => `${STEP_MARK[s.status] ?? "○"} ${s.title}${s.detail ? ` — ${s.detail}` : ""}`),
    "",
    `${(w.calls ?? []).length} agent call(s) · ${(w.emails ?? []).length} email(s). Follow it live in the Al Thuraya AI concierge console → Operations.`,
  ];
  return clip(masked(lines.filter((line, i) => line !== "" || lines[i - 1] !== "").join("\n"), guest), 2000);
}

function caseRecord(w) {
  const origin = w.trigger === "iot" ? IOT_ORIGIN : (CASE_ORIGIN[w.sourceChannel] ?? null);
  const guest = w.guestId ? crm.get(w.guestId) : null;
  return { thur_missionid: w.id, title: clip(tagged(masked(w.title ?? w.label ?? w.id, guest)), 200), description: missionText(w), prioritycode: priorityOf(w), casetypecode: PROBLEMS.has(w.type) ? 2 : 3, caseorigincode: origin };
}

/** The call's recording as a link in Dynamics 365 (only from the hosted app, never for a guest kept out of Dynamics 365). */
export function recordingLine(c) {
  if (!c?.recording?.url || !config.publicHost || skipped(c.guestId)) return "";
  const right = /right = ([^·]+)/.exec(c.recording.channels ?? "")?.[1]?.trim() || "the other side";
  return `\nCall recording (stereo): left = AI agent, right = ${right}\nhttps://${config.publicHost}${c.recording.url}`;
}

export function conversationText(c, guest) {
  const n = c.aiNotes;
  const agent = AGENTS[c.agentKey];
  const minutes = Math.max(1, Math.round((c.durationSec ?? 0) / 60));
  const done = (c.actions ?? []).filter((a) => a.status === "done" && a.name !== "end_call" && a.name !== "end_chat");
  const recording = recordingLine(c);
  const lines = [
    `${agent?.name ?? c.agentName ?? "AI agent"}${agent ? ` (${agent.title})` : ""} · ${CHANNEL[c.channel] ?? humanize(c.channel)} · ${c.purposeLabel ?? humanize(c.purpose)} · ${minutes} min · outcome: ${humanize(c.outcome ?? "completed")}${n?.sentiment ? ` · sentiment: ${n.sentiment}` : ""}${n?.languages?.length ? ` · ${n.languages.join(", ")}` : ""}`,
    "",
    n?.summary ?? c.summary ?? "",
    n?.commitments?.length ? `\nWhat the AI arranged:\n${n.commitments.map((x) => `- ${x}`).join("\n")}` : "",
    n?.nextActions?.length ? `\nNext actions for the team:\n${n.nextActions.map((x) => `- ${x}`).join("\n")}` : "",
    done.length ? `\nActions:\n${done.map((a) => `- ${a.label}${a.detail ? ` (${a.detail})` : ""}`).join("\n")}` : "",
    recording ? "\nTranscript and AI summary: Al Thuraya AI concierge console → Conversations (the recording also plays in CRM → Activity)." : "\nRecording, transcript and AI summary: Al Thuraya AI concierge console → Conversations.",
  ];
  // The link goes after the masking (it must stay intact) and is never clipped away.
  return clip(masked(lines.filter(Boolean).join("\n"), guest), 2000 - recording.length) + recording;
}

function upsellsOf(guest) {
  const b = guest.booking ?? {};
  return [
    ...(guest.reservations ?? []).filter((r) => r.source === "AI agent" && r.price > 0).map((r) => ({ id: r.id, name: `${UPSELL[r.service] ?? humanize(r.service)}: ${r.treatment ?? r.vehicle ?? r.venue}`, value: r.price, date: r.date, callId: r.callId ?? null })),
    ...(b.modifications ?? []).filter((m) => m.source === "AI agent" && m.extraTotal > 0 && m.id).map((m) => ({ id: m.id, name: `${m.type}: ${m.to}`, value: m.extraTotal, date: b.checkIn, callId: m.callId ?? null })),
  ];
}

// ---- the guest's booking as a GuestBooking row (Customer Service) ----
const nightsBetween = (from, to) => (from && to ? Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)) : null);
const total = (values) => values.reduce((sum, value) => sum + (Number(value) || 0), 0);
const listText = (items, guest, max = 4000) => (items.length ? clip(masked(items.join("\n"), guest), max) : null);
const SERVICE = { restaurant: "Table", spa: "Spa", airport_transfer: "Airport transfer" };
const timeChange = (change) => (change ? [change.time, change.status, change.complimentary ? "complimentary" : change.fee ? `QAR ${change.fee}` : null].filter(Boolean).join(" · ") : null);
const STAY_CHANGE = { Reserved: "is reserved again", CheckedIn: "checked in", CheckedOut: "checked out", NoShow: "is a no-show", Cancelled: "was cancelled" };

/** Where a booking came from: the app keeps no booking channel, so it is read from the guest's notes (else a steady pick). */
function channelOf(guest) {
  const notes = guest.notes ?? "";
  if (/waitlist/i.test(notes)) return CHANNELS.ai.value;
  if (/Al Thuraya app/i.test(notes)) return CHANNELS.app.value;
  if (/conference|business|delegate|forum|summit|QNCC/i.test(notes)) return CHANNELS.corporate.value;
  const usual = ["website", "ota", "website", "agent", "phone", "ota"];
  return CHANNELS[usual[parseInt(digest(guest.id).slice(0, 8), 16) % usual.length]].value;
}

/** Everything the app knows about the guest's stay (no timestamps of its own, so an unchanged booking is not rewritten). */
function bookingRecord(guest) {
  const b = guest.booking;
  const nights = nightsBetween(b.checkIn, b.checkOut);
  const rate = Number(b.nightlyRate) || 0;
  const reservations = (guest.reservations ?? []).filter((r) => r.status !== "cancelled");
  const extras = total(reservations.map((r) => r.price));
  const transfer = reservations.find((r) => r.service === "airport_transfer");
  const conversations = crm.listConversations().filter((c) => c.guestId === guest.id && c.status !== "live");
  const latest = conversations[0];
  const brief = latest?.aiNotes;
  const self = b.selfCheckIn;
  const arrived = b.status === "CheckedIn" || b.status === "CheckedOut";
  return {
    [BOOKINGS.name]: `${guest.firstName} ${guest.lastName} · ${b.confirmation}`,
    cr9ef_guestid: guest.id,
    cr9ef_salutation: guest.title ?? null,
    cr9ef_firstname: guest.firstName,
    cr9ef_lastname: guest.lastName,
    cr9ef_guestname: fullName(guest),
    cr9ef_email: guest.email || null,
    cr9ef_mobilephone: phoneOf(guest),
    cr9ef_nationality: guest.nationality || null,
    cr9ef_language: LANGUAGES[guest.language === "ar" ? "ar" : "en"].value,
    cr9ef_loyaltytier: TIERS[guest.loyalty?.tier]?.value ?? null,
    cr9ef_loyaltynumber: guest.loyalty?.number ?? null,
    cr9ef_loyaltypoints: guest.loyalty?.points ?? null,
    cr9ef_previousstays: guest.stays?.length ?? 0,
    cr9ef_bookingref: b.confirmation,
    cr9ef_bookingstatus: BOOKING_STATUS[b.status]?.value ?? null,
    cr9ef_bookingchannel: CHANNELS[b.channel]?.value ?? channelOf(guest),
    cr9ef_roomtype: ROOMS[b.roomType]?.value ?? null,
    cr9ef_roomnumber: b.roomNumber ?? null,
    cr9ef_arrivaldate: b.checkIn ?? null,
    cr9ef_departuredate: b.checkOut ?? null,
    cr9ef_nights: nights,
    cr9ef_adults: b.adults ?? null,
    cr9ef_children: b.children ?? 0,
    cr9ef_rateplan: b.ratePlan ?? null,
    cr9ef_guarantee: b.guarantee ?? null,
    cr9ef_nightlyrate: rate,
    cr9ef_roomrevenue: (nights ?? 0) * rate,
    cr9ef_extrasrevenue: extras,
    cr9ef_airevenue: total(upsellsOf(guest).map((u) => u.value)),
    cr9ef_totalvalue: (nights ?? 0) * rate + extras,
    cr9ef_arrivalflight: b.arrival?.flight ?? null,
    cr9ef_expectedarrival: b.arrival?.eta ? `${b.arrival.eta}${b.arrival.landed ? ` (landed ${b.arrival.landed})` : ""}` : null,
    cr9ef_arrivalconfirmed: Boolean(b.arrival?.confirmed),
    cr9ef_airporttransfer: transfer ? clip([transfer.vehicle, transfer.venue, `${transfer.date} ${transfer.time ?? ""}`.trim(), transfer.vendorReference && `ref ${transfer.vendorReference}`, transfer.price && `QAR ${transfer.price}`].filter(Boolean).join(" · "), 300) : null,
    cr9ef_earlycheckin: timeChange(b.earlyCheckIn),
    cr9ef_latecheckout: timeChange(b.lateCheckout),
    cr9ef_checkinmethod: self ? CHECK_IN.kiosk.value : arrived ? CHECK_IN.desk.value : null,
    cr9ef_checkedinon: self?.at ?? null,
    // The document's type and issuing country only: never its number or image.
    cr9ef_iddocument: self ? `${self.document ?? "ID document"}${self.issuingCountry ? ` (${self.issuingCountry})` : ""}` : null,
    cr9ef_idconfidence: typeof self?.confidence === "number" ? Math.round(self.confidence * 1000) / 1000 : null,
    cr9ef_preferences: guest.preferences?.length ? clip(guest.preferences.join("; "), 2000) : null,
    cr9ef_specialrequests: listText((guest.requests ?? []).map((r) => `${humanize(r.category)}: ${r.details}${r.time ? ` (${r.time})` : ""} · ${r.status}${r.source ? ` · ${r.source}` : ""}`), guest),
    cr9ef_hotelreservations: listText(reservations.map((r) => `${[SERVICE[r.service] ?? humanize(r.service), r.treatment ?? r.vehicle, r.venue].filter(Boolean).join(" · ")} on ${r.date}${r.time ? ` at ${r.time}` : ""}${r.partySize ? ` for ${r.partySize}` : ""}${r.price ? ` · QAR ${r.price}` : ""}${r.source === "AI agent" ? " · booked by the AI concierge" : ""}`), guest),
    cr9ef_bookingchanges: listText(
      [
        ...(b.modifications ?? []).map((m) => `${m.type}: ${m.from} → ${m.to}${m.extraTotal ? ` · QAR ${m.extraTotal}` : ""}${m.source === "AI agent" ? " · sold by the AI concierge" : ""}`),
        // Charges the AI agents posted to the folio in a mission (late check-out fee, no-show charge).
        ...(guest.folio?.charges ?? []).filter((c) => c.workflowId && c.amount).map((c) => `${c.description}: QAR ${c.amount} posted to the folio (${c.date}) · mission ${c.workflowId}`),
      ],
      guest,
      2000,
    ),
    cr9ef_stayhistory: listText((guest.stays ?? []).map((s) => `${s.dates} · ${s.roomType}${s.notes ? ` — ${s.notes}` : ""}`), guest, 2000),
    cr9ef_guestnotes: guest.notes ? clip(masked(guest.notes, guest), 2000) : null,
    cr9ef_aiconversations: conversations.length,
    cr9ef_lastaicontact: latest ? (latest.endedAt ?? latest.startedAt) : null,
    cr9ef_sentiment: SENTIMENT[brief?.sentiment]?.value ?? null,
    cr9ef_lastaisummary: latest ? clip(masked(`${CHANNEL[latest.channel] ?? humanize(latest.channel)} · ${latest.purposeLabel ?? humanize(latest.purpose)}${brief?.headline ? `: ${brief.headline}` : ""}\n${brief?.summary ?? latest.summary ?? ""}`.trim(), guest), 2000) : null,
    cr9ef_aimissions: workflows.list().filter((w) => w.guestId === guest.id).length,
    cr9ef_openfollowups: (guest.tasks ?? []).filter((t) => t.status === "open").length,
    cr9ef_recordsource: SOURCE.live.value,
    cr9ef_appupdatedby: guest.updatedBy ? clip(guest.updatedBy, 100) : null,
    cr9ef_apprevision: guest.revision ?? null,
  };
}

/** A reservation from the hotel's ledger as a GuestBooking row: the columns a live booking fills (no contact, no source). */
function ledgerRecord(r) {
  const g = r.guest;
  return {
    [BOOKINGS.name]: `${g.firstName} ${g.lastName} · ${r.confirmation}`,
    cr9ef_guestid: r.id,
    cr9ef_salutation: g.title,
    cr9ef_firstname: g.firstName,
    cr9ef_lastname: g.lastName,
    cr9ef_guestname: `${g.title} ${g.firstName} ${g.lastName}`,
    cr9ef_email: g.email,
    cr9ef_nationality: g.nationality,
    cr9ef_language: LANGUAGES[g.language === "ar" ? "ar" : "en"].value,
    cr9ef_loyaltytier: TIERS[r.loyalty.tier]?.value ?? null,
    cr9ef_loyaltynumber: r.loyalty.number,
    cr9ef_bookingref: r.confirmation,
    cr9ef_bookingstatus: BOOKING_STATUS[r.status]?.value ?? null,
    cr9ef_bookingchannel: CHANNELS[r.channel]?.value ?? null,
    cr9ef_roomtype: ROOMS[r.roomType]?.value ?? null,
    cr9ef_roomnumber: r.roomNumber,
    cr9ef_arrivaldate: r.checkIn,
    cr9ef_departuredate: r.checkOut,
    cr9ef_nights: r.nights,
    cr9ef_adults: r.adults,
    cr9ef_children: r.children,
    cr9ef_rateplan: r.ratePlan,
    cr9ef_nightlyrate: r.nightlyRate,
    cr9ef_roomrevenue: r.roomRevenue,
    cr9ef_extrasrevenue: r.extrasRevenue,
    cr9ef_totalvalue: r.total,
    cr9ef_expectedarrival: r.eta,
    cr9ef_specialrequests: r.specialRequests.length ? r.specialRequests.join("\n") : null,
  };
}

/**
 * Bookings still checked in after their departure date, apart from the app's own guests' (`ownGuestIds`), checked out.
 * These are the GuestBooking rows nobody follows any more: the 90-day history keeps the statuses of the day it was
 * loaded, and the autopilot's waitlist guests leave the app's CRM before their stay ends. `today` is the hotel date.
 */
export async function checkOutEndedStays(dv, { today, ownGuestIds }) {
  const rows = await dv.list(`${BOOKINGS.set}?$select=${BOOKINGS.id},cr9ef_guestid&$filter=statecode eq 0 and cr9ef_bookingstatus eq ${BOOKING_STATUS.CheckedIn.value} and cr9ef_departuredate lt ${today}`);
  const result = { found: rows.length, closed: 0, failed: 0, lastError: null };
  for (const row of rows) {
    if (ownGuestIds.has(row.cr9ef_guestid)) continue;
    try {
      // Stamped as the app's own write, so the booking import never takes it for a person's change.
      await dv.patch(`${BOOKINGS.set}(${row[BOOKINGS.id]})`, { cr9ef_bookingstatus: BOOKING_STATUS.CheckedOut.value, cr9ef_syncedon: new Date().toISOString() });
      result.closed += 1;
    } catch (error) {
      result.failed += 1;
      result.lastError = String(error.message).slice(0, 300);
    }
  }
  return result;
}

/**
 * Keeps the hotel's Dynamics 365 environments in step with the AI agents. Customer Service: every guest's booking is a
 * row in the hotel team's GuestBooking table (created, then updated on every change), every mission is a case that
 * resolves itself when the mission completes, and every AI conversation is on the guest's timeline. Sales: guests,
 * conversations and the paid extras the AI sold (won opportunities). A guest the AI hands to a person is a case in the
 * Guest Relations queue (Customer Service or Contact Center): when someone resolves it, the follow-up is done in the app.
 * The team's "Notes for the AI concierge" (on the contact or the booking) reach the agents within a minute. It all runs
 * in the background with the app's identity: a slow or unavailable Dynamics 365 never holds up a conversation.
 */
class Dynamics extends EventEmitter {
  #envs = {};
  #links = { guests: {}, conversations: {}, missions: {}, handoffs: {}, upsells: {}, bookings: {}, messages: {}, imports: [], tasks: {} };
  #contactsWritten = new Map();
  #ledgerSeen = new Map();
  #reconciled = null;
  #written = new Map();
  #timers = new Map();
  #waiting = new Map();
  #since = {};
  #notesSeen = {};
  #totals = {};
  #events = [];
  #write = writeQueue(FILE, "dynamics");
  #ledger = { total: 0, synced: 0, written: 0, failed: 0, running: false, lastRunAt: null, finishedAt: null, lastError: null, window: null };
  #ledgerHashes = null;
  #ledgerWrite = writeQueue(LEDGER_FILE, "dynamics");
  // The hotel day stays that ended were last checked out for (once a day).
  #endedStaysDay = null;
  #reads = new Map();
  // Records written to Dynamics 365 today, by kind (the data-flow view's counters).
  #daily = { date: null, counts: {}, lastAt: null };
  #opFailures = new Map();
  #fabricLink = null;

  get enabled() {
    return ENV_KEYS.some((key) => config.dynamics[key]);
  }

  /** Where hand-offs to people go ("service" or "contactCenter"), or null. */
  get handoffsIn() {
    return this.#handoffKey();
  }

  async start() {
    if (!this.enabled) return;
    const data = await readJson(FILE);
    if (data?.links) Object.assign(this.#links, data.links);
    if (data?.events) this.#events = data.events.slice(0, EVENTS);
    if (data?.daily?.date === hotelToday()) this.#daily = data.daily;
    for (const key of ENV_KEYS) {
      const url = config.dynamics[key];
      if (url) this.#envs[key] = { key, url, dv: new Dataverse(url), chain: Promise.resolve(), ok: null, error: null, at: null, appId: APP_ID[APP[key]], userId: null, missionsQueueId: null, relationsQueueId: null, viewId: null, accountId: null, currencyId: null, qarRate: 1, activities: false, bookings: false, dashboardId: null };
    }
    // Missions are cases only where Customer Service has the hotel edition's tables (#hotelTables).
    missionCasesIn(() => this.#envs.service?.hotel !== false);
    await Promise.all(Object.values(this.#envs).map((env) => this.#connect(env)));
    console.log(`Syncing with ${Object.values(this.#envs).map((env) => `${LABEL[env.key]} (${env.ok ? "connected" : env.error})`).join(", ")}${this.#envs.service?.bookings ? " · guest bookings in the GuestBooking table" : ""}`);
    // The reservation ledger: two minutes after start (once Customer Service has the GuestBooking table), then daily and
    // whenever the ledger grows. A test copy (D365_ONLY_GUESTS) never writes the shared ledger.
    const ledger = () => this.syncReservations().catch((error) => console.error("[dynamics] reservation ledger:", error.message));
    if (!testMode()) {
      setTimeout(ledger, LEDGER.firstMs).unref();
      setInterval(ledger, LEDGER.everyMs).unref();
      reservations.on("change", () => this.#soon("ledger", 60_000, ledger));
    }
    // Notes read right after the app had updated the contact were once credited to the app's own user.
    const appNames = Object.values(this.#envs).map((env) => env.userName).filter(Boolean);
    for (const e of this.#events) for (const name of appNames) if (e.kind === "notes" && e.text.startsWith(`${name} `)) e.text = `The hotel team ${e.text.slice(name.length + 1)}`;

    crm.on("guest", (guest) => this.#soon(`guest:${guest.id}`, 3000, () => this.#guestChanged(crm.get(guest.id))));
    crm.on("reset", () => this.#soon("guests", 5000, () => this.#everyGuest(true).then(() => this.#pullNotes(true))));
    crm.on("conversation", (conversation) => {
      this.#conversationChanged(conversation);
      // A mission call's summary arrives after the call: its phone call on the case can be logged then.
      if (conversation?.workflowId && conversation.status !== "live") this.#soon(`mission:${conversation.workflowId}`, 3000, () => this.#missionChanged(workflows.get(conversation.workflowId)));
    });
    workflows.on("workflow", (w) => {
      this.#soon(`mission:${w.id}`, 3000, () => this.#missionChanged(workflows.get(w.id)));
      if (w.guestId) this.#bookingSoon(w.guestId);
    });
    workflows.on("reset", () => {
      // The missions' tasks that waited for their cases go with them.
      this.#links.tasks = {};
      this.#cancelOpenCases("The mission was cleared in the app (demo reset or a new hotel day)");
    });

    await this.#everyGuest();
    // What happened today before the app was connected also goes to Dynamics 365.
    const recent = (iso) => Date.now() - Date.parse(iso) < RECENT_MS;
    for (const w of workflows.list().filter((x) => recent(x.createdAt))) this.#missionChanged(w);
    for (const c of crm.listConversations().filter((x) => x.guestId && x.status !== "live" && recent(x.startedAt))) this.#conversationChanged(c);
    await this.#pullNotes(true);
    // People's own bookings and guest details in Dynamics 365 come into the app; then their notes and hand-offs. Missions
    // whose operations could not be written yet (Dynamics 365 was busy or away) are tried again.
    setInterval(() => (testMode() ? Promise.resolve() : this.#pullBookings()).then(() => this.#pullContacts()).then(() => this.#pullNotes(false)).then(() => this.#pullHandoffs()).then(() => this.#retryMissions()), POLL_MS).unref();
    this.#refreshTotals();
    setInterval(() => this.#refreshTotals(), TOTALS_MS).unref();
    // Emails, WhatsApp and SMS with a guest go on the guest's timeline in Customer Service.
    this.#links.messages ??= {};
    mailer.on("email", (e) => this.#messageChanged("email", e));
    whatsapp.on("message", (m) => this.#messageChanged("whatsapp", m));
    sms.on("message", (m) => this.#messageChanged("sms", m));
    setTimeout(() => this.#reconcile(), 60_000).unref();
    // Once a hotel day, stays that ended but are still checked in are checked out (rows the app no longer follows).
    setTimeout(() => this.#closeEndedStays(), 90_000).unref();
    // A person's change is taken first, so reconciliation never writes the app's older value over it.
    setInterval(() => (testMode() ? Promise.resolve() : this.#pullBookings()).then(() => this.#reconcile()).then(() => this.#closeEndedStays()), RECONCILE_MS).unref();
    // While Dynamics 365 is away the missions' records wait (counted on the screens); when it answers again they are written.
    dynamicsHealth.track("missions", () => this.#waitingOps());
    dynamicsHealth.on("up", (key, was) => was === "reconnecting" && this.#answersAgain(key));
  }

  /**
   * Checks out the GuestBooking rows whose stay ended but that still say checked in (checkOutEndedStays), once a hotel
   * day and outside the live sync chain, so guests' own writes never wait for it. A test copy never writes shared rows.
   */
  async #closeEndedStays() {
    const env = this.#envs.service;
    const today = hotelToday();
    if (!env?.bookings || testMode() || this.#endedStaysDay === today) return;
    this.#endedStaysDay = today;
    try {
      const { closed, failed, lastError } = await checkOutEndedStays(env.dv, { today, ownGuestIds: new Set(crm.list().map((g) => g.id)) });
      if (closed) {
        this.#tally("booking", closed);
        this.#event("service", "reconcile", `Reconciliation: ${closed} stay${closed === 1 ? "" : "s"} that ended before today ${closed === 1 ? "was" : "were"} still checked in, now checked out`, `${env.url}/main.aspx?appid=${env.appId}&pagetype=entitylist&etn=${BOOKINGS.entity}`);
      }
      if (failed) {
        this.#endedStaysDay = null;
        console.warn(`[dynamics] ${failed} stay${failed === 1 ? "" : "s"} that ended could not be checked out: ${lastError}`);
      }
    } catch (error) {
      this.#endedStaysDay = null;
      console.warn(`[dynamics] stays that ended: ${error.message}`);
    }
  }

  // --- Messages on the guest's timeline (Customer Service) ----------------------------------------------------------

  /**
   * Whether the Customer Service environment's data is linked to Microsoft Fabric (Link to Microsoft Fabric / Azure
   * Synapse Link profiles in Dataverse), read from Dataverse and cached for ten minutes. Null without Customer Service.
   */
  async fabricLink() {
    const env = this.#envs.service;
    if (!env) return null;
    if (this.#fabricLink && Date.now() - this.#fabricLink.at < FABRIC_LINK_MS) return this.#fabricLink.value;
    const region = REGION[new URL(env.url).hostname.split(".")[1]] ?? null;
    let value;
    try {
      const installed = await env.dv.get("EntityDefinitions(LogicalName='msdyn_synapselinkprofile')?$select=LogicalName").then(
        () => true,
        (error) => {
          if (error.status === 404) return false;
          throw error;
        },
      );
      const profiles = installed ? (await env.dv.get("msdyn_synapselinkprofiles?$top=10")).value : [];
      value = { checked: true, installed, linked: profiles.length > 0, profiles: profiles.map((p) => ({ name: p.msdyn_name ?? p.msdyn_profilename ?? "Link profile", active: p.statecode === 0, since: p.createdon ?? null })), region, environment: env.url, error: null };
    } catch (error) {
      value = { checked: false, installed: null, linked: null, profiles: [], region, environment: env.url, error: clip(String(error.message), 160) };
      // No answer from Dynamics 365: asked again next time instead of kept for ten minutes.
      if (offline(error)) return value;
    }
    this.#fabricLink = { at: Date.now(), value };
    return value;
  }

  /**
   * A task on a mission's case in Customer Service (a designed scenario's Dynamics 365 step). While Dynamics 365 is away,
   * or the case is not written yet, the task waits with the mission ("queued") and is written on its case later.
   */
  async missionTask(workflowId, { subject, description, agent, step = null }) {
    const service = this.#envs.service;
    if (!service) return { status: "preview", detail: "Dynamics 365 Customer Service is not connected: shown here only" };
    const w = workflows.get(workflowId);
    if (w?.crm && w.crm.mode !== "live") return { status: "preview", detail: "This mission is not mirrored to Dynamics 365: shown here only" };
    // Every mission is a case: it is created a few seconds after the mission starts (not while Dynamics 365 is away).
    for (let i = 0; i < 25 && !this.#links.missions[workflowId]?.id && !dynamicsHealth.blocked(service.url); i++) {
      if (i === 5 && w) this.#missionChanged(w);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const task = { subject, description, agent, step };
    const link = this.#links.missions[workflowId];
    if (!link?.id) return this.#taskLater(workflowId, task);
    const guest = w?.guestId ? crm.get(w.guestId) : null;
    const row = await this.#run("service", `task on ${workflowId}`, (env) => env.dv.post("tasks?$select=activityid", this.#taskBody(workflowId, link.id, guest, task), RETURN));
    if (!row && service.offline) return this.#taskLater(workflowId, task);
    if (!row) return { status: "failed", detail: `Dynamics 365 did not accept the task: ${this.#envs.service.error ?? "see the server log"}` };
    this.#tally("task");
    const url = this.#recordUrl("service", "task", row.activityid);
    this.#event("service", "task", `Task on case ${link.ticket}: ${subject}`, url);
    return { status: "done", detail: `Task created on case ${link.ticket}: ${subject}`, url, id: row.activityid };
  }

  #taskBody(workflowId, incidentId, guest, { subject, description, agent }) {
    return {
      subject: clip(tagged(masked(subject, guest)), 200),
      description: clip(masked(`${description || subject}\n\nRecorded by ${agent}, AI agent of ${config.hotel.name}, during mission ${workflowId}.`, guest), 4000),
      scheduledend: new Date(Date.now() + 4 * 3_600_000).toISOString(),
      "regardingobjectid_incident_task@odata.bind": `/incidents(${incidentId})`,
    };
  }

  /** A mission's task kept with the mission until its case can take it (#writeTasks writes it, oldest first). */
  #taskLater(workflowId, { subject, description, agent, step }) {
    (this.#links.tasks[workflowId] ??= []).push({ subject, description, agent, step, at: new Date().toISOString() });
    this.#save();
    const w = workflows.get(workflowId);
    if (w) this.#missionChanged(w);
    const away = dynamicsHealth.blocked(this.#envs.service.url);
    return { status: "queued", detail: `${away ? "Dynamics 365 is reconnecting" : "The mission's case is not in Dynamics 365 yet"}: the task “${clip(subject, 120)}” waits with the mission and is written on its case as soon as ${away ? "Dynamics 365 answers again" : "the case is there"}` };
  }

  /** The tasks the agents recorded before the mission's case could take them: written on it now, oldest first. */
  async #writeTasks(env, w, kase, guest) {
    const list = this.#links.tasks?.[w.id];
    while (list?.length) {
      const task = list[0];
      try {
        const row = await env.dv.post("tasks?$select=activityid", this.#taskBody(w.id, kase.id, guest, task), RETURN);
        const url = this.#recordUrl("service", "task", row.activityid);
        this.#tally("task");
        this.#event("service", "task", `Task on case ${kase.number}: ${task.subject}`, url);
        // The step that recorded it shows the task now.
        if (task.step) await workflows.update(w.id, (x) => void Object.assign(x.steps?.find((s) => s.key === task.step) ?? {}, { sync: "done", detail: `Task created on case ${kase.number}: ${task.subject}`, d365Url: url, d365Id: row.activityid })).catch(() => {});
      } catch (error) {
        // Dynamics 365 refused it (a case closed there, say): it is not tried again. No answer: it waits.
        if (!(error instanceof DataverseError)) throw error;
        console.warn(`[dynamics] ${w.id} · task “${clip(task.subject, 60)}”: ${error.message}`);
      }
      list.shift();
      this.#save();
    }
    if (list && !list.length) delete this.#links.tasks[w.id];
  }

  #messageChanged(channel, m) {
    const env = this.#envs.service;
    if (!env?.activities || !m?.guestId || skipped(m.guestId) || !SETTLED.has(m.status) || m.handset) return;
    // A mission's emails and messages are logged on its case (the mission's CRM operations).
    if (m.workflowId && workflows.get(m.workflowId)?.crm?.mode === "live") return;
    const inboundMessage = m.direction === "in";
    const toGuest = channel === "email" ? m.to?.role === "Hotel guest" : inboundMessage || (m.role ?? "Hotel guest") === "Hotel guest";
    if (!toGuest) return;
    const key = `${channel}:${m.id}`;
    if (this.#links.messages[key]) return;
    this.#links.messages[key] = { pending: true };
    this.#run("service", `message ${key}`, async (env) => {
      const guest = crm.get(m.guestId);
      if (!guest) return true;
      const inbound = m.direction === "in";
      const agent = AGENTS[m.agentKey]?.name ?? AGENTS.concierge.name;
      const text = m.text;
      const row = await env.dv.post(
        "tasks?$select=activityid",
        {
          subject: clip(masked(`${MESSAGE_LABEL[channel]} ${inbound ? "from" : "to"} ${fullName(guest)}${channel === "email" ? `: ${m.subject}` : inbound ? "" : ` by ${agent}`}`, guest), 200),
          description: clip(masked(`${inbound ? "Guest wrote" : `${agent} (AI) sent`} on ${MESSAGE_LABEL[channel]}:\n${text ?? ""}`, guest), 4000),
          actualend: m.sentAt ?? m.createdAt ?? new Date().toISOString(),
          "regardingobjectid_contact_task@odata.bind": `/contacts(${await this.#contactId(env, guest)})`,
        },
        RETURN,
      );
      await env.dv.patch(`tasks(${row.activityid})`, { statecode: 1, statuscode: 5 });
      this.#links.messages[key] = { id: row.activityid, guestId: guest.id };
      this.#tally("message");
      this.#event("service", "message", `${MESSAGE_LABEL[channel]} ${inbound ? "from" : "to"} ${fullName(guest)} on the guest's timeline`, this.#recordUrl("service", "task", row.activityid));
      return true;
    }).then((done) => done === null && delete this.#links.messages[key]);
  }

  /**
   * Reconciliation: reads today's live bookings back from the GuestBooking table and compares each with the app; any
   * difference (a missed update, a record changed by hand) is written again, so Dynamics 365 always matches the hotel.
   */
  async #reconcile() {
    const env = this.#envs.service;
    if (!env?.bookings) return;
    const started = Date.now();
    await this.#run("service", "reconcile", async () => {
      const rows = (await env.dv.get(`${BOOKINGS.set}?$select=cr9ef_bookingref,cr9ef_bookingstatus,cr9ef_roomtype&$filter=cr9ef_recordsource eq ${SOURCE.live.value}&$top=500`)).value;
      const byRef = new Map(rows.map((r) => [r.cr9ef_bookingref, r]));
      const drift = [];
      for (const guest of crm.list()) {
        const b = guest.booking;
        if (skipped(guest.id) || !b?.confirmation) continue;
        const row = byRef.get(b.confirmation);
        if (!row || row.cr9ef_bookingstatus !== BOOKING_STATUS[b.status]?.value) drift.push(guest.id);
      }
      for (const id of drift) {
        this.#written.delete(`service:booking:${id}`);
        this.#syncBooking(id, true);
      }
      this.#reconciled = { at: new Date().toISOString(), checked: crm.list().filter((g) => !skipped(g.id)).length, drift: drift.length, ms: Date.now() - started };
      if (drift.length) this.#event("service", "reconcile", `Reconciliation: ${drift.length} booking${drift.length === 1 ? "" : "s"} differed from the app and ${drift.length === 1 ? "was" : "were"} written again`);
      return true;
    });
  }

  /**
   * The hotel's reservation ledger in the GuestBooking table: every booking from two weeks back to three weeks ahead,
   * upserted by its confirmation (the table's alternate key) in batches, six at a time and outside the live sync chain.
   * Rows whose content has not changed since they were last written are skipped; statuses are those of the hotel clock
   * at the time of the run. A batch that fails completely ends the run (Dynamics 365 is unreachable); it runs again later.
   */
  async syncReservations() {
    const env = this.#envs.service;
    // A test copy (D365_ONLY_GUESTS) never writes the shared ledger, whoever asks.
    if (!env?.bookings || this.#ledger.running || testMode()) return { ...this.#ledger };
    this.#ledger.running = true;
    const today = hotelToday();
    const from = addDays(today, -LEDGER.daysBack);
    const to = later(LEDGER.until, addDays(today, LEDGER.daysAhead));
    Object.assign(this.#ledger, { lastRunAt: new Date().toISOString(), finishedAt: null, total: 0, synced: 0, written: 0, failed: 0, lastError: null, window: { from, to } });
    let hashes = {};
    const saveHashes = () => this.#ledgerWrite(JSON.stringify({ version: 1, url: env.url, at: new Date().toISOString(), hashes }));
    try {
      if (this.#ledgerHashes?.url !== env.url) {
        const saved = await readJson(LEDGER_FILE);
        this.#ledgerHashes = { url: env.url, hashes: saved?.url === env.url ? (saved.hashes ?? {}) : {} };
      }
      hashes = this.#ledgerHashes.hashes;
      const rows = reservations.overlapping(from, to, { today, now: hotelClock.minutes() });
      // Bookings of the app's own guests (the autopilot brings ledger guests in) are written by the guest sync.
      const own = new Set(crm.list().map((g) => g.booking?.confirmation).filter(Boolean));
      const todo = rows.filter((r) => !own.has(r.confirmation)).map((r) => ({ ref: r.confirmation, record: ledgerRecord(r) })).map((x) => ({ ...x, hash: digest(x.record) })).filter((x) => hashes[x.ref] !== x.hash);
      Object.assign(this.#ledger, { total: rows.length, synced: rows.length - todo.length });
      this.#soon("updated", 1000, () => this.emit("updated"));
      const currency = env.currencyId ? { "transactioncurrencyid@odata.bind": `/transactioncurrencies(${env.currencyId})` } : {};
      let pauseUntil = 0;
      const upsert = async ({ ref, record, hash }) => {
        try {
          await env.dv.patch(`${BOOKINGS.set}(${BOOKINGS.key}=${odataString(ref)})`, { ...record, ...currency, cr9ef_syncedon: new Date().toISOString() });
          hashes[ref] = hash;
          this.#ledger.synced += 1;
          this.#ledger.written += 1;
          this.#tally("ledger");
          return true;
        } catch (error) {
          this.#ledger.failed += 1;
          this.#ledger.lastError = String(error.message).slice(0, 300);
          // Still throttled after the client's own Retry-After waits: rest a minute before the next batch.
          if (error.status === 429) pauseUntil = Date.now() + LEDGER.pauseMs;
          return false;
        }
      };
      for (let i = 0; i < todo.length; i += LEDGER.batch) {
        const started = Date.now();
        const batch = todo.slice(i, i + LEDGER.batch);
        let next = 0;
        let ok = 0;
        await Promise.all(
          Array.from({ length: LEDGER.concurrency }, async () => {
            while (next < batch.length) if (await upsert(batch[next++])) ok += 1;
          }),
        );
        if ((i / LEDGER.batch) % 10 === 9) saveHashes();
        this.#soon("updated", 1000, () => this.emit("updated"));
        if (!ok) {
          console.error(`[dynamics] reservation ledger stopped after ${this.#ledger.written} rows: ${this.#ledger.lastError}`);
          break;
        }
        const wait = Math.max(started + (batch.length / LEDGER.perSecond) * 1000, pauseUntil) - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      }
    } finally {
      Object.assign(this.#ledger, { running: false, finishedAt: new Date().toISOString() });
      const { written, failed, total } = this.#ledger;
      if (written) saveHashes();
      if (written || failed) this.#event("service", "ledger", `Reservation ledger: ${written} of ${total} bookings written to the GuestBooking table${failed ? ` · ${failed} failed` : ""}`, `${env.url}/main.aspx?appid=${env.appId}&pagetype=entitylist&etn=${BOOKINGS.entity}`);
      else this.#soon("updated", 1000, () => this.emit("updated"));
    }
    return { ...this.#ledger };
  }

  /** Connection state, counts and the links the console opens records with. */
  status() {
    const envs = this.#envs;
    const record = (key, entity, id) => (envs[key] && id ? `${envs[key].url}/main.aspx?appid=${envs[key].appId}&pagetype=entityrecord&etn=${entity}&id=${id}` : null);
    const view = (env) => `${env.url}/main.aspx?appid=${env.appId}&pagetype=entitylist&etn=${VIEWS[env.key][0]}${env.viewId ? `&viewid=${env.viewId}&viewType=1039` : ""}`;
    const pick = (map, build) => Object.fromEntries(Object.entries(map).flatMap(([id, link]) => (link?.id ? [[id, build(link)]] : [])));
    const extras = (env) =>
      env.key === "service"
        ? {
            bookings: env.bookings ? `${env.url}/main.aspx?appid=${env.appId}&pagetype=entitylist&etn=${BOOKINGS.entity}` : null,
            dashboard: env.dashboardId ? `${env.url}/main.aspx?appid=${env.appId}&pagetype=dashboard&id=${env.dashboardId}` : null,
          }
        : {};
    const conversation = (id) => {
      const key = this.#activityKeys().find((k) => this.#conversationLink(id, k)?.id);
      const link = key && this.#conversationLink(id, key);
      return link ? [[id, { url: record(key, link.entity, link.id), label: `${link.entity === "task" ? "Task" : "Phone call"} · ${LABEL[key]}` }]] : [];
    };
    return {
      enabled: this.enabled,
      environments: Object.fromEntries(Object.values(envs).map((env) => [env.key, { label: LABEL[env.key], url: env.url, ok: env.ok, error: env.error, at: env.at, reconnecting: dynamicsHealth.blocked(env.url), hotel: env.hotel !== false, view: view(env), totals: this.#totals[env.key] ?? null, ...extras(env) }])),
      // Whether Dynamics 365 answers, and how many changes wait to be written while it does not (server/d365-health.js).
      sync: dynamicsHealth.view(Object.values(envs).map((env) => env.url)),
      handoffsIn: this.#handoffKey(),
      reconciled: this.#reconciled,
      ledger: { ...this.#ledger },
      imports: (this.#links.imports ?? []).slice(0, IMPORT.recent),
      counts: { guests: Object.keys(this.#links.guests).length, conversations: Object.keys(this.#links.conversations).length, cases: Object.keys(this.#links.missions).length, handoffs: Object.keys(this.#links.handoffs).length, upsells: Object.keys(this.#links.upsells).length, bookings: Object.keys(this.#links.bookings).length, messages: Object.keys(this.#links.messages ?? {}).length },
      today: this.#daily.date === hotelToday() ? { ...this.#daily, counts: { ...this.#daily.counts } } : { date: hotelToday(), counts: {}, lastAt: null },
      setup: envs.service ? { departments: Object.values(DEPARTMENTS).filter((d) => envs.service.queues?.[d.queue]).length, of: Object.keys(DEPARTMENTS).length, categories: Boolean(envs.service.subjects?.[SUBJECT_ROOT]), bookingLookup: Boolean(envs.service.caseBooking) } : null,
      testMode: testMode() ? { only: [...config.dynamics.onlyGuests], tag: config.dynamics.testTag || null } : null,
      events: this.#events,
      links: {
        guests: Object.fromEntries(Object.entries(this.#links.guests).map(([id, ids]) => [id, Object.fromEntries(Object.entries(ids).map(([key, contactId]) => [key, record(key, "contact", contactId)]))])),
        bookings: pick(this.#links.bookings, (l) => ({ url: record("service", BOOKINGS.entity, l.id), ref: l.ref })),
        conversations: Object.fromEntries(Object.keys(this.#links.conversations).flatMap(conversation)),
        missions: pick(this.#links.missions, (l) => ({ url: record("service", "incident", l.id), ticket: l.ticket, closed: Boolean(l.closed) })),
        handoffs: pick(this.#links.handoffs, (l) => ({ url: record(l.env ?? "contactCenter", "incident", l.id), ticket: l.ticket, closed: Boolean(l.closed), resolution: l.resolution ?? null, label: LABEL[l.env ?? "contactCenter"] })),
      },
    };
  }

  /** An environment's address and what the CRM pages need to query it and link to its records (null when not set up). */
  environment(key) {
    const env = this.#envs[key];
    if (!env) return null;
    const { url, appId, appName, ok, error, at, qarRate, currencyId, bookings, activities, dashboardId, viewId, missionsQueueId, relationsQueueId } = env;
    return { key, label: LABEL[key], url, appId, appName: appName ?? APP_NAME[APP[key]], ok, error, at, qarRate: qarRate ?? 1, currencyId, bookings, activities, dashboardId, viewId, missionsQueueId, relationsQueueId };
  }

  /** A record's address in its environment's app. */
  recordLink(key, entity, id) {
    return this.#recordUrl(key, entity, id);
  }

  /**
   * A read-only Web API query for the console's CRM pages: `path` is always built by the server from validated input,
   * never taken from a browser. Answers are reused for 30 seconds (`maxAgeMs` asks for a fresher one); a caller waits at
   * most 8 seconds, while a slower answer is still kept for the next look.
   */
  read(key, path, { formatted = false, pageSize = 0, maxAgeMs = READ.cacheMs } = {}) {
    const env = this.#envs[key];
    if (!env) return Promise.reject(Object.assign(new Error(`${LABEL[key] ?? "Dynamics 365"} is not connected`), { status: 503, expose: true }));
    const prefer = [formatted && FORMATTED.Prefer, pageSize && `odata.maxpagesize=${pageSize}`].filter(Boolean).join(",");
    const id = `${key}|${prefer}|${path}`;
    let entry = this.#reads.get(id);
    if (!entry || (entry.at && Date.now() - entry.at > maxAgeMs)) {
      if (this.#reads.size >= READ.max) for (const [k, e] of this.#reads) if (e.at && Date.now() - e.at > READ.cacheMs) this.#reads.delete(k);
      const fresh = { at: 0 };
      fresh.work = env.dv.request("GET", path, { headers: prefer ? { Prefer: prefer } : {}, timeoutMs: READ.timeoutMs }).then(
        (value) => {
          fresh.at = Date.now();
          return value;
        },
        (error) => {
          if (this.#reads.get(id) === fresh) this.#reads.delete(id);
          throw error;
        },
      );
      this.#reads.set(id, fresh);
      entry = fresh;
    }
    if (entry.at) return entry.work;
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(`${LABEL[key]} is taking too long to answer: try again in a moment`), { status: 504, expose: true })), READ.timeoutMs);
    });
    return Promise.race([entry.work, late]).finally(() => clearTimeout(timer));
  }

  async #connect(env) {
    try {
      env.userId = (await env.dv.get("WhoAmI")).UserId;
      env.userName = (await env.dv.get(`systemusers(${env.userId})?$select=fullname`).catch(() => null))?.fullname ?? null;
      // With the Dynamics 365 apps or Dataverse only (no case table): found once per environment and kept (server/dataverse-only.js).
      env.flavour = await flavourOf(env.url, env.dv);
      await this.#resolveApp(env);
      const [entity, name] = VIEWS[env.key];
      env.viewId = (await env.dv.get(`savedqueries?$select=savedqueryid&$filter=name eq ${odataString(name)} and returnedtypecode eq '${entity}'`).catch(() => null))?.value?.[0]?.savedqueryid ?? null;
      const queues = (await env.dv.get(`queues?$select=queueid,name&$filter=startswith(name,'Al Thuraya')`)).value;
      env.queues = Object.fromEntries(queues.map((q) => [q.name, q.queueid]));
      env.missionsQueueId = env.queues[QUEUE.missions] ?? null;
      env.relationsQueueId = env.queues[QUEUE.relations] ?? null;
      if (env.key === "service") {
        // Case categories (subjects under the hotel's root) and the case's lookup to the booking (scripts/d365-setup.js).
        const subjects = (await env.dv.get("subjects?$select=subjectid,title,_parentsubject_value&$top=500").catch(() => null))?.value ?? [];
        const root = subjects.find((s) => s.title === SUBJECT_ROOT && !s._parentsubject_value);
        env.subjects = root ? Object.fromEntries([[SUBJECT_ROOT, root.subjectid], ...subjects.filter((s) => s._parentsubject_value === root.subjectid).map((s) => [s.title, s.subjectid])]) : {};
        env.caseBooking = await env.dv.get(`EntityDefinitions(LogicalName='incident')/Attributes(LogicalName='${CASE_BOOKING.toLowerCase()}')?$select=LogicalName`).then(() => true, () => false);
      }
      if (env.key !== "contactCenter") {
        const qar = (await env.dv.get("transactioncurrencies?$select=transactioncurrencyid,exchangerate&$filter=isocurrencycode eq 'QAR'")).value[0];
        env.currencyId = qar?.transactioncurrencyid ?? null;
        // Dataverse adds up money in the environment's base currency (USD here): totals are turned back into QAR.
        env.qarRate = qar?.exchangerate ?? 1;
        env.activities = await env.dv.get("EntityDefinitions(LogicalName='phonecall')/Attributes(LogicalName='thur_conversationid')?$select=LogicalName").then(() => true, () => false);
      }
      // The GuestBooking table is there and the app's role may use it (scripts/d365-setup.js).
      if (env.key === "service") env.bookings = await env.dv.get(`${BOOKINGS.set}?$select=${BOOKINGS.id}&$top=1`).then(() => true, () => false);
      env.hotel = await this.#hotelTables(env);
      this.#ok(env);
    } catch (error) {
      this.#failed(env, "connect", error);
    }
  }

  /**
   * Whether the environment has the hotel edition's own columns (scripts/d365-setup.js): one with QNBN's tables alone has
   * none, so the hotel's guests, mission cases, hand-offs and notes are neither written nor read there (said once).
   */
  async #hotelTables(env) {
    const found = await env.dv.get("EntityDefinitions(LogicalName='contact')/Attributes(LogicalName='thur_guestid')?$select=LogicalName").then(
      () => true,
      (error) => ([400, 404].includes(error.status) ? false : null),
    );
    if (found === false && env.hotel !== false) console.log(`[dynamics] ${LABEL[env.key]} has no hotel edition tables (QNBN's only): the hotel's guests, mission cases and notes are not synced there`);
    return found ?? env.hotel ?? true;
  }

  /** An environment answers again after an outage: it connects if it never did, then what waited for it is written. */
  async #answersAgain(key) {
    const envs = Object.values(this.#envs).filter((env) => dynamicsHealth.key(env.url) === key);
    // It answered: connected again at once (one that never connected connects now) and its counts are read again.
    await Promise.all(envs.map((env) => (env.userId ? this.#ok(env) : this.#connect(env))));
    this.#refreshTotals();
    await this.#everyGuest(true);
    for (const c of crm.listConversations().filter((x) => x.guestId && x.status !== "live" && Date.now() - Date.parse(x.startedAt) < RECENT_MS)) this.#conversationChanged(c);
    // The missions' cases are Customer Service's: their records that waited are written, and the cases of missions
    // cleared while it was away (a demo reset) are cancelled.
    if (!envs.includes(this.#envs.service)) return;
    this.#retryMissions();
    this.#cancelOpenCases("The mission was cleared in the app (demo reset or a new hotel day)", (id) => !workflows.get(id));
  }

  /** The missions' records and tasks waiting to be written (today's missions), for the screens' "waiting to sync". */
  #waitingOps() {
    const since = new Date(Date.now() - RECENT_MS).toISOString();
    const ops = workflows.list().reduce((n, w) => n + (w.createdAt > since && w.crm?.mode === "live" ? (w.crm.ops?.filter((op) => op.state === "pending").length ?? 0) : 0), 0);
    return ops + Object.entries(this.#links.tasks ?? {}).reduce((n, [id, list]) => n + (workflows.get(id) ? list.length : 0), 0);
  }

  /** The app records open in: the hotel's own Customer Service app once it exists, else the standard one. */
  async #resolveApp(env) {
    const names = [APP[env.key], ...(env.key === "service" ? [HOTEL_APP.uniquename] : [])];
    const apps = (await env.dv.get(`appmodules?$select=appmoduleid,uniquename&$filter=${names.map((n) => `uniquename eq '${n}'`).join(" or ")}`).catch(() => null))?.value ?? [];
    const hotelApp = apps.find((a) => a.uniquename === HOTEL_APP.uniquename);
    env.appId = hotelApp?.appmoduleid ?? apps.find((a) => a.uniquename === APP[env.key])?.appmoduleid ?? APP_ID[APP[env.key]];
    env.appName = hotelApp ? HOTEL_APP.name : APP_NAME[APP[env.key]];
    if (env.key === "service") env.dashboardId = (await env.dv.get(`systemforms?$select=formid&$filter=type eq 0 and name eq ${odataString(HOTEL_APP.dashboard)}`).catch(() => null))?.value?.[0]?.formid ?? null;
  }

  #ok(env) {
    // Work that let its own reads fail while Dynamics 365 is away does not make it connected again.
    if (dynamicsHealth.blocked(env.url)) return;
    // After an outage server/d365-health.js says once for the environment that it answers again.
    if (env.ok === false && !env.offline) console.log(`[dynamics] ${LABEL[env.key]} · connected again`);
    env.ok = true;
    env.offline = false;
    env.error = null;
    env.at = new Date().toISOString();
  }

  #failed(env, what, error) {
    const cause = error.cause?.code ?? error.cause?.message;
    const message = `${what}: ${error.message}${cause && !error.message.includes(cause) ? ` (${cause})` : ""}`.slice(0, 300);
    // No answer (a deleted environment, a laptop asleep, a network change): server/d365-health.js logs that once for the
    // environment, and the changes wait until it answers again.
    const away = offline(error);
    const repeat = away || (env.ok === false && !(error instanceof DataverseError));
    env.ok = false;
    env.offline = away;
    env.error = away ? `Reconnecting: ${dynamicsHealth.view([env.url]).reason ?? "it does not answer"}` : message;
    env.at = new Date().toISOString();
    if (!repeat) console.error(`[dynamics] ${LABEL[env.key]} · ${message}`);
    // An outage is the monitoring's incident; a write Dynamics 365 refused is in the audit log (once, like the console's line).
    if (!repeat) auditLog.record({ category: "integration", action: `Dynamics 365 refused a change: ${clip(what, 80)}`, outcome: "failure", actor: { kind: "system", name: "Dynamics 365 sync" }, target: LABEL[env.key], detail: clip(message, 300), source: "dynamics", data: { env: env.key, status: error.status ?? null } });
  }

  /** Runs one change in an environment after the ones before it, so records are created before they are updated. */
  #run(key, what, work) {
    const env = this.#envs[key];
    if (!env) return Promise.resolve(null);
    const next = env.chain.then(() => work(env)).then(
      (result) => (this.#ok(env), result),
      (error) => (this.#failed(env, what, error), null),
    );
    env.chain = next;
    return next;
  }

  #soon(key, ms, work) {
    clearTimeout(this.#timers.get(key));
    this.#timers.set(key, setTimeout(() => (this.#timers.delete(key), work()), ms));
  }

  /** True when a record differs from what was last written for it. */
  #changed(key, value) {
    const hash = digest(value);
    if (this.#written.get(key) === hash) return false;
    this.#written.set(key, hash);
    return true;
  }

  #save() {
    this.#write(JSON.stringify({ version: 1, links: this.#links, events: this.#events, daily: this.#daily }, null, 2)).catch(() => {});
    this.#soon("updated", 1000, () => this.emit("updated"));
  }

  /** Counts a record written to Dynamics 365 today (by kind: case, task, note, booking, phonecall, email ...). */
  #tally(kind, n = 1) {
    const today = hotelToday();
    if (this.#daily.date !== today) this.#daily = { date: today, counts: {}, lastAt: null };
    this.#daily.counts[kind] = (this.#daily.counts[kind] ?? 0) + n;
    this.#daily.lastAt = new Date().toISOString();
  }

  /** One line in the console's live integration feed (`extra`: e.g. the conversation a logged call was). */
  #event(key, kind, text, url = null, extra = null) {
    this.#events.unshift({ at: new Date().toISOString(), env: key, label: LABEL[key], kind, text: clip(text, 160), url, ...extra });
    this.#events.length = Math.min(this.#events.length, EVENTS);
    this.#save();
    // The same line in the audit log: what the sync wrote to Dynamics 365, or took from it (a call's AI notes stay out).
    const said = kind === "activity" ? text.split(": ")[0] : text;
    auditLog.record({ category: "integration", action: FEED_ACTION[kind] ?? `Dynamics 365 sync: ${humanize(kind)}`, actor: { kind: "system", name: "Dynamics 365 sync" }, target: LABEL[key], detail: clip(said, 400), source: "dynamics", data: { env: key, kind, conversationId: extra?.conversationId ?? null } });
  }

  #recordUrl(key, entity, id) {
    const env = this.#envs[key];
    return env && id ? `${env.url}/main.aspx?appid=${env.appId}&pagetype=entityrecord&etn=${entity}&id=${id}` : null;
  }

  /** What is in each environment for the hotel (counts read from Dynamics 365, history included). */
  #refreshTotals() {
    const ID = { contacts: "contactid", accounts: "accountid", opportunities: "opportunityid", incidents: "incidentid", knowledgearticles: "knowledgearticleid", phonecalls: "activityid", tasks: "activityid", [BOOKINGS.set]: BOOKINGS.id };
    const count = async (env, set, filter) => (await env.dv.get(`${set}?$select=${ID[set]}&$filter=${filter}&$count=true&$top=1`))["@odata.count"] ?? 0;
    // Paid extras the AI sold (corporate deals, CP-…, are the sales team's).
    const upsells = "thur_reservationid ne null and statecode eq 1 and not startswith(thur_reservationid,'CP-')";
    const revenue = async (env) => ((await env.dv.get(`opportunities?$apply=filter(${upsells})/aggregate(actualvalue with sum as total)`)).value[0]?.total ?? 0) * (env.qarRate ?? 1);
    const bookingValue = async (env) => (await env.dv.get(`${BOOKINGS.set}?$apply=filter(statecode eq 0)/aggregate(cr9ef_totalvalue with sum as total,cr9ef_airevenue with sum as ai)`)).value[0] ?? {};
    const missions = "startswith(thur_missionid,'WF-')";
    const handoffs = "(startswith(thur_missionid,'T-') or startswith(thur_missionid,'HT-'))";
    const articles = ["knowledgearticles", "startswith(title,'Al Thuraya') and statecode eq 3"];
    const activities = { calls: ["phonecalls", "thur_conversationid ne null"], chats: ["tasks", "thur_conversationid ne null"] };
    const queries = (env) =>
      ({
        sales: { guests: ["contacts", "thur_guestid ne null"], accounts: ["accounts", "startswith(accountnumber,'AT-')"], ...activities, won: ["opportunities", upsells], pipeline: ["opportunities", "startswith(thur_reservationid,'CP-') and statecode eq 0"] },
        service: {
          guests: ["contacts", "thur_guestid ne null"],
          cases: ["incidents", missions],
          active: ["incidents", `${missions} and statecode eq 0`],
          resolved: ["incidents", `${missions} and statecode eq 1`],
          handoffs: ["incidents", handoffs],
          waiting: ["incidents", `${handoffs} and statecode eq 0`],
          articles,
          ...(env.activities ? activities : {}),
          ...(env.bookings
            ? { bookings: [BOOKINGS.set, "statecode eq 0"], inHouse: [BOOKINGS.set, `cr9ef_bookingstatus eq ${BOOKING_STATUS.CheckedIn.value}`], live: [BOOKINGS.set, `cr9ef_recordsource eq ${SOURCE.live.value}`], selfCheckIns: [BOOKINGS.set, `cr9ef_checkinmethod eq ${CHECK_IN.kiosk.value}`] }
            : {}),
        },
        contactCenter: { guests: ["contacts", "thur_guestid ne null"], cases: ["incidents", "thur_missionid ne null"], active: ["incidents", "thur_missionid ne null and statecode eq 0"], articles },
      })[env.key];
    return Promise.all(
      Object.values(this.#envs).map((env) =>
        this.#run(env.key, "totals", async () => {
          // Not while it does not answer: the counts read last stay until it answers again (server/d365-health.js).
          if (dynamicsHealth.blocked(env.url)) return;
          // Dynamics 365 was unreachable when the app started: connect now.
          if (!env.userId) await this.#connect(env);
          else await this.#resolveApp(env);
          const entries = await Promise.all(Object.entries(queries(env)).map(async ([name, [set, filter]]) => [name, await count(env, set, filter).catch(() => null)]));
          if (env.key === "sales") entries.push(["revenue", await revenue(env).catch(() => null)]);
          if (env.key === "service" && env.bookings) {
            const value = await bookingValue(env).catch(() => ({}));
            const rate = env.qarRate ?? 1;
            entries.push(["bookingValue", value.total == null ? null : value.total * rate], ["aiValue", value.ai == null ? null : value.ai * rate]);
          }
          this.#totals[env.key] = { ...Object.fromEntries(entries), at: new Date().toISOString() };
        }),
      ),
    ).then(() => this.emit("updated"));
  }

  // --- Guests: contacts in every environment, their bookings in the GuestBooking table (Customer Service) ----------

  /** Every guest again (start-up, demo reset, a new hotel day); `quiet` keeps a new day's re-dated bookings out of the feed. */
  async #everyGuest(quiet = false) {
    await Promise.all(crm.list().map((guest) => this.#guestChanged(guest, quiet)));
  }

  #guestChanged(guest, quiet = false) {
    if (!guest || skipped(guest.id)) return Promise.resolve();
    const record = contactRecord(guest);
    const writes = this.#distinct(Object.keys(this.#envs))
      .filter((key) => this.#changed(`${key}:contact:${guest.id}`, record))
      .map((key) => this.#run(key, `guest ${guest.id}`, (env) => this.#upsertContact(env, guest)).then((id) => id ?? this.#written.delete(`${key}:contact:${guest.id}`)));
    this.#handoffs(guest);
    this.#upsells(guest);
    return Promise.all([...writes, this.#syncBooking(guest.id, quiet)]);
  }

  /** The environments to write a guest to or read notes from (distinctRoles). */
  #distinct(keys) {
    return distinctRoles(this.#envs, keys);
  }

  /** The roles served by the same environment as `env` (itself included). */
  #sameAs(env) {
    return Object.values(this.#envs).filter((other) => dynamicsHealth.key(other.url) === dynamicsHealth.key(env.url));
  }

  async #upsertContact(env, guest) {
    const record = contactRecord(guest);
    const row = await env.dv.patch(`contacts(${byGuestId(guest.id)})?$select=contactid`, record, RETURN);
    this.#tally("contact");
    // The guest is one contact in the environment, whichever role it serves.
    for (const same of this.#sameAs(env)) this.#contactsWritten.set(`${same.key}:${guest.id}`, record);
    if (this.#links.guests[guest.id]?.[env.key] !== row.contactid) {
      const first = !this.#links.guests[guest.id];
      this.#links.guests[guest.id] = { ...this.#links.guests[guest.id], ...Object.fromEntries(this.#sameAs(env).map((same) => [same.key, row.contactid])) };
      if (first && env.key === "sales" && !this.#envs.service?.bookings) this.#event(env.key, "contact", `${fullName(guest)} is a contact with the hotel stay on it`, this.#recordUrl(env.key, "contact", row.contactid));
      this.#save();
    }
    return row.contactid;
  }

  #contactId(env, guest) {
    return this.#links.guests[guest.id]?.[env.key] ?? this.#upsertContact(env, guest);
  }

  /** A conversation or mission changed what the booking row shows (AI conversations, latest summary, missions). */
  #bookingSoon(guestId) {
    if (this.#envs.service?.bookings && !skipped(guestId)) this.#soon(`booking:${guestId}`, 3000, () => this.#syncBooking(guestId));
  }

  /** Creates or updates the guest's GuestBooking row, found by its booking reference (the table's alternate key). */
  #syncBooking(guestId, quiet = false) {
    const guest = crm.get(guestId);
    if (!this.#envs.service?.bookings || !guest?.booking?.confirmation || skipped(guestId)) return Promise.resolve();
    const record = bookingRecord(guest);
    const key = `service:booking:${guestId}`;
    if (!this.#changed(key, record)) return Promise.resolve();
    return this.#run("service", `booking ${record.cr9ef_bookingref}`, (env) => this.#writeBooking(env, guest, record, quiet)).then((done) => done === null && this.#written.delete(key));
  }

  /** The guest's booking row as it is now (written first when it changed), from inside the Customer Service chain. */
  async #bookingNow(env, guestId) {
    const guest = crm.get(guestId);
    if (!env.bookings || !guest?.booking?.confirmation || skipped(guestId)) return null;
    const record = bookingRecord(guest);
    const key = `service:booking:${guestId}`;
    const link = this.#links.bookings[guestId];
    if (!this.#changed(key, record) && link?.id && link.ref === guest.booking.confirmation) return link;
    try {
      return await this.#writeBooking(env, guest, record);
    } catch (error) {
      this.#written.delete(key);
      throw error;
    }
  }

  async #writeBooking(env, guest, record, quiet = false) {
    const guestId = guest.id;
    const b = guest.booking;
    const row = await env.dv.patch(
      `${BOOKINGS.set}(${BOOKINGS.key}=${odataString(b.confirmation)})?$select=${BOOKINGS.id}`,
      {
        ...record,
        [`${BOOKINGS.contact}@odata.bind`]: `/contacts(${await this.#contactId(env, guest)})`,
        ...(env.currencyId ? { "transactioncurrencyid@odata.bind": `/transactioncurrencies(${env.currencyId})` } : {}),
        cr9ef_syncedon: new Date().toISOString(),
      },
      RETURN,
    );
    const id = row[BOOKINGS.id];
    const before = this.#links.bookings[guestId];
    // What the app wrote last: a later difference in Dynamics 365 is a person's change (#pullBookings).
    this.#links.bookings[guestId] = { id, ref: b.confirmation, status: b.status, roomType: b.roomType, checkOut: b.checkOut, ai: record.cr9ef_airevenue, fields: Object.fromEntries(Object.keys(BOOKING_IN).map((c) => [c, record[c] ?? null])) };
    this.#tally("booking");
    const url = this.#recordUrl(env.key, BOOKINGS.entity, id);
    const name = fullName(guest);
    if (!before || before.ref !== b.confirmation) {
      if (!quiet || !before) this.#event(env.key, "booking", `${name}'s booking ${b.confirmation} is in the GuestBooking table: ${BOOKING_STATUS[b.status]?.label ?? b.status}, ${b.roomType}, ${b.checkIn} to ${b.checkOut}`, url);
    } else if (!quiet) {
      if (before.status !== b.status) this.#event(env.key, "booking", `Booking ${b.confirmation}: ${name} ${STAY_CHANGE[b.status] ?? humanize(b.status)}${b.status === "CheckedIn" && b.roomNumber ? ` to room ${b.roomNumber}${b.selfCheckIn ? " (passport self check-in)" : ""}` : ""}`, url);
      else if (before.roomType !== b.roomType) this.#event(env.key, "booking", `Booking ${b.confirmation}: ${name} upgraded to ${b.roomType}`, url);
      else if (before.checkOut !== b.checkOut) this.#event(env.key, "booking", `Booking ${b.confirmation}: ${name}'s stay now ends ${b.checkOut}`, url);
      else if (record.cr9ef_airevenue > (before.ai ?? 0)) this.#event(env.key, "booking", `Booking ${b.confirmation}: the AI concierge sold ${name} QAR ${(record.cr9ef_airevenue - (before.ai ?? 0)).toLocaleString("en-US")} of extras (QAR ${record.cr9ef_totalvalue.toLocaleString("en-US")} stay value)`, url);
    }
    this.#save();
    return this.#links.bookings[guestId];
  }

  async #hotelAccount(env) {
    if (env.accountId) return env.accountId;
    const found = (await env.dv.get(`accounts?$select=accountid&$filter=accountnumber eq '${HOTEL_ACCOUNT}'`)).value[0];
    env.accountId = found?.accountid ?? (await env.dv.post("accounts?$select=accountid", { name: config.hotel.name, accountnumber: HOTEL_ACCOUNT, description: "The hotel itself: customer of the cases for its building and facilities" }, RETURN)).accountid;
    return env.accountId;
  }

  // --- AI conversations: phone calls and tasks on the guest's timeline (Customer Service and Sales) ----------------

  /** Where conversations are logged, the main one first (it gets the feed line and the console's link). */
  #activityKeys(c = null) {
    // A mission's calls are logged on its case in Customer Service (the mission's CRM operations).
    const onCase = c?.workflowId && workflows.get(c.workflowId)?.crm?.mode === "live";
    // Sales in the same environment as Customer Service: a conversation is logged once, by Customer Service.
    return this.#distinct(["service", "sales"].filter((key) => this.#envs[key]?.activities)).filter((key) => !(onCase && key === "service"));
  }

  /** A conversation's activity in one environment (links saved before Customer Service logged them are Sales'). */
  #conversationLink(id, key) {
    const link = this.#links.conversations[id];
    if (!link) return null;
    if (link.entity) return key === "sales" ? link : null;
    return link[key] ?? null;
  }

  #conversationChanged(c) {
    if (c?.guestId && c.status !== "live") this.#bookingSoon(c.guestId);
    const keys = this.#activityKeys(c);
    if (!keys.length || !c?.guestId || skipped(c.guestId) || c.status === "live" || keys.every((key) => this.#conversationLink(c.id, key))) return;
    if (c.aiNotes) return this.#logConversation(c.id);
    if (!this.#waiting.has(c.id)) this.#waiting.set(c.id, setTimeout(() => this.#logConversation(c.id), NOTES_WAIT_MS));
  }

  #logConversation(id) {
    clearTimeout(this.#waiting.get(id));
    const keys = this.#activityKeys(crm.getConversation(id)).filter((key) => !this.#conversationLink(id, key));
    if (this.#waiting.get(id) === "logging" || !keys.length) return;
    this.#waiting.set(id, "logging");
    Promise.all(keys.map((key) => this.#run(key, `conversation ${id}`, (env) => this.#logConversationIn(env, id)))).finally(() => this.#waiting.delete(id));
  }

  async #logConversationIn(env, id) {
    const c = crm.getConversation(id);
    const guest = c && crm.get(c.guestId);
    if (!guest) return;
    const chat = CHATS.has(c.channel);
    const set = chat ? "tasks" : "phonecalls";
    const entity = chat ? "task" : "phonecall";
    let activityId = (await env.dv.get(`${set}?$select=activityid&$filter=thur_conversationid eq ${odataString(id)}`)).value[0]?.activityid;
    if (!activityId) {
      const contact = `/contacts(${await this.#contactId(env, guest)})`;
      const n = c.aiNotes;
      const body = {
        subject: clip(masked(`${CHANNEL[c.channel] ?? humanize(c.channel)} · ${c.purposeLabel ?? humanize(c.purpose)}${n?.headline ? `: ${n.headline}` : ""}`, guest), 200),
        description: conversationText(c, guest),
        thur_conversationid: id,
        actualstart: c.connectedAt ?? c.startedAt,
        actualend: c.endedAt ?? c.startedAt,
        actualdurationminutes: Math.max(1, Math.round((c.durationSec ?? 0) / 60)),
        [`regardingobjectid_contact_${entity}@odata.bind`]: contact,
      };
      if (!chat) {
        const incoming = INCOMING.has(c.channel);
        Object.assign(body, {
          directioncode: !incoming,
          phonenumber: phoneOf(guest),
          phonecall_activity_parties: [
            { participationtypemask: 1, ...(incoming ? { "partyid_contact@odata.bind": contact } : { "partyid_systemuser@odata.bind": `/systemusers(${env.userId})` }) },
            { participationtypemask: 2, ...(incoming ? { "partyid_systemuser@odata.bind": `/systemusers(${env.userId})` } : { "partyid_contact@odata.bind": contact }) },
          ],
        });
      }
      activityId = (await env.dv.post(`${set}?$select=activityid`, body, RETURN)).activityid;
      await env.dv.patch(`${set}(${activityId})`, chat ? { statecode: 1, statuscode: 5 } : { statecode: 1, statuscode: INCOMING.has(c.channel) ? 4 : 2 });
      this.#tally(chat ? "message" : "phonecall");
    }
    const link = this.#links.conversations[id];
    this.#links.conversations[id] = { ...(link?.entity ? { sales: link } : link), [env.key]: { entity, id: activityId } };
    if (env.key === this.#activityKeys(c)[0]) this.#event(env.key, "activity", `${CHANNEL[c.channel] ?? humanize(c.channel)} with ${fullName(guest)} logged on the guest's timeline${c.aiNotes?.headline ? `: ${c.aiNotes.headline}` : ""}`, this.#recordUrl(env.key, entity, activityId), { conversationId: id });
    this.#save();
  }

  // --- Paid extras the AI booked: won opportunities (Sales) --------------------------------------------------------

  #upsells(guest) {
    if (!this.#envs.sales || this.#envs.sales.hotel === false) return;
    for (const item of upsellsOf(guest)) {
      if (this.#links.upsells[item.id]) continue;
      this.#links.upsells[item.id] = { pending: true };
      this.#run("sales", `upsell ${item.id}`, async (env) => {
        if (!env.currencyId) throw new Error("the QAR currency is missing (run scripts/d365-setup.js)");
        const contact = `/contacts(${await this.#contactId(env, guest)})`;
        const c = item.callId ? crm.getConversation(item.callId) : null;
        const row = await env.dv.patch(
          `opportunities(thur_reservationid=${odataString(item.id)})?$select=opportunityid,statecode`,
          {
            thur_reservationid: item.id,
            name: clip(`${item.name} · ${fullName(guest)}`, 300),
            "customerid_contact@odata.bind": contact,
            "transactioncurrencyid@odata.bind": `/transactioncurrencies(${env.currencyId})`,
            isrevenuesystemcalculated: false,
            estimatedvalue: item.value,
            estimatedclosedate: item.date ?? null,
            description: `Booked by ${AGENTS.concierge.name}, the hotel's AI concierge${c ? ` (${CHANNEL[c.channel] ?? humanize(c.channel)}, ${c.purposeLabel ?? humanize(c.purpose)})` : ""}, after the guest accepted the option and price.`,
          },
          RETURN,
        );
        if (row.statecode === 0) await env.dv.post("WinOpportunity", { Status: 3, OpportunityClose: { subject: `Won by ${AGENTS.concierge.name}, AI concierge`, actualrevenue: item.value, actualend: new Date().toISOString().slice(0, 10), "opportunityid@odata.bind": `/opportunities(${row.opportunityid})` } });
        this.#links.upsells[item.id] = { id: row.opportunityid, guestId: guest.id };
        this.#tally("opportunity");
        this.#event("sales", "opportunity", `Won opportunity: ${item.name} for ${fullName(guest)} (QAR ${item.value.toLocaleString("en-US")})`, this.#recordUrl("sales", "opportunity", row.opportunityid));
        this.#save();
      }).then((done) => done === null && delete this.#links.upsells[item.id]);
    }
  }

  // --- Missions: cases routed to the department that owns them, the agents' work recorded on them (Customer Service) -

  #missionChanged(w) {
    if (!w || !this.#envs.service || !CASE_TYPES.has(w.type) || w.crm?.legacy || crmMode(w) !== "live") return;
    const records = w.crm?.records ?? {};
    const plan = crmPlan(w);
    // A resolved case still takes the calls and emails that ended after it.
    const open = plan.ops.filter((op) => !op.external && !records[op.key]?.failed && (!records[op.key]?.id || (op.complete && !records[op.key].closed)) && (!records.resolve?.id || op.kind === "activity")).map((op) => op.key);
    const tasks = this.#links.tasks?.[w.id]?.length ?? 0;
    if (records.resolve?.id && !open.length && !tasks) return;
    const key = `service:mission:${w.id}`;
    if (!this.#changed(key, { record: caseRecord(w), department: plan.department, guest: w.guestId ?? null, open, tasks })) return;
    this.#run("service", `mission ${w.id}`, (env) => this.#syncMission(env, w.id)).then((done) => done === null && this.#written.delete(key));
  }

  /** Missions with CRM operations or tasks still to write (Dynamics 365 was busy or away, a call's summary was not ready): tried again. */
  #retryMissions() {
    const service = this.#envs.service;
    // Not while Dynamics 365 does not answer, nor after a refusal until a write there works again.
    if (!service || dynamicsHealth.blocked(service.url) || (service.ok === false && !service.offline)) return;
    const since = new Date(Date.now() - RECENT_MS).toISOString();
    const due = workflows.list().filter((w) => w.createdAt > since && w.crm?.mode === "live" && (this.#links.tasks?.[w.id]?.length || w.crm.ops?.some((op) => op.state === "pending" && (!w.crm.records?.resolve?.id || op.kind === "activity"))));
    for (const w of due.slice(0, 12)) {
      this.#written.delete(`service:mission:${w.id}`);
      this.#missionChanged(w);
    }
  }

  /**
   * Writes a mission's CRM operations: its case (registered and routed to the department's queue), then each task, note,
   * booking update and logged call or email once (keyed on the mission), and finally the case's resolution.
   */
  async #syncMission(env, id) {
    let w = workflows.get(id);
    if (!w || w.crm?.legacy || crmMode(w) !== "live") return true;
    if (w.crm?.records?.resolve?.id) return this.#logLate(env, w);
    const plan = crmPlan(w);
    const records = { ...(w.crm?.records ?? {}) };
    const changes = {};
    const put = (key, value) => void ((records[key] = value), (changes[key] = value));
    const stamp = () => ({ at: new Date().toISOString(), clock: hotelClock.hhmm() });
    const guest = w.guestId ? crm.get(w.guestId) : null;
    try {
      const kase = await this.#upsertCase(env, w, plan, guest);
      const caseUrl = this.#recordUrl("service", "incident", kase.id);
      if (records.case?.id !== kase.id) {
        const routed = kase.closed ? null : await this.#routeCase(env, kase.id, plan.department);
        put("case", { id: kase.id, number: kase.number, url: caseUrl, ...stamp(), department: routed?.department ?? null, queue: routed?.queue ?? null, contactUrl: kase.contactId ? this.#recordUrl("service", "contact", kase.contactId) : null, bookingUrl: kase.bookingId ? this.#recordUrl("service", BOOKINGS.entity, kase.bookingId) : null });
        if (!kase.closed) this.#event("service", "case", `Case ${kase.number} registered and assigned to ${routed ? DEPARTMENTS[routed.department].name : "the AI missions queue"}: ${w.title ?? w.label}`, caseUrl);
        // The case number shows in the console at once.
        await this.#mergeRecords(id, changes);
        for (const k of Object.keys(changes)) delete changes[k];
      } else if (!kase.closed && records.case.department && records.case.department !== plan.department) {
        // The request belongs to another department after triage: the case moves to its queue.
        const routed = await this.#routeCase(env, kase.id, plan.department, env.queues?.[DEPARTMENTS[records.case.department]?.queue]);
        if (routed) put("case", { ...records.case, department: routed.department, queue: routed.queue });
      }
      // Tasks the agents recorded before the case could take them go on it first.
      await this.#writeTasks(env, w, { ...kase, url: caseUrl }, guest);
      for (const op of plan.ops) {
        if (op.kind === "case" || op.kind === "resolve" || op.external) continue;
        const done = records[op.key];
        if (done?.failed) continue;
        if (done?.id) {
          if (op.kind === "task" && op.complete && !done.closed && !kase.closed) {
            await env.dv.patch(`tasks(${done.id})`, { statecode: 1, statuscode: 5 });
            put(op.key, { ...done, closed: true });
          }
          continue;
        }
        if (kase.closed) {
          put(op.key, { failed: true, error: "The case was closed in Dynamics 365 first", ...stamp() });
          continue;
        }
        const failures = `${id}:${op.key}`;
        try {
          const written = await this.#writeOp(env, w, op, { ...kase, url: caseUrl }, guest, plan);
          if (written) put(op.key, { ...written, ...stamp() });
          this.#opFailures.delete(failures);
        } catch (error) {
          // Dynamics 365 refused this record: tried again later, then shown as failed (the rest of the mission goes on).
          if (!(error instanceof DataverseError)) throw error;
          const n = (this.#opFailures.get(failures) ?? 0) + 1;
          this.#opFailures.set(failures, n);
          console.warn(`[dynamics] ${id} · ${op.key}: ${error.message}`);
          if (n >= 3) put(op.key, { failed: true, error: clip(error.message, 200), ...stamp() });
        }
      }
      // The case is resolved (or cancelled) once everything the agents did is on it.
      w = workflows.get(id) ?? w;
      const resolve = plan.ops.find((op) => op.kind === "resolve");
      // A call still going (an approval while the mission finished) is logged before the case is resolved.
      const talking = (w.calls ?? []).some((c) => ["claimed", "live"].includes(c.status) && Date.now() - Date.parse(c.startedAt ?? c.claimedAt ?? w.updatedAt) < CALL_HOLD_MS);
      const waiting = talking || plan.ops.some((op) => !["case", "resolve"].includes(op.kind) && !op.external && !records[op.key]?.id && !records[op.key]?.failed);
      if (resolve && !records.resolve?.id && !waiting) {
        const resolved = resolve.resolution === "resolved";
        if (kase.closed) put("resolve", { id: kase.id, number: kase.number, url: caseUrl, resolution: "closed", value: null, ...stamp() });
        else {
          await this.#closeOpenActivities(env, kase.id);
          const title = w.title ?? w.label;
          await this.#closeCase(env, kase.id, resolved, resolved ? `Resolved by the Al Thuraya AI agents: ${title}` : `${w.status === "rejected" ? "Rejected" : "Cancelled"}: ${title}`, masked([w.statusText, resolve.value && `Value created: ${resolve.value}.`].filter(Boolean).join("\n"), guest) || null);
          put("resolve", { id: kase.id, number: kase.number, url: caseUrl, resolution: resolve.resolution, value: resolve.value ?? null, ...stamp() });
          for (const op of plan.ops.filter((o) => o.kind === "task" && records[o.key]?.id && !records[o.key].closed)) put(op.key, { ...records[op.key], closed: true });
          this.#tally(resolved ? "resolved" : "cancelled");
          this.#event("service", "case-closed", `Case ${kase.number} ${resolved ? `resolved by the AI agents${resolve.value ? ` · ${resolve.value}` : ""}` : "cancelled"}: ${title}`, caseUrl);
        }
        this.#links.missions[id] = { ...this.#links.missions[id], closed: true };
        this.#save();
      }
    } finally {
      await this.#mergeRecords(id, changes);
    }
    return true;
  }

  /** A call or email that ended after the mission's case was resolved: logged on the resolved case. */
  async #logLate(env, w) {
    const records = w.crm.records;
    const head = records.case ?? records.resolve;
    const kase = { id: head.id, number: head.number, url: head.url };
    const guest = w.guestId ? crm.get(w.guestId) : null;
    const plan = crmPlan(w);
    const changes = {};
    const stamp = () => ({ at: new Date().toISOString(), clock: hotelClock.hhmm() });
    await this.#writeTasks(env, w, kase, guest);
    for (const op of plan.ops.filter((o) => o.kind === "activity" && !records[o.key]?.id && !records[o.key]?.failed)) {
      try {
        const written = await this.#writeOp(env, w, op, kase, guest, plan);
        if (written) changes[op.key] = { ...written, ...stamp(), late: true };
      } catch (error) {
        if (!(error instanceof DataverseError)) throw error;
        console.warn(`[dynamics] ${w.id} · ${op.key} after the case was resolved: ${error.message}`);
        changes[op.key] = { failed: true, error: clip(`Not logged: case ${kase.number} was already resolved (${error.message})`, 200), ...stamp() };
      }
    }
    await this.#mergeRecords(w.id, changes);
    return true;
  }

  /** Records the mission's CRM records on it (the console shows their numbers and links). */
  async #mergeRecords(id, changes) {
    if (!Object.keys(changes).length) return;
    await workflows.update(id, (x) => void (x.crm = { ...x.crm, records: { ...(x.crm?.records ?? {}), ...changes } }));
  }

  /** Creates or updates the mission's case (found by the mission's ID): the guest or the hotel, its category and booking. */
  async #upsertCase(env, w, plan, guest) {
    const link = this.#links.missions[w.id];
    if (link?.closed && link.id) return { id: link.id, number: link.ticket, closed: true };
    const contactId = guest ? await this.#contactId(env, guest) : null;
    const booking = guest && env.caseBooking ? await this.#bookingNow(env, guest.id) : null;
    const subjectId = env.subjects?.[plan.category] ?? env.subjects?.[SUBJECT_ROOT] ?? null;
    const record = {
      ...caseRecord(w),
      ...(contactId ? { "customerid_contact@odata.bind": `/contacts(${contactId})` } : { "customerid_account@odata.bind": `/accounts(${await this.#hotelAccount(env)})` }),
      ...(subjectId ? { "subjectid@odata.bind": `/subjects(${subjectId})` } : {}),
      ...(booking?.id ? { [`${CASE_BOOKING}@odata.bind`]: `/${BOOKINGS.set}(${booking.id})` } : {}),
    };
    const hash = digest(record);
    const found = { contactId, bookingId: booking?.id ?? null };
    if (link?.id && link.hash === hash) return { id: link.id, number: link.ticket, ...found };
    const key = `incidents(thur_missionid=${odataString(w.id)})?$select=incidentid,ticketnumber,statecode`;
    let row;
    try {
      row = await env.dv.patch(key, record, RETURN);
    } catch (error) {
      // A case closed in Dynamics 365 (by a person, or before a restart) can't change any more.
      const current = await env.dv.get(key).catch(() => null);
      if (current?.statecode > 0) {
        this.#links.missions[w.id] = { id: current.incidentid, ticket: current.ticketnumber, closed: true };
        this.#save();
        return { id: current.incidentid, number: current.ticketnumber, closed: true, ...found };
      }
      throw error;
    }
    if (!link?.id) this.#tally("case");
    this.#links.missions[w.id] = { id: row.incidentid, ticket: row.ticketnumber, closed: false, hash, guestId: w.guestId ?? null };
    this.#save();
    return { id: row.incidentid, number: row.ticketnumber, ...found };
  }

  /**
   * Puts the case in its department's queue (moving it from another queue when `fromQueueId` is given) with the app's
   * user as the one working it: the queue shows it worked by the AI agents. Null when the queue is missing or refused it.
   */
  async #routeCase(env, incidentId, department, fromQueueId = null) {
    const wanted = DEPARTMENTS[department];
    const queueId = env.queues?.[wanted.queue] ?? env.missionsQueueId;
    if (!queueId) return null;
    try {
      const item = await env.dv.post(`queues(${queueId})/Microsoft.Dynamics.CRM.AddToQueue`, {
        Target: { "@odata.type": "Microsoft.Dynamics.CRM.incident", incidentid: incidentId },
        ...(fromQueueId && fromQueueId !== queueId ? { SourceQueue: { "@odata.type": "Microsoft.Dynamics.CRM.queue", queueid: fromQueueId } } : {}),
      });
      if (item?.QueueItemId && env.userId) await env.dv.patch(`queueitems(${item.QueueItemId})`, { "workerid_systemuser@odata.bind": `/systemusers(${env.userId})` }).catch((error) => console.warn(`[dynamics] queue item worker: ${error.message}`));
      return { department: env.queues?.[wanted.queue] ? department : null, queue: env.queues?.[wanted.queue] ? wanted.queue : QUEUE.missions };
    } catch (error) {
      if (!(error instanceof DataverseError)) throw error;
      console.warn(`[dynamics] ${LABEL[env.key]} · queue: ${error.message}`);
      return null;
    }
  }

  /** One planned operation written to Dynamics 365: the record (id, number, link), null when not ready yet. */
  async #writeOp(env, w, op, kase, guest, plan) {
    const agent = AGENTS[op.actor]?.name ?? AGENTS[w.lead]?.name ?? "The AI agents";
    const signed = `${agent}, AI agent of ${config.hotel.name} · mission ${w.id}`;
    switch (op.kind) {
      case "note":
      case "route": {
        const row = await env.dv.post("annotations?$select=annotationid", { subject: clip(masked(op.subject, guest), 450), notetext: clip(masked(`${op.text ?? op.detail ?? op.subject}\n\n— ${signed}`, guest), 10_000), "objectid_incident@odata.bind": `/incidents(${kase.id})` }, RETURN);
        this.#tally("note");
        return { id: row.annotationid, number: kase.number, url: kase.url };
      }
      case "task": {
        const department = DEPARTMENTS[op.department ?? plan.department].name;
        const who = op.person ? `${op.person.name}${op.person.role ? ` (${op.person.role})` : ""}` : null;
        const row = await env.dv.post(
          "tasks?$select=activityid",
          {
            subject: clip(tagged(masked(`${op.subject} — ${department}${op.dueClock ? ` — due ${op.dueClock}` : ""}`, guest)), 200),
            description: clip(masked([`For ${who ? `${who}, ` : ""}${department}.`, op.text, `Created by ${signed}.`].filter(Boolean).join("\n\n"), guest), 2000),
            scheduledend: op.due ?? (op.dueClock ? dueAt(op.dueClock) : null) ?? new Date(Date.now() + 2 * 3_600_000).toISOString(),
            prioritycode: { 1: 2, 2: 1, 3: 0 }[plan.priority] ?? 1,
            "regardingobjectid_incident_task@odata.bind": `/incidents(${kase.id})`,
          },
          RETURN,
        );
        if (op.complete) await env.dv.patch(`tasks(${row.activityid})`, { statecode: 1, statuscode: 5 });
        this.#tally("task");
        return { id: row.activityid, number: kase.number, url: this.#recordUrl("service", "task", row.activityid), closed: Boolean(op.complete) };
      }
      case "booking": {
        if (!env.bookings) return { failed: true, error: "The GuestBooking table is not set up in Customer Service" };
        const guestId = op.created ? (w.data?.booking?.guestId ?? w.guestId) : w.guestId;
        const link = guestId ? await this.#bookingNow(env, guestId) : null;
        if (!link?.id) return { failed: true, error: "The guest has no booking to update" };
        await env.dv.post("annotations", { subject: clip(`Booking ${link.ref} ${op.created ? "created" : "updated"}`, 450), notetext: clip(masked(`${op.what}\n\n— ${signed}`, guest), 10_000), "objectid_incident@odata.bind": `/incidents(${kase.id})` });
        this.#tally("note");
        return { id: link.id, number: link.ref, url: this.#recordUrl("service", BOOKINGS.entity, link.id) };
      }
      case "activity":
        return this.#logOnCase(env, w, op, kase, guest, signed);
      default:
        return null;
    }
  }

  /** A mission's call, email or WhatsApp message on the case timeline (and on the guest's, when it was with the guest). */
  async #logOnCase(env, w, op, kase, guest, signed) {
    const contact = guest ? `/contacts(${await this.#contactId(env, guest)})` : null;
    const me = `/systemusers(${env.userId})`;
    const practice = op.practice ? "Practice run: recorded, not sent or dialled — an AI played the other side.\n\n" : "";
    const complete = async (set, id, statuscode) => void (await env.dv.patch(`${set}(${id})`, { statecode: 1, statuscode }));
    if (op.entity === "phonecall") {
      const c = crm.getConversation(op.conversationId);
      if (!c) return { failed: true, error: "The call's record is gone" };
      // Logged with the call's AI summary: a later sync logs it once the summary is there (or late).
      if (!c.aiNotes && Date.now() - Date.parse(c.endedAt ?? c.startedAt) < NOTES_WAIT_MS) return null;
      const withGuest = Boolean(contact) && op.contact === `guest:${w.guestId}`;
      let id = (await env.dv.get(`phonecalls?$select=activityid&$filter=thur_conversationid eq ${odataString(c.id)}`)).value[0]?.activityid;
      if (!id) {
        id = (
          await env.dv.post(
            "phonecalls?$select=activityid",
            {
              subject: clip(masked(op.subject, guest), 200),
              description: clip(`${practice}${conversationText(c, guest)}`, 2000),
              thur_conversationid: c.id,
              directioncode: true,
              phonenumber: withGuest ? phoneOf(guest) : null,
              actualstart: c.connectedAt ?? c.startedAt,
              actualend: c.endedAt ?? c.startedAt,
              actualdurationminutes: Math.max(1, Math.round((c.durationSec ?? 0) / 60)),
              "regardingobjectid_incident_phonecall@odata.bind": `/incidents(${kase.id})`,
              phonecall_activity_parties: [{ participationtypemask: 1, "partyid_systemuser@odata.bind": me }, ...(withGuest ? [{ participationtypemask: 2, "partyid_contact@odata.bind": contact }] : [])],
            },
            RETURN,
          )
        ).activityid;
        await complete("phonecalls", id, 2);
        this.#tally("phonecall");
      }
      const link = this.#links.conversations[c.id];
      this.#links.conversations[c.id] = { ...(link?.entity ? { sales: link } : link), service: { entity: "phonecall", id } };
      return { id, number: kase.number, url: this.#recordUrl("service", "phonecall", id) };
    }
    if (op.entity === "email") {
      const e = mailer.get(op.emailId);
      if (!e) return { failed: true, error: "The email's record is gone" };
      const toGuest = Boolean(contact) && op.toGuest;
      const recipient = `${e.to?.name ?? "the team"}${e.to?.role ? ` (${e.to.role})` : ""}`;
      const copies = op.copies?.length ? `\nAlso sent by ${op.copies.join(" and ")}.` : "";
      const html = (text) => String(text ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
      const body = html(masked(`${practice}To: ${recipient}${copies}\n\n${e.text ?? ""}\n\n— ${signed}`, guest));
      try {
        const id = (
          await env.dv.post(
            "emails?$select=activityid",
            {
              subject: clip(masked(e.subject, guest), 200),
              description: clip(body, 60_000),
              directioncode: true,
              "regardingobjectid_incident_email@odata.bind": `/incidents(${kase.id})`,
              email_activity_parties: [{ participationtypemask: 1, "partyid_systemuser@odata.bind": me }, ...(toGuest ? [{ participationtypemask: 2, "partyid_contact@odata.bind": contact }] : [])],
            },
            RETURN,
          )
        ).activityid;
        await complete("emails", id, 2);
        this.#tally("email");
        return { id, number: kase.number, url: this.#recordUrl("service", "email", id) };
      } catch (error) {
        // An identity that may not write emails logs it as a completed task instead.
        if (!(error instanceof DataverseError) || error.status !== 403) throw error;
      }
      const id = (await env.dv.post("tasks?$select=activityid", { subject: clip(masked(`Email to ${recipient}: ${e.subject}`, guest), 200), description: clip(masked(`${practice}${e.text ?? ""}\n\n— ${signed}`, guest), 2000), "regardingobjectid_incident_task@odata.bind": `/incidents(${kase.id})` }, RETURN)).activityid;
      await complete("tasks", id, 5);
      this.#tally("email");
      return { id, number: kase.number, url: this.#recordUrl("service", "task", id) };
    }
    if (op.entity === "task") {
      const m = whatsapp.get(op.messageId);
      if (!m) return { failed: true, error: "The message's record is gone" };
      const id = (await env.dv.post("tasks?$select=activityid", { subject: clip(masked(op.subject, guest), 200), description: clip(masked(`${practice}${m.text ?? ""}\n\n— ${signed}`, guest), 2000), "regardingobjectid_incident_task@odata.bind": `/incidents(${kase.id})` }, RETURN)).activityid;
      await complete("tasks", id, 5);
      this.#tally("message");
      return { id, number: kase.number, url: this.#recordUrl("service", "task", id) };
    }
    return null;
  }

  /** Completes the activities still open on a case (a case can't be resolved with open activities). */
  async #closeOpenActivities(env, incidentId) {
    const CLOSE = { task: ["tasks", 5], phonecall: ["phonecalls", 2], email: ["emails", 2] };
    const open = (await env.dv.get(`activitypointers?$select=activityid,activitytypecode&$filter=_regardingobjectid_value eq ${incidentId} and statecode eq 0`)).value;
    for (const a of open.filter((x) => CLOSE[x.activitytypecode])) {
      const [set, statuscode] = CLOSE[a.activitytypecode];
      await env.dv.patch(`${set}(${a.activityid})`, { statecode: 1, statuscode });
    }
  }

  async #closeCase(env, incidentId, resolved, subject, description) {
    if (resolved) await env.dv.post("CloseIncident", { Status: 5, IncidentResolution: { subject: clip(subject, 200), description, "incidentid@odata.bind": `/incidents(${incidentId})` } });
    else await env.dv.patch(`incidents(${incidentId})`, { statecode: 2, statuscode: 6 });
  }

  #addToQueue(env, queueId, incidentId) {
    return env.dv.post(`queues(${queueId})/Microsoft.Dynamics.CRM.AddToQueue`, { Target: { "@odata.type": "Microsoft.Dynamics.CRM.incident", incidentid: incidentId } }).catch((error) => console.warn(`[dynamics] ${LABEL[env.key]} · queue: ${error.message}`));
  }

  #cancelOpenCases(reason, only = () => true) {
    for (const [id, link] of Object.entries(this.#links.missions)) {
      if (!link.id || link.closed || !only(id)) continue;
      // A test copy shares the organisation: it only closes cases it made for its own test guests.
      if (testMode() && (!link.guestId || skipped(link.guestId))) continue;
      this.#run("service", `cancel ${id}`, async (env) => {
        await this.#closeOpenActivities(env, link.id).catch(() => {});
        await this.#closeCase(env, link.id, false, reason, null);
        link.closed = true;
        this.#save();
      });
    }
  }

  // --- Hand-offs to a person: cases in the Guest Relations queue (Customer Service or Contact Center) --------------

  /** Where hand-offs go: D365_HANDOFFS, else Contact Center, else Customer Service. */
  #handoffKey() {
    const wanted = config.dynamics.handoffs;
    if (wanted && this.#envs[wanted]) return wanted;
    return this.#envs.contactCenter ? "contactCenter" : this.#envs.service ? "service" : null;
  }

  #handoffs(guest) {
    const key = this.#handoffKey();
    if (!key || this.#envs[key].hotel === false) return;
    for (const task of guest.tasks ?? []) {
      if (task.type !== "front_desk_callback" || task.status !== "open" || this.#links.handoffs[task.id]) continue;
      this.#links.handoffs[task.id] = { pending: true };
      this.#run(key, `hand-off ${task.id}`, async (env) => {
        const c = task.callId ? crm.getConversation(task.callId) : null;
        const n = c?.aiNotes;
        const description = [
          `${AGENTS.concierge.name}, the AI concierge, handed this guest to a person${c ? ` during ${DURING[c.channel] ?? humanize(c.channel)}${CHATS.has(c.channel) ? "" : ` (${c.purposeLabel ?? humanize(c.purpose)})`}` : ""}.`,
          `Reason: ${task.reason}`,
          `Urgency: ${task.urgency ?? "normal"} · call back on ${phoneOf({ ...guest, phone: task.phone ?? guest.phone }) ?? "the number on the booking"}`,
          n?.summary ? `\nAI summary of the conversation:\n${n.summary}` : c?.summary ? `\nConversation: ${c.summary}` : "",
          "\nResolve this case when the guest is helped: the AI concierge's console shows the follow-up as done.",
        ];
        const row = await env.dv.patch(
          `incidents(thur_missionid=${odataString(task.id)})?$select=incidentid,ticketnumber`,
          {
            thur_missionid: task.id,
            title: clip(masked(`Call back ${fullName(guest)}: ${task.reason}`, guest), 200),
            description: clip(masked(description.filter(Boolean).join("\n"), guest), 2000),
            "customerid_contact@odata.bind": `/contacts(${await this.#contactId(env, guest)})`,
            prioritycode: /urgent|high/i.test(task.urgency ?? "") ? 1 : 2,
            casetypecode: 3,
            caseorigincode: CASE_ORIGIN[c?.channel] ?? null,
          },
          RETURN,
        );
        if (env.relationsQueueId) await this.#addToQueue(env, env.relationsQueueId, row.incidentid);
        this.#links.handoffs[task.id] = { id: row.incidentid, ticket: row.ticketnumber, guestId: guest.id, closed: false, env: key };
        this.#tally("case");
        this.#event(key, "handoff", `Case ${row.ticketnumber} in the Guest Relations queue: call back ${fullName(guest)}`, this.#recordUrl(key, "incident", row.incidentid));
        this.#save();
      }).then((done) => done === null && delete this.#links.handoffs[task.id]);
    }
  }

  /** Hand-offs a person resolved (or cancelled) in Dynamics 365: the guest's follow-up is done in the app. */
  #pullHandoffs() {
    const open = Object.entries(this.#links.handoffs).filter(([, link]) => link.id && !link.closed);
    const byEnv = Map.groupBy(open, ([, link]) => link.env ?? "contactCenter");
    return Promise.all(
      [...byEnv].map(([key, list]) =>
        this.#run(key, "hand-off status", async (env) => {
          for (let i = 0; i < list.length; i += 20) {
            const batch = list.slice(i, i + 20);
            const filter = batch.map(([, link]) => `incidentid eq ${link.id}`).join(" or ");
            const rows = (await env.dv.get(`incidents?$select=incidentid,statecode,modifiedon,_modifiedby_value&$filter=${filter}`, FORMATTED)).value;
            for (const row of rows.filter((r) => r.statecode > 0)) {
              const [taskId, link] = batch.find(([, l]) => l.id === row.incidentid);
              const resolution = row.statecode === 1 ? (await env.dv.get(`incidentresolutions?$select=subject&$filter=_incidentid_value eq ${row.incidentid}&$orderby=createdon desc&$top=1`).catch(() => null))?.value?.[0]?.subject : null;
              const by = row[BY] ?? "a colleague";
              link.closed = true;
              link.resolution = { state: row.statecode === 1 ? "resolved" : "cancelled", by, at: row.modifiedon, note: resolution ?? null };
              if (link.guestId && crm.get(link.guestId)) {
                await crm.update(link.guestId, (g) => {
                  const task = g.tasks?.find((t) => t.id === taskId);
                  if (task?.status === "open") Object.assign(task, { status: "done", doneAt: row.modifiedon, doneBy: `${by} · ${LABEL[key]}`, resolution: resolution ?? (row.statecode === 1 ? "Resolved" : "Cancelled") });
                }, LABEL[key]);
              }
              console.log(`[dynamics] hand-off ${taskId} ${link.resolution.state} in ${LABEL[key]} by ${by}`);
              this.#event(key, "handoff-closed", `${by} ${link.resolution.state} case ${link.ticket} in ${LABEL[key]}: the guest's follow-up is done in the app`, this.#recordUrl(key, "incident", link.id));
            }
          }
          this.#save();
        }),
      ),
    );
  }

  // --- The team's notes for the AI concierge (contacts in every environment, guest bookings in Customer Service) ----

  /** Where people write "Notes for the AI concierge" in an environment. */
  #noteSources(env) {
    const sources = [{ entity: "contact", set: "contacts", id: "contactid", guest: "thur_guestid", notes: "thur_conciergenotes", filter: "thur_guestid ne null" }];
    if (env.bookings) sources.push({ entity: BOOKINGS.entity, set: BOOKINGS.set, id: BOOKINGS.id, guest: "cr9ef_guestid", notes: "cr9ef_conciergenotes", filter: `cr9ef_recordsource eq ${SOURCE.live.value}` });
    return sources;
  }

  /** Reads notes people changed: the agents know them from the next conversation. The newest change wins. */
  #pullNotes(everything) {
    return Promise.all(
      // Customer Service first: one environment serving Sales too is read once, with its GuestBooking notes.
      this.#distinct(["service", "sales", "contactCenter"]).map((key) => this.#envs[key]).map((env) =>
        this.#run(env.key, "notes", async () => {
          for (const source of this.#noteSources(env)) {
            const origin = `${env.key}:${source.entity}`;
            const since = !everything && this.#since[origin];
            const rows = await env.dv.list(`${source.set}?$select=${source.id},${source.guest},${source.notes},modifiedon,_modifiedby_value&$filter=${source.filter}${since ? ` and modifiedon gt ${since}` : ""}`, FORMATTED);
            const seen = (this.#notesSeen[origin] ??= new Map());
            for (const row of rows) {
              if (!this.#since[origin] || row.modifiedon > this.#since[origin]) this.#since[origin] = row.modifiedon;
              const guest = crm.get(row[source.guest]);
              if (!guest) continue;
              const text = row[source.notes]?.trim() || null;
              const before = seen.has(guest.id) ? seen.get(guest.id) : undefined;
              seen.set(guest.id, text);
              // The app's own syncs change these rows too: only a change of the notes themselves counts.
              if (before === text) continue;
              const current = guest.dynamicsNotes ?? null;
              // The row's last change may be the app's own sync: then nobody in particular wrote the notes.
              const by = row._modifiedby_value === env.userId ? null : (row[BY] ?? null);
              if ((current?.text ?? null) === text) {
                if (current?.by && current.by === env.userName) await crm.update(guest.id, (g) => void (g.dynamicsNotes = { ...g.dynamicsNotes, by: null }), LABEL[env.key]);
                continue;
              }
              if (before === undefined) {
                // First look at this place since the app started: it fills in notes only when they are newer.
                if (!text || (current && row.modifiedon <= current.at)) continue;
              } else if (!text && current && (current.origin ?? `${current.environment}:contact`) !== origin) continue;
              const where = source.entity === "contact" ? "contact" : "booking";
              await crm.update(guest.id, (g) => void (g.dynamicsNotes = text ? { text, by, at: row.modifiedon, environment: env.key, origin, source: LABEL[env.key], place: where } : null), LABEL[env.key]);
              console.log(`[dynamics] notes for ${guest.id} ${text ? "updated" : "cleared"} on the ${where} in ${LABEL[env.key]}${by ? ` by ${by}` : ""}`);
              if (text) this.#event(env.key, "notes", `${by ?? "The hotel team"} wrote notes for the AI concierge on ${fullName(guest)}'s ${where} in ${LABEL[env.key]}: the agents use them from the next conversation`, this.#recordUrl(env.key, source.entity, row[source.id]));
            }
          }
        }),
      ),
    );
  }

  // --- Dynamics 365 → the app: bookings and guest details people create or change there -----------------------------

  /**
   * Bookings people made or changed in the GuestBooking table (Customer Service), by hand or with a flow: a new booking
   * becomes a guest with that booking in the app (and its row is linked to the guest), a change to a guest's booking
   * changes it in the app. Designed scenarios set to start "when a booking arrives from Dynamics 365" then run for the guest.
   */
  #pullBookings() {
    const env = this.#envs.service;
    if (!env?.bookings || !env.userId) return Promise.resolve();
    return this.#run("service", "bookings from Dynamics 365", async () => {
      const since = this.#since.importBookings ?? new Date(Date.now() - IMPORT.lookbackMs).toISOString();
      const select = [...new Set([BOOKINGS.id, BOOKINGS.name, "cr9ef_guestid", "cr9ef_guestname", "cr9ef_bookingref", "cr9ef_bookingchannel", "cr9ef_rateplan", "cr9ef_guarantee", "cr9ef_nights", "cr9ef_loyaltynumber", "cr9ef_loyaltypoints", "cr9ef_specialrequests", "cr9ef_preferences", "cr9ef_guestnotes", "cr9ef_expectedarrival", "cr9ef_syncedon", "modifiedon", "_modifiedby_value", "_cr9ef_contact_value", ...Object.keys(BOOKING_IN)])];
      const filter = `modifiedon gt ${since} and (cr9ef_recordsource eq null or cr9ef_recordsource ne ${SOURCE.history.value})`;
      const rows = await env.dv.list(`${BOOKINGS.set}?$select=${select.join(",")}&$filter=${filter}&$orderby=modifiedon asc`, FORMATTED);
      for (const row of rows) {
        const synced = row.cr9ef_syncedon && Date.parse(row.modifiedon) - Date.parse(row.cr9ef_syncedon) < IMPORT.appWriteMs;
        if (!synced) await this.#importBooking(env, row).catch((error) => console.warn(`[dynamics] booking ${row.cr9ef_bookingref ?? row[BOOKINGS.id]} from Dynamics 365: ${error.message}`));
        this.#since.importBookings = row.modifiedon;
      }
      return true;
    });
  }

  async #importBooking(env, row) {
    const by = row[BY] ?? "Someone";
    const ref = row.cr9ef_bookingref?.trim() || null;
    const guestId = row.cr9ef_guestid?.trim() || null;
    const guest = guestId ? crm.get(guestId) : null;
    const url = this.#recordUrl("service", BOOKINGS.entity, row[BOOKINGS.id]);
    if (guest && (!ref || guest.booking?.confirmation === ref)) {
      if (skipped(guest.id)) return;
      const taken = await this.#takeChanges(guest, row, BOOKING_IN, this.#links.bookings[guest.id]?.fields ?? {}, bookingRecord(guest), { by, url, place: `booking ${guest.booking?.confirmation ?? ""}` });
      if (taken) this.emit("booking", { guestId: guest.id, event: "changed", by });
      return;
    }
    if (ref && reservations.get(ref)) return this.#ledgerChanged(row, ref, by, url);
    // Another booking for one of the app's guests, or a ledger or history guest: the CRM pages show it from Dataverse.
    if (guest || /^[PHR]/i.test(guestId ?? "")) return;
    return this.#bookingCreated(env, row, by, url);
  }

  /** A booking a person made in Dynamics 365: a new guest in the app with that booking, linked to the row. */
  async #bookingCreated(env, row, by, url) {
    const contact = row._cr9ef_contact_value ? await env.dv.get(`contacts(${row._cr9ef_contact_value})?$select=contactid,salutation,firstname,lastname,emailaddress1,mobilephone,thur_guestid,thur_nationality`).catch(() => null) : null;
    const named = String(row.cr9ef_guestname || row[BOOKINGS.name] || "").split("·")[0].trim().split(/\s+/).filter(Boolean);
    const checkIn = dateIn(row.cr9ef_arrivaldate) ?? hotelToday();
    const departure = dateIn(row.cr9ef_departuredate);
    const nights = departure && departure > checkIn ? nightsBetween(checkIn, departure) : Math.max(1, Number(row.cr9ef_nights) || 1);
    const roomType = FROM.room[row.cr9ef_roomtype] ?? Object.keys(ROOM_TYPES)[0];
    const taken = new Set(crm.list().map((g) => g.booking?.confirmation));
    let confirmation = row.cr9ef_bookingref?.trim() || null;
    while (!confirmation || taken.has(confirmation)) confirmation = `CGD-${70000 + Math.floor(Math.random() * 29999)}`;
    const id = `G${nextGuestNumber(crm.list().map((g) => g.id), 5000)}`;
    const firstName = clip(row.cr9ef_firstname?.trim() || contact?.firstname || named[0] || "Guest", 40);
    const lastName = clip(row.cr9ef_lastname?.trim() || contact?.lastname || named.slice(1).join(" ") || "(Dynamics 365)", 40);
    const now = new Date().toISOString();
    const guest = {
      id,
      title: clip(row.cr9ef_salutation?.trim() || contact?.salutation || "", 20),
      firstName,
      lastName,
      phone: phoneIn(row.cr9ef_mobilephone) ?? phoneIn(contact?.mobilephone) ?? null,
      email: [row.cr9ef_email, contact?.emailaddress1].map((e) => e?.trim()).find((e) => e && EMAIL.test(e)) ?? "",
      language: FROM.language[row.cr9ef_language] ?? "en",
      nationality: clip(row.cr9ef_nationality?.trim() || contact?.thur_nationality || "", 60),
      loyalty: { tier: FROM.tier[row.cr9ef_loyaltytier] ?? "Member", number: row.cr9ef_loyaltynumber?.trim() || `CR-${100000 + Math.floor(Math.random() * 899999)}`, points: Number(row.cr9ef_loyaltypoints) || 0 },
      preferences: String(row.cr9ef_preferences ?? "").split(/[;\n]/).map((p) => p.trim()).filter(Boolean).slice(0, 10),
      notes: clip(row.cr9ef_guestnotes?.trim() || `Booked in Dynamics 365 by ${by}.`, 1000),
      booking: {
        confirmation,
        status: FROM.status[row.cr9ef_bookingstatus] ?? "Reserved",
        roomType,
        roomNumber: row.cr9ef_roomnumber?.trim() || null,
        checkIn,
        checkOut: addDays(checkIn, nights),
        adults: Number(row.cr9ef_adults) > 0 ? Number(row.cr9ef_adults) : 2,
        children: Math.max(0, Number(row.cr9ef_children) || 0),
        ratePlan: row.cr9ef_rateplan?.trim() || "Bed & Breakfast",
        nightlyRate: Number(row.cr9ef_nightlyrate) > 0 ? Number(row.cr9ef_nightlyrate) : ROOM_TYPES[roomType],
        currency: "QAR",
        arrival: { flight: row.cr9ef_arrivalflight?.trim() || null, eta: row.cr9ef_expectedarrival?.trim() || null, confirmed: false },
        guarantee: row.cr9ef_guarantee?.trim() || "Credit card on file",
        earlyCheckIn: null,
        lateCheckout: null,
        checkInConfirmed: false,
        channel: FROM.channel[row.cr9ef_bookingchannel] ?? "phone",
        source: "Dynamics 365",
      },
      requests: String(row.cr9ef_specialrequests ?? "")
        .split("\n")
        .map((r) => r.trim())
        .filter(Boolean)
        .slice(0, 10)
        .map((details) => ({ id: `R-${randomBytes(3).toString("hex")}`, category: "special", details: clip(details, 300), time: null, status: "confirmed", source: "Dynamics 365", createdAt: now })),
      reservations: [],
      folio: { charges: [], payments: [] },
      tasks: [],
      stays: [],
      origin: { system: "Dynamics 365", by, at: row.modifiedon, rowId: row[BOOKINGS.id] },
    };
    // The row is linked to the guest first (so the app's sync finds it by its reference), and the person's contact is kept.
    await env.dv.patch(`${BOOKINGS.set}(${row[BOOKINGS.id]})`, { cr9ef_guestid: id, cr9ef_bookingref: confirmation, cr9ef_recordsource: SOURCE.live.value, cr9ef_syncedon: now });
    if (contact && !contact.thur_guestid && (await env.dv.patch(`contacts(${contact.contactid})`, { thur_guestid: id }).then(() => true, () => false))) this.#links.guests[id] = { service: contact.contactid };
    const view = await crm.put(guest, `Dynamics 365 · ${by}`);
    this.#imported({ kind: "created", guestId: id, name: fullName(view), ref: confirmation, by, url, what: `${roomType} · ${checkIn} to ${view.booking.checkOut}` });
    this.#event("service", "import", `${by} booked ${fullName(view)} in Dynamics 365 (${confirmation}, ${roomType}, ${checkIn} to ${view.booking.checkOut}): the guest and booking are in the app`, url);
    console.log(`[dynamics] booking ${confirmation} made in Dynamics 365 by ${by} -> guest ${id}`);
    this.emit("booking", { guestId: id, event: "created", by });
  }

  /**
   * Takes a person's changes to a guest (a GuestBooking row or a contact): only values that differ from both what the app
   * has and what it last wrote there, so the app's own writes and unsynced changes are never taken back. True if any.
   */
  async #takeChanges(guest, row, columns, last, current, { by, url, place }) {
    const changed = Object.keys(columns).filter((c) => c in row && !same(row[c], current[c]) && (!(c in last) || !same(row[c], last[c])));
    if (!changed.length) return false;
    const trial = structuredClone(crm.get(guest.id));
    const taken = changed.filter((c) => setField(trial, columns[c], row[c]));
    if (!taken.length) return false;
    const view = await crm.update(
      guest.id,
      (g) => {
        for (const c of taken) setField(g, columns[c], row[c]);
        if (g.booking && g.booking.checkOut <= g.booking.checkIn) g.booking.checkOut = addDays(g.booking.checkIn, 1);
      },
      `Dynamics 365 · ${by}`,
    );
    const what = taken.map((c) => `${COLUMN_LABEL[c] ?? c}: ${row[`${c}@OData.Community.Display.V1.FormattedValue`] ?? row[c] ?? "(empty)"}`).join(" · ");
    this.#imported({ kind: "changed", guestId: guest.id, name: fullName(view), ref: view.booking?.confirmation ?? null, by, url, what, place });
    this.#event("service", "import", `${by} changed ${fullName(view)}'s ${place} in Dynamics 365 (${clip(what, 70)}): the app has it`, url);
    console.log(`[dynamics] ${guest.id} ${place} changed in Dynamics 365 by ${by}: ${what}`);
    return true;
  }

  /** A person changed a booking of the hotel's reservation ledger in Dynamics 365: noted once (the CRM pages show it). */
  #ledgerChanged(row, ref, by, url) {
    const r = reservations.get(ref);
    const mine = ledgerRecord(r);
    const columns = ["cr9ef_bookingstatus", "cr9ef_roomtype", "cr9ef_arrivaldate", "cr9ef_departuredate", "cr9ef_adults", "cr9ef_nightlyrate"];
    const changed = columns.filter((c) => !same(row[c], mine[c]));
    const hash = digest(changed.map((c) => row[c]));
    if (!changed.length || this.#ledgerSeen.get(ref) === hash) return;
    this.#ledgerSeen.set(ref, hash);
    const what = changed.map((c) => `${COLUMN_LABEL[c] ?? c}: ${row[`${c}@OData.Community.Display.V1.FormattedValue`] ?? row[c] ?? "(empty)"}`).join(" · ");
    this.#imported({ kind: "ledger", guestId: null, name: `${r.guest.firstName} ${r.guest.lastName}`, ref, by, url, what });
    this.#event("service", "import", `${by} changed booking ${ref} in Dynamics 365 (${clip(what, 70)})`, url);
  }

  #imported(entry) {
    this.#links.imports = [{ at: new Date().toISOString(), ...entry }, ...(this.#links.imports ?? [])].slice(0, IMPORT.recent);
    this.#save();
  }

  /** Guest details people changed on a guest's contact (one look per Dataverse environment). */
  #pullContacts() {
    const envs = [...new Map(Object.values(this.#envs).filter((env) => env.userId && env.hotel !== false).map((env) => [env.url, env])).values()];
    return Promise.all(
      envs.map((env) =>
        this.#run(env.key, "guest details from Dynamics 365", async () => {
          const origin = `importContacts:${env.key}`;
          const since = this.#since[origin] ?? new Date(Date.now() - IMPORT.contactLookbackMs).toISOString();
          const rows = await env.dv.list(`contacts?$select=contactid,thur_guestid,modifiedon,_modifiedby_value,${Object.keys(CONTACT_IN).join(",")}&$filter=thur_guestid ne null and modifiedon gt ${since} and _modifiedby_value ne ${env.userId}&$orderby=modifiedon asc`, FORMATTED);
          for (const row of rows) {
            const guest = crm.get(row.thur_guestid);
            if (guest && !skipped(guest.id))
              await this.#takeChanges(guest, row, CONTACT_IN, this.#contactsWritten.get(`${env.key}:${guest.id}`) ?? {}, contactRecord(guest), { by: row[BY] ?? "Someone", url: this.#recordUrl(env.key, "contact", row.contactid), place: `contact in ${LABEL[env.key]}` }).catch((error) => console.warn(`[dynamics] contact ${row.contactid} from Dynamics 365: ${error.message}`));
            this.#since[origin] = row.modifiedon;
          }
          return true;
        }),
      ),
    );
  }
}

export const dynamics = new Dynamics();
