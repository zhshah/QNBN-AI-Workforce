// QNBN's seven service lines, as QNBN delivers them end to end: who each line serves, what it promises, the stages of
// its delivery (feasibility, survey, wayleaves and Ashghal permits, civil works, cabling, splicing, OTDR acceptance,
// handover, billing, fault repair, planned works, renewals) with the AI agents, QNBN's people, the partners' agents and
// the clients who act at each one, and its live KPIs from QNBN's records (server/qnbn.js). The workforce's playbooks
// (server/noc/*-playbooks.js) say which line their work belongs to; `serviceOf` places any client and product on one.
import { CLIENTS, DAY, frtHours, SLA, SLA_PROFILES, workingDaysBetween } from "../qnbn-data.js";
import { TELECOM } from "../industry-telecom.js";
import { qnbn } from "../qnbn.js";
import { nocPlaybooks } from "./registry.js";

const lower = (v) => String(v ?? "").trim().toLowerCase();
const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
const ms = (iso) => (iso == null ? null : typeof iso === "number" ? iso : Date.parse(iso));

// ---------- who acts ----------
const AGENT = Object.fromEntries([...Object.entries(TELECOM.agents).map(([key, a]) => [key, a.name]), ...TELECOM.specialists.map((s) => [s.ref, s.name])]);
const PERSON = Object.fromEntries(TELECOM.contacts.map((c) => [c.key, c]));
// The partners' AI agents the lines work with over A2A (server/agent-mesh.js) and the partner organisations behind them.
const PARTNER = {
  "ashghal-permits": ["Ashghal permits agent", "Public Works Authority (Ashghal)"],
  "gulf-fiberworks": ["Gulf FiberWorks dispatch agent", "Gulf FiberWorks"],
  "ooredoo-noc": ["Ooredoo NOC agent", "Ooredoo"],
  "vodafone-noc": ["Vodafone NOC agent", "Vodafone Qatar"],
  "kahramaa-grid": ["Kahramaa grid agent", "Kahramaa"],
  "cra-reporting": ["CRA compliance agent", "Communications Regulatory Authority (CRA)"],
};

const agent = (ref) => ({ kind: "agent", name: AGENT[ref] ?? ref, ref });
const person = (key) => ({ kind: "person", name: PERSON[key]?.name ?? key, role: PERSON[key]?.role ?? null, org: PERSON[key]?.organisation ?? null, ref: key });
const partner = (ref) => (PARTNER[ref] ? { kind: "partner", name: PARTNER[ref][0], org: PARTNER[ref][1], ref } : { kind: "partner", name: PERSON[ref]?.organisation ?? ref, org: PERSON[ref]?.organisation ?? null, ref });
const customer = (name, ref = "client") => ({ kind: "customer", name, ref });
const stage = (id, name, what, actors) => ({ id, name, what, actors });

// ---------- the lines ----------
const LINES = [
  {
    id: "ugn",
    name: "Unified Government Network",
    short: "UGN",
    icon: "Landmark",
    promise: () => `Every ministry and agency on one protected government fibre network: new sites in ${SLA.supplyWorkingDays} working days, critical circuits repaired within ${SLA_PROFILES.Critical.frtHours} hours, and a monthly review with MCIT.`,
    products: ["P2P-2", "CO-CO", "C2NSE", "C2C-2", "P2P-1F"],
    stages: [
      stage("intake", "Request through the Government Network programme", "The entity's request reaches QNBN through MCIT's Government Network programme or the 24/7 service desk; Layla logs it and checks the site against the network records.", [customer("The ministry or agency"), customer("MCIT · Government Network programme", "ACC-MCIT"), agent("concierge")]),
      stage("design", "Feasibility and a diverse route", "Reem designs the main route and a diverse route that shares no cable or central office with it; Aya checks the spare fibres and the shared risk on the network twin.", [agent("frontoffice"), agent("aya")]),
      stage("quote", "Quote at the CRA-approved tariff", "Amira prices it from tariff R-02 (R-06 for national security sub-rings, R-05 for street-cabinet rings); the key account manager confirms it with the entity.", [agent("finance"), person("c_account_manager"), customer("The ministry or agency")]),
      stage("permits", "Wayleaves and Ashghal permits", "Basel files the excavation permit and the lane closures with Ashghal's permits agent; wayleaves inside government compounds are agreed with the entity.", [agent("basel"), partner("ashghal-permits")]),
      stage("build", "Civil works and cabling", "Ziad books Gulf FiberWorks' crews for the duct, the chambers and the cable pull; Karim sends the duty field engineer to supervise and keep the site safe.", [agent("ziad"), partner("gulf-fiberworks"), agent("transport"), person("c_duty_engineer")]),
      stage("accept", "Splicing and OTDR acceptance", "The fibres are spliced and tested both ways at 1310 and 1550 nm; Yousef checks every trace against the limit of 0.3 dB per connector plus 0.7 dB per km.", [partner("gulf-fiberworks"), agent("operations")]),
      stage("handover", "Handover, ready for service", "Reem hands the circuit over with its acceptance certificate; the R5 supply clock stops.", [agent("frontoffice"), customer("The ministry or agency")]),
      stage("billing", "Billing from ready for service", "Amira starts the monthly charge at the next billing cut-off on the 27th.", [agent("finance")]),
      stage("assure", "Fault repair on the Critical SLA", "Yousef locates a fault from the fibre monitoring, Karim dispatches the field team, Rania updates the entity every 30 minutes and the duty NOC manager approves emergency spend.", [agent("operations"), agent("transport"), agent("rania"), person("c_noc_manager")]),
      stage("review", "Monthly service review with MCIT", "Amira reviews availability, incidents, late orders and service credits with MCIT's Government Network programme manager.", [agent("finance"), customer("MCIT · Government Network programme", "ACC-MCIT")]),
    ],
  },
  {
    id: "operators",
    name: "Operators' wholesale and 5G backhaul",
    short: "Operators",
    icon: "RadioTower",
    promise: () => `Open, non-discriminatory dark fibre for Ooredoo and Vodafone Qatar: both operators get the same facts at the same time, new 5G sites are connected on the wholesale reference offer and faults are repaired within the Enhanced SLA (${SLA_PROFILES.Enhanced.frtHours} hours).`,
    products: ["MBH", "CO-CO", "P2P-2", "P2P-1F"],
    stages: [
      stage("plan", "Rollout plan and batch order", "The operator's 5G densification plan arrives as a batch order of tower links; Lina confirms the batch, the sites and the reference-offer terms.", [customer("Ooredoo", "ACC-OOREDOO"), customer("Vodafone Qatar", "ACC-VODAFONE"), agent("lina")]),
      stage("design", "Site-by-site feasibility", "Aya checks the spare fibres to every tower on the network twin; Reem plans the drops and the order of the builds.", [agent("aya"), agent("frontoffice")]),
      stage("quote", "Wholesale reference offer", "Amira prices each link on the wholesale reference offer: the same price and terms for every operator.", [agent("finance")]),
      stage("permits", "Permits and civil works", "Basel gets the Ashghal permits for the drops; Ziad books Gulf FiberWorks' civil and cabling crews.", [agent("basel"), partner("ashghal-permits"), agent("ziad"), partner("gulf-fiberworks")]),
      stage("accept", "Splicing, acceptance and handover per site", "Each tower link is spliced, OTDR-tested and handed over to the operator's NOC agent over A2A.", [partner("gulf-fiberworks"), agent("operations"), partner("ooredoo-noc"), partner("vodafone-noc")]),
      stage("operate", "Joint operations with the operators' NOCs", "During a fault Yousef gives both operators' NOC agents the impact, the reroute and the restoration time at the same moment; Rania keeps the updates coming.", [agent("operations"), partner("ooredoo-noc"), partner("vodafone-noc"), agent("rania")]),
      stage("works", "Planned works agreed with the operators", "Maintenance windows are announced 10 working days ahead (at least 2 business days by the tariff) and agreed with both operators and Kahramaa's grid agent; the duty NOC manager signs them off.", [agent("operations"), partner("ooredoo-noc"), partner("vodafone-noc"), partner("kahramaa-grid"), person("c_noc_manager")]),
      stage("billing", "Wholesale billing and disputes", "Amira bills monthly at the 27th cut-off; a billing dispute is raised within 30 days of the invoice and settled under the framework agreement.", [agent("finance"), customer("The operator")]),
    ],
  },
  {
    id: "enterprise",
    name: "Enterprise connectivity",
    short: "Enterprise",
    icon: "Building",
    promise: () => `Point-to-point dark fibre for banks, broadcasters, data centres and event organisers: a quote with real dates the same day, supply within ${SLA.supplyWorkingDays} working days to a ready building and repairs within ${SLA_PROFILES.Standard.frtHours} working hours, faster on an enhanced agreement.`,
    products: ["P2P-2", "P2P-1F", "C2C-2", "C2NSE", "CO-CO"],
    stages: [
      stage("enquiry", "Enquiry and feasibility", "Lina takes the enquiry (the portal, an email or the account manager) and checks feasibility on the network twin within 5 working days.", [customer("The enterprise"), agent("lina"), agent("aya")]),
      stage("quote", "Quote with real dates", "Reem designs the route and the diverse route; Amira prices it from tariff R-02 or R-03, and the duty NOC manager approves a volume discount.", [agent("frontoffice"), agent("finance"), person("c_noc_manager")]),
      stage("survey", "Order and site survey", "The signed order starts the R5 supply clock; Karim books the duty field engineer to survey the building entry.", [customer("The enterprise"), agent("transport"), person("c_duty_engineer")]),
      stage("permits", "Permits and civil works where needed", "Only when the building is not ready for service: Basel's Ashghal permits and Ziad's civil contractor build the lead-in duct.", [agent("basel"), partner("ashghal-permits"), agent("ziad"), partner("gulf-fiberworks")]),
      stage("accept", "Splicing and OTDR acceptance", "The fibres are spliced and tested both ways; Yousef checks the traces against the acceptance limit.", [partner("gulf-fiberworks"), agent("operations")]),
      stage("handover", "Handover and billing", "Reem hands the circuit over with its certificate; Amira starts billing at the next cut-off.", [agent("frontoffice"), agent("finance"), customer("The enterprise")]),
      stage("assure", "Fault repair and service credits", "Layla opens the trouble ticket, Yousef and Karim restore the circuit, and Amira applies credits of 5 to 20% of the monthly charge when the repair runs late.", [agent("concierge"), agent("operations"), agent("transport"), agent("finance"), customer("The enterprise")]),
      stage("renew", "Reviews and renewals", "The key account manager reviews the account with the client; Amira watches the renewal notice dates of the framework agreement.", [person("c_account_manager"), agent("finance"), customer("The enterprise")]),
    ],
  },
  {
    id: "private",
    name: "Private fibre networks",
    short: "Private networks",
    icon: "Factory",
    promise: "Private fibre networks for real-estate developments, hospitals, oil and gas sites and campuses: designed, built and run end to end, and handed over ready for every operator.",
    products: ["P2P-2", "C2C-2", "CO-CO"],
    stages: [
      stage("brief", "Network brief with the site owner", "The key account manager and Lina agree the sites, the capacity and the dates with the developer or the operator of the site.", [customer("The site owner"), person("c_account_manager"), agent("lina")]),
      stage("design", "Design of the ring and the building entries", "Reem designs the ring, the building entries and the street cabinets; Aya checks the backhaul to the nearest central office on the network twin.", [agent("frontoffice"), agent("aya")]),
      stage("approvals", "Wayleaves, shutdown windows and permits", "Basel agrees the wayleaves with the site owner and the permits with Ashghal; on oil and gas sites the works go inside the plant's shutdown window.", [agent("basel"), partner("ashghal-permits"), customer("The site owner")]),
      stage("build", "Civil works, cabling and splicing", "Ziad books Gulf FiberWorks' crews; Karim sends the duty field engineer with the permits to work and the safety rules of the site.", [agent("ziad"), partner("gulf-fiberworks"), agent("transport"), person("c_duty_engineer")]),
      stage("accept", "Acceptance and handover", "Every link is OTDR-tested; Reem hands the network over ready for every operator.", [agent("operations"), agent("frontoffice"), customer("The site owner")]),
      stage("operate", "Operations and repairs", "Yousef watches the network, Karim dispatches repairs and Rania keeps the site owner informed.", [agent("operations"), agent("transport"), agent("rania")]),
      stage("billing", "Billing and renewals", "Amira bills the network monthly and tracks its renewal dates.", [agent("finance"), customer("The site owner")]),
    ],
  },
  {
    id: "colocation",
    name: "Colocation and cross-connects",
    short: "Colocation",
    icon: "Server",
    promise: "Racks and cross-connects in QNBN's six central offices with power, cooling and escorted access: access booked 2 working days ahead, or within the hour in an emergency.",
    products: ["COLO", "XC"],
    stages: [
      stage("request", "Rack or cross-connect request", "The client asks for a rack, a cross-connect or a visit; Layla logs it against the central office.", [customer("The colocated client"), agent("concierge")]),
      stage("space", "Space, power and cooling", "The central office facilities manager checks rack space, power and cooling; Aya reads the building management system for headroom.", [person("c_co_facilities"), agent("aya")]),
      stage("quote", "Quote and contract", "Amira prices the rack and the cross-connects (QAR 190 per patch point) under the colocation terms.", [agent("finance")]),
      stage("install", "Installation and patching", "The facilities team installs the rack and patches the cross-connects at the ODF; Reem records the new connections.", [person("c_co_facilities"), agent("frontoffice")]),
      stage("access", "Escorted access for the client's engineers", "Visits are booked 2 working days ahead (emergencies within the hour); Sam checks the badges and keeps the access log.", [agent("concierge"), agent("it"), person("c_co_facilities"), customer("The colocated client")]),
      stage("facility", "Power and cooling incidents", "Yousef calls Gulf MEP Services for generators and cooling and checks the mains with Kahramaa's grid agent; Rania tells every colocated client.", [agent("operations"), partner("c_mep_contractor"), partner("kahramaa-grid"), agent("rania")]),
      stage("billing", "Monthly billing", "Amira bills racks and cross-connects monthly at the 27th cut-off.", [agent("finance")]),
    ],
  },
  {
    id: "ftth",
    name: "Fibre to homes and buildings",
    short: "FTTH rollout",
    icon: "House",
    promise: "Passive fibre to Qatar's homes and buildings on GPON, open to every operator: areas planned by demand and buildings handed over ready for service.",
    products: ["GPON"],
    stages: [
      stage("demand", "Demand and the area plan", "Aya ranks the areas by demand and the cost to pass each home on the network twin; Lina gathers the operators' and the developers' requests.", [agent("aya"), agent("lina"), customer("Operators and developers")]),
      stage("design", "Area design", "Reem designs the feeder cables, the splitters and the drops to each building.", [agent("frontoffice")]),
      stage("permits", "Permits and road works", "Basel gets the Ashghal permits and the lane closures for the area.", [agent("basel"), partner("ashghal-permits")]),
      stage("build", "Civil works and cabling", "Ziad books Gulf FiberWorks' crews; Karim supervises them street by street.", [agent("ziad"), partner("gulf-fiberworks"), agent("transport")]),
      stage("connect", "Buildings connected and accepted", "Each building is spliced and OTDR-tested, then handed over ready for every operator.", [partner("gulf-fiberworks"), agent("operations"), agent("frontoffice")]),
      stage("activate", "Operators connect the homes", "Ooredoo and Vodafone order wholesale GPON access per home connected; Amira bills per home.", [customer("Ooredoo", "ACC-OOREDOO"), customer("Vodafone Qatar", "ACC-VODAFONE"), agent("finance")]),
      stage("assure", "Repairs and planned works", "Yousef and Karim repair faults; Rania tells the operators the same facts at the same time.", [agent("operations"), agent("transport"), agent("rania")]),
    ],
  },
  {
    id: "international",
    name: "International capacity through GBI",
    short: "International",
    icon: "Globe",
    promise: "Qatar's international reach through Gulf Bridge International: the Doha landing station joined to the central offices on protected fibre, and subsea faults rerouted within hours.",
    products: ["P2P-2", "CO-CO"],
    stages: [
      stage("demand", "Capacity request", "A carrier or a hyperscaler asks for international capacity; Lina sizes it with GBI's subsea NOC.", [customer("The carrier or hyperscaler"), agent("lina"), partner("c_gbi_noc")]),
      stage("backhaul", "Landing station backhaul", "Reem designs protected routes from the Doha landing station to the central offices; Aya checks that they share no cable or duct.", [agent("frontoffice"), agent("aya")]),
      stage("quote", "Pricing and contract", "Amira prices the backhaul and the cross-connects; Lina agrees the terms with the client.", [agent("finance"), agent("lina")]),
      stage("build", "Cross-connects and splicing", "The central office facilities team patches the cross-connects; Gulf FiberWorks splices the backhaul and Yousef checks the acceptance traces.", [person("c_co_facilities"), partner("gulf-fiberworks"), agent("operations")]),
      stage("handover", "Handover to GBI", "Reem hands the capacity over to GBI's subsea NOC with the acceptance results.", [agent("frontoffice"), partner("c_gbi_noc")]),
      stage("subsea", "Subsea faults and reroutes", "On a subsea fault GBI's NOC moves restorable capacity to alternate systems; Yousef reroutes the terrestrial backhaul and Rania tells the clients.", [partner("c_gbi_noc"), agent("operations"), agent("rania")]),
      stage("billing", "Billing and capacity reviews", "Amira bills the capacity monthly and reviews the growth with GBI.", [agent("finance"), customer("Gulf Bridge International (GBI)", "ACC-GBI")]),
    ],
  },
];

// ---------- which line a client and product belong to ----------
const PRIVATE_SECTORS = new Set(["Energy", "Real estate & hospitality", "Health", "Education"]);
const CLIENT_BY = new Map();
for (const c of CLIENTS) for (const k of [c.id, c.name, c.short, c.contact]) if (k) CLIENT_BY.set(lower(k), c);

/** A client by ID, name, short name or its representative's contact key. */
export const clientOf = (client) => (client && typeof client === "object" ? (CLIENT_BY.get(lower(client.id)) ?? null) : (CLIENT_BY.get(lower(client)) ?? null));

/**
 * The service line a client's product belongs to: colocation and cross-connects, GPON to the homes, mobile backhaul to
 * the operators; then by client: GBI international, the operators' wholesale, government entities on the UGN, energy,
 * real estate, health and education sites on private networks, and every other client on enterprise connectivity.
 * Null when neither is known.
 */
export function serviceOf({ client = null, product = null } = {}) {
  const p = String(product ?? "").trim().toUpperCase();
  if (p === "COLO" || p === "XC") return "colocation";
  if (p === "GPON") return "ftth";
  if (p === "MBH") return "operators";
  const c = clientOf(client);
  if (!c) return p ? "enterprise" : null;
  if (c.id === "ACC-GBI") return "international";
  if (c.sector === "Telecom operators") return "operators";
  if (c.type === "Government" || c.type === "Regulator") return "ugn";
  if (PRIVATE_SECTORS.has(c.sector)) return "private";
  return "enterprise";
}

/** The clients each line serves, from their product mixes (GPON access is sold to the operators). */
function clientsOf(id) {
  const ids = CLIENTS.filter((c) => Object.keys(c.mix ?? {}).some((p) => serviceOf({ client: c.id, product: p }) === id)).map((c) => c.id);
  if (id === "ftth") ids.unshift("ACC-OOREDOO", "ACC-VODAFONE");
  return [...new Set(ids)];
}

/**
 * The seven lines: { id, name, short, icon, promise, clients, products, stages: [{ id, name, what, actors: [{ kind,
 * name, ref }] }], playbooks }. `playbooks` lists, live, the registered playbooks (server/noc/*-playbooks.js) that run
 * the line's work end to end.
 */
export const SERVICE_LINES = LINES.map((line) => {
  const out = { ...line, clients: clientsOf(line.id) };
  // A promise that quotes the service levels reads them as saved now (Admin › Processes).
  if (typeof line.promise === "function") Object.defineProperty(out, "promise", { enumerable: true, get: line.promise });
  Object.defineProperty(out, "playbooks", {
    enumerable: true,
    get: () =>
      Object.values(nocPlaybooks())
        .filter((p) => p.service === line.id)
        .sort((a, b) => (a.area === "services" ? 0 : 1) - (b.area === "services" ? 0 : 1) || a.id.localeCompare(b.id))
        .map((p) => p.id),
  });
  return out;
});
const LINE = Object.fromEntries(SERVICE_LINES.map((l) => [l.id, l]));

/** One line by its id (or its name or short name), else null. */
export const serviceLine = (id) => LINE[id] ?? SERVICE_LINES.find((l) => [l.name, l.short].some((n) => lower(n) === lower(id))) ?? null;

// ---------- live KPIs ----------
let cache = null;
let listening = false;

function compute(now) {
  const lineOf = new Map();
  const of = (client, product) => {
    const key = `${client}|${product}`;
    if (!lineOf.has(key)) lineOf.set(key, serviceOf({ client, product }));
    return lineOf.get(key);
  };
  const services = qnbn.services({ limit: 1_000_000 }).items;
  const orders = qnbn.orders({ limit: 1_000_000 }).items;
  const tickets = qnbn.tickets({ limit: 1_000_000 }).items;
  const out = Object.fromEntries(SERVICE_LINES.map((l) => [l.id, { active: [], ids: new Set(), mrc: new Map(), clients: new Set(), pending: 0, orders: [], tickets: [] }]));
  for (const s of services) {
    const bucket = out[of(s.client, s.product)];
    if (!bucket) continue;
    if (s.status === "active") {
      bucket.active.push(s);
      bucket.ids.add(s.id);
      bucket.mrc.set(s.id, s.mrc ?? 0);
      bucket.clients.add(s.client);
    } else if (s.status === "pending") bucket.pending += 1;
  }
  for (const o of orders) out[of(o.client, o.product)]?.orders.push(o);
  for (const t of tickets) out[of(t.client, t.product)]?.tickets.push(t);
  const from30 = now - 30 * DAY;
  const from90 = now - 90 * DAY;
  const result = {};
  for (const [id, b] of Object.entries(out)) {
    // Availability over 30 days: 1 − outage minutes / service minutes (faults on the client's side left out).
    let outage = 0;
    for (const t of b.tickets) {
      if (!t.outage || t.excused) continue;
      const opened = ms(t.openedAt);
      if (opened == null || opened >= now) continue;
      const end = ms(t.restoredAt) ?? now;
      if (end <= from30) continue;
      const hit = (t.services ?? [t.service]).filter((x) => b.ids.has(x)).length;
      outage += hit * (Math.min(end, now) - Math.max(opened, from30));
    }
    const total = b.active.length * (now - from30);
    const open = b.tickets.filter((t) => t.status === "open" && (ms(t.openedAt) ?? 0) <= now);
    const down = new Set(open.filter((t) => t.outage && !t.excused).flatMap((t) => (t.services ?? [t.service]).filter((x) => b.ids.has(x))));
    const inFlight = b.orders.filter((o) => o.status === "open");
    const late = inFlight.filter((o) => (ms(o.committedAt) ?? Infinity) < now);
    const atRisk = inFlight.filter((o) => o.atRisk && !late.includes(o));
    // R5: orders to a ready building supplied in the last 90 days within 10 working days.
    const supplied = b.orders.filter((o) => o.status === "completed" && o.rfsBuilding && (ms(o.rfsAt) ?? 0) >= from90 && (ms(o.rfsAt) ?? 0) <= now);
    const supplyDays = (o) => o.supplyDays ?? workingDaysBetween(ms(o.orderedAt), ms(o.rfsAt));
    // R6: outages repaired in the last 90 days within 24 working hours.
    const repaired = b.tickets.filter((t) => t.status === "resolved" && t.outage && !t.excused && (ms(t.restoredAt) ?? 0) >= from90 && (ms(t.restoredAt) ?? 0) <= now);
    const repairHours = (t) => (t.slaProfile === "Standard" && t.frtHours != null ? t.frtHours : frtHours(ms(t.openedAt), ms(t.restoredAt), "Standard"));
    const downMrc = [...down].reduce((sum, x) => sum + (b.mrc.get(x) ?? 0), 0);
    const delayedMrc = [...late, ...atRisk].reduce((sum, o) => sum + (o.mrc ?? 0), 0);
    result[id] = {
      clients: b.clients.size,
      activeServices: b.active.length,
      mrcQar: Math.round(b.active.reduce((sum, s) => sum + (s.mrc ?? 0), 0)),
      ordersInFlight: inFlight.length,
      ordersLate: late.length,
      ticketsOpen: open.length,
      availability30: total ? round(100 - (outage / total) * 100, 3) : null,
      r5: supplied.length ? round(supplied.filter((o) => supplyDays(o) <= SLA.supplyWorkingDays).length / supplied.length, 4) : null,
      r6: repaired.length ? round(repaired.filter((t) => repairHours(t) < SLA.frtWorkingHours).length / repaired.length, 4) : null,
      atRiskQar: Math.round(downMrc + delayedMrc),
      // What the figures above are made of.
      servicesDown: down.size,
      pendingServices: b.pending,
      ordersAtRisk: atRisk.length,
      suppliedOrders90: supplied.length,
      repairedFaults90: repaired.length,
      atRisk: { downMrcQar: Math.round(downMrc), delayedOrdersMrcQar: Math.round(delayedMrc) },
      at: new Date(now).toISOString(),
    };
  }
  return result;
}

/** Every line's KPIs at `now`, cached for 20 seconds and until QNBN's records change. */
export function allServiceKpis({ now = Date.now() } = {}) {
  if (!listening && typeof qnbn.on === "function") {
    listening = true;
    qnbn.on("change", () => (cache = null));
  }
  const slot = Math.floor(now / 20_000);
  if (cache?.slot === slot) return cache.kpis;
  const kpis = compute(now);
  cache = { slot, kpis };
  return kpis;
}

/**
 * A line's live KPIs: { clients, activeServices, mrcQar, ordersInFlight, ordersLate, ticketsOpen, availability30 (%),
 * r5 and r6 (shares, null without supplies or repairs in 90 days), atRiskQar }. atRiskQar is the monthly charge of the
 * line's services down now plus that of its late and at-risk orders. Null for an unknown line.
 */
export function serviceKpis(id, { now = Date.now() } = {}) {
  const line = serviceLine(id);
  return line ? (allServiceKpis({ now })[line.id] ?? null) : null;
}
