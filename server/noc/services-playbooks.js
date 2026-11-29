// QNBN's services, delivered end to end by the AI workforce: one "Run it now" story per service line (the Services
// page), each a real mission filled with the live records. The agents work with QNBN's people (who decide), partners'
// agents over A2A, the client and Dynamics 365:
//   services.ugn.new-site            a new government site on the Unified Government Network
//   services.operators.tower-batch   5G backhaul links for Ooredoo or Vodafone
//   services.enterprise.new-link     an enterprise point-to-point link
//   services.private.campus          a private fibre network for a hospital or university campus
//   services.colocation.access       colocation space and escorted access in a central office
//   services.ftth.building           a new residential building on fibre, open to every operator
//   services.international.capacity GBI international capacity for a carrier
// Found by the NOC registry like every *-playbooks.js file and started by the workforce (server/noc/workforce.js). Each
// story takes its facts from the live records unless its arguments name them, so the same records give the same story.
import { TELECOM } from "../industry-telecom.js";
import { NETWORK } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { addWorkingDays, CLIENTS, dohaDay, hash, km as haversine, ORDER_STAGES, PRODUCTS, quote, SLA, SLA_PROFILES, supplyCompensationDays } from "../qnbn-data.js";
import { INTERNATIONAL } from "./international.js";
import { DEVELOPMENTS, MUNICIPALITIES } from "./rollout.js";

const table = (list, key = "id") => Object.assign(Object.create(null), Object.fromEntries(list.map((x) => [x[key], x])));
const SITE = table(NETWORK.sites);
const SEGMENT = table(NETWORK.segments);
const CLIENT = table(CLIENTS);
const PERSON = table(TELECOM.contacts, "key");
const STAGE_RANK = Object.fromEntries(ORDER_STAGES.map((s, i) => [s, i]));
const EARLY = new Set(["Received", "Feasibility", "Quoted", "Approved", "Survey"]);
const CO_ORDER = ["CO-MS", "CO-WB", "CO-LS", "CO-RY", "CO-WK", "CO-KH"];
// Gulf FiberWorks' framework rates (the partner agent quotes the same): a call-out, a fibre joint, night work.
const CALL_OUT = 4500;
const PER_JOINT = 650;
const NIGHT = 1.25;
// A colocation rack's power and the cross-connect patching fee (QNBN's colocation offer and tariff R-02 patching).
const RACK_KW = 4;

export const qar = (n) => `QAR ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;
const num = (n, digits = 0) => Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: digits });
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** A small count in words, as in running text ("six 5G sites"); larger ones in figures. */
const count = (n, one, many = `${one}s`) => `${WORDS[n] ?? num(n)} ${n === 1 ? one : many}`;
const and = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const toMs = (v) => (typeof v === "number" ? v : Date.parse(v ?? ""));
const dayText = (t) => (Number.isFinite(toMs(t)) ? new Date(toMs(t)).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Qatar" }) : "the agreed date");
const shortDay = (t) => (Number.isFinite(toMs(t)) ? new Date(toMs(t)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" }) : "–");
const roundTo = (n, step) => Math.round(n / step) * step;
const siteName = (id) => SITE[id]?.name ?? id;
const shortOf = (clientId) => CLIENT[clientId]?.short ?? clientId;
const productName = (p) => PRODUCTS[p]?.name ?? p;
const PRODUCT_PHRASE = { "P2P-2": ["point-to-point link", "2 fibres"], "P2P-1F": ["point-to-point link", "1 fibre"], "CO-CO": ["CO-to-CO link", "2 fibres"], MBH: ["mobile backhaul link", "2 fibres"], "C2C-2": ["cabinet-to-cabinet link", "2 fibres"], C2NSE: ["security sub-ring link", "2 fibres"] };
/** "a point-to-point link (2 fibres)", "3 point-to-point links (2 fibres each)". */
const linksOf = (product, n = 1) => {
  const [what, fibres] = PRODUCT_PHRASE[product] ?? [productName(product), null];
  return n === 1 ? `a ${what}${fibres ? ` (${fibres})` : ""}` : `${n} ${what}s${fibres ? ` (${fibres} each)` : ""}`;
};
const cap = (text) => String(text ?? "").replace(/^\s*\p{Ll}/u, (c) => c.toUpperCase());
/** One line of text that fits `max` characters, cut at a word with an ellipsis if it must be. */
export function fit(text, max) {
  const t = String(text ?? "").replace(/[ \t]+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).replace(/[\s,;:·–-]+$/, "")}…`;
}
/** Who a client's emails go to: its pack representative, else its primary representative in the CRM. */
const contactOf = (clientId) => (CLIENT[clientId]?.contact && PERSON[CLIENT[clientId].contact] ? CLIENT[clientId].contact : `client:${clientId}`);
const personName = (key) => PERSON[key]?.name ?? null;
/** The open service orders, as QNBN's records hold them now. */
const openOrders = () => qnbn.orders({ status: "open", limit: 2000 }).items;
const stageRank = (stage) => STAGE_RANK[stage] ?? 99;

/** The route between two places on the live network (cables that are up), its diverse route and the tariff quote. */
function routeOf(from, to, { product = "P2P-2", connections = 1, client = "" } = {}) {
  const f = qnbn.feasibility({ from, to, product, connections, client });
  if (!f || f.error || !f.route) return null;
  const segments = f.route.segments ?? [];
  return {
    segments,
    km: Math.round((f.route.km ?? 0) * 10) / 10,
    radialKm: f.radialKm,
    diverse: f.diverse ? { segments: f.diverse.segments, km: Math.round((f.diverse.km ?? 0) * 10) / 10 } : null,
    permits: f.permits ?? [],
    smallest: f.smallestCableFibres ?? null,
    quote: f.quote,
    readyForService: f.readyForService,
  };
}
const cableList = (segments, max = 4) => {
  if (!segments.length) return "the route's cables";
  const list = segments.length > max ? `${segments.slice(0, max).join(", ")} and ${segments.length - max} more` : and(segments);
  return `${segments.length === 1 ? "cable" : "cables"} ${list}`;
};
/** Fibre joints to splice a link: both ends and every closure between its cables, for each fibre. */
const jointsOf = (segments, fibres = 2, connections = 1) => fibres * connections * (2 + Math.max(0, segments.length - 1));
/** Gulf FiberWorks' price for the splicing (and the acceptance test) at its framework rates, at night if asked. */
const crewCost = (joints, { callOuts = 1, night = false } = {}) => roundTo((CALL_OUT * callOuts + joints * PER_JOINT) * (night ? NIGHT : 1), 10);
/** QNBN's acceptance limit for a route: 0.3 dB per connector (two) and 0.7 dB/km, at 1310 and 1550 nm. */
const lossBudget = (km) => Math.round((0.6 + 0.7 * km) * 100) / 100;
/** Late-supply compensation (R5) avoided when the work is `days` sooner, on the expected basis (half the orders chased by hand slip that far). */
const creditsAvoided = (mrc, days) => roundTo(((Number(mrc) || 0) * supplyCompensationDays(days)) / 30 / 2, 10);
const nextWorkingDays = (now, n) => Array.from({ length: n }, (_, i) => addWorkingDays(now, i + 1));

// ---------- the Designer's step types the stories use ----------
let probed = null;
/**
 * Whether the Designer runs parallel branches and Dynamics 365 record steps yet (they arrive with the V6 engine): a
 * story uses them where it can, and otherwise works the same steps one after the other and keeps the case's task.
 */
export async function designerCaps() {
  if (probed) return probed;
  const { checkScenario } = await import("../designer.js");
  const accepts = (steps) => {
    try {
      checkScenario({ name: "Capability probe", leadAgent: "operations", trigger: { type: "manual" }, subject: { type: "none" }, steps }, "SC-PROBE0");
      return true;
    } catch {
      return false;
    }
  };
  probed = {
    parallel: accepts([
      { id: "s1", type: "parallel", agent: "operations", title: "Side by side", branches: ["s2", "s3"], join: "all", next: "s4" },
      { id: "s2", type: "task", agent: "operations", title: "One", next: "join" },
      { id: "s3", type: "task", agent: "operations", title: "Two", next: "join" },
      { id: "s4", type: "end", status: "completed", summary: "Done" },
    ]),
    d365record: accepts([
      { id: "s1", type: "d365record", agent: "operations", title: "Record", op: "create", table: "task", fields: { name: "Probe" }, capture: "Record", next: "s2" },
      { id: "s2", type: "end", status: "completed", summary: "Done" },
    ]),
  };
  return probed;
}

/**
 * A story's steps, numbered s1, s2… and each linked to the one after it. `{ side: [a, b] }` runs two steps side by side
 * where the Designer has parallel branches (else one after the other); "@label" in next/otherwise goes to the step
 * with that `label` (a story's other endings).
 */
export function compile(nodes, caps = {}) {
  const labels = {};
  let n = 0;
  const id = () => `s${++n}`;
  const groups = nodes.filter(Boolean).map((node) => {
    if (node.side) {
      const branch = node.side.filter(Boolean);
      const head = caps.parallel && branch.length >= 2 ? { id: id(), type: "parallel", agent: node.agent, title: node.title, join: "all" } : null;
      const steps = branch.map((s) => ({ ...s, id: id() }));
      if (head) head.branches = steps.map((b) => b.id);
      return { entry: head?.id ?? steps[0].id, head, branch: steps };
    }
    const step = { ...node, id: id() };
    if (node.label) labels[node.label] = step.id;
    return { entry: step.id, step };
  });
  const to = (t) => (typeof t === "string" && t.startsWith("@") ? labels[t.slice(1)] : t);
  const route = (s, next) => ({ ...s, next, ...(s.otherwise ? { otherwise: to(s.otherwise) } : {}) });
  const steps = [];
  groups.forEach((g, i) => {
    const following = groups[i + 1]?.entry ?? null;
    if (g.step) {
      const { label: _label, ...s } = g.step;
      steps.push(s.type === "end" ? s : route(s, s.next ? to(s.next) : following));
    } else if (g.head) steps.push({ ...g.head, next: following }, ...g.branch.map((b) => route(b, "join")));
    else g.branch.forEach((b, k) => steps.push(route(b, g.branch[k + 1]?.id ?? following)));
  });
  return steps;
}

/** A record the story writes to the CRM (an opportunity, a work order), where the Designer has the step: plain field names. */
const d365Record = (caps, { agent, title, table: recordTable, fields, capture }) =>
  caps.d365record ? { type: "d365record", agent, title, op: "create", table: recordTable, fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => [k, typeof v === "string" ? fit(v, k === "description" || k === "notes" ? 900 : 180) : v])), capture } : null;
// Above these a person approves the CRM write too (server/d365-records.js): a story keeps its records under them.
const OPPORTUNITY_LIMIT = 500_000;
const yearly = (mrc) => (mrc * 12 < OPPORTUNITY_LIMIT ? Math.round(mrc * 12) : null);
const scenario = ({ name, description, leadAgent, steps }) => ({ name: fit(name, 80), description: fit(description, 400), leadAgent, trigger: { type: "manual" }, subject: { type: "none" }, steps });

// ---------- UGN: a new government site on the Unified Government Network ----------
const UGN_CLIENTS = ["ACC-MOI", "ACC-MOFA", "ACC-GN", "ACC-MCIT", "ACC-MME", "ACC-SJC", "ACC-DIWAN", "ACC-QAG", "ACC-ISF", "ACC-NCSA", "ACC-MOPH", "ACC-MOEHE"];
/** The new site an order connects: "building 030 (Madinat Khalifa)" from "MoI · building 030 (Madinat Khalifa) ↔ West Bay CO". */
const placeOf = (order) => {
  const left = String(order.title ?? "").split(" ↔ ")[0].replace(/^[^·]+·\s*/, "").trim();
  return left && left !== order.title ? left : siteName(order.bEnd);
};

/** The UGN story's facts: the government order it delivers (named, or the newest new-site order in an early stage). */
export function ugnFacts(args = {}) {
  const fits = (o) => UGN_CLIENTS.includes(o.client) && ["P2P-2", "P2P-1F"].includes(o.product) && EARLY.has(o.stage) && PERSON[CLIENT[o.client]?.contact];
  const orders = openOrders().filter(fits);
  const rank = (o) => [/building|centre|school|site/i.test(o.title) ? 0 : 1, UGN_CLIENTS.indexOf(o.client), stageRank(o.stage), o.id];
  const sorted = orders.sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
    return 0;
  });
  const order = (args.order && sorted.find((o) => o.id === args.order)) || sorted[0] || null;
  const o = order ?? { id: null, client: "ACC-MOI", product: "P2P-2", connections: 1, aEnd: "CO-WB", bEnd: "POP-DUH", title: "MoI · new building (Al Duhail) ↔ West Bay CO", mrc: PRODUCTS["P2P-2"].mrc.first[0], committedAt: addWorkingDays(Date.now(), SLA.supplyWorkingDays), stage: "Received" };
  const client = CLIENT[o.client];
  const route = routeOf(o.aEnd, o.bEnd, { product: o.product, connections: o.connections, client: o.client }) ?? { segments: [], km: o.distanceKm ?? 0, diverse: null, permits: [], quote: null };
  const joints = jointsOf(route.segments, PRODUCTS[o.product]?.fibres ?? 2, o.connections ?? 1);
  return {
    order: o.id,
    stage: o.stage,
    client: client.id,
    short: client.short,
    clientName: client.name,
    contact: contactOf(client.id),
    sla: client.sla,
    product: o.product,
    connections: o.connections ?? 1,
    place: placeOf(o),
    aEnd: o.aEnd,
    aName: siteName(o.aEnd),
    route,
    joints,
    workOrder: crewCost(joints, { night: true }),
    mrc: o.mrc ?? route.quote?.mrc ?? 0,
    committedAt: toMs(o.committedAt),
    title: o.title,
  };
}

function ugnStory(f, caps) {
  const segs = cableList(f.route.segments);
  const diverse = f.route.diverse ? `; a diverse route of ${num(f.route.diverse.km, 1)} km shares no cable with it` : "";
  const repair = f.sla === "Critical" ? `Critical SLA: repaired within ${SLA_PROFILES.Critical.frtHours} hours, day or night.` : f.sla === "Enhanced" ? `Enhanced SLA: repaired within ${SLA_PROFILES.Enhanced.frtHours} hours.` : `Standard SLA: repaired within ${SLA_PROFILES.Standard.frtHours} working hours.`;
  const real = Boolean(f.order);
  const ref = real ? ` (${f.order})` : "";
  return scenario({
    name: `UGN · ${f.short}'s new site at ${f.place}`,
    description: `${f.clientName} needs a new site on the Unified Government Network${ref}. Reem designs it on the live network, Basel gets Ashghal's permits and Ziad books Gulf FiberWorks over A2A, a person signs off the work order, the duty engineer witnesses the acceptance test, Layla keeps ${f.short} informed and the order is handed over.`,
    leadAgent: "frontoffice",
    steps: compile(
      [
        { type: "task", agent: "frontoffice", title: "Design the connection on the live network", detail: fit(cap(`${f.place} to ${f.aName}: ${linksOf(f.product, f.connections)} on ${num(f.route.km, 1)} km of ${segs}${diverse}. ${repair} Committed for ${dayText(f.committedAt)} (R5: ${SLA.supplyWorkingDays} working days).`), 400) },
        { type: "data", agent: "aya", title: "Read the route: permits, planned works and spare fibres", question: fit(`Which dig permits are active or planned near ${segs}, is any planned work booked on the route in the next two weeks, and how many fibres are spare on its smallest cable?`, 400), capture: "Route check" },
        {
          side: [
            { type: "partner", agent: "basel", partner: "ashghal-permits", title: "Ask Ashghal for the permits on the route", message: `QNBN is connecting a new government site at ${f.place} to ${f.aName} over ${segs}. Which excavation permits are active or planned on the route in the next four weeks, and is a road-opening permit needed at the building entry?`, capture: "Ashghal permits" },
            { type: "partner", agent: "ziad", partner: "gulf-fiberworks", title: "Book the splicing crew and the acceptance test", message: `New UGN connection${f.order ? `, order ${f.order}` : ""}: ${f.joints} fibre joints on ${segs} (${num(f.route.km, 1)} km) and a bidirectional OTDR acceptance test at 1310 and 1550 nm. The site needs security-cleared crew members and an escort. What is your earliest slot this week, which crew, and the work order number?`, capture: "Crew booking" },
          ],
          agent: "frontoffice",
          title: "Permits and the crew, side by side",
        },
        { type: "approval", agent: "ziad", title: fit(`Approve the work order for ${f.short}'s new site: security-cleared crew and the acceptance test`, 120), op: "po.approve", amount: f.workOrder, signOff: true, detail: fit(`UGN sites need security-cleared crews and escorted access, so a person signs off: ${f.joints} joints at QAR ${PER_JOINT}, the call-out (${qar(CALL_OUT)}) and night rates (+25%).`, 400), otherwise: "@declined" },
        d365Record(caps, { agent: "frontoffice", title: "Raise Gulf FiberWorks' work order for the build", table: "workorder", fields: { title: `Splicing and OTDR acceptance: ${f.short} new site at ${f.place}`, vendor: "Gulf FiberWorks", client: f.client, workType: "Fibre splicing", site: f.place, order: f.order, cost: f.workOrder, status: "Requested", notes: `${f.joints} joints on ${segs}; security-cleared crew and escort. Crew: {Crew booking}. Permits: {Ashghal permits}.` }, capture: "Work order" }),
        real && stageRank(f.stage) < stageRank("Splicing") ? { type: "record", agent: "frontoffice", title: `Move ${f.order} on to splicing`, record: { action: "order.advance", id: f.order, step: "Splicing" } } : null,
        {
          type: "email",
          agent: "concierge",
          to: f.contact,
          subject: fit(`Your new site at ${f.place}: route, permits and dates${ref}`, 120),
          message: `Dear {recipient},\n\nThank you for your order${ref}. Your new site at ${f.place} will join QNBN's Unified Government Network at ${f.aName}: ${linksOf(f.product, f.connections)} on ${num(f.route.km, 1)} km of cable${f.route.diverse ? ", with a diverse route that shares no cable" : ""}.\n\nPermits on the route: {Ashghal permits}\nSplicing and acceptance test: {Crew booking}\n\nYour connection is committed for ${dayText(f.committedAt)}, within QNBN's R5 supply target of ${SLA.supplyWorkingDays} working days. We send the acceptance test results before handover.\n\n{agent}, QNBN Service Desk (24/7) · 800 7626`,
        },
        { type: "human", agent: "transport", to: "c_duty_engineer", title: fit(`Witness the acceptance test at ${f.place}`, 120), message: fit(`Witness the bidirectional OTDR acceptance test at 1310 and 1550 nm on ${f.order ?? "the new link"}, ${f.place} to ${f.aName}: loss under 0.3 dB per connector plus 0.7 dB/km, ${lossBudget(f.route.km)} dB on this ${num(f.route.km, 1)} km route. Crew: {Crew booking}. Write the measured loss in the note.`, 800), dueMinutes: 240, capture: "Acceptance results", otherwise: "@untested", sla: { minutes: 240, escalateTo: "c_noc_manager", message: `The acceptance test at ${f.place} is not confirmed yet: please check with the duty engineer before the committed date.` } },
        real ? { type: "record", agent: "frontoffice", title: `Hand over ${f.order}: the new site is live`, record: { action: "order.advance", id: f.order, step: "Handover" } } : null,
        { type: "email", agent: "concierge", to: f.contact, subject: fit(`Your new site at ${f.place} is live${ref}`, 120), message: `Dear {recipient},\n\nYour new site at ${f.place} is live on QNBN's Unified Government Network${ref}.\n\nAcceptance test: {Acceptance results}\n\n${repair} Report a fault 24/7 on 800 7626 or in the TT Web portal; QNBN's fibre monitoring watches the route around the clock.\n\n{agent}, QNBN Service Desk (24/7) · 800 7626` },
        { type: "d365", agent: "frontoffice", title: fit(`UGN: ${f.short}'s new site at ${f.place} is live${ref}`, 120), detail: `Route: ${num(f.route.km, 1)} km on ${segs}.\nPermits: {Ashghal permits}\nCrew: {Crew booking}\nAcceptance: {Acceptance results}\nRoute check: {Route check}` },
        { type: "end", status: "completed", summary: fit(`${f.short}'s new site at ${f.place} is live on the UGN${ref}`, 200) },
        { type: "end", status: "needs_attention", label: "declined", summary: fit(`The work order was not signed off: the service delivery manager agrees a new date with ${f.short}`, 200) },
        { type: "end", status: "needs_attention", label: "untested", summary: "The acceptance test is not complete: the duty NOC manager decides the next step before handover" },
      ],
      caps,
    ),
  });
}

// ---------- Operators: 5G backhaul links for Ooredoo or Vodafone ----------
const OPERATOR_NOC = { "ACC-OOREDOO": "ooredoo-noc", "ACC-VODAFONE": "vodafone-noc" };

/** The tower batch's facts: the operator's backhaul orders before splicing (up to six), or its 5G sites still without fibre. */
export function towerFacts(args = {}, now = Date.now()) {
  const early = (o) => o.product === "MBH" && stageRank(o.stage) < stageRank("Splicing");
  const byOperator = (id) =>
    openOrders()
      .filter((o) => o.client === id && early(o))
      .sort((a, b) => toMs(a.committedAt) - toMs(b.committedAt) || a.id.localeCompare(b.id));
  const asked = /voda/i.test(args.operator ?? "") ? "ACC-VODAFONE" : /ooredoo/i.test(args.operator ?? "") ? "ACC-OOREDOO" : null;
  const operator = asked ?? (byOperator("ACC-VODAFONE").length > byOperator("ACC-OOREDOO").length ? "ACC-VODAFONE" : "ACC-OOREDOO");
  const client = CLIENT[operator];
  const core = operator === "ACC-VODAFONE" ? "CO-MS" : "CO-WB";
  let sites = byOperator(operator)
    .slice(0, 6)
    .map((o) => {
      const cell = /CELL-\d+/.exec(o.title)?.[0] ?? null;
      return { order: o.id, cell, area: String(o.title).split(" · ").slice(1).join(" · ") || siteName(o.bEnd), aEnd: o.aEnd, bEnd: o.bEnd, committedAt: toMs(o.committedAt), mrc: o.mrc, distanceKm: o.distanceKm };
    });
  if (!sites.length) {
    const name = client.short;
    sites = NETWORK.cells
      .filter((c) => !c.circuit && c.operator?.includes(name) && SITE[c.hub])
      .sort((a, b) => hash(`tower:${a.id}`) - hash(`tower:${b.id}`))
      .slice(0, 6)
      .map((c) => ({ order: null, cell: c.id, area: c.cluster, aEnd: core, bEnd: c.hub, committedAt: addWorkingDays(now, SLA.supplyWorkingDays), mrc: PRODUCTS.MBH.mrc.first[0], distanceKm: Math.round(haversine([SITE[core].lat, SITE[core].lon], [SITE[c.hub].lat, SITE[c.hub].lon]) * 10) / 10 }));
  }
  for (const s of sites) {
    const r = routeOf(s.aEnd, s.bEnd, { product: "MBH", client: operator });
    s.segments = r?.segments ?? [];
    s.joints = jointsOf(s.segments);
    s.mrc = s.mrc || r?.quote?.mrc || PRODUCTS.MBH.mrc.first[0];
  }
  const nights = Math.max(1, Math.ceil(sites.length / 2));
  const dates = nextWorkingDays(now, nights);
  const joints = sites.reduce((sum, s) => sum + s.joints, 0);
  return {
    operator,
    short: client.short,
    clientName: client.name,
    contact: contactOf(operator),
    partner: OPERATOR_NOC[operator],
    sites,
    segments: [...new Set(sites.flatMap((s) => s.segments))],
    joints,
    nights,
    plan: sites.map((s, i) => ({ ...s, night: Math.floor(i / 2) + 1, crew: i % 2 ? "crew B" : "crew A", date: dates[Math.floor(i / 2)] })),
    shifts: crewCost(joints, { callOuts: Math.min(sites.length, nights * 2), night: true }),
    mrcTotal: sites.reduce((sum, s) => sum + (Number(s.mrc) || 0), 0),
    first: Math.min(...sites.map((s) => s.committedAt)),
    last: Math.max(...sites.map((s) => s.committedAt)),
  };
}

function towerStory(f, caps) {
  const n = f.sites.length;
  const segs = cableList(f.segments, 5);
  const cells = and(f.sites.map((s) => s.cell ?? s.order));
  const areas = [...new Set(f.sites.map((s) => s.area.replace(/\s*\(highway\)$/, "")))];
  const schedule = Array.from({ length: f.nights }, (_, i) => {
    const night = f.plan.filter((s) => s.night === i + 1);
    return `Night ${i + 1} (${shortDay(night[0]?.date)}): ${and(night.map((s) => `${s.cell ?? s.order} by ${s.crew}`))}`;
  });
  const orders = f.sites.filter((s) => s.order).length;
  return scenario({
    name: `${f.short}: ${count(n, "new 5G site")} on fibre, crewed and scheduled`,
    description: `${f.clientName} orders backhaul to ${count(n, "new 5G site")}. Lina takes the batch, Reem agrees the night windows with ${f.short}'s NOC agent over A2A, Aya checks the fibres, Basel gets Ashghal's permits while Ziad books Gulf FiberWorks' crews, a person approves the night shifts, Karim schedules the crews and ${f.short} gets one plan.`,
    leadAgent: "lina",
    steps: compile(
      [
        { type: "task", agent: "lina", title: fit(`Take ${f.short}'s batch: ${count(n, "5G site")}`, 80), detail: fit(`${cells}, from ${and(areas.slice(0, 3))}${areas.length > 3 ? ` and ${count(areas.length - 3, "more area")}` : ""}. Mobile backhaul at the wholesale reference offer, ${qar(f.mrcTotal)} a month in all${orders ? ` (${count(orders, "order")})` : ""}; committed from ${shortDay(f.first)} to ${shortDay(f.last)} (R5).`, 400) },
        { type: "partner", agent: "frontoffice", partner: f.partner, title: fit(`Agree the night windows with ${f.short}'s NOC`, 100), message: `QNBN is splicing new fibres on ${segs} for ${count(n, "of your new 5G sites", "of your new 5G sites")} (${cells}), at night over the next ${count(f.nights, "working day")}. Which of your live sites ride the same cables, and can you hold their traffic on your own paths during the night windows?`, capture: `${f.short} NOC reply` },
        { type: "data", agent: "aya", title: "Check the fibres to the sites", question: fit(`How many fibres are spare on ${segs}, and is any planned work booked on them in the next two weeks?`, 400), capture: "Capacity check" },
        {
          side: [
            { type: "partner", agent: "basel", partner: "ashghal-permits", title: "Ask Ashghal for the lead-in permits", message: `QNBN is bringing fibre to ${count(n, "new 5G tower")} (${and(areas)}) from ${segs}. Which excavation permits are active or planned near them in the next three weeks, and do the micro-trenched lead-ins need road-opening permits?`, capture: "Ashghal permits" },
            { type: "partner", agent: "ziad", partner: "gulf-fiberworks", title: "Book the night crews", message: `A batch of ${count(n, "5G tower link")}: ${f.joints} fibre joints on ${segs}, two crews at night over ${count(f.nights, "working day")}, with a bidirectional OTDR test per site. Which crews can you commit, from when, and what is the work order number?`, capture: "Crew plan" },
          ],
          agent: "lina",
          title: "Permits and crews, side by side",
        },
        { type: "approval", agent: "ziad", title: fit(`Approve night splicing shifts for ${f.short}'s ${count(n, "site")}`, 120), op: "po.approve", amount: f.shifts, signOff: true, detail: fit(`${cap(count(f.nights, "night"))} of two crews so every site meets its committed date: ${f.joints} joints at QAR ${PER_JOINT}, the call-outs and night rates (+25%).`, 400), otherwise: "@declined" },
        { type: "task", agent: "transport", title: "Schedule the crews site by site", detail: fit(`${schedule.join("; ")}. Crews: {Crew plan}`, 400) },
        d365Record(caps, { agent: "frontoffice", title: "Raise the work order for the batch", table: "workorder", fields: { title: `${f.short}: ${count(n, "5G backhaul link")}, night splicing`, vendor: "Gulf FiberWorks", client: f.operator, workType: "Fibre splicing", site: and(areas), cost: f.shifts, status: "Requested", notes: `${schedule.join("; ")}. Crews: {Crew plan}. Permits: {Ashghal permits}.` }, capture: "Work order" }),
        {
          type: "email",
          agent: "lina",
          to: f.contact,
          subject: fit(`Your ${count(n, "new 5G site")}: the build plan`, 120),
          message: `Dear {recipient},\n\nThank you for your batch of ${count(n, "5G site")}. QNBN builds them at night, site by site:\n\n${schedule.join("\n")}\n\nYour NOC's agent agreed: {${f.short} NOC reply}\nPermits: {Ashghal permits}\nCrews: {Crew plan}\n\nEvery site gets a bidirectional OTDR acceptance test before handover, and the first is committed for ${dayText(f.first)} (R5: ${SLA.supplyWorkingDays} working days).\n\n{agent}, QNBN Wholesale & Enterprise`,
        },
        { type: "d365", agent: "frontoffice", title: fit(`${f.short}: ${count(n, "5G backhaul link")} planned and crewed`, 120), detail: `${schedule.join("\n")}\n${f.short} NOC: {${f.short} NOC reply}\nPermits: {Ashghal permits}\nCrews: {Crew plan}\nCapacity: {Capacity check}` },
        { type: "end", status: "completed", summary: fit(`${cap(count(n, "5G site"))} for ${f.short} crewed and scheduled · the first on ${shortDay(f.plan[0]?.date)}`, 200) },
        { type: "end", status: "needs_attention", label: "declined", summary: fit(`The night shifts were not approved: Reem agrees new dates with ${f.short}`, 200) },
      ],
      caps,
    ),
  });
}

// ---------- Enterprise: a point-to-point link for a business ----------
const ENTERPRISE_SECTORS = ["Finance", "Cloud & data centres", "Media & broadcast", "Events & venues", "Transport & customs"];

/** The enterprise story's facts: a business's link order before splicing (named, or the furthest-on quote), else a new request. */
export function enterpriseFacts(args = {}, now = Date.now()) {
  const fits = (o) => ["P2P-2", "P2P-1F", "CO-CO"].includes(o.product) && ENTERPRISE_SECTORS.includes(CLIENT[o.client]?.sector) && CLIENT[o.client]?.type !== "Government" && PERSON[CLIENT[o.client]?.contact] && stageRank(o.stage) < stageRank("Splicing");
  const orders = openOrders()
    .filter(fits)
    .sort((a, b) => ENTERPRISE_SECTORS.indexOf(CLIENT[a.client].sector) - ENTERPRISE_SECTORS.indexOf(CLIENT[b.client].sector) || stageRank(b.stage) - stageRank(a.stage) || a.id.localeCompare(b.id));
  const order = (args.order && orders.find((o) => o.id === args.order)) || orders[0] || null;
  const o = order ?? { id: null, client: "ACC-DUKHAN", product: "P2P-2", connections: 1, aEnd: "CO-WB", bEnd: "DC-DS", title: "Dukhan Bank · head office (West Bay) ↔ Doha South data-centre campus", stage: "Received", committedAt: addWorkingDays(now, SLA.supplyWorkingDays) };
  const client = CLIENT[o.client];
  const route = routeOf(o.aEnd, o.bEnd, { product: o.product, connections: o.connections, client: o.client }) ?? { segments: [], km: o.distanceKm ?? 0, diverse: null, permits: [], quote: null };
  const q = route.quote ?? quote({ product: o.product, distanceKm: o.distanceKm ?? 5, connections: o.connections ?? 1 });
  const flow = ORDER_STAGES.filter((s) => !o.rfsBuilding || !["Permits", "Civil works"].includes(s));
  const next = ["Received", "Feasibility", "Quoted"].includes(o.stage) ? "Approved" : (flow[flow.indexOf(o.stage) + 1] ?? null);
  return {
    order: o.id,
    stage: o.stage,
    nextStage: order && next && stageRank(next) < stageRank("Splicing") ? next : null,
    client: client.id,
    short: client.short,
    clientName: client.name,
    contact: contactOf(client.id),
    product: o.product,
    connections: o.connections ?? 1,
    title: String(o.title).replace(/^[^·]+·\s*/, ""),
    aName: siteName(o.aEnd),
    bName: siteName(o.bEnd),
    route,
    joints: jointsOf(route.segments, PRODUCTS[o.product]?.fibres ?? 2, o.connections ?? 1),
    mrc: o.mrc ?? q.mrc,
    nrc: o.nrc ?? q.nrc,
    tariff: PRODUCTS[o.product]?.tariff ?? "R-02",
    committedAt: toMs(o.committedAt),
  };
}

function enterpriseStory(f, caps) {
  const segs = cableList(f.route.segments);
  const ref = f.order ? ` (${f.order})` : "";
  const diverse = f.route.diverse ? ` A diverse route of ${num(f.route.diverse.km, 1)} km shares no cable with it.` : "";
  return scenario({
    name: `${f.short}: a new fibre link, quote to splicing`,
    description: `${f.clientName} orders a point-to-point link${ref}. Reem designs it on the live network, Aya and Basel check the route with Ashghal over A2A, a person approves the term offer, Lina sends the quote, Ziad books Gulf FiberWorks, the order moves on and Layla confirms it on WhatsApp.`,
    leadAgent: "frontoffice",
    steps: compile(
      [
        { type: "task", agent: "frontoffice", title: "Design the link: route, loss and price", detail: fit(cap(`${f.title}: ${linksOf(f.product, f.connections)} on ${num(f.route.km, 1)} km of ${segs}.${diverse} Tariff ${f.tariff}: ${qar(f.mrc)} a month and ${qar(f.nrc)} set-up. Acceptance limit ${lossBudget(f.route.km)} dB. Committed for ${dayText(f.committedAt)} (R5).`), 400) },
        { type: "data", agent: "aya", title: "Check the route: spare fibres and planned works", question: fit(`How many fibres are spare on ${segs}, and is any planned work or dig permit due on the route in the next six weeks?`, 400), capture: "Route check" },
        { type: "partner", agent: "basel", partner: "ashghal-permits", title: "Ask Ashghal about digging on the route", message: `QNBN is building a new fibre link for an enterprise client over ${segs}. Which excavation permits are active or planned on the route in the next six weeks, and is any road closure planned on it?`, capture: "Ashghal reply" },
        { type: "approval", agent: "finance", title: fit(`Waive ${f.short}'s set-up fee for a 3-year term`, 120), op: "fee.waive", amount: f.nrc, signOff: true, detail: fit(`${f.short} commits to 3 years instead of the ${SLA.minimumTermMonths}-month minimum term: waive the ${qar(f.nrc)} set-up (${qar(f.mrc * 36)} over the term).`, 400), otherwise: "@declined" },
        {
          type: "email",
          agent: "lina",
          to: f.contact,
          subject: fit(`Your quote: ${f.title}${ref}`, 120),
          message: `Dear {recipient},\n\nThank you for your order${ref}. Your link ${f.aName} ↔ ${f.bName} is feasible: ${linksOf(f.product, f.connections)} on ${num(f.route.km, 1)} km of cable.${diverse}\n\nPrice at QNBN's tariff ${f.tariff}: ${qar(f.mrc)} a month. For a 3-year term we waive the ${qar(f.nrc)} set-up.\nDigging on the route: {Ashghal reply}\n\nThe link is committed for ${dayText(f.committedAt)}, within QNBN's R5 supply target of ${SLA.supplyWorkingDays} working days, with a bidirectional OTDR acceptance test before handover.\n\n{agent}, QNBN Wholesale & Enterprise`,
        },
        { type: "partner", agent: "ziad", partner: "gulf-fiberworks", title: "Book splicing and the acceptance test", message: `New enterprise link${f.order ? `, order ${f.order}` : ""}: ${f.joints} fibre joints on ${segs} (${num(f.route.km, 1)} km) and a bidirectional OTDR acceptance test at 1310 and 1550 nm. What is your earliest slot, which crew, and the work order number?`, capture: "Splicing slot" },
        f.nextStage ? { type: "record", agent: "frontoffice", title: `Move ${f.order} on to ${f.nextStage.toLowerCase()}`, record: { action: "order.advance", id: f.order, step: f.nextStage } } : null,
        d365Record(caps, { agent: "lina", title: "Record the won opportunity", table: "opportunity", fields: { name: `${f.short} · ${f.title}`, client: f.client, value: yearly(f.mrc), probability: 100, stage: "Close", status: "Won", product: f.product, description: `${cap(linksOf(f.product, f.connections))}, ${qar(f.mrc)} a month for 3 years, set-up waived. Order ${f.order ?? "to follow"}. Splicing: {Splicing slot}.` }, capture: "Opportunity" }),
        { type: "whatsapp", agent: "concierge", to: f.contact, message: `QNBN: your link ${f.aName} ↔ ${f.bName}${ref} is confirmed. Splicing and acceptance test: {Splicing slot}. Committed for ${dayText(f.committedAt)}. {agent}, QNBN Service Desk` },
        { type: "d365", agent: "lina", title: fit(`${f.short}: link confirmed, splicing booked${ref}`, 120), detail: `Route: ${num(f.route.km, 1)} km on ${segs}.\nAshghal: {Ashghal reply}\nSplicing: {Splicing slot}\nRoute check: {Route check}\nTerm: 3 years, set-up waived after a person's approval.` },
        { type: "end", status: "completed", summary: fit(`${f.short}'s link confirmed and splicing booked${ref}`, 200) },
        { type: "end", status: "needs_attention", label: "declined", summary: fit(`The set-up waiver was not approved: Noor Al-Jaber calls ${f.short} with the standard terms`, 200) },
      ],
      caps,
    ),
  });
}

// ---------- Private networks: a hospital or university campus on its own fibre ring ----------
const CAMPUSES = {
  hmc: { client: "ACC-HMC", site: "SITE-HMC", name: "Hamad Medical City", kind: "hospital campus", buildings: ["Hamad General Hospital", "the Heart Hospital", "the Women's Wellness and Research Center", "Rumailah Hospital", "the National Center for Cancer Care and Research"], uses: "patient records, imaging and nurse-call systems" },
  education: { client: "ACC-QF", site: "POP-QF", name: "Education City", kind: "university campus", buildings: ["Qatar National Library", "Hamad Bin Khalifa University", "Weill Cornell Medicine-Qatar", "Texas A&M University at Qatar", "the Student Center"], uses: "teaching, research data and campus security" },
  energy: { client: "ACC-QE", site: "POP-RL", name: "Ras Laffan Industrial City", kind: "industrial campus", buildings: ["the operations centre", "the North Field East control building", "the fire station", "the port control tower", "the staff village"], uses: "plant control, safety systems and CCTV" },
};
const TRENCH_PER_KM = 165_000;

/** The campus story's facts: the campus, its feed from the network, a second uplink that shares no cable, the ring and the build. */
export function campusFacts(args = {}) {
  const key = Object.hasOwn(CAMPUSES, args.campus ?? "") ? args.campus : "hmc";
  const c = CAMPUSES[key];
  const client = CLIENT[c.client];
  const site = SITE[c.site];
  const feeds = NETWORK.segments.filter((s) => s.from === site.id || s.to === site.id);
  const feed = feeds[0] ?? null;
  const firstId = feed ? (feed.from === site.id ? feed.to : feed.from) : CO_ORDER.slice().sort((a, b) => haversine([SITE[a].lat, SITE[a].lon], [site.lat, site.lon]) - haversine([SITE[b].lat, SITE[b].lon], [site.lat, site.lon]))[0];
  const second = NETWORK.sites
    .filter((s) => ["co", "pop"].includes(s.kind) && s.id !== firstId && s.id !== site.id)
    .map((s) => ({ s, km: haversine([s.lat, s.lon], [site.lat, site.lon]) }))
    .sort((a, b) => a.km - b.km)[0];
  const secondKm = Math.round(second.km * 1.25 * 10) / 10;
  const ringKm = Math.round(c.buildings.length * 0.55 * 10) / 10;
  const newOnCampusKm = Math.round(ringKm * 0.3 * 10) / 10;
  const joints = c.buildings.length * 24 + 2 * 24;
  const build = roundTo((newOnCampusKm + secondKm) * TRENCH_PER_KM + joints * PER_JOINT + CALL_OUT * 2, 100);
  const q = quote({ product: "P2P-2", distanceKm: Math.max(1, ringKm / 2), connections: c.buildings.length + 2 });
  return {
    campus: key,
    name: c.name,
    kind: c.kind,
    uses: c.uses,
    buildings: c.buildings,
    client: client.id,
    short: client.short,
    clientName: client.name,
    contact: contactOf(client.id),
    site: site.id,
    siteName: site.name,
    feed: feed?.id ?? null,
    first: firstId,
    firstName: siteName(firstId),
    firstKm: Math.round((feed?.lengthKm ?? haversine([SITE[firstId].lat, SITE[firstId].lon], [site.lat, site.lon])) * 10) / 10,
    second: second.s.id,
    secondName: second.s.name,
    secondKm,
    ringKm,
    newOnCampusKm,
    joints,
    build,
    mrc: q.mrc,
    nrc: q.nrc,
  };
}

function campusStory(f, caps) {
  const cables = f.feed ? `cable ${f.feed}` : `the cables at ${f.firstName}`;
  return scenario({
    name: `${f.short}: a private fibre network for ${f.name}`,
    description: `${f.clientName} wants its ${f.kind} on a private fibre ring. Reem designs the ring and two uplinks that share no cable, Aya reads the network, Basel and Ziad agree permits and crews with Ashghal and Gulf FiberWorks over A2A, the duty engineer surveys the campus with ${f.short}'s team, a person approves the build and Lina sends the proposal.`,
    leadAgent: "frontoffice",
    steps: compile(
      [
        { type: "task", agent: "frontoffice", title: fit(`Design ${f.name}'s private ring`, 80), detail: fit(`A 144-fibre ring of ${num(f.ringKm, 1)} km joining ${plural(f.buildings.length, "building")} (${f.buildings[0]} and ${f.buildings.length - 1} more), ${num(f.newOnCampusKm, 1)} km of it in new duct. Two uplinks that share no cable: ${f.firstName} over ${cables} (${num(f.firstKm, 1)} km), and a new ${num(f.secondKm, 1)} km duct to ${f.secondName}.`, 400) },
        { type: "data", agent: "aya", title: fit(`Read the network around ${f.siteName}`, 120), question: fit(`Which cables near ${f.siteName} have spare fibres, and which dig permits are active within a kilometre of it in the next six weeks?`, 400), capture: "Network check" },
        {
          side: [
            { type: "partner", agent: "basel", partner: "ashghal-permits", title: "Ask Ashghal for the duct permits", message: `QNBN is building a private fibre ring at ${f.name}: ${num(f.newOnCampusKm, 1)} km of new duct on the campus and a new ${num(f.secondKm, 1)} km duct from the campus to ${f.secondName}, near ${cables}. Which excavation permits are active or planned there in the next six weeks, and which road-opening permits do we need?`, capture: "Ashghal permits" },
            { type: "partner", agent: "ziad", partner: "gulf-fiberworks", title: "Price the civil works and splicing", message: `Private campus network at ${f.name}: ${num(f.newOnCampusKm + f.secondKm, 1)} km of micro-trenched duct, a 144-fibre ring through ${plural(f.buildings.length, "building")}, ${f.joints} fibre joints and an OTDR test per building. What is your price at the framework rates, your earliest start and the crew?`, capture: "Works quote" },
          ],
          agent: "frontoffice",
          title: "Permits and works, side by side",
        },
        { type: "human", agent: "transport", to: "c_duty_engineer", title: fit(`Walk ${f.name} with ${f.short}'s IT team`, 120), message: fit(`Survey ${f.name} with ${f.short}'s IT team for the 144-fibre ring: the building entries, the equipment rooms and the duct routes at ${and(f.buildings)}. Confirm the second uplink's route to ${f.secondName} and write anything that changes the design in the note.`, 800), dueMinutes: 240, capture: "Survey notes", otherwise: "@nosurvey", sla: { minutes: 240, escalateTo: "c_account_manager", message: `The survey of ${f.name} is not done yet: please agree a time with ${f.short}'s IT team.` } },
        { type: "approval", agent: "ziad", title: fit(`Approve the build of ${f.short}'s private network at ${f.name}`, 120), op: "po.approve", amount: f.build, signOff: true, detail: fit(`${num(f.newOnCampusKm + f.secondKm, 1)} km of new duct (${qar(TRENCH_PER_KM)} a km), ${f.joints} joints at QAR ${PER_JOINT} and two call-outs; ${f.short} pays ${qar(f.mrc)} a month over the term.`, 400), otherwise: "@declined" },
        {
          type: "email",
          agent: "lina",
          to: f.contact,
          subject: fit(`Your private fibre network at ${f.name}: QNBN's proposal`, 120),
          message: `Dear {recipient},\n\nThank you for walking the campus with our engineer. QNBN proposes a private 144-fibre ring for ${f.name}, joining ${and(f.buildings)} (${num(f.ringKm, 1)} km), for your ${f.uses}.\n\nTwo uplinks that share no cable: ${f.firstName} (${num(f.firstKm, 1)} km) and a new ${num(f.secondKm, 1)} km route to ${f.secondName}.\nSurvey: {Survey notes}\nPermits: {Ashghal permits}\nWorks: {Works quote}\n\nPrice at QNBN's tariff R-02: ${qar(f.mrc)} a month and ${qar(f.nrc)} set-up; QNBN builds and maintains the ring, with OTDR monitoring around the clock.\n\n{agent}, QNBN Wholesale & Enterprise`,
        },
        d365Record(caps, { agent: "lina", title: "Record the proposal as an opportunity", table: "opportunity", fields: { name: `${f.short} · private network at ${f.name}`, client: f.client, value: yearly(f.mrc), probability: 60, stage: "Propose", product: "P2P-2", description: `144-fibre ring through ${f.buildings.length} buildings, two uplinks that share no cable; ${qar(f.mrc)} a month, ${qar(f.nrc)} set-up; build of ${qar(f.build)} approved. Survey: {Survey notes}.` }, capture: "Opportunity" }),
        { type: "d365", agent: "frontoffice", title: fit(`${f.short}: private network proposal for ${f.name}`, 120), detail: `Ring: ${num(f.ringKm, 1)} km, ${f.buildings.length} buildings; uplinks ${f.firstName} and ${f.secondName}.\nSurvey: {Survey notes}\nPermits: {Ashghal permits}\nWorks: {Works quote}\nNetwork: {Network check}` },
        { type: "end", status: "completed", summary: fit(`${f.short}'s private network at ${f.name} designed, surveyed, approved and proposed`, 200) },
        { type: "end", status: "needs_attention", label: "declined", summary: fit(`The build was not approved: Noor Al-Jaber reviews the design with ${f.short}`, 200) },
        { type: "end", status: "needs_attention", label: "nosurvey", summary: "The campus survey did not happen: Karim books another visit with the client" },
      ],
      caps,
    ),
  });
}

// ---------- Colocation: space and escorted access in a central office ----------
const COLO_CLIENTS = ["ACC-GOOGLE", "ACC-MSFT", "ACC-VODAFONE", "ACC-OOREDOO"];
const COLO = PRODUCTS.COLO;
const XC = PRODUCTS.XC;

/** What a client has in each central office (racks, cross-connects, CO-CO links): QNBN lets only those clients in. */
function presenceOf(clientId) {
  const mine = qnbn.services({ client: clientId, limit: 5000 }).items.filter((s) => s.status !== "ceased" && ["COLO", "XC", "CO-CO"].includes(s.product));
  return CO_ORDER.map((co) => {
    const here = mine.filter((s) => s.aEnd === co || s.bEnd === co);
    return { co, racks: here.filter((s) => s.product === "COLO"), xcs: here.filter((s) => s.product === "XC").length, links: here.filter((s) => s.product === "CO-CO").length };
  }).filter((x) => x.racks.length || x.xcs || x.links);
}

/** The colocation story's facts: a client already in a central office (named, or the first of the hyperscalers and operators) and its new racks. */
export function colocationFacts(args = {}) {
  const racks = Math.max(1, Math.min(6, Math.round(Number(args.racks) || 2)));
  const candidates = args.client && CLIENT[args.client] ? [args.client] : COLO_CLIENTS;
  let pick = null;
  for (const id of candidates) {
    const here = presenceOf(id);
    const at = (args.site && here.find((x) => x.co === args.site)) || here[0];
    if (at) {
      pick = { client: id, ...at };
      break;
    }
  }
  pick ??= { client: "ACC-OOREDOO", co: "CO-WB", racks: [], xcs: 0, links: 0 };
  const client = CLIENT[pick.client];
  // The new racks go next to the client's own (rack 4C-15 → 4C-16, 4C-17), else in the hall kept for new clients.
  const last = pick.racks.map((s) => /rack (\d+)([A-Z])-(\d+)/.exec(s.name)).filter(Boolean).sort((a, b) => Number(b[3]) - Number(a[3]))[0];
  const positions = Array.from({ length: racks }, (_, i) => (last ? `${last[1]}${last[2]}-${String(Number(last[3]) + i + 1).padStart(2, "0")}` : `2B-${String(5 + i).padStart(2, "0")}`));
  const crossConnects = 2;
  return {
    client: client.id,
    short: client.short,
    clientName: client.name,
    contact: contactOf(client.id),
    contactName: personName(client.contact) ?? null,
    site: pick.co,
    siteName: siteName(pick.co),
    has: { racks: pick.racks.length, xcs: pick.xcs, links: pick.links },
    racks,
    positions,
    crossConnects,
    kw: racks * RACK_KW,
    monthly: racks * COLO.flat + crossConnects * XC.flat,
    setup: racks * COLO.nrc + crossConnects * XC.nrc,
  };
}

function colocationStory(f, caps) {
  const where = `${f.siteName}`;
  const racks = `rack${f.racks === 1 ? "" : "s"} ${and(f.positions)}`;
  const has = [[f.has.racks, "rack"], [f.has.xcs, "cross-connect"], [f.has.links, "CO-CO link"]].filter(([n]) => n > 0).map(([n, what]) => plural(n, what));
  return scenario({
    name: `${f.short}: ${count(f.racks, "new rack")} and access at ${where}`,
    description: `${f.clientName} needs more space in ${where}. Lina takes the request, Aya checks the site, Yousef asks Kahramaa's grid agent about the power over A2A, a person signs off the space, Yousef books the escorted visit, the facilities manager prepares the racks and Lina tells ${f.short} it is ready.`,
    leadAgent: "lina",
    steps: compile(
      [
        { type: "task", agent: "lina", title: fit(`Take ${f.short}'s request: ${count(f.racks, "rack")} at ${where}`, 80), detail: fit(`${f.short} ${has.length ? `already has ${and(has)} at` : "is new to"} ${where}. New: ${racks} (${RACK_KW} kW each) and ${count(f.crossConnects, "cross-connect")}: ${qar(f.monthly)} a month and ${qar(f.setup)} set-up at QNBN's colocation offer.`, 400) },
        { type: "data", agent: "aya", title: fit(`Check ${where}: what ${f.short} has and what is open`, 120), question: fit(`What does ${f.clientName} have at ${where} today (racks, cross-connects, CO-CO links), and are any trouble tickets, planned works or access visits open there?`, 400), capture: "Site check" },
        { type: "partner", agent: "operations", partner: "kahramaa-grid", title: fit(`Check the power at ${where} with Kahramaa`, 100), message: `QNBN is installing ${count(f.racks, "client rack")} (${f.kw} kW) at ${where} over the next week. Is any planned or unplanned power outage due at its substation, and what is the typical restoration time?`, capture: "Kahramaa reply" },
        { type: "approval", agent: "finance", title: fit(`Allocate ${racks} at ${where} to ${f.short}`, 120), op: "charge.post", amount: f.setup, signOff: true, detail: fit(`Space and power in a central office are finite, so a person signs off ${racks} (${f.kw} kW in all) for ${f.short} and the ${qar(f.setup)} set-up charge.`, 400), otherwise: "@declined" },
        { type: "record", agent: "operations", title: fit(`Request escorted access for ${f.short}'s installers`, 120), record: { action: "access.request", client: f.client, site: f.site, text: `Install ${racks} and patch ${count(f.crossConnects, "cross-connect")}`, ...(f.contactName ? { contact: f.contactName } : {}) } },
        { type: "human", agent: "operations", to: "c_co_facilities", title: fit(`Prepare ${racks} and the escort for {Access request}`, 120), message: fit(`Prepare ${racks} at ${where} (${RACK_KW} kW each, labelled and earthed) and book the escort and permit to work for ${f.short}'s installers, visit {Access request}. Write the escort's name and anything the installers must know in the note.`, 800), dueMinutes: 120, capture: "Facilities note", otherwise: "@noprep", sla: { minutes: 120, escalateTo: "c_noc_manager", message: `${f.short}'s racks at ${where} are not prepared yet and the installers' visit is booked: please check with the facilities team.` } },
        { type: "record", agent: "operations", title: "Approve the visit {Access request}", record: { action: "access.decide", id: "{Access request}", decision: "Approved", text: "Racks prepared and escort booked" } },
        {
          type: "email",
          agent: "lina",
          to: f.contact,
          subject: fit(`Your new racks at ${where} are ready`, 120),
          message: `Dear {recipient},\n\nYour new space at ${where} is ready: ${racks}, ${RACK_KW} kW each, and ${count(f.crossConnects, "cross-connect")} to your existing links.\n\nYour installers' visit: {Access request}, with a QNBN escort and permit to work.\nFrom our facilities team: {Facilities note}\nPower: {Kahramaa reply}\n\nPrice at QNBN's colocation offer: ${qar(f.monthly)} a month and ${qar(f.setup)} set-up.\n\n{agent}, QNBN Wholesale & Enterprise`,
        },
        d365Record(caps, { agent: "lina", title: "Record the won opportunity", table: "opportunity", fields: { name: `${f.short} · ${count(f.racks, "rack")} at ${where}`, client: f.client, value: yearly(f.monthly), probability: 100, stage: "Close", status: "Won", product: "COLO", description: `${cap(racks)}, ${f.kw} kW, ${count(f.crossConnects, "cross-connect")}: ${qar(f.monthly)} a month, ${qar(f.setup)} set-up. Visit {Access request}.` }, capture: "Opportunity" }),
        { type: "d365", agent: "lina", title: fit(`${f.short}: ${count(f.racks, "rack")} at ${where} allocated, visit {Access request} approved`, 120), detail: `${cap(racks)} (${f.kw} kW)\nSite: {Site check}\nPower: {Kahramaa reply}\nFacilities: {Facilities note}\nVisit: {Access request} · {Access decision}` },
        { type: "end", status: "completed", summary: fit(`${f.short}'s ${count(f.racks, "rack")} at ${where} are ready · visit {Access request} approved`, 200) },
        { type: "end", status: "needs_attention", label: "declined", summary: fit(`The space was not signed off: Lina offers ${f.short} another position or central office`, 200) },
        { type: "end", status: "needs_attention", label: "noprep", summary: "The racks are not prepared yet: the facilities manager sets a new visit date" },
      ],
      caps,
    ),
  });
}

// ---------- FTTH: a new residential building on fibre, open to every operator ----------
const TAKE_UP = 0.7;
const GPON_HOME = PRODUCTS.GPON.perHome ?? 40;

/** The building story's facts: a development handing over (named, or the first), today's building, its OLT and lead-in, the build. */
export function ftthFacts(args = {}, now = Date.now()) {
  const withHomes = DEVELOPMENTS.filter((d) => d.homes > 0 && d.buildings > 0);
  const dev = (args.development && withHomes.find((d) => d.id === args.development)) || withHomes.find((d) => /hand/i.test(d.status)) || withHomes[0];
  const muni = MUNICIPALITIES.find((m) => m.id === dev.municipality);
  const from = [dev.lat, dev.lon];
  const hub = (muni?.hubs ?? CO_ORDER).filter((h) => SITE[h]).sort((a, b) => haversine(from, [SITE[a].lat, SITE[a].lon]) - haversine(from, [SITE[b].lat, SITE[b].lon]))[0];
  const closure = NETWORK.closures.map((c) => ({ c, km: haversine(from, [c.lat, c.lon]) })).sort((a, b) => a.km - b.km)[0];
  // A building is fed from the nearest chamber of the access network that serves it (a few hundred metres at most): the
  // splice closure named when it is that close, else the trunk route that feeds the area.
  const near = closure && closure.km * 1.2 <= 0.4;
  const number = 1 + (hash(`${dev.id}:${dohaDay(now)}`) % dev.buildings);
  const homes = Math.max(4, Math.round(dev.homes / dev.buildings));
  const [area, district] = dev.name.includes(" · ") ? dev.name.split(" · ") : [muni?.name ?? "Doha", dev.name];
  const perHome = muni?.capexPerHome ?? 1600;
  return {
    development: dev.id,
    devName: dev.name,
    building: `Building ${number}, ${district}`,
    place: `building ${number} in ${district} (${area})`,
    status: dev.status,
    municipality: muni?.name ?? area,
    hub,
    hubName: siteName(hub),
    homes,
    floors: Math.max(2, Math.ceil(homes / 4)),
    splitters: Math.max(1, Math.ceil(homes / 32)),
    manhole: near ? closure.c.manhole : null,
    cable: closure?.c.segment ?? null,
    leadM: near ? Math.max(60, roundTo(closure.km * 1000 * 1.2, 10)) : 120 + (hash(`lead:${dev.id}:${number}`) % 16) * 10,
    perHome,
    build: roundTo(homes * perHome, 100),
    yearly: Math.round(homes * TAKE_UP * GPON_HOME * 12),
    days: Math.max(4, Math.min(12, Math.ceil(homes / 8))),
    rfsAt: addWorkingDays(now, Math.max(4, Math.min(12, Math.ceil(homes / 8))) + 2),
    startAt: addWorkingDays(now, 2),
  };
}

function ftthStory(f, caps) {
  const lead = f.manhole ? `a ${num(f.leadM)} m lead-in from manhole ${f.manhole} on cable ${f.cable}` : `a ${num(f.leadM)} m lead-in from the nearest access chamber${f.cable ? `, fed by cable ${f.cable}` : ""}`;
  const notice = (to) => ({
    type: "email",
    agent: "lina",
    to,
    subject: fit(`${f.building}: ${f.homes} homes ready for your orders from ${shortDay(f.rfsAt)}`, 120),
    message: `Dear {recipient},\n\nQNBN is connecting ${f.place}: ${f.homes} flats on ${f.floors} floors, served by the OLT at ${f.hubName}. Every flat gets a fibre outlet tested end to end, and every operator can take residents' orders from ${dayText(f.rfsAt)}, on the same wholesale terms (GPON access, ${qar(GPON_HOME)} a home a month).\n\nPermit: {Ashghal permit}\nWorks: {Works plan}\n\nThe same notice goes to every operator at the same time.\n\n{agent}, QNBN Wholesale & Enterprise`,
  });
  return scenario({
    name: `FTTH: ${f.building} on fibre for every operator`,
    description: `A new residential building in ${f.devName} is handing over. Aya plans the fibre from the OLT at ${f.hubName}, Basel gets Ashghal's permit and Ziad books Gulf FiberWorks over A2A, a person approves the build, Karim schedules the works and Lina tells every operator at the same time.`,
    leadAgent: "frontoffice",
    steps: compile(
      [
        { type: "task", agent: "aya", title: fit(`Plan ${f.building}: ${f.homes} homes on fibre`, 80), detail: fit(`${f.devName} (${f.status.toLowerCase()}): ${f.homes} flats on ${f.floors} floors. GPON from the OLT at ${f.hubName}, ${f.splitters} × 1:32 splitter${f.splitters === 1 ? "" : "s"} in the basement and ${lead}. Ready for service ${dayText(f.rfsAt)}.`, 400) },
        {
          side: [
            { type: "partner", agent: "basel", partner: "ashghal-permits", title: "Ask Ashghal for the lead-in permit", message: `QNBN is connecting a new residential building in ${f.devName} with ${lead}. Which excavation permits are active or planned near cable ${f.cable ?? "the route"} in the next three weeks, and can you confirm the road-opening permit for the lead-in?`, capture: "Ashghal permit" },
            { type: "partner", agent: "ziad", partner: "gulf-fiberworks", title: "Book the in-building works", message: `In-building fibre for ${f.homes} flats on ${f.floors} floors in ${f.devName}: the riser and floor cabling, ${f.splitters} splitter${f.splitters === 1 ? "" : "s"}, ${lead}, and an OTDR test per floor. Which crew, which dates, and the work order number?`, capture: "Works plan" },
          ],
          agent: "frontoffice",
          title: "Permit and works, side by side",
        },
        { type: "approval", agent: "ziad", title: fit(`Approve the fibre build in ${f.building}`, 120), op: "po.approve", amount: f.build, signOff: true, detail: fit(`${f.homes} homes at ${qar(f.perHome)} a home passed (${f.municipality}'s build cost); wholesale access brings about ${qar(f.yearly)} a year at ${Math.round(TAKE_UP * 100)}% take-up, and every home is ready on the day residents move in.`, 400), otherwise: "@declined" },
        { type: "task", agent: "transport", title: "Schedule the works with the developer's site team", detail: fit(`Riser and floors over ${f.days} working days from ${shortDay(f.startAt)}; the lead-in under one night road closure; every flat's outlet tested; ready for service ${shortDay(f.rfsAt)}. Crew: {Works plan}`, 400) },
        d365Record(caps, { agent: "frontoffice", title: "Raise the in-building work order", table: "workorder", fields: { title: `In-building fibre: ${f.building} (${f.homes} homes)`, vendor: "Gulf FiberWorks", workType: "Fibre cabling", site: `${f.building}, ${f.devName}`, cost: f.build, status: "Requested", notes: `${f.floors} floors, ${f.splitters} splitter${f.splitters === 1 ? "" : "s"}, ${lead}. Works: {Works plan}. Permit: {Ashghal permit}.` }, capture: "Work order" }),
        notice("c_ooredoo"),
        notice("c_vodafone"),
        { type: "d365", agent: "frontoffice", title: fit(`FTTH: ${f.building}, ${f.homes} homes passed, open to every operator`, 120), detail: `OLT ${f.hubName}; ${lead}.\nPermit: {Ashghal permit}\nWorks: {Works plan}\nOperators told at the same time: Ooredoo and Vodafone Qatar.` },
        { type: "end", status: "completed", summary: fit(`${f.building}: ${f.homes} homes on fibre, every operator told · ready ${shortDay(f.rfsAt)}`, 200) },
        { type: "end", status: "needs_attention", label: "declined", summary: "The build was not approved: the rollout manager reviews the building in the next plan" },
      ],
      caps,
    ),
  });
}

// ---------- International: GBI capacity for a carrier ----------
const ROUTES = {
  IN: { dest: "Mumbai", path: ["QB", "S2", "S11", "S13"], protection: ["QB", "S1", "S11", "S13"] },
  EU: { dest: "Milan, over MENA", path: ["QB", "S1", "S11", "S12", "MENA"], protection: ["QB", "S2", "S11", "S12", "MENA"] },
  AE: { dest: "Fujairah", path: ["QB", "S2"], protection: ["QB", "S1"] },
  KW: { dest: "Kuwait City", path: ["QB", "S3", "S6", "S8", "S9"], protection: null },
};
const CARRIERS = ["ACC-VODAFONE", "ACC-OOREDOO", "ACC-GOOGLE", "ACC-MSFT"];
const GBPS = 100;
const TERM_DISCOUNT = 0.05;

/** The capacity story's facts: the carrier, the route on GBI's cables, the spare on it and the price of a protected 100G wave. */
export function internationalFacts(args = {}, now = Date.now()) {
  const carrier = CARRIERS.includes(args.carrier) ? args.carrier : CARRIERS[0];
  const to = Object.hasOwn(ROUTES, args.to ?? "") ? args.to : "IN";
  const r = ROUTES[to];
  const { SEGMENTS = [], LOAD = {}, CIRCUITS = [] } = INTERNATIONAL ?? {};
  const segments = Array.isArray(SEGMENTS) ? table(SEGMENTS) : SEGMENTS;
  const seg = (id) => segments[id] ?? null;
  const km = Math.round(r.path.reduce((sum, id) => sum + (seg(id)?.lengthKm ?? 0), 0));
  const spare = Math.min(...r.path.map((id) => LOAD[id]?.spare ?? 0));
  const busiest = r.path.reduce((a, id) => ((LOAD[id]?.spare ?? Infinity) < (LOAD[a]?.spare ?? Infinity) ? id : a), r.path[0]);
  const like = CIRCUITS.filter((c) => c.to === to && c.gbps === GBPS && c.monthlyQar);
  const list = like.length ? roundTo((like.reduce((s, c) => s + c.monthlyQar, 0) / like.length) * (r.protection ? 1.03 : 1), 1000) : roundTo(r.path.reduce((s, id) => s + (seg(id)?.rateQar ?? 0), 0) * GBPS * 0.9, 1000);
  const client = CLIENT[carrier];
  const plain = (id) => String(seg(id)?.name ?? id).split(":")[0].trim();
  const subsea = r.path.filter((id) => id !== "QB");
  const spareRoute = r.protection ? r.protection.filter((id) => !r.path.includes(id)) : [];
  return {
    carrier,
    short: client.short,
    clientName: client.name,
    contact: contactOf(carrier),
    partner: OPERATOR_NOC[carrier] ?? null,
    to,
    dest: r.dest,
    path: r.path,
    protection: r.protection,
    names: r.path.map((id) => seg(id)?.name ?? id),
    via: and(subsea.map((id) => `the ${plain(id)}`)),
    guarded: spareRoute.length ? `protected on the ${and(spareRoute.map(plain))}` : null,
    km,
    rttMs: Math.round(((km * 2 * 5) / 1000 + 0.4) * 10) / 10,
    spare,
    busiest,
    list,
    price: roundTo(list * (1 - TERM_DISCOUNT), 100),
    discountYear: roundTo(list * TERM_DISCOUNT * 12, 100),
    rfsAt: addWorkingDays(now, 5),
  };
}

function internationalStory(f, caps) {
  const route = f.path.join(" → ");
  const guard = f.protection ? `protected on ${f.protection.join(" → ")}` : "restorable by GBI's subsea NOC";
  const plainGuard = f.guarded ?? "restorable by GBI's subsea NOC";
  return scenario({
    name: `GBI: ${f.short}'s 100G to ${f.dest}`,
    description: `${f.clientName} asks for international capacity. Lina takes the request, Aya reads GBI's spare capacity, Yousef checks the power with Kahramaa over A2A${f.partner ? ` while Reem agrees the hand-off with ${f.short}'s NOC agent` : ""}, GBI's subsea NOC reserves the wavelength, a person approves the term price and Lina confirms it.`,
    leadAgent: "lina",
    steps: compile(
      [
        { type: "task", agent: "lina", title: fit(`Take ${f.short}'s request: 100G to ${f.dest}`, 80), detail: fit(`A 100G wavelength Doha → ${f.dest} on GBI: ${f.via} (${num(f.km)} km, about ${num(f.rttMs, 1)} ms round trip), ${plainGuard}. Hand-off in the Msheireb CO meet-me room over cable LS-MS-01. List price ${qar(f.list)} a month, in line with the other 100G waves on this route.`, 400) },
        { type: "data", agent: "aya", title: "Read GBI's spare capacity on the route", question: fit(`How much spare capacity is left on GBI segments ${and(f.path)}, and which circuits share them?`, 400), capture: "Capacity check" },
        {
          side: [
            { type: "partner", agent: "operations", partner: "kahramaa-grid", title: "Check the power at the landing station", message: "QNBN and GBI light a new 100G wavelength at the Doha landing station (LS-GBI) and Msheireb CO in the next week. Is any planned or unplanned power outage due at either site's substation, and what is the typical restoration time?", capture: "Kahramaa reply" },
            f.partner ? { type: "partner", agent: "frontoffice", partner: f.partner, title: fit(`Agree the hand-off with ${f.short}'s NOC`, 100), message: `Your new 100G wavelength to ${f.dest} hands off in QNBN's Msheireb CO meet-me room over cable LS-MS-01. Which of your services ride LS-MS-01 today, and can you hold their traffic on your own paths during a 30-minute cross-connect window?`, capture: `${f.short} NOC reply` } : null,
          ],
          agent: "lina",
          title: f.partner ? `Kahramaa and ${f.short}'s NOC, side by side` : "Check the power with Kahramaa",
        },
        { type: "human", agent: "operations", to: "c_gbi_noc", title: fit(`Reserve the 100G wavelength on ${route}`, 120), message: fit(`Please reserve a 100G wavelength for ${f.clientName} Doha → ${f.dest} on ${route}, ${guard}. ${f.busiest} has the least spare (${num(f.spare)} Gbps). Confirm the channel, the spare left afterwards and the light-up date in the note.`, 800), dueMinutes: 180, capture: "GBI reservation", otherwise: "@noreserve", sla: { minutes: 180, escalateTo: "c_noc_manager", message: `GBI's subsea NOC has not confirmed ${f.short}'s 100G to ${f.dest} yet: please call Lars Henriksen.` } },
        { type: "approval", agent: "finance", title: fit(`Agree ${f.short}'s 100G to ${f.dest} at ${qar(f.price)} a month for 3 years`, 120), op: "fee.waive", amount: f.discountYear, signOff: true, detail: fit(`5% under the ${qar(f.list)} list price for a 3-year term: ${qar(f.discountYear)} a year, against a new ${qar(f.price * 12)} a year of international revenue.`, 400), otherwise: "@declined" },
        {
          type: "email",
          agent: "lina",
          to: f.contact,
          subject: fit(`Your 100G wavelength Doha → ${f.dest}: confirmed`, 120),
          message: `Dear {recipient},\n\nThank you for your order. Your 100G wavelength from Doha to ${f.dest} runs on GBI's cable system: ${f.via}, about ${num(f.rttMs, 1)} ms round trip, ${plainGuard}.\n\nGBI's subsea NOC: {GBI reservation}\nHand-off: QNBN's Msheireb CO meet-me room, ready for service ${dayText(f.rfsAt)}.\n\nPrice: ${qar(f.price)} a month for a 3-year term (5% under list).\n\n{agent}, QNBN Wholesale & Enterprise`,
        },
        d365Record(caps, { agent: "lina", title: "Record the won opportunity", table: "opportunity", fields: { name: `${f.short} · 100G Doha → ${f.dest}`, client: f.carrier, value: yearly(f.price), probability: 100, stage: "Close", status: "Won", description: `${route}, ${guard}; ${qar(f.price)} a month for 3 years (${qar(f.price * 12)} a year). GBI: {GBI reservation}.` }, capture: "Opportunity" }),
        { type: "d365", agent: "lina", title: fit(`${f.short}: 100G Doha → ${f.dest} confirmed`, 120), detail: `Route: ${route} (${num(f.km)} km); ${guard}.\nCapacity: {Capacity check}\nGBI: {GBI reservation}\nPower: {Kahramaa reply}${f.partner ? `\n${f.short} NOC: {${f.short} NOC reply}` : ""}` },
        { type: "end", status: "completed", summary: fit(`${f.short}'s 100G to ${f.dest} reserved, priced and confirmed · ready ${shortDay(f.rfsAt)}`, 200) },
        { type: "end", status: "needs_attention", label: "declined", summary: fit(`The term price was not approved: Lina offers ${f.short} the list price`, 200) },
        { type: "end", status: "needs_attention", label: "noreserve", summary: "GBI could not reserve the wavelength yet: Lina offers another route or date" },
      ],
      caps,
    ),
  });
}

// ---------- the playbooks ----------
const nowOf = (ctx) => (Number.isFinite(toMs(ctx?.now)) ? toMs(ctx.now) : Date.now());
const VALUE_ZERO = { revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 0, hoursReturned: 0 };

/**
 * Each line's story: the facts it takes from the records (`facts`), the mission it builds (`story`), what the Services
 * page shows on its "Run it now" (`title`, `list`), the arguments that start the same story (`args`) and the value it
 * delivers on the expected basis (`value`: days sooner, people's hours and late-supply compensation avoided).
 */
const STORIES = {
  "services.ugn.new-site": {
    line: "ugn",
    label: "Connect a new government site",
    describe: "Reem designs the site on the live network, Basel and Ziad agree permits and crews with Ashghal's and Gulf FiberWorks' agents, a person signs off the work order, the duty engineer witnesses the acceptance test and Layla keeps the ministry informed",
    agents: ["frontoffice", "aya", "basel", "ziad", "transport", "concierge"],
    facts: (args) => ugnFacts(args),
    story: ugnStory,
    args: (f) => (f.order ? { order: f.order } : {}),
    context: (f) => `New UGN site: ${f.short} · ${f.place}`,
    title: (f) => `${f.short} · ${f.place} ↔ ${f.aName}`,
    list: (f) => [f.order ?? "New request", `${num(f.route.km, 1)} km on ${plural(f.route.segments.length, "cable")}`, `Committed ${shortDay(f.committedAt)}`],
    value: (f) => ({ daysSaved: 3, hoursReturned: 14, creditsAvoidedQar: creditsAvoided(f.mrc, 3) }),
    phases: [
      [/side by side|Ask Ashghal/i, "permits"],
      [/Book the splicing crew|work order|route, permits and dates/i, "build"],
      [/on to splicing|acceptance test/i, "accept"],
      [/Hand over|is live/i, "handover"],
      [/Design the connection|Read the route/i, "design"],
    ],
  },
  "services.operators.tower-batch": {
    line: "operators",
    label: "Build a batch of 5G backhaul links",
    describe: "Lina takes the operator's batch, Reem agrees the night windows with its NOC's agent, Basel and Ziad get Ashghal's permits and Gulf FiberWorks' crews side by side, a person approves the night shifts and Karim schedules the crews",
    agents: ["lina", "frontoffice", "aya", "basel", "ziad", "transport"],
    facts: (args, now) => towerFacts(args, now),
    story: towerStory,
    args: (f) => ({ operator: f.short }),
    context: (f) => `${f.short}: ${count(f.sites.length, "5G site")} on fibre`,
    title: (f) => `${f.short} · ${count(f.sites.length, "new 5G site")}`,
    list: (f) => [and(f.sites.slice(0, 3).map((s) => s.cell ?? s.order).filter(Boolean)) + (f.sites.length > 3 ? ` and ${f.sites.length - 3} more` : ""), count(f.nights, "night"), `${qar(f.mrcTotal)} a month`],
    value: (f) => ({ daysSaved: 4, hoursReturned: 6 + 2 * f.sites.length, creditsAvoidedQar: creditsAvoided(f.mrcTotal, 4) }),
    phases: [
      [/Take .*batch|night windows/i, "plan"],
      [/Check the fibres/i, "design"],
      [/side by side|Ask Ashghal|night crews|night splicing shifts|Schedule the crews|work order|build plan|planned and crewed/i, "permits"],
    ],
  },
  "services.enterprise.new-link": {
    line: "enterprise",
    label: "Deliver an enterprise link",
    describe: "Reem designs the link, Aya and Basel check the route with Ashghal's agent, a person approves the term offer, Lina sends the quote, Ziad books Gulf FiberWorks and Layla confirms on WhatsApp",
    agents: ["frontoffice", "aya", "basel", "finance", "lina", "ziad", "concierge"],
    facts: (args, now) => enterpriseFacts(args, now),
    story: enterpriseStory,
    args: (f) => (f.order ? { order: f.order } : {}),
    context: (f) => `${f.short}: ${f.title}`,
    title: (f) => `${f.short} · ${f.title}`,
    list: (f) => [f.order ?? "New request", `${num(f.route.km, 1)} km`, `${qar(f.mrc)} a month`],
    value: (f) => ({ daysSaved: 2, hoursReturned: 9, creditsAvoidedQar: creditsAvoided(f.mrc, 2) }),
    phases: [
      [/Design the link|Check the route/i, "enquiry"],
      [/Ask Ashghal|set-up fee|Your quote/i, "quote"],
      [/Book splicing|Move .* on to|won opportunity|confirmed/i, "survey"],
    ],
  },
  "services.private.campus": {
    line: "private",
    label: "Build a private campus network",
    describe: "Reem designs the ring and two uplinks that share no cable, Aya reads the network, Basel and Ziad agree permits and works with Ashghal's and Gulf FiberWorks' agents, the duty engineer surveys the campus, a person approves the build and Lina sends the proposal",
    agents: ["frontoffice", "aya", "basel", "ziad", "transport", "lina"],
    facts: (args) => campusFacts(args),
    story: campusStory,
    args: (f) => ({ campus: f.campus }),
    context: (f) => `${f.short}: private network at ${f.name}`,
    title: (f) => `${f.short} · ${f.name}`,
    list: (f) => [plural(f.buildings.length, "building"), `${num(f.ringKm, 1)} km ring`, `${qar(f.mrc)} a month`],
    value: () => ({ daysSaved: 5, hoursReturned: 22 }),
    phases: [
      [/side by side|Ask Ashghal|duct permits|Price the civil works/i, "approvals"],
      [/Walk |Design .*ring|Read the network/i, "design"],
      [/Approve the build|proposal|opportunity/i, "build"],
    ],
  },
  "services.colocation.access": {
    line: "colocation",
    label: "Give a client space and access",
    describe: "Lina takes the request, Aya checks the central office, Yousef asks Kahramaa's grid agent about the power, a person signs off the space, Yousef books the escorted visit and the facilities manager prepares the racks",
    agents: ["lina", "aya", "operations", "finance"],
    facts: (args) => colocationFacts(args),
    story: colocationStory,
    args: (f) => ({ client: f.client, site: f.site, racks: f.racks }),
    context: (f) => `${f.short}: ${count(f.racks, "rack")} at ${f.siteName}`,
    title: (f) => `${f.short} · ${count(f.racks, "rack")} at ${f.siteName}`,
    list: (f) => [and(f.positions), `${f.kw} kW`, `${qar(f.monthly)} a month`],
    value: () => ({ daysSaved: 2, hoursReturned: 6 }),
    phases: [
      [/escorted access|Prepare racks|visit|racks at .* are ready|won opportunity|allocated/i, "access"],
      [/Allocate/i, "quote"],
      [/Take .*request/i, "request"],
      [/Check |Kahramaa|power/i, "space"],
    ],
  },
  "services.ftth.building": {
    line: "ftth",
    label: "Connect a new residential building",
    describe: "Aya plans the building's fibre from its OLT, Basel and Ziad get Ashghal's permit and Gulf FiberWorks' crew from their agents, a person approves the build, Karim schedules the works and Lina tells every operator at the same time",
    agents: ["frontoffice", "aya", "basel", "ziad", "transport", "lina"],
    facts: (args, now) => ftthFacts(args, now),
    story: ftthStory,
    args: (f) => ({ development: f.development }),
    context: (f) => `${f.building}: ${f.homes} homes on fibre`,
    title: (f) => `${f.building} · ${f.devName.split(" · ")[0]}`,
    list: (f) => [`${f.homes} homes`, `${f.floors} floors`, `Ready ${shortDay(f.rfsAt)}`],
    value: (f) => ({ daysSaved: 4, hoursReturned: 8 + Math.round(f.homes / 10) }),
    phases: [
      [/side by side|Ask Ashghal|lead-in permit/i, "permits"],
      [/in-building works|Approve the fibre build|Schedule the works|work order/i, "build"],
      [/ready for your orders|homes passed|every operator/i, "activate"],
      [/Plan /i, "design"],
    ],
  },
  "services.international.capacity": {
    line: "international",
    label: "Sell international capacity",
    describe: "Lina takes the carrier's request, Aya reads GBI's spare capacity, Yousef checks the power with Kahramaa's agent while Reem agrees the hand-off with the carrier's NOC agent, GBI's subsea NOC reserves the wavelength and a person approves the price",
    agents: ["lina", "aya", "operations", "frontoffice", "finance"],
    facts: (args, now) => internationalFacts(args, now),
    story: internationalStory,
    args: (f) => ({ carrier: f.carrier, to: f.to }),
    context: (f) => `${f.short}: 100G to ${f.dest}`,
    title: (f) => `${f.short} · 100G Doha → ${f.dest}`,
    list: (f) => [`${num(f.km)} km`, `${num(f.rttMs, 1)} ms`, `${qar(f.price)} a month`],
    value: () => ({ daysSaved: 3, hoursReturned: 10 }),
    phases: [
      [/side by side|landing station|Kahramaa|hand-off/i, "backhaul"],
      [/Reserve the 100G wavelength/i, "build"],
      [/Agree .* a month|won opportunity|confirmed/i, "quote"],
      [/Take .*request|spare capacity/i, "demand"],
    ],
  },
};

/** Each service line's "Run it now" story. */
export const LINE_STORIES = Object.fromEntries(Object.entries(STORIES).map(([id, s]) => [s.line, id]));

/** A story's plan with today's facts, without the Designer's probe (for who it involves; the steps are the same). */
export function storyPlan(id, args = {}, now = Date.now()) {
  const s = STORIES[id];
  return s ? s.story(s.facts(args ?? {}, now), probed ?? { parallel: true, d365record: true }) : null;
}

/** The stage of its service line (server/noc/services.js) a story's step belongs to, by the step's title; null if unknown. */
export function storyStage(id, title) {
  const t = String(title ?? "");
  return (t && STORIES[id]?.phases?.find(([re]) => re.test(t))?.[1]) || null;
}

export const playbooks = Object.fromEntries(
  Object.entries(STORIES).map(([id, s]) => [
    id,
    {
      label: s.label,
      describe: s.describe,
      service: s.line,
      area: "services",
      agents: s.agents,
      context: (args = {}) => ({ kind: "service", id: s.line, label: s.context(s.facts(args ?? {}, Date.now())), service: s.line }),
      value: (args = {}, ctx = {}) => ({ ...VALUE_ZERO, ...s.value(s.facts(args ?? {}, nowOf(ctx))) }),
      /** What the Services page shows on the story's "Run it now": its title, three facts and the arguments that start it. */
      preview: (args = {}, ctx = {}) => {
        const f = s.facts(args ?? {}, nowOf(ctx));
        return { playbook: id, line: s.line, label: s.label, describe: s.describe, agents: s.agents, args: s.args(f), title: s.title(f), facts: s.list(f), value: { ...VALUE_ZERO, ...s.value(f) } };
      },
      build: async (args = {}, ctx = {}) => s.story(s.facts(args ?? {}, nowOf(ctx)), ctx?.caps ?? (await designerCaps())),
    },
  ]),
);
