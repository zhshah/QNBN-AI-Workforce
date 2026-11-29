// The monthly board pack, built by the AI workforce from QNBN's live records: the month's facts (the executive summary,
// client health and revenue assurance views when they are there, otherwise QNBN's own records: revenue, quality of
// service, incidents, complaints, billing, claims), GBI's international network, an AI-written narrative (rules when the
// model is not configured or fails) and a QNBN-branded 16:9 PowerPoint with native charts, plus a print-ready HTML version
// of the same pack. Packs are kept (metadata in data/noc-board-packs.json, files in data/noc-board-packs/) and can be
// emailed to the CEO's office with links to the downloads. The figures are the console's live records; programme
// statuses and the cost estimates in the decisions are demonstration data.
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import PptxGenJS from "pptxgenjs";
import { chatJson } from "../azure.js";
import { config } from "../config.js";
import { hotelClock } from "../clock.js";
import { qnbn } from "../qnbn.js";
import { CLIENTS, creditBands, dohaDay, dohaMidnight, percentText, SLA, workingWeek } from "../qnbn-data.js";
import { defineMessages, line, paragraphs, templates } from "../message-wording.js";
import { fill } from "../settings.js";
import { readJson, writeQueue } from "../store.js";
import { nocDataDir, nocFile } from "./files.js";
import { summary as internationalSummary } from "./international.js";

const H = 3_600_000;
const MAX_PACKS = 24;
const failure = (message, status) => Object.assign(new Error(message), { status });
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const num = (n) => Math.round(n ?? 0).toLocaleString("en-US");
/** QAR as a board reads it: QAR 39.87M, QAR 812k, QAR 6,548. */
export function qarShort(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 1_000_000) return `QAR ${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 100_000) return `QAR ${Math.round(v / 1000)}k`;
  return `QAR ${num(v)}`;
}
const pct = (v, d = 1) => (v == null || !Number.isFinite(Number(v)) ? "n/a" : `${(Number(v) * 100).toFixed(d)}%`);
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "Asia/Qatar" });
const MONTH_SHORT = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "Asia/Qatar" });
const DAY_LABEL = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" });
const DAY_SHORT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Qatar" });
const STAMP = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Qatar" });
const dayLabel = (iso) => (iso ? DAY_LABEL.format(new Date(iso)) : "–");
const dayShort = (iso) => (iso ? DAY_SHORT.format(new Date(iso)) : "–");
const stamp = (ms) => STAMP.format(new Date(ms));
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** The pack's slides, in order: the PowerPoint and the print version both follow it. */
export const SLIDES = [
  { n: 1, key: "title", title: "Monthly board pack", kind: "title" },
  { n: 2, key: "agenda", title: "Agenda", kind: "list" },
  { n: 3, key: "kpis", title: "The month at a glance", kind: "kpis" },
  { n: 4, key: "revenue", title: "Revenue by segment", kind: "chart" },
  { n: 5, key: "network", title: "Network performance against the CRA's targets", kind: "chart" },
  { n: 6, key: "incidents", title: "Major incidents and their reasons for outage", kind: "table" },
  { n: 7, key: "customers", title: "Customers: health and the top risks", kind: "chart" },
  { n: 8, key: "assurance", title: "Revenue assurance", kind: "table" },
  { n: 9, key: "international", title: "International: Gulf Bridge International (GBI)", kind: "chart" },
  { n: 10, key: "programmes", title: "Strategic programmes", kind: "table" },
  { n: 11, key: "decisions", title: "Risks and decisions for the board", kind: "two" },
  { n: 12, key: "appendix", title: "Appendix: sources and definitions", kind: "list" },
];
/** What the console shows while a pack is built. */
export const STEPS = ["Reading the month's records", "Writing the narrative", "Building the slides and charts", "Making the print version", "Filing the pack"];
export const SOURCE_LINE = "From QNBN's own records and the live network";

// QNBN's colours, from its logo: plum, purple, magenta, red, coral, orange and yellow.
const C = { plum: "4E2A5E", purple: "6C2C8E", magenta: "B3176F", red: "E2264D", coral: "EF5B57", orange: "F28A2E", yellow: "F8B92B", ink: "1F1A2B", ink2: "524C61", muted: "8A8499", line: "E7E3EE", soft: "F6F3F9", white: "FFFFFF", ok: "1E8E5A", warn: "C77700", bad: "C62C4A" };
const RIBBON = [C.plum, C.purple, C.magenta, C.red, C.coral, C.orange, C.yellow];
const SEGMENT_COLORS = [C.purple, C.magenta, C.orange, C.coral, C.plum, C.yellow];
const FONT = "Segoe UI";
const FONT_HEAD = "Segoe UI Semibold";

// The logo, from the app's brand folder (dist when built, public in development); null: the name is set in type.
let logoCache;
function logo() {
  if (logoCache !== undefined) return logoCache;
  const file = ["dist", "public"].map((dir) => path.join(import.meta.dirname, "..", "..", dir, "brand", "qnbn-logo.png")).find((f) => existsSync(f));
  if (!file) return (logoCache = null);
  const bytes = readFileSync(file);
  // A PNG's width and height are in its header: the logo keeps its shape.
  logoCache = { data: `image/png;base64,${bytes.toString("base64")}`, aspect: bytes.readUInt32BE(16) / bytes.readUInt32BE(20) };
  return logoCache;
}

// ---------- the packs kept ----------
export const events = new EventEmitter();
let state = { packs: [] };
let building = null;
let write = null;
const packDir = () => path.join(nocDataDir(), "noc-board-packs");
const save = () => (write ??= writeQueue(nocFile("board-packs"), "noc-board-packs"))(JSON.stringify({ version: 1, ...state }, null, 1));
const SAFE_ID = /^BP-\d{4}-\d{2}-\d{2}$/;

export async function load() {
  const data = await readJson(nocFile("board-packs"));
  state = data?.version === 1 && Array.isArray(data.packs) ? { packs: data.packs.slice(0, MAX_PACKS) } : { packs: [] };
}
export function start() {}
/** The demo reset: no packs kept (their files are removed too). */
export async function reset() {
  state = { packs: [] };
  building = null;
  await fs.rm(packDir(), { recursive: true, force: true }).catch(() => {});
  await save();
  events.emit("change");
}
export const list = () => state.packs;
export const get = (id) => state.packs.find((p) => p.id === id) ?? null;
/** The pack being built now (its step), or null. */
export const progress = () => (building ? { ...building, steps: STEPS.map((label, i) => ({ label, state: i < building.step ? "done" : i === building.step ? "active" : "waiting" })) } : null);
// ---------- the month's facts ----------
const optional = async (file, name) => {
  try {
    const mod = await import(new URL(file, import.meta.url).href);
    return typeof mod[name] === "function" ? await mod[name]() : null;
  } catch {
    return null;
  }
};
const arrayIn = (x, keys) => (Array.isArray(x) ? x : keys.map((k) => x?.[k]).find(Array.isArray) ?? null);
const numberIn = (x, keys) => keys.map((k) => x?.[k]).find((v) => typeof v === "number" && Number.isFinite(v)) ?? null;
const textIn = (x, keys) => keys.map((k) => x?.[k]).find((v) => typeof v === "string" && v.trim()) ?? null;

/** The revenue segment of a client, in QNBN's key areas; GBI's own spend with QNBN is intra-group. */
const segmentOf = (c) => (c.id === "ACC-GBI" ? "intra" : c.sector === "Telecom operators" ? "Service providers" : ["Government", "Regulator"].includes(c.type) ? "Government & UGN" : c.sector === "Cloud & data centres" ? "Cloud & data centres" : "Enterprises & private networks");
/** A client's short name where a table is narrow: "MOEHE", "Baladiya". */
const shortName = (name) => CLIENTS.find((c) => c.name === name)?.short ?? name;

/** A client's health from the records: P1 faults, open faults and complaints, overdue money and availability. */
function healthOf(c) {
  let score = 100;
  const why = [];
  if (c.p1) {
    score -= 18 * c.p1;
    why.push(`${c.p1} P1 fault${c.p1 > 1 ? "s" : ""} open`);
  }
  if (c.openTickets) score -= Math.min(12, c.openTickets * 3);
  if (c.openComplaints) {
    score -= Math.min(24, c.openComplaints * 8);
    why.push(`${c.openComplaints} open complaint${c.openComplaints > 1 ? "s" : ""}`);
  }
  if (c.overdueQar > 0 && c.mrcQar > 0) {
    const months = c.overdueQar / c.mrcQar;
    score -= Math.min(30, Math.round(months * 15));
    if (months >= 0.25) why.push(`${qarShort(c.overdueQar)} overdue`);
  }
  if (c.availability30 < 99.9) {
    score -= Math.min(20, Math.round((99.9 - c.availability30) * 40));
    why.push(`${c.availability30.toFixed(2)}% available over 30 days`);
  }
  score = Math.max(5, Math.min(100, Math.round(score)));
  return { score, band: score >= 80 ? "Healthy" : score >= 60 ? "Watch" : "At risk", reason: why.join(" · ") || "No open issues" };
}

// A health score's drivers as the board reads them: the two that cost the most points, with what is behind them.
const driverText = (drivers) => {
  if (!Array.isArray(drivers)) return null;
  const top = drivers.filter((d) => typeof d === "string" || (d && (typeof d.points !== "number" || d.points > 0))).slice(0, 2);
  return top.map((d) => (typeof d === "string" ? d : (d?.detail ?? d?.label))).filter(Boolean).join(" · ") || null;
};
const areaLabel = (text) => {
  const flat = String(text ?? "").replace(/[_-]+/g, " ").trim();
  return flat ? flat.charAt(0).toUpperCase() + flat.slice(1) : "Revenue assurance";
};

function customersFrom(health, clients) {
  const items = arrayIn(health, ["clients", "items", "accounts", "rows"]);
  const rows = (items ?? [])
    .map((x) => ({ name: textIn(x, ["name", "client", "clientName", "account"]), score: numberIn(x, ["score", "health", "healthScore"]), band: textIn(x, ["band", "status", "risk", "tier"]), reason: textIn(x, ["reason", "why", "summary", "driver"]) ?? (Array.isArray(x?.reasons) ? x.reasons.filter((r) => typeof r === "string").join(" · ") : null) ?? driverText(x?.drivers), owner: textIn(x, ["owner", "accountManager", "manager"]), mrcQar: numberIn(x, ["mrcQar", "monthlyQar", "mrc", "valueQar"]) }))
    .filter((x) => x.name && x.score !== null);
  if (rows.length >= 3) {
    const norm = rows.map((x) => ({ ...x, score: Math.round(x.score <= 1 ? x.score * 100 : x.score) }));
    const bandOf = (x) => (/risk|red|critical|poor/i.test(x.band ?? "") ? "At risk" : /watch|amber|warn|fair/i.test(x.band ?? "") ? "Watch" : /health|green|good/i.test(x.band ?? "") ? "Healthy" : x.score >= 80 ? "Healthy" : x.score >= 60 ? "Watch" : "At risk");
    const scored = norm.map((x) => ({ ...x, band: bandOf(x), reason: x.reason ?? "See the client health view" }));
    return { source: "Client health (AI view)", rows: scored };
  }
  const scored = clients.map((c) => ({ name: c.name, short: c.short, ...healthOf(c), owner: c.accountManager ?? null, mrcQar: c.mrcQar }));
  return { source: "QNBN's records (tickets, complaints, invoices, availability)", rows: scored };
}

function assuranceFrom(ra, billing, qosQuarter, claims) {
  const findings = arrayIn(ra, ["findings", "items", "leakage", "issues", "rows"]);
  const rows = (findings ?? [])
    .map((x) => ({ area: areaLabel(textIn(x, ["area", "category", "type", "kind"])), finding: textIn(x, ["title", "finding", "summary", "detail", "label"]), valueQar: numberIn(x, ["valueQar", "amountQar", "leakageQar", "atRiskQar", "qar", "amount"]), action: textIn(x, ["action", "nextStep", "fix", "recommendation"]) }))
    .filter((x) => x.finding);
  const totals = ra?.totals ?? ra?.summary ?? ra ?? {};
  const fromRecords = [
    ...(billing.topOverdue ?? []).slice(0, 2).map((x) => ({ area: "Collections", finding: `${shortName(x.name)}: ${qarShort(x.overdueQar)} overdue on ${x.invoices} invoice${x.invoices > 1 ? "s" : ""}, the oldest ${x.oldestDaysOverdue} days`, valueQar: x.overdueQar, action: "Escalate under the payment terms" })),
    { area: "Service credits", finding: `${qarShort(qosQuarter.contractual.creditsQar)} credited this quarter for ${qosQuarter.contractual.breaches} late repair${qosQuarter.contractual.breaches === 1 ? "" : "s"}`, valueQar: qosQuarter.contractual.creditsQar, action: "On the next invoice, affected connections only" },
    { area: "Cost recovery", finding: `${qarShort(claims.openQar)} of damage claims open against contractors (${qarShort(claims.recoveredQar)} recovered of ${qarShort(claims.claimedQar)})`, valueQar: claims.openQar, action: "Basel's files with the permit holders" },
    { area: "Billing disputes", finding: `${billing.disputesOpen} open dispute${billing.disputesOpen === 1 ? "" : "s"}, ${qarShort(billing.disputedQar)} disputed`, valueQar: billing.disputedQar, action: "Settle within the 30-day negotiation" },
    { area: "Late supply", finding: `${qosQuarter.contractual.compensationDays} free days granted for late supply this quarter`, valueQar: null, action: "R5 recovery: survey and permits in parallel" },
  ];
  return {
    source: rows.length ? "Revenue assurance (AI view)" : "QNBN's records (invoices, credits, claims, disputes)",
    leakageQar: numberIn(totals, ["leakageQar", "atRiskQar", "totalQar", "foundQar"]),
    recoveredQar: numberIn(totals, ["recoveredQar", "recovered", "recoveredQarYtd"]),
    findings: (rows.length ? rows : fromRecords).slice(0, 6),
    billing: { outstandingQar: billing.outstandingQar, overdueQar: billing.overdueQar, dsoDays: billing.dsoDays, disputesOpen: billing.disputesOpen, disputedQar: billing.disputedQar, collected30Qar: billing.collected30Qar },
  };
}

// The strategic programmes' status (demonstration): QNBN's Azure agreement themes, the GBI combination and the rollout.
const RAG = { green: "On track", amber: "At risk", red: "Off track", blue: "Done", done: "Done", complete: "Done", completed: "Done" };
function programmeOf(x) {
  const rag = textIn(x, ["rag", "state", "health"]);
  const said = textIn(x, ["status"]);
  // A short status reads as one ("On track"); a sentence is what the programme is doing, so it is the milestone.
  const status = RAG[String(rag ?? "").toLowerCase()] ?? (said && said.length <= 24 ? said : null) ?? (rag ? areaLabel(rag) : "On track");
  const milestone = textIn(x, ["milestone", "next", "nextMilestone", "nextStep"]) ?? (said && said.length > 24 ? said : "");
  return { name: textIn(x, ["name", "title", "programme"]), sponsor: textIn(x, ["sponsor", "owner", "lead"]) ?? "Executive committee", status, progress: numberIn(x, ["progress", "progressPct", "complete", "percent", "pct"]), milestone: clip(milestone, 150), due: textIn(x, ["due", "dueDate", "date", "when", "target"]) ?? "" };
}
function programmesFrom(exec, qos) {
  const rows = (arrayIn(exec?.programmes ?? exec?.programs ?? null, ["items", "rows"]) ?? []).map(programmeOf).filter((x) => x.name);
  if (rows.length >= 3) return { source: "Executive summary", rows: rows.slice(0, 7).map((x) => ({ ...x, progress: x.progress === null ? null : x.progress > 1 ? x.progress / 100 : x.progress })) };
  const r5Late = qos.r5.value !== null && qos.r5.value < qos.r5.target;
  return {
    source: "Programme office (demonstration status)",
    rows: [
      { name: "Unified data platform on Microsoft Fabric (Azure agreement)", sponsor: "CTO", status: "On track", progress: 0.64, milestone: "The NMS and Dynamics 365 streaming into the Fabric Eventhouse", due: "Dec 2026" },
      { name: "Agentic AI workforce: NOC, service desk and field", sponsor: "COO", status: "On track", progress: 0.72, milestone: "Autonomy limits reviewed with the duty NOC managers", due: "Jan 2027" },
      { name: "Cybersecurity uplift with the NCSA", sponsor: "CISO", status: "At risk", progress: 0.48, milestone: "24/7 SOC on Microsoft Sentinel; NCSA audit", due: "Feb 2027" },
      { name: "Customer-service excellence: R5, R6 and complaints", sponsor: "Chief Commercial Officer", status: r5Late ? "At risk" : "On track", progress: 0.55, milestone: r5Late ? "R5 recovery: survey and permits in parallel" : "Complaints resolved within 10 working days", due: "Dec 2026" },
      { name: "QNBN Group integration with GBI", sponsor: "CEO", status: "On track", progress: 0.58, milestone: "One NOC view and one catalogue for international capacity", due: "Mar 2027" },
      { name: "GBI North Express Route across Iraq", sponsor: "GBI", status: "Done", progress: 1, milestone: "Commissioned from GBI's NOC in Doha on 9 November 2026", due: "Nov 2026" },
      { name: "Rollout: towers and residential areas", sponsor: "CTO", status: "On track", progress: 0.61, milestone: "GPON to the new Al Wakrah and Lusail districts", due: "Jan 2027" },
    ],
  };
}

/** The risks the facts show and what the board is asked to decide (cost estimates are demonstration figures). */
function risksAndDecisions(f) {
  const risks = [];
  const decisions = [];
  const intl = f.international;
  const hot = intl.hottest;
  if (hot && hot.utilisation >= 0.85) {
    risks.push({ title: `${hot.id} ${hot.name.split(":")[0]} at ${pct(hot.utilisation)} of its lit capacity`, detail: `Only ${hot.spareGbps}G spare: a fault on the other half of the Gulf Ring could not be fully restored onto it.`, owner: "GBI · CTO" });
    decisions.push({ title: `Light 1.6 Tbps more on ${hot.id} (${hot.name.split(":")[0]})`, ask: "Approve four 400G transponders on the existing fibre pairs: no new cable", value: "About QAR 6.8M (estimate); protects the Gulf Ring's restoration headroom" });
  }
  if (f.network.r5.value !== null && f.network.r5.value < f.network.r5.target) {
    risks.push({ title: `R5 supply time at ${pct(f.network.r5.value)} this quarter, under the CRA's ${pct(f.network.r5.target, 0)}`, detail: `${f.network.r5.late} of ${f.network.r5.orders} orders to ready buildings were late; late supply earns the client free days.`, owner: "Service delivery" });
    decisions.push({ title: "Endorse the R5 recovery plan", ask: "Survey, permits and splicing booked in parallel for every order to a ready building", value: "Back above 95% before the quarter closes" });
  }
  if (f.assurance.billing.overdueQar > 5_000_000) {
    const top = f.assurance.findings.find((x) => x.area === "Collections");
    risks.push({ title: `${qarShort(f.assurance.billing.overdueQar)} overdue receivables`, detail: top ? top.finding : `DSO ${f.assurance.billing.dsoDays} days.`, owner: "Finance" });
    decisions.push({ title: "Escalate the largest overdue government accounts", ask: "A letter from the CEO to the ministries' finance directors, under the framework agreement", value: `${qarShort(f.assurance.billing.overdueQar)} to collect` });
  }
  if (intl.backhaul?.up !== false) risks.push({ title: "One backhaul cable from the landing station", detail: "Every subsea circuit reaches Doha over QNBN's LS-MS-01: a cut leaves only the 400G terrestrial route via Abu Samra.", owner: "QNBN network planning" });
  decisions.push({ title: "A second, diverse backhaul to West Bay CO", ask: "Approve the design and the wayleaves for a 144-fibre route from the landing station on a different road", value: "About QAR 3.2M (estimate); removes the single point of failure" });
  const digs = f.incidents.filter((i) => /excavation|civil/i.test(i.cause ?? "")).length;
  if (digs) risks.push({ title: `${digs} of the month's major incidents caused by digging`, detail: "Third-party excavation remains the first cause of major outages; costs are recovered from the permit holders.", owner: "Permits & wayleaves" });
  return { risks: risks.slice(0, 5), decisions: decisions.slice(0, 4) };
}

/**
 * The month's facts for the pack, from the live records. The executive summary, client health and revenue assurance views
 * are used when they are installed (server/noc/executive.js, client-health.js, revenue-assurance.js); otherwise the same
 * figures come from QNBN's own records. `modules: false` reads only the records.
 */
export async function collectFacts({ now = Date.now(), modules = true, twin = undefined } = {}) {
  const today = dohaDay(now);
  const month = today.slice(0, 7);
  const from = dohaMidnight(`${month}-01`);
  const dayOfMonth = Number(today.slice(8, 10));
  const [exec, health, ra] = modules ? await Promise.all([optional("./executive.js", "executiveSummary"), optional("./client-health.js", "clientHealth"), optional("./revenue-assurance.js", "revenueAssurance")]) : [null, null, null];
  const o = qnbn.overview();
  const revenue = qnbn.revenue({ months: 12 });
  const qosQuarter = qnbn.qos();
  const daily = qnbn.daily({ days: 30 });
  const clients = qnbn.clients();
  const billing = qnbn.billing();
  const complaints = qnbn.complaintStats({ days: Math.max(1, dayOfMonth) });
  const claims = qnbn.claims();
  const intl = internationalSummary(twin === undefined ? {} : { twin, now });
  const last = revenue.at(-1);
  const prev = revenue.at(-2);
  const bySegment = new Map();
  for (const c of clients) bySegment.set(segmentOf(c), (bySegment.get(segmentOf(c)) ?? 0) + c.mrcQar);
  const intra = bySegment.get("intra") ?? 0;
  bySegment.delete("intra");
  bySegment.set("International (GBI)", intl.monthlyQar);
  const groupQar = [...bySegment.values()].reduce((s, v) => s + v, 0);
  const segments = [...bySegment].map(([segment, mrcQar]) => ({ segment, mrcQar: Math.round(mrcQar), share: round(mrcQar / groupQar, 4) })).sort((a, b) => b.mrcQar - a.mrcQar);
  const incidents = qnbn
    .incidents()
    .filter((i) => Date.parse(i.openedAt) >= from && Date.parse(i.openedAt) <= now)
    .map((i) => ({ id: i.id, title: i.title, cable: i.segment, cause: i.causeLabel ?? i.cause, permit: i.permit ?? null, opened: i.openedAt, restored: i.restoredAt, hours: i.durationH ?? (i.restoredAt ? round((Date.parse(i.restoredAt) - Date.parse(i.openedAt)) / H, 1) : null), servicesDown: i.servicesDown ?? null, clients: typeof i.clients === "number" ? i.clients : (i.clientIds?.length ?? null), creditsQar: i.creditsQar ?? 0, recoveryQar: i.recoveryQar ?? 0, rfoSent: i.rfoSentAt && Date.parse(i.rfoSentAt) <= now ? i.rfoSentAt : null, rfoDue: i.rfoSentAt && Date.parse(i.rfoSentAt) > now ? i.rfoSentAt : null, open: !i.restoredAt || Date.parse(i.restoredAt) > now }));
  const customers = customersFrom(health, clients);
  const bands = { Healthy: 0, Watch: 0, "At risk": 0 };
  for (const x of customers.rows) bands[x.band] = (bands[x.band] ?? 0) + 1;
  const top = customers.rows.filter((x) => x.band !== "Healthy").sort((a, b) => a.score - b.score || (b.mrcQar ?? 0) - (a.mrcQar ?? 0)).slice(0, 6);
  const assurance = assuranceFrom(ra, billing, qosQuarter, claims);
  const facts = {
    period: { month, label: MONTH.format(new Date(from + 12 * H)), from: new Date(from).toISOString(), to: new Date(now).toISOString(), toLabel: dayLabel(new Date(now).toISOString()), monthToDate: `1–${dayOfMonth} ${MONTH.format(new Date(from + 12 * H)).split(" ")[0]} ${month.slice(0, 4)}`, asOf: stamp(now) },
    company: { name: "QNBN Group", ceo: "Eng. Ahmad Mohamed Al-Kuwari" },
    kpis: {
      mrcQar: o.mrcQar,
      mrcChange: prev?.mrc ? round((last.mrc - prev.mrc) / prev.mrc, 4) : null,
      groupQar: Math.round(groupQar),
      activeServices: o.services.active,
      criticalServices: o.services.critical,
      clients: o.clients,
      availability30: o.availability30,
      openTickets: o.tickets.open,
      p1Open: o.tickets.byPriority?.P1 ?? 0,
      ordersOpen: o.orders.open,
      ordersAtRisk: o.orders.atRisk,
      pipelineQar: o.orders.pipelineQar,
      majorIncidents: incidents.length,
      rfosSent: incidents.filter((i) => i.rfoSent).length,
      complaints: complaints.total,
      complaintsOpen: complaints.open,
      csat: complaints.csat,
      overdueQar: billing.overdueQar,
      dsoDays: billing.dsoDays,
      internationalLitTbps: intl.exit.litTbps,
      internationalUtilisation: intl.exit.utilisation,
      internationalQar: intl.monthlyQar,
    },
    revenue: {
      months: revenue.map((m) => ({ month: m.month, label: MONTH_SHORT.format(new Date(`${m.month}-15T12:00:00Z`)), mrc: m.mrc, nrc: m.nrc, credits: m.credits, net: m.net })),
      segments,
      groupQar: Math.round(groupQar),
      intraGroupQar: Math.round(intra),
      thisMonth: { nrc: last?.nrc ?? 0, credits: last?.credits ?? 0 },
      byProduct: o.products.slice(0, 6).map((p) => ({ product: p.product, name: p.name, mrcQar: p.mrc, services: p.services })),
    },
    network: {
      availability30: o.availability30,
      quarterFrom: qosQuarter.from,
      availabilityQuarter: qosQuarter.availability,
      r5: { value: qosQuarter.r5.value, target: qosQuarter.r5.target ?? SLA.supplyTarget, orders: qosQuarter.r5.orders, late: qosQuarter.r5.late },
      r6: { value: qosQuarter.r6.value, target: qosQuarter.r6.target ?? SLA.frtTarget, value2: qosQuarter.r6.value2, target2: qosQuarter.r6.target2 ?? SLA.frtTarget2, faults: qosQuarter.r6.faults },
      creditsQuarterQar: qosQuarter.contractual.creditsQar,
      breachesQuarter: qosQuarter.contractual.breaches,
      daily: daily.map((d) => ({ date: d.date, availabilityPct: d.availabilityPct, faults: d.faults, p1: d.p1, mttrH: d.mttrH })),
      faults30: daily.reduce((s, d) => s + d.faults, 0),
      mttrH: (() => {
        const list = daily.filter((d) => d.mttrH !== null);
        return list.length ? round(list.reduce((s, d) => s + d.mttrH, 0) / list.length, 1) : null;
      })(),
      causes: o.causes90.slice(0, 5).map((c) => ({ cause: c.label ?? c.cause, count: c.count })),
    },
    incidents,
    customers: { source: customers.source, bands, top, csat: complaints.csat, complaints: complaints.total, complaintsOpen: complaints.open, ackWithin1Day: complaints.ackWithin1WorkingDay, resolvedWithin10Days: complaints.resolvedWithin10WorkingDays, total: customers.rows.length },
    assurance,
    international: intl,
    programmes: programmesFrom(exec, qosQuarter),
    sources: [
      { name: "QNBN's records", detail: "Fibre services, trouble tickets, orders, invoices and complaints: the same records Dynamics 365 holds" },
      { name: "Microsoft Fabric", detail: "The 30-day daily KPIs and the quality-of-service history in the Fabric Eventhouse" },
      { name: "Dynamics 365", detail: "Accounts, framework agreements, cases and the sales pipeline" },
      { name: "GBI", detail: "The international network model: landing places and systems public record, capacities and circuits demonstration data" },
      ...(exec ? [{ name: "Executive summary", detail: "The CEO's view of the month" }] : []),
      ...(health ? [{ name: "Client health", detail: "Every client's health score and its drivers" }] : []),
      ...(ra ? [{ name: "Revenue assurance", detail: "Leakage found and recovered" }] : []),
    ],
  };
  Object.assign(facts, risksAndDecisions(facts));
  return facts;
}
// ---------- the narrative ----------
const NARRATIVE_SLIDES = ["kpis", "revenue", "network", "incidents", "customers", "assurance", "international", "programmes", "decisions"];
const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

/** The pack's words from the facts alone (when the AI model is not configured or fails): the same shape the AI writes. */
export function ruleNarrative(f) {
  const k = f.kpis;
  const n = f.network;
  const intl = f.international;
  const r5ok = n.r5.value === null || n.r5.value >= n.r5.target;
  const r6ok = n.r6.value === null || n.r6.value >= n.r6.target;
  const change = k.mrcChange ?? 0;
  const top = f.revenue.segments[0];
  const atRisk = f.customers.bands["At risk"] ?? 0;
  const watch = f.customers.bands.Watch ?? 0;
  const worst = f.customers.top[0];
  const fault = intl.fault;
  const delayed = f.programmes.rows.filter((p) => /risk|delay|red|off track|late/i.test(p.status));
  return {
    headline: clip(`${f.period.label}: ${qarShort(k.groupQar)} a month for QNBN Group, ${k.availability30.toFixed(2)}% availability, repair time ${r6ok ? "ahead of" : "behind"} the CRA's target`, 120),
    summary: clip(`QNBN's domestic recurring revenue is ${qarShort(k.mrcQar)} a month, ${change >= 0 ? "up" : "down"} ${pct(Math.abs(change), 2)} on last month, and GBI adds ${qarShort(k.internationalQar)} of international capacity. The network was ${k.availability30.toFixed(3)}% available over 30 days, with ${plural(k.majorIncidents, "major incident")} this month and ${k.rfosSent} of ${k.majorIncidents} reasons for outage sent. Repair time (R6) is ${pct(n.r6.value)} against ${pct(n.r6.target, 0)}; supply time (R5) is ${pct(n.r5.value)} against ${pct(n.r5.target, 0)}${r5ok ? "" : ", the one regulatory target missed"}.`, 520),
    highlights: [
      `R6 fault repair: ${pct(n.r6.value)} within ${SLA.frtWorkingHours} working hours and ${pct(n.r6.value2)} within ${SLA.frtWorkingHours2} (targets ${pct(n.r6.target, 0)} and ${pct(n.r6.target2, 0)})`,
      `${num(k.activeServices)} fibre services for ${k.clients} clients; ${num(k.ordersOpen)} orders in flight worth ${qarShort(k.pipelineQar)} in their first year`,
      `GBI's North Express Route across Iraq commissioned on 9 November 2026; ${intl.exit.litTbps} Tbps lit out of Qatar`,
      k.csat ? `Complaints: ${k.complaints} this month, satisfaction ${k.csat} out of 5 on those closed` : null,
    ].filter(Boolean),
    concerns: f.risks.slice(0, 3).map((r) => r.title),
    slides: {
      kpis: `Revenue holds at ${qarShort(k.groupQar)} a month for the group; ${r5ok ? "every regulatory target is met" : `R5 at ${pct(n.r5.value)} is the one target missed`} and ${k.p1Open ? `${plural(k.p1Open, "P1 fault")} is being worked now` : "no P1 fault is open"}.`,
      revenue: `${top.segment} is the largest segment at ${pct(top.share)} of the group's ${qarShort(f.revenue.groupQar)} a month; domestic recurring revenue moved ${change >= 0 ? "up" : "down"} ${pct(Math.abs(change), 2)} on last month.`,
      network: `${k.availability30.toFixed(3)}% availability over 30 days; R6 ${pct(n.r6.value)} against ${pct(n.r6.target, 0)} and R5 ${pct(n.r5.value)} against ${pct(n.r5.target, 0)}, with ${qarShort(n.creditsQuarterQar)} of service credits this quarter.`,
      incidents: f.incidents.length ? `${plural(f.incidents.length, "major incident")} this month: ${f.incidents.map((i) => `${i.id} (${i.cause}, ${i.hours} h)`).join("; ")}; ${f.kpis.rfosSent} reason-for-outage report${f.kpis.rfosSent === 1 ? "" : "s"} sent to the clients.` : "No major incident this month: every fault was a single-client repair.",
      customers: `${atRisk} client${atRisk === 1 ? "" : "s"} at risk and ${watch} to watch out of ${f.customers.total}${worst ? `; the lowest score is ${worst.name} (${worst.score}: ${worst.reason})` : ""}.`,
      assurance: `${qarShort(f.assurance.billing.overdueQar)} is overdue (DSO ${f.assurance.billing.dsoDays} days) with ${plural(f.assurance.billing.disputesOpen, "billing dispute")} open; ${f.assurance.leakageQar ? `revenue assurance has found ${qarShort(f.assurance.leakageQar)} of leakage${f.assurance.recoveredQar ? ` (${qarShort(f.assurance.recoveredQar)} recovered)` : ""}, the largest ${f.assurance.findings.length} below` : `${f.assurance.findings.length} findings below`} with their owner's next step.`,
      international: fault ? `A ${fault.kindLabel.toLowerCase()} on ${fault.segment} is being repaired: ${fault.impact.gbps.waiting}G waits for the repair ship, due in ${fault.etaDays} days.` : `${intl.exit.litTbps} Tbps lit out of Qatar at ${pct(intl.exit.utilisation)} use; ${intl.hottest ? `${intl.hottest.id} is the fullest at ${pct(intl.hottest.utilisation)}` : "no segment is full"}.`,
      programmes: delayed.length ? `${plural(delayed.length, "programme")} at risk: ${delayed.map((p) => p.name).join("; ")}.` : "Every strategic programme is on track.",
      decisions: f.decisions.length ? `The board is asked for ${plural(f.decisions.length, "decision")}: ${f.decisions.map((d) => d.title).join("; ")}.` : "No decision is needed from the board this month.",
    },
    outlook: clip(`Next month: ${r5ok ? "hold R5 and R6 above target" : "bring R5 back above 95%"}, collect the overdue government accounts and ${intl.hottest && intl.hottest.utilisation >= 0.85 ? `add capacity on ${intl.hottest.id} before the ring runs out of restoration headroom` : "grow international capacity on the North Express Route"}.`, 260),
    source: "rules",
    model: null,
  };
}

/** What the model reads: the facts without the daily series, small enough for one request. */
function factsForModel(f) {
  return {
    period: f.period,
    kpis: f.kpis,
    revenue: { segments: f.revenue.segments, groupQar: f.revenue.groupQar, last3Months: f.revenue.months.slice(-3), byProduct: f.revenue.byProduct },
    network: { ...f.network, daily: undefined, worstDay: f.network.daily.slice().sort((a, b) => a.availabilityPct - b.availabilityPct)[0] ?? null },
    incidents: f.incidents,
    customers: { ...f.customers, top: f.customers.top.slice(0, 5) },
    assurance: f.assurance,
    international: { exit: f.international.exit, monthlyQar: f.international.monthlyQar, hottest: f.international.hottest, fault: f.international.fault, milestone: f.international.milestone, terrestrial: { up: f.international.terrestrial?.up } },
    programmes: f.programmes.rows,
    risks: f.risks,
    decisions: f.decisions,
  };
}

// The regulator's targets as Admin › Processes sets them, read when the narrative is written.
const prompt = () => `You are the AI analyst who prepares the monthly board pack of QNBN Group for its Board of Directors and its CEO, Eng. Ahmad Mohamed Al-Kuwari. QNBN (Qatar National Broadband Network) is Qatar's national passive fibre provider: dark fibre and connections for the operators (Ooredoo, Vodafone Qatar), the Unified Government Network and enterprises; Gulf Bridge International (GBI), its international subsea and terrestrial network, is part of QNBN Group. Write the pack's narrative from ONLY the facts given as JSON. Use exactly the numbers in the facts; never invent a figure, a name or an event. Plain British English, short sentences, no hype, no emoji, no markdown. The CRA's targets: R5 supply ${percentText(SLA.supplyTarget)} within ${SLA.supplyWorkingDays} working days; R6 fault repair ${percentText(SLA.frtTarget)} within ${SLA.frtWorkingHours} working hours and ${percentText(SLA.frtTarget2)} within ${SLA.frtWorkingHours2}.
Answer JSON only: {"headline": "the month in one line, at most 110 characters", "summary": "at most 450 characters", "highlights": ["at most 4, each at most 140 characters"], "concerns": ["at most 3, each at most 140 characters"], "slides": {"kpis": "...", "revenue": "...", "network": "...", "incidents": "...", "customers": "...", "assurance": "...", "international": "...", "programmes": "...", "decisions": "..."}, "outlook": "at most 240 characters"}. Each slides entry is one sentence of at most 200 characters on what that slide means for the board.`;

/** The narrative: written by the AI model when it is configured, the rules otherwise (or when the model fails). */
export async function writeNarrative(facts, { ai = true } = {}) {
  const fallback = ruleNarrative(facts);
  if (!ai || !config.chat.endpoint || !config.chat.deployment) return fallback;
  try {
    const r = await chatJson(
      [
        { role: "system", content: prompt() },
        { role: "user", content: JSON.stringify(factsForModel(facts)).slice(0, 16_000) },
      ],
      { maxTokens: 1800, timeoutMs: 45_000 },
    );
    const list = (x, max, n) => (Array.isArray(x) ? x.map((v) => clip(v, max)).filter(Boolean).slice(0, n) : []);
    const slides = Object.fromEntries(NARRATIVE_SLIDES.map((key) => [key, clip(r?.slides?.[key], 220) || fallback.slides[key]]));
    return {
      headline: clip(r?.headline, 120) || fallback.headline,
      summary: clip(r?.summary, 520) || fallback.summary,
      highlights: list(r?.highlights, 150, 4).length ? list(r.highlights, 150, 4) : fallback.highlights,
      concerns: list(r?.concerns, 150, 3).length ? list(r.concerns, 150, 3) : fallback.concerns,
      slides,
      outlook: clip(r?.outlook, 260) || fallback.outlook,
      source: "ai",
      model: config.chat.deployment,
    };
  } catch (error) {
    console.warn("[noc] board pack narrative fell back to rules:", error.message);
    return fallback;
  }
}
// ---------- the PowerPoint (16:9, QNBN's look) ----------
const W = 13.333;
const M = 0.6;
const CW = W - 2 * M;
const TONE_COLOR = { ok: C.ok, warn: C.warn, bad: C.bad, info: C.purple, ai: C.magenta };
const SECTION = { 3: "Headline KPIs", 4: "Revenue", 5: "Network performance", 6: "Major incidents", 7: "Customers", 8: "Revenue assurance", 9: "International", 10: "Strategic programmes", 11: "For the board", 12: "Appendix" };
const toneOfStatus = (s) => (/done|complete/i.test(s) ? C.ok : /risk|amber|watch/i.test(s) ? C.warn : /delay|red|late|off/i.test(s) ? C.bad : C.purple);
/** The bottom of an availability chart: the worst day shows, on a half-point step. */
const availabilityFloor = (values) => Math.min(99.5, Math.floor(Math.min(...values) * 2) / 2);

/** The pack's figures the slides and the print version share, worked out once. */
function figures(f, n) {
  const k = f.kpis;
  const net = f.network;
  const r5ok = net.r5.value === null || net.r5.value >= net.r5.target;
  const r6ok = net.r6.value === null || net.r6.value >= net.r6.target;
  return {
    tiles: [
      { label: "Recurring revenue (domestic)", value: qarShort(k.mrcQar), note: `${k.mrcChange === null ? "a month" : `${k.mrcChange >= 0 ? "+" : "−"}${pct(Math.abs(k.mrcChange), 2)} on last month`}`, tone: "info" },
      { label: "International (GBI)", value: qarShort(k.internationalQar), note: `${k.internationalLitTbps} Tbps lit out of Qatar, ${pct(k.internationalUtilisation, 0)} used`, tone: "ai" },
      { label: "Availability · 30 days", value: `${k.availability30.toFixed(3)}%`, note: `${num(k.activeServices)} services · ${num(k.criticalServices)} critical`, tone: k.availability30 >= 99.9 ? "ok" : "warn" },
      { label: "R5 supply time · quarter", value: pct(net.r5.value), note: `CRA target ${pct(net.r5.target, 0)} within ${SLA.supplyWorkingDays} working days`, tone: r5ok ? "ok" : "bad" },
      { label: "R6 repair time · quarter", value: pct(net.r6.value), note: `CRA target ${pct(net.r6.target, 0)} within ${SLA.frtWorkingHours} working hours`, tone: r6ok ? "ok" : "bad" },
      { label: "Major incidents · month", value: num(k.majorIncidents), note: `${k.rfosSent} of ${k.majorIncidents} reasons for outage sent`, tone: k.majorIncidents ? "warn" : "ok" },
      { label: "Faults being fixed", value: num(k.openTickets), note: k.p1Open ? `${plural(k.p1Open, "P1")} open now` : "no P1 open", tone: k.p1Open ? "bad" : "ok" },
      { label: "Overdue receivables", value: qarShort(k.overdueQar), note: `DSO ${k.dsoDays ?? "n/a"} days`, tone: k.overdueQar > 5_000_000 ? "warn" : "ok" },
    ],
    narrative: n,
  };
}

function header(slide, no, title, takeaway) {
  slide.addText(`${String(no - 2).padStart(2, "0")} · ${SECTION[no] ?? ""}`.toUpperCase(), { x: M, y: 0.34, w: 9, h: 0.3, fontFace: FONT_HEAD, fontSize: 10, color: C.magenta, charSpacing: 2, margin: 0 });
  slide.addText(title, { x: M, y: 0.62, w: 10.5, h: 0.62, fontFace: FONT_HEAD, fontSize: 26, color: C.plum, margin: 0 });
  if (takeaway) slide.addText(clip(takeaway, 230), { x: M, y: 1.3, w: CW, h: 0.55, fontFace: FONT, fontSize: 13, color: C.ink2, valign: "top", margin: 0 });
}

function tile(slide, x, y, w, h, t) {
  const big = h > 1.4;
  slide.addShape("rect", { x, y, w, h, fill: { color: C.soft }, line: { type: "none" } });
  slide.addShape("rect", { x, y, w: 0.07, h, fill: { color: TONE_COLOR[t.tone] ?? C.purple }, line: { type: "none" } });
  slide.addText(t.label, { x: x + 0.24, y: y + (big ? 0.14 : 0.1), w: w - 0.36, h: 0.28, fontFace: FONT, fontSize: big ? 11 : 10.5, color: C.ink2, margin: 0 });
  slide.addText(t.value, { x: x + 0.24, y: y + (big ? 0.46 : 0.36), w: w - 0.36, h: big ? 0.62 : 0.44, fontFace: FONT_HEAD, fontSize: big ? 26 : 20, color: C.plum, margin: 0 });
  if (t.note) slide.addText(t.note, { x: x + 0.24, y: y + (big ? 1.1 : 0.8), w: w - 0.36, h: big ? 0.5 : 0.28, fontFace: FONT, fontSize: big ? 10 : 9.5, color: C.muted, valign: "top", margin: 0 });
}
/** A segment's name on a chart: "S1 Gulf Ring south", "MENA (GBI's fibre pair)", "NER North Express Route". */
const segmentLabel = (x) => {
  const name = x.name.split(":")[0].replace(" (terrestrial)", "");
  return name.startsWith(x.id) ? name : `${x.id} ${name}`;
};
/** What changed after a major incident, from its cause: QNBN's usual follow-up. */
function afterIncident(i) {
  if (/excavation|civil/i.test(i.cause ?? "")) return `Cost recovery of ${qarShort(i.recoveryQar)} from the permit holder${i.permit ? ` (${i.permit})` : ""}; DAS alert zone kept on ${i.cable} until the works end.`;
  if (/rodent/i.test(i.cause ?? "")) return `Duct sealed and rodent guards fitted along ${i.cable}; the shallow ducts on the same route surveyed.`;
  if (/water|splice|closure/i.test(i.cause ?? "")) return `Closure re-entered and resealed on ${i.cable}; humidity sensor added to the twin.`;
  if (/power/i.test(i.cause ?? "")) return "Generator and battery strings load-tested at the central office.";
  return `Reason for outage sent; root cause closed on ${i.cable}.`;
}

const headCell = (text, align = "left") => ({ text, options: { bold: true, color: C.white, fill: { color: C.plum }, align, fontFace: FONT_HEAD } });
const cell = (text, i, more = {}) => ({ text: String(text ?? "–"), options: { fill: { color: i % 2 ? C.white : C.soft }, ...more } });
function tableOf(slide, head, rows, { x = M, y = 1.95, w = CW, colW, fontSize = 10, rowH = 0.42 } = {}) {
  slide.addTable([head.map(([t, a]) => headCell(t, a)), ...rows], { x, y, w, colW, fontFace: FONT, fontSize, color: C.ink, border: { type: "solid", pt: 0.5, color: C.line }, rowH, valign: "middle", margin: 4, autoPage: false });
}

/** The pack as a 16:9 PowerPoint: 12 slides with native charts, QNBN's logo, colours and source footers. */
export async function buildPptx(f, n, meta) {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "QNBN AI workforce";
  pptx.company = "QNBN Group";
  pptx.title = `QNBN Group · Monthly board pack · ${f.period.label}`;
  pptx.subject = n.headline;
  pptx.theme = { headFontFace: FONT_HEAD, bodyFontFace: FONT };
  const img = logo();
  const ribbon = RIBBON.map((color, i) => ({ rect: { x: (W / 7) * i, y: 7.42, w: W / 7 + 0.005, h: 0.08, fill: { color }, line: { type: "none" } } }));
  pptx.defineSlideMaster({
    title: "QNBN_CONTENT",
    background: { color: C.white },
    objects: [
      ...ribbon,
      img ? { image: { x: W - M - 0.95, y: 0.32, w: 0.95, h: 0.95 / img.aspect, data: img.data } } : { text: { text: "qnbn", options: { x: W - M - 1.2, y: 0.32, w: 1.2, h: 0.5, fontFace: FONT_HEAD, fontSize: 22, color: C.plum, align: "right" } } },
      { text: { text: `${SOURCE_LINE} · ${meta.id} · Board confidential`, options: { x: M, y: 7.02, w: 10.6, h: 0.3, fontFace: FONT, fontSize: 9, color: C.muted, margin: 0 } } },
    ],
    slideNumber: { x: W - M - 0.6, y: 7.02, w: 0.6, h: 0.3, fontFace: FONT, fontSize: 9, color: C.muted, align: "right" },
  });
  pptx.defineSlideMaster({ title: "QNBN_TITLE", background: { color: C.white }, objects: ribbon });
  const fig = figures(f, n);
  const add = (key) => {
    const slide = pptx.addSlide({ masterName: key === "title" ? "QNBN_TITLE" : "QNBN_CONTENT" });
    const note = key === "title" ? n.summary : key === "agenda" ? n.headline : (n.slides?.[key] ?? "");
    if (note) slide.addNotes(`${note}\n\n${SOURCE_LINE}. ${meta.id}.`);
    return slide;
  };

  // 1 · Title
  {
    const s = add("title");
    if (img) s.addImage({ data: img.data, x: 0.9, y: 0.95, w: 3.2, h: 3.2 / img.aspect });
    else s.addText("qnbn", { x: 0.9, y: 1.1, w: 4, h: 1.4, fontFace: FONT_HEAD, fontSize: 72, color: C.plum });
    s.addText("Monthly board pack", { x: 0.9, y: 3.4, w: 7.6, h: 0.85, fontFace: FONT_HEAD, fontSize: 40, color: C.plum, margin: 0 });
    s.addText(`${f.period.label} · month to date, ${f.period.monthToDate}`, { x: 0.9, y: 4.25, w: 7.6, h: 0.5, fontFace: FONT, fontSize: 20, color: C.magenta, margin: 0 });
    s.addText("QNBN Group · Board of Directors", { x: 0.9, y: 4.95, w: 7.6, h: 0.4, fontFace: FONT_HEAD, fontSize: 15, color: C.ink, margin: 0 });
    s.addText(`Prepared by QNBN's AI workforce on ${f.period.asOf} (Doha) for ${f.company.ceo}, Chief Executive Officer. ${meta.id}.`, { x: 0.9, y: 5.4, w: 7.4, h: 0.6, fontFace: FONT, fontSize: 11, color: C.muted, valign: "top", margin: 0 });
    s.addText(`${SOURCE_LINE} · Board confidential`, { x: 0.9, y: 6.95, w: 7.4, h: 0.3, fontFace: FONT, fontSize: 9, color: C.muted, margin: 0 });
    s.addShape("rect", { x: 8.85, y: 0, w: W - 8.85, h: 7.42, fill: { color: C.plum }, line: { type: "none" } });
    s.addText("THIS MONTH", { x: 9.3, y: 0.85, w: 3.5, h: 0.3, fontFace: FONT_HEAD, fontSize: 10, color: C.yellow, charSpacing: 3, margin: 0 });
    s.addText(n.headline, { x: 9.3, y: 1.2, w: 3.55, h: 1.9, fontFace: FONT_HEAD, fontSize: 19, color: C.white, valign: "top", margin: 0 });
    s.addText(
      n.highlights.slice(0, 3).map((h) => ({ text: clip(h, 120), options: { bullet: { code: "25A0" }, breakLine: true, paraSpaceAfter: 8 } })),
      { x: 9.3, y: 3.25, w: 3.55, h: 3.4, fontFace: FONT, fontSize: 11.5, color: "EDE6F3", valign: "top", margin: 0 },
    );
  }

  // 2 · Agenda
  {
    const s = add("agenda");
    s.addText(`BOARD OF DIRECTORS · ${f.period.label.toUpperCase()}`, { x: M, y: 0.34, w: 9, h: 0.3, fontFace: FONT_HEAD, fontSize: 10, color: C.magenta, charSpacing: 2, margin: 0 });
    s.addText("Agenda", { x: M, y: 0.62, w: 10.5, h: 0.62, fontFace: FONT_HEAD, fontSize: 26, color: C.plum, margin: 0 });
    const items = [
      ["The month at a glance", "Revenue, availability, R5 and R6, incidents and receivables"],
      ["Revenue by segment", `${qarShort(f.revenue.groupQar)} a month across QNBN Group`],
      ["Network performance", "Availability and the CRA's R5 and R6 targets"],
      ["Major incidents and their RFOs", `${plural(f.incidents.length, "major incident")} this month`],
      ["Customers", `Health of ${f.customers.total} clients and the top risks`],
      ["Revenue assurance", "Collections, credits, disputes and cost recovery"],
      ["International (GBI)", "Subsea capacity, utilisation, circuits and revenue"],
      ["Strategic programmes", `${f.programmes.rows.length} programmes and their next milestones`],
      ["Risks and decisions", `${plural(f.decisions.length, "decision")} for the board`],
      ["Appendix", "Sources and definitions"],
    ];
    items.forEach(([title, detail], i) => {
      const col = i < 5 ? 0 : 1;
      const row = i % 5;
      const x = M + col * 6.2;
      const y = 1.75 + row * 1.0;
      s.addShape("ellipse", { x, y: y + 0.05, w: 0.56, h: 0.56, fill: { color: RIBBON[i % RIBBON.length] }, line: { type: "none" } });
      s.addText(String(i + 1), { x, y: y + 0.05, w: 0.56, h: 0.56, fontFace: FONT_HEAD, fontSize: 15, color: C.white, align: "center", valign: "middle", margin: 0 });
      s.addText(title, { x: x + 0.78, y, w: 5.2, h: 0.36, fontFace: FONT_HEAD, fontSize: 15, color: C.plum, margin: 0 });
      s.addText(detail, { x: x + 0.78, y: y + 0.36, w: 5.2, h: 0.32, fontFace: FONT, fontSize: 11, color: C.ink2, margin: 0 });
    });
  }

  // 3 · KPIs
  {
    const s = add("kpis");
    header(s, 3, "The month at a glance", n.slides.kpis);
    const tw = (CW - 3 * 0.25) / 4;
    fig.tiles.forEach((t, i) => tile(s, M + (i % 4) * (tw + 0.25), 2.0 + Math.floor(i / 4) * 1.95, tw, 1.75, t));
    s.addText(n.summary, { x: M, y: 5.95, w: CW, h: 0.95, fontFace: FONT, fontSize: 12, color: C.ink, valign: "top", margin: 0 });
  }

  // 4 · Revenue by segment
  {
    const s = add("revenue");
    header(s, 4, "Revenue by segment", n.slides.revenue);
    const segs = f.revenue.segments;
    s.addChart(pptx.ChartType.doughnut, [{ name: "Recurring revenue a month (QAR million)", labels: segs.map((x) => x.segment), values: segs.map((x) => round(x.mrcQar / 1e6, 2)) }], { x: M, y: 1.95, w: 5.5, h: 4.9, holeSize: 56, chartColors: SEGMENT_COLORS.slice(0, segs.length), showLegend: true, legendPos: "b", legendFontSize: 10, legendFontFace: FONT, showPercent: true, showValue: false, dataLabelColor: C.white, dataLabelFontSize: 10, showTitle: true, title: "Recurring revenue a month, by segment", titleFontSize: 11, titleColor: C.ink2, titleFontFace: FONT });
    const months = f.revenue.months;
    const values = months.map((m) => round(m.mrc / 1e6, 2));
    s.addChart(pptx.ChartType.bar, [{ name: "Domestic recurring revenue (QAR million)", labels: months.map((m) => m.label), values }], { x: 6.35, y: 1.95, w: 6.38, h: 3.25, barDir: "col", chartColors: [C.purple], valAxisMinVal: Math.floor(Math.min(...values) * 0.995 * 10) / 10, valAxisLabelFormatCode: "0.0", valAxisLabelFontSize: 9, catAxisLabelFontSize: 9, valGridLine: { color: C.line, size: 0.5 }, catGridLine: { style: "none" }, showLegend: false, showTitle: true, title: "Domestic recurring revenue, last 12 months (QAR million)", titleFontSize: 11, titleColor: C.ink2, titleFontFace: FONT, barGapWidthPct: 60 });
    const cw = (6.38 - 2 * 0.2) / 3;
    [
      { label: "Group recurring revenue", value: qarShort(f.revenue.groupQar), note: "a month, QNBN and GBI", tone: "ai" },
      { label: "Set-up charges · month", value: qarShort(f.revenue.thisMonth.nrc), note: "new connections", tone: "info" },
      { label: "Service credits · month", value: qarShort(f.revenue.thisMonth.credits), note: "late repairs", tone: f.revenue.thisMonth.credits ? "warn" : "ok" },
    ].forEach((t, i) => tile(s, 6.35 + i * (cw + 0.2), 5.35, cw, 1.3, t));
    if (f.revenue.intraGroupQar) s.addText(`QNBN's services to GBI (${qarShort(f.revenue.intraGroupQar)} a month) are intra-group and left out of the group total. GBI's figures are demonstration data.`, { x: 6.35, y: 6.68, w: 6.38, h: 0.3, fontFace: FONT, fontSize: 8.5, color: C.muted, margin: 0 });
  }

  // 5 · Network performance
  {
    const s = add("network");
    header(s, 5, "Network performance against the CRA's targets", n.slides.network);
    const net = f.network;
    const labels = [`R5 supply · ${SLA.supplyWorkingDays} working days`, `R6 repair · ${SLA.frtWorkingHours} working hours`, `R6 repair · ${SLA.frtWorkingHours2} working hours`];
    s.addChart(
      pptx.ChartType.bar,
      [
        { name: "CRA target (%)", labels, values: [net.r5.target, net.r6.target, net.r6.target2].map((v) => round(v * 100, 1)) },
        { name: "QNBN this quarter (%)", labels, values: [net.r5.value, net.r6.value, net.r6.value2].map((v) => (v === null ? 0 : round(v * 100, 1))) },
      ],
      { x: M, y: 1.95, w: 6.2, h: 3.6, barDir: "col", barGrouping: "clustered", chartColors: ["C9C2D4", C.magenta], valAxisMinVal: 80, valAxisMaxVal: 100, valAxisLabelFormatCode: "0", valAxisLabelFontSize: 9, catAxisLabelFontSize: 9, showValue: true, dataLabelFormatCode: "0.0", dataLabelFontSize: 9, dataLabelColor: C.ink, valGridLine: { color: C.line, size: 0.5 }, showLegend: true, legendPos: "b", legendFontSize: 10, showTitle: true, title: "Quality of service, quarter to date", titleFontSize: 11, titleColor: C.ink2, barGapWidthPct: 70 },
    );
    const days = net.daily;
    const av = days.map((d) => d.availabilityPct ?? 100);
    s.addChart(pptx.ChartType.line, [{ name: "Availability (%)", labels: days.map((d) => dayShort(`${d.date}T12:00:00+03:00`)), values: av }], { x: 7.05, y: 1.95, w: 5.68, h: 3.6, chartColors: [C.purple], lineSize: 2, lineDataSymbol: "none", valAxisMinVal: availabilityFloor(av), valAxisMaxVal: 100, valAxisLabelFormatCode: "0.0", valAxisLabelFontSize: 9, catAxisLabelFontSize: 8, catAxisLabelFrequency: "5", valGridLine: { color: C.line, size: 0.5 }, showLegend: false, showTitle: true, title: "Availability, day by day (last 30 days)", titleFontSize: 11, titleColor: C.ink2 });
    const tw = (CW - 3 * 0.25) / 4;
    [
      { label: "Availability · 30 days", value: `${net.availability30.toFixed(3)}%`, note: `${net.availabilityQuarter}% this quarter`, tone: net.availability30 >= 99.9 ? "ok" : "warn" },
      { label: "Faults · 30 days", value: num(net.faults30), note: net.mttrH ? `mean repair ${net.mttrH} h` : "", tone: "info" },
      { label: "Late repairs · quarter", value: num(net.breachesQuarter), note: `${qarShort(net.creditsQuarterQar)} credited`, tone: net.breachesQuarter ? "warn" : "ok" },
      { label: "Late supply · quarter", value: `${net.r5.late} of ${net.r5.orders}`, note: "orders to ready buildings", tone: net.r5.late ? "warn" : "ok" },
    ].forEach((t, i) => tile(s, M + i * (tw + 0.25), 5.75, tw, 1.12, t));
  }

  // 6 · Major incidents
  {
    const s = add("incidents");
    header(s, 6, "Major incidents and their reasons for outage", n.slides.incidents);
    if (f.incidents.length) {
      const rows = f.incidents.slice(0, 7).map((i, k) => [
        cell(i.id, k, { bold: true, color: C.plum }),
        cell(clip(i.title, 90), k),
        cell(i.cable, k, { fontFace: "Consolas", fontSize: 9 }),
        cell(i.cause, k),
        cell(`${dayShort(i.opened)} · ${i.hours ?? "–"} h`, k),
        cell(num(i.servicesDown), k, { align: "right" }),
        cell(num(i.clients), k, { align: "right" }),
        cell(qarShort(i.creditsQar), k, { align: "right" }),
        cell(i.recoveryQar ? qarShort(i.recoveryQar) : "–", k, { align: "right" }),
        cell(i.open ? "Restoring" : i.rfoSent ? `Sent ${dayShort(i.rfoSent)}` : `Due ${dayShort(i.rfoDue)}`, k, { color: i.rfoSent ? C.ok : C.warn, bold: true }),
      ]);
      tableOf(s, [["Incident"], ["What happened"], ["Cable"], ["Cause"], ["Opened · duration"], ["Services", "right"], ["Clients", "right"], ["Credits", "right"], ["Recovered", "right"], ["RFO"]], rows, { colW: [1.05, 3.05, 1.05, 1.55, 1.45, 0.75, 0.65, 0.85, 0.85, 0.88], fontSize: 9.5, rowH: 0.5 });
      const top = 1.95 + 0.52 * (rows.length + 1) + 0.35;
      const shown = f.incidents.slice(0, 3);
      if (top + 1.55 <= 6.45) {
        s.addText("WHAT CHANGED AFTER EACH INCIDENT", { x: M, y: top, w: 8, h: 0.3, fontFace: FONT_HEAD, fontSize: 10, color: C.magenta, charSpacing: 2, margin: 0 });
        const cw = (CW - 2 * 0.25) / 3;
        shown.forEach((i, k) => {
          const x = M + k * (cw + 0.25);
          s.addShape("rect", { x, y: top + 0.38, w: cw, h: 1.2, fill: { color: C.soft }, line: { type: "none" } });
          s.addShape("rect", { x, y: top + 0.38, w: cw, h: 0.06, fill: { color: RIBBON[(k + 2) % RIBBON.length] }, line: { type: "none" } });
          s.addText(`${i.id} · ${i.cable}`, { x: x + 0.18, y: top + 0.52, w: cw - 0.36, h: 0.28, fontFace: FONT_HEAD, fontSize: 11, color: C.plum, margin: 0 });
          s.addText(afterIncident(i), { x: x + 0.18, y: top + 0.82, w: cw - 0.36, h: 0.7, fontFace: FONT, fontSize: 9.5, color: C.ink2, valign: "top", margin: 0 });
        });
        if (shown.length < 3) {
          const x = M + shown.length * (cw + 0.25);
          const sum = (key) => f.incidents.reduce((t, i) => t + (i[key] ?? 0), 0);
          s.addShape("rect", { x, y: top + 0.38, w: cw, h: 1.2, fill: { color: C.plum }, line: { type: "none" } });
          s.addText("The month in total", { x: x + 0.18, y: top + 0.52, w: cw - 0.36, h: 0.28, fontFace: FONT_HEAD, fontSize: 11, color: C.yellow, margin: 0 });
          s.addText(`${num(sum("servicesDown"))} services went down across ${plural(f.incidents.length, "incident")}; ${qarShort(sum("creditsQar"))} in service credits and ${qarShort(sum("recoveryQar"))} recovered from the permit holders.`, { x: x + 0.18, y: top + 0.82, w: cw - 0.36, h: 0.7, fontFace: FONT, fontSize: 9.5, color: C.white, valign: "top", margin: 0 });
        }
      }
    } else {
      s.addText("No major incident this month: every fault was a single-client repair within the SLA's clock.", { x: M, y: 2.4, w: CW, h: 0.6, fontFace: FONT_HEAD, fontSize: 18, color: C.ok, margin: 0 });
    }
    s.addText(`Fault causes over 90 days: ${f.network.causes.map((c) => `${c.cause} ${c.count}`).join(" · ")}`, { x: M, y: 6.55, w: CW, h: 0.35, fontFace: FONT, fontSize: 10, color: C.muted, margin: 0 });
  }

  // 7 · Customers
  {
    const s = add("customers");
    header(s, 7, "Customers: health and the top risks", n.slides.customers);
    const b = f.customers.bands;
    s.addChart(pptx.ChartType.doughnut, [{ name: "Clients", labels: ["Healthy", "Watch", "At risk"], values: [b.Healthy ?? 0, b.Watch ?? 0, b["At risk"] ?? 0] }], { x: M, y: 1.95, w: 4.2, h: 3.9, holeSize: 58, chartColors: [C.ok, C.warn, C.bad], showLegend: true, legendPos: "b", legendFontSize: 10, showValue: true, showPercent: false, dataLabelColor: C.white, dataLabelFontSize: 11, showTitle: true, title: `Health of ${f.customers.total} clients`, titleFontSize: 11, titleColor: C.ink2 });
    const stats = [
      ["Complaints this month", num(f.customers.complaints)],
      ["Open", num(f.customers.complaintsOpen)],
      ["Acknowledged in 1 working day", pct(f.customers.ackWithin1Day, 0)],
      ["Satisfaction (closed)", f.customers.csat ? `${f.customers.csat} / 5` : "n/a"],
    ];
    stats.forEach(([label, value], i) => {
      s.addText(label, { x: M, y: 5.95 + i * 0.25, w: 2.9, h: 0.25, fontFace: FONT, fontSize: 10, color: C.ink2, margin: 0 });
      s.addText(value, { x: M + 2.9, y: 5.95 + i * 0.25, w: 1.3, h: 0.25, fontFace: FONT_HEAD, fontSize: 10, color: C.plum, align: "right", margin: 0 });
    });
    const rows = f.customers.top.map((x, k) => [cell(x.name, k, { bold: true }), cell(String(x.score), k, { align: "center", bold: true, color: x.band === "At risk" ? C.bad : C.warn }), cell(x.band, k, { color: x.band === "At risk" ? C.bad : C.warn }), cell(clip(x.reason, 80), k), cell(x.owner ?? "Key account manager", k), cell(x.mrcQar ? qarShort(x.mrcQar) : "–", k, { align: "right" })]);
    if (rows.length) tableOf(s, [["Client"], ["Score", "center"], ["Band"], ["Why"], ["Owner"], ["A month", "right"]], rows, { x: 5.1, w: CW - 4.5, colW: [2.0, 0.6, 0.8, 2.35, 1.0, 0.88], fontSize: 9.5, rowH: 0.52 });
    else s.addText("Every client is healthy this month.", { x: 5.1, y: 2.4, w: 7, h: 0.5, fontFace: FONT_HEAD, fontSize: 16, color: C.ok, margin: 0 });
    s.addText(`Scores: ${f.customers.source}.`, { x: 5.1, y: 6.62, w: 7.6, h: 0.3, fontFace: FONT, fontSize: 9, color: C.muted, margin: 0 });
  }

  // 8 · Revenue assurance
  {
    const s = add("assurance");
    header(s, 8, "Revenue assurance", n.slides.assurance);
    const bl = f.assurance.billing;
    const tw = (CW - 3 * 0.25) / 4;
    [
      { label: "Outstanding", value: qarShort(bl.outstandingQar), note: `${qarShort(bl.collected30Qar)} collected in 30 days`, tone: "info" },
      { label: "Overdue", value: qarShort(bl.overdueQar), note: "past the 30-day terms", tone: bl.overdueQar > 5_000_000 ? "warn" : "ok" },
      { label: "Days sales outstanding", value: `${bl.dsoDays ?? "n/a"} days`, note: "billed over 90 days", tone: bl.dsoDays > 45 ? "warn" : "ok" },
      { label: "Billing disputes", value: num(bl.disputesOpen), note: `${qarShort(bl.disputedQar)} disputed`, tone: bl.disputesOpen ? "warn" : "ok" },
    ].forEach((t, i) => tile(s, M + i * (tw + 0.25), 1.95, tw, 1.2, t));
    const rows = f.assurance.findings.map((x, k) => [cell(x.area, k, { bold: true, color: C.plum }), cell(clip(x.finding, 110), k), cell(x.valueQar === null || x.valueQar === undefined ? "–" : qarShort(x.valueQar), k, { align: "right" }), cell(clip(x.action, 60), k)]);
    tableOf(s, [["Area"], ["Finding"], ["Value", "right"], ["Next step"]], rows, { y: 3.35, colW: [1.45, 6.0, 1.15, 3.533], fontSize: 9.5, rowH: 0.4 });
    s.addText(`Source: ${f.assurance.source}.`, { x: M, y: 6.62, w: CW, h: 0.3, fontFace: FONT, fontSize: 9, color: C.muted, margin: 0 });
  }

  // 9 · International
  {
    const s = add("international");
    header(s, 9, "International: Gulf Bridge International (GBI)", n.slides.international);
    const segs = f.international.segments.filter((x) => x.litTbps);
    const hot = segs.map((x) => (x.utilisation >= 0.85 ? round(x.utilisation * 100, 1) : 0));
    const cool = segs.map((x) => (x.utilisation < 0.85 ? round(x.utilisation * 100, 1) : 0));
    s.addChart(
      pptx.ChartType.bar,
      [
        { name: "Under 85%", labels: segs.map(segmentLabel), values: cool },
        { name: "85% and over", labels: segs.map(segmentLabel), values: hot },
      ],
      { x: M, y: 1.95, w: 7.1, h: 4.95, barDir: "bar", barGrouping: "stacked", chartColors: [C.purple, C.red], valAxisMinVal: 0, valAxisMaxVal: 100, valAxisLabelFormatCode: "0", valAxisLabelFontSize: 9, catAxisLabelFontSize: 8.5, catAxisOrientation: "maxMin", valGridLine: { color: C.line, size: 0.5 }, showLegend: true, legendPos: "b", legendFontSize: 9, showTitle: true, title: "Utilisation of lit capacity by segment (%)", titleFontSize: 11, titleColor: C.ink2, barGapWidthPct: 45 },
    );
    const i = f.international;
    const cards = [
      { label: "Lit out of Qatar", value: `${i.exit.litTbps} Tbps`, note: `${pct(i.exit.utilisation, 0)} in use · Gulf Ring, north trunk, Abu Samra`, tone: i.exit.utilisation >= 0.85 ? "warn" : "info" },
      { label: "International revenue", value: qarShort(i.monthlyQar), note: `a month · ${i.circuits} itemised circuits plus carriers' capacity`, tone: "ai" },
      i.fault ? { label: `Subsea fault · ${i.fault.segment}`, value: `${i.fault.impact.gbps.waiting}G waiting`, note: `${i.fault.kindLabel}; repair in ${i.fault.etaDays} days`, tone: "bad" } : { label: "Subsea faults", value: "None", note: "every segment in service", tone: "ok" },
      { label: "North Express Route", value: "In service", note: "commissioned 9 Nov 2026 · East–West via Iraq", tone: "ok" },
    ];
    cards.forEach((t, k) => tile(s, 7.95, 1.95 + k * 1.22, CW - 7.35, 1.1, t));
    s.addText(i.demo ?? "", { x: 7.95, y: 6.85 - 0.02, w: CW - 7.35, h: 0.25, fontFace: FONT, fontSize: 7.5, color: C.muted, margin: 0 });
  }

  // 10 · Programmes
  {
    const s = add("programmes");
    header(s, 10, "Strategic programmes", n.slides.programmes);
    const rows = f.programmes.rows.slice(0, 7);
    const y0 = 2.0;
    const rh = 0.64;
    const cols = { name: M, sponsor: M + 4.35, status: M + 6.0, progress: M + 7.35, milestone: M + 9.3 };
    [["Programme", cols.name], ["Sponsor", cols.sponsor], ["Status", cols.status], ["Progress", cols.progress], ["Next milestone · due", cols.milestone]].forEach(([t, x]) => s.addText(t.toUpperCase(), { x, y: y0 - 0.32, w: 2.6, h: 0.28, fontFace: FONT_HEAD, fontSize: 9, color: C.muted, charSpacing: 1, margin: 0 }));
    rows.forEach((p, k) => {
      const y = y0 + k * rh;
      if (k % 2 === 0) s.addShape("rect", { x: M, y: y - 0.04, w: CW, h: rh, fill: { color: C.soft }, line: { type: "none" } });
      s.addText(p.name, { x: cols.name + 0.08, y, w: 4.2, h: rh - 0.08, fontFace: FONT_HEAD, fontSize: 11, color: C.plum, valign: "middle", margin: 0 });
      s.addText(p.sponsor, { x: cols.sponsor, y, w: 1.55, h: rh - 0.08, fontFace: FONT, fontSize: 10, color: C.ink2, valign: "middle", margin: 0 });
      const tone = toneOfStatus(p.status);
      s.addShape("roundRect", { x: cols.status, y: y + 0.13, w: 1.15, h: 0.3, fill: { color: tone }, line: { type: "none" }, rectRadius: 0.15 });
      s.addText(p.status, { x: cols.status, y: y + 0.13, w: 1.15, h: 0.3, fontFace: FONT_HEAD, fontSize: 9, color: C.white, align: "center", valign: "middle", margin: 0 });
      const prog = Math.max(0, Math.min(1, p.progress ?? 0));
      s.addShape("rect", { x: cols.progress, y: y + 0.23, w: 1.45, h: 0.12, fill: { color: C.line }, line: { type: "none" } });
      if (prog > 0) s.addShape("rect", { x: cols.progress, y: y + 0.23, w: 1.45 * prog, h: 0.12, fill: { color: tone }, line: { type: "none" } });
      s.addText(p.progress === null ? "–" : `${Math.round(prog * 100)}%`, { x: cols.progress + 1.5, y, w: 0.42, h: rh - 0.08, fontFace: FONT_HEAD, fontSize: 10, color: C.ink, valign: "middle", margin: 0 });
      s.addText([{ text: clip(p.milestone, 78), options: { breakLine: true } }, { text: p.due, options: { color: C.muted, fontSize: 9 } }], { x: cols.milestone, y, w: CW - (cols.milestone - M) - 0.08, h: rh - 0.08, fontFace: FONT, fontSize: 9.5, color: C.ink, valign: "middle", margin: 0 });
    });
    s.addText(`Source: ${f.programmes.source}.`, { x: M, y: 6.62, w: CW, h: 0.3, fontFace: FONT, fontSize: 9, color: C.muted, margin: 0 });
  }

  // 11 · Risks and decisions
  {
    const s = add("decisions");
    header(s, 11, "Risks and decisions for the board", n.slides.decisions);
    s.addText("RISKS", { x: M, y: 1.95, w: 5.8, h: 0.3, fontFace: FONT_HEAD, fontSize: 10, color: C.magenta, charSpacing: 2, margin: 0 });
    f.risks.slice(0, 5).forEach((r, k) => {
      const y = 2.3 + k * 0.9;
      s.addShape("rect", { x: M, y, w: 0.06, h: 0.78, fill: { color: RIBBON[(k + 2) % RIBBON.length] }, line: { type: "none" } });
      s.addText(clip(r.title, 90), { x: M + 0.18, y, w: 5.6, h: 0.32, fontFace: FONT_HEAD, fontSize: 11, color: C.plum, margin: 0 });
      s.addText(clip(`${r.detail.replace(/\.?$/, ".")} Owner: ${r.owner}.`, 170), { x: M + 0.18, y: y + 0.32, w: 5.6, h: 0.46, fontFace: FONT, fontSize: 9.5, color: C.ink2, valign: "top", margin: 0 });
    });
    const px = 6.75;
    s.addShape("rect", { x: px, y: 1.9, w: W - M - px, h: 4.95, fill: { color: C.plum }, line: { type: "none" } });
    s.addText("DECISIONS FOR THE BOARD", { x: px + 0.3, y: 2.05, w: 5.4, h: 0.3, fontFace: FONT_HEAD, fontSize: 10, color: C.yellow, charSpacing: 2, margin: 0 });
    f.decisions.slice(0, 4).forEach((d, k) => {
      const y = 2.45 + k * 1.08;
      s.addShape("ellipse", { x: px + 0.3, y: y + 0.02, w: 0.42, h: 0.42, fill: { color: RIBBON[(k + 3) % RIBBON.length] }, line: { type: "none" } });
      s.addText(String(k + 1), { x: px + 0.3, y: y + 0.02, w: 0.42, h: 0.42, fontFace: FONT_HEAD, fontSize: 12, color: C.white, align: "center", valign: "middle", margin: 0 });
      const two = d.title.length > 52;
      s.addText(clip(d.title, 100), { x: px + 0.88, y, w: 4.75, h: two ? 0.56 : 0.34, fontFace: FONT_HEAD, fontSize: 12, color: C.white, valign: "top", margin: 0 });
      s.addText(clip(`${d.ask}. ${d.value}.`, two ? 120 : 170), { x: px + 0.88, y: y + (two ? 0.58 : 0.34), w: 4.75, h: two ? 0.44 : 0.66, fontFace: FONT, fontSize: 9.5, color: "E8DFF0", valign: "top", margin: 0 });
    });
    if (!f.decisions.length) s.addText("No decision is needed from the board this month.", { x: px + 0.3, y: 2.5, w: 5.4, h: 0.5, fontFace: FONT_HEAD, fontSize: 14, color: C.white, margin: 0 });
  }

  // 12 · Appendix
  {
    const s = add("appendix");
    header(s, 12, "Appendix: sources and definitions", `Prepared on ${f.period.asOf} (Doha) for ${f.period.label}, month to date. Narrative: ${n.source === "ai" ? `written by the AI model (${n.model})` : "written by the rules from the facts"}; every figure is QNBN's own.`);
    const defs = [
      ["R5 supply time", `Connections to a ready-for-service building supplied within ${SLA.supplyWorkingDays} working days (${percentText(SLA.supplyTarget)}) and within a further ${SLA.supplyWorkingDays2 - SLA.supplyWorkingDays} (${percentText(SLA.supplyTarget2)}). Working days are ${workingWeek()}.`],
      ["R6 fault repair time", `Faults repaired in under ${SLA.frtWorkingHours} working hours (${percentText(SLA.frtTarget)}) and ${SLA.frtWorkingHours2} (${percentText(SLA.frtTarget2)}). Service credits: ${creditBands().shares} of the connection's monthly charge when repair is up to ${creditBands().hours} hours late.`],
      ["Availability", "One minus outage minutes over service minutes, faults on the client's side left out."],
      ["Client health", "100 less points for open P1 faults, open faults and complaints, overdue money and availability under 99.9%: 80 and over healthy, 60 to 79 to watch, under 60 at risk."],
      ["International (GBI)", "Landing places, systems and milestones are public record (TeleGeography, Submarine Networks, GBI, Nokia); capacities, circuits and revenue are demonstration data."],
    ];
    defs.forEach(([t, d], k) => {
      s.addText(t, { x: M, y: 2.0 + k * 0.86, w: 2.3, h: 0.7, fontFace: FONT_HEAD, fontSize: 11, color: C.plum, valign: "top", margin: 0 });
      s.addText(d, { x: M + 2.35, y: 2.0 + k * 0.86, w: 5.25, h: 0.8, fontFace: FONT, fontSize: 9.5, color: C.ink2, valign: "top", margin: 0 });
    });
    s.addText("SOURCES", { x: 8.6, y: 2.0, w: 4, h: 0.3, fontFace: FONT_HEAD, fontSize: 10, color: C.magenta, charSpacing: 2, margin: 0 });
    s.addText(
      f.sources.map((x) => ({ text: `${x.name}: `, options: { bold: true, color: C.plum, breakLine: false } })).flatMap((head, k) => [head, { text: f.sources[k].detail, options: { breakLine: true } }]),
      { x: 8.6, y: 2.35, w: CW - 8.0, h: 3.6, fontFace: FONT, fontSize: 9.5, color: C.ink2, valign: "top", paraSpaceAfter: 6, margin: 0 },
    );
    s.addText(`${meta.id} · ${SLIDES.length} slides · ${n.source === "ai" ? "AI narrative" : "rules narrative"}`, { x: 8.6, y: 6.2, w: CW - 8.0, h: 0.3, fontFace: FONT_HEAD, fontSize: 10, color: C.ink, margin: 0 });
  }

  return Buffer.from(await pptx.write({ outputType: "nodebuffer", compression: true }));
}
// ---------- the print version (the same pack as a web page, one 16:9 page per slide) ----------
const hex = (c) => `#${c}`;
function svgDonut(rows, { size = 260, hole = 0.58 } = {}) {
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  const outer = size / 2 - 6;
  const width = outer * (1 - hole);
  const rr = outer - width / 2;
  const cc = 2 * Math.PI * rr;
  let at = 0;
  const arcs = rows
    .filter((x) => x.value > 0)
    .map((x) => {
      const len = (x.value / total) * cc;
      const out = `<circle cx="${size / 2}" cy="${size / 2}" r="${rr.toFixed(2)}" fill="none" stroke="${hex(x.color)}" stroke-width="${width.toFixed(2)}" stroke-dasharray="${len.toFixed(2)} ${(cc - len).toFixed(2)}" stroke-dashoffset="${(-at).toFixed(2)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>`;
      at += len;
      return out;
    })
    .join("");
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(rows.map((x) => `${x.label} ${Math.round((x.value / total) * 100)}%`).join(", "))}">${arcs}</svg>`;
}
function svgColumns(labels, values, { w = 600, h = 250, min = 0, color = C.purple } = {}) {
  const range = Math.max(...values) - min;
  const stepOf = range <= 3 ? 0.5 : range <= 6 ? 1 : range <= 15 ? 2.5 : 5;
  const lo = Math.floor(min / stepOf) * stepOf;
  const top = Math.ceil((Math.max(...values) + range * 0.05) / stepOf) * stepOf;
  const bw = (w - 40) / values.length;
  const y = (v) => h - 28 - ((v - lo) / (top - lo || 1)) * (h - 48);
  const bars = values.map((v, i) => `<rect x="${(34 + i * bw + bw * 0.18).toFixed(1)}" y="${y(v).toFixed(1)}" width="${(bw * 0.64).toFixed(1)}" height="${(h - 28 - y(v)).toFixed(1)}" rx="3" fill="${hex(i === values.length - 1 ? C.magenta : color)}"/><text x="${(34 + i * bw + bw / 2).toFixed(1)}" y="${h - 10}" text-anchor="middle" class="ax">${esc(labels[i])}</text>`).join("");
  const ticks = [];
  for (let v = lo; v <= top + 1e-9; v += stepOf) ticks.push(v);
  const grid = ticks.map((v) => `<line x1="30" x2="${w}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="gl"/><text x="26" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="ax">${v.toFixed(stepOf < 1 ? 1 : 0)}</text>`).join("");
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="${esc(labels.map((l, i) => `${l} ${values[i]}`).join(", "))}">${grid}${bars}</svg>`;
}
function svgLine(labels, values, { w = 540, h = 250, min, max, color = C.purple } = {}) {
  const x = (i) => 40 + (i / Math.max(1, values.length - 1)) * (w - 50);
  const y = (v) => 12 + (1 - (v - min) / (max - min || 1)) * (h - 44);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const grid = [min, (min + max) / 2, max].map((v) => `<line x1="36" x2="${w}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="gl"/><text x="32" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="ax">${v.toFixed(2)}</text>`).join("");
  const ticks = labels.map((l, i) => (i % 5 === 0 || i === labels.length - 1 ? `<text x="${x(i).toFixed(1)}" y="${h - 8}" text-anchor="middle" class="ax">${esc(l)}</text>` : "")).join("");
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="Availability by day">${grid}<path d="${d}" fill="none" stroke="${hex(color)}" stroke-width="2.4" stroke-linejoin="round"/>${ticks}</svg>`;
}
function svgClustered(labels, series, { w = 560, h = 260, min = 80, max = 100 } = {}) {
  const gw = (w - 40) / labels.length;
  const y = (v) => 14 + (1 - (Math.max(min, v) - min) / (max - min)) * (h - 60);
  const bars = labels
    .map((l, i) => {
      const parts = series.map((s, k) => {
        const bx = 40 + i * gw + gw * 0.16 + k * gw * 0.34;
        const v = s.values[i];
        return `<rect x="${bx.toFixed(1)}" y="${y(v).toFixed(1)}" width="${(gw * 0.3).toFixed(1)}" height="${(h - 46 - y(v)).toFixed(1)}" rx="3" fill="${hex(s.color)}"/><text x="${(bx + gw * 0.15).toFixed(1)}" y="${(y(v) - 4).toFixed(1)}" text-anchor="middle" class="vl">${v === null ? "–" : v.toFixed(1)}</text>`;
      });
      return `${parts.join("")}<text x="${(40 + i * gw + gw / 2).toFixed(1)}" y="${h - 26}" text-anchor="middle" class="ax">${esc(l)}</text>`;
    })
    .join("");
  const grid = [min, (min + max) / 2, max].map((v) => `<line x1="36" x2="${w}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="gl"/><text x="32" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" class="ax">${v}</text>`).join("");
  const legend = series.map((s, k) => `<rect x="${44 + k * 190}" y="${h - 14}" width="10" height="10" rx="2" fill="${hex(s.color)}"/><text x="${60 + k * 190}" y="${h - 5}" class="ax">${esc(s.name)}</text>`).join("");
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="${esc(labels.map((l, i) => `${l}: ${series.map((s) => `${s.name} ${s.values[i]}`).join(", ")}`).join("; "))}">${grid}${bars}${legend}</svg>`;
}
const tileHtml = (t) => `<div class="tile t-${t.tone ?? "info"}"><div class="tl">${esc(t.label)}</div><div class="tv">${esc(t.value)}</div>${t.note ? `<div class="tn">${esc(t.note)}</div>` : ""}</div>`;
const tableHtml = (head, rows) => `<table><thead><tr>${head.map(([t, a]) => `<th${a ? ` class="${a}"` : ""}>${esc(t)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map(([v, cls]) => `<td${cls ? ` class="${cls}"` : ""}>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

/** The print-ready HTML version of the pack: one 16:9 page per slide, QNBN-branded, printable to PDF from the browser. */
export function renderHtml(f, n, meta) {
  const fig = figures(f, n);
  const total = SLIDES.length;
  const page = (no, key, body, { title = SLIDES[no - 1].title, eyebrow = `${String(no - 2).padStart(2, "0")} · ${SECTION[no] ?? ""}`, takeaway = n.slides?.[key] } = {}) => `
<section class="slide" id="slide-${no}" aria-label="Slide ${no}: ${esc(title)}">
  <header class="sh"><div><div class="eyebrow">${esc(eyebrow)}</div><h2>${esc(title)}</h2>${takeaway ? `<p class="take">${esc(takeaway)}</p>` : ""}</div><img class="logo" src="/brand/qnbn-logo.png" alt="QNBN"></header>
  <div class="sb">${body}</div>
  <footer class="sf"><span>${esc(SOURCE_LINE)} · ${esc(meta.id)} · Board confidential</span><span>${no} / ${total}</span></footer>
  <div class="ribbon">${RIBBON.map((c) => `<i style="background:${hex(c)}"></i>`).join("")}</div>
</section>`;
  const segs = f.revenue.segments.map((x, i) => ({ label: x.segment, value: x.mrcQar, color: SEGMENT_COLORS[i % SEGMENT_COLORS.length] }));
  const months = f.revenue.months;
  const mrc = months.map((m) => round(m.mrc / 1e6, 2));
  const net = f.network;
  const av = net.daily.map((d) => d.availabilityPct ?? 100);
  const avMin = availabilityFloor(av);
  const total3 = (key) => f.incidents.reduce((t, i) => t + (i[key] ?? 0), 0);
  const incidentsHtml = f.incidents.length
    ? tableHtml(
        [["Incident"], ["What happened"], ["Cable"], ["Cause"], ["Opened · duration"], ["Services", "r"], ["Clients", "r"], ["Credits", "r"], ["Recovered", "r"], ["RFO"]],
        f.incidents.slice(0, 7).map((i) => [[i.id, "b nw"], [i.title], [i.cable, "mono nw"], [i.cause], [`${dayShort(i.opened)} · ${i.hours ?? "–"} h`, "nw"], [num(i.servicesDown), "r"], [num(i.clients), "r"], [qarShort(i.creditsQar), "r nw"], [i.recoveryQar ? qarShort(i.recoveryQar) : "–", "r nw"], [i.open ? "Restoring" : i.rfoSent ? `Sent ${dayShort(i.rfoSent)}` : `Due ${dayShort(i.rfoDue)}`, `nw ${i.rfoSent ? "ok" : "warn"}`]]),
      ) +
      `<div class="eyebrow gap">What changed after each incident</div><div class="cards">${f.incidents
        .slice(0, 3)
        .map((i, k) => `<div class="card" style="border-top-color:${hex(RIBBON[(k + 2) % RIBBON.length])}"><b>${esc(i.id)} · ${esc(i.cable)}</b><span>${esc(afterIncident(i))}</span></div>`)
        .join("")}${f.incidents.length < 3 ? `<div class="card total"><b>The month in total</b><span>${esc(`${num(total3("servicesDown"))} services went down across ${plural(f.incidents.length, "incident")}; ${qarShort(total3("creditsQar"))} in service credits and ${qarShort(total3("recoveryQar"))} recovered from the permit holders.`)}</span></div>` : ""}</div>`
    : `<p class="big ok">No major incident this month: every fault was a single-client repair within the SLA's clock.</p>`;
  const b = f.customers.bands;
  const intlSegs = f.international.segments.filter((x) => x.litTbps);
  const slides = [
    `<section class="slide cover" id="slide-1" aria-label="Slide 1: Monthly board pack">
  <div class="cl"><img class="biglogo" src="/brand/qnbn-logo.png" alt="QNBN"><h1>Monthly board pack</h1><div class="sub">${esc(f.period.label)} · month to date, ${esc(f.period.monthToDate)}</div><div class="who">QNBN Group · Board of Directors</div><p class="prep">Prepared by QNBN's AI workforce on ${esc(f.period.asOf)} (Doha) for ${esc(f.company.ceo)}, Chief Executive Officer. ${esc(meta.id)}.</p><div class="src">${esc(SOURCE_LINE)} · Board confidential</div></div>
  <aside class="cr"><div class="eyebrow y">This month</div><div class="hl">${esc(n.headline)}</div><ul>${n.highlights.slice(0, 3).map((h) => `<li>${esc(h)}</li>`).join("")}</ul></aside>
  <div class="ribbon">${RIBBON.map((c) => `<i style="background:${hex(c)}"></i>`).join("")}</div>
</section>`,
    page(2, "agenda", `<ol class="agenda">${["The month at a glance", "Revenue by segment", "Network performance", "Major incidents and their RFOs", "Customers", "Revenue assurance", "International (GBI)", "Strategic programmes", "Risks and decisions", "Appendix"].map((t, i) => `<li><span class="dot" style="background:${hex(RIBBON[i % RIBBON.length])}">${i + 1}</span>${esc(t)}</li>`).join("")}</ol>`, { title: "Agenda", eyebrow: `Board of Directors · ${f.period.label}`, takeaway: n.headline }),
    page(3, "kpis", `<div class="tiles">${fig.tiles.map(tileHtml).join("")}</div><p class="summary">${esc(n.summary)}</p>`),
    page(4, "revenue", `<div class="two"><div class="chart"><h3>Recurring revenue a month, by segment</h3><div class="donutwrap">${svgDonut(segs, { size: 210 })}<ul class="legend">${segs.map((x) => `<li><i style="background:${hex(x.color)}"></i>${esc(x.label)}<b>${esc(qarShort(x.value))}</b><span>${pct(x.value / (f.revenue.groupQar || 1), 1)}</span></li>`).join("")}</ul></div></div><div class="chart"><h3>Domestic recurring revenue, last 12 months (QAR million)</h3>${svgColumns(months.map((m) => m.label), mrc, { min: Math.floor(Math.min(...mrc) * 0.995 * 10) / 10 })}<div class="tiles three">${[{ label: "Group recurring revenue", value: qarShort(f.revenue.groupQar), note: "a month, QNBN and GBI", tone: "ai" }, { label: "Set-up charges · month", value: qarShort(f.revenue.thisMonth.nrc), note: "new connections", tone: "info" }, { label: "Service credits · month", value: qarShort(f.revenue.thisMonth.credits), note: "late repairs", tone: f.revenue.thisMonth.credits ? "warn" : "ok" }].map(tileHtml).join("")}</div>${f.revenue.intraGroupQar ? `<p class="fine">QNBN's services to GBI (${esc(qarShort(f.revenue.intraGroupQar))} a month) are intra-group and left out of the group total. GBI's figures are demonstration data.</p>` : ""}</div></div>`),
    page(5, "network", `<div class="two"><div class="chart"><h3>Quality of service, quarter to date (%)</h3>${svgClustered([`R5 supply · ${SLA.supplyWorkingDays} working days`, `R6 repair · ${SLA.frtWorkingHours} working hours`, `R6 repair · ${SLA.frtWorkingHours2} working hours`], [{ name: "CRA target", color: "C9C2D4", values: [net.r5.target, net.r6.target, net.r6.target2].map((v) => round(v * 100, 1)) }, { name: "QNBN this quarter", color: C.magenta, values: [net.r5.value, net.r6.value, net.r6.value2].map((v) => (v === null ? null : round(v * 100, 1))) }])}</div><div class="chart"><h3>Availability, day by day (last 30 days, %)</h3>${svgLine(net.daily.map((d) => dayShort(`${d.date}T12:00:00+03:00`)), av, { min: avMin, max: 100 })}</div></div><div class="tiles four small">${[{ label: "Availability · 30 days", value: `${net.availability30.toFixed(3)}%`, note: `${net.availabilityQuarter}% this quarter`, tone: net.availability30 >= 99.9 ? "ok" : "warn" }, { label: "Faults · 30 days", value: num(net.faults30), note: net.mttrH ? `mean repair ${net.mttrH} h` : "", tone: "info" }, { label: "Late repairs · quarter", value: num(net.breachesQuarter), note: `${qarShort(net.creditsQuarterQar)} credited`, tone: net.breachesQuarter ? "warn" : "ok" }, { label: "Late supply · quarter", value: `${net.r5.late} of ${net.r5.orders}`, note: "orders to ready buildings", tone: net.r5.late ? "warn" : "ok" }].map(tileHtml).join("")}</div>`),
    page(6, "incidents", `${incidentsHtml}<p class="fine">Fault causes over 90 days: ${esc(f.network.causes.map((c) => `${c.cause} ${c.count}`).join(" · "))}</p>`),
    page(7, "customers", `<div class="two narrow"><div class="chart"><h3>Health of ${f.customers.total} clients</h3><div class="donutwrap">${svgDonut([{ label: "Healthy", value: b.Healthy ?? 0, color: C.ok }, { label: "Watch", value: b.Watch ?? 0, color: C.warn }, { label: "At risk", value: b["At risk"] ?? 0, color: C.bad }], { size: 200 })}<ul class="legend">${[["Healthy", C.ok], ["Watch", C.warn], ["At risk", C.bad]].map(([l, c]) => `<li><i style="background:${hex(c)}"></i>${l}<b>${b[l] ?? 0}</b></li>`).join("")}</ul></div><dl class="stats"><dt>Complaints this month</dt><dd>${num(f.customers.complaints)}</dd><dt>Open</dt><dd>${num(f.customers.complaintsOpen)}</dd><dt>Acknowledged in 1 working day</dt><dd>${pct(f.customers.ackWithin1Day, 0)}</dd><dt>Satisfaction (closed)</dt><dd>${f.customers.csat ? `${f.customers.csat} / 5` : "n/a"}</dd></dl></div><div>${f.customers.top.length ? tableHtml([["Client"], ["Score", "c"], ["Band"], ["Why"], ["Owner"], ["A month", "r"]], f.customers.top.map((x) => [[x.name, "b"], [String(x.score), `c nw ${x.band === "At risk" ? "bad" : "warn"}`], [x.band, `nw ${x.band === "At risk" ? "bad" : "warn"}`], [x.reason], [x.owner ?? "Key account manager", "nw"], [x.mrcQar ? qarShort(x.mrcQar) : "–", "r nw"]])) : `<p class="big ok">Every client is healthy this month.</p>`}<p class="fine">Scores: ${esc(f.customers.source)}.</p></div></div>`),
    page(8, "assurance", `<div class="tiles four">${[{ label: "Outstanding", value: qarShort(f.assurance.billing.outstandingQar), note: `${qarShort(f.assurance.billing.collected30Qar)} collected in 30 days`, tone: "info" }, { label: "Overdue", value: qarShort(f.assurance.billing.overdueQar), note: "past the 30-day terms", tone: f.assurance.billing.overdueQar > 5_000_000 ? "warn" : "ok" }, { label: "Days sales outstanding", value: `${f.assurance.billing.dsoDays ?? "n/a"} days`, note: "billed over 90 days", tone: f.assurance.billing.dsoDays > 45 ? "warn" : "ok" }, { label: "Billing disputes", value: num(f.assurance.billing.disputesOpen), note: `${qarShort(f.assurance.billing.disputedQar)} disputed`, tone: f.assurance.billing.disputesOpen ? "warn" : "ok" }].map(tileHtml).join("")}</div>${tableHtml([["Area"], ["Finding"], ["Value", "r"], ["Next step"]], f.assurance.findings.map((x) => [[x.area, "b"], [x.finding], [x.valueQar === null || x.valueQar === undefined ? "–" : qarShort(x.valueQar), "r"], [x.action]]))}<p class="fine">Source: ${esc(f.assurance.source)}.</p>`),
    page(9, "international", `<div class="two wide"><div class="chart"><h3>Utilisation of lit capacity by segment (%)</h3><ul class="hbars">${intlSegs.map((x) => `<li><span class="hl">${esc(segmentLabel(x))}</span><span class="track"><i style="width:${Math.round(x.utilisation * 100)}%;background:${hex(x.utilisation >= 0.85 ? C.red : C.purple)}"></i></span><b>${pct(x.utilisation, 0)}</b></li>`).join("")}</ul><p class="fine">${esc(f.international.demo ?? "")}</p></div><div class="tiles one">${[{ label: "Lit out of Qatar", value: `${f.international.exit.litTbps} Tbps`, note: `${pct(f.international.exit.utilisation, 0)} in use · Gulf Ring, north trunk, Abu Samra`, tone: f.international.exit.utilisation >= 0.85 ? "warn" : "info" }, { label: "International revenue", value: qarShort(f.international.monthlyQar), note: `a month · ${f.international.circuits} itemised circuits plus carriers' capacity`, tone: "ai" }, f.international.fault ? { label: `Subsea fault · ${f.international.fault.segment}`, value: `${f.international.fault.impact.gbps.waiting}G waiting`, note: `${f.international.fault.kindLabel}; repair in ${f.international.fault.etaDays} days`, tone: "bad" } : { label: "Subsea faults", value: "None", note: "every segment in service", tone: "ok" }, { label: "North Express Route", value: "In service", note: "commissioned 9 Nov 2026 · East–West via Iraq", tone: "ok" }].map(tileHtml).join("")}</div></div>`),
    page(10, "programmes", `<table class="prog"><thead><tr><th>Programme</th><th>Sponsor</th><th>Status</th><th>Progress</th><th>Next milestone · due</th></tr></thead><tbody>${f.programmes.rows.slice(0, 7).map((p) => `<tr><td class="b">${esc(p.name)}</td><td>${esc(p.sponsor)}</td><td><span class="pill" style="background:${hex(toneOfStatus(p.status))}">${esc(p.status)}</span></td><td><span class="track"><i style="width:${Math.round((p.progress ?? 0) * 100)}%;background:${hex(toneOfStatus(p.status))}"></i></span> ${p.progress === null ? "–" : `${Math.round(p.progress * 100)}%`}</td><td>${esc(p.milestone)}<div class="due">${esc(p.due)}</div></td></tr>`).join("")}</tbody></table><p class="fine">Source: ${esc(f.programmes.source)}.</p>`),
    page(11, "decisions", `<div class="two even"><div><div class="eyebrow">Risks</div><ul class="risks">${f.risks.slice(0, 5).map((r, k) => `<li style="border-color:${hex(RIBBON[(k + 2) % RIBBON.length])}"><b>${esc(r.title)}</b><span>${esc(r.detail.replace(/\.?$/, "."))} Owner: ${esc(r.owner)}.</span></li>`).join("")}</ul></div><div class="decide"><div class="eyebrow y">Decisions for the board</div>${f.decisions.length ? `<ol>${f.decisions.slice(0, 4).map((d, k) => `<li><span class="dot" style="background:${hex(RIBBON[(k + 3) % RIBBON.length])}">${k + 1}</span><b>${esc(d.title)}</b><span>${esc(d.ask)}. ${esc(d.value)}.</span></li>`).join("")}</ol>` : "<p>No decision is needed from the board this month.</p>"}</div></div>`),
    page(12, "appendix", `<div class="two even"><dl class="defs"><dt>R5 supply time</dt><dd>Connections to a ready-for-service building supplied within ${SLA.supplyWorkingDays} working days (${percentText(SLA.supplyTarget)}) and within a further ${SLA.supplyWorkingDays2 - SLA.supplyWorkingDays} (${percentText(SLA.supplyTarget2)}). Working days are ${esc(workingWeek())}.</dd><dt>R6 fault repair time</dt><dd>Faults repaired in under ${SLA.frtWorkingHours} working hours (${percentText(SLA.frtTarget)}) and ${SLA.frtWorkingHours2} (${percentText(SLA.frtTarget2)}). Service credits: ${creditBands().shares} of the connection's monthly charge when repair is up to ${creditBands().hours} hours late.</dd><dt>Availability</dt><dd>One minus outage minutes over service minutes, faults on the client's side left out.</dd><dt>Client health</dt><dd>100 less points for open P1 faults, open faults and complaints, overdue money and availability under 99.9%: 80 and over healthy, 60 to 79 to watch, under 60 at risk.</dd><dt>International (GBI)</dt><dd>Landing places, systems and milestones are public record (TeleGeography, Submarine Networks, GBI, Nokia); capacities, circuits and revenue are demonstration data.</dd></dl><div><div class="eyebrow">Sources</div><ul class="sources">${f.sources.map((x) => `<li><b>${esc(x.name)}:</b> ${esc(x.detail)}</li>`).join("")}</ul><p class="meta">${esc(meta.id)} · ${total} slides · ${n.source === "ai" ? `AI narrative (${esc(n.model ?? "")})` : "rules narrative"}</p></div></div>`, { takeaway: `Prepared on ${f.period.asOf} (Doha) for ${f.period.label}, month to date. Every figure is QNBN's own.` }),
  ];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>QNBN Group · Monthly board pack · ${esc(f.period.label)} · ${esc(meta.id)}</title>
<style>
@page{size:13.333in 7.5in;margin:0}
*{box-sizing:border-box}
body{margin:0;background:#ece8f1;font-family:"Segoe UI",system-ui,-apple-system,sans-serif;color:#1f1a2b;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.toolbar{position:sticky;top:0;z-index:2;display:flex;gap:10px;align-items:center;justify-content:center;padding:10px;background:#4e2a5e;color:#fff;font-size:14px}
.toolbar a,.toolbar button{font:inherit;color:#4e2a5e;background:#fff;border:0;border-radius:8px;padding:7px 14px;text-decoration:none;cursor:pointer;font-weight:600}
.slide{width:1280px;height:720px;margin:24px auto;background:#fff;position:relative;overflow:hidden;box-shadow:0 10px 32px rgba(48,22,72,.18);break-after:page;page-break-after:always}
.sh{display:flex;justify-content:space-between;align-items:flex-start;padding:32px 58px 0}
.sh h2{margin:4px 0 0;font-size:34px;font-weight:600;color:#4e2a5e;letter-spacing:-.01em}
.logo{width:92px;height:auto}
.eyebrow{font-size:13px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:#b3176f}
.eyebrow.y{color:#f8b92b}
.take{margin:10px 0 0;font-size:17px;line-height:1.4;color:#524c61;max-width:1080px}
.sb{padding:18px 58px 0}
.sf{position:absolute;left:58px;right:58px;bottom:22px;display:flex;justify-content:space-between;font-size:12px;color:#8a8499}
.ribbon{position:absolute;left:0;right:0;bottom:0;height:8px;display:flex}.ribbon i{flex:1}
.tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:22px}
.tiles.three{grid-template-columns:repeat(3,1fr);gap:16px;margin-top:10px}.tiles.one{grid-template-columns:1fr;gap:12px}.tiles.four.small .tile{padding:12px 16px}.tiles.four.small .tv{font-size:22px}
.tile{position:relative;background:#f6f3f9;border-radius:6px;padding:16px 18px 14px 24px}
.tile::before{content:"";position:absolute;left:0;top:0;bottom:0;width:7px;border-radius:6px 0 0 6px;background:#6c2c8e}
.t-ok::before{background:#1e8e5a}.t-warn::before{background:#c77700}.t-bad::before{background:#c62c4a}.t-ai::before{background:#b3176f}
.tl{font-size:14px;color:#524c61}.tv{font-size:32px;font-weight:600;color:#4e2a5e;margin-top:4px}.tn{font-size:13px;color:#8a8499;margin-top:4px}
.summary{font-size:16px;line-height:1.5;margin:22px 0 0}
.two{display:grid;grid-template-columns:1fr 1.15fr;gap:34px}.two.narrow{grid-template-columns:.75fr 1.6fr}.two.wide{grid-template-columns:1.4fr 1fr}.two.even{grid-template-columns:1fr 1fr}
.chart h3{margin:0 0 8px;font-size:14px;font-weight:600;color:#524c61}
.donutwrap{display:flex;gap:18px;align-items:center}
.legend{list-style:none;margin:0;padding:0;font-size:13px;flex:1}.legend li{display:grid;grid-template-columns:14px 1fr auto auto;gap:8px;align-items:center;padding:5px 0;border-bottom:1px solid #e7e3ee}.legend i{width:12px;height:12px;border-radius:3px}.legend span{color:#8a8499;min-width:44px;text-align:right}
svg .ax{font-size:11px;fill:#8a8499}svg .vl{font-size:11px;fill:#1f1a2b;font-weight:600}svg .gl{stroke:#e7e3ee}
table{width:100%;border-collapse:collapse;font-size:13px}th{background:#4e2a5e;color:#fff;text-align:left;font-weight:600;padding:8px 10px}td{padding:8px 10px;border-bottom:1px solid #e7e3ee;vertical-align:top}tbody tr:nth-child(odd){background:#f6f3f9}
td.r,th.r{text-align:right}td.c,th.c{text-align:center}td.b{font-weight:600;color:#4e2a5e}td.mono{font-family:Consolas,monospace;font-size:12px}td.ok{color:#1e8e5a;font-weight:600}td.warn{color:#c77700;font-weight:600}td.bad{color:#c62c4a;font-weight:600}
.fine{font-size:12px;color:#8a8499;margin:12px 0 0}.big{font-size:22px;font-weight:600}.big.ok{color:#1e8e5a}
.eyebrow.gap{margin:22px 0 10px}.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}.card{background:#f6f3f9;border-top:5px solid;border-radius:4px;padding:12px 16px}.card b{display:block;color:#4e2a5e;font-size:14px;margin-bottom:4px}.card span{font-size:13px;color:#524c61;line-height:1.45}.card.total{background:#4e2a5e;border-top-color:#f8b92b}.card.total b{color:#f8b92b}.card.total span{color:#fff}
td.nw,th.nw{white-space:nowrap}.tiles.three .tile{padding:12px 14px 12px 20px}.tiles.three .tv{font-size:24px}.tiles.one .tile{padding:12px 18px 10px 24px}.tiles.one .tv{font-size:28px}.prog td:nth-child(4){white-space:nowrap}.prog .track{width:90px}
.stats{display:grid;grid-template-columns:1fr auto;gap:6px 12px;font-size:13px;margin:16px 0 0}.stats dt{color:#524c61}.stats dd{margin:0;font-weight:600;color:#4e2a5e;text-align:right}
.hbars{list-style:none;margin:0;padding:0}.hbars li{display:grid;grid-template-columns:230px 1fr 48px;gap:10px;align-items:center;font-size:12.5px;padding:3px 0}.hbars .hl{color:#524c61;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.hbars b{text-align:right;color:#4e2a5e}
.track{display:inline-block;width:100%;max-width:160px;height:9px;background:#e7e3ee;border-radius:5px;overflow:hidden;vertical-align:middle}.hbars .track{max-width:none}.track i{display:block;height:100%;border-radius:5px}
.prog td{vertical-align:middle}.pill{display:inline-block;color:#fff;font-size:12px;font-weight:600;border-radius:999px;padding:3px 12px}.due{font-size:12px;color:#8a8499}
.agenda{list-style:none;margin:10px 0 0;padding:0;display:grid;grid-template-columns:1fr 1fr;grid-auto-flow:column;grid-template-rows:repeat(5,auto);gap:16px 60px}.agenda li{display:flex;align-items:center;gap:16px;font-size:21px;font-weight:600;color:#4e2a5e}
.dot{display:inline-grid;place-items:center;flex:none;width:40px;height:40px;border-radius:50%;color:#fff;font-size:17px;font-weight:700}
.risks{list-style:none;margin:10px 0 0;padding:0}.risks li{border-left:5px solid;padding:4px 0 4px 14px;margin:0 0 12px}.risks b{display:block;color:#4e2a5e;font-size:15px}.risks span{font-size:13px;color:#524c61}
.decide{background:#4e2a5e;color:#fff;border-radius:6px;padding:18px 22px}.decide ol{list-style:none;margin:12px 0 0;padding:0}.decide li{display:grid;grid-template-columns:40px 1fr;gap:4px 12px;margin:0 0 14px}.decide li .dot{grid-row:span 2;width:32px;height:32px;font-size:14px}.decide b{font-size:15px}.decide li span:last-child{font-size:13px;color:#e8dff0}
.defs{margin:0;display:grid;grid-template-columns:170px 1fr;gap:10px 16px;font-size:13px}.defs dt{font-weight:600;color:#4e2a5e}.defs dd{margin:0;color:#524c61;line-height:1.45}
.sources{margin:10px 0 0;padding-left:18px;font-size:13px;color:#524c61;line-height:1.5}.meta{font-weight:600;margin-top:16px}
.cover{display:grid;grid-template-columns:1fr 435px}.cover .cl{padding:84px 0 0 86px}.biglogo{width:300px;height:auto}.cover h1{font-size:52px;margin:24px 0 6px;color:#4e2a5e;font-weight:600;letter-spacing:-.015em}
.cover .sub{font-size:24px;color:#b3176f}.cover .who{font-size:18px;font-weight:600;margin-top:16px}.cover .prep{font-size:14px;color:#8a8499;max-width:640px}.cover .src{position:absolute;left:86px;bottom:24px;font-size:12px;color:#8a8499}
.cover .cr{background:#4e2a5e;color:#fff;padding:78px 40px 0;height:712px}.cover .hl{font-size:25px;font-weight:600;line-height:1.3;margin-top:10px}.cover ul{margin:24px 0 0;padding-left:18px;font-size:15px;line-height:1.5;color:#ede6f3}.cover li{margin-bottom:10px}
@media print{body{background:#fff}.toolbar{display:none}.slide{margin:0;box-shadow:none}}
@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto}}
</style></head><body>
<div class="toolbar" role="toolbar" aria-label="Board pack"><span>${esc(meta.id)} · ${esc(f.period.label)} · ${total} slides</span><button type="button" onclick="window.print()">Print or save as PDF</button><a href="/api/noc/boardpack/${esc(meta.id)}/pptx">Download PowerPoint</a></div>
${slides.join("\n")}
</body></html>`;
}
// ---------- preparing, keeping and sending packs ----------
const nextId = (month) => {
  const taken = state.packs.filter((p) => p.month === month).map((p) => Number(p.id.slice(-2)));
  return `BP-${month}-${String((taken.length ? Math.max(...taken) : 0) + 1).padStart(2, "0")}`;
};
const step = (i) => {
  if (!building) return;
  building.step = i;
  events.emit("change");
};

/** The headline figures kept with a pack (what the console, the AI and the email show without opening the files). */
function headlinesOf(f, n) {
  return {
    headline: n.headline,
    summary: n.summary,
    highlights: n.highlights,
    concerns: n.concerns,
    kpis: figures(f, n).tiles.map(({ label, value, note, tone }) => ({ label, value, note, tone })),
    decisions: f.decisions.map((d) => d.title),
    risks: f.risks.map((r) => r.title),
    revenue: { groupQar: f.revenue.groupQar, mrcQar: f.kpis.mrcQar, internationalQar: f.kpis.internationalQar, segments: f.revenue.segments },
    network: { availability30: f.kpis.availability30, r5: f.network.r5.value, r5Target: f.network.r5.target, r6: f.network.r6.value, r6Target: f.network.r6.target },
    incidents: f.incidents.map((i) => ({ id: i.id, title: i.title, hours: i.hours, rfo: i.rfoSent ? "sent" : i.open ? "restoring" : "due" })),
  };
}

/**
 * Prepares the monthly board pack: reads the month's facts (or takes `facts`), has the narrative written, builds the
 * PowerPoint and the print version, files them and returns the pack's record. `ai: false` writes the narrative by rules.
 */
export async function prepare({ by = null, now = Date.now(), facts = null, ai = true } = {}) {
  if (building) throw failure(`The board pack ${building.id} is being prepared: it is ready in a moment`, 409);
  const month = dohaDay(now).slice(0, 7);
  const id = nextId(month);
  building = { id, by: clip(by, 80) || null, startedAt: new Date(now).toISOString(), step: 0 };
  events.emit("change");
  try {
    const f = facts ?? (await collectFacts({ now }));
    step(1);
    const n = await writeNarrative(f, { ai });
    step(2);
    const meta = { id };
    const pptx = await buildPptx(f, n, meta);
    step(3);
    const html = renderHtml(f, n, meta);
    step(4);
    await fs.mkdir(packDir(), { recursive: true });
    await fs.writeFile(path.join(packDir(), `${id}.pptx`), pptx);
    await fs.writeFile(path.join(packDir(), `${id}.html`), html, "utf8");
    await fs.writeFile(path.join(packDir(), `${id}.json`), JSON.stringify({ facts: f, narrative: n }), "utf8");
    const pack = {
      id,
      month,
      label: f.period.label,
      period: f.period,
      createdAt: new Date(now).toISOString(),
      clock: hotelClock.hhmm(),
      by: building.by,
      status: "ready",
      slides: SLIDES.map(({ n: no, key, title, kind }) => ({ n: no, key, title, kind, note: key === "title" ? n.headline : key === "agenda" ? null : (n.slides[key] ?? null) })),
      narrative: { source: n.source, model: n.model },
      ...headlinesOf(f, n),
      files: { pptx: { name: `QNBN board pack ${f.period.label} (${id}).pptx`, bytes: pptx.length }, html: { bytes: Buffer.byteLength(html) } },
      sent: [],
    };
    state.packs = [pack, ...state.packs.filter((p) => p.id !== id)].slice(0, MAX_PACKS);
    await save();
    console.log(`[noc] board pack ${id} prepared (${n.source} narrative, ${Math.round(pptx.length / 1024)} KB)`);
    return pack;
  } finally {
    building = null;
    events.emit("change");
  }
}

/** A pack's PowerPoint, as the route sends it. */
export async function pptxFile(id) {
  const pack = SAFE_ID.test(String(id)) ? get(id) : null;
  if (!pack) throw failure("No board pack with that ID", 404);
  const buffer = await fs.readFile(path.join(packDir(), `${pack.id}.pptx`)).catch(() => null);
  if (!buffer) throw failure("The pack's PowerPoint is no longer on file: prepare the pack again", 404);
  return { buffer, filename: pack.files?.pptx?.name ?? `${pack.id}.pptx`, contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
}

/** A pack's print version. */
export async function htmlFile(id) {
  const pack = SAFE_ID.test(String(id)) ? get(id) : null;
  if (!pack) throw failure("No board pack with that ID", 404);
  const html = await fs.readFile(path.join(packDir(), `${pack.id}.html`), "utf8").catch(() => null);
  if (!html) throw failure("The pack's print version is no longer on file: prepare the pack again", 404);
  return html;
}

/** Where the console is reached from an email: the hosted app's address, or this machine. */
export const publicBase = () => (config.publicHost ? `https://${config.publicHost}` : `http://localhost:${config.port}`);

/** The CEO's office as the mailer addresses it (its mailbox in Admin › Organisation, read when the pack goes; otherwise the demo inbox). */
const ceoOffice = () => {
  const real = config.organisation?.ceoOfficeEmail?.trim() || null;
  return { key: "c_ceo_office", name: "Office of the CEO", role: "Office of Eng. Ahmad Mohamed Al-Kuwari, Chief Executive Officer, QNBN Group", email: real ?? "ceo.office@qnbn.example", realEmail: real };
};

// What the email to the CEO's office says (Admin › Messages); the key figures and the decisions are listed as they are.
const PACK_VARS = {
  period: ["The month the pack covers", "November 2026"],
  id: ["The pack's reference", "BP-2611-AB12"],
  slides: ["How many slides it has", "12"],
  prepared: ["The day it was prepared", "26 Nov 2026"],
  headline: ["The pack's headline", "Revenue up 4% on October"],
  summary: ["The pack's summary", "The network held 99.98% availability and every P1 met its SLA."],
  pptxUrl: ["The PowerPoint's download link", "https://console.example/api/noc/boardpack/BP-2611-AB12/pptx"],
  htmlUrl: ["The print version's link (saved as PDF from the browser)", "https://console.example/api/noc/boardpack/BP-2611-AB12/html"],
  source: ["Where the figures come from", SOURCE_LINE],
  narrative: ["Who wrote the narrative: “written by the AI model” or “written from the facts by rules”", "written by the AI model"],
};
export const boardPackMessages = defineMessages({
  id: "messages.boardpack",
  title: "Monthly board pack email",
  description: "The email that sends the monthly board pack to the CEO's office, with the links to its PowerPoint and its print version. The pack's key figures and the decisions for the board are listed after the opening.",
  editions: ["telecom"],
  fields: templates(PACK_VARS, [
    { key: "subject", label: "Subject", required: true, max: 300, default: "QNBN Group board pack · {{period}} ({{id}})" },
    { key: "heading", label: "Heading", required: true, max: 200, default: "The monthly board pack is ready" },
    { key: "subheading", label: "Under the heading", max: 200, default: "{{period}} · {{slides}} slides · prepared {{prepared}}" },
    { key: "intro", label: "Opening", help: "Before the key figures: each line is a paragraph", max: 1500, default: "{{headline}}.\n\n{{summary}}" },
    { key: "downloadTitle", label: "Downloads: title", max: 200, default: "Download the pack" },
    { key: "download", label: "Downloads", default: "PowerPoint: {{pptxUrl}} · Print version (save it as PDF from the browser): {{htmlUrl}}" },
    { key: "closing", label: "Closing", help: "The last paragraph", default: "{{source}}. Narrative {{narrative}}; programme statuses and cost estimates are demonstration figures." },
  ]),
});

/** The email to the CEO's office (the mailer sends no attachments: it links to the downloads). */
export function packEmail(pack, base = publicBase()) {
  const t = boardPackMessages.get();
  const pptxUrl = `${base}/api/noc/boardpack/${pack.id}/pptx`;
  const htmlUrl = `${base}/api/noc/boardpack/${pack.id}/html`;
  const vars = { period: pack.label, id: pack.id, slides: pack.slides.length, prepared: dayLabel(pack.createdAt), headline: pack.headline, summary: pack.summary, pptxUrl, htmlUrl, source: SOURCE_LINE, narrative: pack.narrative.source === "ai" ? "written by the AI model" : "written from the facts by rules" };
  const download = { title: line(t.downloadTitle, vars), text: fill(t.download, vars) };
  return {
    agentKey: "finance",
    to: ceoOffice(),
    kind: "board-pack",
    subject: line(t.subject, vars),
    heading: line(t.heading, vars),
    subheading: line(t.subheading, vars),
    blocks: [
      ...paragraphs(t.intro, vars),
      { type: "facts", rows: pack.kpis.slice(0, 8).map((k) => [k.label, `${k.value}${k.note ? ` (${k.note})` : ""}`]) },
      ...(pack.decisions.length ? [{ type: "list", title: "For the board's decision", items: pack.decisions }] : []),
      ...(download.title || download.text ? [{ type: "callout", tone: "info", ...download }] : []),
      ...paragraphs(t.closing, vars),
    ],
    links: { pptx: pptxUrl, html: htmlUrl },
  };
}

/**
 * Emails a pack to the CEO's office with links to its downloads. `send` is the mailer's send (the app's by default); when
 * no mailbox is set up the email is kept as a preview and the result says so.
 */
export async function sendPack(id, { by = null, send = null, now = Date.now() } = {}) {
  const pack = SAFE_ID.test(String(id)) ? get(id) : null;
  if (!pack) throw failure("No board pack with that ID", 404);
  const email = packEmail(pack);
  const { links, ...message } = email;
  let result;
  try {
    const mail = send ?? (async (m) => (await import("../mailer.js")).mailer.send(m));
    const record = await mail(message);
    result = { status: record?.status ?? "unknown", emailId: record?.id ?? null, deliveredTo: record?.deliveredTo ?? null, reason: record?.reason ?? null };
  } catch (error) {
    result = { status: "not_sent", emailId: null, deliveredTo: null, reason: clip(error.message, 160) };
  }
  const entry = { at: new Date(now).toISOString(), clock: hotelClock.hhmm(), by: clip(by, 80) || null, to: email.to.name, ...result };
  pack.sent = [entry, ...(pack.sent ?? [])].slice(0, 10);
  await save();
  events.emit("change");
  const said = { sent: `Sent to ${result.deliveredTo ?? email.to.name}`, queued: "In the outbox: it goes out when the sending limit allows", preview: `Kept as a preview: ${result.reason ?? "no sending mailbox is set up"}`, simulated: "Recorded, not sent", failed: `Not sent: ${result.reason ?? "the mail service refused it"}`, not_sent: `Not sent: ${result.reason}` }[result.status] ?? result.status;
  return { ...entry, message: said, subject: email.subject, links };
}

/** The console's view: the pack being built, the packs kept and, before the first, what a pack contains. */
export function overview() {
  const latest = state.packs[0] ?? null;
  return {
    building: progress(),
    latest,
    packs: state.packs.map(({ id, label, month, createdAt, clock, by, status, headline, narrative, files, sent }) => ({ id, label, month, createdAt, clock, by, status, headline, narrative, bytes: files?.pptx?.bytes ?? null, sent: sent?.[0] ?? null })),
    slides: SLIDES,
    steps: STEPS,
    source: SOURCE_LINE,
    ai: Boolean(config.chat.endpoint && config.chat.deployment),
  };
}
