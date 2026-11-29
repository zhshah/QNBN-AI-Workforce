import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { chatJson } from "./azure.js";
import { hotelClock } from "./clock.js";
import { config } from "./config.js";
import { hotelToday } from "./crm.js";
import { access } from "./access.js";
import { facility } from "./facility.js";
import { industry } from "./industry.js";
import { learning } from "./learning.js";
import { networkTwin } from "./network-twin.js";
import { orchestrator } from "./orchestrator.js";
import { AGENTS } from "./personas.js";
import { qnbn } from "./qnbn.js";
import { CAUSES, SLA_PROFILES } from "./qnbn-data.js";
import { readJson, writeQueue } from "./store.js";

/**
 * The Decision Room: for a decision that matters (a major fibre cut, a plant failure before a big event, or any
 * question a person brings), the agents gather the evidence from the live systems, the AI lays out the options with
 * their time, cost, penalties and risk (the money is recomputed from the SLA rules, not guessed), a panel of agents
 * argues for and against from their own lens and answers each other, and the room recommends one option with how
 * confident it is and what would change its mind. A person with the authority decides; the decision goes to the AI
 * Orchestrator as the brief of a plan, and stays on record with the evidence it was taken on.
 */

const FILE = path.join(import.meta.dirname, "..", "data", "decision-room.json");
const MAX_SESSIONS = 40;
const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const nowIso = () => new Date().toISOString();
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const num = (v, lo, hi, fallback) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : fallback);
const fail = (message, status) => Object.assign(new Error(message), { status });
const LETTERS = ["A", "B", "C", "D"];

// The panel: each agent argues from one lens (the edition's own agents, by role).
const PANEL = [
  { key: "operations", lens: "Operations", focus: "restoring service fast and safely with the crews and partners available" },
  { key: "finance", lens: "Finance", focus: "the money: cost, service credits or refunds, revenue at risk and cost recovery" },
  { key: "concierge", lens: "Customer", focus: "the customers' experience, the promises made to them and how they are kept informed" },
  { key: "it", lens: "Risk & compliance", focus: "risk, safety, security and the regulator's or the law's requirements" },
];
const panel = () => PANEL.map((p) => ({ ...p, agent: AGENTS[p.key] ? p.key : Object.keys(AGENTS).find((k) => (AGENTS[k].department ?? "").toLowerCase().includes(p.lens.split(" ")[0].toLowerCase())) ?? Object.keys(AGENTS)[0] })).map((p) => ({ ...p, name: AGENTS[p.agent]?.name ?? p.agent, title: AGENTS[p.agent]?.title ?? p.lens }));

// ---------------- evidence, from the live systems ----------------

/** The credits a cut costs if service is back in `hours`: the impact's own curve (4, 8, 12, 24 h), interpolated. */
function creditsAt(curve, hours) {
  const points = [[0, 0], [4, curve["4h"]], [8, curve["8h"]], [12, curve["12h"]], [24, curve["24h"]]];
  if (hours >= 24) return curve["24h"];
  for (let i = 1; i < points.length; i++) {
    const [h0, c0] = points[i - 1];
    const [h1, c1] = points[i];
    if (hours <= h1) return Math.round(c0 + ((c1 - c0) * (hours - h0)) / (h1 - h0));
  }
  return curve["24h"];
}

function telecomEvidence(subject) {
  const down = subject?.segments?.length ? subject.segments : (networkTwin.downSegments?.() ?? []);
  const items = [];
  const o = qnbn.overview();
  let impact = null;
  if (down.length) {
    impact = qnbn.impactOf(down);
    const deadlines = impact.serviceIds.map((id) => qnbn.service(id)).filter(Boolean).map((s) => SLA_PROFILES[s.sla]?.frtHours ?? 24);
    items.push({ id: "impact", source: "QNBN operations", title: `${down.join(", ")} down: ${impact.services.down} services out, ${impact.services.rerouted} on their diverse route`, figures: { servicesDown: impact.services.down, rerouted: impact.services.rerouted, critical: impact.services.critical, clients: impact.clients.length, cellSites: impact.cellSites, homes: impact.homes, monthlyChargesAffectedQar: impact.mrcAffectedQar, creditsIfRestoredIn: impact.creditsIfRestoredIn, slaDeadlinesHours: { "6h (Critical)": deadlines.filter((h) => h <= 6).length, "12h (Enhanced)": deadlines.filter((h) => h > 6 && h <= 12).length, "24 working h (Standard)": deadlines.filter((h) => h > 12).length } } });
    items.push({ id: "clients", source: "QNBN operations", title: `Clients hit: ${impact.clients.slice(0, 5).map((c) => `${c.name} (${c.down} down${c.critical ? `, ${c.critical} critical` : ""})`).join("; ")}`, figures: { top: impact.clients.slice(0, 8).map((c) => ({ client: c.name, sector: c.sector, down: c.down, rerouted: c.rerouted, critical: c.critical, mrcQar: c.mrcQar })) } });
    const permits = qnbn.permits({}).filter((p) => down.includes(p.segment) && p.state !== "closed");
    if (permits.length) items.push({ id: "permits", source: "Ashghal permit register (via QNBN)", title: `${permits.length} dig permit${permits.length === 1 ? "" : "s"} on the cut cable: ${permits.slice(0, 2).map((p) => p.holder).join("; ")}`, figures: { permits: permits.slice(0, 4).map((p) => ({ id: p.id, holder: p.holder, works: p.project, risk: p.risk, distanceM: p.distanceM })) } });
  }
  const history = qnbn.incidents().filter((i) => i.durationH);
  if (history.length) {
    const avg = (f) => Math.round((history.reduce((s, i) => s + (f(i) ?? 0), 0) / history.length) * 10) / 10;
    items.push({ id: "history", source: "Microsoft Fabric · NetIncidents (90 days)", title: `${history.length} major incidents in 90 days: ${avg((i) => i.durationH)} h to restore on average, ${qar(avg((i) => i.creditsQar))} credits each`, figures: { incidents: history.length, avgHours: avg((i) => i.durationH), avgCreditsQar: avg((i) => i.creditsQar), recoveredQar: history.reduce((s, i) => s + (i.recoveryQar ?? 0), 0), byCause: Object.entries(history.reduce((m, i) => ({ ...m, [CAUSES[i.cause] ?? i.cause]: (m[CAUSES[i.cause] ?? i.cause] ?? 0) + 1 }), {})).map(([cause, n]) => ({ cause, n })) } });
  }
  const crews = qnbn.jobs({ days: 1 });
  const busy = new Set(crews.filter((j) => j.status !== "done").map((j) => j.crew));
  items.push({ id: "crews", source: "QNBN field jobs", title: `${busy.size} crews on jobs now; Gulf FiberWorks splicing crews ${busy.has("Gulf FiberWorks splicing crew A") && busy.has("Gulf FiberWorks splicing crew B") ? "both busy" : "available"}`, figures: { busyCrews: [...busy].slice(0, 8), jobsToday: crews.length } });
  items.push({ id: "qos", source: "QNBN operations · CRA rules", title: `R6 repair compliance this quarter ${o.qos.r6.value == null ? "n/a" : `${(o.qos.r6.value * 100).toFixed(1)}%`} (target 90% under 24 working hours, 99% under 48); ${o.tickets.open} open tickets, ${o.tickets.breachingSoon} close to their deadline`, figures: { r6: o.qos.r6.value, r6Within48: o.qos.r6.value2, faults: o.qos.r6.faults, creditsQuarterQar: o.qos.contractual.creditsQar, openTickets: o.tickets.open, breachingSoon: o.tickets.breachingSoon } });
  for (const l of learning.relevant(`${subject?.title ?? ""} ${down.join(" ")} fibre cut incident`, 3)) items.push({ id: `lesson-${l.id}`, source: "Learning (approved lesson)", title: l.text, figures: { lesson: l.id, from: l.evidence ?? null } });
  return { items, impact, down };
}

function hotelEvidence(subject) {
  const items = [];
  const v = facility.view(false);
  const open = v.insights.filter((d) => d.state !== "resolved");
  const focus = subject?.assetId ? open.filter((d) => d.assetId === subject.assetId) : open.slice(0, 4);
  for (const d of focus.slice(0, 4)) items.push({ id: `det-${d.id ?? d.assetId}`, source: "Building sensors (IoT)", title: `${d.title} (${d.severity})`, figures: { asset: d.assetId, prediction: d.prediction, recommendation: d.recommendation, atStakeQar: d.valueQar, confidence: d.confidence } });
  items.push({ id: "energy", source: "Building sensors (IoT)", title: `Building at ${v.clock}: ${v.summary.open} open warnings, ${qar(v.summary.atStakeQar)} at stake; occupancy ${v.occupancy ?? "n/a"}%`, figures: { ...v.summary, occupancyPct: v.occupancy, weather: v.weather } });
  for (const l of learning.relevant(subject?.title ?? "", 3)) items.push({ id: `lesson-${l.id}`, source: "Learning (approved lesson)", title: l.text, figures: { lesson: l.id } });
  return { items, impact: null, down: [] };
}

// ---------------- the options' numbers ----------------

/** Telecom: the credits and SLA breaches each option leads to, from the cut's own impact and the SLA deadlines. */
function score(option, ctx) {
  const m = option.metrics;
  if (ctx.impact) {
    m.creditsQar = creditsAt(ctx.impact.creditsIfRestoredIn, m.restoreHours);
    const deadlines = ctx.impact.serviceIds.map((id) => qnbn.service(id)).filter(Boolean).map((s) => SLA_PROFILES[s.sla]?.frtHours ?? 24);
    m.slaBreaches = deadlines.filter((h) => h < m.restoreHours).length;
  }
  m.totalQar = Math.round((m.costQar ?? 0) + (m.creditsQar ?? 0) + (m.risk ?? 0.2) * ((ctx.impact?.mrcAffectedQar ?? 50_000) * 0.1));
  return option;
}

function fallbackOptions(ctx) {
  const telecom = Boolean(ctx.impact);
  const base = telecom
    ? [
        { title: "Repair in place with our own crew", summary: "QNBN's nearest field team excavates, splices and tests the cut section; clients on diverse routes stay up.", actions: ["Dispatch the nearest QNBN field team", "Excavate and splice the cut section", "OTDR test and hand back", "Hourly updates to every client hit"], metrics: { restoreHours: 9, costQar: 18_000, risk: 0.35 }, customerImpact: "Unprotected clients wait the full repair", needs: ["QNBN field team"] },
        { title: "Contractor splicing now, critical circuits patched first", summary: "Gulf FiberWorks' crew splices the critical government and health fibres first through a temporary closure while the full repair follows.", actions: ["Ask Gulf FiberWorks for its nearest crew (A2A)", "Ashghal emergency excavation permit (A2A)", "Splice critical fibres first, then the rest", "Proactive notice to critical clients and the CRA"], metrics: { restoreHours: 5, costQar: 42_000, risk: 0.25 }, customerImpact: "Critical clients back in about 3 hours", needs: ["Gulf FiberWorks", "Ashghal"] },
        { title: "Emergency overland bypass cable", summary: "Lay a temporary overland cable around the cut and move every service onto it, then repair the duct at leisure.", actions: ["Mobilise civil contractor and bypass drum", "Lay and splice the bypass", "Move all services, then repair the duct"], metrics: { restoreHours: 4, costQar: 95_000, risk: 0.45 }, customerImpact: "Everyone back fastest, with a fragile temporary path", needs: ["Al Waab Civil Contracting", "Gulf FiberWorks"] },
      ]
    : [
        { title: "Fix it now", summary: "Act immediately with the on-site team and the contractor.", actions: ["Call the contractor", "Isolate the asset", "Repair and test"], metrics: { restoreHours: 4, costQar: 12_000, risk: 0.2 }, customerImpact: "Short disruption now", needs: ["Contractor"] },
        { title: "Run on standby and fix tonight", summary: "Keep the asset running on standby equipment and repair in the quiet hours.", actions: ["Switch to standby", "Monitor every 15 minutes", "Repair after midnight"], metrics: { restoreHours: 12, costQar: 7_000, risk: 0.35 }, customerImpact: "No disruption, some risk", needs: [] },
        { title: "Replace it", summary: "Order a replacement and swap it in.", actions: ["Raise a purchase order", "Install and commission"], metrics: { restoreHours: 30, costQar: 60_000, risk: 0.15 }, customerImpact: "Longest, most durable", needs: ["Supplier"] },
      ];
  return base.map((o, i) => ({ id: LETTERS[i], reversible: true, ...o }));
}

function fallbackPanel(options) {
  const by = (f) => options.slice().sort((a, b) => f(a) - f(b))[0];
  const picks = { Operations: by((o) => o.metrics.restoreHours), Finance: by((o) => o.metrics.totalQar), Customer: by((o) => (o.metrics.slaBreaches ?? o.metrics.restoreHours)), "Risk & compliance": by((o) => o.metrics.risk) };
  return panel().map((p) => ({ agent: p.agent, name: p.name, lens: p.lens, vote: picks[p.lens].id, confidence: 0.6, argument: `From the ${p.lens.toLowerCase()} side, option ${picks[p.lens].id} is best: ${picks[p.lens].title.toLowerCase()}.`, concern: null }));
}

// ---------------- the room ----------------

class DecisionRoom extends EventEmitter {
  #sessions = [];
  #write = writeQueue(FILE, "decision-room");

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) this.#sessions = data.sessions ?? [];
    for (const s of this.#sessions) if (["convening", "deliberating"].includes(s.status)) Object.assign(s, { status: "failed", error: "Interrupted by a restart: convene it again" });
    // A major fibre cut convenes the room on its own (Telecommunications).
    qnbn.on?.("incident", (e) => {
      if (e.type !== "opened" || industry.active().id !== "telecom" || !config.chat.endpoint) return;
      if (this.#sessions.some((s) => s.subject?.incident === e.incident.id)) return;
      this.convene({ topic: `${e.incident.id}: ${e.incident.title}. How do we restore service, and in what order?`, subject: { incident: e.incident.id, twinId: e.incident.twinId ?? null, title: e.incident.title, segments: [e.incident.segment].filter(Boolean) }, by: { name: "AI Orchestrator (auto)", id: "system" }, auto: true }).catch((error) => console.warn("[decisions] could not convene:", error.message));
    });
  }

  #save() {
    this.#sessions = this.#sessions.slice(0, MAX_SESSIONS);
    return this.#write(JSON.stringify({ version: 1, sessions: this.#sessions }, null, 1));
  }

  #changed(s) {
    s.updatedAt = nowIso();
    this.#save();
    this.emit("session", { id: s.id, status: s.status, stage: s.stage });
  }

  /** The active edition's decisions (each edition keeps its own), with the incident a decision is about. */
  list() {
    const edition = industry.active().id;
    return this.#sessions.filter((s) => s.edition === edition).map((s) => ({ id: s.id, title: s.title, status: s.status, stage: s.stage, auto: s.auto, createdAt: s.createdAt, by: s.by?.name ?? null, decision: s.decision ? { option: s.decision.option, by: s.decision.by.name } : null, recommendation: s.recommendation?.option ?? null, confidence: s.recommendation?.confidence ?? null, incident: s.subject?.incident ?? null, twinId: s.subject?.twinId ?? null, edition: s.edition }));
  }

  /** Decisions the panel has prepared that wait for a person (the AI Orchestrator's brief puts them first). */
  waiting() {
    return this.list().filter((s) => s.status === "ready" && !s.decision);
  }

  get(id) {
    const s = this.#sessions.find((x) => x.id === id);
    if (!s) throw fail("Decision not found", 404);
    return s;
  }

  /** Opens a session and deliberates in the background: evidence, options, the panel's debate, the recommendation. */
  async convene({ topic, subject = null, by, auto = false }) {
    const question = clip(topic, 400);
    if (question.length < 8) throw fail("Say what has to be decided", 400);
    if (!config.chat.endpoint || !config.chat.deployment) throw fail("The AI model is not configured (CHAT_DEPLOYMENT)", 503);
    if (this.#sessions.filter((s) => ["convening", "deliberating"].includes(s.status)).length >= 3) throw fail("Three decisions are being prepared already: try again in a minute", 429);
    const s = { id: newId("DR"), title: clip(subject?.title ?? question, 100), question, subject, edition: industry.active().id, auto, status: "convening", stage: "evidence", by: { name: by?.name ?? "a person", id: by?.id ?? null }, createdAt: nowIso(), clock: hotelClock.hhmm(), updatedAt: nowIso(), evidence: [], options: [], stances: [], rebuttals: [], recommendation: null, decision: null, timeline: [{ at: nowIso(), text: auto ? "Convened automatically for a major incident" : `Convened by ${by?.name ?? "a person"}` }] };
    this.#sessions.unshift(s);
    this.#changed(s);
    this.#deliberate(s).catch((error) => {
      Object.assign(s, { status: "failed", error: clip(error.message, 200) });
      this.#changed(s);
      console.warn("[decisions]", error.message);
    });
    return s;
  }

  async #deliberate(s) {
    const telecom = s.edition === "telecom";
    const ev = telecom ? telecomEvidence(s.subject) : hotelEvidence(s.subject);
    s.evidence = ev.items;
    s.timeline.push({ at: nowIso(), text: `Evidence gathered from ${new Set(ev.items.map((e) => e.source.split(" · ")[0])).size} sources` });
    s.stage = "options";
    s.status = "deliberating";
    this.#changed(s);
    const ctx = { impact: ev.impact };
    const evidenceText = JSON.stringify(ev.items.map((e) => ({ source: e.source, finding: e.title, figures: e.figures }))).slice(0, 9000);
    // 1. The options, with their time, cost and risk (the money then recomputed from the SLA rules).
    let options;
    try {
      const reply = await chatJson(
        [
          { role: "system", content: `You are the decision analyst of ${config.hotel.name}'s AI workforce (${telecom ? "Qatar's national fibre network operator" : config.hotel.description ?? "a hotel in Doha"}). Lay out three distinct, realistic options for the decision, using ONLY the evidence. For each: what is done (3-5 short actions, naming the partners or people needed), ${telecom ? "restoreHours (hours until the services hit are back)" : "restoreHours (hours until the problem is solved)"}, costQar (ONLY the direct cost of doing the work in QAR: crews, contractor call-outs, materials, permits, overtime; never service credits or penalties, which the system computes itself from the SLA rules), risk (a probability between 0.05 and 0.8 that the option fails or makes things worse) and customerImpact (one short phrase) and reversible (true/false).${telecom ? " Typical direct costs: a QNBN crew QAR 6,000-15,000; a contractor emergency splice QAR 20,000-60,000; an overland bypass QAR 60,000-150,000." : ""} Make the options genuinely different (speed vs cost vs risk). Return JSON only: {"options": [{"title": "...", "summary": "1-2 sentences", "actions": ["..."], "needs": ["partners or people"], "restoreHours": n, "costQar": n, "risk": n, "customerImpact": "...", "reversible": true}]}` },
          { role: "user", content: `Decision: ${s.question}\nEvidence: ${evidenceText}` },
        ],
        { maxTokens: 3500, timeoutMs: 60_000 },
      );
      options = (reply?.options ?? []).slice(0, 4).map((o, i) => ({ id: LETTERS[i], title: clip(String(o.title ?? "").replace(/^\s*(?:option\s*)?[A-D1-9][.):-]\s*/i, ""), 90), summary: clip(o.summary, 300), actions: (o.actions ?? []).slice(0, 6).map((a) => clip(a, 120)), needs: (o.needs ?? []).slice(0, 5).map((a) => clip(a, 60)), customerImpact: clip(o.customerImpact, 120), reversible: o.reversible !== false, metrics: { restoreHours: num(o.restoreHours, 0.5, 240, 8), costQar: Math.round(num(o.costQar, 0, 5_000_000, 20_000)), risk: num(Number(o.risk) > 1 ? Number(o.risk) / 100 : o.risk, 0.03, 0.9, 0.3) } }));
      if (options.length < 2) throw new Error("fewer than two options");
    } catch (error) {
      console.warn("[decisions] options from the playbook:", error.message);
      options = fallbackOptions(ctx);
      s.timeline.push({ at: nowIso(), text: "The AI analyst did not answer: the playbook's options are used" });
    }
    s.options = options.map((o) => score(o, ctx));
    s.stage = "debate";
    s.timeline.push({ at: nowIso(), text: `${s.options.length} options costed${ctx.impact ? " (credits and SLA breaches from the SLA rules)" : ""}` });
    this.#changed(s);
    // 2. The panel: each agent votes from its lens, then answers the strongest argument against it.
    const members = panel();
    try {
      const reply = await chatJson(
        [
          { role: "system", content: `You run a decision panel of AI agents at ${config.hotel.name}. Each panelist argues from one lens:\n${members.map((m) => `- ${m.agent} (${m.name}, ${m.title}): ${m.lens}: ${m.focus}`).join("\n")}\nUse ONLY the evidence and the options' numbers. Each panelist votes for one option with a confidence (0-1), a two-sentence argument citing numbers, and a concern. The lenses genuinely differ: do not all agree unless one option is clearly best on every lens. Then two rebuttals: panelists who disagree answer each other in one sentence each. In "agent", "to" and every key use exactly these keys: ${members.map((m) => m.agent).join(", ")}. Then the panel's recommendation: the option, a confidence (0-1), the rationale in 2 sentences and what would change the recommendation. Return JSON only: {"stances": [{"agent": "key", "vote": "A", "confidence": 0.8, "argument": "...", "concern": "..."}], "rebuttals": [{"agent": "key", "to": "key", "text": "..."}], "recommendation": {"option": "B", "confidence": 0.7, "rationale": "...", "wouldChangeIf": "..."}}` },
          { role: "user", content: `Decision: ${s.question}\nEvidence: ${evidenceText.slice(0, 6000)}\nOptions: ${JSON.stringify(s.options.map((o) => ({ id: o.id, title: o.title, summary: o.summary, actions: o.actions, metrics: o.metrics, customerImpact: o.customerImpact, reversible: o.reversible })))}` },
        ],
        { maxTokens: 3500, timeoutMs: 60_000 },
      );
      const ids = new Set(s.options.map((o) => o.id));
      // The model may name a panelist by key, name or title: each stance goes to its panelist, else by its order.
      const keyOf = (v) => {
        const t = String(v ?? "").toLowerCase();
        return members.find((m) => t === m.agent || t.includes(m.agent) || t.includes(m.name.toLowerCase()) || t.includes(m.lens.toLowerCase()))?.agent ?? null;
      };
      const raw = Array.isArray(reply?.stances) ? reply.stances : [];
      s.stances = members.map((m, i) => {
        const x = raw.find((y) => keyOf(y.agent ?? y.name ?? y.lens) === m.agent) ?? raw[i] ?? {};
        const vote = String(x.vote ?? x.option ?? "").trim().toUpperCase().slice(0, 1);
        return { agent: m.agent, name: m.name, title: m.title, lens: m.lens, vote: ids.has(vote) ? vote : s.options[0].id, confidence: num(x.confidence, 0, 1, 0.6), argument: clip(x.argument ?? x.reason ?? x.text, 320), concern: clip(x.concern, 200) || null };
      });
      s.rebuttals = (Array.isArray(reply?.rebuttals) ? reply.rebuttals : [])
        .slice(0, 4)
        .map((r) => ({ agent: keyOf(r.agent ?? r.from ?? r.name), to: keyOf(r.to), text: clip(r.text ?? r.reply, 240) }))
        .filter((r) => r.agent && r.text)
        .map((r) => ({ ...r, name: AGENTS[r.agent]?.name ?? r.agent, toName: r.to ? (AGENTS[r.to]?.name ?? r.to) : null }));
      const rec = reply?.recommendation ?? {};
      s.recommendation = { option: ids.has(rec.option) ? rec.option : null, confidence: num(rec.confidence, 0, 1, 0.6), rationale: clip(rec.rationale, 400), wouldChangeIf: clip(rec.wouldChangeIf, 240) || null };
    } catch (error) {
      console.warn("[decisions] panel from the lenses:", error.message);
      s.stances = fallbackPanel(s.options);
      s.rebuttals = [];
      s.recommendation = { option: null, confidence: 0.55, rationale: "The panel's votes, weighted by confidence.", wouldChangeIf: null };
      s.timeline.push({ at: nowIso(), text: "The AI panel did not answer: each lens voted on the numbers" });
    }
    // The votes, weighted by confidence; the recommendation stands unless no option has a vote.
    const tally = Object.fromEntries(s.options.map((o) => [o.id, 0]));
    for (const st of s.stances) tally[st.vote] = (tally[st.vote] ?? 0) + st.confidence;
    s.tally = tally;
    if (!s.recommendation.option) s.recommendation.option = Object.entries(tally).sort((a, b) => b[1] - a[1])[0][0];
    s.stage = "ready";
    s.status = "ready";
    s.timeline.push({ at: nowIso(), text: `The panel recommends option ${s.recommendation.option} (${Math.round(s.recommendation.confidence * 100)}% confident)` });
    this.#changed(s);
  }

  /** What-if: the options' numbers again with another restoration time for one option (the SLA math reruns). */
  whatIf(id, { option, restoreHours }) {
    const s = this.get(id);
    const o = s.options.find((x) => x.id === option);
    if (!o) throw fail("No such option", 400);
    const ctx = { impact: s.edition === "telecom" ? qnbn.impactOf(s.subject?.segments?.length ? s.subject.segments : (networkTwin.downSegments?.() ?? [])) : null };
    if (ctx.impact && !ctx.impact.serviceIds.length) ctx.impact = null;
    const copy = score({ ...o, metrics: { ...o.metrics, restoreHours: num(restoreHours, 0.5, 240, o.metrics.restoreHours) } }, ctx);
    return { option: o.id, before: o.metrics, after: copy.metrics };
  }

  /**
   * A person decides: they need "Approve and reject" and an approval limit that covers the option's cost. The decision
   * becomes the brief of a plan in the AI Orchestrator (a conversation of theirs), which they confirm there.
   */
  async decide(id, { option, note = "" }, identity) {
    const s = this.get(id);
    if (s.status !== "ready") throw fail(s.decision ? "This has been decided already" : "The room is still deliberating", 409);
    const o = s.options.find((x) => x.id === option);
    if (!o) throw fail("Choose one of the options", 400);
    const eff = access.effective(identity);
    if (!eff.permissions.has("missions.approve")) throw fail("Deciding needs the “Approve and reject” permission, which is not in your roles", 403);
    if (eff.approvalLimit != null && (o.metrics.costQar ?? 0) > eff.approvalLimit) throw fail(`Option ${o.id} costs ${qar(o.metrics.costQar)}, above your approval limit of ${qar(eff.approvalLimit)}: someone with a higher limit decides`, 403);
    const followed = o.id === s.recommendation?.option;
    s.decision = { option: o.id, title: o.title, by: { name: identity.name, upn: identity.upn ?? null }, at: nowIso(), clock: hotelClock.hhmm(), note: clip(note, 300) || null, followedRecommendation: followed, threadId: null };
    s.status = "decided";
    s.timeline.push({ at: nowIso(), text: `${identity.name} chose option ${o.id}${followed ? " (the panel's recommendation)" : " (against the panel's recommendation)"}` });
    this.#changed(s);
    // The AI Orchestrator plans the chosen option with the person (nothing runs before they confirm the plan there).
    try {
      const thread = orchestrator.create(identity);
      s.decision.threadId = thread.id;
      this.#changed(s);
      const text = `Decision ${s.id} (${s.title}): we chose option ${o.id}, “${o.title}”. ${o.summary} Actions: ${o.actions.join("; ")}.${o.needs?.length ? ` Partners and people: ${o.needs.join(", ")}.` : ""} Target: back in ${o.metrics.restoreHours} h, cost about ${qar(o.metrics.costQar)}.${s.decision.note ? ` Note from ${identity.name}: ${s.decision.note}` : ""} Plan it now with the right agents, partners (use partner steps for other organisations' agents) and approvals, then propose the plan.`;
      orchestrator.say(thread.id, identity, { text }).catch((error) => console.warn("[decisions] the orchestrator could not plan it:", error.message));
    } catch (error) {
      console.warn("[decisions] no plan conversation:", error.message);
    }
    return s;
  }

  async reset() {
    this.#sessions = [];
    await this.#save();
    this.emit("session", null);
  }
}

export const decisionRoom = new DecisionRoom();
export { creditsAt };
