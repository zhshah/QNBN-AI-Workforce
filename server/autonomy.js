import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { crm, hotelToday } from "./crm.js";
import { hotelClock } from "./clock.js";
import { dayOf, workflows } from "./workflows.js";
import { facility } from "./facility.js";
import { fleet } from "./fleet.js";
import { hotelSnapshot } from "./hotel.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { mailer } from "./mailer.js";
import { fabric } from "./fabric.js";
import { designer } from "./designer.js";
import { industry } from "./industry.js";
import { agentAccess } from "./agent-access.js";
import { agentJobs } from "./agent-jobs.js";
import { auditLog } from "./audit-log.js";
import { readJson, writeQueue } from "./store.js";
import { guardrails } from "./guardrails.js";
import { defineMessages, line, paragraphs, templates } from "./message-wording.js";

/**
 * Autonomous operations. Every 30 seconds the agents look at every signal the hotel produces (the AI's predictions on
 * the plant, the twin's detections, rooms freed for the waitlist, VIP arrivals, unhappy guests) and decide by policy:
 * act on their own (confident enough, within the spend limit), ask a person to approve (above the limit), or flag it
 * for the team (not confident enough, or not worth a job). Every decision is logged with its reason and streamed to
 * Microsoft Fabric; the missions they start land in Dynamics 365 as cases like any other.
 */

const FILE = path.join(import.meta.dirname, "..", "data", "autonomy.json");
const TICK_MS = 30_000;
const MAX_DECISIONS = 300;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
export const DEFAULT_POLICY = { enabled: false, minConfidence: 0.8, spendLimitQar: 5_000, notifyBelowQar: 300, maxPerHour: 6, sources: { predictive: true, detections: true, business: true } };

const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const pct = (n) => `${Math.round(n * 100)}%`;
const newId = () => `AD-${randomBytes(3).toString("hex").toUpperCase()}`;
const missionFor = (insightId) => workflows.list().find((w) => w.type === "facility_maintenance" && w.data?.insightId === insightId && !["cancelled", "rejected"].includes(w.status) && dayOf(w.createdAt) === hotelToday()) ?? null;

/** An autonomous decision in the audit log: an agent acted on a signal by itself, asked a manager first, or a person decided. */
function auditDecision(d, { category = "agent", action, outcome = "success", actor = null, detail = null }) {
  auditLog.record({ category, action, outcome, actor: actor ?? { kind: "agent", name: d.agentName, id: d.agent }, target: d.title, detail: [detail, String(d.reason ?? "").slice(0, 300) || null].filter(Boolean).join(" · "), source: "autonomy", correlationId: d.missionId ?? undefined, data: { decisionId: d.id, signalId: d.signalId, mode: d.mode, kind: d.kind, confidence: d.confidence, valueQar: d.valueQar, costQar: d.costQar } });
}

// ---------- what the agents email when they act on their own (Admin › Messages) ----------
const GUEST_NAME = ["The guest", "Mr. Omar Haddad"];
export const autonomyMessages = defineMessages({
  id: "messages.autonomy",
  title: "Autonomous operations: the agents' emails",
  description: "What the agents email the team when they act on a signal on their own: housekeeping before a Platinum guest arrives, and the guest-relations contact when a guest is unhappy. The facts and the to-do list (the guest's preferences, the conversation's next steps) come from the signal.",
  editions: ["hospitality"],
  fields: [
    ...templates({ name: GUEST_NAME, arrival: ["When the guest arrives: “at 14:30”, or “today” when the time is not known", "at 14:30"] }, [
      { key: "vipSubject", label: "Platinum arrival: subject", max: 200, required: true, default: "Platinum arrival {{arrival}}: {{name}} · welcome preparation" },
      { key: "vipHeading", label: "Platinum arrival: heading", max: 200, required: true, default: "Platinum arrival: prepare the welcome" },
      { key: "vipAmenity", label: "Platinum arrival: the welcome amenity", help: "The last item of the to-do list, after the guest's preferences (leave it empty for none).", max: 300, default: "Welcome amenity: dates, chilled water and a handwritten card from the General Manager" },
    ]),
    ...templates({ name: GUEST_NAME, room: ["“, room 0907” when the guest is in house (nothing otherwise)", ", room 0907"] }, [
      { key: "recoverySubject", label: "Unhappy guest: subject", max: 200, required: true, default: "Service recovery today: {{name}}{{room}}" },
      { key: "recoveryHeading", label: "Unhappy guest: heading", max: 200, required: true, default: "A guest needs a personal follow-up" },
    ]),
    ...templates({ name: GUEST_NAME, agent: ["The agent who acted", "Reem"], agentTitle: ["Its title", "Front Office Agent"] }, [
      { key: "subheading", label: "Subheading", max: 200, default: "Autonomous operations · the agents acted on a signal" },
      { key: "signOff", label: "Sign-off", help: "A paragraph for each line.", default: "Sent automatically by {{agent}}, {{agentTitle}}, under the hotel's autonomous-operations policy." },
    ]),
  ],
});

/** The email an agent sends when it acts on a signal on its own: the words around the signal's facts and to-do list. */
function actionEmail(agentKey, name, { subject, heading, lines, bullets }) {
  const words = autonomyMessages.get();
  const vars = { name, agent: AGENTS[agentKey].name, agentTitle: AGENTS[agentKey].title };
  return { agentKey, subject, heading, subheading: line(words.subheading, vars), blocks: [{ type: "facts", rows: lines }, { type: "list", title: "What to do", items: bullets }, ...paragraphs(words.signOff, vars)] };
}

/** Housekeeping prepares the welcome of a Platinum arrival. */
export function vipEmail(r, guest) {
  const words = autonomyMessages.get();
  const vars = { name: r.name, arrival: r.eta ? `at ${r.eta}` : "today" };
  const amenity = line(words.vipAmenity, vars);
  return actionEmail("frontoffice", r.name, {
    subject: line(words.vipSubject, vars),
    heading: line(words.vipHeading, vars),
    lines: [["Guest", r.name], ["Arrival", r.eta ?? "today"], ["Room", r.roomNumber ?? "to be assigned"], ["Stay", `${r.roomType} · ${r.nights} night(s)`]],
    bullets: [...(guest.preferences ?? []).slice(0, 5), ...(amenity ? [amenity] : [])],
  });
}

/** The guest-relations contact follows up personally today with a guest who was unhappy on a conversation. */
export function recoveryEmail(guest, c) {
  const words = autonomyMessages.get();
  const vars = { name: guest.fullName, room: guest.booking.roomNumber ? `, room ${guest.booking.roomNumber}` : "" };
  return actionEmail("concierge", guest.fullName, {
    subject: line(words.recoverySubject, vars),
    heading: line(words.recoveryHeading, vars),
    lines: [["Guest", `${guest.fullName} · ${guest.loyalty.tier}`], ["Room", guest.booking.roomNumber ?? "not in house"], ["Conversation", c.aiNotes.headline ?? c.purpose]],
    bullets: [c.aiNotes.summary, ...(c.aiNotes.nextActions ?? [])].filter(Boolean),
  });
}

class Autonomy extends EventEmitter {
  #policy = structuredClone(DEFAULT_POLICY);
  #decisions = [];
  #timer = null;
  #running = Promise.resolve();
  #write = writeQueue(FILE, "autonomy");
  #lastRun = null;

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) {
      this.#policy = { ...structuredClone(DEFAULT_POLICY), ...data.policy, sources: { ...DEFAULT_POLICY.sources, ...data.policy?.sources } };
      this.#decisions = data.decisions ?? [];
    }
  }

  start() {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.run(), TICK_MS);
    this.#timer.unref();
    // The AI watch's own missions (late arrivals, overdue check-outs, timed scenarios) are autonomous decisions too.
    workflows.on("workflow", (w) => this.#follow(w));
    setTimeout(() => this.run(), 5000).unref();
  }

  get policy() {
    return structuredClone(this.#policy);
  }

  async updatePolicy(input) {
    const p = this.#policy;
    const num = (v, lo, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : undefined);
    if (typeof input.enabled === "boolean") p.enabled = input.enabled;
    p.minConfidence = num(input.minConfidence, 0.5, 0.99) ?? p.minConfidence;
    p.spendLimitQar = num(input.spendLimitQar, 0, 1_000_000) ?? p.spendLimitQar;
    p.notifyBelowQar = num(input.notifyBelowQar, 0, 100_000) ?? p.notifyBelowQar;
    p.maxPerHour = Math.round(num(input.maxPerHour, 1, 60) ?? p.maxPerHour);
    for (const key of Object.keys(p.sources)) if (typeof input.sources?.[key] === "boolean") p.sources[key] = input.sources[key];
    await this.#save();
    this.emit("change");
    this.run();
    return this.policy;
  }

  /** Every signal the agents could act on right now, with what the policy would do. */
  signals() {
    const list = [];
    const { sources } = this.#policy;
    // A network operator has no guest floors, waitlist or arrivals: its signals are the network plant's predictions.
    const hotelSignals = industry.active().id !== "telecom";
    if (sources.predictive) {
      for (const i of fleet.insights()) {
        const w = missionFor(i.id);
        const { rulDays, failureProb, health, ...insight } = i;
        list.push({ id: i.id, kind: "predictive", network: Boolean(i.network), category: "Predictive maintenance", source: "IoT sensors · AI trend models", title: i.title, assetId: i.assetId, asset: i.asset, severity: i.severity, confidence: i.confidence, valueQar: i.valueQar, costQar: i.action.costQar, agent: i.agent, recommendation: i.recommendation, evidence: i.evidence, prediction: i.prediction, rulDays, failureProb, health, mission: w ? { id: w.id, status: w.status, statusText: w.statusText } : null, act: () => workflows.start("facility_maintenance", { insight: { ...insight, trigger: "autonomy" } }) });
      }
    }
    if (sources.detections && hotelSignals) {
      for (const d of facility.view(false).insights.filter((x) => x.state === "open" || x.mission)) {
        list.push({ id: `det-${d.id}`, kind: "detection", category: d.category, source: "Digital twin · live telemetry", title: d.title, assetId: d.assetId, severity: d.severity, confidence: d.confidence, valueQar: d.valueQar, costQar: d.action.costQar ?? 0, agent: d.agent, recommendation: d.recommendation, evidence: d.evidence, prediction: d.prediction, mission: d.mission ? { id: d.mission.id, status: d.mission.status, statusText: d.mission.statusText } : null, act: async () => (await facility.act(d.id, { trigger: "autonomy" })).workflow });
      }
    }
    if (sources.business && hotelSignals) list.push(...this.#businessSignals());
    // A process designed for this kind of signal (Designer → "Starts: when a signal appears") replaces the default action.
    const designed = designer.scenarios().filter((sc) => sc.trigger?.type === "signal" && sc.trigger.signal?.match && (!sc.industry || sc.industry === industry.active().id));
    for (const s of list) {
      const words = `${s.title} ${s.category} ${s.asset ?? ""}`.toLowerCase();
      // The network plant's wear is planned maintenance: the edition's incident runbooks ("any" signal) are for live alarms.
      const sc = designed.find((x) => (x.trigger.signal.kind === s.kind || (x.trigger.signal.kind === "any" && !s.network)) && x.trigger.signal.match.toLowerCase().split(/\s*,\s*/).some((m) => m && words.includes(m)));
      if (!sc) continue;
      const running = workflows.list().find((w) => w.type === "custom" && w.data?.scenarioId === sc.id && w.data?.signalId === s.id && !FINAL.has(w.status));
      Object.assign(s, {
        designed: { id: sc.id, name: sc.name },
        recommendation: `Runs the designed process "${sc.name}" (${sc.steps.length} steps, led by ${AGENTS[sc.leadAgent]?.name ?? sc.leadAgent})`,
        mission: s.mission ?? (running ? { id: running.id, status: running.status, statusText: running.statusText } : null),
        act: async () => {
          const guest = sc.subject.type === "guest" ? crm.get(sc.subject.guestId ?? s.guestId ?? "") : null;
          const w = await workflows.start("custom", { scenario: sc, guest, trigger: "autonomy" });
          await workflows.update(w.id, (x) => void (x.data.signalId = s.id));
          return w;
        },
      });
    }
    return list;
  }

  #businessSignals() {
    const list = [];
    const snapshot = hotelSnapshot();
    const missions = workflows.list();
    for (const w of snapshot.waitlist.filter((x) => x.status === "match" || x.mission)) {
      list.push({ id: `wl-${w.id}`, kind: "business", policy: "auto", category: "Revenue", source: "Room inventory · waitlist", title: `A ${w.roomType} is free for waitlisted ${w.name}`, severity: "medium", confidence: 0.9, valueQar: (w.nights ?? 1) * (w.maxRate ?? 0), costQar: 0, agent: "frontoffice", recommendation: `${AGENTS.frontoffice.name} calls ${w.name} and books the released room`, evidence: [`${w.free} ${w.roomType} free tonight`, `Waitlisted for ${w.nights} night(s) at up to ${qar(w.maxRate ?? 0)}`], mission: w.mission, act: () => workflows.start("waitlist_offer", { entryId: w.id, trigger: "autonomy" }) });
    }
    for (const r of snapshot.arrivals.filter((x) => x.tier === "Platinum" && ["expected", "due"].includes(x.status))) {
      const guest = crm.get(r.guestId);
      if (!guest) continue;
      list.push({
        id: `vip-${r.guestId}`,
        kind: "business",
        policy: "auto",
        category: "Guest experience",
        source: "Arrivals · loyalty",
        title: `Platinum arrival: ${r.name}${r.eta ? ` at ${r.eta}` : ""}`,
        guestId: r.guestId,
        severity: "low",
        confidence: 0.95,
        valueQar: 0,
        costQar: 0,
        agent: "frontoffice",
        recommendation: `${AGENTS.frontoffice.name} briefs housekeeping on the welcome: amenity, preferences and room ${r.roomNumber ?? "to assign"}`,
        evidence: [`${r.roomType}, ${r.nights} night(s)`, guest.preferences?.length ? `Preferences: ${guest.preferences.slice(0, 3).join("; ")}` : "No recorded preferences"],
        mission: null,
        op: "email.send",
        act: () => this.#emailAction({ contact: "housekeeping_supervisor", guestId: r.guestId, kind: "vip_welcome", ...vipEmail(r, guest) }),
      });
    }
    const today = hotelToday();
    for (const c of crm.listConversations().filter((x) => x.aiNotes?.sentiment === "negative" && x.startedAt?.slice(0, 10) === today && x.guestId && !x.aiGuest && !x.simulated)) {
      const guest = crm.get(c.guestId);
      if (!guest) continue;
      list.push({
        id: `recover-${c.id}`,
        kind: "business",
        policy: "auto",
        category: "Service recovery",
        source: "AI conversation sentiment",
        title: `Unhappy guest: ${guest.fullName}`,
        guestId: c.guestId,
        severity: "medium",
        confidence: 0.85,
        valueQar: 0,
        costQar: 0,
        agent: "concierge",
        recommendation: `${AGENTS.concierge.name} hands the guest to ${industry.handoffContact().name} (${industry.handoffContact().role}) for a personal follow-up today`,
        evidence: [c.aiNotes.headline, c.aiNotes.summary].filter(Boolean),
        mission: missions.some((w) => w.guestId === c.guestId && w.type === "guest_request" && !FINAL.has(w.status)) ? { id: null, status: "working", statusText: "Already being followed up" } : null,
        op: "email.send",
        act: () => this.#emailAction({ contact: industry.handoffContact().key, guestId: c.guestId, kind: "service_recovery", ...recoveryEmail(guest, c) }),
      });
    }
    return list;
  }

  async #emailAction({ agentKey, contact, guestId, kind, subject, heading, subheading, blocks }) {
    const to = CONTACTS[contact];
    if (agentAccess.decide(agentKey, "email.send").mode === "deny") {
      agentAccess.log({ agent: agentKey, op: "email.send", outcome: "blocked", what: `email ${to.name}: “${subject.slice(0, 90)}”` });
      throw new Error(`Blocked by policy: ${AGENTS[agentKey].name} may not send email`);
    }
    const email = await mailer.send({ agentKey, to, kind, subject, heading, subheading, guestId, blocks });
    return { email: { id: email.id, status: email.status, to: to.name } };
  }

  /** What the policy does with a signal, and why. */
  #evaluate(s, actedLastHour) {
    const p = this.#policy;
    const access = this.#access(s);
    if (access) return access;
    if (s.policy === "auto") return { mode: "auto", reason: "the agents handle this kind of signal on their own" };
    if (s.confidence < p.minConfidence) return { mode: "notify", reason: `confidence ${pct(s.confidence)} is below the ${pct(p.minConfidence)} the policy requires` };
    if (s.costQar > 0 && s.valueQar < p.notifyBelowQar) return { mode: "notify", reason: `worth ${qar(s.valueQar)}, below the ${qar(p.notifyBelowQar)} worth a job` };
    if (s.costQar > p.spendLimitQar) return { mode: "approval", reason: `${qar(s.costQar)} is above the ${qar(p.spendLimitQar)} the agents may spend on their own` };
    if (actedLastHour >= p.maxPerHour) return { mode: "deferred", reason: `${p.maxPerHour} actions already this hour (the team's workload cap)` };
    return { mode: "auto", reason: `confidence ${pct(s.confidence)} ≥ ${pct(p.minConfidence)} and ${s.costQar ? `${qar(s.costQar)} within the ${qar(p.spendLimitQar)} limit` : "no spend"}` };
  }

  /** The agent's own access policy first: Advisory agents only flag, Supervised ones ask, and what it may not do it does not do. */
  #access(s) {
    const name = AGENTS[s.agent]?.name ?? s.agent;
    // Its job rules (Agent 360) may keep signals away from it, or it is outside the hours it takes new jobs.
    const job = agentJobs.accepts(s.agent, "autonomy");
    if (!job.ok) return { mode: "notify", reason: job.reason };
    const { act } = agentAccess.autonomy(s.agent);
    if (act === "flag") return { mode: "notify", reason: `${name} is set to Advisory in Access management` };
    const verdict = s.op ? agentAccess.decide(s.agent, s.op) : { mode: "allow" };
    if (verdict.mode === "deny") return { mode: "notify", reason: `${name} may not do this on its own (${verdict.reason})`, blocked: s.op };
    if (verdict.mode === "ask") return { mode: "approval", reason: `${verdict.reason} for ${name}` };
    if (act === "ask") return { mode: "approval", reason: `${name} is Supervised in Access management: a person approves before it acts` };
    return null;
  }

  /** One pass over every signal (every 30 seconds, and after a policy change). */
  run() {
    this.#running = this.#running.then(() => this.#run()).catch((error) => console.error("[autonomy]", error.message));
    return this.#running;
  }

  async #run() {
    this.#lastRun = new Date().toISOString();
    // The guardrails' autonomy switch: while it is off the agents start nothing on their own.
    if (guardrails.halted) return;
    const today = hotelToday();
    const signals = this.signals();
    const hourAgo = Date.now() - 3_600_000;
    let acted = this.#decisions.filter((d) => ["auto", "approval"].includes(d.mode) && d.missionAt && Date.parse(d.missionAt) > hourAgo).length;
    let changed = false;
    for (const s of signals) {
      const current = this.#decisions.find((d) => d.signalId === s.id && d.day === today);
      if (s.mission && !current) continue;
      if (current && !["shadow", "deferred"].includes(current.mode)) continue;
      if (!this.#policy.enabled) {
        if (!current) {
          const { mode, reason } = this.#evaluate(s, acted);
          const would = { auto: "act on its own", approval: "ask a manager to approve", notify: "flag it for the team", deferred: "wait" }[mode];
          this.#record(s, { mode: "shadow", status: "logged", reason: `Autonomous mode is off. The policy would ${would}: ${reason}.`, would: mode });
          changed = true;
        }
        continue;
      }
      const { mode, reason, blocked } = this.#evaluate(s, acted);
      if (current?.mode === "deferred" && mode === "deferred") continue;
      if (blocked) agentAccess.log({ agent: s.agent, op: blocked, outcome: "blocked", what: `act on “${s.title}” (${s.recommendation})` });
      const outcome = { auto: "acting now", approval: "waiting for a manager's approval", notify: "flagged for the team, no action", deferred: "deferred" }[mode];
      const decision = this.#record(s, { mode, status: mode === "auto" ? "acting" : mode === "approval" ? "waiting_approval" : mode === "deferred" ? "deferred" : "logged", reason: `${reason[0].toUpperCase()}${reason.slice(1)}: ${outcome}.` }, current);
      changed = true;
      if (mode === "approval") auditDecision(decision, { category: "approval", action: `Asked a manager to approve: ${s.title}`, outcome: "info", detail: s.recommendation ? `it recommends: ${String(s.recommendation).slice(0, 200)}` : null });
      if (mode === "auto") {
        acted += 1;
        await this.#act(s, decision);
      }
    }
    if (changed) {
      await this.#save();
      this.emit("change");
    }
  }

  #record(s, { mode, status, reason, would = null }, existing = null) {
    const d = existing ?? { id: newId(), signalId: s.id, day: hotelToday() };
    Object.assign(d, {
      at: new Date().toISOString(),
      clock: hotelClock.hhmm(),
      kind: s.kind,
      category: s.category,
      source: s.source,
      title: s.title,
      assetId: s.assetId ?? null,
      guestId: s.guestId ?? null,
      agent: s.agent,
      agentName: AGENTS[s.agent]?.name ?? s.agent,
      confidence: s.confidence,
      valueQar: s.valueQar,
      costQar: s.costQar,
      recommendation: s.recommendation,
      mode,
      would,
      status,
      reason,
    });
    if (!existing) this.#decisions = [d, ...this.#decisions].slice(0, MAX_DECISIONS);
    this.#stream(d);
    return d;
  }

  async #act(s, decision, approvedBy = null) {
    const how = decision.mode === "manual" ? "Acted on a person's instruction" : approvedBy ? `Acted once ${approvedBy} approved` : "Acted on its own";
    try {
      const result = await s.act();
      Object.assign(decision, { missionAt: new Date().toISOString(), approvedBy });
      if (result?.id) Object.assign(decision, { missionId: result.id, status: "acting", statusText: result.statusText ?? "Started" });
      else if (result?.email) Object.assign(decision, { status: "done", statusText: `Emailed ${result.email.to}`, emailId: result.email.id });
      this.#stream(decision);
      console.log(`[autonomy] ${decision.clock} ${decision.title} -> ${decision.missionId ?? decision.statusText}`);
      auditDecision(decision, { action: `${how}: ${decision.title}`, detail: decision.missionId ? `started ${decision.missionId}` : decision.statusText });
    } catch (error) {
      Object.assign(decision, { status: "failed", statusText: String(error.message).slice(0, 200) });
      console.error(`[autonomy] could not act on ${s.id}:`, error.message);
      auditDecision(decision, { action: `Could not act on: ${decision.title}`, outcome: "failure", detail: decision.statusText });
    }
  }

  /** A person approves (or declines) a decision the policy sent for approval; `via` says where ("teams", "app"). */
  async decide(id, approve, by = "operator", { via = null } = {}) {
    const d = this.#decisions.find((x) => x.id === id);
    if (!d || d.status !== "waiting_approval") throw Object.assign(new Error("This decision is not waiting for approval"), { status: 409 });
    if (!approve) {
      Object.assign(d, { status: "declined", statusText: `Declined by ${by}`, decidedAt: new Date().toISOString(), decidedVia: via });
      this.#stream(d);
      auditDecision(d, { category: "approval", action: `Declined an autonomous decision: ${d.title}`, outcome: "info", actor: { kind: "person", name: String(by).slice(0, 120) }, detail: via ? `in ${via === "teams" ? "Microsoft Teams" : via === "app" ? "the app" : via}` : null });
    } else {
      const s = this.signals().find((x) => x.id === d.signalId);
      if (!s) throw Object.assign(new Error("The signal is no longer active"), { status: 409 });
      Object.assign(d, { decidedAt: new Date().toISOString(), decidedVia: via });
      await this.#act(s, d, by);
    }
    await this.#save();
    this.emit("change");
    return d;
  }

  /** "Act now" from the console: any signal, whatever the policy says (a person decided). */
  async actNow(signalId) {
    const s = this.signals().find((x) => x.id === signalId);
    if (!s) throw Object.assign(new Error("That signal is no longer active"), { status: 404 });
    if (s.mission?.id) return this.#decisions.find((d) => d.missionId === s.mission.id) ?? { missionId: s.mission.id };
    const today = hotelToday();
    const current = this.#decisions.find((d) => d.signalId === s.id && d.day === today);
    const d = this.#record(s, { mode: "manual", status: "acting", reason: "A person told the agents to act now" }, current);
    await this.#act(s, d, "operator");
    await this.#save();
    this.emit("change");
    return d;
  }

  /**
   * A signal the agents acted on outside the policy loop: one of the autopilot's hotel signals, or an email that arrived
   * in the hotel's mailbox (kind and source "email", with the inbound email's id). Logged with the policy's decisions and
   * streamed to Fabric.
   */
  async logSignal({ signalId, clock, category, title, detail, guestId = null, agent, confidence, valueQar, missionId = null, kind = "autopilot", source = "autopilot", mode = "auto", status = "acting", statusText = "Started", reason = null, inboundId = null }) {
    const agentName = AGENTS[agent]?.name ?? agent;
    const at = new Date().toISOString();
    const d = { id: newId(), signalId, day: hotelToday(), at, clock: clock ?? hotelClock.hhmm(), kind, category, source, title, assetId: null, guestId, agent, agentName, confidence, valueQar, costQar: 0, recommendation: detail, mode, would: null, status, statusText, reason: reason ?? `Signal: ${detail}. ${agentName} acted on it on autopilot (${Math.round(confidence * 100)}% confidence).`, missionId, missionAt: missionId && kind !== "email" ? at : null, inboundId };
    this.#decisions = [d, ...this.#decisions].slice(0, MAX_DECISIONS);
    this.#stream(d);
    await this.#save();
    this.emit("change");
    return d;
  }

  /** A logged signal's outcome changed later (an email the agents flagged was resolved by a person). */
  async settle(id, { status, statusText }) {
    const d = this.#decisions.find((x) => x.id === id);
    if (!d) return null;
    Object.assign(d, { status, statusText });
    this.#stream(d);
    await this.#save();
    this.emit("change");
    return d;
  }

  /** Mission progress on the decisions, and the AI watch's own missions as decisions. */
  #follow(w) {
    let d = this.#decisions.find((x) => x.missionId === w.id && x.kind !== "email");
    if (!d && w.trigger === "watch" && !FINAL.has(w.status)) {
      d = { id: newId(), signalId: `watch-${w.id}`, day: hotelToday(), at: w.createdAt, clock: w.clock, kind: "watch", category: w.label, source: "AI watch · hotel clock", title: w.title, guestId: w.guestId, agent: w.lead, agentName: AGENTS[w.lead]?.name ?? w.lead, confidence: 1, valueQar: 0, costQar: 0, mode: "auto", status: "acting", reason: "The AI watch starts this mission on its own when the hotel clock says it is due", missionId: w.id, missionAt: w.createdAt };
      this.#decisions = [d, ...this.#decisions].slice(0, MAX_DECISIONS);
    }
    if (!d) return;
    const status = w.status === "completed" ? "done" : FINAL.has(w.status) ? "stopped" : "acting";
    if (d.status === status && d.statusText === w.statusText) return;
    Object.assign(d, { status, statusText: w.statusText });
    this.#stream(d);
    this.#save();
    this.emit("change");
  }

  #stream(d) {
    fabric.write("Decisions", { Timestamp: new Date().toISOString(), DecisionId: d.id, SignalId: d.signalId, SignalKind: d.kind, Category: d.category, AssetId: d.assetId ?? "", GuestId: d.guestId ?? "", Title: d.title, Mode: d.mode, Policy: `${d.status}${d.would ? ` (would ${d.would})` : ""}`, Agent: d.agent, MissionId: d.missionId ?? "", Confidence: d.confidence, ValueQar: d.valueQar, CostQar: d.costQar, Reason: d.reason });
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, policy: this.#policy, decisions: this.#decisions }, null, 2));
  }

  /** Today's decision on one signal (what the policy did, or would do while autonomy is off), or null. */
  decisionFor(signalId) {
    const d = this.#decisions.find((x) => x.signalId === signalId && x.day === hotelToday());
    return d ? { id: d.id, mode: d.mode, status: d.status, would: d.would ?? null, reason: d.reason ?? null, missionId: d.missionId ?? null, approvedBy: d.approvedBy ?? null } : null;
  }

  /** The whole decision log, newest first (up to 300, all days kept). */
  decisions() {
    return [...this.#decisions];
  }

  view() {
    const today = hotelToday();
    const signals = this.signals().map(({ act, ...s }) => {
      const d = this.#decisions.find((x) => x.signalId === s.id && x.day === today);
      return { ...s, decision: d ? { id: d.id, mode: d.mode, status: d.status, would: d.would ?? null } : null };
    });
    const todays = this.#decisions.filter((d) => d.day === today);
    return {
      policy: this.policy,
      lastRun: this.#lastRun,
      signals,
      decisions: this.#decisions.slice(0, 80),
      summary: {
        signals: signals.length,
        actedToday: todays.filter((d) => ["auto", "manual"].includes(d.mode) && d.status !== "failed").length + todays.filter((d) => d.mode === "approval" && d.approvedBy).length,
        waitingApproval: todays.filter((d) => d.status === "waiting_approval").length,
        flagged: todays.filter((d) => d.mode === "notify").length,
        shadow: todays.filter((d) => d.mode === "shadow").length,
        valueActedQar: todays.filter((d) => d.missionId || d.emailId).reduce((sum, d) => sum + (d.valueQar ?? 0), 0),
      },
    };
  }

  /** Demo reset or a new hotel day: today's decisions start fresh (earlier days stay in the log and in Fabric). */
  async resetDay() {
    const today = hotelToday();
    this.#decisions = this.#decisions.filter((d) => d.day !== today);
    await this.#save();
    this.emit("change");
  }
}

export const autonomy = new Autonomy();
