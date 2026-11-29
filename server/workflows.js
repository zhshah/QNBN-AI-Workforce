import { EventEmitter } from "node:events";
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import { config, showcaseOf } from "./config.js";
import { crm, hotelToday } from "./crm.js";
import { hotelClock } from "./clock.js";
import { provideHolds, waitlist } from "./inventory.js";
import { mailer } from "./mailer.js";
import { whatsapp } from "./whatsapp.js";
import { sms } from "./sms.js";
import { AGENTS, CONTACTS, guestContact, waitlistContact } from "./personas.js";
import { crmPerson } from "./crm-people.js";
import { newId, nowIso, QUEUED_NOTE } from "./playbooks/common.js";
import { readJson, writeQueue } from "./store.js";
import { crmView } from "./crm-ops.js";
import { agentAccess, OPERATION } from "./agent-access.js";
import { explain } from "./guardrails.js";
import { agentJobs } from "./agent-jobs.js";
import transfer from "./playbooks/transfer.js";
import maintenance from "./playbooks/maintenance.js";
import itIncident from "./playbooks/itIncident.js";
import staffCover from "./playbooks/staffCover.js";
import lateArrival from "./playbooks/lateArrival.js";
import waitlistOffer from "./playbooks/waitlistOffer.js";
import lateCheckout from "./playbooks/lateCheckout.js";
import guestRequest from "./playbooks/guestRequest.js";
import facility from "./playbooks/facility.js";
import custom from "./playbooks/custom.js";
import rateChange from "./playbooks/rateChange.js";
import frontierMedical from "./playbooks/frontier/medical.js";
import frontierGroup from "./playbooks/frontier/group.js";
import frontierOccasion from "./playbooks/frontier/occasion.js";

export { VENDOR } from "./playbooks/transfer.js";
export const PLAYBOOKS = Object.fromEntries([transfer, maintenance, itIncident, staffCover, lateArrival, waitlistOffer, lateCheckout, guestRequest, facility, custom, rateChange, frontierMedical, frontierGroup, frontierOccasion].map((p) => [p.type, p]));

const FILE = process.env.WORKFLOWS_FILE || path.join(import.meta.dirname, "..", "data", "workflows.json");
const DATA_VERSION = 2;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
/** The hotel (Doha) date of an ISO time. */
export const dayOf = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date(iso));
const NOT_SENT = { id: null, status: "cancelled", reason: "the mission was cancelled", deliveredTo: null };
// Mission call tools that change something under an agent's access policy (the others record what was said).
export const TOOL_OPS = {
  record_vendor_confirmation: ["booking.change", "book the transfer on the guest's reservation"],
  record_pickup_change: ["booking.change", "change the airport pickup on the booking"],
  record_arrival_status: ["booking.change", "change the booking (hold or release the room)"],
  record_offer_response: ["booking.change", "book the released room"],
  record_checkout_plan: ["booking.change", "change the guest's check-out on the booking"],
  record_shift_response: ["hr.data", "update the staff roster"],
};
const NOT_PERMITTED = "Not permitted: the hotel's access policy for AI agents does not allow you to do this. Tell them politely, in one sentence, that you are not permitted to do that yourself and that you will ask a colleague to follow up. Do not try again; carry on with the rest of the call.";
const NEEDS_PERSON = "This needs a person's approval first (the hotel's access policy for AI agents). Tell them a colleague will confirm it shortly; do not say it is done. Carry on with the rest of the call.";
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
// A refusal by one of the organisation's guardrails names it (server/guardrails.js); the agent's own permissions say "by policy".
const guarded = (v) => (v?.guardrail ? { guardrail: v.guardrail, because: v.because } : {});
const blockedLabel = (v, op) => `Blocked by ${v?.guardrail ? `the guardrail “${v.guardrail.name}”` : "policy"}: ${OPERATION[op].label}`;
const askedBy = (v) => (!v?.guardrail ? "" : v.guardrail.id === "HALT" ? " · autonomy is paused" : ` · sent to a person by the guardrail “${v.guardrail.name}” (${v.guardrail.id})`);
// Set while a playbook builds a mission that start() was asked to run on autopilot.
const autopilotStart = new AsyncLocalStorage();
// Set while a person in the console starts a mission (asOperator): who they are, and the job they assigned.
const startedBy = new AsyncLocalStorage();
let crmViewFailed = false;

/** The mission's operations in the CRM (planned from its state, with the records already written): never stops a save. */
function withCrm(workflow) {
  try {
    workflow.crm = crmView(workflow);
  } catch (error) {
    if (!crmViewFailed) console.error(`[workflow] ${workflow.id} CRM operations could not be planned:`, error);
    crmViewFailed = true;
  }
  return workflow;
}

/**
 * Work that was already in flight when a mission ended (an email being sent, an agent task) may still record its result,
 * but the mission keeps its final status, new calls are dropped and, once cancelled, steps that had not started stay skipped.
 */
function keepFinal(before, after) {
  Object.assign(after, { status: before.status, statusText: before.statusText });
  for (const call of after.calls) {
    const was = before.calls.find((c) => c.id === call.id)?.status;
    if (["held", "queued", "claimed"].includes(call.status) && call.status !== was) call.status = "cancelled";
  }
  if (before.status === "cancelled") for (const step of after.steps) if (["pending", "waiting"].includes(step.status)) Object.assign(step, { status: "skipped", detail: null });
}

export function resolveContact(key) {
  if (key.startsWith("guest:")) return guestContact(crm.get(key.slice(6)));
  if (key.startsWith("waitlist:")) {
    const entry = waitlist().find((e) => e.id === key.slice(9));
    return entry ? waitlistContact(entry) : null;
  }
  // A client's representative ("client:", "rep:") or a vendor's or partner's person ("vendor:", "vcon:") from the CRM.
  return CONTACTS[key] ?? crmPerson(key) ?? undefined;
}

/**
 * The number a guest used when they reached the hotel themselves (a real call or WhatsApp, not a rehearsal) in the
 * conversation that started this mission. Calling them back is calling a real person: their phone rings, whatever the
 * AI stand-in setting says.
 */
export function waitingGuestPhone(w, contact) {
  if (!w?.guestId || contact !== `guest:${w.guestId}` || !w.sourceConversationId) return null;
  const source = crm.getConversation(w.sourceConversationId);
  if (!source || source.simulated || source.aiGuest || source.guestId !== w.guestId) return null;
  const onFile = crm.get(w.guestId)?.phone ?? null;
  if (source.channel === "inbound") return source.caller ?? onFile;
  if (source.channel === "whatsapp") return source.whatsapp?.phone ?? onFile;
  if (source.channel === "sms") return source.sms?.phone ?? onFile;
  // A guest who emailed for a doctor is called on the number the email reply named (the phone on file, or one they gave).
  if (source.channel === "email") return w.data?.callGuestOnFile ?? null;
  return source.channel === "phone" ? onFile : null;
}

/**
 * Multi-agent workflows. A playbook describes the story (steps, calls between agents and people, emails);
 * the engine persists it, releases hand-offs when a conversation ends, and lets this app place each call exactly once.
 */
class WorkflowEngine extends EventEmitter {
  #items = new Map();
  #write = writeQueue(FILE, "workflows");

  constructor() {
    super();
    // Every module that follows the missions subscribes once at startup (more than Node's default of 10).
    this.setMaxListeners(50);
    // A person decided on an agent's request (Access management, or the mission's Approve and Reject).
    agentAccess.on("decided", (r) => this.#decided(r).catch((error) => console.error(`[workflow] ${r.missionId} approval follow-up failed:`, error.message)));
    // An email that waited for the ACS Email limit has now gone out (or failed): update its relay step.
    mailer.on("email", (email) => {
      if (!email.workflowId || !email.queuedAt || !["sent", "failed"].includes(email.status)) return;
      this.update(email.workflowId, (x) => {
        const step = x.steps.find((s) => s.emailId === email.id);
        if (!step) return false;
        if (email.status === "sent") step.detail = String(step.detail ?? "").replace(QUEUED_NOTE, "");
        else Object.assign(step, { status: "failed", detail: `Not sent: ${email.reason ?? "email error"}` });
      }).catch(() => {});
    });
  }

  async load() {
    const data = await readJson(FILE);
    if (data?.version === DATA_VERSION) {
      for (const workflow of data.workflows) {
        // Finished before the agents' work was recorded as CRM operations: shown as it was, never written afterwards.
        if (!workflow.crm && FINAL.has(workflow.status)) workflow.crm = { legacy: true, records: {} };
        // A finished mission has no call left to place (one closed with the day before this was fixed still listed it).
        if (FINAL.has(workflow.status)) this.cancelCalls(workflow, (c) => ["held", "queued"].includes(c.status));
        this.#items.set(workflow.id, withCrm(workflow));
      }
    }
    // A restart leaves nobody on the line and nothing in flight: finish those steps so the story can continue.
    for (const w of this.list()) {
      for (const call of w.calls.filter((c) => ["claimed", "live"].includes(c.status))) await this.callFinished(w.id, call.id, null);
      // A step that was waiting for a person's approval when the app stopped goes back to a person.
      const gone = (w.access?.pending ?? []).filter((p) => agentAccess.get(p.id)?.status !== "pending");
      if (gone.length) {
        await this.update(w.id, (x) => {
          x.access.pending = x.access.pending.filter((p) => !gone.some((g) => g.id === p.id));
          const poWaiting = x.type === "airport_transfer" && x.data?.po && !x.data.po.approval;
          if (x.status === "awaiting_approval" && !x.access.pending.length && !poWaiting) Object.assign(x, { status: "needs_attention", statusText: gone.some((g) => g.task) ? "Interrupted while waiting for a person's task · start it again" : "Interrupted while waiting for a person's approval · retry" });
        });
      }
      const latest = this.get(w.id);
      if (latest.status !== "working") continue;
      const resumed = await PLAYBOOKS[latest.type].recover?.(this, latest).catch(() => false);
      if (!resumed) await this.update(w.id, (x) => void Object.assign(x, { status: "needs_attention", statusText: "Interrupted by a restart · retry" }));
    }
  }

  list() {
    return [...this.#items.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id) {
    return this.#items.get(id) ?? null;
  }

  async reset() {
    this.#items.clear();
    await this.#persist();
    this.emit("reset");
  }

  /** A new hotel day: missions keep their history (30 days, background ones 3); any left open from an earlier day are closed. */
  async closeDay(today) {
    const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const background = new Date(Date.now() - 3 * 86_400_000).toISOString();
    for (const [id, w] of this.#items) if (w.createdAt < cutoff || (w.data?.autopilot && w.createdAt < background)) this.#items.delete(id);
    for (const w of this.list().filter((x) => !FINAL.has(x.status) && dayOf(x.createdAt) < today)) {
      if (w.hold) await this.release(w.id, { by: "the hotel day", text: "Closed at the end of the hotel day", settled: false });
      else
        await this.update(w.id, (x) => {
          Object.assign(x, { status: "cancelled", statusText: "Closed at the end of the hotel day" });
          this.cancelCalls(x, (c) => ["held", "queued"].includes(c.status));
        });
    }
    await this.#persist();
  }

  /**
   * Starts a playbook; without a source conversation the work is released at once. `autopilot: true` makes it a
   * background mission: its calls are text simulations and its emails and messages are recorded, never delivered.
   */
  async start(type, input) {
    const playbook = PLAYBOOKS[type];
    if (!playbook) throw new Error(`Unknown workflow ${type}`);
    return autopilotStart.run(input?.autopilot === true ? { trigger: input.trigger ?? null } : null, () => playbook.create(this, input));
  }

  /**
   * Runs `fn`, which starts a mission, for a person in the console ({ name, roles: [{ id, name }] }): the lead agent's job
   * rules decide whether that person may give it the work. `job` is an assigned job's priority, due time and note.
   */
  asOperator(by, fn, job = null) {
    return startedBy.run({ by, job, used: false }, fn);
  }

  // ---- helpers for playbooks ----
  async create(playbook, { guestId = null, guestName = null, sourceConversationId = null, sourceChannel = null, trigger = null, lead = null, data, steps = {}, calls = [] }) {
    const release = !sourceConversationId;
    const started = autopilotStart.getStore();
    // A person's start applies to the first mission it creates; follow-ups that mission starts later are not theirs.
    const context = startedBy.getStore();
    const operator = context && !context.used ? context : null;
    if (operator) context.used = true;
    const leadKey = lead ?? playbook.lead;
    const source = operator ? "operator" : (started?.trigger ?? trigger ?? (sourceConversationId ? "conversation" : "operator"));
    // The lead agent's job rules (Agent 360): the sources and hours it takes work in, and who may assign it work.
    const verdict = agentJobs.check(leadKey, { trigger: source, by: operator?.by ?? null });
    if (!verdict.ok) {
      agentJobs.log({ agent: leadKey, trigger: source, outcome: operator ? "refused" : "held", what: playbook.label, by: operator?.by?.name ?? null, reason: verdict.reason });
      throw Object.assign(new Error(verdict.reason), { status: verdict.kind === "role" ? 403 : 409, denied: verdict.kind === "role", jobRule: verdict.kind, action: `Assign a job to ${AGENTS[leadKey]?.name ?? leadKey}` });
    }
    // Work handed off on a background mission's simulated call is background work too.
    const background = Boolean(started) || (Boolean(sourceConversationId) && crm.getConversation(sourceConversationId)?.transport === "simulated");
    const w = {
      id: newId("WF"),
      type: playbook.type,
      label: playbook.label,
      lead: leadKey,
      title: "",
      status: release ? "working" : "waiting_handoff",
      statusText: release ? "Starting" : "Starts when the conversation ends",
      guestId,
      guestName,
      sourceConversationId,
      sourceChannel,
      trigger: started?.trigger ?? trigger ?? (sourceConversationId ? "conversation" : "operator"),
      clock: hotelClock.hhmm(),
      data: background ? { ...data, autopilot: true } : data,
      steps: playbook.steps.map((step) => ({ ...step, status: "pending", detail: null, at: null })),
      calls: [],
      emails: [],
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    if (operator) w.startedBy = { name: operator.by.name, roles: operator.by.roles.map((r) => r.name) };
    if (operator?.job) w.assigned = { ...operator.job, by: operator.by.name, at: nowIso(), clock: hotelClock.hhmm() };
    for (const [key, patch] of Object.entries(steps)) this.step(w, key, patch);
    for (const spec of calls) this.addCall(w, { status: "held", ...spec });
    w.title = playbook.title(w);
    const saved = await this.#save(w);
    if (release) this.#release(saved).catch((error) => this.#stopped(saved.id, "could not start", error));
    return saved;
  }

  async update(id, mutate) {
    return this.#apply(id, mutate, false);
  }

  // `reopen` lets a finished mission change status (a hold and its release); otherwise it keeps its final status.
  async #apply(id, mutate, reopen) {
    const current = this.#items.get(id);
    if (!current) return null;
    const next = structuredClone(current);
    if (mutate(next) === false) return null;
    if (FINAL.has(current.status) && !reopen) keepFinal(current, next);
    // A mission an agent's access policy stopped says so, whatever its playbook calls the stop (and which guardrail did).
    const blocked = next.access?.blocked ?? [];
    if (blocked.length && next.status !== current.status) {
      const last = blocked.at(-1);
      if (["failed", "needs_attention"].includes(next.status) && !/by policy|by the guardrail/.test(next.statusText)) next.statusText = `${last.text} · change it in ${last.guardrail ? "Guardrails" : "Access management"}, then retry`;
      const named = [...new Set(blocked.map((b) => b.guardrail?.name).filter(Boolean))].map((n) => `“${n}”`);
      if (next.status === "completed") next.statusText = `${next.statusText} · ${blocked.length} action${blocked.length === 1 ? "" : "s"} blocked by policy${named.length ? ` (the guardrail${named.length === 1 ? "" : "s"} ${named.join(", ")})` : ""}`;
    }
    next.title = PLAYBOOKS[next.type].title(next);
    return this.#save(next);
  }

  /**
   * A reply the agents could not settle by email (an invoice that does not match its order, a partner who withdraws)
   * puts a finished mission back in a person's hands: it shows as Needs attention until someone resolves it (Retry) or a
   * later reply settles it. Missions still running are not held: their playbook owns their status.
   */
  hold(id, { text, inboundId }) {
    return this.#apply(
      id,
      (x) => {
        if (x.data?.autopilot || (!FINAL.has(x.status) && !x.hold)) return false;
        x.hold = { status: x.hold?.status ?? x.status, statusText: x.hold?.statusText ?? x.statusText, text, inboundId, inboundIds: [...new Set([...(x.hold?.inboundIds ?? []), inboundId].filter(Boolean))], at: nowIso(), clock: hotelClock.hhmm() };
        Object.assign(x, { status: "needs_attention", statusText: text });
      },
      true,
    );
  }

  /** Back to the status the mission had before the hold: a person resolved it, or a corrected reply settled it (`settled`). */
  async release(id, { by, text, settled = true }) {
    const hold = this.get(id)?.hold;
    const inboundIds = hold?.inboundIds ?? [hold?.inboundId].filter(Boolean);
    const released = await this.#apply(
      id,
      (x) => {
        if (!x.hold) return false;
        x.holds = [...(x.holds ?? []), { ...x.hold, releasedAt: nowIso(), releasedBy: by, resolution: text }];
        Object.assign(x, { status: x.hold.status, statusText: x.hold.statusText, hold: null });
      },
      true,
    );
    if (released) this.emit("released", { workflow: released, inboundIds, by, text, settled });
    return released;
  }

  step(w, key, patch) {
    const step = w.steps.find((s) => s.key === key);
    if (step) Object.assign(step, patch, { at: nowIso(), clock: hotelClock.hhmm() });
  }

  /** Adds steps a branch of the story needs (for example the follow-ups of a three-way call) after an existing step. */
  insertSteps(w, afterKey, steps) {
    const fresh = steps.filter((s) => !w.steps.some((x) => x.key === s.key)).map((s) => ({ ...s, status: "pending", detail: null, at: null }));
    w.steps.splice(w.steps.findIndex((s) => s.key === afterKey) + 1, 0, ...fresh);
  }

  // `step` overrides the playbook's relay step for this call (designed scenarios add a relay row per call).
  addCall(w, { purpose, agent, contact, status = "queued", data = {}, step = null }) {
    const def = PLAYBOOKS[w.type].calls[purpose];
    const call = { id: newId("C"), purpose, step: step ?? def.step, agent, contact, contactName: resolveContact(contact)?.name ?? contact, status, mode: null, conversationId: null, data: { ...(def.prepare?.() ?? {}), ...data }, createdAt: nowIso(), ...(status === "queued" ? { queuedAt: nowIso() } : {}) };
    if (!w.data?.autopilot && waitingGuestPhone(w, contact)) call.realGuest = true;
    call.title = def.title(w, call);
    w.calls.push(call);
    return call;
  }

  cancelCalls(w, predicate) {
    for (const call of w.calls.filter(predicate)) call.status = "cancelled";
  }

  /** Sends an email for the workflow (and its WhatsApp and SMS versions to a guest's number) and links them to the workflow. */
  async email(id, spec) {
    const w = this.get(id);
    if (w?.status === "cancelled") return NOT_SENT;
    if (spec.agentKey) {
      const gate = await this.permitted(id, { agent: spec.agentKey, op: "email.send", what: `email ${spec.to?.name ?? "a contact"}: “${String(spec.subject ?? "").slice(0, 90)}”` });
      if (!gate.ok) return { id: null, status: "failed", blocked: true, reason: gate.text, deliveredTo: null, to: spec.to ?? null };
    }
    // A background (autopilot) mission's email, WhatsApp and SMS are recorded but never delivered; so are those of work
    // the system started itself on a showcase day.
    const simulated = Boolean(w?.data?.autopilot) || systemWorkHeld(w);
    const record = await mailer.send({ ...spec, workflowId: id, guestId: w?.guestId ?? null, simulated });
    const message =
      spec.whatsappCopy === false || this.get(id)?.status === "cancelled"
        ? null
        : await whatsapp.notifyFromEmail({ ...spec, workflowId: id, guestId: w?.guestId ?? null, simulated })?.catch((error) => console.error("[whatsapp] update failed:", error.message));
    const text = this.get(id)?.status !== "cancelled" && spec.smsCopy !== false ? await sms.notifyFromEmail({ ...spec, workflowId: id, guestId: w?.guestId ?? null, simulated })?.catch((error) => console.error("[sms] update failed:", error.message)) : null;
    await this.update(id, (x) => {
      x.emails.push(record.id);
      if (message) (x.messages ??= []).push(message.id);
      if (message || text) (x.copies ??= {})[record.id] = [message && "WhatsApp", text && "SMS"].filter(Boolean);
    });
    return record;
  }

  /** Sends a WhatsApp message for the workflow (designed scenarios) and links it to the workflow. */
  async whatsapp(id, spec) {
    const w = this.get(id);
    if (w?.status === "cancelled") return NOT_SENT;
    if (spec.agentKey) {
      const gate = await this.permitted(id, { agent: spec.agentKey, op: "whatsapp.send", what: `send ${spec.name ?? "a contact"} a WhatsApp message` });
      if (!gate.ok) return { id: null, status: "failed", blocked: true, reason: gate.text, phone: spec.to ?? null };
    }
    const message = await whatsapp.send({ ...spec, workflowId: id, guestId: w?.guestId ?? null, simulated: Boolean(w?.data?.autopilot) || systemWorkHeld(w) });
    await this.update(id, (x) => void (x.messages ??= []).push(message.id));
    return message;
  }

  /** Sends a text message for the workflow (to the number or demo handset the guest used) and links it to the workflow. */
  async sms(id, spec) {
    const w = this.get(id);
    if (w?.status === "cancelled") return NOT_SENT;
    if (spec.agentKey) {
      const gate = await this.permitted(id, { agent: spec.agentKey, op: "sms.send", what: `text ${spec.name ?? "a contact"}` });
      if (!gate.ok) return { id: null, status: "failed", blocked: true, reason: gate.text, phone: spec.to ?? null };
    }
    const message = await sms.send({ ...spec, workflowId: id, guestId: w?.guestId ?? null, simulated: Boolean(w?.data?.autopilot) || systemWorkHeld(w) });
    await this.update(id, (x) => void (x.texts ??= []).push(message.id));
    return message;
  }

  pause(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ---- the AI agents' access policy (Access management › AI agents) ----

  /**
   * Whether an agent may do an operation in this mission. Denied: recorded on the mission (and on `step`) as blocked
   * by policy. Ask a person: the mission waits here, Awaiting approval, until someone decides. Returns { ok, text }.
   * `nominee` ({ id, upn, name }): the one person a plan named to decide it (their card in Teams and the app).
   */
  async permitted(id, { agent, op, amount = null, what, step = null, signOff = false, nominee = null }) {
    const verdict = agentAccess.decide(agent, op, { amount, context: { missionId: id, what } });
    // `signOff`: the plan asks a person to decide even when the agent's policy would let it act alone.
    if (verdict.mode === "allow" && !signOff) return { ok: true, text: null };
    const w = this.get(id);
    if (!w || w.status === "cancelled") return { ok: false, text: "the mission was cancelled" };
    // A guardrail that keeps a decision from the agents is met when a person signs it off (the plan asked for one).
    const personDecides = verdict.mode === "deny" && verdict.guardrail && signOff;
    if (verdict.mode === "deny" && !personDecides) return { ok: false, text: await this.blocked(id, { agent, op, what, reason: verdict.reason, step, amount, ...guarded(verdict) }), ...(verdict.guardrail ? { guardrail: verdict.guardrail } : {}) };
    const name = AGENTS[agent]?.name ?? agent;
    const detail = verdict.mode === "allow" ? `The plan asks ${nominee?.name ?? "a person"} to sign this off` : personDecides ? `A person signs this off: ${verdict.because ?? verdict.reason}` : explain(verdict);
    const request = await agentAccess.request({ kind: "gate", agent, op, what, amount, missionId: id, detail, payload: nominee ? { nominee } : null, practice: Boolean(w.data?.autopilot), guardrail: verdict.guardrail ?? null });
    // Listened for before the mission shows it waiting: a person who decides the moment it appears is heard.
    const answer = agentAccess.wait(request.id);
    const before = { status: w.status, statusText: w.statusText };
    const waitingFor = nominee?.name ?? "a person";
    await this.update(id, (x) => {
      (x.access ??= {}).pending = [...(x.access.pending ?? []), { id: request.id, agent, op, what: request.what, amount, at: request.at, clock: request.clock, ...(nominee ? { nominee: nominee.name } : {}), ...(step ? { step } : {}), ...(verdict.guardrail ? { guardrail: verdict.guardrail } : {}) }];
      Object.assign(x, { status: "awaiting_approval", statusText: `Waiting for ${waitingFor}: ${name} asks to ${request.what}` });
      if (step) this.step(x, step, { status: "waiting", detail: `Waiting for ${nominee ? `${nominee.name}'s` : "a person's"} approval: ${name} asks to ${request.what}${amount != null ? ` (${qar(amount)})` : ""}${askedBy(verdict)}` });
    });
    const approved = await answer;
    await this.update(id, (x) => {
      x.access.pending = (x.access.pending ?? []).filter((p) => p.id !== request.id);
      if (x.status === "awaiting_approval" && !x.access.pending.length) Object.assign(x, before);
    });
    if (approved) return { ok: true, text: null, request: request.id };
    // Cancelled while it waited (its request was dropped with it): nobody declined anything.
    if (this.get(id)?.status === "cancelled") return { ok: false, text: "the mission was cancelled", request: request.id };
    return { ok: false, text: await this.blocked(id, { agent, op, what, reason: "a person declined it", step, amount, logged: true }), request: request.id };
  }

  /**
   * An operation the agent's access policy refused: on the mission (and its step) and in the agents' enforcement log. A
   * guardrail's refusal names it (`because`: “the guardrail “…” (GR-…): its rule”) and carries it (`guardrail`).
   */
  async blocked(id, { agent, op, what, reason = null, step = null, amount = null, logged = false, guardrail = null, because = null }) {
    const w = this.get(id);
    const who = AGENTS[agent]?.name ?? agent;
    const text = because ? `Blocked by ${because} · ${who} may not ${what}` : `Blocked by policy: ${who} may not ${what}${reason ? ` (${reason})` : ""}`;
    if (!logged) agentAccess.log({ agent, op, outcome: "blocked", what, amount, missionId: id, practice: Boolean(w?.data?.autopilot), guardrail });
    await this.update(id, (x) => {
      (x.access ??= {}).blocked = [...(x.access.blocked ?? []), { at: nowIso(), clock: hotelClock.hhmm(), agent, op, what, text, ...(guardrail ? { guardrail } : {}) }].slice(-20);
      if (step) this.step(x, step, { status: "failed", detail: text, blocked: true, ...(guardrail ? { guardrail } : {}) });
    });
    return text;
  }

  /**
   * Whether the agent may place this queued call: "allow", "ask" (a person's go-ahead is requested and the call waits)
   * or "deny" (the call is dropped and the mission goes to a person). A person who places the call gives the go-ahead.
   */
  async callGate(workflowId, callId, { byPerson = null } = {}) {
    const w = this.get(workflowId);
    const call = w?.calls.find((c) => c.id === callId);
    if (!call || call.access === "approved") return "allow";
    const what = `call ${resolveContact(call.contact)?.name ?? call.contactName}`;
    const verdict = agentAccess.decide(call.agent, "call.outbound", { context: byPerson ? null : { missionId: workflowId, what } });
    if (verdict.mode === "allow") return "allow";
    const name = AGENTS[call.agent]?.name ?? call.agent;
    if (verdict.mode === "deny") {
      const text = await this.blocked(workflowId, { agent: call.agent, op: "call.outbound", what, reason: verdict.reason, step: call.step, ...guarded(verdict) });
      await this.update(workflowId, (x) => {
        const c = x.calls.find((y) => y.id === callId);
        if (c?.status === "queued") Object.assign(c, { status: "cancelled", blocked: true });
        Object.assign(x, { status: "needs_attention", statusText: `${text} · change it in ${verdict.guardrail ? "Guardrails" : "Access management"}, then retry` });
      });
      return "deny";
    }
    const open = agentAccess.pending({ missionId: workflowId, callId })[0];
    if (byPerson) {
      if (open) await agentAccess.decideRequest(open.id, true, `${byPerson} (placed the call)`);
      await this.update(workflowId, (x) => {
        const c = x.calls.find((y) => y.id === callId);
        if (c) c.access = "approved";
      });
      return "allow";
    }
    if (open) return "ask";
    const request = await agentAccess.request({ kind: "call", agent: call.agent, op: "call.outbound", what, missionId: workflowId, callId, detail: explain(verdict), practice: Boolean(w.data?.autopilot), guardrail: verdict.guardrail ?? null });
    await this.update(workflowId, (x) => {
      const c = x.calls.find((y) => y.id === callId);
      if (c) c.access = "pending";
      (x.access ??= {}).pending = [...(x.access.pending ?? []), { id: request.id, agent: call.agent, op: "call.outbound", what, at: request.at, clock: request.clock, ...(verdict.guardrail ? { guardrail: verdict.guardrail } : {}) }];
      Object.assign(x, { status: "awaiting_approval", statusText: `Waiting for a person: ${name} asks to ${what}` });
      this.step(x, call.step, { status: "waiting", detail: `Waiting for a person's go-ahead: ${name} asks to ${what}${askedBy(verdict)}` });
    });
    return "ask";
  }

  /** A person decided on an agent's request: a call goes ahead or is dropped; a call's tool runs or is refused. */
  async #decided(r) {
    const w = this.get(r.missionId);
    const call = w?.calls.find((c) => c.id === r.callId);
    if (!w || !call || !["call", "mission-tool"].includes(r.kind)) return;
    const approved = r.status === "approved";
    await this.update(w.id, (x) => {
      if (x.access) x.access.pending = (x.access.pending ?? []).filter((p) => p.id !== r.id);
      const c = x.calls.find((y) => y.id === call.id);
      if (r.kind !== "call" || !c) return;
      if (approved) {
        c.access = "approved";
        if (c.status === "queued" && x.status === "awaiting_approval") Object.assign(x, { status: "waiting_call", statusText: `Next: ${c.title}` });
        if (c.status === "queued") this.step(x, c.step, { status: "waiting", detail: `Ready: ${c.title} (go-ahead from ${r.decidedBy})` });
      } else {
        c.access = "declined";
        if (c.status === "queued") Object.assign(c, { status: "cancelled", blocked: true });
      }
    });
    if (r.kind === "call") {
      if (!approved) {
        const text = await this.blocked(w.id, { agent: r.agent, op: r.op, what: r.what, reason: "a person declined it", step: call.step, logged: true });
        await this.update(w.id, (x) => void Object.assign(x, { status: "needs_attention", statusText: `${text} · retry to ask again` }));
      }
      return;
    }
    if (approved) {
      const handler = PLAYBOOKS[w.type].calls[call.purpose].tools?.[r.payload?.tool];
      const result = await Promise.resolve(handler?.(this, this.get(w.id), call, r.payload.args)).catch((error) => ({ label: `could not run: ${error.message}` }));
      await agentAccess.settle(r.id, result?.label ?? "done");
    } else await this.blocked(w.id, { agent: r.agent, op: r.op, what: r.what, reason: "a person declined it", step: call.step, logged: true });
    // The call has ended and nothing else waits on it: the mission carries on as after any call.
    const latest = this.get(w.id);
    const done = latest.calls.find((c) => c.id === call.id);
    if (!["done", "failed"].includes(done?.status) || FINAL.has(latest.status) || agentAccess.pending({ missionId: w.id, callId: call.id }).length) return;
    try {
      await PLAYBOOKS[latest.type].calls[done.purpose].after?.(this, latest, done);
    } catch (error) {
      await this.#stopped(w.id, "could not continue after the approval", error);
    }
  }

  /** Requests from a call's tools that still wait for a person's decision. */
  #waitingTools(workflowId, callId) {
    return agentAccess.pending({ missionId: workflowId, callId }).filter((r) => r.kind === "mission-tool");
  }

  /** Whether the agent may bring a third person into its live call (call.outbound): null, or the refusal as a tool result. */
  async conferenceGate(workflowId, callId) {
    const w = this.get(workflowId);
    const call = w?.calls.find((c) => c.id === callId);
    if (!call) return null;
    const verdict = agentAccess.decide(call.agent, "call.outbound");
    if (verdict.mode === "allow") return null;
    const partner = resolveContact(PLAYBOOKS[w.type].calls[call.purpose].conference?.(w, call)?.contact);
    const what = `bring ${partner?.name ?? "a partner"} into the call`;
    const live = verdict.mode === "ask" ? { reason: `${verdict.guardrail ? `${verdict.reason}: ` : ""}it needs a person's go-ahead, which a live call cannot wait for`, guardrail: verdict.guardrail ?? null } : { reason: verdict.reason, ...guarded(verdict) };
    await this.blocked(workflowId, { agent: call.agent, op: "call.outbound", what, ...live });
    return { output: { ok: false, notPermitted: true, message: NOT_PERMITTED }, label: blockedLabel(verdict, "call.outbound"), detail: `${AGENTS[call.agent]?.name ?? call.agent} may not ${what}`, failed: true };
  }

  // ---- hand-offs and calls ----
  async releaseHandoffs(conversationId) {
    for (const w of this.list().filter((x) => x.sourceConversationId === conversationId && x.status === "waiting_handoff")) await this.#release(w).catch((error) => this.#stopped(w.id, "could not start", error));
  }

  async #release(w) {
    const playbook = PLAYBOOKS[w.type];
    const released = await this.update(w.id, (x) => {
      for (const call of x.calls.filter((c) => c.status === "held")) {
        Object.assign(call, { status: "queued", queuedAt: nowIso() });
        this.step(x, call.step, { status: "waiting", detail: `Ready: ${call.title}` });
      }
      const next = x.calls.find((c) => c.status === "queued");
      Object.assign(x, next ? { status: "waiting_call", statusText: `Next: ${next.title}` } : { status: "working", statusText: "Working" });
    });
    if (playbook.onRelease) await playbook.onRelease(this, released);
  }

  claimCall(workflowId, callId, mode) {
    return this.update(workflowId, (w) => {
      const call = w.calls.find((c) => c.id === callId);
      if (call?.status !== "queued" || FINAL.has(w.status)) return false;
      Object.assign(call, { status: "claimed", mode, claimedAt: nowIso() });
      w.statusText = call.title;
      const how = mode !== "ai" ? ` · calling ${resolveContact(call.contact)?.phone ?? ""}` : w.data?.autopilot ? " · practice call: an AI plays the other side" : " · AI stand-in rehearsal";
      this.step(w, call.step, { status: "running", detail: `${call.title}${how}` });
    });
  }

  /** The call could not be placed after all: offer it again. */
  unclaimCall(workflowId, callId) {
    return this.update(workflowId, (w) => {
      const call = w.calls.find((c) => c.id === callId);
      if (call?.status !== "claimed") return false;
      Object.assign(call, { status: "queued", mode: null, queuedAt: nowIso() });
      this.step(w, call.step, { status: "waiting", detail: `Ready: ${call.title}` });
    });
  }

  /** Everything the voice session needs for one agent call: persona, counterpart, brief, tools, rehearsal stand-in and who can be added to the call. */
  callSession(workflowId, callId) {
    const workflow = this.get(workflowId);
    const call = workflow?.calls.find((c) => c.id === callId);
    if (!call) return null;
    const def = PLAYBOOKS[workflow.type].calls[call.purpose];
    const contact = resolveContact(call.contact);
    const { instructions, tools } = def.brief(workflow, call);
    const party = def.conference?.(workflow, call);
    const partner = party && resolveContact(party.contact);
    return {
      workflow,
      call,
      agent: AGENTS[call.agent],
      contact,
      instructions,
      tools,
      standIn: def.standIn ? { instructions: def.standIn(workflow, call), voice: contact.standIn?.voice ?? "en-GB-RyanNeural" } : null,
      conference: partner ? { contact: partner, standIn: { instructions: party.standIn, voice: partner.standIn?.voice ?? "en-GB-RyanNeural" } } : null,
    };
  }

  callStarted(workflowId, callId, conversationId) {
    return this.update(workflowId, (w) => {
      const call = w.calls.find((c) => c.id === callId);
      if (call?.status !== "claimed") return false;
      Object.assign(call, { status: "live", conversationId, startedAt: nowIso() });
    });
  }

  async runTool(workflowId, callId, name, args) {
    const w = this.get(workflowId);
    const call = w?.calls.find((c) => c.id === callId);
    const handler = call && PLAYBOOKS[w.type].calls[call.purpose].tools?.[name];
    if (!handler) return { output: { error: `Unknown tool ${name}` }, label: `Unknown tool ${name}` };
    const [op, what] = TOOL_OPS[name] ?? [];
    const verdict = op ? agentAccess.decide(call.agent, op) : { mode: "allow" };
    if (verdict.mode === "allow") return handler(this, w, call, args);
    if (verdict.mode === "deny") {
      await this.blocked(workflowId, { agent: call.agent, op, what, reason: verdict.reason, step: call.step, ...guarded(verdict) });
      return { output: { ok: false, notPermitted: true, message: NOT_PERMITTED }, label: blockedLabel(verdict, op), detail: `${AGENTS[call.agent]?.name ?? call.agent} may not ${what}`, failed: true };
    }
    const request = await agentAccess.request({ kind: "mission-tool", agent: call.agent, op, what, missionId: workflowId, callId, conversationId: call.conversationId, payload: { tool: name, args }, detail: explain(verdict), practice: Boolean(w.data?.autopilot), guardrail: verdict.guardrail ?? null });
    await this.update(workflowId, (x) => {
      (x.access ??= {}).pending = [...(x.access.pending ?? []), { id: request.id, agent: call.agent, op, what, at: request.at, clock: request.clock, ...(verdict.guardrail ? { guardrail: verdict.guardrail } : {}) }];
      this.step(x, call.step, { status: "waiting", detail: `Waiting for a person's approval: ${AGENTS[call.agent]?.name ?? call.agent} asks to ${what}${askedBy(verdict)}` });
    });
    return { output: { ok: false, needsApproval: true, message: NEEDS_PERSON }, label: `Asked a person to approve: ${OPERATION[op].label}`, detail: what };
  }

  async callFinished(workflowId, callId, conversation) {
    const w = await this.update(workflowId, (x) => {
      const call = x.calls.find((c) => c.id === callId);
      if (!call || !["claimed", "live"].includes(call.status)) return false;
      Object.assign(call, { status: conversation?.connectedAt ? "done" : "failed", conversationId: conversation?.id ?? call.conversationId, outcome: conversation?.outcome ?? "not_connected", endedAt: nowIso() });
    });
    if (!w || FINAL.has(w.status)) return;
    const call = w.calls.find((c) => c.id === callId);
    // Something the agent agreed on the call waits for a person's approval: the mission carries on once they decide.
    const waiting = this.#waitingTools(workflowId, callId);
    if (waiting.length) {
      await this.update(workflowId, (x) => void Object.assign(x, { status: "awaiting_approval", statusText: `Waiting for a person: ${AGENTS[call.agent]?.name ?? call.agent} asks to ${waiting[0].what}` }));
      return;
    }
    try {
      await PLAYBOOKS[w.type].calls[call.purpose].after?.(this, w, call);
    } catch (error) {
      await this.#stopped(workflowId, "could not continue after the call", error);
    }
  }

  /** A playbook step failed: stop visibly (Needs attention) instead of spinning as Working forever. */
  async #stopped(workflowId, what, error) {
    console.error(`[workflow] ${workflowId} ${what}:`, error);
    await this.update(workflowId, (x) => {
      if (FINAL.has(x.status) || x.status === "needs_attention") return false;
      Object.assign(x, { status: "needs_attention", statusText: `Stopped: ${what} (see the server log)` });
    }).catch(() => {});
  }

  /** The AI voice session never started (Azure sign-in expired, Voice Live unreachable, AI switched off): nobody failed to answer. Retry places the same call again. */
  callNotStarted(workflowId, callId, reason = null) {
    return this.update(workflowId, (x) => {
      const call = x.calls.find((c) => c.id === callId);
      if (!call || !["claimed", "live"].includes(call.status)) return false;
      Object.assign(call, { status: "failed", outcome: "not_started", endedAt: nowIso() });
      this.step(x, call.step, { status: "failed", detail: `${call.title}: ${reason ?? "the AI voice session did not start"}` });
      Object.assign(x, { status: "needs_attention", statusText: `Stopped: ${reason ?? "the AI voice session did not start (see the server log)"} · Retry` });
    });
  }

  // ---- operator actions ----
  async act(workflowId, action, payload) {
    const w = this.get(workflowId);
    // A mission waiting for a person's approval of an agent's request: Approve and Reject decide that request.
    const open = w?.access?.pending?.[0] && agentAccess.get(w.access.pending[0].id);
    if (open?.status === "pending" && ["approve", "reject"].includes(action)) return agentAccess.decideRequest(open.id, action === "approve", payload?.by ?? "a person", { via: payload?.via ?? null, comment: payload?.comment ?? null, who: payload?.who ?? null }).then(() => this.get(workflowId));
    const handler = w && PLAYBOOKS[w.type].actions?.[action];
    return handler ? handler(this, w, payload) : null;
  }

  /** Whether Retry would move a mission on: the checks retry() makes, without changing anything. */
  canRetry(w) {
    if (!w || w.access?.pending?.some((p) => agentAccess.get(p.id)?.status === "pending")) return false;
    if (w.hold) return true;
    const last = w.calls.at(-1);
    if (w.status === "needs_attention" && (last?.outcome === "not_started" || last?.blocked)) return true;
    // A playbook that cannot tell is taken at its word that it has a retry.
    const playbook = PLAYBOOKS[w.type];
    return playbook?.canRetry ? playbook.canRetry(w) : Boolean(playbook?.retry);
  }

  async retry(workflowId) {
    const w = this.get(workflowId);
    if (!w) return null;
    // Waiting for a person's decision on an agent's request: that decision comes first.
    if (w.access?.pending?.some((p) => agentAccess.get(p.id)?.status === "pending")) return null;
    // A mission an email reply put on hold: a person has dealt with it.
    if (w.hold) return this.release(workflowId, { by: "the hotel team", text: "Marked resolved by the hotel team" });
    const last = w.calls.at(-1);
    if (w.status === "needs_attention" && (last?.outcome === "not_started" || last?.blocked)) {
      return this.update(workflowId, (x) => {
        const again = this.addCall(x, { purpose: last.purpose, agent: last.agent, contact: last.contact, step: last.step, data: last.data });
        this.step(x, again.step, { status: "waiting", detail: `Ready: ${again.title}` });
        Object.assign(x, { status: "waiting_call", statusText: `Ready: ${again.title}` });
      });
    }
    return PLAYBOOKS[w.type].retry?.(this, w) ?? null;
  }

  async cancel(workflowId) {
    const w = await this.update(workflowId, (x) => {
      if (FINAL.has(x.status) || x.hold || x.calls.some((c) => ["claimed", "live"].includes(c.status))) return false;
      Object.assign(x, { status: "cancelled", statusText: "Cancelled by an operator" });
      this.cancelCalls(x, (c) => ["held", "queued"].includes(c.status));
      for (const step of x.steps) if (["pending", "waiting"].includes(step.status)) Object.assign(step, { status: "skipped", detail: null, at: nowIso() });
    });
    if (w) {
      await agentAccess.dropFor(workflowId, "the mission was cancelled");
      PLAYBOOKS[w.type].onCancel?.(this, w);
    }
    return w;
  }

  async #save(workflow) {
    workflow.updatedAt = nowIso();
    this.#items.set(workflow.id, withCrm(workflow));
    await this.#persist();
    this.emit("workflow", workflow);
    return workflow;
  }

  // The CRM view is planned again from the mission on load: only the records written to the CRM are kept on disk.
  #persist() {
    return this.#write(JSON.stringify({ version: DATA_VERSION, workflows: [...this.#items.values()].map((w) => (w.crm ? { ...w, crm: { records: w.crm.records ?? {}, ...(w.crm.legacy ? { legacy: true } : {}) } } : w)) }, null, 2));
  }
}

export const workflows = new WorkflowEngine();
// Rooms a playbook holds for its missions (a stranded group's) count as sold on those nights.
provideHolds((night) => Object.values(PLAYBOOKS).flatMap((p) => p.holds?.(workflows.list(), night) ?? []));

// What the system starts by itself: the AI watch, autonomous operations, an IoT prediction, a Dynamics 365 booking, a
// monitoring alarm and the autopilot's signals.
const SYSTEM_TRIGGERS = new Set(["watch", "autonomy", "iot", "d365", "alarm", "signal"]);

/**
 * On a showcase day (config.showcase) only the work people started reaches a real phone or inbox. A mission the system
 * started itself, work handed on from one, and a mission left over from an earlier day are practice: an AI stand-in
 * answers their calls, and their emails and messages are recorded but not delivered.
 */
export function systemWorkHeld(w, today = hotelToday()) {
  if (!w || !showcaseOf(today)) return false;
  if (SYSTEM_TRIGGERS.has(w.trigger) || dayOf(w.createdAt) !== today) return true;
  const parent = w.sourceConversationId ? workflows.list().find((x) => x.id !== w.id && x.calls.some((c) => c.conversationId === w.sourceConversationId)) : null;
  return Boolean(parent && (SYSTEM_TRIGGERS.has(parent.trigger) || parent.data?.autopilot));
}
