import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { hotelClock } from "./clock.js";
import { config } from "./config.js";
import { hotelToday } from "./crm.js";
import { checkScenario } from "./designer.js";
import { facility } from "./facility.js";
import { industry } from "./industry.js";
import { TOTAL_ROOMS } from "./inventory.js";
import { orchestrator } from "./orchestrator.js";
import { AGENTS } from "./personas.js";
import { linearFit } from "./predict.js";
import { qnbn } from "./qnbn.js";
import { reservations } from "./reservations.js";
import { readJson, writeQueue } from "./store.js";
import { todayLedger } from "./value.js";
import { workflows } from "./workflows.js";
import { agentMesh } from "./agent-mesh.js";
import { guardrails } from "./guardrails.js";

/**
 * Goals: outcomes the AI workforce pursues on its own, instead of waiting for a signal or a request. A person sets a
 * goal on a business measure (repair-time compliance, orders at risk, occupancy, open equipment warnings…) with a
 * target and an owner agent; every minute the measure is read from the live systems, its trend forecast, and its
 * drivers found (the tickets about to breach, the orders about to slip). When a goal is at risk the owner agent
 * proposes interventions; with autonomy "act" it launches them itself, as a mission that every guardrail, permission
 * and approval still applies to.
 */

const FILE = path.join(import.meta.dirname, "..", "data", "goals.json");
const TICK_MS = 60_000;
const MAX_HISTORY = 180;
const MAX_GOALS = 24;
const MAX_INTERVENTIONS = 120;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const ATTENTION = new Set(["awaiting_approval", "needs_attention", "failed", "vendor_declined"]);
const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const nowIso = () => new Date().toISOString();
const fail = (message, status) => Object.assign(new Error(message), { status });
const round = (v, d = 4) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const H = 3_600_000;
const HORIZONS = { today: "Today", week: "This week", month: "This month", quarter: "This quarter" };

// ---------------- the measures, by edition ----------------

const openOutages = () => qnbn.tickets({ status: "open", limit: 500 }).items.filter((t) => t.outage && !t.excused && t.frtDueAt);
const M = (label, unit, direction, read, extra = {}) => ({ label, unit, direction, read, ...extra });
const METRICS = {
  telecom: {
    r6_24h: M("R6: faults repaired within 24 working hours (quarter)", "share", "min", () => qnbn.qos().r6.value, { drivers: "deadlines", target: 0.95, owner: "operations", horizon: "quarter" }),
    r6_48h: M("R6: faults repaired within 48 working hours (quarter)", "share", "min", () => qnbn.qos().r6.value2, { drivers: "deadlines", target: 0.99, owner: "operations", horizon: "quarter" }),
    r5_supply: M("R5: connections supplied within 10 working days (quarter)", "share", "min", () => qnbn.qos().r5.value, { drivers: "orders", target: 0.95, owner: "frontoffice", horizon: "quarter" }),
    breaching_soon: M("Open faults within 4 hours of their repair deadline", "count", "max", () => openOutages().filter((t) => Date.parse(t.frtDueAt) - Date.now() < 4 * H).length, { drivers: "deadlines", target: 0, owner: "operations", horizon: "today" }),
    orders_at_risk: M("Service orders at risk of missing their committed date", "count", "max", () => qnbn.overview().orders.atRisk, { drivers: "orders", target: 3, owner: "frontoffice", horizon: "week" }),
    credits_quarter: M("Service credits paid this quarter", "qar", "max", () => qnbn.qos().contractual.creditsQar, { drivers: "credits", target: 150_000, owner: "finance", horizon: "quarter" }),
    availability_30: M("Network availability over 30 days", "pct", "min", () => qnbn.overview().availability30, { drivers: "deadlines", target: 99.95, owner: "operations", horizon: "month" }),
    high_risk_digs: M("High-risk digging near the cables", "count", "max", () => qnbn.overview().permits.highRisk, { drivers: "digs", target: 2, owner: "operations", horizon: "week" }),
  },
  hospitality: {
    occupancy_tonight: M("Occupancy tonight", "pct", "min", () => Math.round((reservations.occupancyByType(hotelToday()).rows.length / TOTAL_ROOMS) * 1000) / 10, { drivers: "occupancy", target: 85, owner: "frontoffice", horizon: "today" }),
    open_warnings: M("Open equipment warnings in the building", "count", "max", () => facility.view(false).insights.filter((d) => d.state === "open").length, { drivers: "detections", target: 0, owner: "operations", horizon: "today" }),
    at_stake: M("Value at stake in open equipment warnings", "qar", "max", () => facility.view(false).summary.atStakeQar, { drivers: "detections", target: 10_000, owner: "operations", horizon: "today" }),
  },
  common: {
    missions_attention: M("Missions waiting for a person", "count", "max", () => workflows.list().filter((w) => ATTENTION.has(w.status) && !w.data?.autopilot).length, { drivers: "attention", target: 2, owner: "concierge", horizon: "today" }),
    value_today: M("Value the AI workforce created today", "qar", "min", () => Math.round(todayLedger().total ?? 0), { drivers: null, target: 15_000, owner: "finance", horizon: "today" }),
  },
};
const metricsHere = () => ({ ...(METRICS[industry.active().id] ?? {}), ...METRICS.common });

// The goals a new edition starts with: one the agents act on themselves, the others proposing.
const STARTER = {
  telecom: [
    { metric: "breaching_soon", title: "No fault breaches its repair deadline today", autonomy: "act" },
    { metric: "r6_24h", title: "Keep R6 repair compliance above 95% this quarter", autonomy: "propose" },
    { metric: "orders_at_risk", title: "No more than 3 orders at risk this week", autonomy: "propose" },
    { metric: "credits_quarter", title: "Keep service credits under QAR 150,000 this quarter", autonomy: "propose" },
  ],
  hospitality: [
    { metric: "open_warnings", title: "No open equipment warning left unattended", autonomy: "propose" },
    { metric: "occupancy_tonight", title: "Fill the hotel to 85% tonight", autonomy: "propose" },
    { metric: "missions_attention", title: "No more than 2 missions waiting for a person", autonomy: "propose" },
  ],
};

// ---------------- what drives a measure: the records behind it ----------------

function drivers(kind) {
  const now = Date.now();
  if (kind === "deadlines") {
    return openOutages()
      .map((t) => ({ t, left: (Date.parse(t.frtDueAt) - now) / H }))
      .filter((x) => x.left < 6)
      .sort((a, b) => a.left - b.left)
      .slice(0, 6)
      .map(({ t, left }) => ({ id: t.id, kind: "ticket", title: `${t.id} · ${t.priority} · ${t.clientName}`, detail: left < 0 ? `${Math.abs(left).toFixed(1)} h past its repair deadline` : `${left.toFixed(1)} h left to repair (${t.slaProfile} SLA)`, hoursLeft: round(left, 1), client: t.clientName, cable: t.segment ?? null, priority: t.priority }));
  }
  if (kind === "orders") {
    return qnbn
      .orders({ status: "open", limit: 400 })
      .items.filter((o) => o.atRisk || Date.parse(o.committedAt) < now + 2 * 86_400_000)
      .slice(0, 6)
      .map((o) => ({ id: o.id, kind: "order", title: `${o.id} · ${o.clientName}`, detail: `${o.stage}, committed ${new Date(o.committedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}${o.atRisk ? " · at risk" : ""}`, client: o.clientName, stage: o.stage }));
  }
  if (kind === "credits") {
    return qnbn
      .tickets({ status: "resolved", days: 90, limit: 500 })
      .items.filter((t) => t.creditQar > 0)
      .sort((a, b) => b.creditQar - a.creditQar)
      .slice(0, 5)
      .map((t) => ({ id: t.id, kind: "credit", title: `${t.id} · ${t.clientName}`, detail: `QAR ${Math.round(t.creditQar).toLocaleString("en-US")} credited (${t.hoursOver ?? "?"} h late)`, client: t.clientName }));
  }
  if (kind === "digs") {
    return qnbn
      .permits({ state: "active" })
      .filter((p) => p.risk >= 0.7)
      .sort((a, b) => b.risk - a.risk)
      .slice(0, 5)
      .map((p) => ({ id: p.id, kind: "permit", title: `${p.id} · ${p.holder}`, detail: `${p.project} near ${p.segment} (${p.distanceM} m from the fibre, risk ${Math.round(p.risk * 100)}%)`, cable: p.segment }));
  }
  if (kind === "detections") {
    return facility
      .view(false)
      .insights.filter((d) => d.state === "open")
      .slice(0, 5)
      .map((d) => ({ id: `${d.assetId}:${d.category}`, kind: "detection", title: d.title, detail: `${d.severity} · QAR ${Math.round(d.valueQar ?? 0).toLocaleString("en-US")} at stake`, asset: d.assetId }));
  }
  if (kind === "attention") {
    return workflows
      .list()
      .filter((w) => ATTENTION.has(w.status) && !w.data?.autopilot)
      .slice(0, 5)
      .map((w) => ({ id: w.id, kind: "mission", title: w.title, detail: w.statusText }));
  }
  return [];
}

// ---------------- interventions: what the owner agent does about a driver ----------------

/** The mission an intervention runs (a designed flow the engine checks like any other), or null when it needs a plan. */
function missionFor(goal, d) {
  const owner = AGENTS[goal.owner] ? goal.owner : Object.keys(AGENTS)[0];
  const telecom = industry.active().id === "telecom";
  const crew = telecom && agentMesh.partner("gulf-fiberworks");
  const permits = telecom && agentMesh.partner("ashghal-permits");
  let steps = null;
  if (d.kind === "ticket") {
    steps = [
      { id: "s1", type: "task", agent: owner, title: `Re-prioritise ${d.id}: ${d.client}`, detail: `Goal “${goal.title}”: ${d.detail}. Moved to the top of the field queue.`, next: crew ? "s2" : "s3" },
      ...(crew ? [{ id: "s2", type: "partner", agent: owner, partner: "gulf-fiberworks", title: `Ask Gulf FiberWorks for the nearest splicing crew`, message: `QNBN ticket ${d.id} (${d.priority}) on cable ${d.cable ?? "the access route"} has ${d.hoursLeft} hours left on its repair deadline. Which splicing crew can be on site first, what is its ETA, and please confirm a work order.`, capture: "Crew ETA", next: "s3" }] : []),
      { id: "s3", type: "d365", agent: owner, title: `Escalated ${d.id} to protect its repair deadline`, detail: `Goal: ${goal.title}. ${d.detail}.${crew ? " Gulf FiberWorks: {Crew ETA}" : ""}`, next: "s4" },
      { id: "s4", type: "end", status: "completed", summary: `${d.id} escalated${crew ? ": {Crew ETA}" : ""}` },
    ];
  } else if (d.kind === "permit" && permits) {
    steps = [
      { id: "s1", type: "partner", agent: owner, partner: "ashghal-permits", title: `Caution Ashghal about ${d.id}`, message: `Permit ${d.id} works within metres of QNBN's fibre on cable ${d.cable}. Please send the holder a caution to hand-dig near the marked route and tell us when excavation starts.`, capture: "Ashghal reply", next: "s2" },
      { id: "s2", type: "task", agent: owner, title: `Field patrol to ${d.cable} while ${d.id} digs`, detail: "Patrol booked for the excavation window; route marked.", next: "s3" },
      { id: "s3", type: "end", status: "completed", summary: `Digging near ${d.cable} cautioned: {Ashghal reply}` },
    ];
  } else if (d.kind === "order") {
    steps = [
      { id: "s1", type: "task", agent: owner, title: `Expedite ${d.id} (${d.stage})`, detail: `Goal “${goal.title}”: ${d.detail}.`, next: "s2" },
      ...(d.stage === "Permits" && permits ? [{ id: "s2", type: "partner", agent: owner, partner: "ashghal-permits", title: "Ask Ashghal to fast-track the permit", message: `Service order ${d.id} for ${d.client} waits on its excavation permit. Can the permit be fast-tracked, and when will it be issued?`, capture: "Ashghal reply", next: "s3" }] : crew ? [{ id: "s2", type: "partner", agent: owner, partner: "gulf-fiberworks", title: "Book the next splicing slot", message: `Service order ${d.id} is at stage ${d.stage} and must be ready for service soon. What is your earliest crew slot for its splicing and acceptance test?`, capture: "Slot", next: "s3" }] : []),
      { id: "s3", type: "d365", agent: owner, title: `${d.id} expedited`, detail: `Goal: ${goal.title}.`, next: "s4" },
      { id: "s4", type: "end", status: "completed", summary: `${d.id} expedited` },
    ];
    if (steps[1].id !== "s2") steps[0].next = "s3";
  } else if (d.kind === "detection") {
    steps = [
      { id: "s1", type: "task", agent: owner, title: `Act on: ${d.title}`, detail: `Goal “${goal.title}”: ${d.detail}.`, next: "s2" },
      { id: "s2", type: "d365", agent: owner, title: `Work order for ${d.asset}`, detail: d.title, next: "s3" },
      { id: "s3", type: "end", status: "completed", summary: `Warning on ${d.asset} handled` },
    ];
  }
  if (!steps) return null;
  return checkScenario({ name: clip(`Goal · ${goal.title}`, 80), description: `Intervention for the goal “${goal.title}”: ${d.title}`, leadAgent: owner, trigger: { type: "manual" }, subject: { type: "none" }, industry: industry.active().id === "hospitality" ? null : industry.active().id, steps }, "SC-000000").scenario;
}

// ---------------- the engine ----------------

class Goals extends EventEmitter {
  #goals = [];
  #interventions = [];
  #timer = null;
  #write = writeQueue(FILE, "goals");

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) {
      this.#goals = data.goals ?? [];
      this.#interventions = data.interventions ?? [];
    }
    this.#seed();
    industry.on?.("change", () => {
      this.#seed();
      this.tick();
    });
    workflows.on("workflow", (w) => this.#onMission(w));
  }

  start() {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.tick(), TICK_MS);
    this.#timer.unref?.();
    setTimeout(() => this.tick(), 5_000).unref?.();
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, goals: this.#goals, interventions: this.#interventions.slice(0, MAX_INTERVENTIONS) }, null, 1));
  }

  #seed() {
    const edition = industry.active().id;
    if (this.#goals.some((g) => g.edition === edition)) return;
    const metrics = metricsHere();
    for (const s of STARTER[edition] ?? []) {
      const m = metrics[s.metric];
      if (m) this.#goals.push({ id: newId("GO"), title: s.title, metric: s.metric, target: m.target, direction: m.direction, horizon: m.horizon, owner: AGENTS[m.owner] ? m.owner : Object.keys(AGENTS)[0], autonomy: s.autonomy, edition, enabled: true, createdBy: "Built in", createdAt: nowIso(), history: [], state: null });
    }
    this.#save();
  }

  #here() {
    const edition = industry.active().id;
    return this.#goals.filter((g) => g.edition === edition);
  }

  /** Reads every goal's measure, forecasts it, finds its drivers and (autonomy "act") launches its interventions. */
  async tick() {
    const metrics = metricsHere();
    for (const g of this.#here().filter((x) => x.enabled)) {
      const m = metrics[g.metric];
      if (!m) continue;
      let value = null;
      try {
        value = m.read();
      } catch (error) {
        g.state = { ...(g.state ?? {}), error: clip(error.message, 160), at: nowIso() };
        continue;
      }
      if (value == null || !Number.isFinite(value)) continue;
      g.history.push({ at: nowIso(), value: round(value) });
      if (g.history.length > MAX_HISTORY) g.history = g.history.slice(-MAX_HISTORY);
      const ds = m.drivers ? drivers(m.drivers) : [];
      const meets = m.direction === "min" ? value >= g.target : value <= g.target;
      // The trend over the readings kept: where it is heading in an hour.
      const points = g.history.slice(-30).map((h, i) => ({ x: i, y: h.value }));
      const fit = points.length >= 5 ? linearFit(points) : null;
      const ahead = fit ? fit.intercept + fit.slope * (points.length - 1 + 60) : value;
      const heading = m.direction === "min" ? ahead < g.target : ahead > g.target;
      const status = !meets ? "off_track" : heading || (m.drivers === "deadlines" && ds.some((d) => d.hoursLeft != null && d.hoursLeft < 2)) ? "at_risk" : "on_track";
      g.state = { value: round(value), status, meets, forecast: round(ahead), drivers: ds, at: nowIso(), clock: hotelClock.hhmm() };
      if (status !== "on_track" || g.metric === "breaching_soon") for (const d of ds.slice(0, 3)) this.#propose(g, d, m);
    }
    this.#save();
    this.emit("change");
  }

  /** One intervention per goal and driver (a dismissed or finished one is not proposed again). */
  #propose(goal, d, m) {
    if (this.#interventions.some((i) => i.goalId === goal.id && i.driver.id === d.id && (i.status !== "failed" || Date.now() - Date.parse(i.createdAt) < 30 * 60_000))) return;
    if (d.kind === "ticket" && d.hoursLeft != null && d.hoursLeft > 4 && goal.metric !== "breaching_soon") return;
    const scenario = (() => {
      try {
        return missionFor(goal, d);
      } catch (error) {
        console.warn("[goals] intervention flow:", error.message);
        return null;
      }
    })();
    const owner = AGENTS[goal.owner]?.name ?? goal.owner;
    const i = {
      id: newId("IV"),
      goalId: goal.id,
      goal: goal.title,
      driver: d,
      title: d.kind === "ticket" ? `Escalate ${d.id} before its deadline` : d.kind === "order" ? `Expedite ${d.id}` : d.kind === "permit" ? `Caution the digging near ${d.cable}` : d.kind === "detection" ? `Act on ${d.title}` : `Look at ${d.title}`,
      why: `${m.label}: ${d.detail}`,
      owner: goal.owner,
      ownerName: owner,
      steps: scenario ? scenario.steps.filter((s) => s.type !== "end").map((s) => ({ type: s.type, title: s.title, partner: s.partner ? (agentMesh.known(s.partner)?.organisation.split(" (")[0] ?? s.partner) : null })) : [],
      runnable: Boolean(scenario),
      request: `Goal “${goal.title}” is ${goal.state?.status === "off_track" ? "off track" : "at risk"}. ${d.title}: ${d.detail}. Plan what ${owner} and the team should do now to protect the goal (partners over A2A where they help), then propose the plan.`,
      status: "proposed",
      createdAt: nowIso(),
      clock: hotelClock.hhmm(),
      missionId: null,
      threadId: null,
      by: null,
    };
    this.#interventions.unshift(i);
    this.#interventions.length = Math.min(this.#interventions.length, MAX_INTERVENTIONS);
    if (goal.autonomy === "act" && scenario && !guardrails.halted) this.#launch(i, scenario, null).catch((error) => console.warn("[goals] could not launch:", error.message));
  }

  async #launch(i, scenario, identity) {
    const start = () => workflows.start("custom", { scenario, guest: null, trigger: identity ? "operator" : "goal" });
    const w = identity ? await workflows.asOperator({ name: identity.name, roles: [] }, start) : await start();
    Object.assign(i, { status: "launched", missionId: w.id, launchedAt: nowIso(), by: identity?.name ?? `${i.ownerName} (autonomous)` });
    this.#save();
    this.emit("change");
    return w;
  }

  #onMission(w) {
    const i = this.#interventions.find((x) => x.missionId === w.id);
    if (!i || !FINAL.has(w.status) || i.status === "done") return;
    Object.assign(i, { status: w.status === "completed" ? "done" : "failed", finishedAt: nowIso(), result: clip(w.statusText, 200) });
    this.#save();
    this.emit("change");
  }

  /** A person launches a proposed intervention (as themselves: the lead agent's job rules apply to them). */
  async launch(id, identity) {
    const i = this.#interventions.find((x) => x.id === id);
    if (!i) throw fail("No such intervention", 404);
    if (i.status !== "proposed") throw fail("It has been handled already", 409);
    const goal = this.#goals.find((g) => g.id === i.goalId);
    const scenario = goal && missionFor(goal, i.driver);
    if (!scenario) throw fail("This one needs a plan: ask the AI Orchestrator", 409);
    return this.#launch(i, scenario, identity);
  }

  /** A person hands an intervention to the AI Orchestrator, which plans it with them. */
  plan(id, identity) {
    const i = this.#interventions.find((x) => x.id === id);
    if (!i) throw fail("No such intervention", 404);
    const thread = orchestrator.create(identity);
    Object.assign(i, { status: "planning", threadId: thread.id, by: identity.name });
    orchestrator.say(thread.id, identity, { text: i.request }).catch((error) => console.warn("[goals] the orchestrator could not plan it:", error.message));
    this.#save();
    this.emit("change");
    return { threadId: thread.id };
  }

  dismiss(id, identity) {
    const i = this.#interventions.find((x) => x.id === id);
    if (!i) throw fail("No such intervention", 404);
    Object.assign(i, { status: "dismissed", by: identity.name, finishedAt: nowIso() });
    this.#save();
    this.emit("change");
  }

  add(input, identity) {
    const metrics = metricsHere();
    const m = metrics[input?.metric];
    if (!m) throw fail("Choose a measure", 400);
    if (this.#goals.length >= MAX_GOALS) throw fail(`At most ${MAX_GOALS} goals`, 400);
    const target = Number(input.target ?? m.target);
    if (!Number.isFinite(target)) throw fail("The target must be a number", 400);
    const g = { id: newId("GO"), title: clip(input.title, 90) || m.label, metric: input.metric, target, direction: m.direction, horizon: HORIZONS[input.horizon] ? input.horizon : m.horizon, owner: AGENTS[input.owner] ? input.owner : m.owner, autonomy: input.autonomy === "act" ? "act" : "propose", edition: industry.active().id, enabled: true, createdBy: identity.name, createdAt: nowIso(), history: [], state: null };
    this.#goals.push(g);
    this.#save();
    this.tick();
    return g;
  }

  update(id, input, identity) {
    const g = this.#goals.find((x) => x.id === id);
    if (!g) throw fail("No such goal", 404);
    if (input.title !== undefined) g.title = clip(input.title, 90) || g.title;
    if (input.target !== undefined && Number.isFinite(Number(input.target))) g.target = Number(input.target);
    if (input.autonomy !== undefined) g.autonomy = input.autonomy === "act" ? "act" : "propose";
    if (input.enabled !== undefined) g.enabled = Boolean(input.enabled);
    if (input.owner !== undefined && AGENTS[input.owner]) g.owner = input.owner;
    Object.assign(g, { updatedBy: identity.name, updatedAt: nowIso() });
    this.#save();
    this.tick();
    return g;
  }

  remove(id) {
    const before = this.#goals.length;
    this.#goals = this.#goals.filter((g) => g.id !== id);
    if (before === this.#goals.length) throw fail("No such goal", 404);
    this.#save();
    this.emit("change");
  }

  view() {
    const metrics = metricsHere();
    const here = this.#here();
    const ids = new Set(here.map((g) => g.id));
    return {
      edition: industry.active().id,
      halted: Boolean(guardrails.halted),
      metrics: Object.entries(metrics).map(([key, m]) => ({ key, label: m.label, unit: m.unit, direction: m.direction, target: m.target, owner: m.owner, horizon: m.horizon })),
      horizons: HORIZONS,
      goals: here.map((g) => ({ ...g, history: g.history.slice(-60), metricLabel: metrics[g.metric]?.label ?? g.metric, unit: metrics[g.metric]?.unit ?? "count", ownerName: AGENTS[g.owner]?.name ?? g.owner, interventions: this.#interventions.filter((i) => i.goalId === g.id).length })),
      interventions: this.#interventions.filter((i) => ids.has(i.goalId)).slice(0, 40),
      stats: { goals: here.length, onTrack: here.filter((g) => g.state?.status === "on_track").length, atRisk: here.filter((g) => g.state?.status === "at_risk").length, offTrack: here.filter((g) => g.state?.status === "off_track").length, launched: this.#interventions.filter((i) => ids.has(i.goalId) && ["launched", "done"].includes(i.status)).length, autonomous: this.#interventions.filter((i) => ids.has(i.goalId) && /autonomous/.test(i.by ?? "")).length },
    };
  }

  async reset() {
    this.#interventions = [];
    for (const g of this.#goals) g.history = [];
    await this.#save();
    this.emit("change");
  }
}

export const goals = new Goals();
