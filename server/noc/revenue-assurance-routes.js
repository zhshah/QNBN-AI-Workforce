// Revenue assurance (server/noc/revenue-assurance.js) over HTTP: the findings, recovering one (Amira emails QNBN Finance
// the evidence), closing one, and the report to print. Its service keeps what is in recovery in
// data/noc-revenue-assurance.json and pushes every change to the consoles as noc.revenue-assurance.updated.
import { events, FINDING_TYPES, load, recover, reset, resolve, revenueAssurance, start } from "./revenue-assurance.js";
import { dashboards } from "../dashboards.js";

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : "–");

/** The revenue assurance report: a standalone page in QNBN's colours, to read or print to PDF. */
export function assuranceReport(r = revenueAssurance()) {
  const t = r.totals;
  const y = r.recoveredThisYear;
  const tone = { open: "#b45309", in_recovery: "#1d4ed8", recovered: "#047857", dismissed: "#64748b" };
  const types = r.byType
    .filter((x) => x.count)
    .map((x) => `<tr><td><b>${esc(x.label)}</b><div class="rule">${esc(x.rule)}</div></td><td>${esc(x.owner)}</td><td class="num">${x.count}</td><td class="num">${qar(x.amountQar)}</td><td class="num">${x.inRecovery}</td><td class="num">${x.recovered}</td></tr>`)
    .join("");
  const findings = r.findings
    .map(
      (f) => `<section class="finding">
  <header><span class="id">${esc(f.id)}</span><span class="type">${esc(f.typeLabel)}</span><span class="status" style="color:${tone[f.status]}">${esc(f.statusLabel)}</span><span class="amount">${qar(f.amountQar)}</span></header>
  <h3>${esc(f.title)}</h3>
  <p class="meta">${esc(f.clientName ?? "QNBN")} · owner ${esc(f.owner.team)} (${esc(f.owner.person)}) · ${esc(f.basis)}</p>
  <ul>${f.evidence.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>
  <p class="action"><b>Action:</b> ${esc(f.action)}${f.recovery?.by ? ` · in recovery since ${esc(when(f.recovery.at))} (${esc(f.recovery.by)})` : ""}</p>
</section>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>QNBN · Revenue assurance report</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { --navy: #0b1730; --blue: #1d4ed8; --ink: #0f172a; --ink2: #475569; --line: #e2e8f0; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 13px/1.5 "Segoe UI", Arial, sans-serif; color: var(--ink); background: #f4f6fa; }
  main { max-width: 1060px; margin: 24px auto; background: #fff; border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
  .band { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 28px; border-bottom: 3px solid var(--blue); }
  .band img { height: 42px; }
  .band .doc { text-align: right; color: var(--ink2); font-size: 12px; }
  .title { padding: 20px 28px 6px; }
  h1 { margin: 0; font-size: 24px; color: var(--navy); }
  h2 { margin: 26px 28px 10px; font-size: 15px; color: var(--navy); text-transform: uppercase; letter-spacing: .06em; }
  .sub { color: var(--ink2); margin: 4px 0 0; }
  .tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; padding: 16px 28px 4px; }
  .tile { border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; }
  .tile b { display: block; font-size: 20px; color: var(--navy); font-variant-numeric: tabular-nums; }
  .tile span { color: var(--ink2); font-size: 11px; text-transform: uppercase; letter-spacing: .06em; }
  table { width: calc(100% - 56px); margin: 0 28px; border-collapse: collapse; }
  th, td { padding: 8px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
  th { font-size: 11px; color: var(--ink2); text-transform: uppercase; letter-spacing: .06em; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .rule { color: var(--ink2); font-size: 11.5px; margin-top: 2px; }
  .finding { margin: 0 28px 14px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 10px; break-inside: avoid; }
  .finding header { display: flex; flex-wrap: wrap; gap: 10px; align-items: baseline; font-size: 11.5px; }
  .finding .id { font-family: Consolas, monospace; color: var(--blue); }
  .finding .type { color: var(--ink2); text-transform: uppercase; letter-spacing: .05em; }
  .finding .status { font-weight: 700; }
  .finding .amount { margin-left: auto; font-weight: 700; font-size: 14px; color: var(--navy); }
  .finding h3 { margin: 6px 0 2px; font-size: 14px; }
  .finding .meta { margin: 0 0 6px; color: var(--ink2); font-size: 12px; }
  .finding ul { margin: 0 0 6px; padding-left: 18px; }
  .finding .action { margin: 0; font-size: 12.5px; }
  footer { padding: 16px 28px 22px; color: var(--ink2); font-size: 11.5px; border-top: 1px solid var(--line); margin-top: 18px; }
  .print { position: fixed; right: 18px; bottom: 18px; padding: 10px 16px; border: 0; border-radius: 10px; background: var(--blue); color: #fff; font-weight: 600; cursor: pointer; }
  @media print { body { background: #fff; } main { margin: 0; border: 0; border-radius: 0; max-width: none; } .print { display: none; } h2 { break-after: avoid; } }
</style></head>
<body><main>
  <div class="band"><img src="/brand/qnbn-wordmark.png" alt="QNBN"><div class="doc">Revenue assurance · for the CEO and QNBN Finance<br>${esc(when(r.at))} (Doha)</div></div>
  <div class="title"><h1>Revenue assurance report</h1><p class="sub">What the network and the contracts say QNBN should earn, against what it billed, credited and claimed: ${t.findings} findings from QNBN's live records.</p></div>
  <div class="tiles">
    <div class="tile"><span>Found</span><b>${qar(t.foundQar)}</b>${t.findings} findings</div>
    <div class="tile"><span>Open</span><b>${qar(t.openQar)}</b>${t.open} findings</div>
    <div class="tile"><span>In recovery</span><b>${qar(t.inRecoveryQar)}</b>${t.inRecovery} findings</div>
    <div class="tile"><span>Recovered this year</span><b>${qar(y.totalQar)}</b>claims ${qar(y.claimsQar)} · late charges ${qar(y.lateChargesQar)}</div>
  </div>
  <h2>By type</h2>
  <table><thead><tr><th>Check</th><th>Owner</th><th class="num">Findings</th><th class="num">QAR</th><th class="num">In recovery</th><th class="num">Recovered</th></tr></thead><tbody>${types || `<tr><td colspan="6">Nothing found.</td></tr>`}</tbody></table>
  <h2>Findings</h2>
  ${findings || `<p style="margin:0 28px">No findings: billing, tariffs, credits, claims and renewals all reconcile with the records.</p>`}
  <footer>Checks: ${FINDING_TYPES.map((x) => esc(x.label)).join(" · ")}. Amounts: one-off findings at what is owed; findings that recur at 12 months of the monthly difference. Sources: QNBN's service inventory, invoices, trouble tickets, damage claims, dig permits and framework agreements, as Dynamics 365 and Microsoft Fabric hold them. Recovering a finding sends its evidence to QNBN Finance from Amira, the SLA &amp; commercial agent.</footer>
</main><button class="print" type="button" onclick="window.print()">Print or save as PDF</button></body></html>`;
}

export const routes = [
  {
    method: "GET",
    path: "/api/noc/revenue/assurance",
    permission: () => dashboards.permissionFor("executive"),
    label: "Revenue assurance: findings with their evidence, QAR and owner, and the totals found, in recovery and recovered",
    handler: () => revenueAssurance(),
  },
  {
    method: "GET",
    path: "/api/noc/revenue/assurance/report",
    html: true,
    permission: () => dashboards.permissionFor("executive"),
    label: "The revenue assurance report, to read or print",
    handler: () => assuranceReport(),
  },
  {
    method: "POST",
    path: "/api/noc/revenue/assurance/:findingId/recover",
    permission: "missions.start",
    label: "Recover a revenue assurance finding: it goes in recovery and Amira emails QNBN Finance the evidence",
    handler: async (req, ctx) => recover(String(req.params.findingId ?? "").slice(0, 40), { by: ctx?.by ?? null }),
  },
  {
    method: "POST",
    path: "/api/noc/revenue/assurance/:findingId/resolve",
    permission: "missions.manage",
    label: "Close a revenue assurance finding: recovered (with the amount finance confirmed) or dismissed",
    handler: async (req, ctx) => resolve(String(req.params.findingId ?? "").slice(0, 40), { by: ctx?.by ?? null, outcome: req.body?.outcome ?? "recovered", amountQar: req.body?.amountQar ?? null, note: typeof req.body?.note === "string" ? req.body.note : null }),
  },
];

export const service = { name: "revenue-assurance", load, start, reset, events };
