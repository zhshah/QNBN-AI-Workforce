import { config } from "../../config.js";
import { crm } from "../../crm.js";
import { hotelClock } from "../../clock.js";
import { agentAccess } from "../../agent-access.js";
import { approvers } from "../../approvers.js";
import { AGENTS, guestContact } from "../../personas.js";
import { toE164, whatsapp } from "../../whatsapp.js";
import { sms } from "../../sms.js";
import { nowIso } from "../common.js";

/**
 * What the three Frontier stories share: who started them and on which channel, the guest update that answers on that
 * same channel (and only there), the designated approver's decision with a time limit, and the Teams alert.
 */

export const FRONTIER_TYPES = new Set(["frontier_medical", "frontier_group", "frontier_occasion"]);
// How long a designated approver has to decide before the story takes its fallback (Admin › Organisation; the
// deployment's FRONTIER_APPROVAL_MINUTES is the default). Read for each request: a change applies to the next one.
export const approvalMinutes = () => config.organisation?.approvalMinutes ?? 10;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
// The seed's demo numbers (+1 425 555 01xx) are made up: they never ring.
const FICTIONAL = /^\+1425555\d{4}$/;
const VIA = { teams: "in Microsoft Teams", app: "in the app", phone: "on the phone", email: "by email" };

export const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
export const ending = (phone) => (phone ? `ending ${String(phone).replace(/\D/g, "").slice(-4)}` : null);
export const realPhone = (phone) => {
  const e164 = toE164(phone);
  return e164 && !FICTIONAL.test(e164) ? e164 : null;
};
export const minutesBetween = (from, to) => (from && to ? Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60_000)) : null);
export const viaText = (via) => VIA[via] ?? "";

/** The Frontier stories are always a guest's own: the autopilot never starts one. */
export function guestOnly(input) {
  if (input?.autopilot) throw Object.assign(new Error("Frontier stories start from a guest, never from the autopilot"), { status: 409 });
}

/** A mission of this story the conversation (or, within two hours, the same guest) already started and that is still open. */
export function openMission(list, type, { conversationId = null, guestId = null }) {
  const recent = Date.now() - 2 * 3_600_000;
  const sameTalk = (w) => conversationId && (w.sourceConversationId === conversationId || w.data?.conversationId === conversationId);
  const sameGuest = (w) => guestId && w.guestId === guestId && Date.parse(w.createdAt) > recent;
  return list.find((w) => w.type === type && !FINAL.has(w.status) && (sameTalk(w) || sameGuest(w))) ?? null;
}

// Missions whose long part (a person's decision and what follows it) is running in the background, by id.
const running = new Map();

/**
 * Runs a story's long part (a designated approver's decision, then the steps after it) without holding up what released
 * it: a chat's reply queue, the inbox's next email, the end of a call or the app's start. A failure stops the mission
 * visibly (Needs attention · Retry) instead of leaving it Working.
 */
export function inBackground(engine, id, what, run) {
  running.set(id, (running.get(id) ?? 0) + 1);
  Promise.resolve()
    .then(run)
    .catch(async (error) => {
      console.error(`[frontier] ${id} ${what}:`, error);
      await engine
        .update(id, (x) => {
          if (FINAL.has(x.status) || x.status === "needs_attention") return false;
          Object.assign(x, { status: "needs_attention", statusText: `Stopped: ${what} (see the server log) · Retry` });
        })
        .catch(() => {});
    })
    .finally(() => {
      const left = (running.get(id) ?? 1) - 1;
      if (left > 0) running.set(id, left);
      else running.delete(id);
    });
}

/** Whether a mission's long part is running now (after a restart, nothing is: the engine's recovery asks this). */
export const isRunning = (id) => running.has(id);

/** How the guest reached the hotel for this mission: the conversation, its channel and the number or address it came from. */
export function reachOf(w) {
  const id = w.sourceConversationId ?? w.data?.conversationId ?? null;
  const c = id ? crm.getConversation(id) : null;
  const guest = w.guestId ? crm.get(w.guestId) : null;
  const channel = c?.channel ?? w.sourceChannel ?? null;
  const phone = toE164(c?.whatsapp?.phone ?? c?.sms?.phone ?? c?.caller ?? w.data?.caller ?? guest?.phone ?? null);
  return { conversation: c, channel, phone, handset: c?.sms?.handset ? (c.guestId ?? w.guestId ?? null) : null, email: c?.email?.address ?? null };
}

/** When the guest first wrote or called about it. */
export const firstContactAt = (w) => reachOf(w).conversation?.startedAt ?? w.createdAt;

/** The one channel a guest update takes besides email: the one they used; after a call or the avatar, WhatsApp when it reaches them now, else SMS. */
export function channelFor(reach) {
  if (reach.channel === "whatsapp" || reach.channel === "sms") return reach.phone ? reach.channel : null;
  if (reach.channel === "email" || !reach.phone) return null;
  if (whatsapp.provider && (whatsapp.windowOpen(reach.phone) || Boolean(whatsapp.view().status.template))) return "whatsapp";
  return sms.reach(reach.phone).ok ? "sms" : null;
}

/** "here on WhatsApp", "by text message", "by email", or after a call "by email and a message to their mobile". */
export function sameChannelText(channel) {
  return { whatsapp: "here on WhatsApp", sms: "by text message", email: "by email" }[channel] ?? "by email and a message to their mobile";
}

const whatsappText = (heading, lines, agentKey) =>
  [`*${config.hotel.name}*`, `*${heading}*`, "", ...lines, "", AGENTS[agentKey] ? `— ${AGENTS[agentKey].name}, ${AGENTS[agentKey].title}` : null]
    .filter((line) => line !== null)
    .join("\n")
    .slice(0, 1500);
const smsText = (lines) => `${config.hotel.brand}: ${lines.join(" ")}`.replace(/\s+/g, " ").slice(0, 600);

/**
 * A guest update: the email (never copied to WhatsApp or SMS by the engine) plus exactly one message on the guest's own
 * channel. On email it goes to the address they wrote from. `lines` are the message's short sentences. Both are recorded
 * on the mission (`data.sent`). Returns { email, message, via }.
 */
export async function tellGuest(engine, id, { agentKey, kind, subject, heading, subheading, blocks, lines }) {
  const w = engine.get(id);
  const guest = w.guestId ? crm.get(w.guestId) : null;
  const reach = reachOf(w);
  let email = null;
  if (guest) {
    const to = reach.channel === "email" && reach.email ? { ...guestContact(guest), realEmail: reach.email } : guestContact(guest);
    email = await engine.email(id, { agentKey, to, kind, subject, heading, subheading, blocks, whatsappCopy: false, smsCopy: false });
  }
  const via = channelFor(reach);
  const who = { name: guest?.fullName ?? null, role: guest ? "Hotel guest" : null, conversationId: reach.conversation?.id ?? null };
  let message = null;
  if (via === "whatsapp") message = await engine.whatsapp(id, { to: reach.phone, text: whatsappText(heading, lines, agentKey), kind: "update", agentKey, ...who });
  if (via === "sms") message = await engine.sms(id, { to: reach.phone, text: smsText(lines), kind: "update", agentKey, handset: reach.handset, ...who });
  const entry = (channel, m, to) => ({ channel, kind, id: m.id, status: m.status, to, reason: m.reason ?? null, at: nowIso(), clock: hotelClock.hhmm() });
  await engine.update(id, (x) => {
    if (email?.id && message?.id) (x.copies ??= {})[email.id] = [via === "whatsapp" ? "WhatsApp" : "SMS"];
    x.data.sent = [...(x.data.sent ?? []), ...(email?.id ? [entry("email", email, email.deliveredTo ?? email.to?.name ?? null)] : []), ...(message?.id ? [entry(via, message, message.phone ?? reach.phone)] : [])];
  });
  return { email, message, via };
}

/** "emailed and sent by WhatsApp", for a step's detail. */
export function toldText({ email, message, via }) {
  const label = via === "whatsapp" ? "WhatsApp" : "SMS";
  const extra = !message
    ? null
    : message.status === "held"
      ? `${label} waits until they write (24-hour window)`
      : message.status === "preview"
        ? `${label} recorded, not sent (${message.reason ?? "not set up in Admin › Communications"})`
        : message.status === "failed"
          ? `${label} not sent: ${message.reason ?? "error"}`
          : `sent by ${label}`;
  return [email?.id ? (email.status === "preview" ? "email preview" : "emailed") : null, extra].filter(Boolean).join(" and ") || "nothing could be sent";
}

/**
 * Asks the designated approver of `approvalType` (a Microsoft Teams card, or the app) and waits at most approvalMinutes();
 * then the request is withdrawn and the story takes its fallback. The decision goes on `step` and in `data.approvals`.
 * Returns { approved, timedOut, cancelled, by, via, comment, clock }.
 */
export async function askPerson(engine, id, { step, agent, op, approvalType, what, amount = null, detail = null, card }) {
  const w = engine.get(id);
  const minutes = approvalMinutes();
  const route = approvers.route(approvalType);
  const first = route.people[0] ?? null;
  const approver = first ? { name: first.name, upn: first.upn ?? null, note: first.note ?? null } : null;
  const request = await agentAccess.request({ kind: "gate", agent, op, what, amount, missionId: id, detail, payload: { approvalType, requester: null, approver, card }, practice: Boolean(w.data?.autopilot) });
  const decided = agentAccess.wait(request.id);
  const who = approver ? `${approver.name}${approver.note ? ` (${approver.note})` : ""}` : "a manager whose role may approve it";
  await engine.update(id, (x) => {
    (x.access ??= {}).pending = [...(x.access.pending ?? []), { id: request.id, agent, op, what: request.what, amount, at: request.at, clock: request.clock }];
    Object.assign(x, { status: "awaiting_approval", statusText: `Waiting for ${who}: ${AGENTS[agent]?.name ?? agent} asks to ${request.what}` });
    engine.step(x, step, { status: "waiting", detail: `Sent to ${who}${approver ? `, the designated approver for ${route.label.toLowerCase()}` : ""} · ${minutes} minutes to decide` });
  });
  let timer;
  const result = await Promise.race([decided, new Promise((resolve) => (timer = setTimeout(() => resolve("timeout"), minutes * 60_000)))]);
  clearTimeout(timer);
  if (result === "timeout") await agentAccess.withdraw(request.id, `No decision within ${minutes} minutes`);
  const r = agentAccess.get(request.id);
  const cancelled = engine.get(id)?.status === "cancelled";
  const timedOut = !cancelled && r.status === "expired";
  const decision = { approved: r.status === "approved", timedOut, cancelled, by: timedOut ? null : String(r.decidedBy ?? "").replace(/ \(placed the call\)$/, ""), via: r.via ?? null, comment: r.comment ?? null, clock: r.decidedClock ?? hotelClock.hhmm(), at: r.decidedAt ?? nowIso(), approver: approver?.name ?? null, requestId: r.id };
  const said = decision.approved ? `Approved by ${decision.by} ${viaText(decision.via)}` : timedOut ? `No decision within ${minutes} minutes` : `Rejected by ${decision.by} ${viaText(decision.via)}`;
  await engine.update(id, (x) => {
    if (x.access) x.access.pending = (x.access.pending ?? []).filter((p) => p.id !== request.id);
    x.data.approvals = [...(x.data.approvals ?? []), { step, type: approvalType, label: route.label, what: request.what, amount, askedClock: request.clock, askedAt: request.at, ...decision }];
    engine.step(x, step, { status: decision.approved ? "done" : "failed", detail: `${said.trim()}${decision.comment ? `: “${decision.comment}”` : ""}` });
    if (x.status === "awaiting_approval") Object.assign(x, { status: "working", statusText: said.trim() });
  });
  return decision;
}

/** A Teams alert (when Teams is set up here): resolves with the number of chats it reached, or null. */
export function alertTeams(engine, id, notice) {
  if (!engine.listenerCount("teams-alert")) return Promise.resolve(null);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 20_000);
    engine.emit("teams-alert", {
      workflowId: id,
      notice,
      done: (sent) => {
        clearTimeout(timer);
        resolve(sent);
      },
    });
  });
}
