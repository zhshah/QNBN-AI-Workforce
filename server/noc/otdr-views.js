// The AI's views of QNBN's fibre monitoring and acceptance tests (query_network's `otdr` and `acceptance`), so Ask and
// the AI Orchestrator answer from the RFTS's traces, a break's location and the acceptance tests themselves.
import { NETWORK } from "../network-twin.js";
import { barsOf, kpiTiles } from "../visuals.js";
import { ACCEPTANCE_RULE, acceptanceFor, acceptanceTests, cablesView, locateBreak, locatorMap, traceFor } from "./otdr.js";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : null);
const text = (ctx, value, max = 160) => (typeof ctx?.data === "function" ? ctx.data(value, max) : String(value ?? "").slice(0, max));
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const SEGMENTS = new Map(NETWORK.segments.map((s) => [s.id, s]));
const lower = (v) => String(v ?? "").toLowerCase().trim();

/** A cable by its ID or a part of its name ("LUS-WB-02", "Lusail Expressway"). */
function cableOf(value) {
  const q = lower(value);
  if (!q) return null;
  return SEGMENTS.get(q.toUpperCase()) ?? NETWORK.segments.find((s) => lower(s.name).includes(q)) ?? null;
}
/** One end of a cable from a site ID or name; null for the cable's own `from` end. */
function endOf(s, value) {
  const q = lower(value);
  if (!q) return null;
  const site = NETWORK.sites.find((x) => lower(x.id) === q || lower(x.name) === q) ?? NETWORK.sites.find((x) => lower(x.name).includes(q));
  return site && (site.id === s.from || site.id === s.to) ? site.id : null;
}

async function otdrView(args, ctx) {
  const s = cableOf(args.cable ?? args.id ?? args.search);
  if (!s) {
    if (args.cable || args.id) return { error: `No cable matches “${String(args.cable ?? args.id).slice(0, 40)}”: use a segment ID such as LUS-WB-02.` };
    const v = cablesView();
    const issues = v.cables.filter((c) => c.monitor !== "ok");
    const ref = ctx.cite({ label: "QNBN RFTS · fibre monitoring", title: `${plural(v.summary.cables, "cable")} monitored by ${v.summary.rtus} RTUs: ${v.summary.breaks} break${v.summary.breaks === 1 ? "" : "s"}, ${v.summary.degraded + v.summary.water} degrading`, detail: `${v.summary.monitoredFibres} monitored fibres · ${v.summary.fibreKm.toLocaleString("en-US")} fibre-km · ${v.summary.watch} on DAS watch` });
    const rows = (issues.length ? issues : v.cables.slice(0, 12)).map((c) => ({ Cable: c.id, Name: c.name, State: c.monitor, LengthKm: c.lengthKm, LossDb: c.lastTest.lossDb, DeltaDb: c.lastTest.deltaDb, LastTest: c.lastTest.result }));
    return {
      output: { ref, at: when(v.at), summary: v.summary, cablesWithIssues: issues.map((c) => ({ id: c.id, name: c.name, state: c.monitor, faultKm: c.faultKm, lastTest: c.lastTest.result, circuits: c.circuits, critical: c.critical })), healthy: v.summary.ok },
      rows: v.cables.length,
      visuals: [
        kpiTiles("Fibre monitoring (RFTS)", [
          { label: "Cables monitored", value: v.summary.cables, tone: "info", hint: `${v.summary.rtus} RTUs · ${v.summary.monitoredFibres} fibres` },
          { label: "Breaks", value: v.summary.breaks, tone: v.summary.breaks ? "bad" : "ok" },
          { label: "Degrading", value: v.summary.degraded + v.summary.water, tone: v.summary.degraded + v.summary.water ? "warn" : "ok" },
          { label: "DAS watch", value: v.summary.watch, tone: v.summary.watch ? "warn" : "ok" },
          { label: "Fibre-km monitored", value: v.summary.fibreKm, tone: "ai" },
        ]),
        table(issues.length ? "Cables with a fault or on watch" : "Cables monitored (all healthy)", rows),
      ].filter(Boolean),
      args: "all cables",
    };
  }
  const from = endOf(s, args.from);
  const t = traceFor(s.id, { wavelength: 1550, from });
  const t1310 = traceFor(s.id, { wavelength: 1310, from });
  const loc = locateBreak(s.id, { from });
  const ref = ctx.cite({ label: `QNBN RFTS · OTDR · ${s.id}`, title: `${s.id} · ${t.summary.slice(0, 110)}`, detail: `${t.acquisition.rtu} port ${t.acquisition.port} · ${t.acquisition.fibre} · ${t.acquisition.pulse} · tested ${when(t.acquisition.at)}` });
  const events = t.events.map((e) => ({ n: e.n, type: e.type, km: e.km, routeKm: e.routeKm, lossDb: e.lossDb, reflectanceDb: e.reflectanceDb, closure: e.closureId, manhole: e.manhole, changeDb: e.deltaDb, note: e.note ? text(ctx, e.note, 140) : null }));
  const location = loc
    ? {
        kind: loc.kind,
        opticalKmFrom: `${loc.opticalKm} km from ${loc.fromName}`,
        routeKm: loc.routeKm,
        mapping: loc.mapping.text,
        accuracyM: loc.accuracyM,
        fromBothEnds: { routeKm: loc.fromBothEnds.routeKm, accuracyM: loc.fromBothEnds.accuracyM },
        nearest: loc.nearest ? { closure: loc.nearest.closureId, manhole: loc.nearest.manhole, metres: loc.nearest.distanceM, side: loc.nearest.side } : null,
        point: loc.fromBothEnds.point,
        permitsNearby: loc.permitsNearby.map((p) => ({ id: p.id, holder: p.holder, metres: p.distanceM })),
        likelyCause: loc.likelyCause,
        lossDb: loc.lossDb,
        ratio1550to1310: loc.lossRatio1550to1310,
      }
    : null;
  return {
    output: {
      ref,
      cable: { id: s.id, name: s.name, tier: s.tier, fibres: s.fibres, from: t.fromName, to: t.toName, routeKm: t.routeKm, opticalKm: t.opticalKm, slackPct: t.slackPct, slackLoopsM: t.loopsM, state: t.status },
      trace1550: { summary: t.summary, lossDb: t.totalLossDb, referenceDb: t.referenceLossDb, changeDb: t.deltaDb, attenuationDbKm: t.attenuationDbKm },
      trace1310: { summary: t1310.summary, lossDb: t1310.totalLossDb, referenceDb: t1310.referenceLossDb, attenuationDbKm: t1310.attenuationDbKm },
      acquisition: { ...t.acquisition, at: when(t.acquisition.at), reference: when(t.reference.at) },
      events,
      location,
      watch: t.watch,
    },
    rows: events.length,
    visuals: [
      kpiTiles(`${s.id} · OTDR`, [
        { label: "Fibre length", value: t.opticalKm, format: "num2", unit: "km", tone: "info", hint: `route ${t.routeKm} km · slack ${t.slackPct}%` },
        { label: "Loss at 1550 nm", value: t.totalLossDb, format: "num2", unit: "dB", tone: t.fault ? "warn" : "ok", hint: t.referenceLossDb != null ? `reference ${t.referenceLossDb} dB` : null },
        { label: "Loss at 1310 nm", value: t1310.totalLossDb, format: "num2", unit: "dB", tone: t1310.fault ? "warn" : "ok" },
        { label: "Events", value: t.events.length, tone: "info", hint: `${t.events.filter((e) => e.type === "splice").length} splices` },
        loc ? { label: loc.kind === "break" ? "Break at (route)" : "Fault at (route)", value: loc.fromBothEnds.routeKm, format: "num2", unit: "km", tone: loc.kind === "break" ? "bad" : "warn", hint: `±${loc.fromBothEnds.accuracyM} m · ${loc.nearest?.manhole ?? ""}` } : { label: "State", value: t.status === "at_risk" ? "DAS watch" : "Healthy", tone: t.status === "at_risk" ? "warn" : "ok" },
      ]),
      loc ? locatorMap(loc) : null,
      table(`${s.id} · events at 1550 nm from ${t.fromName}`, events.map((e) => ({ Event: e.n, Type: e.type, Km: e.km, RouteKm: e.routeKm, LossDb: e.lossDb, ReflectanceDb: e.reflectanceDb, Closure: e.closure, Manhole: e.manhole }))),
    ].filter(Boolean),
    args: `${s.id}${from ? ` from ${from}` : ""}`,
  };
}

async function acceptanceView(args, ctx) {
  const key = String(args.id ?? args.search ?? "").trim();
  if (!key) {
    const r = await acceptanceTests({ limit: 15 });
    const ref = ctx.cite({ label: "QNBN field operations · OTDR acceptance", title: `${plural(r.tests.length, "acceptance test")} (newest first): ${r.tests.filter((t) => t.result === "pass").length} passed`, detail: `${plural(r.tasks.length, "re-splice task")} open · ${ACCEPTANCE_RULE.text.slice(0, 90)}…` });
    return {
      output: { ref, rule: ACCEPTANCE_RULE.text, tests: r.tests.map((t) => ({ id: t.id, order: t.orderId, link: t.link, result: t.result, attempt: t.attempt, at: when(t.at), marginDb: t.marginDb, failures: t.failures, task: t.task ? `${t.task.id} (${t.task.status})` : null, certificate: t.certificateUrl })), openTasks: r.tasks.map((t) => ({ id: t.id, order: t.orderId, closure: t.closureId, manhole: t.manhole, excessDb: t.excessDb, text: t.text })) },
      rows: r.tests.length,
      visuals: [table("OTDR acceptance tests", r.tests.map((t) => ({ Test: t.id, Order: t.orderId, Link: t.link, Result: t.result, Attempt: t.attempt, MarginDb: t.marginDb })))].filter(Boolean),
      args: "latest",
    };
  }
  const t = await acceptanceFor(key);
  if (!t) return { error: `No OTDR acceptance test for “${key.slice(0, 30)}” yet: run it from the order journey (Network planning → Order journey).` };
  const ref = ctx.cite({ label: `QNBN field operations · Acceptance ${t.id}`, title: `${t.id} · ${t.link.aName} ↔ ${t.link.bName}: ${t.result === "pass" ? "PASS" : "FAIL"}`, detail: [t.orderId, t.client, `attempt ${t.attempt}`, when(t.at), t.task ? `${t.task.id} ${t.task.status}` : null].filter(Boolean).join(" · ") });
  const totals = t.fibres.flatMap((f) => [1310, 1550].map((lambda) => ({ fibre: f.n, wavelength: lambda, abDb: f.totals[lambda].ab, baDb: f.totals[lambda].ba, averageDb: f.totals[lambda].avg, limitDb: f.totals[lambda].limitDb, marginDb: f.totals[lambda].marginDb, pass: f.totals[lambda].pass })));
  const worst = Math.min(...totals.map((x) => x.marginDb));
  return {
    output: {
      ref,
      test: { id: t.id, order: t.orderId, client: t.client, label: text(ctx, t.label, 140), at: when(t.at), attempt: t.attempt, result: t.result, link: `${t.link.aName} ↔ ${t.link.bName}`, cables: t.link.segments, fibreKm: t.link.opticalKm, connectors: t.link.connectors, fibres: t.fibres.length, certificate: t.certificateUrl },
      rule: ACCEPTANCE_RULE.text,
      totals,
      failures: t.failures.map((f) => ({ fibre: f.fibre, event: f.label, closure: f.closureId, manhole: f.manhole, lossDb1550: f.lossDb, lossDb1310: f.lossDb1310, limitDb: f.limitDb, excessDb: f.excessDb })),
      task: t.task ? { id: t.task.id, status: t.task.status, text: t.task.text, crew: t.task.crew, doneAt: when(t.task.doneAt) } : null,
      afterTask: t.afterTask,
    },
    rows: totals.length,
    visuals: [
      kpiTiles(`${t.id} · ${t.result === "pass" ? "accepted" : "not accepted"}`, [
        { label: "Result", value: t.result === "pass" ? "Pass" : "Fail", tone: t.result === "pass" ? "ok" : "bad", hint: `attempt ${t.attempt}` },
        { label: "Fibre length", value: t.link.opticalKm, format: "num2", unit: "km", tone: "info" },
        { label: "Worst margin", value: worst, format: "num2", unit: "dB", tone: worst > 1 ? "ok" : "warn", hint: "against 0.3 dB/connector + 0.7 dB/km" },
        { label: "Events failed", value: t.failures.length, tone: t.failures.length ? "bad" : "ok" },
        { label: "Fibres", value: t.fibres.length, tone: "info", hint: "both directions at 1310 and 1550 nm" },
      ]),
      barsOf("Link loss against the limit (dB)", totals.map((x) => [`F${x.fibre} ${x.wavelength} nm`, Math.max(x.abDb, x.baDb)]), { label: "Fibre", value: "LossDb", format: "num2", sort: false }),
      table("Link loss in both directions", totals.map((x) => ({ Fibre: x.fibre, Nm: x.wavelength, ABDb: x.abDb, BADb: x.baDb, AverageDb: x.averageDb, LimitDb: x.limitDb, MarginDb: x.marginDb, Pass: x.pass }))),
    ].filter(Boolean),
    args: t.id,
  };
}

export const views = {
  otdr: {
    describe: "otdr: QNBN's fibre monitoring (RFTS/OTDR): one cable's trace (cable = a segment ID like LUS-WB-02; from = the end it is measured from) with its optical length, loss at 1310 and 1550 nm against the as-built reference, the events (launch, a splice at every closure, bends, a break, the end) and a break's or degradation's location (route km, nearest manhole, accuracy, from both ends, dig permits nearby, likely cause); without a cable, every monitored cable with faults first",
    run: otdrView,
  },
  acceptance: {
    describe: "acceptance: OTDR acceptance tests of new links (id = a test AT-… or an order SO-…): both directions at 1310 and 1550 nm against QNBN's rule (under 0.3 dB per connector plus 0.7 dB/km; splices at most 0.10 dB, connectors 0.5 dB, return loss at least 35 dB), pass or fail, the re-splice task and the certificate; without an id, the latest tests and open re-splice tasks",
    run: acceptanceView,
  },
};
