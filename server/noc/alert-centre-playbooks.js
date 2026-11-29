// The AI workforce's triage of a NOC alert (playbook noc.alert-triage, found by the NOC registry): the NOC agent (Yousef,
// key operations, or the agent an alert is handed to) reads the alert and what the tool said, works out the impact from
// the network twin (the circuits and clients on the resource, its cable or its site), correlates the related alerts,
// finds the runbook that matches and recommends the next step to the on-call engineer. The result lands on the alert
// (alert.agent and its timeline); with an AI model the agent writes it from the same facts, otherwise the rules do.
// Critical and major alerts' triage runs as a mission (Admin › NOC & alerts), so the agent's work shows in the AI
// workforce. When the alert's escalation policy says so, the agent then assigns the on-call engineer and acknowledges it.
import { config } from "../config.js";
import { AGENTS } from "../personas.js";
import { NETWORK, networkTwin } from "../network-twin.js";
import { alertCentre, isActive } from "./alert-centre.js";
import { alertEscalation } from "./alert-escalation.js";
import { alertSetting, SEVERITY_LABEL } from "./alert-settings.js";
import { shifts } from "./shifts.js";

const H = 3_600_000;
const SEGMENT = new Map(NETWORK.segments.map((s) => [s.id.toUpperCase(), s]));
const SITE = new Map(NETWORK.sites.map((s) => [s.id.toUpperCase(), s]));
const SITE_BY_NAME = new Map(NETWORK.sites.map((s) => [s.name.toLowerCase(), s]));
const CLOSURE = new Map(NETWORK.closures.map((c) => [c.id.toUpperCase(), c]));
const RANK = { critical: 0, high: 1, standard: 2 };
const CAUSE = { cut: "A fibre cut", degrade: "A degrading fibre (a stressed splice or a crushed duct)", dig: "Digging next to the cable", water: "Water in a splice closure", power: "The site on batteries (mains and generator failed)" };
// How many triage missions and AI narratives started in the last hour (an alert storm triages the rest on the alert only).
const missionTimes = [];
const aiTimes = [];
const AI_PER_HOUR = 30;

const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const fail = (status, message) => Object.assign(new Error(message), { status });
const lower = (v) => String(v ?? "").trim().toLowerCase();
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const listText = (parts) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const within = (times, ms, now) => {
  while (times.length && now - times[0] > ms) times.shift();
  return times.length;
};
const agentOf = (key) => (AGENTS[key] ? key : "operations");
const nameOf = (key) => AGENTS[agentOf(key)]?.name ?? "The NOC agent";

/** Where an alert's resource is on the network twin: its cable, its site, its splice closure. */
export function placeOf(alert) {
  const r = alert?.resource ?? {};
  const name = String(r.name ?? "").toUpperCase();
  const closure = CLOSURE.get(name) ?? null;
  const segment = SEGMENT.get(String(r.segment ?? "").toUpperCase()) ?? SEGMENT.get(name) ?? (closure ? SEGMENT.get(closure.segment.toUpperCase()) : null) ?? null;
  const site = SITE.get(name) ?? SITE_BY_NAME.get(lower(r.name)) ?? SITE_BY_NAME.get(lower(r.site)) ?? SITE.get(String(r.site ?? "").toUpperCase()) ?? null;
  return { segment, site, closure };
}

/** The circuits and clients a place carries: a cable's (primary and protection), else every cable of a site. */
export function impactOf(place) {
  let circuits = [];
  if (place.segment) circuits = NETWORK.circuits.filter((c) => c.path.includes(place.segment.id) || c.protection?.includes(place.segment.id)).map((c) => ({ ...c, role: c.path.includes(place.segment.id) ? "primary" : "protection" }));
  else if (place.site) {
    const cables = new Set(NETWORK.segments.filter((s) => s.from === place.site.id || s.to === place.site.id).map((s) => s.id));
    circuits = NETWORK.circuits.filter((c) => c.path.some((p) => cables.has(p))).map((c) => ({ ...c, role: "primary" }));
  }
  circuits.sort((a, b) => (RANK[a.criticality] ?? 3) - (RANK[b.criticality] ?? 3) || a.id.localeCompare(b.id));
  const primary = circuits.filter((c) => c.role === "primary");
  return {
    circuits: primary.length,
    protectionOnly: circuits.length - primary.length,
    clients: [...new Set(primary.map((c) => c.client))],
    critical: primary.filter((c) => c.criticality === "critical").map((c) => c.id),
    unprotected: primary.filter((c) => !c.protection?.length).map((c) => c.id),
    monthlyQar: primary.reduce((s, c) => s + (c.monthlyQar ?? 0), 0),
    list: primary.slice(0, 12).map((c) => ({ id: c.id, client: c.client, type: c.type, criticality: c.criticality, protected: Boolean(c.protection?.length) })),
  };
}

/** The runbook of the edition that matches an alert's words (server/network-alarms.js), or null. */
async function runbookOf(alert) {
  try {
    const { networkAlarms } = await import("../network-alarms.js");
    const found = networkAlarms.match(`${alert.title}\n${alert.description ?? ""}`);
    return found ? { id: found.scenario.id, name: found.scenario.name, lead: AGENTS[found.scenario.leadAgent]?.name ?? null, words: found.hits.slice(0, 5) } : null;
  } catch {
    return null;
  }
}

/**
 * The facts of a triage: the alert, its place and impact on the twin (and the twin's state there), the related alerts,
 * the runbook, the mission already on it and who is on call. `runbook`: false skips the runbook (tests), an object uses it.
 */
export async function triageFacts(alert, { runbook = undefined, twin = networkTwin, now = Date.now() } = {}) {
  const place = placeOf(alert);
  const impact = impactOf(place);
  let state = null;
  try {
    const entity = twin?.entity?.(place.closure?.id ?? place.segment?.id ?? place.site?.id ?? "");
    if (entity) state = { status: entity.status ?? "ok", incidents: (entity.incidents ?? []).filter((i) => i.status !== "resolved").map((i) => ({ id: i.id, kind: i.kind, title: i.title, km: i.km ?? null, missionId: i.missionId ?? null })) };
  } catch {
    state = null;
  }
  const related = alertCentre
    .related(alert, { limit: 20 })
    .filter((x) => isActive(x) || now - Date.parse(x.createdAt) <= 6 * H)
    .slice(0, 10)
    .map((x) => ({ id: x.id, title: x.title, severity: x.severity, status: x.status, source: x.source?.name ?? null, createdAt: x.createdAt }));
  let onCall = null;
  try {
    onCall = shifts.onCallSummary(now);
  } catch {
    onCall = null;
  }
  return {
    alert: { id: alert.id, title: alert.title, severity: alert.severity, status: alert.status, source: alert.source?.name ?? null, resource: alert.resource ?? null, service: alert.service ?? null, count: alert.count ?? 1, raisedAt: alert.createdAt, description: clip(alert.description, 600), tags: alert.tags ?? [] },
    place: { segment: place.segment ? { id: place.segment.id, name: place.segment.name, tier: place.segment.tier, fibres: place.segment.fibres } : null, site: place.site ? { id: place.site.id, name: place.site.name } : null, closure: place.closure ? { id: place.closure.id, manhole: place.closure.manhole, km: place.closure.km } : null },
    twin: state,
    impact,
    related,
    runbook: runbook === false ? null : runbook && typeof runbook === "object" ? runbook : await runbookOf(alert),
    mission: alert.links?.missionId ?? null,
    onCall,
  };
}

/** The triage written by the rules: impact, related alerts, runbook, the likely cause and the recommendation. */
export function rulesTriage(f) {
  const a = f.alert;
  const where = f.place.segment ? `${f.place.segment.id} (${f.place.segment.name})` : f.place.closure ? `splice closure ${f.place.closure.id}` : f.place.site ? f.place.site.name : a.resource?.name || "the resource";
  const engineer = f.onCall?.engineers?.[0] ?? "The on-call engineer";
  const i = f.impact;
  const incident = f.twin?.incidents?.[0] ?? null;
  const impactText = i.circuits
    ? `${plural(i.circuits, "circuit")} for ${plural(i.clients.length, "client")} ride ${where}${i.critical.length ? `, ${i.critical.length} critical (${listText(i.critical.slice(0, 3))})` : ""}${i.unprotected.length ? `; ${plural(i.unprotected.length, "circuit")} without a diverse route` : "; every one has a diverse route"}.${f.twin?.status && f.twin.status !== "ok" ? ` The network twin shows it ${f.twin.status.replace("_", " ")}.` : f.twin ? " The network twin shows no fault there now." : ""}`
    : f.place.segment || f.place.site || f.place.closure
      ? `No client circuit rides ${where} on the network twin.`
      : `${a.resource?.name ?? "The resource"} is not on the network twin, so its client impact is not known from the records.`;
  const live = f.related.filter((r) => !["resolved", "closed"].includes(r.status));
  const relatedText = live.length ? `${plural(live.length, "related alert")} on the same resource, cable or site: ${live.slice(0, 4).map((r) => `${r.id} (${SEVERITY_LABEL[r.severity] ?? r.severity}, ${r.title})`).join("; ")}.` : "No related alert is open on the same resource, cable or site.";
  const runbookText = f.runbook ? `The runbook “${f.runbook.name}” matches${f.runbook.lead ? ` (${f.runbook.lead} leads it)` : ""}.` : "No runbook of the edition matches its words.";
  const likelyCause = incident ? `${CAUSE[incident.kind] ?? incident.title}${incident.km != null ? ` at ${incident.km} km` : ""} (${incident.id} on the network twin)` : live.length >= 2 ? `One cause behind ${plural(live.length + 1, "alert")} on ${where}` : null;
  let recommendation;
  if (f.mission) recommendation = `Runbook mission ${f.mission} is already handling it: follow it there and acknowledge the alert.`;
  else if (incident?.missionId) recommendation = `The network twin's incident ${incident.id} is in hand (mission ${incident.missionId}): link the alert to it and acknowledge it.`;
  else if (incident?.kind === "cut") recommendation = `Fibre cut on ${where}: dispatch the splicing crew${f.runbook ? ` with the runbook “${f.runbook.name}”` : ""} and tell the ${plural(i.clients.length, "client")} on the cable.`;
  else if (f.runbook) recommendation = `Start the runbook “${f.runbook.name}” and acknowledge the alert.`;
  else if (live.length >= 2) recommendation = `Probably one root cause with ${plural(live.length, "related alert")}: work them together on ${where} (acknowledge them in bulk) and look for the element they share.`;
  else if (["critical", "major"].includes(a.severity) && i.critical.length) recommendation = `${engineer} checks ${a.resource?.name ?? where} now: ${plural(i.critical.length, "critical circuit")} ride it.`;
  else if (["warning", "info"].includes(a.severity) && !i.circuits) recommendation = "No client impact found on the network twin: keep it on watch, and resolve it as a false positive if it clears by itself.";
  else recommendation = `${engineer} checks ${a.resource?.name ?? where} and acknowledges the alert.`;
  const summary = `${SEVERITY_LABEL[a.severity] ?? a.severity} alert on ${a.resource?.name ?? where}${a.resource?.site && !where.includes(a.resource.site) ? ` (${a.resource.site})` : ""}: ${a.title}${a.count > 1 ? `, fired ${a.count} times` : ""}. ${impactText} ${relatedText} ${runbookText} Recommendation: ${recommendation}`;
  return { summary: clip(summary, 1200), recommendation: clip(recommendation, 400), likelyCause, impactText, relatedText, runbookText };
}

/** The triage written by the AI model from the same facts (null without a model, over the hourly limit, or on error). */
async function aiTriage(f, rules, agentKey, now) {
  if (!alertSetting("aiTriage", true) || !config.chat?.endpoint || !config.chat?.deployment) return null;
  if (!["critical", "major"].includes(f.alert.severity) || within(aiTimes, H, now) >= AI_PER_HOUR) return null;
  aiTimes.push(now);
  try {
    const { chatJson } = await import("../azure.js");
    const name = nameOf(agentKey);
    const result = await chatJson(
      [
        {
          role: "system",
          content: `You are ${name}, the NOC incident agent of ${config.hotel.name}, a wholesale fibre network operator. Triage ONE alert for the on-call engineer, using ONLY the JSON facts given (the alert, its place and impact on the network twin, related alerts, the runbook and who is on call) and the rules' draft. Plain, calm and exact. Return JSON only: {"summary": "2 to 3 sentences: what is wrong, the impact on circuits and clients, and what to do", "likelyCause": "one sentence, or \\"Not clear from the facts\\"", "recommendation": "the one next step, one sentence, naming who does it", "confidence": 0-1}. Never invent circuits, clients, people, times or numbers that are not in the facts.`,
        },
        { role: "user", content: JSON.stringify({ facts: f, draft: { summary: rules.summary, recommendation: rules.recommendation } }).slice(0, 14_000) },
      ],
      { maxTokens: 700, timeoutMs: 25_000, workload: "signals" },
    );
    const summary = clip(result?.summary, 1200);
    const recommendation = clip(result?.recommendation, 400);
    if (!summary || !recommendation) return null;
    const confidence = Number(result?.confidence);
    return { summary, recommendation, likelyCause: clip(result?.likelyCause, 300) || rules.likelyCause, confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : null, model: config.chat.deployment };
  } catch (error) {
    console.warn("[noc alerts] the AI triage fell back to the rules:", error.message);
    return null;
  }
}

/** Whether a triage runs as a mission: always when a person asks; otherwise by the setting, at most so many an hour. */
function missionWanted(alert, { auto, mission, now }) {
  if (mission === false) return false;
  if (mission === true || !auto) return true;
  const rule = alertSetting("triageMissions", "major");
  const fits = rule === "all" || (rule === "major" && ["critical", "major"].includes(alert.severity)) || (rule === "critical" && alert.severity === "critical");
  return fits && within(missionTimes, H, now) < alertSetting("missionsPerHour", 20);
}

/**
 * Triages an alert now: `agent` the agent's key (the NOC agent by default), `actor` the person who asked (null: by
 * itself), `asOperator` the route's (the mission starts as that person), `auto` when it started by itself, `mission`
 * true/false to force or skip the mission, `runbook` false to skip the runbook (tests). Returns the alert in full.
 */
export async function triageAlert(id, { agent = "operations", actor = null, asOperator = null, auto = false, mission = null, runbook = undefined, now = Date.now() } = {}) {
  const a = alertCentre.raw(id);
  if (!a) throw fail(404, `There is no alert ${clip(id, 20)}`);
  const key = agentOf(agent);
  const name = nameOf(key);
  const me = { kind: "agent", id: key, name };
  if (a.agent?.triage === "running") return alertCentre.view(a, { full: true });
  alertCentre.setAgent(a.id, { triage: "running", by: name, summary: null }, { text: actor ? `${actor.name} asked ${name} to triage it` : null, actor });
  try {
    const facts = await triageFacts(a, { runbook, now });
    const rules = rulesTriage(facts);
    const ai = await aiTriage(facts, rules, key, now);
    let missionId = null;
    let missionNote = null;
    if (missionWanted(a, { auto, mission, now })) {
      try {
        const { startForContext } = await import("./workforce.js");
        const out = await startForContext({ playbook: "noc.alert-triage", args: { alert: a.id, agent: key }, by: actor?.name ?? null, asOperator });
        missionId = out.missionId ?? null;
        if (!out.existing) missionTimes.push(now);
      } catch (error) {
        missionNote = clip(error.message, 160);
      }
    }
    const recommendation = ai?.recommendation ?? rules.recommendation;
    alertCentre.setAgent(
      a.id,
      {
        triage: "done",
        summary: ai?.summary ?? rules.summary,
        missionId,
        by: name,
        at: new Date().toISOString(),
        recommendation,
        likelyCause: ai?.likelyCause ?? rules.likelyCause ?? null,
        impact: { circuits: facts.impact.circuits, clients: facts.impact.clients.length, critical: facts.impact.critical.length, unprotected: facts.impact.unprotected.length, clientNames: facts.impact.clients.slice(0, 8), twin: facts.twin?.status ?? null, place: facts.place.segment?.id ?? facts.place.closure?.id ?? facts.place.site?.name ?? null },
        runbook: facts.runbook?.name ?? null,
        related: facts.related.filter((r) => !["resolved", "closed"].includes(r.status)).length,
        source: ai ? "ai" : "rules",
        ...(ai?.confidence != null ? { confidence: ai.confidence } : {}),
      },
      { text: `${name} triaged it${ai ? " with AI" : ""}: ${recommendation}${missionId ? ` (mission ${missionId})` : missionNote ? ` (no mission: ${missionNote})` : ""}`, actor: me },
    );
    // What the alert's escalation policy lets the agent do next: give it to the on-call engineer, acknowledge it.
    const now2 = Date.now();
    const policy = a.escalation?.policyId ? alertEscalation.get(a.escalation.policyId) : null;
    if (policy?.assignOnCall && !a.assignee && isActive(a)) {
      const onCall = shifts.onCallAt(now2);
      const engineer = onCall.find((m) => m.role === "engineer") ?? onCall.find((m) => m.role !== "duty-manager") ?? null;
      if (engineer) await alertCentre.assign(a.id, { kind: "person", id: engineer.id }, me).catch((error) => console.warn(`[noc alerts] ${a.id}: the on-call engineer could not be assigned: ${error.message}`));
    }
    if (policy?.agentAck && ["open", "escalated"].includes(a.status)) alertCentre.acknowledge(a.id, me, { note: "after the triage, as the escalation policy says" });
  } catch (error) {
    console.warn(`[noc alerts] ${a.id}: the triage failed: ${error.message}`);
    alertCentre.setAgent(a.id, { triage: "failed", summary: `The triage could not be done: ${clip(error.message, 300)}`, by: name }, { text: `${name} could not triage it: ${clip(error.message, 200)}`, actor: me });
  }
  return alertCentre.view(alertCentre.raw(a.id), { full: true });
}

// ---------- the playbook (found by the NOC registry; the mission documents the agent's work) ----------
function scenarioOf(f, story, ctx = {}, agent = "operations") {
  const resolve = (ref) => (typeof ctx.agentKey === "function" ? (ctx.agentKey(ref) ?? ref) : ref);
  const lead = resolve(agent);
  const a = f.alert;
  const steps = [
    { id: "s1", type: "task", agent: lead, title: clip(`Read ${a.id} and what ${a.source ?? "the tool"} said`, 80), detail: clip(`${SEVERITY_LABEL[a.severity] ?? a.severity} · ${a.title}${a.resource?.name ? ` on ${a.resource.name}` : ""}${a.count > 1 ? ` · fired ${a.count} times` : ""}${a.description ? ` · ${a.description}` : ""}`, 400) },
    { id: "s2", type: "task", agent: lead, title: "Check the impact on the network twin", detail: clip(story.impactText, 400) },
    { id: "s3", type: "task", agent: lead, title: "Correlate the related alerts", detail: clip(story.relatedText, 400) },
    { id: "s4", type: "task", agent: lead, title: "Find the runbook", detail: clip(story.runbookText, 400) },
    { id: "s5", type: "task", agent: lead, title: clip(`Recommend the next step to ${f.onCall?.engineers?.[0] ?? "the on-call engineer"}`, 80), detail: clip(story.recommendation, 400) },
    { id: "send", type: "end", status: "completed", summary: clip(`Triaged ${a.id}: ${story.recommendation}`, 200) },
  ];
  steps.forEach((s, i) => {
    if (s.type !== "end") s.next = steps[i + 1].id;
  });
  return { name: clip(`Triage: ${a.title}`, 80), description: clip(`${nameOf(agent)} triages alert ${a.id} (${a.source ?? "a monitoring tool"}): the impact on the network twin, the related alerts, the runbook and the next step for the on-call engineer.`, 400), leadAgent: lead, trigger: { type: "manual" }, subject: { type: "none" }, steps };
}

const alertOfArgs = (args = {}) => {
  const a = alertCentre.raw(String(args.alert ?? args.id ?? ""));
  if (!a) throw fail(404, "Choose an alert of the NOC's Alert centre (alert: AL-…)");
  return a;
};

export const playbooks = {
  "noc.alert-triage": {
    label: "Let Yousef triage the alert",
    describe: "Yousef reads the alert and what the monitoring tool said, checks the impact on the network twin (the circuits and clients on the resource), correlates the related alerts, finds the matching runbook and recommends the next step to the on-call engineer",
    service: null,
    area: "noc",
    agents: ["operations"],
    context: (args = {}) => {
      const a = alertOfArgs(args);
      return { kind: "alert", id: a.id, label: clip(`Triage of ${a.id}: ${a.title}`, 120) };
    },
    value: () => ({ revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 0, hoursReturned: 0.4 }),
    build: async (args = {}, ctx = {}) => {
      const a = alertOfArgs(args);
      const facts = await triageFacts(a);
      return scenarioOf(facts, rulesTriage(facts), ctx, agentOf(args.agent));
    },
  },
};
