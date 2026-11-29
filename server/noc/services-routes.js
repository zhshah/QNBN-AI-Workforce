// QNBN's services, delivered end to end by the AI workforce (the Services page). Every service line with what it
// promises, its live KPIs, today's missions and the value they delivered, the stages of its delivery with who acts at each
// (agents, QNBN's people, partners' agents and clients) and its "Run it now" story (server/noc/services-playbooks.js);
// and one line in detail: each stage's typical duration, what the agents take off people's hands (hours returned), its
// recent missions and their outcomes. Built on the service lines (server/noc/services.js) and the AI workforce
// (server/noc/workforce.js); "Run it now" starts the story through POST /api/noc/workforce/start.
import { RATES } from "../mission-value.js";
import { TELECOM } from "../industry-telecom.js";
import { qnbn } from "../qnbn.js";
import { CLIENTS, PRODUCTS } from "../qnbn-data.js";
import { nocPlaybooks } from "./registry.js";
import { allServiceKpis, SERVICE_LINES, serviceLine } from "./services.js";
import { LINE_STORIES, playbooks as STORIES, storyPlan, storyStage } from "./services-playbooks.js";
import { agentCard, missionsFor, todaySummary, valueQar } from "./workforce.js";

const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
const CONTACT = Object.fromEntries(TELECOM.contacts.map((c) => [c.key, c]));
const CLIENT_OF_CONTACT = Object.fromEntries(CLIENTS.filter((c) => c.contact).map((c) => [c.contact, c]));
const QNBN_ORG = /Qatar National Broadband Network/i;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const round = (n, d = 1) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;
const fail = (status, message) => Object.assign(new Error(message), { status });
const uniqueBy = (list, keyOf) => {
  const seen = new Set();
  return list.filter((x) => {
    const k = keyOf(x);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

// ---------- each stage's typical duration and the people's hours the agents take on ----------
/**
 * By the stage's id in server/noc/services.js: how long the stage typically takes, a person's hours on one order when it
 * is done by hand (the calls, emails, chasing and re-keying), and what the agents do of it. A stage the table does not
 * know takes the default.
 */
const STAGE_WORK = {
  intake: ["Same day", 1.5, "log the request and check the site against the network records"],
  request: ["Same day", 1, "log the request against the central office"],
  enquiry: ["1–5 working days", 3, "answer the enquiry and check feasibility on the network twin"],
  brief: ["About a week", 4, "turn the site owner's needs into the network brief"],
  plan: ["1–2 working days", 3, "confirm the batch, the sites and the terms"],
  demand: ["Every month", 6, "rank the areas by demand and the cost to pass each home"],
  design: ["1–2 working days", 6, "design the route and the diverse route and check the spare fibres"],
  backhaul: ["2 working days", 5, "design protected routes that share no cable or duct"],
  quote: ["Same day", 2.5, "price it from the approved tariff and write the quote"],
  survey: ["1–2 working days", 2, "book the survey and brief the engineer"],
  permits: ["5–10 working days", 5, "file the permits with Ashghal's agent and chase them"],
  approvals: ["1–3 weeks", 6, "agree the wayleaves, shutdown windows and permits"],
  build: ["5–15 working days", 6, "book the crews, track their arrival and keep the site safe"],
  install: ["2–3 working days", 3, "book the installation and record the new connection"],
  space: ["1 working day", 2, "read the headroom in space, power and cooling"],
  accept: ["Half a day", 3, "check every OTDR trace against the acceptance limits"],
  connect: ["1–2 days a building", 3, "check the traces and hand each building over"],
  handover: ["Same day", 2, "issue the certificate, update the records and tell the client"],
  activate: ["Same day", 1, "take the operators' orders and start billing"],
  access: ["2 working days' notice", 1.5, "book the escorted visit and keep the access log"],
  billing: ["Every month", 1.5, "bill at the 27th cut-off and answer queries"],
  assure: ["24/7, within the SLA", 4, "locate the fault, dispatch the field team and update the client"],
  operate: ["24/7", 4, "watch the network and send the same facts to everyone at once"],
  facility: ["24/7", 3, "call the maintenance contractor and tell every client"],
  subsea: ["Hours, by reroute", 4, "reroute the backhaul and keep the clients informed"],
  works: ["10 working days' notice", 3, "agree the window with every party and send the notices"],
  review: ["Every month", 4, "prepare the review: availability, incidents, late orders, credits"],
  renew: ["Every year", 2, "watch the renewal dates and prepare the review"],
};
const DEFAULT_WORK = ["1 working day", 3, "do the stage's routine work"];

/** The agents' share of QNBN's own work in a stage: most of it, less where QNBN's people act too. */
function agentShare(actors) {
  const agents = actors.filter((a) => a.kind === "agent").length;
  const people = actors.filter((a) => a.kind === "person").length;
  if (!agents) return 0;
  if (!people) return 0.85;
  return Math.min(0.9, Math.max(0.35, 0.85 * (agents / (agents + people)) + 0.1));
}

const DECIDES = /approv|signs? (it )?off|decid|confirms?\b/i;

/** A stage's actor as the page shows it: an agent with its face, a person with their role, a partner, a client. */
function actorOf(a, stage) {
  if (a.kind === "agent") {
    const card = agentCard(a.ref) ?? { key: a.ref, name: a.name, title: "AI agent", role: "AI agent", portrait: null };
    return { kind: "agent", ref: a.ref, key: card.key, name: card.name, title: card.title, role: card.role, portrait: card.portrait };
  }
  if (a.kind === "person") return { kind: "person", ref: a.ref, name: a.name, role: a.role ?? null, org: a.org ?? null, decides: DECIDES.test(stage.what ?? "") };
  if (a.kind === "partner") return { kind: "partner", ref: a.ref, name: a.name, org: a.org ?? null };
  const client = CLIENT[a.ref];
  return { kind: "customer", ref: a.ref, name: client?.short ?? a.name, org: client?.name ?? null };
}

/** A line's stages with who acts, the typical duration and the hours the agents return on one order. */
function stagesOf(line) {
  return line.stages.map((s) => {
    const [duration, hours, automates] = STAGE_WORK[s.id] ?? DEFAULT_WORK;
    const actors = (s.actors ?? []).map((a) => actorOf(a, s));
    const share = agentShare(s.actors ?? []);
    return { id: s.id, name: s.name, what: s.what, duration, actors, automated: { what: share ? automates : null, share: round(share, 2), hoursManual: hours, hoursReturned: round(hours * share) } };
  });
}

/** Everyone who delivers a line, by kind (an actor once). */
function castOf(stages) {
  const all = stages.flatMap((s) => s.actors);
  const of = (kind) => uniqueBy(all.filter((a) => a.kind === kind), (a) => `${a.ref}|${a.name}`);
  return { agents: of("agent"), people: of("person"), partners: of("partner"), customers: of("customer") };
}

/** A mission in a line's list: what it is, how it stands, who works on it and what it delivered. */
const missionRow = (c) => ({
  id: c.id,
  title: c.title,
  status: c.status,
  statusText: c.statusText,
  outcome: c.outcome,
  startedAt: c.startedAt,
  updatedAt: c.updatedAt,
  lead: c.lead,
  current: c.current,
  progress: c.progress,
  cast: { agents: c.cast.agents, people: c.cast.people.map((p) => p.name), partners: c.cast.partners.map((p) => p.org ?? p.name), customers: c.cast.customers.map((x) => x.org ?? x.name) },
  waiting: c.waiting.length,
  value: c.value,
  valueQar: valueQar(c.value),
  playbook: c.context?.playbook ?? null,
  stage: storyStage(c.context?.playbook, c.current?.title),
});

/** The line's "Run it now" story: its preview from the live records, with the faces of its agents and who else it involves. */
function runOf(lineId, now) {
  const id = LINE_STORIES[lineId];
  const story = id ? STORIES[id] : null;
  if (!story) return null;
  try {
    const p = story.preview({}, { now });
    return { ...p, cast: p.agents.map((key) => agentCard(key)).filter(Boolean), ...storyCast(storyPlan(id, p.args, now)) };
  } catch (error) {
    return { playbook: id, line: lineId, label: story.label, describe: story.describe, args: {}, title: story.label, facts: [], cast: story.agents.map((key) => agentCard(key)).filter(Boolean), people: [], partners: [], customers: [], records: 0, problem: error.message };
  }
}

let partnerActors = null;
/** A partner's agent as the service lines name it (server/noc/services.js), by its A2A id. */
function partnerActor(ref) {
  partnerActors ??= Object.fromEntries(SERVICE_LINES.flatMap((l) => l.stages.flatMap((s) => s.actors ?? [])).filter((a) => a.kind === "partner" && a.ref && /agent$/i.test(a.name)).map((a) => [a.ref, { kind: "partner", ref: a.ref, name: a.name, org: a.org ?? a.name }]));
  return partnerActors[ref] ?? { kind: "partner", ref, name: `${ref} agent`, org: ref };
}

/**
 * Who a story involves besides its agents, from its plan: QNBN's people (the duty NOC manager signs off what needs a
 * person's approval; the people given a task), the partners' agents it asks and the partners' people, the client it
 * tells; and how many CRM records it writes.
 */
function storyCast(plan) {
  const people = [];
  const partners = [];
  const customers = [];
  let records = 0;
  const contact = (key, { told = true } = {}) => {
    if (typeof key !== "string") return;
    // The client is who the story tells; whoever is given a task acts, as QNBN's person or a partner's.
    const client = told ? (key.startsWith("client:") ? CLIENT[key.slice(7)] : CLIENT_OF_CONTACT[key]) : null;
    if (client) return customers.push({ kind: "customer", ref: client.id, name: client.short, org: client.name });
    const c = CONTACT[key];
    if (!c) return;
    if (QNBN_ORG.test(c.organisation ?? "")) people.push({ kind: "person", ref: key, name: c.name, role: c.role ?? null });
    else partners.push({ kind: "partner", ref: key, name: c.name, org: c.organisation ?? null });
  };
  for (const s of plan?.steps ?? []) {
    if (s.type === "approval" && s.signOff) {
      const m = CONTACT.c_noc_manager;
      people.push({ kind: "person", ref: "c_noc_manager", name: m?.name ?? "A designated approver", role: m?.role ?? null, decides: true });
    }
    if (s.type === "partner") partners.push(partnerActor(s.partner));
    if (s.type === "human") contact(s.to, { told: false });
    if (["email", "whatsapp", "sms", "call", "teams"].includes(s.type)) contact(s.to);
    if (["d365", "d365record"].includes(s.type)) records += 1;
  }
  const key = (a) => `${a.ref}|${a.name}`;
  return { people: uniqueBy(people, key), partners: uniqueBy(partners, key), customers: uniqueBy(customers, key), records };
}

/** The other work the line can hand to the AI workforce (other areas' playbooks for it). */
const playbooksOf = (line) =>
  (line.playbooks ?? [])
    .map((id) => nocPlaybooks()[id])
    .filter(Boolean)
    .map((p) => ({ id: p.id, label: p.label, describe: p.describe ?? "", area: p.area ?? null, agents: (p.agents ?? []).map((k) => agentCard(k)).filter(Boolean) }));

const productNames = (line) => line.products.map((p) => ({ id: p, name: PRODUCTS[p]?.name ?? p, tariff: PRODUCTS[p]?.tariff ?? null }));
const clientNames = (line, max = 8) => line.clients.map((id) => CLIENT[id]?.short ?? id).slice(0, max);

/** The value of a set of missions: how many, completed, QAR delivered (and still in flight), hours and days. */
function outcomesOf(cards) {
  const done = cards.filter((c) => c.status === "completed");
  const open = cards.filter((c) => !FINAL.has(c.status));
  const sum = (k) => round(cards.reduce((s, c) => s + (c.value?.[k] ?? 0), 0));
  return { missions: cards.length, running: open.length, completed: done.length, valueQar: done.reduce((s, c) => s + valueQar(c.value), 0), valueInFlightQar: open.reduce((s, c) => s + valueQar(c.value), 0), hoursReturned: sum("hoursReturned"), daysSaved: sum("daysSaved") };
}

function lineSummary(line, { kpis, now }) {
  const today = todaySummary({ now, service: line.id });
  const stages = stagesOf(line);
  const cast = castOf(stages);
  return {
    id: line.id,
    name: line.name,
    short: line.short,
    icon: line.icon ?? null,
    promise: line.promise,
    products: productNames(line),
    clients: { count: kpis?.clients ?? line.clients.length, names: clientNames(line), total: line.clients.length, list: line.clients.slice(0, 10).map((id) => ({ id, short: CLIENT[id]?.short ?? id, name: CLIENT[id]?.name ?? id })) },
    kpis,
    today: { totals: today.totals, value: today.value, valueQar: today.valueQar, notable: today.notable.slice(0, 3), cast: { people: today.cast.people.length, partners: today.cast.partners.length, customers: today.cast.customers.length } },
    recent: missionsFor("service", line.id, { limit: 3 }).map(missionRow),
    stages,
    cast: { agents: cast.agents.map(({ key, name, title, role, portrait }) => ({ key, name, title, role, portrait })), people: cast.people.length, partners: cast.partners.length, customers: cast.customers.length },
    hoursReturnedPerOrder: round(stages.reduce((s, x) => s + x.automated.hoursReturned, 0)),
    run: runOf(line.id, now),
    playbooks: playbooksOf(line),
  };
}

/** Every service line, with the day's totals and everyone who delivers QNBN's services. */
export function servicesOverview({ now = Date.now() } = {}) {
  const kpis = allServiceKpis({ now });
  const today = todaySummary({ now });
  const lines = SERVICE_LINES.map((line) => lineSummary(line, { kpis: kpis[line.id] ?? null, now }));
  const everyone = castOf(lines.flatMap((l) => l.stages));
  const active = today.byAgent.filter((a) => a.running || a.completed);
  const sum = (k) => lines.reduce((s, l) => s + (l.kpis?.[k] ?? 0), 0);
  return {
    at: new Date(now).toISOString(),
    day: today.day ?? null,
    hero: {
      totals: today.totals,
      value: today.value,
      valueQar: today.valueQar,
      valueInFlight: today.valueInFlight ?? null,
      // Who delivers QNBN's services (the operating model), and who acted today.
      cast: { agents: everyone.agents.length, people: everyone.people.length, partners: everyone.partners.length, customers: CLIENTS.length },
      faces: everyone.agents.map(({ key, name, title, role, portrait }) => ({ key, name, title, role, portrait })),
      people: everyone.people.map(({ name, role, org }) => ({ name, role, org })),
      partners: uniqueBy(everyone.partners, (p) => p.org ?? p.name).map(({ name, org }) => ({ name, org })),
      // The clients, the biggest first (their monthly charges).
      clients: qnbn.clients().map((c) => ({ name: c.short, org: c.name })),
      today: { agents: active.length, people: today.cast.people.length, partners: today.cast.partners.length, customers: today.cast.customers.length },
      working: active.slice(0, 6).map((a) => ({ key: a.key, name: a.name, title: a.title, portrait: a.portrait, now: a.now ?? null, missionId: a.missionId ?? null, running: a.running, completed: a.completed })),
      notable: today.notable.slice(0, 4),
      portfolio: { lines: lines.length, clients: CLIENTS.length, activeServices: sum("activeServices"), mrcQar: sum("mrcQar"), ordersInFlight: sum("ordersInFlight"), ordersLate: sum("ordersLate"), atRiskQar: sum("atRiskQar") },
    },
    lines,
  };
}

/** One line end to end: each stage with who acts, how long it takes and what the agents automate; its missions and what they delivered. */
export function serviceDetail(id, { now = Date.now() } = {}) {
  const line = serviceLine(String(id ?? "").trim());
  if (!line) throw fail(404, `QNBN has no service line “${String(id ?? "").slice(0, 40)}”: ${SERVICE_LINES.map((l) => l.id).join(", ")}`);
  const kpis = allServiceKpis({ now })[line.id] ?? null;
  const stages = stagesOf(line);
  const cast = castOf(stages);
  const today = todaySummary({ now, service: line.id });
  const cards = missionsFor("service", line.id, { limit: 50 });
  const perOrder = round(stages.reduce((s, x) => s + x.automated.hoursReturned, 0));
  const manual = round(stages.reduce((s, x) => s + x.automated.hoursManual, 0));
  // The orders of the last 90 days, a month: the pace the agents' hours on each order are returned at.
  const ordersMonth = round((kpis?.suppliedOrders90 ?? 0) / 3 + (kpis?.ordersInFlight ?? 0) / 3, 1);
  return {
    at: new Date(now).toISOString(),
    id: line.id,
    name: line.name,
    short: line.short,
    icon: line.icon ?? null,
    promise: line.promise,
    products: productNames(line),
    clients: line.clients.map((c) => ({ id: c, name: CLIENT[c]?.name ?? c, short: CLIENT[c]?.short ?? c, sector: CLIENT[c]?.sector ?? null })),
    kpis,
    stages,
    cast,
    flow: {
      stages: stages.length,
      hoursManual: manual,
      hoursReturnedPerOrder: perOrder,
      share: manual ? round(perOrder / manual, 2) : 0,
      ordersMonth,
      hoursReturnedMonth: round(perOrder * ordersMonth),
      qarReturnedMonth: Math.round(perOrder * ordersMonth * RATES.staffRatePerHour),
      staffRateQar: RATES.staffRatePerHour,
      decisions: stages.flatMap((s) => s.actors.filter((a) => a.kind === "person" && a.decides).map((a) => ({ stage: s.name, name: a.name, role: a.role }))),
    },
    today: { totals: today.totals, value: today.value, valueQar: today.valueQar, notable: today.notable, cast: today.cast },
    missions: cards.slice(0, 8).map((c) => ({ ...c, stage: storyStage(c.context?.playbook, c.current?.title) })),
    outcomes: outcomesOf(cards),
    run: runOf(line.id, now),
    playbooks: playbooksOf(line),
  };
}

export const routes = [
  {
    method: "GET",
    path: "/api/noc/services",
    label: "QNBN's service lines delivered by the AI workforce: each one's promise, live figures, today's missions and value, the stages with who acts, and its story to run",
    handler: () => servicesOverview(),
  },
  {
    method: "GET",
    path: "/api/noc/services/:id",
    label: "One service line end to end: each stage with who acts, how long it takes and what the agents take off people's hands, its missions and what they delivered",
    handler: (req) => serviceDetail(req.params.id),
  },
];
