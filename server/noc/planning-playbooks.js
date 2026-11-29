// Network planning's playbooks: the AI workforce plans, sells and builds with QNBN's people, partners and clients. Each
// action on a planning page (prepare a hot cable's upgrade, offer a circuit's diverse route or build it, turn an area's
// demand into orders, run a batch programme in waves, deliver a blocked or late order, offer GBI's spare capacity) is a
// scenario filled with the live facts of the item it is about, which the workforce foundation (server/noc/workforce.js)
// runs as a real mission tagged with the item's context. Agents are named by their keys or the edition's specialists'
// refs (aya, basel, lina, ziad) and people by the pack's contact keys (c_…): the foundation maps both to the running
// app's keys. Steps the Designer's engine added this round (a Dynamics 365 record, parallel branches) are used once the
// engine runs them; until then the steps every edition already runs do the same work (a task on the mission's case in
// Dynamics 365, the waves one after the other).
import { NETWORK } from "../network-twin.js";
import { CLIENTS, DAY, hash, km as haversine, PRODUCTS, quote, supplyCompensationDays } from "../qnbn-data.js";
import { cableDetail, liveCapacity } from "./capacity.js";
import { circuitDetail } from "./resilience.js";
import { liveRollout, MUNICIPALITIES } from "./rollout.js";
import { programme } from "./programmes.js";
import { chasePlan, orderJourney } from "./order-journey.js";
import { INTERNATIONAL, view as gbiView } from "./international.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const CLIENT = table(CLIENTS.map((c) => [c.id, c]));
const SITE = table(NETWORK.sites.map((s) => [s.id, s]));
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const lower = (v) => String(v ?? "").trim().toLowerCase();
const num = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");
const qar = (n) => `QAR ${num(n)}`;
const qarShort = (n) => {
  const v = Math.round(Number(n) || 0);
  return Math.abs(v) >= 1e6 ? `QAR ${(v / 1e6).toFixed(Math.abs(v) >= 1e7 ? 1 : 2)}M` : Math.abs(v) >= 1e4 ? `QAR ${Math.round(v / 1e3)}k` : qar(v);
};
const plural = (n, word, many = `${word}s`) => `${num(n)} ${Number(n) === 1 ? word : many}`;
const pct = (v, d = 0) => `${(Number(v || 0) * 100).toFixed(d)}%`;
const ms = (t) => (typeof t === "number" ? t : t ? Date.parse(t) : NaN);
const TZ = "Asia/Qatar";
const dayText = (t) => (Number.isFinite(ms(t)) ? new Date(ms(t)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: TZ }).replace(",", "") : "to be confirmed");
const monthYear = (t) => (Number.isFinite(ms(t)) ? new Date(ms(t)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: TZ }) : "–");
// Lower-cases a label's first letter to run on in a sentence ("Full on its orders" → "full on its orders"), but never a
// name ("QatarEnergy's", "ExpressRoute", "Ashghal permits desk").
const PROPER = /^(Ashghal|Kahramaa|Gulf|Ooredoo|Vodafone|Qatar|QatarEnergy|Ethernet|Ras|Al|Lusail|Doha|Msheireb|Microsoft|Google|GBI|Noor|Reem|Karim|Basel|Ziad|Lina|Amira|Aya)\b/;
const lcFirst = (s) => (/^[A-Z][a-z]+\b/.test(s) && !PROPER.test(s) && !/^[A-Z][a-z]+[A-Z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const ucFirst = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** A detail as a sentence of its own: a capital first, a full stop last. */
const sentence = (s) => {
  const t = ucFirst(String(s ?? "").trim());
  return t && !/[.!?]$/.test(t) ? `${t}.` : t;
};
/** "A, B and 3 more". */
function listed(names, max = 4) {
  const xs = [...new Set(names.filter(Boolean))];
  if (!xs.length) return "";
  const shown = xs.slice(0, max);
  const body = xs.length > max ? [...shown, `${xs.length - max} more`] : shown;
  return body.length < 2 ? body[0] : `${body.slice(0, -1).join(", ")} and ${body.at(-1)}`;
}
/** One line within `max` characters, cut at a sentence (or a word) rather than mid-word. */
export function fit(text, max) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "));
  if (stop > max * 0.6) return cut.slice(0, stop + 1);
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > max * 0.6 ? space : max - 1).replace(/[,;:\s]+$/, "")}…`;
}
/** Paragraphs (an email, a person's task) within `max` characters, line breaks kept. */
function fitPara(text, max) {
  const s = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const stop = Math.max(cut.lastIndexOf(".\n"), cut.lastIndexOf(". "));
  return stop > max * 0.6 ? cut.slice(0, stop + 1) : `${cut.slice(0, cut.lastIndexOf(" ")).trimEnd()}…`;
}

// ---------- the scenario ----------
/** Numbers the steps s1, s2… in order and links each to the one after it unless it says where it goes ("@name" names a step). */
export function numbered(list) {
  const steps = list.filter(Boolean);
  const ids = new Map(steps.map((s, i) => [s.name ?? `#${i}`, `s${i + 1}`]));
  const ref = (v) => (typeof v === "string" && v.startsWith("@") ? (ids.get(v.slice(1)) ?? v) : v);
  return steps.map((s, i) => {
    const { name: _name, ...rest } = s;
    const out = { id: `s${i + 1}`, ...rest };
    if (out.type !== "end" && out.next === undefined) out.next = `s${i + 2}`;
    // A person who can't do their task leaves the work to carry on, unless the step says where it goes then.
    if (out.type === "human" && out.otherwise === undefined) out.otherwise = out.next;
    for (const k of ["next", "otherwise", "timeout"]) if (out[k] !== undefined) out[k] = ref(out[k]);
    if (Array.isArray(out.branches)) out.branches = out.branches.map(ref);
    return out;
  });
}
const scenarioOf = ({ name, description, leadAgent, steps }) => ({ name: fit(name, 80), description: fit(description, 400), leadAgent, trigger: { type: "manual" }, subject: { type: "none" }, steps: numbered(steps) });

// Field length limits of the Designer's steps (designer.js checkScenario).
const task = (agent, title, detail, extra = {}) => ({ type: "task", agent, title: fit(title, 80), detail: fit(detail, 400), ...extra });
const email = (agent, to, subject, message, extra = {}) => ({ type: "email", agent, to, subject: fit(subject, 120), message: fitPara(message, 1500), ...extra });
const partner = (agent, id, title, message, capture, extra = {}) => ({ type: "partner", agent, partner: id, title: fit(title, 100), message: fitPara(message, 1500), capture: fit(capture, 40), ...extra });
const person = (agent, to, title, message, { due = 240, capture = null, ...extra } = {}) => ({ type: "human", agent, to, title: fit(title, 120), message: fitPara(message, 800), dueMinutes: due, ...(capture ? { capture: fit(capture, 40) } : {}), ...extra });
const approval = (agent, title, amount, detail, extra = {}) => ({ type: "approval", agent, title: fit(title, 120), op: "po.approve", amount: Math.max(0, Math.round(amount || 0)), signOff: true, detail: fit(detail, 400), ...extra });
const caseTask = (agent, title, detail, extra = {}) => ({ type: "d365", agent, title: fit(title, 120), detail: fitPara(detail, 800), ...extra });
const end = (summary, attention = false, extra = {}) => ({ type: "end", status: attention ? "needs_attention" : "completed", summary: fit(summary, 200), ...extra });

// ---------- what the Designer's engine runs ----------
const PROBES = {
  d365record: () => ({ name: "Engine check", leadAgent: "frontoffice", steps: [{ id: "s1", type: "d365record", agent: "frontoffice", title: "Check", op: "create", table: "opportunity", fields: { name: "Check" }, next: "s2" }, { id: "s2", type: "end", status: "completed", summary: "Checked" }] }),
  parallel: () => ({
    name: "Engine check",
    leadAgent: "frontoffice",
    steps: [
      { id: "s1", type: "parallel", agent: "frontoffice", title: "Check", branches: ["s2", "s3"], join: "all", next: "s4" },
      { id: "s2", type: "task", agent: "frontoffice", title: "A", next: "join" },
      { id: "s3", type: "task", agent: "frontoffice", title: "B", next: "join" },
      { id: "s4", type: "end", status: "completed", summary: "Checked" },
    ],
  }),
};
const engine = new Map();
/**
 * Whether the Designer's engine runs a step type this round added: its validation keeps the step and a mission playbook
 * carries it out. A "no" is asked again after ten minutes (the engine may be updated while the app runs).
 */
export async function engineHas(type) {
  const known = engine.get(type);
  if (known && (known.ok || Date.now() - known.at < 600_000)) return known.ok;
  let ok = false;
  try {
    const { checkScenario } = await import("../designer.js");
    ok = Boolean(PROBES[type]) && checkScenario(PROBES[type](), "SC-000000").scenario.steps.some((s) => s.type === type) && (await runsStep(type));
  } catch {
    ok = false;
  }
  engine.set(type, { ok, at: Date.now() });
  return ok;
}
/** Whether a mission playbook (server/playbooks) carries out a step type. */
async function runsStep(type) {
  const [{ readdir, readFile }, path] = await Promise.all([import("node:fs/promises"), import("node:path")]);
  const dir = path.join(import.meta.dirname, "..", "playbooks");
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".js"))) if ((await readFile(path.join(dir, file), "utf8")).includes(`"${type}"`)) return true;
  return false;
}
/** For the tests: forget what the engine was found to run (or say it). */
export function setEngineForTests(type, ok = null) {
  if (ok === null) engine.delete(type);
  else engine.set(type, { ok, at: Date.now() });
}

const FIELD_LABEL = { name: "Opportunity", title: "Job", client: "Client", value: "Estimated value (QAR)", stage: "Stage", probability: "Probability (%)", product: "Product", vendor: "Vendor", workType: "Work", site: "Site", order: "Order", status: "Status", description: "Detail", notes: "Detail" };
/**
 * A Dynamics 365 record the mission writes, with the record module's plain field names (server/d365-records.js): an
 * opportunity { name, client, value, stage, probability, product, description } or a work order { title, vendor,
 * client, workType, site, order, status, notes }. The engine's record step, else a task on the mission's case with the
 * same facts.
 */
async function recordStep(agent, kind, title, fields, extra = {}) {
  const head = kind === "workorder" ? { title: fit(title, 120) } : { name: fit(title, 120) };
  const clean = Object.fromEntries(Object.entries({ ...head, ...fields }).filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => [k, typeof v === "number" ? String(Math.round(v)) : fit(String(v), 600)]));
  if (await engineHas("d365record")) return { type: "d365record", agent, title: fit(title, 120), op: "create", table: kind, fields: clean, ...extra };
  const label = kind === "opportunity" ? "Sales opportunity" : kind === "workorder" ? "Work order" : "Record";
  const { capture: _capture, ...rest } = extra;
  return caseTask(agent, `${label}: ${title}`, Object.entries(clean).filter(([k]) => !["name", "title"].includes(k)).map(([k, v]) => `${FIELD_LABEL[k] ?? k}: ${v}`).join("\n"), rest);
}

// ---------- who acts ----------
const PARTNER_OF = { "ACC-OOREDOO": "ooredoo-noc", "ACC-VODAFONE": "vodafone-noc" };
const OPERATOR_NAME = { "ACC-OOREDOO": "Ooredoo", "ACC-VODAFONE": "Vodafone Qatar" };
/** A client's own contact (the pack's key), or the key account manager who speaks for clients without one. */
const contactOf = (clientId) => CLIENT[clientId]?.contact ?? "c_account_manager";
const clientOfName = (name) => CLIENTS.find((c) => c.name === name || c.short === name) ?? null;
/**
 * A message for a client: an email to their contact, or (a client with no contact on file) a task for the key account
 * manager to pass it on in person.
 */
function tell(agent, contact, clientName, subject, message, extra = {}) {
  if (contact && contact !== "c_account_manager") return email(agent, contact, subject, message, extra);
  const body = message.replace(/^Dear \{recipient\},\s*/, "").replace(/\s*\{agent\},[^\n]*$/, "");
  return person(agent, "c_account_manager", `Tell ${clientName}: ${subject}`, `${clientName} has no contact on file for this: please pass it on and note their answer.\n\n${body}`, { due: 480, capture: "Account manager's note", ...extra, otherwise: extra.otherwise ?? extra.next });
}
/** A route as its sites in order, shortened in the middle when long. */
const routeText = (names, km) => `${names.length <= 4 ? names.join(" → ") : `${names.slice(0, 2).join(" → ")} → ${plural(names.length - 3, "more site")} → ${names.at(-1)}`} (${km} km)`;

// The service line a piece of work serves (server/noc/services.js decides once it is there; until then the same rules).
let serviceOfFn = null;
import("./services.js").then(
  (m) => {
    if (typeof m.serviceOf === "function") serviceOfFn = m.serviceOf;
  },
  () => {},
);
/** The QNBN service line of a client's product: operators, UGN, enterprise, private networks, colocation, FTTH or international. */
export function serviceFor({ client = null, product = null } = {}) {
  if (serviceOfFn) {
    try {
      const s = serviceOfFn({ client, product });
      if (s) return s;
    } catch {
      // the rules below
    }
  }
  if (product === "GPON") return "ftth";
  if (["COLO", "XC"].includes(product)) return "colocation";
  if (product === "MBH") return "operators";
  const c = CLIENT[client];
  if (!c) return product ? "enterprise" : null;
  if (c.id === "ACC-GBI") return "international";
  if (c.sector === "Telecom operators") return "operators";
  if (["Government", "Regulator"].includes(c.type)) return "ugn";
  if (["Energy", "Real estate & hospitality", "Health", "Education"].includes(c.sector)) return "private";
  return "enterprise";
}

// ---------- 1. Capacity: prepare a hot cable's upgrade ----------
/** A cable's upgrade: the cable, the recommended relief, its business case, the clients whose orders wait on it and the operators' 5G reservations. */
export function upgradeFacts(segment, { model = liveCapacity() } = {}) {
  const id = String(segment ?? "").trim().toUpperCase();
  const c = id ? cableDetail(model, id) : null;
  if (!c) throw fail(404, `No cable ${clip(segment, 30) || "with that ID"} on the network`);
  const option = c.upgrades.find((u) => u.recommended) ?? c.upgrades.find((u) => u.feasible) ?? c.upgrades[0];
  if (!option) throw fail(409, `${c.id} has no upgrade option`);
  const clients = new Map();
  for (const o of c.orders) {
    const x = clients.get(o.client) ?? { id: o.client, name: o.clientName ?? CLIENT[o.client]?.name ?? o.client, short: CLIENT[o.client]?.short ?? o.clientName ?? o.client, contact: contactOf(o.client), orders: [], fibres: 0, firstYearQar: 0 };
    x.orders.push(o.id);
    x.fibres += o.fibres;
    x.firstYearQar += o.quoteQar || (o.mrc ?? 0) * 12 + (o.nrc ?? 0);
    clients.set(o.client, x);
  }
  const operators = new Map();
  for (const p of c.plans) {
    const x = operators.get(p.client) ?? { id: p.client, name: p.operator, short: CLIENT[p.client]?.short ?? p.operator, contact: contactOf(p.client), sites: 0, fibres: 0, plans: [] };
    x.sites += p.sites;
    x.fibres += p.fibres;
    x.plans.push(p.id);
    operators.set(p.client, x);
  }
  const e = option.economics;
  const now = model.now ?? Date.now();
  const f = c.fibres;
  const runsOut = f.short > 0 ? `already short by ${plural(f.short, "fibre")} on its orders` : c.exhaustion.months === 0 ? "full on its orders" : c.exhaustion.months === null ? "not growing toward full" : c.exhaustion.months > 36 ? "full beyond three years at today's order rate" : `full in about ${lcFirst(c.exhaustion.label)} (${monthYear(c.exhaustion.at)})`;
  return {
    cable: c,
    option,
    economics: e,
    clients: [...clients.values()].sort((a, b) => b.firstYearQar - a.firstYearQar),
    operators: [...operators.values()].sort((a, b) => b.sites - a.sites),
    route: `${c.fromName} → ${c.toName}`,
    runsOut,
    readyAt: now + option.leadTime.weeks[1] * 7 * DAY,
    waitingQar: (e.pipelineQar ?? 0) + (e.plansQar ?? 0),
    po: `PO-${String(new Date(now).getUTCFullYear()).slice(2)}-${String(4000 + (hash(`po:${c.id}:${new Date(now + 3 * 3_600_000).toISOString().slice(0, 10)}`) % 5000)).padStart(4, "0")}`,
  };
}

async function buildUpgrade(args) {
  const f = upgradeFacts(args.segment ?? args.cable ?? args.id, { model: liveCapacity() });
  const { cable: c, option: u, economics: e } = f;
  const capex = u.capex.totalQar;
  const blow = u.id === "blow";
  // The relief as a thing ("a new 288-fibre cable blown into a spare sub-duct") and as the works the contractor does.
  const relief = blow ? "a new 288-fibre cable blown into a spare sub-duct" : "a new duct route with a 288-fibre cable";
  const scope = blow ? `blow a 288-fibre cable into a free sub-duct over ${c.lengthKm} km and joint it at ${plural(Math.max(1, c.closures.length), "closure")}` : `lay a new 2 × 110 mm duct over ${c.lengthKm} km with chambers, pull a 288-fibre cable and joint it`;
  const waiting = [
    f.clients.length ? `${qarShort(e.pipelineQar)} a year from ${plural(c.orders.length, "order")} (${listed(f.clients.map((x) => x.short), 3)})` : null,
    f.operators.length ? `${qarShort(e.plansQar)} from ${plural(f.operators.reduce((s, x) => s + x.sites, 0), "reserved 5G site")} (${listed(f.operators.map((x) => x.short))})` : null,
  ].filter(Boolean);
  const payback = e.paybackMonths ? `pays back in ${plural(e.paybackMonths, "month")} of sales` : "pays back once the cable is full";
  const start = !e.needed ? "it is not needed yet: built ahead of demand" : e.startNow ? "start now" : `start by ${dayText(e.startBy)}`;
  const told = [...f.clients, ...f.operators.filter((o) => !f.clients.some((x) => x.id === o.id))].filter((x) => CLIENT[x.id]?.contact).slice(0, 3);
  const letter = (x) => {
    const many = x.orders?.length > 1;
    const whose = x.orders ? `Your order${many ? "s" : ""} ${listed(x.orders, 3)} run${many ? "" : "s"} over QNBN cable ${c.id} (${f.route}).` : `${plural(x.sites, "site")} of your 5G plan (${listed(x.plans, 2)}) are reserved on QNBN cable ${c.id} (${f.route}).`;
    const effect = c.fibres.short > 0 ? `Its orders already need more fibres than it has: your order${many ? "s wait" : " waits"} for the new cable, and we will confirm the new date with you this week.` : x.orders ? `The fibres for your order${many ? "s" : ""} are reserved on it today, so your committed date${many ? "s do" : " does"} not change; the new cable keeps room for your next orders on this route.` : "Your reservation stands; the new cable leaves room for the rest of your plan on this route.";
    return `Dear {recipient},\n\n${whose} The cable is ${pct(c.fibres.utilisation)} committed, so we are adding ${relief}: approved today, with our contractor booked. The new fibres are ready by ${dayText(f.readyAt)}.\n\n${effect}\n\nYour account manager, Noor Al-Jaber, can take you through the works.\n\n{agent}, QNBN Wholesale & Enterprise`;
  };
  const steps = [
    task("finance", `Build the business case for ${c.id}`, `${c.id} (${f.route}) is ${pct(c.fibres.utilisation)} committed and ${f.runsOut}. Capex ${qar(capex)} for ${relief}. Waiting on it: ${waiting.length ? waiting.join(" and ") : "no order yet, only its growth"}. It ${payback}; ${start}.`),
    task("frontoffice", `Design the build: ${blow ? "a new cable in a spare sub-duct" : "a new duct route and cable"}`, `${c.id}: ${scope}. ${u.leadTime.label}. After it: ${num(u.after.total)} fibres, ${pct(u.after.utilisation)} committed (${lcFirst(u.after.label)} of runway). Acceptance: bidirectional OTDR at 1310 and 1550 nm.`),
    approval("finance", `Approve the upgrade of ${c.id}: the CTO's sign-off`, capex, `${relief.charAt(0).toUpperCase()}${relief.slice(1)} on ${c.id} (${f.route}) for ${qar(capex)}. ${waiting.length ? `${waiting.join(" and ")} wait on this cable` : "Built ahead of demand"}; it ${payback}. Ready ${dayText(f.readyAt)} if approved today.`, { otherwise: "@declined" }),
    task("ziad", `Raise purchase order ${f.po} for ${c.id}`, `${f.po} on the Gulf FiberWorks framework contract: ${qar(capex)} to ${scope}, approved by the CTO. Cable drums and joint closures reserved in the central-office stores.`),
    partner("ziad", "gulf-fiberworks", `Book Gulf FiberWorks for ${c.id}`, `QNBN purchase order ${f.po} (approved) for cable ${c.id}, ${f.route}: ${scope}. Please confirm the crew, the start date and the completion date (we plan ${u.leadTime.weeks[0]}-${u.leadTime.weeks[1]} weeks), and that your team runs QNBN's acceptance test: bidirectional OTDR at 1310 and 1550 nm, under 0.3 dB per connector plus 0.7 dB/km.`, "Gulf FiberWorks booking"),
    ...told.map((x) => email("lina", x.contact, x.orders ? `More fibre on ${f.route}: your order${x.orders.length === 1 ? "" : "s"} ${listed(x.orders, 2)}` : `More fibre on ${f.route} for your 5G plan`, letter(x))),
    await recordStep("ziad", "workorder", `Relieve ${c.id}: ${blow ? "new 288-fibre cable in a spare sub-duct" : "new duct route and 288-fibre cable"}`, {
      vendor: "Gulf FiberWorks",
      workType: blow ? "Cable blowing and jointing" : "Civil works, cabling and jointing",
      site: c.id,
      status: "Requested",
      notes: `${f.po}, ${qar(capex)} approved by the CTO: ${scope} (${f.route}). Ready ${dayText(f.readyAt)}. Gulf FiberWorks: {Gulf FiberWorks booking}`,
    }),
    end(`${c.id}: upgrade approved (${qarShort(capex)}), ${f.po} raised, Gulf FiberWorks booked${told.length ? ` and ${plural(told.length, "client")} told` : ""}`),
    end(`The CTO did not approve the upgrade of ${c.id}: the planning manager reviews the business case`, true, { name: "declined" }),
  ];
  return scenarioOf({
    name: `Upgrade of ${c.id}: business case, approval, contractor and clients`,
    description: `${c.id} (${f.route}) is ${pct(c.fibres.utilisation)} committed and ${f.runsOut}. Amira builds the business case, Reem designs the build, the CTO approves ${qarShort(capex)}, Ziad raises the purchase order and books Gulf FiberWorks over A2A, and Lina tells the clients whose orders wait on the cable.`,
    leadAgent: "finance",
    steps,
  });
}

// ---------- 2. Resilience: offer the fix, or build it ----------
/** A circuit's fix: the shared risk, the recommended diverse route, its price at the tariff and what it protects. */
export function fixFacts(circuitId, { detail = null } = {}) {
  const d = detail ?? circuitDetail(circuitId);
  if (!d) throw fail(404, `No circuit ${clip(circuitId, 30) || "with that ID"} on the network`);
  const fix = d.fix;
  const option = fix?.recommended ?? null;
  if (!fix?.found || !option) throw fail(409, `${d.id}: ${fix?.summary ?? "no fix is needed"}`);
  const [A, B] = d.ends;
  const radial = SITE[A] && SITE[B] ? haversine([SITE[A].lat, SITE[A].lon], [SITE[B].lat, SITE[B].lon]) : option.km;
  const price = quote({ product: "P2P-2", distanceKm: radial, connections: 1, addedLater: true });
  const client = clientOfName(d.client);
  const shared = d.risks.filter((r) => r.severity > 0 && r.kind !== "unprotected").map(sharedWord);
  const build = option.newBuild[0] ?? null;
  return {
    circuit: d,
    fix,
    option,
    client,
    contact: d.contact ?? client?.contact ?? null,
    price,
    build,
    shared,
    unprotected: !d.protection,
    credits8h: d.whatIf?.creditsQar?.["8h"] ?? 0,
    credits24h: d.whatIf?.creditsQar?.["24h"] ?? 0,
    paybackMonths: price.mrc ? Math.max(1, Math.ceil(option.capex.totalQar / price.mrc)) : null,
    lead: option.leadTime.label.split(":")[0],
    service: serviceFor({ client: client?.id, product: /backhaul/i.test(d.type) && /tower|cell/i.test(d.type) ? "MBH" : null }),
  };
}
const availText = (a) => `${Number(a.availabilityPct).toFixed(a.availabilityPct >= 99.999 ? 4 : 3)}%`;
const outageText = (min) => (min >= 90 ? `${(min / 60).toFixed(1)} hours` : plural(Math.max(1, Math.round(min)), "minute"));
/** How long the charge takes to repay the build: months while short, years when long. */
const repaidText = (months) => (!months ? null : months <= 24 ? `the charge repays it in ${plural(months, "month")}` : `the charge repays it in about ${plural(Math.round(months / 12), "year")}: a resilience investment`);
/** What a circuit's two paths share, in words: "cable LUS-WB-02", "a duct (A and B, 420 m)", "Msheireb CO". */
function sharedWord(r) {
  const what = r.label.replace(/^[^:]+:\s*/, "");
  if (r.kind === "cable") return `cable ${what}`;
  if (r.kind === "duct") return `a duct (${what}, ${num((r.km ?? 0) * 1000)} m)`;
  if (r.kind === "landing") return `the landing station (${what})`;
  return what;
}

async function buildOfferFix(args) {
  const f = fixFacts(args.circuit ?? args.id);
  const { circuit: d, option: o, price } = f;
  const who = f.client?.short ?? d.client;
  const riskWords = f.unprotected ? `has a single path today (${d.primary.km} km): any cut on it takes the circuit down` : `shares ${listed(f.shared, 3)} with its protection: one cut there can take both paths down`;
  const route = routeText(o.siteNames, o.km);
  const buildWords = f.build ? `, with a new ${f.build.km} km lead-in from ${f.build.fromName} to ${f.build.toName}` : " on existing cables";
  const steps = [
    task("aya", `Work out what the shared route puts at risk on ${d.id}`, `${d.id} (${who}, ${d.type}, ${d.criticality}, ${qar(d.monthlyQar)} a month) ${riskWords}. ${d.whatIf?.headline ?? ""} Expected outage ${outageText(f.fix.before.outageMinYear)} a year today.`),
    task("lina", `Price the diverse route for ${who}`, `${o.label}: ${route}${buildWords}. Tariff R-02, an added connection on the same route (${price.band}): ${qar(price.mrc)} a month and ${qar(price.nrc)} set-up. QNBN's build ${qar(o.capex.totalQar)}${f.paybackMonths ? `; ${repaidText(f.paybackMonths)}` : ""}. Ready in ${f.lead}.`),
    person("lina", "c_account_manager", `Review the resilience proposal for ${who} (${d.id})`, `Lina has priced a ${lcFirst(o.label)} route for ${d.id} (${who}): ${qar(price.mrc)} a month and ${qar(price.nrc)} set-up, ready in ${f.lead}; availability ${availText(f.fix.before)} → ${availText(o.after)}. Please check it before it goes to the client and say in the note whether you will call them yourself.`, { due: 240, capture: "Account manager's review", otherwise: "@held" }),
    tell(
      "lina",
      f.contact,
      who,
      `Protecting ${d.id}: a ${lcFirst(o.label)} route`,
      `Dear {recipient},\n\nYour circuit ${d.id} from ${d.endNames.join(" to ")} ${riskWords}. If that happened, restoring it could take hours: at 8 hours the service credits alone would be ${qar(f.credits8h)}, and the hours without service would be yours.\n\nWe propose a ${lcFirst(o.label)} route: ${route}${buildWords}. It ${o.tierDetail}.\n\nPrice (CRA-approved tariff R-02): ${qar(price.mrc)} a month and ${qar(price.nrc)} set-up. Ready in ${f.lead} from your order. Availability goes from ${availText(f.fix.before)} to ${availText(o.after)}; expected outage from ${outageText(f.fix.before.outageMinYear)} to ${outageText(o.after.outageMinYear)} a year.\n\nYour account manager, Noor Al-Jaber, will call you to go through it.\n\n{agent}, QNBN Wholesale & Enterprise`,
    ),
    await recordStep("lina", "opportunity", `Diverse route for ${d.id} (${who})`, {
      client: f.client?.id ?? d.client,
      value: price.firstYear,
      stage: "Propose",
      probability: 60,
      product: "P2P-2",
      description: `${o.label} route for ${d.id}: ${route}${buildWords}. ${qar(price.mrc)} a month, ${qar(price.nrc)} set-up, ready in ${f.lead}. QNBN's build ${qar(o.capex.totalQar)}. Account manager: {Account manager's review}`,
    }),
    end(`Proposal sent to ${who}: ${lcFirst(o.label)} route at ${qar(price.mrc)} a month, ready in ${f.lead}; opportunity in Dynamics 365`),
    end(`The account manager held the proposal for ${d.id}: it waits for her changes`, true, { name: "held" }),
  ];
  return scenarioOf({
    name: `Offer ${who} a diverse route for ${d.id}`,
    description: `${d.id} ${riskWords}. Aya works out the risk, Lina prices the ${lcFirst(o.label)} route at the tariff, the key account manager reviews it, Lina emails ${who} the proposal with the route, price and lead time, and the opportunity goes into Dynamics 365.`,
    leadAgent: "lina",
    steps,
  });
}

async function buildBuildFix(args) {
  const f = fixFacts(args.circuit ?? args.id);
  const { circuit: d, option: o } = f;
  const who = f.client?.short ?? d.client;
  const capex = o.capex.totalQar;
  const route = routeText(o.siteNames, o.km);
  const cables = listed(o.segments, 5) || "the new lead-in";
  const steps = [
    task("frontoffice", `Survey the diverse route for ${d.id}`, f.build ? `Joint survey of the new ${f.build.km} km lead-in from ${f.build.fromName} to ${f.build.toName}: a building entry separate from the existing one, chambers every 250 m, the route clear of the main path's ducts (${listed(d.primary.segments, 4)}).` : `Check the fibre pair along ${cables} (${o.km} km): spare fibres on every cable, the splice points and the ODF ports at ${d.endNames.join(" and ")}.`),
    f.build ? partner("basel", "ashghal-permits", `Road-opening permit for the lead-in to ${f.build.toName}`, `QNBN applies for a road-opening permit for a new 2 × 110 mm duct, about ${f.build.km} km from ${f.build.fromName} to ${f.build.toName}, to give ${d.client}'s circuit ${d.id} a diverse route. Please confirm the permit reference, any lane-closure conditions and the earliest start date.`, "Ashghal permit") : null,
    { ...approval("ziad", `Approve the build of ${d.id}'s diverse route`, capex, `${o.label} route for ${d.id} (${who}, ${d.criticality}) for ${qar(capex)}: ${route}. ${f.build ? `A new ${f.build.km} km lead-in. ` : ""}Ready in ${f.lead}; expected outage from ${outageText(f.fix.before.outageMinYear)} to ${outageText(o.after.outageMinYear)} a year.`, { otherwise: "@declined" }), signOff: capex > 25_000 },
    partner(
      "ziad",
      "gulf-fiberworks",
      f.build ? `Book the civil works and splicing for ${d.id}` : `Book the splicing for ${d.id}`,
      f.build
        ? `QNBN order for ${d.id}'s diverse route (approved): civil works for a 2 × 110 mm duct and a ${f.build.fibres}-fibre cable over ${f.build.km} km from ${f.build.fromName} to ${f.build.toName}, chambers every 250 m (permit: {Ashghal permit}), then the fibre pair spliced along ${cables} and the bidirectional OTDR acceptance test. Please confirm the crews, the start date and the completion date.`
        : `QNBN order for ${d.id}'s diverse route (approved): splice a fibre pair along ${cables} (${o.km} km), patch it at ${d.endNames.join(" and ")} and run the bidirectional OTDR acceptance test. What is your earliest slot?`,
      "Gulf FiberWorks booking",
    ),
    person("transport", "c_duty_engineer", `Witness the OTDR acceptance on ${d.id}'s new path`, `Witness the bidirectional OTDR acceptance at 1310 and 1550 nm on ${d.id}'s new diverse path (${o.km} km): under 0.3 dB per connector plus 0.7 dB/km. Crew: {Gulf FiberWorks booking}. Write the readings in the note.`, { due: 480, capture: "Acceptance results", otherwise: "@failed" }),
    task("frontoffice", `Move ${d.id}'s protection onto the new route`, `${d.id}'s protection moved ${d.protection ? `from ${listed(d.protection.segments, 4)} ` : ""}onto ${route}; the network records and the GIS updated. Availability ${availText(f.fix.before)} → ${availText(o.after)}.`),
    tell("frontoffice", f.contact, who, `${d.id} now has a ${lcFirst(o.label)} protection route`, `Dear {recipient},\n\nYour circuit ${d.id} (${d.endNames.join(" to ")}) now has a ${lcFirst(o.label)} protection route: ${route}. It ${o.tierDetail}. The new path passed its acceptance test (bidirectional OTDR at 1310 and 1550 nm) and carries your protection from today.\n\nExpected outage a year goes from ${outageText(f.fix.before.outageMinYear)} to ${outageText(o.after.outageMinYear)}.\n\n{agent}, QNBN Service Delivery`),
    await recordStep("frontoffice", "workorder", `Diverse route for ${d.id}: built and accepted`, {
      vendor: "Gulf FiberWorks",
      client: f.client?.id ?? d.client,
      workType: f.build ? "Civil works, cabling and splicing" : "Fibre splicing",
      site: o.segments[0] ?? f.build?.id ?? d.id,
      status: "Completed",
      notes: `${o.label} route for ${d.id}: ${route}. ${qar(capex)} approved. ${f.build ? "Permit: {Ashghal permit}. " : ""}Contractor: {Gulf FiberWorks booking}. Acceptance: {Acceptance results}`,
    }),
    end(`${d.id} moved onto its ${lcFirst(o.label)} route: accepted on OTDR and ${who} told`),
    end(`The build of ${d.id}'s diverse route was not approved: the planning manager decides`, true, { name: "declined" }),
    end(`The acceptance test on ${d.id}'s new path is not confirmed: Gulf FiberWorks re-splices before the move`, true, { name: "failed" }),
  ];
  return scenarioOf({
    name: `Build the diverse route for ${d.id}`,
    description: `${d.id} (${who}) gets its ${lcFirst(o.label)} route: Reem runs the survey${f.build ? ", Basel gets Ashghal's road-opening permit over A2A" : ""}, Ziad books Gulf FiberWorks once ${qarShort(capex)} is approved, the duty engineer witnesses the OTDR acceptance and Reem moves the protection and tells ${who}.`,
    leadAgent: "frontoffice",
    steps,
  });
}

// ---------- 3. Rollout & demand: turn an area's demand into orders ----------
const HUB_MUNI = table(MUNICIPALITIES.flatMap((m) => m.hubs.map((h) => [h, m.id])));
/** The municipality of a point: its hub's, or the nearest hub's. */
function muniAt(lat, lon, site = null) {
  if (site && HUB_MUNI[site]) return HUB_MUNI[site];
  let best = { id: null, d: Infinity };
  for (const [hub, id] of Object.entries(HUB_MUNI)) {
    const s = SITE[hub];
    if (!s) continue;
    const dist = haversine([lat, lon], [s.lat, s.lon]);
    if (dist < best.d) best = { id, d: dist };
  }
  return best.id;
}
const MBH = PRODUCTS.MBH;
/** A tower's first year of mobile backhaul: twelve months at the first band and the set-up. */
const SITE_YEAR = (MBH.mrc.first[0] ?? 2400) * 12 + (MBH.nrc ?? 0);
/** An area's demand: the municipality, its developments, its towers on microwave by operator, the open opportunities and data centres there. */
export function demandFacts(area, { model = liveRollout() } = {}) {
  const q = lower(area);
  const dev = model.demand.developments.find((d) => lower(d.id) === q);
  const m = model.municipalities.find((x) => x.id === q || lower(x.name) === q || x.id === dev?.municipality);
  if (!m) throw fail(404, `No area ${clip(area, 40) || "with that name"}: choose a municipality such as Al Daayen`);
  const devs = model.demand.developments.filter((d) => d.municipality === m.id).sort((a, b) => (dev ? (b.id === dev.id) - (a.id === dev.id) : 0) || b.homes - a.homes || b.buildings - a.buildings);
  const towers = model.demand.towers.filter((t) => t.municipality === m.id);
  const microwave = towers.filter((t) => t.state === "microwave").sort((a, b) => a.cableKm - b.cableKm);
  // A shared tower (Ooredoo + Vodafone) is offered to both operators, who agree which of them orders its backhaul.
  const isShared = (t) => /shared/i.test(t.operator);
  const shared = microwave.filter(isShared);
  const operator = (client, name, partnerId, re, other) => {
    const own = microwave.filter((t) => re.test(t.operator) && !isShared(t));
    const both = shared.filter((t) => re.test(t.operator));
    return { client, name, partner: partnerId, own, shared: both, other, towers: [...own, ...both] };
  };
  const operators = [operator("ACC-OOREDOO", "Ooredoo", "ooredoo-noc", /Ooredoo/, "Vodafone Qatar"), operator("ACC-VODAFONE", "Vodafone Qatar", "vodafone-noc", /Vodafone/, "Ooredoo")].filter((o) => o.towers.length);
  const opps = model.demand.opportunities.filter((o) => muniAt(o.lat, o.lon, o.site) === m.id).sort((a, b) => b.weightedQar - a.weightedQar || b.valueQar - a.valueQar);
  const dcs = model.demand.dataCentres.filter((d) => muniAt(d.lat, d.lon) === m.id);
  const leadKm = microwave.reduce((s, t) => s + Math.max(0.3, t.cableKm * 1.3), 0);
  const towerFirstYear = microwave.length * SITE_YEAR;
  const homes = devs.reduce((s, d) => s + d.homes, 0);
  return { municipality: m, devs, towers, microwave, shared, operators, opps, dcs, leadKm, towerFirstYear, homes, pipelineQar: opps.reduce((s, o) => s + o.valueQar, 0), weightedQar: opps.reduce((s, o) => s + o.weightedQar, 0) };
}

async function buildDemand(args) {
  const f = demandFacts(args.area ?? args.municipality ?? args.id);
  const m = f.municipality;
  const top = f.devs[0] ?? null;
  const devWords = f.devs.length ? `${plural(f.devs.length, "development")} (${num(f.homes)} homes, ${num(f.devs.reduce((s, d) => s + d.buildings, 0))} buildings; first ready: ${listed(f.devs.slice(0, 2).map((d) => `${d.name} ${d.rfs}`))})` : "no new development";
  const towerWords = f.microwave.length ? `${plural(f.microwave.length, "tower")} on microwave (${listed([...f.operators.filter((o) => o.own.length).map((o) => `${o.name} ${o.own.length}`), f.shared.length ? `${f.shared.length} shared` : null])})` : "every tower on fibre";
  const oppWords = f.opps.length ? `${plural(f.opps.length, "open opportunity", "open opportunities")} worth ${qarShort(f.pipelineQar)} (${qarShort(f.weightedQar)} weighted)` : "no open opportunity yet";
  const customers = [];
  for (const o of f.opps) {
    if (customers.length >= 2) break;
    const c = CLIENT[o.client];
    if (!c?.contact || PARTNER_OF[o.client] || customers.some((x) => x.client === o.client)) continue;
    customers.push({ client: o.client, contact: c.contact, short: c.short, opp: o });
  }
  const steps = [
    task("lina", `Qualify the demand in ${m.name}`, `${m.name}: ${pct(m.coverage, 1)} of homes passed against ${pct(m.target)}. Demand: ${devWords}; ${towerWords}; ${oppWords}. Business case: ${qarShort(m.case.capexQar)} capex, ${qarShort(m.case.revenueQar)} a year, payback ${m.case.paybackYears ?? "–"} years (${lcFirst(m.case.verdict)}).`),
    ...f.operators.map((o) =>
      partner(
        "lina",
        o.partner,
        `Offer ${o.name} fibre for its towers in ${m.name}`,
        `QNBN can bring ${plural(o.towers.length, "of your towers", "of your towers")} in ${m.name} onto fibre: ${listed(o.towers.map((t) => t.id), 8)}.${o.shared.length ? ` ${o.shared.length === 1 ? "One is" : `${o.shared.length} are`} shared with ${o.other}: tell us which of you orders ${o.shared.length === 1 ? "its" : "their"} backhaul.` : ""} Each needs a micro-trenched lead-in from QNBN's nearest cable (${o.towers[0].cableKm} km for the closest). Wholesale mobile backhaul: ${qar(MBH.mrc.first[0])} a site a month (first band) and ${qar(MBH.nrc)} set-up, the same offer to every operator. Which sites do you want first, and who gives our surveyors access?`,
        `${o.name.split(" ")[0]}'s sites`,
      ),
    ),
    ...customers.map((x) => {
      const what = x.opp.title.replace(/^[^:]+:\s*/, "");
      return email(
        "lina",
        x.contact,
        `${ucFirst(what)}: ready when you are`,
        `Dear {recipient},\n\nThank you for the conversations about your ${lcFirst(what)}. QNBN's network around ${x.opp.siteName} is ready for it, and we can turn it into an order this month: ${x.opp.connections} × ${x.opp.product} at the published tariff, about ${qar(x.opp.valueQar)} over the first year.\n\nShall we book the joint survey? Karim, our field dispatch agent, has slots this week, and the quote comes with real dates once it is done.\n\n{agent}, QNBN Wholesale & Enterprise`,
      );
    }),
    partner(
      "transport",
      "gulf-fiberworks",
      `Book the route surveys in ${m.name}`,
      `QNBN needs route surveys in ${m.name} this week: ${f.devs.length ? `the feeders to ${listed(f.devs.slice(0, 3).map((d) => `${d.name} (${d.feeder.km} km from ${d.feeder.siteName})`), 3)}` : "the open orders' routes"}${f.microwave.length ? ` and the lead-ins to ${plural(f.microwave.length, "tower")} on microwave (${listed(f.microwave.map((t) => t.id), 5)})` : ""}. Please confirm a survey crew and the dates for each.`,
      "Survey slots",
    ),
    ...(await Promise.all(
      f.operators.map((o) =>
        recordStep(
          "lina",
          "opportunity",
          `${m.name}: ${plural(o.towers.length, `${o.name.split(" ")[0]} tower`)} onto fibre${o.shared.length ? ` (${o.shared.length} shared)` : ""}`,
          {
            client: o.client,
            // A shared tower's backhaul is ordered once: half of it in each operator's opportunity.
            value: Math.round((o.own.length + o.shared.length / 2) * SITE_YEAR),
            stage: "Qualify",
            probability: 40,
            product: "MBH",
            description: `Mobile backhaul for ${listed(o.towers.map((t) => t.id), 6)}, on microwave today${o.shared.length ? ` (${o.shared.length} shared with ${o.other}, counted half here)` : ""}: micro-trenched lead-ins from QNBN's nearest cables (${o.towers[0].cableKm} km for the closest). ${o.name}'s reply: {${o.name.split(" ")[0]}'s sites}. Surveys: {Survey slots}`,
          },
          { capture: `${o.name.split(" ")[0]} opportunity` },
        ),
      ),
    )),
    top ? person("lina", "c_account_manager", `Meet the developer of ${top.name}`, `Lina qualified ${top.name}: ${top.homes ? `${num(top.homes)} homes, ` : ""}${num(top.buildings)} buildings, ${lcFirst(top.status)}, ready ${top.rfs}. It needs a ${top.feeder.km} km feeder from ${top.feeder.siteName} (${qar(top.feeder.capexQar)}). Please meet the developer to agree the duct and building entries before handover, and write the date in the note.`, { due: 1440, capture: "Developer meeting", otherwise: "@nomeeting" }) : null,
    top
      ? await recordStep(
          "lina",
          "opportunity",
          `${top.name}: fibre to ${top.homes ? `${num(top.homes)} homes` : `${num(top.buildings)} plots`}`,
          {
            client: `${top.name} (developer)`,
            value: top.homes ? Math.round(top.homes * m.takeup * (PRODUCTS.GPON.perHome ?? 40) * 12) : Math.round((top.enterprise ?? 0) * (PRODUCTS["P2P-2"].mrc.first[0] ?? 8500) * 12),
            stage: "Qualify",
            probability: 30,
            product: top.homes ? "GPON" : "P2P-2",
            description: `${top.kind} in ${m.name}, ${lcFirst(top.status)}, ready ${top.rfs}: a ${top.feeder.km} km feeder from ${top.feeder.siteName} (${qar(top.feeder.capexQar)}). Developer meeting: {Developer meeting}`,
          },
          { capture: "Development opportunity" },
        )
      : null,
    end(`${m.name}: demand qualified, ${plural(f.operators.length + customers.length + (top ? 1 : 0), "customer")} contacted, surveys booked and the opportunities in Dynamics 365`),
    top ? end(`${top.name}: the developer meeting is not booked yet, so Noor follows up`, true, { name: "nomeeting" }) : null,
  ];
  return scenarioOf({
    name: `Turn demand into orders in ${m.name}`,
    description: `${m.name}: ${devWords}; ${towerWords}; ${oppWords}. Lina qualifies the demand and contacts the operators and customers, Karim books the surveys with Gulf FiberWorks, the key account manager meets the developer and the opportunities go into Dynamics 365.`,
    leadAgent: "lina",
    steps,
  });
}

// ---------- 4. Programmes: run a batch in waves ----------
const STATUS_RANK = { late: 0, at_risk: 1, on_track: 2, ready: 3 };
const civilOf = (s) => s.net === "near-net" || /permit|civil|duct/i.test(`${s.stage} ${s.blocker?.key ?? ""}`);
/** A programme's waves: the sites left, the most urgent first; sites waiting on permits and civil works in a wave of their own. */
export function batchFacts(id) {
  const p = programme(id);
  const left = p.sites.filter((s) => s.status !== "ready");
  if (!left.length) throw fail(409, `Every site of ${p.name} is ready for service`);
  const urgent = (a, b) => Number(b.priority ?? false) - Number(a.priority ?? false) || (STATUS_RANK[a.status] ?? 2) - (STATUS_RANK[b.status] ?? 2) || ms(a.eta) - ms(b.eta) || String(a.id).localeCompare(String(b.id));
  const civil = left.filter(civilOf).sort(urgent);
  const splice = left.filter((s) => !civilOf(s)).sort(urgent);
  let waves;
  if (civil.length && splice.length) waves = [{ kind: "splice", sites: splice }, { kind: "civil", sites: civil }];
  else {
    const all = civil.length ? civil : splice;
    const half = Math.ceil(all.length / 2);
    waves = all.length >= 4 ? [{ kind: all === civil ? "civil" : "splice", sites: all.slice(0, half) }, { kind: all === civil ? "civil" : "splice", sites: all.slice(half) }] : [{ kind: all === civil ? "civil" : "splice", sites: all }];
  }
  waves = waves.map((w, i) => ({ ...w, n: i + 1, readyAt: Math.max(...w.sites.map((s) => ms(s.eta) || 0)) || null, names: w.sites.map((s) => s.name.split(" · ")[0]), metres: w.sites.reduce((sum, s) => sum + (s.leadM ?? 0), 0) }));
  const client = CLIENT[p.client];
  const mrc = PRODUCTS[p.product]?.mrc?.first?.[0] ?? PRODUCTS[p.product]?.flat ?? 0;
  return { programme: p, left, waves, client, contact: contactOf(p.client), partner: PARTNER_OF[p.client] ?? null, operator: OPERATOR_NAME[p.client] ?? null, freeDays: left.reduce((s, x) => s + (x.freeDaysOwed ?? 0), 0), dailyQar: mrc / 30 };
}

function waveSteps(w, p, { last = null } = {}) {
  const where = `${plural(w.sites.length, "site")}: ${listed(w.names, 6)}`;
  const out =
    w.kind === "civil"
      ? [
          partner("basel", "ashghal-permits", `Road-opening permits for wave ${w.n} (${w.sites.length} sites)`, `QNBN programme ${p.name}, wave ${w.n}: road-opening permits for the new ducts at ${where}${w.metres ? `, ${num(w.metres)} m of trench in all` : ""}. Please confirm the permit references, any lane-closure conditions and the earliest start dates.`, `Wave ${w.n} permits`, { sla: { minutes: 1440, escalateTo: "frontoffice", message: `Ashghal has not confirmed the permits for wave ${w.n} of ${p.name} within a day` } }),
          partner("transport", "gulf-fiberworks", `Civil works and splicing for wave ${w.n}`, `QNBN programme ${p.name}, wave ${w.n}: civil works, cabling, splicing and the bidirectional OTDR acceptance test at ${where} (permits: {Wave ${w.n} permits}). Please confirm the crews and a date for each site; the acceptance limit is under 0.3 dB per connector plus 0.7 dB/km.`, `Wave ${w.n} crews`),
        ]
      : [
          partner("transport", "gulf-fiberworks", `Splice and test wave ${w.n} (${w.sites.length} sites)`, `QNBN programme ${p.name}, wave ${w.n}: splicing and the bidirectional OTDR acceptance test at ${where}. Please confirm the crews and a date for each site; the acceptance limit is under 0.3 dB per connector plus 0.7 dB/km.`, `Wave ${w.n} crews`),
          task("frontoffice", `Plan wave ${w.n}'s handovers`, `Wave ${w.n} of ${p.name}: ${where}. Handover packs (fibre IDs, ODF ports, test reports) prepared site by site as the crews finish; last site ready ${dayText(w.readyAt)}.`),
        ];
  if (last) out[out.length - 1] = { ...out[out.length - 1], next: last };
  return out;
}

async function buildBatch(args) {
  const f = batchFacts(args.programme ?? args.id);
  const p = f.programme;
  const who = f.client?.short ?? p.client;
  // The programme's name without its detail: "Ooredoo 5G densification", "C2NSE sub-ring Lusail phase 3".
  const short = p.name.split(" · ")[0].split(":")[0].trim();
  const parallel = f.waves.length > 1 && (await engineHas("parallel"));
  const plan = f.waves.map((w, i) => `${i ? "wave" : "Wave"} ${w.n}: ${plural(w.sites.length, w.kind === "civil" ? "site needing permits and civil works" : "site to splice and test", w.kind === "civil" ? "sites needing permits and civil works" : "sites to splice and test")}, ready by ${dayText(w.readyAt)}`).join("; ");
  const blocked = f.left.filter((s) => s.blocker).length;
  const behind = f.left.filter((s) => ["at_risk", "late"].includes(s.status)).length;
  const datesWords = f.freeDays ? `Sites already past their committed date earn the free days the SLA annex gives (${plural(f.freeDays, "day")} so far).` : behind ? `${plural(behind, "site is", "sites are")} at risk of missing ${behind === 1 ? "its" : "their"} committed date: wave 1 takes them first.` : "Every site is on course for its committed date.";
  const steps = [
    task("frontoffice", `Plan the waves for ${short}`, `${plural(f.left.length, "site")} left of ${p.sites.length} (${p.kpis.ready} ready, ${p.kpis.atRisk} at risk, ${p.kpis.late} late). ${plan}.${blocked ? ` ${plural(blocked, "site")} blocked: their owners are chased in the waves.` : ""}`),
    f.partner ? partner("frontoffice", f.partner, `Agree the waves with ${f.operator}'s NOC`, `QNBN is running ${p.name} in ${plural(f.waves.length, "wave")}. ${plan}. Please confirm site access and your engineers for the joint acceptance tests, and tell us any site to move up.`, `${f.operator.split(" ")[0]}'s plan`) : null,
    ...(parallel
      ? [
          { type: "parallel", agent: "frontoffice", title: fit(`Waves ${f.waves.map((w) => w.n).join(" and ")} side by side`, 80), branches: f.waves.map((w) => `@wave${w.n}`), join: "all", next: "@update" },
          ...f.waves.flatMap((w) => waveSteps(w, p, { last: "join" }).map((s, i) => (i === 0 ? { ...s, name: `wave${w.n}` } : s))),
        ]
      : f.waves.flatMap((w) => waveSteps(w, p))),
    tell(
      "frontoffice",
      f.contact,
      who,
      `${short}: the plan, wave by wave`,
      `Dear {recipient},\n\nWhere ${p.name} stands: ${p.kpis.ready} of ${p.sites.length} sites are ready for service. The AI workforce is running the rest in ${plural(f.waves.length, "wave")}. ${plan}.\n\n${f.waves.some((w) => w.kind === "civil") ? "Ashghal's road-opening permits are requested and " : ""}Gulf FiberWorks' crews are booked; every site is handed over with its OTDR acceptance report. ${datesWords}\n\nWe will update you as each wave completes.\n\n{agent}, QNBN Service Delivery`,
      { name: "update" },
    ),
    person("transport", "c_duty_engineer", `Witness the acceptance tests, wave by wave (${short})`, `Witness the bidirectional OTDR acceptance at 1310 and 1550 nm at every site of ${p.name} as the crews finish: under 0.3 dB per connector plus 0.7 dB/km. Crews: ${f.waves.map((w) => `{Wave ${w.n} crews}`).join(" · ")}. Write the sites that passed and any that failed in the note.`, { due: 480, capture: "Acceptance results", otherwise: "@tests" }),
    await recordStep("frontoffice", "workorder", `${short}: ${plural(f.left.length, "site")} in ${plural(f.waves.length, "wave")}`, {
      vendor: "Gulf FiberWorks",
      client: p.client,
      workType: f.waves.some((w) => w.kind === "civil") ? "Civil works, splicing and acceptance tests" : "Fibre splicing and acceptance tests",
      site: p.area ?? p.name,
      status: "Requested",
      notes: `${p.name}. ${plan}. Crews: ${f.waves.map((w) => `{Wave ${w.n} crews}`).join(" · ")}. Acceptance: {Acceptance results}`,
    }),
    end(`${short}: ${plural(f.left.length, "site")} run in ${plural(f.waves.length, "wave")} with Gulf FiberWorks${f.waves.some((w) => w.kind === "civil") ? " and Ashghal" : ""}, ${who} updated`),
    end(`${short}: the acceptance tests are not confirmed, so the duty engineer re-tests before handover`, true, { name: "tests" }),
  ];
  return scenarioOf({
    name: `Run ${short} with the agents`,
    description: `${p.name}: ${plural(f.left.length, "site")} left of ${p.sites.length}, in ${plural(f.waves.length, "wave")}${parallel ? " side by side" : ""}. Reem plans the waves and agrees them with ${f.operator ? `${f.operator}'s NOC` : who}, Basel gets Ashghal's permits, Karim books Gulf FiberWorks' crews, the duty engineer witnesses the tests and ${who} is updated.`,
    leadAgent: "frontoffice",
    steps,
  });
}

// ---------- 5. Order journey: deliver a blocked or late order ----------
const REF_OF = { Reem: "frontoffice", Karim: "transport", Basel: "basel", Ziad: "ziad", Amira: "finance", Lina: "lina" };
/** An order's delivery: its journey, what blocks it and who chases whom, and the free days it owes or risks. */
export function deliverFacts(orderId, { journey = null } = {}) {
  const j = journey ?? orderJourney.journey(orderId);
  if (j.status !== "open") throw fail(409, `${j.id} is ${j.status}: nothing left to deliver`);
  const chases = j.blockers.slice(0, 2).map((b) => ({ b, plan: chasePlan(j, b) }));
  const delay = j.blockers.reduce((s, b) => s + b.delayDays, 0);
  const atRiskDays = j.lateDays || Math.max(0, Math.ceil(delay - Math.max(0, j.slackDays)));
  const freeDays = j.freeDaysOwed || supplyCompensationDays(atRiskDays);
  const daily = (j.mrc ?? 0) / 30;
  const current = j.gates.find((g) => ["current", "blocked"].includes(g.status)) ?? null;
  return { journey: j, chases, freeDays, freeDaysQar: Math.round(daily * freeDays), contact: contactOf(j.client), client: CLIENT[j.client] ?? null, current, late: j.risk === "late" };
}

function chaseStep(j, { b, plan }) {
  const agent = REF_OF[plan.agent] ?? "frontoffice";
  const sla = { minutes: 240, escalateTo: "finance", message: `${b.title} on ${j.id} is not answered after four hours: the SLA risk goes to Amira` };
  if (plan.channel === "a2a" && plan.partner) return partner(agent, plan.partner, `Chase ${b.party.name}: ${lcFirst(b.title)}`, plan.text, `${b.party.name.split(" ")[0]} reply`, { sla });
  if (b.party.kind === "person" && b.party.contact) return person(agent, b.party.contact, `${b.title} on ${j.id}`, plan.text, { due: 240, capture: `${b.party.name.split(" ")[0]}'s note`, otherwise: "@sla", sla });
  if (plan.agent === "Noor Al-Jaber" || b.party.kind === "client") {
    if (b.key === "po" || !CLIENT[j.client]?.contact) return person("frontoffice", "c_account_manager", `Get ${j.clientShort}'s answer on ${j.id}: ${lcFirst(b.title)}`, `${plan.text} Please speak to ${j.clientName} and write what they said in the note.`, { due: 240, capture: "Account manager's note", otherwise: "@sla", sla });
    return email(agent, contactOf(j.client), plan.subject, `Dear {recipient},\n\n${plan.text}\n\n{agent}, QNBN Service Delivery`, { sla });
  }
  return task(agent, `${b.title} on ${j.id}`, plan.text);
}

// What the owner of each gate does to move an order on.
const GATE_MOVE = { feasibility: "confirm the route and send the quote", survey: "book the joint site survey", permits: "get the road opening permit", civil: "start the civil works", cabling: "blow and label the cable", splicing: "splice the fibres", otdr: "run the acceptance test", handover: "hand the service over", billing: "start the billing" };
/** When nothing blocks the order, the owner of its current gate moves it on. */
function nextMoveStep(j, gate) {
  const o = gate?.owner;
  const move = GATE_MOVE[gate?.key] ?? "move it to its next stage";
  const aim = j.lateDays ? `to bring it as close as possible to its committed date of ${dayText(j.committedAt)}` : `so it keeps its committed date of ${dayText(j.committedAt)}`;
  const ask = `QNBN order ${j.id} (${j.title}, ${j.clientName}) is at ${j.stage}: please ${move} ${aim}.`;
  if (o?.kind === "partner" && o.partner) return partner(o.partner === "ashghal-permits" ? "basel" : "ziad", o.partner, `Ask ${o.name} to ${move} for ${j.id}`, ask, `${o.name.split(" ")[0]} reply`);
  if (o?.kind === "person" && o.contact) return person("transport", o.contact, `${ucFirst(move)} on ${j.id}`, ask, { due: 480, capture: `${o.name.split(" ")[0]}'s note`, otherwise: "@sla" });
  if (o?.kind === "client") return tell("frontoffice", contactOf(j.client), j.clientShort, `Order ${j.id}: ${gate.label.toLowerCase()}`, `Dear {recipient},\n\n${ask}\n\n{agent}, QNBN Service Delivery`);
  const who = o?.name ?? "Reem";
  return task(REF_OF[who] ?? "frontoffice", `${ucFirst(move)} on ${j.id}`, `${who} moves ${j.id} (${j.title}, ${j.clientName}) on from ${j.stage}: ${move} today, ${aim}.`);
}

/** Where an order stands, in words: "5 working days late, with 25 free days owed (about QAR 93,333)". */
function standing(j, f) {
  if (j.risk === "late") return `${plural(Math.max(j.lateDays, j.clock.lateDays), "working day")} late${f.freeDays ? `, with ${plural(f.freeDays, "free day")} owed (about ${qar(f.freeDaysQar)})` : ""}`;
  if (j.risk === "at_risk") return j.blockers.length ? `at risk (${listed(j.blockers.map((b) => lcFirst(b.title)), 2)})` : `at risk, with ${j.slackDays} working days to spare`;
  return `on track, with ${j.slackDays} working days to spare`;
}

async function buildDeliver(args) {
  const f = deliverFacts(args.order ?? args.id);
  const j = f.journey;
  const blockers = f.chases.map(({ b }) => `${lcFirst(b.title)} (${b.party.name})`);
  const forecast = `predicted ready ${dayText(j.predictedAt)} against the committed ${dayText(j.committedAt)}`;
  const moves = f.chases.length ? f.chases.map((c) => chaseStep(j, c)) : [nextMoveStep(j, f.current)];
  const replies = moves.filter((s) => s.capture).map((s) => `${s.title}: {${s.capture}}`);
  const where = standing(j, f);
  const lateBy = Math.max(j.lateDays, j.clock.lateDays);
  const steps = [
    task("frontoffice", `Read where ${j.id} stands`, `${j.id} (${j.title}, ${j.clientShort}) is at ${j.stage} and ${where}; ${forecast}. ${blockers.length ? `Blocked by ${listed(blockers, 2)}.` : `Nothing blocks it: the next move is ${f.current ? `${lcFirst(f.current.label)} (${f.current.owner?.name ?? "Reem"})` : "Reem's"}.`}`),
    ...moves,
    f.late && f.freeDays
      ? approval("finance", `Approve ${plural(f.freeDays, "free day")} for ${j.clientShort} on ${j.id}`, f.freeDaysQar, `${j.id} is ${plural(lateBy, "working day")} late against ${dayText(j.committedAt)}: the SLA annex gives ${plural(f.freeDays, "day")} free of charge (about ${qar(f.freeDaysQar)}), on the next invoice.`, { name: "sla", otherwise: "@declined", op: "fee.waive" })
      : task("finance", `Watch the SLA risk on ${j.id}`, f.freeDays ? `${j.id} has ${j.slackDays} working days to spare, but its blockers could cost ${plural(Math.ceil(f.chases.reduce((s, c) => s + c.b.delayDays, 0)), "working day")}: that would owe ${plural(f.freeDays, "free day")} (about ${qar(f.freeDaysQar)}). Amira flags R5 and holds the compensation ready.` : `${j.id} keeps its committed date (${dayText(j.committedAt)}) if the next step lands as planned; Amira watches the R5 clock and flags it the moment it slips.`, { name: "sla" }),
    tell(
      "frontoffice",
      f.contact,
      j.clientShort,
      `Your order ${j.id}: an honest update`,
      `Dear {recipient},\n\nWhere your order ${j.id} (${j.title}) stands today: it is at ${j.stage}.${blockers.length ? ` ${f.chases.map(({ b }) => sentence(b.detail)).join(" ")} We chased it today.` : ""}\n\nOur honest forecast: ready by ${dayText(j.predictedAt)}, against the committed date of ${dayText(j.committedAt)}.${f.late ? ` That is ${plural(lateBy, "working day")} late${f.freeDays ? `: under the Service Levels annex you receive ${plural(f.freeDays, "day")} free of charge on your next invoice.` : "; we are bringing it in as fast as we can."}` : " We are working to keep the committed date and will tell you at once if it moves."}\n\nWe will update you again as soon as it moves on.\n\n{agent}, QNBN Service Delivery`,
    ),
    caseTask("frontoffice", `Order ${j.id}: ${f.chases.length ? "blockers chased" : "moved on"} and ${j.clientShort} updated`, [`${j.title} · ${j.stage} · ${where}`, ...replies, `Forecast: ${forecast}`].join("\n")),
    end(`${j.id}: ${f.chases.length ? `${plural(f.chases.length, "blocker")} chased` : "next step booked"}, SLA risk with Amira, ${j.clientShort} told the honest forecast`),
    f.late && f.freeDays ? end(`The free days on ${j.id} were not approved: the account manager calls ${j.clientShort}`, true, { name: "declined" }) : null,
  ];
  return scenarioOf({
    name: `Deliver ${j.id} for ${j.clientShort}`,
    description: `${j.id} (${j.title}) is ${where}. Reem chases ${blockers.length ? listed(f.chases.map(({ b }) => b.party.name), 2) : "the owner of the next step"}, escalates the SLA risk to Amira and gives ${j.clientShort} an honest update.`,
    leadAgent: "frontoffice",
    steps,
  });
}

// ---------- 6. International: offer GBI's spare capacity ----------
const SEGMENT_RATE = table(INTERNATIONAL.SEGMENTS.map((s) => [s.id, s.rateQar]));
const NOT_SOLD = new Set(["c_gbi_noc"]);
/** A GBI segment's spare capacity: the wavelengths to offer at GBI's carrier rate, and the carriers and customers on its route. */
export function capacityFacts(segment, { data = null } = {}) {
  const v = data ?? gbiView();
  const id = String(segment ?? "").trim().toUpperCase();
  const s = v.segments.find((x) => x.id === id);
  if (!s) throw fail(404, `No GBI segment ${clip(segment, 20) || "with that ID"}`);
  const rate = SEGMENT_RATE[s.id] ?? 0;
  if (!rate) throw fail(409, `${s.id} (${s.name}) is not sold to carriers by the Gbps`);
  const keep = Math.max(100, Math.round(s.litTbps * 1000 * 0.05));
  const sellable = Math.max(0, s.spareGbps - keep);
  const unit = sellable >= 100 ? 100 : 10;
  const waves = Math.min(unit === 100 ? 4 : 8, Math.floor(sellable / unit));
  if (!waves) throw fail(409, `${s.id} has ${s.spareGbps}G spare: GBI keeps it for restoration`);
  const riding = v.circuits.filter((c) => c.path.includes(s.id) || c.protection?.includes(s.id));
  const buyers = [];
  for (const c of riding) {
    if (!c.contact || NOT_SOLD.has(c.contact) || PARTNER_OF[c.clientId] || buyers.some((b) => b.contact === c.contact)) continue;
    buyers.push({ client: c.client, clientId: c.clientId, contact: c.contact, type: c.type, service: c.service });
  }
  const carriers = [...new Set(riding.filter((c) => !c.contact).map((c) => c.client))];
  const monthly = rate * unit;
  return { segment: s, rate, unit, waves, monthly, keep, firstYearQar: monthly * waves * 12, buyers: buyers.slice(0, 2), carriers, riding };
}

async function buildOfferCapacity(args) {
  const f = capacityFacts(args.segment ?? args.id);
  const s = f.segment;
  const offer = `${f.waves} × ${f.unit}G`;
  const route = `${s.fromName} → ${s.toName}`;
  const price = `${qar(f.monthly)} a month per ${f.unit}G on a 36-month term`;
  const operatorAsk = (name) => `GBI has ${offer} of spare capacity on ${s.id} (${s.name}), available in about four weeks: ${price}, the same offer to every operator. Do you need capacity on the ${route} route this year, and how much?`;
  const steps = [
    task("lina", `Package the spare capacity on ${s.id}`, `${s.id} (${s.name}): ${s.litTbps} Tbps lit, ${pct(s.utilisation, 1)} used, ${s.spareGbps}G spare. Offer: ${offer} at GBI's carrier rate (${qar(f.rate)} a Gbps a month): ${price}. ${f.keep}G kept for restoration. First-year value if all are sold: ${qarShort(f.firstYearQar)}.`),
    person("lina", "c_gbi_noc", `Confirm GBI can release ${offer} on ${s.id}`, `Please confirm ${offer} on ${s.id} (${route}) can be sold without touching the ${s.reservedGbps ?? 0}G GBI holds for protection, and pass the offer to GBI's carrier customers on the route${f.carriers.length ? ` (${listed(f.carriers, 4)})` : ""}. Note any wavelengths to hold back.`, { due: 240, capture: "GBI release", otherwise: "@hold" }),
    partner("lina", "ooredoo-noc", `Offer Ooredoo capacity on ${s.id}`, operatorAsk("Ooredoo"), "Ooredoo's interest"),
    partner("lina", "vodafone-noc", `Offer Vodafone capacity on ${s.id}`, operatorAsk("Vodafone"), "Vodafone's interest"),
    ...f.buyers.map((b) =>
      email("lina", b.contact, `${offer} on ${route}: an offer from GBI`, `Dear {recipient},\n\nGulf Bridge International, part of QNBN Group, has ${offer} of spare capacity on ${s.id} (${s.name}), the route your ${lcFirst(b.service)} already uses: ${pct(s.utilisation, 0)} of its lit capacity is in use and GBI keeps ${f.keep}G back for restoration.\n\nOur offer: ${price}, ready in about four weeks, with the same restoration by GBI's subsea NOC as your existing circuits.\n\nShall I reserve some for you? The offer goes to every carrier on the route on the same terms.\n\n{agent}, QNBN Wholesale & International`),
    ),
    task("finance", `Check the quotes for ${s.id} against GBI's rate card`, `${price} is GBI's carrier rate for ${s.id} (${qar(f.rate)} a Gbps a month); no discount, the same terms to every operator (open access). Up to ${qarShort(f.firstYearQar)} in the first year if all ${f.waves} are sold.`),
    await recordStep("lina", "opportunity", `GBI capacity on ${s.id}: ${offer}`, {
      client: "ACC-GBI",
      value: f.firstYearQar,
      stage: "Propose",
      probability: 50,
      description: `${offer} on ${s.id} (${route}) at ${price}, offered to every carrier on the same terms. Ooredoo: {Ooredoo's interest} · Vodafone: {Vodafone's interest} · GBI's NOC: {GBI release}`,
    }),
    end(`${s.id}: ${offer} offered to ${plural(2 + f.buyers.length, "carrier or customer", "carriers and customers")} with quotes; opportunity in Dynamics 365`),
    end(`GBI held the capacity on ${s.id}: Lina waits for its NOC before offering it`, true, { name: "hold" }),
  ];
  return scenarioOf({
    name: `Offer GBI's spare capacity on ${s.id}`,
    description: `${s.id} (${s.name}) has ${s.spareGbps}G spare. Lina packages ${offer} at GBI's carrier rate, GBI's subsea NOC confirms it can be released, Lina offers it to Ooredoo and Vodafone over A2A${f.buyers.length ? ` and to ${listed(f.buyers.map((b) => b.client))} by email` : ""}, Amira checks the quotes and the opportunity goes into Dynamics 365.`,
    leadAgent: "lina",
    steps,
  });
}

// ---------- the playbooks ----------
const safe = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};
const contextOf = (kind, id, label, service = null) => ({ kind, id: String(id ?? "").trim(), label, ...(service ? { service } : {}) });

export const playbooks = {
  "planning.upgrade": {
    label: "Prepare the upgrade",
    describe: "Amira builds the business case (capex against the waiting orders and the exhaustion date), Reem designs the build, the CTO approves, Ziad raises the purchase order and books Gulf FiberWorks over A2A, and Lina tells the clients whose orders wait on the cable; a work order goes into Dynamics 365",
    service: "operators",
    area: "planning",
    agents: ["finance", "frontoffice", "ziad", "lina"],
    context: (args) => {
      const id = String(args?.segment ?? args?.cable ?? args?.id ?? "").trim().toUpperCase();
      const f = safe(() => upgradeFacts(id));
      const top = f?.clients[0] ?? f?.operators[0] ?? null;
      return contextOf("capacity", id, f ? `Upgrade of ${id} (${f.route})` : `Upgrade of ${id}`, top ? serviceFor({ client: top.id }) : null);
    },
    value: (args) => safe(() => ({ revenueProtectedQar: Math.round(upgradeFacts(args?.segment ?? args?.cable ?? args?.id).waitingQar), hoursReturned: 6 })),
    build: buildUpgrade,
  },
  "planning.offer-fix": {
    label: "Offer the fix",
    describe: "Aya works out the risk of the shared route, Lina prices the diverse route at the tariff, the key account manager reviews it, Lina emails the client the proposal with the route, price and lead time, and the opportunity goes into Dynamics 365",
    service: "enterprise",
    area: "planning",
    agents: ["aya", "lina"],
    context: (args) => {
      const id = String(args?.circuit ?? args?.id ?? "").trim().toUpperCase();
      const f = safe(() => fixFacts(id));
      return contextOf("resilience-offer", id, f ? `Diverse route offer for ${id} (${f.client?.short ?? f.circuit.client})` : `Diverse route offer for ${id}`, f?.service ?? null);
    },
    value: (args) =>
      safe(() => {
        const f = fixFacts(args?.circuit ?? args?.id);
        return { revenueProtectedQar: Math.round(f.circuit.monthlyQar * 12), creditsAvoidedQar: Math.round(f.credits8h), hoursReturned: 3 };
      }),
    build: buildOfferFix,
  },
  "planning.build-fix": {
    label: "Build it",
    describe: "Reem runs the survey, Basel gets Ashghal's road-opening permit over A2A, Ziad books Gulf FiberWorks once the spend is approved, the duty engineer witnesses the OTDR acceptance and Reem moves the protection and tells the client",
    service: "enterprise",
    area: "planning",
    agents: ["frontoffice", "basel", "ziad", "transport"],
    context: (args) => {
      const id = String(args?.circuit ?? args?.id ?? "").trim().toUpperCase();
      const f = safe(() => fixFacts(id));
      return contextOf("resilience-build", id, `Diverse route build for ${id}${f ? ` (${f.client?.short ?? f.circuit.client})` : ""}`, f?.service ?? null);
    },
    value: (args) =>
      safe(() => {
        const f = fixFacts(args?.circuit ?? args?.id);
        return { revenueProtectedQar: Math.round(f.circuit.monthlyQar * 12), creditsAvoidedQar: Math.round(f.credits24h || f.credits8h), hoursReturned: 8 };
      }),
    build: buildBuildFix,
  },
  "planning.demand": {
    label: "Turn demand into orders",
    describe: "Lina qualifies an area's demand and contacts the operators (over A2A) and customers, Karim books the surveys with Gulf FiberWorks, the key account manager meets the developer and the opportunities go into Dynamics 365",
    service: "ftth",
    area: "planning",
    agents: ["lina", "transport"],
    context: (args) => {
      const id = String(args?.area ?? args?.municipality ?? args?.id ?? "").trim().toLowerCase();
      const m = MUNICIPALITIES.find((x) => x.id === id || lower(x.name) === id);
      return contextOf("rollout", m?.id ?? id, `Demand in ${m?.name ?? id}`, "ftth");
    },
    value: (args) =>
      safe(() => {
        const f = demandFacts(args?.area ?? args?.municipality ?? args?.id);
        return { pipelineQar: Math.round(f.towerFirstYear + f.weightedQar), hoursReturned: 6 };
      }),
    build: buildDemand,
  },
  "planning.batch": {
    label: "Run the batch with the agents",
    describe: "Reem plans the sites in waves and agrees them with the operator's NOC over A2A, Basel gets Ashghal's permits, Karim books Gulf FiberWorks' crews, the duty engineer witnesses the acceptance tests and the client is updated wave by wave",
    service: "operators",
    area: "planning",
    agents: ["frontoffice", "basel", "transport"],
    context: (args) => {
      const id = String(args?.programme ?? args?.id ?? "").trim().toUpperCase();
      const p = safe(() => programme(id));
      return contextOf("programme", id, p ? `Programme: ${p.name}` : `Programme ${id}`, p ? serviceFor({ client: p.client, product: p.product }) : null);
    },
    value: (args) =>
      safe(() => {
        const f = batchFacts(args?.programme ?? args?.id);
        return { creditsAvoidedQar: Math.round(f.freeDays * f.dailyQar), hoursReturned: Math.min(60, Math.round(f.left.length * 1.5)) };
      }),
    build: buildBatch,
  },
  "planning.deliver": {
    label: "Let the agents deliver it",
    describe: "Reem chases whoever blocks the order (a person over a task, a partner over A2A, the client by email), escalates the SLA risk to Amira and gives the client an honest update",
    service: "enterprise",
    area: "planning",
    agents: ["frontoffice", "finance"],
    context: (args) => {
      const id = String(args?.order ?? args?.id ?? "").trim().toUpperCase();
      const j = safe(() => orderJourney.journey(id));
      return contextOf("order", id, j ? `Delivery of ${id} (${j.clientShort})` : `Delivery of ${id}`, j ? serviceFor({ client: j.client, product: j.product }) : null);
    },
    value: (args) =>
      safe(() => {
        const f = deliverFacts(args?.order ?? args?.id);
        return { creditsAvoidedQar: f.late ? 0 : f.freeDaysQar, daysSaved: f.chases.filter(({ b }) => b.delayDays > 0).length, hoursReturned: 2 };
      }),
    build: buildDeliver,
  },
  "planning.offer-capacity": {
    label: "Offer spare capacity",
    describe: "Lina packages a GBI segment's spare wavelengths at the carrier rate, GBI's subsea NOC confirms the release, Lina offers them to Ooredoo and Vodafone over A2A and to the customers on the route by email, Amira checks the quotes and the opportunity goes into Dynamics 365",
    service: "international",
    area: "planning",
    agents: ["lina", "finance"],
    context: (args) => {
      const id = String(args?.segment ?? args?.id ?? "").trim().toUpperCase();
      const s = INTERNATIONAL.SEGMENTS.find((x) => x.id === id);
      return contextOf("gbi-capacity", id, s ? `Spare capacity on ${id} (${s.name.split(":")[0]})` : `Spare capacity on ${id}`, "international");
    },
    value: (args) =>
      safe(() => {
        const f = capacityFacts(args?.segment ?? args?.id);
        return { pipelineQar: Math.round(f.firstYearQar), hoursReturned: 4 };
      }),
    build: buildOfferCapacity,
  },
};

/**
 * The context the connection designer's delivery mission is tagged with: the order it delivers (found by the order's
 * panels). Its playbook key is the designer's own, so a later "Let the agents deliver it" is told apart from it.
 */
export function deliveryContext(design, order) {
  const client = design?.client?.id ?? order?.client ?? null;
  return { kind: "order", id: order?.id ?? null, label: `Delivery of ${order?.id ?? "the order"}${design?.client?.short ? ` (${design.client.short})` : ""}`, service: serviceFor({ client, product: design?.product ?? order?.product ?? null }), playbook: "connection.delivery", area: "planning", ...(client ? { client } : {}), value: { revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 0, hoursReturned: 3 } };
}

// ---------- the planning work the AI workforce is doing (for Ask and the planning pages) ----------
/** A mission card (server/noc/workforce.js) in a line Ask can read: what it is, where it stands, with whom and what it is worth. */
export const workLine = (c) => ({
  mission: c.id,
  work: c.context?.label ?? c.title,
  playbook: c.context?.playbook ?? null,
  about: c.context ? { kind: c.context.kind, id: c.context.id } : null,
  status: c.status,
  statusText: c.statusText,
  lead: c.lead?.name ?? null,
  now: c.current?.title ?? null,
  progress: c.progress ? `${c.progress.done} of ${c.progress.total} steps` : null,
  waitingFor: (c.waiting ?? []).map((w) => ({ who: w.who, what: w.title, kind: w.kind })),
  agents: (c.cast?.agents ?? []).map((a) => a.name),
  people: (c.cast?.people ?? []).map((p) => p.name),
  partners: (c.cast?.partners ?? []).map((p) => p.org ?? p.name),
  customers: (c.cast?.customers ?? []).map((p) => p.org ?? p.name),
  value: c.value ?? null,
  startedAt: c.startedAt,
  outcome: c.outcome ?? null,
});
/** What the AI workforce is doing about one piece of planning work (a cable, a circuit, an order…), newest first; empty when the workforce is not there. */
export async function agentWork(kind, id, { limit = 3 } = {}) {
  try {
    const { missionsFor } = await import("./workforce.js");
    return missionsFor(kind, id, { limit }).map(workLine);
  } catch {
    return [];
  }
}