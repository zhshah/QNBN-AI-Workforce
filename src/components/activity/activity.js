// Every operation the agents performed, in the hotel's words: who did what, to whom and with what result, built from the
// app's live lists (missions with their steps and calls, emails, WhatsApp and SMS messages, conversations).
import { moneyOf } from "../command/value.js";
import { FINAL } from "../team.js";
import { plainDetail } from "../../format.js";

const FAILED_CALL = { not_connected: "did not answer", not_started: "did not start", failed: "did not go through", voicemail: "went to voicemail", declined: "declined" };
const TALK = { concierge: "Talked with {who} at the lobby screen", inbound: "Answered a call from {who}", phone: "Called {who}", whatsapp: "WhatsApp chat with {who}", sms: "Text chat with {who}" };
const MESSAGE_NAME = { whatsapp: "WhatsApp", sms: "Text" };
const pad = (n) => String(n).padStart(2, "0");
// 23:59:00, where the demo clock stops.
const LAST_SECOND = (23 * 60 + 59) * 60;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const quote = (text, max = 90) => {
  const value = String(text ?? "").replace(/[*_]/g, "").replace(/\s+/g, " ").trim();
  return value ? `“${value.length > max ? `${value.slice(0, max - 1)}…` : value}”` : null;
};

/** Time of day on the hotel clock for a moment (ISO or ms): the demo clock can differ from the wall clock. */
export function hotelTime(at, clock, { seconds = false } = {}) {
  const t = typeof at === "number" ? at : Date.parse(at ?? "");
  if (!Number.isFinite(t)) return "";
  const format = (total) => {
    const s = ((Math.floor(total) % 86_400) + 86_400) % 86_400;
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}${seconds ? `:${pad(s % 60)}` : ""}`;
  };
  // The demo clock runs on from the time it was set and stops at 23:59 (server/clock.js).
  if (clock?.mode === "demo" && Number.isFinite(clock.anchor) && Number.isFinite(clock.setAt)) return format(Math.min(LAST_SECOND, clock.anchor * 60 + (t - clock.setAt) / 1000));
  if (clock?.mode === "demo" && Number.isFinite(clock.minutes) && Number.isFinite(clock.at)) return format(clock.minutes * 60 + (t - clock.at) / 1000);
  return new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hourCycle: "h23", timeZone: clock?.timeZone ?? "Asia/Qatar" });
}

/** A step title after its actor's name, without repeating it: ("Reem", "Reem phones Nadia") → "phones Nadia". */
export function afterName(title, name) {
  const text = String(title ?? "");
  return name && text.startsWith(`${name} `) && /^[a-z]/.test(text.slice(name.length + 1)) ? text.slice(name.length + 1) : text;
}

/** A contact's name with their role, as the agents' operations name people. */
export function personLabel(team, key, name) {
  if (key?.startsWith("guest:") || key?.startsWith("waitlist:")) return `${name} (guest)`;
  const contact = team.contacts.find((c) => c.key === key);
  const role = contact?.role ?? null;
  return role ? `${name ?? contact.name} (${role})` : (name ?? contact?.name ?? "a contact");
}

/** "Reem calls Amira about the no-show charge" → "Calling Amira about the no-show charge". */
export function callingText(title, agentName) {
  if (!title) return null;
  const own = agentName ? new RegExp(`^${escape(agentName)}\\s+calls\\s+`, "i") : null;
  return own && own.test(title) ? title.replace(own, "Calling ") : title;
}

function emailOp(e, missions) {
  const to = e.to?.role ? `${e.to.name} (${e.to.role})` : (e.to?.name ?? "the team");
  const status = e.status === "simulated" ? "simulated" : e.status === "failed" ? "failed" : ["queued", "sending"].includes(e.status) ? "running" : "done";
  // A mission's email is told as what it did (notified someone); the email is the medium.
  const sent = e.workflowId ? `Notified ${to} by email` : `Emailed ${to}`;
  const title = { failed: `Email to ${to} not sent`, preview: `Email to ${to} (preview, not sent)`, queued: `Emailing ${to}`, sending: `Emailing ${to}` }[e.status] ?? sent;
  return {
    id: `email:${e.id}`,
    kind: "email",
    actor: e.agentKey ?? null,
    at: Date.parse(e.createdAt),
    clock: e.clock ?? null,
    title,
    detail: quote(e.subject, 110),
    status,
    practice: e.status === "simulated",
    workflowId: e.workflowId ?? null,
    missionTitle: e.workflowId ? (missions.get(e.workflowId)?.title ?? null) : null,
    ref: { kind: "email", id: e.id },
  };
}

const INBOUND_TITLE = { approved_for_payment: "Approved an invoice from {who}", mission_updated: "Acted on an email from {who}", replied: "Answered an email from {who}", mission_started: "Started a mission from {who}'s email", flagged: "Flagged an email from {who} to a manager", logged: "Read an email from {who}", needs_person: "Email from {who} needs a person", resolved: "Email from {who}: resolved", processing: "Reading an email from {who}" };

/** An email that arrived in the hotel mailbox, as the operation of the agent who handled it. */
function inboundOp(m, missions) {
  const a = m.actingAs;
  const who = a?.type === "partner" ? (a.organisation ?? a.name) : a?.type === "guest" ? `${a.name} (guest)` : (a?.name ?? m.from?.name ?? "an unknown sender");
  const missionId = m.startedMissionId ?? m.workflowId ?? null;
  return {
    id: `inbound:${m.id}`,
    kind: "inbound",
    actor: m.agent ?? "concierge",
    at: Date.parse(m.receivedAt),
    clock: m.clock ?? null,
    title: (INBOUND_TITLE[m.status] ?? "Read an email from {who}").replace("{who}", who),
    detail: m.statusText ?? quote(m.subject, 110),
    status: m.status === "processing" ? "running" : m.status === "needs_person" ? "attention" : "done",
    workflowId: missionId,
    missionTitle: missionId ? (missions.get(missionId)?.title ?? null) : null,
    ref: { kind: "inbound", id: m.id },
  };
}

function messageOp(m, channel, missions) {
  const status = m.status === "simulated" ? "simulated" : m.status === "failed" ? "failed" : ["held", "preview", "sending"].includes(m.status) ? "running" : "done";
  return {
    id: `${channel}:${m.id}`,
    kind: channel,
    actor: m.agentKey ?? null,
    at: Date.parse(m.createdAt),
    clock: m.clock ?? null,
    title: `${MESSAGE_NAME[channel]} to ${m.name ?? "a guest"}`,
    detail: quote(m.text, 110),
    status,
    practice: m.status === "simulated",
    workflowId: m.workflowId ?? null,
    missionTitle: m.workflowId ? (missions.get(m.workflowId)?.title ?? null) : null,
    ref: { kind: "message", channel, id: m.id },
  };
}

function callOp(w, call, step, last, conversation, team, clock) {
  const who = personLabel(team, call.contact, call.contactName);
  const live = ["claimed", "live"].includes(call.status);
  const failed = call.status === "failed";
  const outcome = failed ? (FAILED_CALL[call.outcome] ?? "did not answer") : null;
  const result = last && step.detail && step.status !== "running" && !failed ? step.detail : (conversation?.aiNotes?.headline ?? conversation?.summary ?? null);
  const at = Date.parse(call.startedAt ?? call.claimedAt ?? call.createdAt);
  return {
    id: `call:${w.id}:${call.id}`,
    kind: "call",
    actor: call.agent,
    at,
    clock: hotelTime(at, clock) || step.clock,
    title: live ? `Calling ${who}` : failed ? `Called ${who}: ${outcome}` : `Called ${who}`,
    detail: live ? (call.title ?? null) : result,
    status: live ? "running" : failed ? "failed" : "done",
    practice: Boolean(w.data?.autopilot) || call.mode === "ai",
    workflowId: w.id,
    missionTitle: w.title,
    ref: { kind: "call", conversationId: call.conversationId ?? null, workflowId: w.id, callId: call.id },
  };
}

/** A record the agents wrote in Dynamics 365 (the hotel's CRM): the case, a task, a note, a booking update, the resolution. */
function crmOp(w, op, clock) {
  const at = Date.parse(op.at);
  return {
    id: `crm:${w.id}:${op.key}`,
    kind: "crm",
    actor: op.actor && !op.actor.includes(":") && op.actor !== "booking" ? op.actor : w.lead,
    at,
    clock: op.clock ?? hotelTime(at, clock),
    title: op.title,
    detail: op.detail ?? null,
    status: "done",
    workflowId: w.id,
    missionTitle: w.title,
    crm: { kind: op.kind, number: op.number ?? null, url: op.url ?? null },
    ref: { kind: "crm", workflowId: w.id, key: op.key },
  };
}

/**
 * The operations, newest first. Steps with a call are told by their calls, steps an incoming email changed by that
 * email, the others (those that sent an email too: the email is their detail) by their title and what they changed.
 * Each record written to Dynamics 365 is an operation of its own. Guest conversations outside missions are included.
 */
export function buildActivity({ workflows = [], emails = [], inbox = [], conversations = [], whatsapp = [], sms = [], team, clock = null }) {
  const ops = [];
  const missions = new Map(workflows.map((w) => [w.id, w]));
  const talks = new Map(conversations.map((c) => [c.id, c]));
  const names = new Map((team?.agents ?? []).map((a) => [a.key, a.name]));
  const told = new Set();
  for (const w of workflows) {
    for (const step of w.steps ?? []) {
      if (!step.at || !["done", "running", "failed", "preview"].includes(step.status)) continue;
      if (step.inboundId) continue;
      const calls = w.calls.filter((c) => c.step === step.key && ["claimed", "live", "done", "failed"].includes(c.status));
      if (calls.length) {
        calls.forEach((call, i) => ops.push(callOp(w, call, step, i === calls.length - 1, talks.get(call.conversationId), team, clock)));
        continue;
      }
      if (step.emailId) told.add(step.emailId);
      const actor = step.actor === "booking" ? w.lead : step.actor;
      ops.push({
        id: `step:${w.id}:${step.key}`,
        kind: step.emailId ? "relay" : "step",
        actor,
        at: Date.parse(step.at),
        clock: step.clock ?? null,
        title: afterName(step.title, names.get(actor)),
        detail: plainDetail(step.detail) ?? null,
        status: step.status === "preview" ? "done" : step.status,
        practice: Boolean(step.emailId && w.data?.autopilot),
        money: step.status === "done" ? moneyOf(w, step) : null,
        workflowId: w.id,
        missionTitle: w.title,
        ref: { kind: "step", workflowId: w.id, stepKey: step.key },
      });
    }
    for (const op of w.crm?.ops ?? []) if (op.state === "done" && !op.secondary && !op.external && op.at) ops.push(crmOp(w, op, clock));
  }
  for (const e of emails) if ((e.agentKey || e.workflowId) && !told.has(e.id)) ops.push(emailOp(e, missions));
  for (const m of inbox) ops.push(inboundOp(m, missions));
  for (const [channel, list] of [["whatsapp", whatsapp], ["sms", sms]]) {
    for (const m of list) if (m.direction === "out" && m.agentKey && !m.handset) ops.push(messageOp(m, channel, missions));
  }
  for (const c of conversations) {
    if (c.workflowId || c.channel === "agent" || !c.connectedAt || !TALK[c.channel]) continue;
    const who = c.guestName ?? (c.channel === "concierge" ? "a visitor" : "a caller");
    const at = Date.parse(c.startedAt);
    ops.push({
      id: `talk:${c.id}`,
      kind: "talk",
      actor: c.agentKey ?? "concierge",
      at,
      clock: hotelTime(at, clock),
      title: TALK[c.channel].replace("{who}", who),
      detail: c.aiNotes?.headline ?? c.purposeLabel ?? null,
      status: c.status === "live" ? "running" : "done",
      practice: Boolean(c.aiGuest),
      workflowId: null,
      ref: { kind: "call", conversationId: c.id },
    });
  }
  return ops.filter((op) => Number.isFinite(op.at)).sort((a, b) => b.at - a.at);
}

/** What an agent is doing right now, in plain words, and the live call to watch if it is on one. */
export function agentNow(agent, { workflows = [], calls = [], ops = [] }) {
  const call = calls.find((c) => c.agentKey === agent.key && c.status !== "ended");
  if (call) {
    const practice = call.transport === "simulated";
    const text = call.channel === "agent" ? callingText(call.purposeLabel, agent.name) : call.inbound ? `Answering a call from ${call.guestName ?? "a caller"}` : call.channel === "concierge" ? `Talking with ${call.guestName ?? "a visitor"} at the lobby screen` : `On a call with ${call.guestName ?? "a guest"}`;
    return { state: "call", text: text ?? "On a call", sub: practice ? "practice call · an AI plays the other side" : call.standIn ? "rehearsal · an AI plays the other side" : null, callId: call.id };
  }
  const open = workflows.filter((w) => !FINAL.has(w.status) && w.status !== "cancelled");
  // "Engineering · case CAS-…": the department queue the mission's case is assigned to in Dynamics 365.
  const sub = (w) => [w.crm?.case?.number ? `${w.crm.case.departmentName} · case ${w.crm.case.number}` : null, w.title].filter(Boolean).join(" · ");
  for (const w of open) {
    const step = w.steps.find((s) => s.status === "running" && (s.actor === agent.key || (s.actor === "booking" && w.lead === agent.key)));
    if (step) return { state: "busy", text: step.title, sub: sub(w), workflowId: w.id };
  }
  for (const w of open) {
    const next = w.calls.find((c) => c.agent === agent.key && ["queued", "claimed"].includes(c.status));
    if (next) return { state: "busy", text: `Next: ${callingText(next.title, agent.name)}`, sub: sub(w), workflowId: w.id };
  }
  const waiting = open.find((w) => w.lead === agent.key);
  if (waiting) return { state: "waiting", text: waiting.statusText, sub: sub(waiting), workflowId: waiting.id };
  const last = ops.find((op) => op.actor === agent.key);
  return { state: "idle", text: "Available", sub: last ? `last active ${last.clock ?? ""}`.trim() : "nothing yet today" };
}
