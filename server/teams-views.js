import { config } from "./config.js";
import { crm, hotelToday, isAutopilot } from "./crm.js";
import { dayOf, workflows } from "./workflows.js";
import { agentAccess, limitText, MODE_LABEL, OPERATION } from "./agent-access.js";
import { approvers, typeOfDecision, typeOfRequest } from "./approvers.js";
import { article, floorOf } from "./rates.js";
import { ROOM_TYPES } from "./seed-data.js";
import { autonomy } from "./autonomy.js";
import { autopilot } from "./autopilot.js";
import { liveCalls } from "./live-calls.js";
import { AGENTS } from "./personas.js";
import { hotelClock } from "./clock.js";
import { missionValue, todayLedger, valueLedger } from "./value.js";
import { CATEGORIES } from "./mission-value.js";
import { say } from "./vocabulary.js";

/**
 * What Teams shows, read from the app's own records: each approval (a purchase order, an agent's request, an autonomous
 * decision) as a card model, the alerts, the digest and the answers to the bot's commands. Words go through the active
 * edition's vocabulary (say), as emails and messages do.
 */

const FINAL = new Set(["completed", "rejected", "cancelled", "failed"]);
const qar = (n) => `QAR ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const nightsOf = (b) => Math.max(1, Math.round((Date.parse(`${b.checkOut}T00:00:00Z`) - Date.parse(`${b.checkIn}T00:00:00Z`)) / 86_400_000));
const dayLabel = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const clockOf = (iso) => (iso ? new Intl.DateTimeFormat("en-GB", { timeZone: config.hotel.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) : null);
const agentOf = (key) => (AGENTS[key] ? { key, name: AGENTS[key].name, title: AGENTS[key].title, department: AGENTS[key].department ?? "" } : null);
const sentence = (text) => (text ? `${text[0].toUpperCase()}${text.slice(1)}` : text);
// Closed by the app rather than by a person (the mission was cancelled, the request expired): when, and why.
const closed = (rec, clock, note) => ({ by: "", via: null, clock: rec.decided?.clock ?? clock ?? null, comment: null, note: rec.decided?.note ?? note });

export const missionLink = (ctx, id) => ctx.url(`/?mission=${encodeURIComponent(id)}`);
const guestLink = (ctx, id) => ctx.url(`/?guest=${encodeURIComponent(id)}`);

/** "Mr. Kenji Tanaka · Platinum · room 2105" */
export function guestLine(g) {
  if (!g) return null;
  return [g.fullName, g.loyalty?.tier, g.booking?.roomNumber && say(`room ${g.booking.roomNumber}`)].filter(Boolean).join(" · ");
}

/** The guest's booking and what the stay is worth. */
function stay(g) {
  const b = g?.booking;
  if (!b?.checkIn) return { line: null, value: null };
  const nights = nightsOf(b);
  const value = b.nightlyRate ? nights * b.nightlyRate : null;
  return { line: say(`${b.confirmation} · ${b.roomType} · ${plural(nights, "night")} · ${dayLabel(b.checkIn)} – ${dayLabel(b.checkOut)}`), value, nights };
}

const crmLinks = (w) => (w?.crm?.case?.number ? { crm: w.crm.case.url ?? null, crmLabel: `Open CRM case ${w.crm.case.number}` } : {});

// ---- approvals ----

/** A purchase order waiting for a person on its mission (not an agent's request, which has its own card). */
export function poWaiting(w) {
  return Boolean(w?.data?.po && !w.data.po.approval && w.status === "awaiting_approval" && !(w.access?.pending ?? []).length);
}

/** An autonomous decision waiting for a person today (the app shows and counts only today's; earlier ones lapse). */
export const decisionWaiting = (d) => d?.status === "waiting_approval" && d.day === hotelToday();

function poApproval(ctx, rec) {
  const w = workflows.get(rec.refId);
  const po = w?.data?.po;
  if (!po) return null;
  const v = w.data.vendorCall ?? {};
  const r = w.data.request ?? {};
  const guest = w.guestId ? crm.get(w.guestId) : null;
  const finance = AGENTS.finance;
  const own = agentAccess.profile("finance")?.ops["po.approve"];
  const failed = (po.checks ?? []).filter((c) => c.ok === false);
  const policy = failed.length
    ? `${plural(failed.length, "check")} failed: a person decides`
    : own?.mode !== "allow"
      ? `${finance.name} may not approve purchase orders without a person (${MODE_LABEL[own?.mode] ?? "Ask a person"})`
      : own.limit != null
        ? `Above ${finance.name}'s ${qar(own.limit)} approval limit (the hotel's threshold is ${qar(config.finance.approvalThreshold)})`
        : "Sent to a person for approval";
  const ap = po.approval;
  const status = ap ? (ap.rejected ? "rejected" : "approved") : poWaiting(w) ? "pending" : FINAL.has(w.status) ? "cancelled" : w.status === "awaiting_approval" ? "pending" : "expired";
  const s = stay(guest);
  return {
    ref: rec.key,
    kind: "mission",
    missionId: w.id,
    kicker: "Purchase order approval",
    title: `${po.number} · ${qar(po.total)}`,
    subtitle: say(`${w.title} · ${w.id}`),
    agent: agentOf("finance"),
    ask: `Asks you to approve a purchase order to ${po.vendor?.name ?? "the partner"}`,
    askSub: say(`${AGENTS.transport?.name ?? "Transport"} booked the car by phone; the guest is waiting for confirmation`),
    facts: [
      ["Amount", `${qar(po.total)} · ${po.vendor?.name ?? ""}${po.vendor?.id ? ` (${po.vendor.id})` : ""} · ${po.terms ?? ""}`],
      ["Service", say(`${v.vehicle ?? "Car"} · ${r.direction === "departure" ? "hotel → airport" : "airport → hotel"} · ${r.dateLabel ?? ""} ${r.time ?? ""}${r.flightNumber ? ` · ${r.flightNumber}` : ""}`)],
      ["Guest", say(guestLine(guest) ?? w.guestName ?? "")],
      ["Booking", s.line],
      ["Policy", policy],
      ["Cost centre", po.costCentre ? `${po.costCentre.code} · ${po.costCentre.name}` : null],
      ["CRM case", w.crm?.case?.number ?? null],
      ["Partner ref", v.reference ?? null],
    ],
    checks: po.checks ?? [],
    why: po.justification ?? null,
    risks: po.riskFlags ?? [],
    valueAtStake: s.value ? say(`the guest's ${plural(s.nights, "night")} stay, ${qar(s.value)}${guest?.loyalty?.tier ? ` (${guest.loyalty.tier} member)` : ""}`) : null,
    amount: po.total,
    approvalType: "purchases",
    requester: null,
    status,
    decided: ap ? { by: ap.by, via: ap.via, clock: rec.decided?.clock ?? clockOf(ap.at), comment: ap.comment ?? null } : status !== "pending" ? closed(rec, clockOf(w.updatedAt), status === "cancelled" ? say(`The mission ended: ${w.statusText ?? w.status}`) : "No longer waiting for approval") : null,
    practice: Boolean(w.data?.autopilot),
    links: { app: missionLink(ctx, w.id), ...crmLinks(w) },
  };
}

function requestApproval(ctx, rec) {
  const r = agentAccess.get(rec.refId);
  if (!r) return null;
  const w = r.missionId ? workflows.get(r.missionId) : null;
  if (r.op === "rate.change" && r.payload?.rate) return rateApproval(ctx, rec, r, w);
  const guest = w?.guestId ? crm.get(w.guestId) : r.payload?.guestId ? crm.get(r.payload.guestId) : null;
  const p = agentAccess.profile(r.agent)?.ops[r.op];
  const status = { pending: "pending", approved: "approved", declined: "rejected" }[r.status] ?? "expired";
  // A mission may describe its own request (a group rate, a partner's purchase order): its card words, the usual decision.
  const card = r.payload?.card ?? null;
  const approver = r.payload?.approver ?? null;
  // The one person a plan named to decide it (AI Orchestrator): the card goes to them, and only they decide, while
  // Access management still lets them (approvers.named).
  const nominee = r.payload?.nominee ?? null;
  const named = nominee ? approvers.named(typeOfRequest(r), nominee, { requester: r.payload?.requester ?? null }).person : null;
  const own = card
    ? {
        kicker: card.kicker ?? "An AI agent asks a person",
        title: say(card.title ?? `${sentence(r.opLabel)}${r.amount != null ? ` · ${qar(r.amount)}` : ""}`),
        subtitle: say(card.subtitle ?? (w ? `${w.title} · ${w.id}` : "Agent request")),
        ask: say(card.ask ?? `Asks to ${r.what}`),
        askSub: card.askSub ? say(card.askSub) : null,
        facts: [
          ...(card.facts ?? []).map(([label, value]) => [label, value == null ? null : say(String(value))]),
          ["Guest", say(guestLine(guest) ?? "")],
          ["Designated approver", approver ? `${approver.name}${approver.note ? ` (${approver.note})` : ""}` : null],
          ["CRM case", w?.crm?.case?.number ?? null],
          ["Asked at", r.clock],
        ],
        checks: card.checks ?? [],
        why: card.why ? say(card.why) : null,
      }
    : null;
  return {
    ref: rec.key,
    kind: "request",
    missionId: w?.id ?? null,
    kicker: "An AI agent asks a person",
    title: `${sentence(r.opLabel)}${r.amount != null ? ` · ${qar(r.amount)}` : ""}`,
    subtitle: w ? say(`${w.title} · ${w.id}`) : say(r.kind === "tool" ? "During a conversation with a guest" : "Agent request"),
    agent: agentOf(r.agent),
    ask: say(`Asks to ${r.what}`),
    askSub: r.detail ? `Why it asks: ${r.detail}` : null,
    facts: [
      ["Amount", r.amount != null ? qar(r.amount) : null],
      ["Approver", named ? `${named.name} (named in the plan)` : null],
      ["Permission", p ? `${OPERATION[r.op]?.label ?? r.op}: ${MODE_LABEL[p.mode]}${p.limit != null ? ` up to ${limitText(r.op, p.limit)}` : ""}` : null],
      ["Guest", say(guestLine(guest) ?? "")],
      ["Mission", w ? say(`${w.id} · ${w.label}`) : null],
      ["CRM case", w?.crm?.case?.number ?? null],
      ["Asked at", r.clock],
    ],
    ...own,
    amount: r.amount ?? null,
    approvalType: typeOfRequest(r),
    // A person's task (AI Orchestrator): marked done rather than approved.
    task: Boolean(r.payload?.task),
    verbs: r.payload?.task ? ["Done", "Can't do it"] : null,
    requester: r.payload?.requester ?? null,
    nominee,
    status,
    decided: status === "pending" ? null : status === "expired" ? closed(rec, r.decidedClock ?? clockOf(r.decidedAt), sentence(r.decidedBy || "no longer waiting")) : { by: String(r.decidedBy ?? "").replace(/ \(placed the call\)$/, ""), via: r.via ?? rec.decided?.via ?? "app", clock: r.decidedClock ?? clockOf(r.decidedAt), comment: rec.decided?.comment ?? null },
    practice: Boolean(r.practice),
    links: { app: w ? missionLink(ctx, w.id) : ctx.url("/?view=access&section=agents"), ...crmLinks(w) },
  };
}

const signed = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;

/** A rate change an agent was asked for in Teams: current and asked rate, how full the nights are, the impact and the policy. */
function rateApproval(ctx, rec, r, w) {
  const c = r.payload.rate;
  const agent = AGENTS[r.agent];
  const requester = r.payload.requester ?? null;
  const approver = r.payload.approver ?? null;
  const status = { pending: "pending", approved: "approved", declined: "rejected" }[r.status] ?? "expired";
  const subject = c.kind === "booking" ? `${c.guestName} · ${c.ref}` : `${c.roomType} · ${c.nightsText}`;
  const word = c.changePct < 0 ? "cut" : "rise";
  const i = c.impact ?? {};
  const nights = (i.perNight ?? []).map((n) => `${new Date(`${n.night}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}: ${n.sold} of ${n.rooms} sold (${n.occupancy}%), ${n.unsold} unsold`);
  const impact =
    c.kind === "booking"
      ? `${i.stay < 0 ? "−" : "+"}${qar(Math.abs(i.stay ?? 0))} on this ${plural(i.nights ?? 1, "night")} stay`
      : c.changePct < 0
        ? `Up to −${qar(Math.abs(i.atStake ?? 0))} if the ${plural(i.unsold ?? 0, "unsold room-night")} would have sold at ${qar(c.current)} · +${qar(i.perExtraRoom ?? c.rate)} for each extra room the lower rate sells`
        : `Up to +${qar(Math.abs(i.atStake ?? 0))} if the ${plural(i.unsold ?? 0, "unsold room-night")} still sell at the higher rate`;
  const limit = c.limitPct;
  const rack = ROOM_TYPES[c.roomType];
  return {
    ref: rec.key,
    kind: "request",
    missionId: w?.id ?? r.missionId ?? null,
    kicker: "Rate change approval",
    title: `${subject} · ${qar(c.current)} → ${qar(c.rate)}`,
    subtitle: `${signed(c.changePct)} · asked in Microsoft Teams${requester ? ` by ${requester.name}` : ""}${w ? ` · ${w.id}` : ""}`,
    agent: agentOf(r.agent),
    ask: `Asks you to approve ${article(c.changePct)} ${Math.abs(c.changePct)}% ${word}: ${qar(c.current)} → ${qar(c.rate)}${c.kind === "booking" ? " a night" : ""}`,
    askSub: requester ? `${requester.name} asked ${agent?.name ?? "the agent"} in Microsoft Teams${c.reason ? `: “${c.reason}”` : ""}` : null,
    facts: [
      ["Asked by", requester ? `${requester.name}${requester.upn ? ` (${requester.upn})` : ""}` : null],
      ["Room type", c.roomType],
      c.kind === "booking" ? ["Booking", `${c.guestName} · ${c.ref} · ${c.nightsText}`] : ["Nights", c.nightsText],
      ["Rate", `${qar(c.current)} → ${qar(c.rate)} (${signed(c.changePct)})`],
      ["Forecast", nights.join(" · ") || null],
      ["Revenue impact", impact],
      ["Designated approver", approver ? `${approver.name}${approver.note ? ` (${approver.note})` : ""} · rate changes` : null],
    ],
    checks: [
      { ok: limit != null && Math.abs(c.changePct) <= limit, label: `${agent?.name ?? "The agent"}'s own limit`, detail: limit != null ? `${limitText("rate.change", limit)} either way; this is ${Math.abs(c.changePct)}%` : "Every change needs a person" },
      { ok: !c.belowFloor, label: "Floor", detail: `${qar(c.floor ?? floorOf(c.roomType))} for a ${c.roomType} (80% of its ${qar(rack)} rack rate)` },
    ],
    why: (c.reasons ?? []).map(sentence).join(". ") || null,
    amount: null,
    approvalType: "rates",
    requester,
    status,
    decided: status === "pending" ? null : status === "expired" ? closed(rec, r.decidedClock ?? clockOf(r.decidedAt), sentence(r.decidedBy || "no longer waiting")) : { by: String(r.decidedBy ?? ""), via: r.via ?? rec.decided?.via ?? "app", clock: r.decidedClock ?? clockOf(r.decidedAt), comment: r.comment ?? rec.decided?.comment ?? null },
    practice: false,
    links: { app: w ? missionLink(ctx, w.id) : ctx.url("/?view=dashboard&section=board") },
  };
}

function decisionApproval(ctx, rec) {
  const d = autonomy.decisions().find((x) => x.id === rec.refId);
  if (!d) return null;
  const status = decisionWaiting(d) ? "pending" : d.status === "declined" ? "rejected" : d.approvedBy ? "approved" : "expired";
  const by = status === "rejected" ? String(d.statusText ?? "").replace(/^Declined by /, "") : d.approvedBy;
  return {
    ref: rec.key,
    kind: "decision",
    missionId: d.missionId ?? null,
    kicker: "Autonomous decision",
    title: say(d.title),
    subtitle: `${d.category} · ${d.source}`,
    agent: agentOf(d.agent),
    ask: say(`Wants to act: ${d.recommendation ?? d.title}`),
    askSub: d.reason ?? null,
    facts: [
      ["Cost", d.costQar ? qar(d.costQar) : "No spend"],
      ["At stake", d.valueQar ? qar(d.valueQar) : null],
      ["Confidence", `${Math.round((d.confidence ?? 0) * 100)}%`],
      ["Signal", d.clock],
    ],
    amount: d.costQar || null,
    approvalType: typeOfDecision(d),
    requester: null,
    status,
    decided: status === "pending" ? null : status === "expired" ? closed(rec, clockOf(d.decidedAt), d.status === "waiting_approval" ? "From an earlier hotel day: it lapsed without a decision" : say(d.statusText ?? "No longer waiting for approval")) : { by: by ?? "", via: d.decidedVia ?? rec.decided?.via ?? "app", clock: rec.decided?.clock ?? clockOf(d.decidedAt), comment: rec.decided?.comment ?? null },
    practice: false,
    links: { app: d.missionId ? missionLink(ctx, d.missionId) : ctx.url("/?view=platform&section=ops") },
  };
}

/** The card model of one approval record ({ key, kind, refId }), or null when the item is gone. */
export function approvalModel(ctx, rec) {
  if (rec.kind === "mission") return poApproval(ctx, rec);
  if (rec.kind === "request") return requestApproval(ctx, rec);
  if (rec.kind === "decision") return decisionApproval(ctx, rec);
  return null;
}

/** Everything waiting for a person's approval right now, as approval keys. */
export function pendingKeys() {
  return [
    ...workflows.list().filter(poWaiting).map((w) => `mission:${w.id}`),
    ...agentAccess.pending().map((r) => `request:${r.id}`),
    ...autonomy.decisions().filter(decisionWaiting).map((d) => `decision:${d.id}`),
  ];
}

/** An approval that will be generated as a sample for the Teams page (nothing has been sent yet). */
export function sampleApproval(ctx) {
  const guest = crm.list().find((g) => g.loyalty?.tier === "Platinum" && !isAutopilot(g)) ?? null;
  const s = stay(guest);
  return {
    ref: "sample:PO-SAMPLE",
    kind: "mission",
    missionId: null,
    kicker: "Purchase order approval",
    title: "PO-2026-00012 · QAR 650",
    subtitle: say("Luxury airport drop-off · sample"),
    agent: agentOf("finance"),
    ask: "Asks you to approve a purchase order to Pearl Luxury Limousines",
    askSub: say(`${AGENTS.transport?.name ?? "Transport"} booked the car by phone; the guest is waiting for confirmation`),
    facts: [
      ["Amount", "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30"],
      ["Service", say("Cadillac Escalade · hotel → airport · tonight 22:30")],
      ["Guest", say(guestLine(guest) ?? "A Platinum guest")],
      ["Booking", s.line],
      ["Policy", `Above ${AGENTS.finance.name}'s approval limit (the hotel's threshold is ${qar(config.finance.approvalThreshold)})`],
      ["CRM case", "CAS-01234"],
    ],
    checks: [
      { ok: true, label: "Approved supplier", detail: "Pearl Luxury Limousines · V-2041" },
      { ok: true, label: "Contracted rate", detail: "Quoted QAR 650 · contract QAR 650" },
      { ok: true, label: "Budget GS-410", detail: "QAR 10,150 left this month" },
    ],
    why: "Confirmed transfer at the contracted rate for a Platinum guest's departure.",
    risks: [],
    valueAtStake: s.value ? say(`the guest's ${plural(s.nights, "night")} stay, ${qar(s.value)}`) : null,
    amount: 650,
    status: "pending",
    decided: null,
    practice: false,
    links: { app: ctx.url("/") },
  };
}

// ---- alerts ----

export function attentionNotice(ctx, w) {
  const guest = w.guestId ? crm.get(w.guestId) : null;
  return {
    kicker: "Needs a person",
    title: say(w.title),
    subtitle: say(`${w.label} · ${w.id}`),
    status: "Needs a person",
    tone: "Warning",
    agent: agentOf(w.lead),
    line: say(w.statusText),
    lineSub: say(`Led by ${AGENTS[w.lead]?.name ?? w.lead}; retry, cancel or take it over in the app`),
    facts: [["Guest", say(guestLine(guest) ?? w.guestName ?? "")], ["Started", w.clock], ["CRM case", w.crm?.case?.number ?? null]],
    links: [["Open the mission", missionLink(ctx, w.id)], w.crm?.case?.url && [`Open CRM case ${w.crm.case.number}`, w.crm.case.url]].filter(Boolean),
    summary: say(`Needs a person: ${w.title}`),
  };
}

export function completedNotice(ctx, w) {
  const items = missionValue(w);
  const total = items.reduce((sum, i) => sum + i.amount, 0);
  const minutes = Math.max(1, Math.round((Date.parse(w.updatedAt) - Date.parse(w.createdAt)) / 60_000));
  const guest = w.guestId ? crm.get(w.guestId) : null;
  return {
    kicker: "Mission completed",
    title: say(w.title),
    subtitle: say(`${w.label} · ${w.id}`),
    status: "Completed",
    tone: "Good",
    agent: agentOf(w.lead),
    line: say(w.statusText),
    lineSub: `${plural(w.steps?.filter((s) => s.status === "done").length ?? 0, "step")} done in ${minutes < 90 ? plural(minutes, "minute") : `${Math.round(minutes / 6) / 10} hours`}`,
    facts: [["Value", total ? `${qar(total)} · ${items.map((i) => `${say(i.label)} ${qar(i.amount)}`).join(" · ")}` : null], ["Guest", say(guestLine(guest) ?? w.guestName ?? "")], ["CRM case", w.crm?.case?.number ? `${w.crm.case.number} · resolved` : null]],
    links: [["Open the mission", missionLink(ctx, w.id)], w.crm?.case?.url && [`Open CRM case ${w.crm.case.number}`, w.crm.case.url]].filter(Boolean),
    summary: say(`Completed: ${w.title}${total ? ` · ${qar(total)}` : ""}`),
  };
}

/** Platinum members and guests the hotel marked VIP. */
export const isVip = (g) => !isAutopilot(g) && (g.loyalty?.tier === "Platinum" || /\bVIP\b/i.test(g.notes ?? ""));

export function vipNotice(ctx, g) {
  const b = g.booking;
  const s = stay(g);
  const open = [...(g.requests ?? []).filter((r) => r.status !== "done").map((r) => r.summary ?? r.details ?? r.type), ...(g.reservations ?? []).filter((r) => r.status === "confirmed" && r.date >= hotelToday()).map((r) => `${r.treatment ?? r.service ?? r.venue} · ${r.date === hotelToday() ? "today" : dayLabel(r.date)} ${r.time ?? ""}`.trim())].filter(Boolean).slice(0, 5);
  return {
    kicker: "VIP arrival",
    title: say(`${g.fullName} has checked in`),
    subtitle: say(`${g.loyalty?.tier ?? "VIP"} member · room ${b.roomNumber ?? "being assigned"}`),
    status: g.loyalty?.tier ?? "VIP",
    tone: "Accent",
    agent: agentOf("frontoffice"),
    line: say(`Arrival brief for the team: ${g.fullName}`),
    facts: [
      ["Stay", s.line],
      ["Stay value", s.value ? qar(s.value) : null],
      ["Arrival", b.arrival?.flight ? `${b.arrival.flight}${b.arrival.eta ? ` · landed ${b.arrival.eta}` : ""}` : null],
      ["Rate plan", b.ratePlan ?? null],
      ["Preferences", (g.preferences ?? []).join(" · ") || null],
      ["Notes", g.notes ?? null],
      ["Loyalty", g.loyalty ? `${g.loyalty.tier} · ${Number(g.loyalty.points ?? 0).toLocaleString("en-US")} points` : null],
      ["Language", g.language === "ar" ? "Arabic" : g.language === "en" ? "English" : (g.language ?? null)],
    ],
    bullets: open.map((x) => say(x)),
    links: [[say("Open the guest"), guestLink(ctx, g.id)]],
    summary: say(`VIP arrival: ${g.fullName}, room ${b.roomNumber ?? ""}`),
  };
}

// ---- the operation at a glance, the digest and the commands ----

const STATUS_WORD = { awaiting_approval: "awaiting approval", needs_attention: "needs a person", waiting_call: "next call queued", waiting_handoff: "starts after the conversation", working: "working", approved: "approved", vendor_confirmed: "partner confirmed" };

function missionRows(list) {
  return list.slice(0, 6).map((w) => [say(w.title), STATUS_WORD[w.status] ?? w.status.replace(/_/g, " "), say(`${w.id} · ${AGENTS[w.lead]?.name ?? w.lead}${w.data?.autopilot ? " · practice" : ""} · ${w.statusText ?? ""}`)]);
}

function counts() {
  const today = hotelToday();
  const all = workflows.list();
  const todays = all.filter((w) => dayOf(w.createdAt) === today);
  const running = all.filter((w) => !FINAL.has(w.status));
  return {
    today: todays,
    running,
    attention: running.filter((w) => w.status === "needs_attention"),
    completed: todays.filter((w) => w.status === "completed"),
    practice: todays.filter((w) => w.data?.autopilot).length,
    approvals: pendingKeys(),
    calls: liveCalls.list().filter((c) => c.status !== "ended"),
    conversations: crm.listConversations().filter((c) => dayOf(c.startedAt) === today),
  };
}

/** "status": missions, approvals, calls, the autopilot and (with the finance permission) today's value. */
export function statusSummary(ctx, { finance }) {
  const c = counts();
  const ap = autopilot.view();
  const value = finance ? todayLedger().total : null;
  return {
    kicker: "Status",
    title: say(`${config.hotel.brand} right now · ${hotelClock.hhmm()}`),
    subtitle: `Hotel time · ${new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: config.hotel.timeZone })}`,
    kpis: [
      { label: "Missions running", value: c.running.length },
      { label: "Need a person", value: c.attention.length, tone: c.attention.length ? "Warning" : "Default" },
      { label: "Approvals waiting", value: c.approvals.length, tone: c.approvals.length ? "Warning" : "Default" },
      finance && { label: "Value today", value: qar(value), tone: "Good" },
    ],
    sections: [
      {
        title: "Right now",
        rows: [
          ["Calls in progress", c.calls.length, c.calls.slice(0, 3).map((x) => `${x.agentName ?? "Agent"} · ${x.counterpart ?? x.guestName ?? ""}`).join(" · ") || null],
          ["Autopilot", ap.settings.enabled ? "On" : "Off", ap.settings.enabled ? `${ap.today.started} of ${ap.today.planned} signals acted on today` : "The agents act only when a person or a guest asks"],
          ["Missions today", c.today.length, `${c.completed.length} completed${c.practice ? ` · ${c.practice} autopilot practice runs` : ""}`],
          ["Conversations today", c.conversations.length, null],
        ],
      },
      { title: "Need a person", rows: missionRows(c.attention), empty: "Nothing needs a person right now" },
    ],
    links: [["Open the app", ctx.url("/")]],
    refreshVerb: "status",
  };
}

export function missionsSummary(ctx) {
  const c = counts();
  const live = c.running.filter((w) => w.status !== "needs_attention").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return {
    kicker: "Missions",
    title: say(`${plural(c.running.length, "mission")} running · ${c.attention.length} need${c.attention.length === 1 ? "s" : ""} a person`),
    kpis: [
      { label: "Running", value: c.running.length },
      { label: "Need a person", value: c.attention.length, tone: c.attention.length ? "Warning" : "Default" },
      { label: "Completed today", value: c.completed.length, tone: "Good" },
    ],
    sections: [
      { title: "Need a person", rows: missionRows(c.attention), empty: "Nothing needs a person" },
      { title: "Running now", rows: missionRows(live.filter((w) => !w.data?.autopilot).concat(live.filter((w) => w.data?.autopilot))), empty: "No mission is running" },
    ],
    links: [["Open the mission ledger", ctx.url("/?view=operations&section=ledger")]],
    refreshVerb: "missions",
  };
}

export async function valueSummary(ctx) {
  const t = todayLedger();
  const ledger = await Promise.race([valueLedger.ledger().catch(() => null), new Promise((resolve) => setTimeout(() => resolve(null), 8_000))]);
  const top = [...t.items].sort((a, b) => b.amount - a.amount).slice(0, 5);
  return {
    kicker: "Value",
    title: `${qar(t.total)} created today`,
    subtitle: "By the value rules in the app, on the expected basis: counted only when a mission completes, net of the AI and Azure running cost",
    kpis: [
      { label: "Value today", value: qar(t.total), tone: "Good" },
      { label: "Staff time returned", value: `${Math.round((t.staffMinutes / 60) * 10) / 10} h` },
      { label: "AI and telephony cost", value: qar(t.aiCost) },
      ledger?.runRate?.perYear && { label: "Run rate a year", value: qar(ledger.runRate.perYear) },
    ],
    sections: [
      { title: "By category", rows: Object.entries(t.byCategory).filter(([, v]) => v).map(([k, v]) => [CATEGORIES[k] ?? k, qar(v), null]), empty: "No value booked yet today" },
      { title: "Largest items", rows: top.map((i) => [say(i.label), qar(i.amount), i.basis ?? null]), empty: "Nothing yet" },
    ],
    links: [["Open the value ledger", ctx.url("/?view=operations&section=agents")]],
    refreshVerb: "value",
  };
}

/** The daily digest: today's value, missions, signals and what waits for a person. */
export function digestSummary(ctx, { finance }) {
  const c = counts();
  const ap = autopilot.view();
  const t = todayLedger();
  const auto = autonomy.view().summary;
  return {
    kicker: "Daily digest",
    title: say(`Today at ${config.hotel.brand} · ${hotelClock.hhmm()}`),
    subtitle: new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: config.hotel.timeZone }),
    kpis: [
      finance && { label: "Value created", value: qar(t.total), tone: "Good" },
      { label: "Missions", value: c.today.length },
      { label: "Completed", value: c.completed.length, tone: "Good" },
      { label: "Approvals waiting", value: c.approvals.length, tone: c.approvals.length ? "Warning" : "Default" },
    ],
    sections: [
      {
        title: "The day",
        rows: [
          ["Signals the agents acted on", `${ap.today.started} of ${ap.today.planned}`, ap.settings.enabled ? "Autopilot on" : "Autopilot off"],
          ["Autonomous decisions", auto.actedToday, `${auto.waitingApproval} waiting for approval · ${auto.flagged} flagged`],
          ["Conversations", c.conversations.length, "Calls, WhatsApp, SMS and the lobby avatar"],
          ["Need a person", c.attention.length, null],
          finance && ["Staff time returned", `${Math.round((t.staffMinutes / 60) * 10) / 10} h`, `AI and telephony cost ${qar(t.aiCost)}`],
        ].filter(Boolean),
      },
      { title: "Waiting for a person", rows: missionRows(c.running.filter((w) => ["awaiting_approval", "needs_attention"].includes(w.status))), empty: "Nothing is waiting" },
    ],
    note: "Sent by the AI workforce every day at the time set on the Microsoft Teams page; type “approvals” to decide what waits for you.",
    links: [[say("Open Hotel today"), ctx.url("/")]],
  };
}
