// The AI workforce in the CEO's view (server/noc/executive.js): who works on what, in business terms. The agents,
// people, partners and clients a piece of work involves; the CEO's playbooks (the words on each button, who works on it
// and the context its missions are filed under); what the workforce delivered this month and the work behind each
// figure; the agents' actions on the largest opportunities; and the missions running now, read from the workforce
// foundation (server/noc/workforce.js) when the app runs it. Everything else is read from QNBN's records, by the value
// rules below, so the same records always give the same figures.
import { TELECOM } from "../industry-telecom.js";
import { inputsOf, REFERENCE_SOURCE } from "../mission-value.js";
import { NETWORK } from "../network-twin.js";
import { AGENTS } from "../personas.js";
import { accountManagerOf } from "../qnbn-commercial.js";
import { addWorkingDays, CLIENTS, DAY, H, hash, PRODUCTS, round, seeded } from "../qnbn-data.js";
import { settings } from "../settings.js";
import { clientSegment, qarShort, qarText } from "./client-health.js";

const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const CLIENT = table(CLIENTS.map((c) => [c.id, c]));
const SEGMENT = table(NETWORK.segments.map((s) => [s.id, s]));
const CONTACT = table((TELECOM.contacts ?? []).map((c) => [c.key, c]));
const SPECIALIST = table((TELECOM.specialists ?? []).map((s) => [s.ref, s]));
const sum = (list, key) => list.reduce((s, x) => s + (Number(typeof key === "function" ? key(x) : x[key]) || 0), 0);
const iso = (t) => (t == null || !Number.isFinite(t) ? null : new Date(t).toISOString());
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const lowerFirst = (text) => (text && /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : (text ?? ""));
const OFFSET = 3 * H;
const FINAL = new Set(["completed", "rejected", "cancelled"]);

/** "6 h 48 min", "45 min". */
export function durationText(hours) {
  const m = Math.max(0, Math.round(Number(hours) * 60));
  const h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
}
/** Doha midnight on the 1st of the month `now` is in. */
export function monthStartOf(now) {
  const d = new Date(now + OFFSET);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - OFFSET;
}
const monthLabel = (now) => new Date(now + OFFSET).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

// ---------- who: the agents, people, partners and clients ----------
const AGENT_AR = { concierge: "ليلى", frontoffice: "ريم", transport: "كريم", operations: "يوسف", finance: "أميرة", hr: "هناء", it: "سام", aya: "آية", basel: "باسل", lina: "لينا", ziad: "زياد", rania: "رانيا" };

/**
 * An AI agent by its role key (finance) or specialist ref (lina, or the app's x_lina): { key, name, nameAr, title,
 * portrait }. The names the telecom edition gives them, or the running app's when the Designer renamed one.
 */
export function agentOf(key) {
  const ref = String(key ?? "").replace(/^x_/, "");
  const base = TELECOM.agents?.[ref] ?? SPECIALIST[ref] ?? null;
  const live = AGENTS[ref] ?? AGENTS[`x_${ref}`] ?? null;
  if (!base) return { key: ref, name: live?.name ?? ref, nameAr: null, title: live?.title ?? "AI agent", portrait: live?.portrait ?? null };
  const own = live && live.industry === "telecom" ? live : null;
  return { key: ref, name: own?.name ?? base.name, nameAr: AGENT_AR[ref] ?? null, title: own?.title ?? base.title, portrait: TELECOM.agents?.[ref] ? `/agents/${ref}.webp` : (base.portrait ?? null) };
}
/** One of QNBN's people from the edition's contacts: { name, role }. */
export const personOf = (key) => (CONTACT[key] ? { name: CONTACT[key].name, role: CONTACT[key].role } : null);
/** The partners' AI agents the work goes through (the Agent Mesh), as the cast shows them. */
export const PARTNERS = {
  ashghal: { name: "Ashghal Permits Agent", org: "Public Works Authority (Ashghal)" },
  fiberworks: { name: "Gulf FiberWorks Dispatch Agent", org: "Gulf FiberWorks" },
  kahramaa: { name: "Kahramaa Grid Agent", org: "Kahramaa" },
  cra: { name: "CRA Compliance Agent", org: "Communications Regulatory Authority (CRA)" },
  ooredoo: { name: "Ooredoo NOC Agent", org: "Ooredoo" },
  vodafone: { name: "Vodafone NOC Agent", org: "Vodafone Qatar" },
};
/** A client as a customer in the cast: its representative and the organisation. */
export function customerOf(clientId) {
  const c = CLIENT[clientId];
  if (!c) return null;
  const rep = c.contact ? CONTACT[c.contact] : null;
  return { name: rep?.name ?? c.short, org: c.name, client: c.id };
}
/** A cast with its people, partners and clients each listed once. */
export function castOf({ agents = [], people = [], partners = [], customers = [] }) {
  const once = (list, key) => {
    const seen = new Set();
    return list.filter(Boolean).filter((x) => !seen.has(key(x)) && seen.add(key(x)));
  };
  return { agents: once(agents.map((a) => (typeof a === "string" ? agentOf(a) : a)), (a) => a.key), people: once(people, (p) => p.name), partners: once(partners, (p) => p.name), customers: once(customers, (c) => c.org ?? c.name) };
}

// ---------- the people a CEO playbook needs that the edition's contacts may not have yet ----------
/**
 * QNBN people the CEO's playbooks hand work to: the CEO's office (meeting briefs), the finance manager who approves a
 * recovery, and each key account manager. The edition's contacts carry some of them; the others are added to the app's
 * contacts the first time a playbook needs them (the same people the integrator adds to the edition's contacts).
 */
export const CEO_PEOPLE = {
  c_ceo_office: { key: "c_ceo_office", name: "Office of the CEO", role: "Executive Office of Eng. Ahmad Mohamed Al-Kuwari, Chief Executive Officer", organisation: "Qatar National Broadband Network", department: "CEO Office", email: "ceo.office@qnbn.example", persona: "The CEO's executive office: reads every brief before it reaches Eng. Ahmad, asks for the source of each figure and keeps his diary." },
  c_finance: { key: "c_finance", name: "Jassim Al-Mansoori", role: "Finance Manager, Billing & Revenue Assurance", organisation: "Qatar National Broadband Network", department: "Finance", email: "jassim.almansoori@qnbn.example", persona: "QNBN's finance manager for billing and revenue assurance. Approves back-billing, re-pricing and credits once the evidence is clear; asks which invoice the change goes on." },
  c_kam_operators: { key: "c_kam_operators", name: "Faisal Al-Nuaimi", role: "Key Account Manager, Operators & Wholesale", organisation: "Qatar National Broadband Network", department: "Sales & Accounts", email: "faisal.alnuaimi@qnbn.example", persona: "Owns QNBN's operator and hyperscaler accounts (Ooredoo, Vodafone Qatar, the cloud providers). Knows each operator's NOC and commercial leads and treats every operator the same." },
  c_kam_energy: { key: "c_kam_energy", name: "Lamia Haddad", role: "Key Account Manager, Energy & Finance", organisation: "Qatar National Broadband Network", department: "Sales & Accounts", email: "lamia.haddad@qnbn.example", persona: "Owns QNBN's energy and banking accounts. Careful with shutdown windows and the banks' change freezes." },
  c_kam_health: { key: "c_kam_health", name: "Tariq Al-Obaidli", role: "Key Account Manager, Health, Education & Media", organisation: "Qatar National Broadband Network", department: "Sales & Accounts", email: "tariq.alobaidli@qnbn.example", persona: "Owns QNBN's health, education, media, real estate and events accounts. Plans around exams, broadcasts and event days." },
};
const KAM_CONTACT = { "AM-1": "c_account_manager", "AM-2": "c_kam_operators", "AM-3": "c_kam_energy", "AM-4": "c_kam_health" };
/** The contact key of a client's key account manager (Noor Al-Jaber's is the edition's own c_account_manager). */
export const kamContactOf = (client) => KAM_CONTACT[accountManagerOf(client).id] ?? "c_account_manager";

// ---------- the CEO's playbooks ----------
/** Above this, a goodwill credit in a save plan waits for the CEO; up to it, Amira approves it within her own limit. */
export const GOODWILL_LIMIT_QAR = 25_000;
const clientName = (id) => CLIENT[id]?.name ?? id;
/** A client by ID, short name or name. */
export const clientIdOf = (text) => {
  const q = String(text ?? "").trim().toLowerCase();
  if (!q) return null;
  return (CLIENTS.find((c) => c.id.toLowerCase() === q || c.short.toLowerCase() === q || c.name.toLowerCase() === q || c.id.toLowerCase() === `acc-${q}`) ?? CLIENTS.find((c) => `${c.name} ${c.short}`.toLowerCase().includes(q)))?.id ?? null;
};
/** The service line a client's work belongs to (QNBN's segments are its service lines, colocation aside). */
export const lineOfClient = (id) => (CLIENT[id] ? clientSegment(CLIENT[id]) : null);

export const CEO_PLAYBOOKS = {
  "ceo.save-plan": {
    label: "Prepare a save plan",
    describe: `Lina and Layla review the account, the key account manager takes the plan to the client and books a service review, Amira checks credits and goodwill, and you approve any goodwill above ${qarText(GOODWILL_LIMIT_QAR)}`,
    agents: ["lina", "concierge", "finance"],
    context: (args) => {
      const id = clientIdOf(args?.client);
      return { kind: "client", id, label: `Save plan for ${clientName(id)}`, service: lineOfClient(id), client: id };
    },
  },
  "ceo.pursue": {
    label: "Pursue it",
    describe: "Lina prices it from the tariff, Reem surveys the build, Amira checks the margin, the key account manager takes the proposal to the client and Lina follows up",
    agents: ["lina", "frontoffice", "finance"],
    context: (args, opportunity = null) => ({ kind: "opportunity", id: String(args?.opportunity ?? ""), label: opportunity ? `Pursue ${opportunity.id}: ${clip(String(opportunity.title).replace(/^([^:]+):\s*/, "$1, "), 70)}` : `Pursue ${args?.opportunity ?? "the opportunity"}`, service: opportunity ? lineOfClient(opportunity.client) : null, client: opportunity?.client ?? null }),
  },
  "ceo.meeting-brief": {
    label: "Brief me before a client meeting",
    describe: "Aya, Amira and Lina gather the network, service-level and commercial facts on the client, and the brief is emailed to your office",
    agents: ["aya", "finance", "lina"],
    context: (args) => {
      const id = clientIdOf(args?.client);
      return { kind: "meeting", id, label: `Meeting brief: ${clientName(id)}`, service: lineOfClient(id), client: id };
    },
  },
  "ceo.recover-revenue": {
    label: "Find and recover missing revenue",
    describe: "Amira takes the largest revenue assurance findings, QNBN Finance approves the recovery, and Amira tells each client what changes on their invoice",
    agents: ["finance"],
    context: (args) => {
      const ids = (Array.isArray(args?.findings) ? args.findings : []).map(String).filter(Boolean);
      return { kind: "assurance", id: ids.length ? ids.join("+") : "top", label: ids.length === 1 ? `Recover ${ids[0]}` : "Recover the largest revenue assurance findings", service: null };
    },
  },
  "ceo.cra-submission": {
    label: "Prepare the CRA quarterly QoS submission",
    describe: "Amira drafts the quarter's R5 and R6 figures, regulatory affairs reviews them, you approve, and Amira files them with the CRA's agent",
    agents: ["finance"],
    context: (args) => ({ kind: "regulatory", id: `QoS-${String(args?.quarter ?? "").replace(/\s+/g, "-") || "quarter"}`, label: `CRA QoS submission, ${args?.quarter ?? "this quarter"}`, service: null }),
  },
};
/** What the CEO's page shows for a playbook: its id, words and agents. */
export const playbookCard = (id) => (CEO_PLAYBOOKS[id] ? { id, label: CEO_PLAYBOOKS[id].label, describe: CEO_PLAYBOOKS[id].describe, agents: CEO_PLAYBOOKS[id].agents.map(agentOf) } : null);

// ---------- the value rules ----------
const TELECOM_VALUE = "value.telecom";
const minutesField = (key, label, value, help) => ({ key, label, help, type: "number", min: 0, max: 10_000, unit: "min", default: value });
/**
 * Admin › AI value & ROI: what the CEO's page counts the AI workforce's work at (this month and the last 90 days): the
 * people's time each piece of work takes, what a minute of it costs and the service credits avoided. The defaults are
 * the product's reference figures; every figure is worked out from the ones saved at that moment.
 */
export const telecomValue = settings.define({
  id: TELECOM_VALUE,
  title: "Telecom: the CEO's value rules",
  area: "AI value & ROI",
  description: "What the CEO's page counts the AI workforce's work at, this month and over the last 90 days: the time each piece of work takes people, what that time costs and the service credits avoided. The figures and “How the value is counted” follow at once.",
  editions: ["telecom"],
  read: "role",
  fields: [
    { key: "source", label: "Whose numbers these are", help: "Shown with the rules on the CEO's page, for example “Finance, FY2026 budget”.", type: "text", max: 80, required: true, placeholder: "Finance, FY2026 budget", default: REFERENCE_SOURCE },
    { key: "staffRatePerMinute", label: "Engineers' and staff time", help: "The loaded cost of a minute of the engineers' and staff's time (the reference QAR 2.40 is QAR 144 an hour): the hours returned are valued at it.", type: "number", min: 0.01, max: 100, step: 0.01, unit: "QAR a minute", default: 2.4 },
    minutesField("majorMinutes", "A major incident", 180, "Restoring it with the field, the partners and the clients."),
    minutesField("clientMinutes", "Each client told about a major incident", 25, "The same facts to every client at the same time, by phone and email."),
    minutesField("faultMinutes", "A P1 or P2 fault", 45, "Triaged, dispatched, chased and closed."),
    minutesField("orderReadyMinutes", "An order to a ready building", 70),
    minutesField("orderBuildMinutes", "An order with permits and civil works", 140),
    minutesField("claimMinutes", "A damage claim", 120, "The contractor's damage claim filed, chased and invoiced."),
    minutesField("assuranceMinutes", "A revenue assurance finding", 90, "Put in recovery and the client told what changes on the invoice."),
    minutesField("lateMinutes", "A late-payment charge", 30, "Applied on the client's next invoice."),
    { key: "creditPerServiceDown", label: "Credits avoided per service down", help: "For each service a major incident took down, less the credits it still cost.", type: "number", min: 0, max: 10_000_000, unit: "QAR", default: 400 },
    { key: "firstCreditBandPct", label: "The first credit band", help: "Avoided on each P1 or P2 fault repaired within its target.", type: "number", min: 0, max: 100, step: 0.1, unit: "% of the monthly charge", default: 5 },
  ],
});
// "3 hours", "25 minutes".
const timeText = (minutes) => (minutes > 0 && minutes % 60 === 0 ? plural(minutes / 60, "hour") : plural(minutes, "minute"));
// The second of two times in the same unit drops the unit: "70 minutes … (140 with permits and civil works)".
const alsoText = (first, second) => (timeText(first).endsWith("minutes") && timeText(second).endsWith("minutes") ? Number(second).toLocaleString("en-US") : timeText(second));

/** This month's rules as they stand: the minutes each piece of work takes, the rate, the credits and the rules in words. */
export function monthRules(v = telecomValue.get()) {
  const inputs = inputsOf(TELECOM_VALUE, v);
  return {
    staffRatePerMinute: v.staffRatePerMinute,
    minutes: { majorBase: v.majorMinutes, majorPerClient: v.clientMinutes, fault: v.faultMinutes, orderReady: v.orderReadyMinutes, orderBuild: v.orderBuildMinutes, claim: v.claimMinutes, assurance: v.assuranceMinutes, late: v.lateMinutes },
    creditPerServiceDown: v.creditPerServiceDown,
    firstCreditBand: v.firstCreditBandPct / 100,
    rules: [
      "Revenue protected: the monthly charges of the services the agents kept on their diverse route during the month's major incidents, and the annual revenue at risk of the clients whose save plan the agents completed",
      "Revenue recovered: damage claims contractors paid, late-payment charges invoiced and revenue assurance findings put in recovery or recovered this month",
      `Credits avoided: ${qarText(v.creditPerServiceDown)} for each service a major incident took down, less the credits it still cost, and the first credit band (${round(v.firstCreditBandPct, 2)}% of the monthly charge) on each P1 or P2 fault repaired within its target`,
      "Days saved on orders: the days each order was ready for service ahead of its committed date",
      `Hours returned: ${timeText(v.majorMinutes)} for each major incident plus ${timeText(v.clientMinutes)} per client told, ${timeText(v.faultMinutes)} for each P1/P2 fault, ${timeText(v.orderReadyMinutes)} for each order to a ready building (${alsoText(v.orderReadyMinutes, v.orderBuildMinutes)} with permits and civil works), ${timeText(v.claimMinutes)} for each damage claim, ${timeText(v.assuranceMinutes)} for each revenue assurance finding and ${timeText(v.lateMinutes)} for each late-payment charge, valued at QAR ${v.staffRatePerMinute.toFixed(2)} a minute`,
      inputs.note,
    ],
    inputs,
  };
}
/** The CEO's 90-day rules (aiValueOf in server/noc/executive.js), from the same figures. */
export function ninetyDayRules(v = telecomValue.get()) {
  const inputs = inputsOf(TELECOM_VALUE, v);
  return {
    staffRatePerMinute: v.staffRatePerMinute,
    minutes: { majorBase: v.majorMinutes, majorPerClient: v.clientMinutes, fault: v.faultMinutes, orderReady: v.orderReadyMinutes, orderBuild: v.orderBuildMinutes },
    creditPerServiceDown: v.creditPerServiceDown,
    rules: [
      `Engineer and staff hours returned: ${timeText(v.majorMinutes)} for each major incident plus ${timeText(v.clientMinutes)} per client told, ${timeText(v.faultMinutes)} for each P1/P2 fault restored, ${timeText(v.orderReadyMinutes)} for each order delivered to a ready building (${alsoText(v.orderReadyMinutes, v.orderBuildMinutes)} with permits and civil works), at QAR ${v.staffRatePerMinute.toFixed(2)} a minute`,
      "MTTR: the mean repair time of P1 and P2 outages over the last 45 days against the 45 days before",
      `Service credits avoided: ${qarText(v.creditPerServiceDown)} for each service a major incident took down, less the credits it still cost`,
      "Revenue protected: damage costs recovered from contractors in 90 days and the revenue assurance findings in recovery or recovered",
      inputs.note,
    ],
    inputs,
  };
}
/** This month's rules, read live (each property is the figure saved at that moment). */
export const MONTH_RULES = Object.freeze(Object.defineProperties({}, Object.fromEntries(["staffRatePerMinute", "minutes", "creditPerServiceDown", "firstCreditBand", "rules"].map((k) => [k, { enumerable: true, get: () => monthRules()[k] }]))));
const FIGURES = [
  { key: "revenueProtectedQar", label: "Revenue protected", unit: "qar" },
  { key: "revenueRecoveredQar", label: "Revenue recovered", unit: "qar" },
  { key: "creditsAvoidedQar", label: "Credits avoided", unit: "qar" },
  { key: "daysSaved", label: "Days saved on orders", unit: "days" },
  { key: "hoursReturned", label: "Hours returned", unit: "hours" },
];
const CAUSE_PARTNERS = { excavation: ["ashghal", "fiberworks"], power: ["kahramaa"], rodent: ["fiberworks"], water: ["fiberworks"], splice: ["fiberworks"], closure: ["fiberworks"], vandalism: ["fiberworks"], construction: ["ashghal", "fiberworks"] };
const partnersFor = (cause) => (CAUSE_PARTNERS[cause] ?? ["fiberworks"]).map((k) => PARTNERS[k]);
const topClients = (ids, n = 3) => {
  const counts = new Map();
  for (const id of ids) if (CLIENT[id]) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([id]) => id);
};
const shortList = (ids, total) => {
  const names = ids.map((id) => CLIENT[id]?.short ?? id);
  const more = total - names.length;
  return names.length ? `${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}` : "";
};

/**
 * What the AI workforce delivered this month (Doha month to date), and the work behind each figure: QNBN's records of
 * the month (major incidents restored, faults repaired, orders delivered, damage claims recovered, late-payment charges
 * invoiced, revenue assurance findings recovered) valued by the rules as they stand (monthRules: Admin › AI value & ROI),
 * plus the missions the console ran that carry a value (`live`: the workforce's mission cards; recovering revenue is
 * counted from the findings themselves), and whose figures the rules are.
 */
export function valueThisMonth(d, { assurance = null, live = null, now = d.now } = {}) {
  const from = monthStartOf(now);
  const R = monthRules();
  const inMonth = (t) => t != null && t >= from && t <= now;
  const svc = table(d.services.map((s) => [s.id, s]));
  const items = Object.fromEntries(FIGURES.map((f) => [f.key, []]));
  const add = (key, amount, item) => {
    if (amount > 0) items[key].push({ ...item, amount: key === "hoursReturned" ? round(amount, 1) : Math.round(amount) });
  };
  const hours = (minutes) => minutes / 60;

  // Major incidents restored this month: Yousef's runbook with the field, the partners and the clients.
  for (const i of d.incidents.filter((x) => inMonth(x.restoredAt))) {
    const kids = d.tickets.filter((t) => t.incident === i.id && t.outage);
    const clientIds = topClients(kids.map((t) => t.client).concat(i.clientIds ?? []));
    const credits = Math.max(0, i.servicesDown * R.creditPerServiceDown - (i.creditsQar ?? 0));
    const kept = i.segment ? d.services.filter((s) => s.status === "active" && s.path?.includes(i.segment) && s.protection?.length && !s.protection.includes(i.segment)) : [];
    const keptQar = sum(kept, "mrc");
    const minutes = R.minutes.majorBase + R.minutes.majorPerClient * (i.clients ?? 0);
    const base = {
      ref: i.id,
      missionId: null,
      at: iso(i.restoredAt),
      source: "records",
      cast: castOf({ agents: ["operations", "transport", "rania", "aya", ...(i.cause === "excavation" ? ["basel"] : [])], people: [personOf("c_noc_manager"), personOf("c_duty_engineer")], partners: partnersFor(i.cause), customers: clientIds.map(customerOf) }),
    };
    const story = `${clip(i.title, 90)}: ${plural(i.servicesDown, "service")} at ${plural(i.clients, "client")}${clientIds.length ? ` (${shortList(clientIds, i.clients)})` : ""} back in ${durationText(i.durationH)}`;
    add("creditsAvoidedQar", credits, { ...base, sentence: `${story}; ${qarText(credits)} of credits avoided` });
    add("revenueProtectedQar", keptQar, { ...base, sentence: `${clip(i.title, 90)}: ${plural(kept.length, "service")} kept on their diverse route, ${qarText(keptQar)} a month still billed` });
    add("hoursReturned", hours(minutes), { ...base, sentence: `${story}; ${plural(i.clients, "client")} told the same facts at the same time` });
  }

  // P1 and P2 faults repaired this month: Karim's crews, inside their repair target.
  for (const t of d.tickets.filter((x) => !x.incident && x.outage && !x.excused && ["P1", "P2"].includes(x.priority) && x.status === "resolved" && inMonth(x.restoredAt))) {
    const within = !t.breach && (t.frtTargetHours == null || t.frtHours == null || t.frtHours <= t.frtTargetHours);
    const mrc = sum((t.services ?? [t.service]).map((id) => svc[id]).filter(Boolean), "mrc");
    const c = CLIENT[t.client];
    const base = {
      ref: t.id,
      missionId: null,
      at: iso(t.restoredAt),
      source: "records",
      cast: castOf({ agents: ["operations", "transport"], people: [personOf(hash(t.id) % 3 ? "c_duty_engineer" : "c_standby_engineer")], partners: /splice|closure/i.test(`${t.cause} ${t.causeLabel}`) ? [PARTNERS.fiberworks] : [], customers: [customerOf(t.client)] }),
    };
    const what = `${c?.short ?? t.client}'s service back in ${durationText(t.frtHours ?? (t.restoredAt - t.openedAt) / H)} (${lowerFirst(t.causeLabel ?? t.cause ?? "a fault")})`;
    if (within) add("creditsAvoidedQar", mrc * R.firstCreditBand, { ...base, sentence: `${what}, inside its ${t.frtTargetHours ?? 24}-hour target; ${qarText(mrc * R.firstCreditBand)} of credits avoided` });
    add("hoursReturned", hours(R.minutes.fault), { ...base, sentence: what });
  }

  // Orders ready for service this month: Reem's delivery with the permits and the splicing.
  for (const o of d.orders.filter((x) => x.status === "completed" && inMonth(x.rfsAt))) {
    const ahead = o.committedAt != null ? Math.max(0, Math.round((o.committedAt - o.rfsAt) / DAY)) : 0;
    const c = CLIENT[o.client];
    const base = {
      ref: o.id,
      missionId: null,
      at: iso(o.rfsAt),
      source: "records",
      cast: castOf({ agents: ["frontoffice", "transport", ...(o.rfsBuilding ? [] : ["basel"])], people: [{ name: accountManagerOf(c).name, role: accountManagerOf(c).title }], partners: [PARTNERS.fiberworks, ...(o.rfsBuilding ? [] : [PARTNERS.ashghal])], customers: [customerOf(o.client)] }),
    };
    const title = clip(String(o.title ?? o.id).replace(/^[^·:]+[·:]\s*/, ""), 70);
    add("daysSaved", ahead, { ...base, sentence: `${c?.short ?? o.client}: ${title} ready for service ${plural(ahead, "day")} ahead of its committed date` });
    add("hoursReturned", hours(o.rfsBuilding ? R.minutes.orderReady : R.minutes.orderBuild), { ...base, sentence: `${c?.short ?? o.client}: ${title} delivered in ${plural(o.supplyDays ?? 0, "working day")}` });
  }

  // Damage claims contractors paid this month: Basel's file, Amira's invoice.
  for (const cl of d.claims.filter((x) => inMonth(x.closedAt) && x.recoveredQar > 0)) {
    const base = { ref: cl.id, missionId: null, at: iso(cl.closedAt), source: "records", cast: castOf({ agents: ["basel", "finance"], partners: [PARTNERS.ashghal], customers: [] }) };
    const where = cl.segment ? ` for the damage to ${cl.segment}${SEGMENT[cl.segment] ? ` (${SEGMENT[cl.segment].name.split(" (")[0]})` : ""}` : "";
    add("revenueRecoveredQar", cl.recoveredQar, { ...base, sentence: `${qarText(cl.recoveredQar)} recovered from ${cl.contractor ?? cl.permitHolder ?? "the contractor"}${where}` });
    add("hoursReturned", hours(R.minutes.claim), { ...base, sentence: `Damage claim ${cl.id} against ${cl.contractor ?? "the contractor"} settled` });
  }

  // Late-payment charges invoiced this month: Amira applies them on the next invoice.
  for (const inv of d.invoices.filter((x) => inMonth(x.issuedAt))) {
    const lines = inv.lines ?? d.invoiceLines?.(inv.id, inv.live) ?? [];
    const late = round(sum(lines.filter((l) => l.kind === "late"), "amount"));
    if (!(late > 0)) continue;
    const base = { ref: inv.id, missionId: null, at: iso(inv.issuedAt), source: "records", cast: castOf({ agents: ["finance"], customers: [customerOf(inv.client)] }) };
    add("revenueRecoveredQar", late, { ...base, sentence: `${qarText(late)} of late-payment charges on ${CLIENT[inv.client]?.short ?? inv.client}'s invoice ${inv.id}` });
    add("hoursReturned", hours(R.minutes.late), { ...base, sentence: `Late-payment charges applied for ${CLIENT[inv.client]?.short ?? inv.client}` });
  }

  // Revenue assurance findings put in recovery or recovered this month (the CEO's "recover" missions land here).
  for (const f of assurance?.findings ?? []) {
    const r = f.recovery;
    if (!r) continue;
    const recovered = f.status === "recovered" && inMonth(Date.parse(r.closedAt ?? "")) ? (r.recoveredQar ?? f.amountQar) : 0;
    const inRecovery = f.status === "in_recovery" && inMonth(Date.parse(r.at ?? "")) ? f.amountQar : 0;
    const amount = recovered || inRecovery;
    if (!amount) continue;
    const mission = /\bWF-[0-9A-Z]{4,}\b/.exec(String(r.by ?? ""))?.[0] ?? null;
    const base = { ref: f.id, missionId: mission, at: recovered ? r.closedAt : r.at, source: mission ? "mission" : "records", cast: castOf({ agents: ["finance"], people: [CEO_PEOPLE.c_finance && { name: CEO_PEOPLE.c_finance.name, role: CEO_PEOPLE.c_finance.role }], customers: f.client ? [customerOf(f.client)] : [] }) };
    add("revenueRecoveredQar", amount, { ...base, sentence: `${qarText(amount)} ${recovered ? "recovered" : "in recovery"}: ${clip(f.title, 100)}${f.clientShort ? ` (${f.clientShort})` : ""}` });
    add("hoursReturned", hours(R.minutes.assurance), { ...base, sentence: `Revenue assurance ${f.id}: ${f.typeLabel.toLowerCase()}` });
  }

  // The missions the console ran this month that carry a value (completed), from the workforce's mission cards.
  for (const m of live?.cards ?? []) {
    if (m?.status !== "completed" || !m.value || m.context?.playbook === "ceo.recover-revenue") continue;
    const at = m.updatedAt ?? m.startedAt;
    if (!inMonth(Date.parse(at ?? ""))) continue;
    const base = { ref: m.id, missionId: m.id, at, source: "mission", cast: m.cast ? castOf(m.cast) : castOf({ agents: m.lead ? [m.lead] : [] }) };
    const sentence = m.outcome ?? m.title;
    for (const f of FIGURES) add(f.key, Number(m.value[f.key]) || 0, { ...base, sentence });
  }

  const figures = FIGURES.map((f) => {
    const list = items[f.key].sort((a, b) => b.amount - a.amount || String(b.at).localeCompare(String(a.at)));
    const total = f.key === "hoursReturned" ? round(sum(list, "amount")) : Math.round(sum(list, "amount"));
    return { key: f.key, label: f.label, unit: f.unit, value: total, count: list.length, missions: list.slice(0, 12), more: Math.max(0, list.length - 12), note: noteOf(f.key, list) };
  });
  const by = table(figures.map((f) => [f.key, f.value]));
  const staffQar = round(by.hoursReturned * 60 * R.staffRatePerMinute);
  return {
    period: { from: iso(from), to: iso(now), label: monthLabel(now) },
    figures,
    totals: { ...Object.fromEntries(figures.map((f) => [f.key, f.value])), staffValueQar: staffQar, valueQar: Math.round(by.revenueProtectedQar + by.revenueRecoveredQar + by.creditsAvoidedQar + staffQar), missions: new Set(figures.flatMap((f) => items[f.key].map((x) => x.ref))).size },
    rules: R.rules,
    inputs: R.inputs,
  };
}
function noteOf(key, list) {
  const n = new Set(list.map((x) => x.ref)).size;
  if (!n) return "Nothing yet this month";
  if (key === "revenueProtectedQar") return `${plural(n, "piece")} of work: services kept on their diverse route and clients kept`;
  if (key === "revenueRecoveredQar") return `${plural(n, "recovery", "recoveries")}: claims, late-payment charges and findings`;
  if (key === "creditsAvoidedQar") return `${plural(list.filter((x) => /^MI-/.test(x.ref)).length, "major incident")} and ${plural(list.filter((x) => /^TT-/.test(x.ref)).length, "fault")} inside target`;
  if (key === "daysSaved") return `${plural(n, "order")} ready for service early`;
  return `${plural(n, "piece")} of work the agents ran`;
}

// ---------- growth: the agents' actions on the largest opportunities ----------
const STAGES = ["Qualify", "Develop", "Propose", "Negotiate"];
/** What Reem's survey of an opportunity's build found, seeded by its ID: "48 cell sites: 38 on QNBN fibre, 10 need a lead-in". */
export function surveyFacts(o) {
  const r = seeded(hash(`survey:${o.id}`));
  const n = o.connections ?? 1;
  if (o.product === "MBH") {
    const on = Math.max(1, Math.min(n, Math.round(n * (0.78 + r() * 0.14))));
    return `${plural(n, "cell site")}: ${on} on QNBN fibre, ${n - on} need a lead-in`;
  }
  if (o.product === "C2C-2") return `the ${plural(n, "cabinet link")} along the ring: spare fibre on ${Math.round(82 + r() * 14)}% of the route`;
  if (o.product === "C2NSE") return `the ${plural(n, "security sub-ring link")} and the cabinets they join`;
  if (o.product === "GPON") return `${plural(n, "home")} passed for the wholesale access`;
  if (["COLO", "XC"].includes(o.product)) return "rack space, power and cross-connects in the central office";
  return `the route${n > 1 ? `s to ${plural(n, "site")}` : ""}: a diverse path is available`;
}
/** The tariff a product is priced from, in words: "tariff R-02", "the wholesale reference offer". */
export const tariffName = (product) => {
  const t = PRODUCTS[product]?.tariff ?? "";
  return /^R-\d+/.test(t) ? `tariff ${t.split(" ")[0]}` : t ? `the ${t.toLowerCase()}` : "the published tariff";
};
/**
 * What the agents do on an opportunity, by its stage in QNBN's records: Lina qualifies and quotes, Reem surveys, Lina
 * follows up with Amira checking the margin. Done steps are dated in the past and the next ones ahead, seeded by its ID.
 */
export function growthActions(o, { now = Date.now() } = {}) {
  const c = CLIENT[o.client];
  const r = seeded(hash(`growth:${o.id}`));
  const stage = Math.max(0, STAGES.indexOf(o.stage));
  const rep = c?.contact ? CONTACT[c.contact]?.name : null;
  const who = rep ? `${rep} (${c.short})` : (c?.short ?? "the client");
  const steps = [
    { agent: "lina", text: `Lina qualified the need with ${who}` },
    { agent: "frontoffice", text: `Reem ${["COLO", "XC"].includes(o.product) ? "checked" : "surveyed"} ${surveyFacts(o)}` },
    { agent: "lina", text: `Lina quoted ${qarShort(o.value)} for the first year from ${tariffName(o.product)}` },
    { agent: "lina", text: `Lina follows up on the terms with ${who}; Amira checks the margin` },
  ];
  const back = [26, 17, 9, 3].map((dd) => dd + Math.floor(r() * 3));
  return steps.map((s, k) => {
    const state = k < stage ? "done" : k === stage ? "now" : "next";
    const at = state === "done" ? now - back[k] * DAY : state === "now" ? now : addWorkingDays(now, 2 + (k - stage) * 3);
    return { agent: agentOf(s.agent), text: s.text, state, at: iso(at) };
  });
}

// ---------- the missions the console runs (the workforce foundation) ----------
const LIVE_MS = 2500;
let liveCache = null;
/** The live missions this month and today's roll-up, from server/noc/workforce.js; null when it is not running. */
async function foundationLive({ now = Date.now() } = {}) {
  if (liveCache && Math.abs(now - liveCache.at) < LIVE_MS) return liveCache.value;
  let value = null;
  try {
    const [{ workflows }, wf] = await Promise.all([import("../workflows.js"), import("./workforce.js")]);
    if (typeof wf.missionCard === "function") {
      const from = iso(monthStartOf(now));
      const cards = [];
      for (const w of workflows.list()) {
        if (!(w.createdAt >= from || !FINAL.has(w.status) || String(w.data?.context?.playbook ?? "").startsWith("ceo."))) continue;
        try {
          const card = wf.missionCard(w);
          if (!card) continue;
          // What the agent said when it asked for the approval (the step's own words in the mission's scenario).
          const pending = w.access?.pending?.[0];
          const step = pending?.step ? (w.data?.scenario?.steps ?? []).find((s) => s.id === String(pending.step).split("-")[0]) : null;
          cards.push(step?.detail ? { ...card, ceoNote: step.detail } : card);
        } catch {
          /* a mission the foundation cannot read is left out */
        }
      }
      let today = null;
      try {
        today = wf.todaySummary?.({ now }) ?? null;
      } catch {
        today = null;
      }
      value = { today, cards };
    }
  } catch {
    value = null;
  }
  liveCache = { at: now, value };
  return value;
}
let liveSource = foundationLive;
/** Where the live missions come from: the tests give a fixture (or null for none). */
export const useWorkforceSource = (fn) => void ((liveSource = fn), (liveCache = null));
/** The live missions: { today, cards } or null. */
export async function liveWorkforce(opts = {}) {
  if (typeof liveSource !== "function") return null;
  try {
    return (await liveSource(opts)) ?? null;
  } catch {
    return null;
  }
}

/** A mission card cut to what the CEO's page and the AI need: its state, what it waits for and what it delivered. */
export function missionBrief(m) {
  if (!m) return null;
  const running = !FINAL.has(m.status);
  return {
    id: m.id,
    title: m.title,
    status: m.status,
    statusText: m.statusText ?? null,
    running,
    outcome: m.outcome ?? null,
    startedAt: m.startedAt ?? null,
    updatedAt: m.updatedAt ?? null,
    lead: m.lead ? { key: m.lead.key, name: m.lead.name, nameAr: AGENT_AR[String(m.lead.key ?? "").replace(/^x_/, "")] ?? null, title: m.lead.title, portrait: m.lead.portrait ?? null } : null,
    waiting: (m.waiting ?? []).map((x) => ({ stepKey: x.stepKey ?? null, kind: x.kind, title: x.title, who: x.who ?? null, amountQar: x.amountQar ?? null, requestId: x.requestId ?? null, via: x.via ?? null })),
    context: m.context ? { kind: m.context.kind, id: m.context.id, label: m.context.label, playbook: m.context.playbook ?? null } : null,
    value: m.value ?? null,
    done: (m.steps ?? []).filter((s) => s.status === "done").length,
    steps: (m.steps ?? []).length,
  };
}
/** The newest mission filed under a context (kind and id), optionally of one playbook. */
export function missionFor(cards, kind, id, playbook = null) {
  if (!cards?.length || !kind || id == null) return null;
  const list = cards.filter((m) => m?.context?.kind === kind && String(m.context.id) === String(id) && (!playbook || m.context.playbook === playbook));
  list.sort((a, b) => String(b.startedAt ?? b.updatedAt ?? "").localeCompare(String(a.startedAt ?? a.updatedAt ?? "")));
  return list.find((m) => !FINAL.has(m.status)) ?? list[0] ?? null;
}
/** Whether a mission waits on the CEO: one of his playbooks (or filed for him) waiting for an approval. */
export const waitsOnCeo = (m) => Boolean(m && !FINAL.has(m.status) && (m.context?.area === "ceo" || String(m.context?.playbook ?? "").startsWith("ceo.")) && (m.waiting ?? []).some((x) => x.kind === "approval" || /\bCEO\b|Eng\. Ahmad/i.test(`${x.who ?? ""} ${x.title ?? ""}`)));

// ---------- the CEO's own recoveries: when QNBN Finance approves, the findings go in recovery ----------
export const FINANCE_STEP = "s2";
const FINDING_ID = /\bRA-[A-Z]{2}-[0-9A-Z]{6}\b/g;
/** The revenue assurance findings a "recover missing revenue" mission is about (named in its steps). */
export const findingIdsOf = (w) => [...new Set(JSON.stringify(w?.data?.scenario?.steps ?? []).match(FINDING_ID) ?? [])];
const applied = new Set();
/**
 * Follows the CEO's "recover missing revenue" missions: once QNBN Finance approves (the person's task in step s2 is
 * done), each finding the mission names goes in recovery, as by the revenue assurance page. `recover` is
 * revenue-assurance.js's; a finding already in recovery is left as it is.
 */
export async function onCeoMission(w, { recover }) {
  if (w?.data?.context?.playbook !== "ceo.recover-revenue" || applied.has(w.id)) return [];
  const approval = (w.data.log ?? []).find((e) => e.type === "human" && e.stepId === FINANCE_STEP && e.result === "done");
  if (!approval) return [];
  applied.add(w.id);
  const by = `Amira (AI agent), approved by ${approval.by ?? approval.assignee ?? "QNBN Finance"} · ${w.id}`;
  const out = [];
  for (const id of findingIdsOf(w)) {
    try {
      await recover(id, { by });
      out.push(id);
    } catch {
      /* already in recovery, or no longer in the records */
    }
  }
  return out;
}
/** Starts following the missions (called by the CEO view's service start; once). */
let following = false;
export async function followCeoMissions({ recover }) {
  if (following) return true;
  try {
    const { workflows } = await import("../workflows.js");
    workflows.on("workflow", (w) => void onCeoMission(w, { recover }).catch(() => {}));
    following = true;
    return true;
  } catch {
    return false;
  }
}
