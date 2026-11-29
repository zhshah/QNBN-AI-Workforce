// The NOC, planning and executive features in Microsoft Fabric (NetworkOps): the new tables' schemas and timeline
// functions, their 90-day history through the NOC modules (shapes, counts, determinism and the modules' own rules), every
// row as a CSV line of its table, the reports' definitions and KQL, and the live rows the NOC services' changes and the
// daily snapshot produce. Nothing here reaches Fabric, Azure or the AI model; state files go to a scratch folder next to
// this file, removed at the end, and the network twin is only read.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
process.env.FABRIC_QUERY_URI = "";
const SCRATCH = path.join(import.meta.dirname, `.noc-fabric-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
process.env.NOC_DATA_DIR = SCRATCH;
process.env.QNBN_FILE = path.join(SCRATCH, "qnbn.json");
const cleanUp = () => fs.rmSync(SCRATCH, { recursive: true, force: true });
process.on("exit", cleanUp);
after(cleanUp);

const { NETWORK, networkAlong, networkRoute } = await import("../server/network-twin.js");
const { CLIENTS, DAY, H, QNBN_ANCHOR } = await import("../server/qnbn-data.js");
const { buildQnbnRecords } = await import("../server/qnbn-commercial.js");
const { csvLine, schemaOf, TIMELINE } = await import("../server/fabric-schema.js");
const T = await import("../server/fabric-telecom.js");
const N = await import("../server/fabric-telecom-noc.js");
const NH = await import("../server/fabric-telecom-noc-history.js");
const NF = await import("../server/fabric-telecom-noc-feed.js");
const { TELECOM_GROUPS, TELECOM_REPORTS } = await import("../server/fabric-reports-telecom.js");

const data = buildQnbnRecords({ net: NETWORK, route: networkRoute, along: networkAlong, anchor: QNBN_ANCHOR });
const modules = await N.nocModules();
const history = await NH.nocHistory({ data, net: NETWORK, modules });
const rows = history.rows;
const NOC = Object.keys(N.NOC_TABLES);
const DAYS = Math.round((data.end - data.start) / DAY);
const ms = (iso) => Date.parse(iso);
const dohaHour = (iso) => new Date(ms(iso) + 3 * H).getUTCHours();
const byKey = (list, key) => list.reduce((m, r) => m.set(r[key], [...(m.get(r[key]) ?? []), r]), new Map());

/** One CSV line (RFC 4180) into its fields. */
function parseCsv(line) {
  const out = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(field);
      field = "";
    } else field += c;
  }
  out.push(field);
  return out;
}
const VALID = {
  datetime: (v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v),
  int: (v) => /^-?\d+$/.test(v),
  real: (v) => v.trim() !== "" && Number.isFinite(Number(v)),
  bool: (v) => v === "true" || v === "false",
  dynamic: (v) => {
    try {
      JSON.parse(v);
      return true;
    } catch {
      return false;
    }
  },
  string: () => true,
};
/** A row's problems as a CSV line of its table: its fields, their count and their types. */
function csvProblems(table, row) {
  const def = schemaOf(table);
  const problems = [];
  const names = def.columns.map(([n]) => n);
  const extra = Object.keys(row).filter((k) => !names.includes(k));
  const missing = names.filter((n) => !(n in row));
  if (extra.length) problems.push(`extra keys ${extra.join(", ")}`);
  if (missing.length) problems.push(`missing ${missing.join(", ")}`);
  const fields = parseCsv(csvLine(table, row));
  if (fields.length !== def.columns.length) problems.push(`${fields.length} fields for ${def.columns.length} columns`);
  def.columns.forEach(([name, type], i) => {
    const v = fields[i] ?? "";
    if (v !== "" && !VALID[type](v)) problems.push(`${name} (${type}) = ${v.slice(0, 60)}`);
  });
  return problems;
}

test("schema: the NOC tables are NetworkOps tables with Kusto types, a Source column and timeline functions", () => {
  const TYPES = new Set(["datetime", "string", "int", "real", "bool", "dynamic"]);
  for (const name of NOC) {
    const def = N.NOC_TABLES[name];
    assert.equal(T.NETWORK_TABLES[name], def, `${name} in NetworkOps`);
    assert.equal(schemaOf(name), def, `${name} registered for the live stream`);
    assert.ok(def.doc.length > 80 && def.doc.length < 900 && !/[\r\n]/.test(def.doc), `${name} has a one-line docstring`);
    assert.equal(def.time, "Timestamp");
    assert.deepEqual(def.columns[0], ["Timestamp", "datetime"], `${name} starts with its time`);
    assert.deepEqual(def.columns.at(-1), ["Source", "string"], `${name} ends with Source`);
    assert.ok(!def.fixed, `${name} moves with the network's history`);
    const names = def.columns.map(([n]) => n);
    assert.equal(new Set(names).size, names.length, `${name} column names unique`);
    for (const [column, type] of def.columns) {
      assert.match(column, /^[A-Z][A-Za-z0-9]*$/, `${name}.${column} is a plain identifier`);
      assert.ok(TYPES.has(type), `${name}.${column}: ${type}`);
    }
  }
  const functions = Object.entries(N.NOC_TIMELINE);
  assert.equal(functions.length, NOC.length, "one timeline function per table");
  for (const [fn, table] of functions) {
    assert.equal(T.NETWORK_TIMELINE[fn], table, `${fn}() in NetworkOps' timeline`);
    assert.ok(!T.NETWORK_TABLES[fn] && !TIMELINE[fn], `${fn} is not also a table or a hotel function`);
    assert.match(fn, /^Net[A-Z]/);
  }
  assert.deepEqual(new Set(Object.values(N.NOC_TIMELINE)), new Set(NOC));
});

test("history: every NOC table has its 90 days from the generated records, and no module was missing", () => {
  assert.deepEqual(history.skipped, [], "every table generated");
  assert.deepEqual(history.errors, {}, "every NOC module loaded");
  assert.equal(DAYS, 90);
  const ner = Math.round((data.end - (Date.parse("2026-11-09T00:00:00Z") - 3 * H)) / DAY);
  const circuits = modules.resilience.auditAll({ model: modules.resilience.failureModel({ incidents: [] }) }).rows.length;
  assert.equal(rows.NetCableCapacity.length, NETWORK.segments.length * DAYS, "every cable every morning");
  assert.equal(rows.NetResilience.length, circuits * DAYS, "every audited circuit every morning");
  assert.equal(rows.NetClientHealth.length, CLIENTS.length * DAYS, "every client every morning");
  assert.equal(rows.NetIntlCapacity.length, (modules.international.INTERNATIONAL.SEGMENTS.length - 1) * DAYS + ner, "every GBI segment every morning, the North Express Route from its commissioning");
  assert.equal(rows.NetHandovers.length, DAYS * 2, "a handover at 07:00 and 19:00");
  assert.ok(rows.NetRestoreStages.length >= data.incidents.length * 10, "every major incident stage by stage");
  assert.ok(rows.NetRevenueAssurance.length > 40, `${rows.NetRevenueAssurance.length} revenue assurance events`);
  for (const name of NOC) {
    for (const r of rows[name]) {
      assert.equal(r.Source, "history");
      assert.ok(ms(r.Timestamp) >= data.start && ms(r.Timestamp) <= data.end, `${name} ${r.Timestamp} inside the history`);
    }
  }
  for (const name of N.NOC_DAILY) {
    const days = new Set(rows[name].map((r) => r.Timestamp));
    assert.ok(days.size === DAYS && [...days].every((t) => dohaHour(t) === N.SNAPSHOT_HOUR), `${name}: one 06:00 snapshot a day`);
  }
});

test("history: deterministic (the same rows on every run)", async () => {
  const again = await NH.nocHistory({ data, net: NETWORK, modules });
  for (const name of NOC) assert.equal(JSON.stringify(again.rows[name]), JSON.stringify(rows[name]), `${name} deterministic`);
});

test("csv: every history row is a valid line of its table (fields, count and types)", () => {
  for (const name of NOC) {
    let checked = 0;
    for (const r of rows[name]) {
      const problems = csvProblems(name, r);
      assert.deepEqual(problems, [], `${name} ${r.Timestamp}: ${problems.join("; ")}`);
      checked++;
    }
    assert.ok(checked > 0, `${name} rows checked`);
  }
  // A field with commas and quotes stays one field.
  const tricky = N.findingRow({ id: "RA-LP-QUOTE1", type: "late", typeLabel: "Late-payment charges not applied", direction: "leakage", client: "ACC-OOREDOO", title: 'QAR 1,200, "late" again', amountQar: 1200, owner: { team: "Credit control", person: "QNBN Finance" } }, "found", Date.now());
  assert.equal(parseCsv(csvLine("NetRevenueAssurance", tricky))[N.NOC_TABLES.NetRevenueAssurance.columns.findIndex(([n]) => n === "Title")], 'QAR 1,200, "late" again');
});

test("history: capacity follows the planning model's fibre budget, and the lit fibres end at the twin's", () => {
  const last = rows.NetCableCapacity.filter((r) => r.Timestamp === rows.NetCableCapacity.at(-1).Timestamp);
  const SEG = new Map(NETWORK.segments.map((s) => [s.id, s]));
  for (const r of rows.NetCableCapacity) {
    assert.equal(r.Committed, r.Lit + r.Reserved, `${r.Segment} committed = lit + reserved`);
    assert.equal(r.Reserved, r.ReservedOrders + r.ReservedPlans);
    assert.equal(r.Spare, Math.max(0, r.Fibres - r.Committed - r.Held), `${r.Segment} spare after the repair reserve`);
    assert.equal(r.Short, Math.max(0, r.Committed + r.Held - r.Fibres));
    assert.ok(Math.abs(r.UtilisationPct - (100 * r.Committed) / r.Fibres) < 0.01);
    assert.equal(r.Fibres, SEG.get(r.Segment).fibres);
    assert.ok(r.MonthsToExhaustion === null || r.MonthsToExhaustion >= 0);
    assert.equal(r.Hot, Boolean(r.Short || r.UtilisationPct >= 80 || (r.MonthsToExhaustion !== null && r.MonthsToExhaustion <= 12)), `${r.Segment} hot by the model's rule`);
  }
  for (const r of last) {
    const lit = modules.capacity.designLit(SEG.get(r.Segment));
    assert.ok(Math.abs(r.Lit - lit) <= Math.max(2, lit * 0.05), `${r.Segment}: ${r.Lit} lit on the last morning, the twin shows ${lit}`);
  }
  const cut = rows.NetCableCapacity.filter((r) => r.Status === "cut");
  assert.ok(cut.length >= 1 && cut.every((r) => data.incidents.some((i) => i.segment === r.Segment && i.openedAt <= ms(r.Timestamp) && i.restoredAt > ms(r.Timestamp))), "a cable is cut on a morning a major incident had it down");
});

test("history: the shared-route audit is the resilience module's, with the day's cuts", () => {
  const model = modules.resilience.failureModel({ incidents: data.incidents.map((i) => ({ openedAt: new Date(i.openedAt).toISOString(), durationH: i.durationH })), now: data.end });
  const audit = modules.resilience.auditAll({ model });
  const AUDIT = new Map(audit.rows.map((r) => [r.id, r]));
  for (const r of rows.NetResilience) {
    const a = AUDIT.get(r.CircuitId);
    assert.ok(a, r.CircuitId);
    assert.equal(r.Score, a.score);
    assert.equal(r.Criticality, a.criticality);
    assert.equal(r.Protected, Boolean(a.protection));
    assert.equal(r.SharedKind === "None", a.severity === 0, `${r.CircuitId} shared kind`);
  }
  const last = rows.NetResilience.slice(-audit.rows.length);
  assert.ok(last.every((r) => r.CutsPer100KmYear === model.cutsPer100KmYear && r.MttrHours === model.mttrHours), "the last morning's failure rates are the live model's");
  const hit = rows.NetResilience.filter((r) => r.Status !== "up");
  assert.ok(hit.length > 0, "cuts took circuits down or onto their diverse route");
  for (const r of hit) {
    const day = ms(r.Timestamp) - 6 * H;
    const cut = data.incidents.filter((i) => i.openedAt < day + DAY && i.restoredAt > day).map((i) => i.segment);
    assert.ok(AUDIT.get(r.CircuitId).primary.segments.some((id) => cut.includes(id)), `${r.CircuitId} ${r.Status} on a day its path was cut`);
  }
});

test("history: client health is the CEO's score on the records of each morning", () => {
  for (const r of rows.NetClientHealth) {
    assert.ok(Number.isInteger(r.Score) && r.Score >= 0 && r.Score <= 100, `${r.ClientId} score ${r.Score}`);
    assert.equal(r.Tier, r.Score >= 80 ? "healthy" : r.Score >= 60 ? "watch" : "at_risk", `${r.ClientId} tier`);
    assert.ok(Math.abs(r.RevenueAtRiskQar - (r.ArrQar * r.ExposurePct) / 100) <= Math.max(2, r.ArrQar * 0.0006), `${r.ClientId} revenue at risk`);
    assert.ok(Array.isArray(r.Drivers) && r.Drivers.every((d) => d.points > 0 && d.label));
    assert.equal(r.TopDriver, r.Drivers[0]?.label ?? "None");
  }
  const first = rows.NetClientHealth.slice(0, CLIENTS.length);
  const last = rows.NetClientHealth.slice(-CLIENTS.length);
  assert.equal(new Set(last.map((r) => r.ClientId)).size, CLIENTS.length);
  assert.ok(first.some((r) => r.Tier !== "healthy"), "the first morning's 90-day lookbacks are full (not everyone healthy)");
  assert.ok(last.some((r) => r.Tier === "at_risk") && last.reduce((s, r) => s + r.RevenueAtRiskQar, 0) > 0, "clients at risk and revenue at risk on the last morning");
});

test("history: international capacity ends at the GBI module's figures, the North Express Route from 9 November", () => {
  const view = modules.international.view({ twin: { downSegments: () => [] }, now: data.end });
  const last = rows.NetIntlCapacity.filter((r) => r.Timestamp === rows.NetIntlCapacity.at(-1).Timestamp);
  assert.equal(last.length, view.segments.length);
  for (const s of view.segments) {
    const r = last.find((x) => x.SegmentId === s.id);
    assert.ok(Math.abs(r.UtilisationPct - s.utilisation * 100) <= 0.15, `${s.id}: ${r.UtilisationPct}% against the module's ${s.utilisation * 100}%`);
    assert.equal(r.LitTbps, s.litTbps);
    assert.ok(r.PeakTrafficGbps <= r.ProvisionedGbps && r.PeakTrafficGbps > 0, `${s.id} peak traffic within what is provisioned`);
  }
  const ner = rows.NetIntlCapacity.filter((r) => r.SegmentId === "NER");
  assert.ok(ner.every((r) => ms(r.Timestamp) >= Date.parse("2026-11-08T21:00:00Z")), "no North Express Route before its commissioning");
  const s3 = rows.NetIntlCapacity.filter((r) => r.SegmentId === "S3");
  assert.ok(s3[0].ProvisionedGbps < s3.at(-1).ProvisionedGbps, "the north trunk carries more once the route to Europe over Iraq is in service");
  assert.ok(rows.NetIntlCapacity.some((r) => r.SegmentId === "T1" && r.Status === "down"), "the Abu Samra route is down the day its long-haul was cut");
});

test("history: each major incident's stages run in the war room's runbook order and add up to its duration", () => {
  const stages = byKey(rows.NetRestoreStages, "IncidentId");
  assert.equal(stages.size, data.incidents.length);
  for (const mi of data.incidents) {
    const list = stages.get(mi.id).sort((a, b) => a.Seq - b.Seq);
    const facts = modules.warRoom.factsFor({ id: mi.id, kind: "cut", target: mi.segment, at: new Date(mi.openedAt).toISOString() }, { mi: mi.id });
    const plan = modules.warRoom.planFor("cut", facts);
    assert.deepEqual(list.map((r) => r.Stage), plan.map((s) => s.key), `${mi.id} runbook order`);
    assert.deepEqual(list.map((r) => r.Seq), list.map((_, i) => i + 1));
    const work = list.filter((r) => !["detected", "rfo"].includes(r.Stage));
    assert.equal(Math.round(work.reduce((s, r) => s + r.Minutes, 0)), Math.round(mi.durationH * 60), `${mi.id} detection to restoration`);
    assert.equal(list[0].Minutes, 0);
    assert.equal(ms(list[0].EndedAt), mi.openedAt);
    assert.equal(ms(work.at(-1).EndedAt), mi.restoredAt, `${mi.id} restored when the records say`);
    for (let i = 1; i < list.length - 1; i++) assert.equal(list[i].StartedAt, list[i - 1].EndedAt, `${mi.id} ${list[i].Stage} starts as ${list[i - 1].Stage} ends`);
    for (const r of list) {
      assert.ok(r.Owner && r.StageLabel && r.Segment === mi.segment, `${mi.id} ${r.Stage} owner and cable`);
      assert.equal(r.Late, r.TargetMin != null && r.Minutes > r.TargetMin);
    }
    const restored = list.find((r) => r.Stage === "restored");
    assert.equal(restored.DueMet, mi.durationH * 60 <= 240, `${mi.id} P1 four hours`);
    const rfo = list.find((r) => r.Stage === "rfo");
    assert.ok(rfo && Math.abs(ms(rfo.EndedAt) - mi.rfoSentAt) < 1 && rfo.DueMet, `${mi.id} RFO within 5 working days`);
  }
});

test("history: shift handovers at 07:00 and 19:00 on the four-crew rota, acknowledged by the incoming manager", () => {
  const ids = rows.NetHandovers.map((r) => r.HandoverId);
  assert.equal(new Set(ids).size, ids.length, "one handover a slot");
  for (const r of rows.NetHandovers) {
    assert.match(r.HandoverId, /^HO-\d{6}-(07|19)00$/);
    assert.ok([7, 19].includes(dohaHour(r.SlotAt)), r.SlotAt);
    const s = modules.handover.slotAt(ms(r.SlotAt));
    assert.equal(r.IncomingManager, s.incoming.manager.name);
    assert.equal(r.OutgoingManager, s.outgoing.manager.name);
    assert.equal(r.IncomingShift, dohaHour(r.SlotAt) === 7 ? "Day shift" : "Night shift");
    if (r.AcknowledgedAt) {
      assert.equal(r.AcknowledgedBy, r.IncomingManager);
      assert.ok(r.AckMinutes > 0 && r.AckMinutes < 60, `${r.HandoverId} acknowledged in ${r.AckMinutes} min`);
      assert.equal(r.Event, "acknowledged");
    } else assert.equal(r.Event, "written");
    assert.ok(r.LateDeadlines <= r.Deadlines && r.Headline);
  }
  assert.ok(rows.NetHandovers.some((r) => r.Incidents > 0 && /still open/.test(r.Headline)), "a major incident handed over");
  assert.ok(new Set(rows.NetHandovers.map((r) => r.IncomingCrew)).size === 4, "all four crews take shifts");
});

test("history: revenue assurance findings are found, updated and cleared as the records change", () => {
  const events = byKey(rows.NetRevenueAssurance, "FindingId");
  const firstDay = rows.NetRevenueAssurance[0].Timestamp;
  for (const [id, list] of events) {
    assert.match(id, /^RA-(UB|CB|TF|SC|DC|RN|LP)-[0-9A-Z]{6}$/);
    assert.ok(["found", "checked"].includes(list[0].Event), `${id} begins found or checked`);
    for (const r of list) {
      assert.ok(["found", "checked", "updated", "cleared"].includes(r.Event));
      assert.ok(r.AmountQar >= 250, `${id} worth chasing`);
      if (r.Event === "checked") assert.equal(r.Timestamp, firstDay, "checked only on the first morning (it was there before)");
      if (r.Event === "cleared") assert.ok(r.Status === "cleared" && r.Outcome, `${id} cleared with its reason`);
    }
    const cleared = list.findIndex((r) => r.Event === "cleared");
    if (cleared >= 0) assert.ok(cleared > 0 && (list[cleared + 1] == null || list[cleared + 1].Event === "found"), `${id}: after it cleared, only found again`);
  }
  assert.ok(rows.NetRevenueAssurance.some((r) => r.Event === "found" && r.Timestamp !== firstDay), "findings appear during the period");
  assert.ok(new Set(rows.NetRevenueAssurance.map((r) => r.Type)).size >= 5, "most of the seven checks find something");
});

test("history: a missing NOC module leaves only its own tables empty, with the reason", async () => {
  const partial = await NH.nocHistory({ data, net: NETWORK, modules: { ...modules, capacity: null, resilience: null, health: null, assurance: null, international: null, warRoom: null } });
  assert.deepEqual(partial.skipped.map((s) => s.table).sort(), NOC.filter((t) => t !== "NetHandovers").sort());
  assert.ok(partial.skipped.every((s) => /server\/noc\/.+ is not available/.test(s.reason)));
  assert.equal(partial.rows.NetHandovers.length, rows.NetHandovers.length);
  assert.ok(NOC.filter((t) => t !== "NetHandovers").every((t) => partial.rows[t].length === 0));
  const broken = await NH.nocHistory({ data, net: NETWORK, modules: { ...modules, capacity: null, resilience: null, health: null, assurance: null, international: null, handover: { slotAt: () => null } } });
  assert.ok(broken.skipped.some((s) => s.table === "NetHandovers") && broken.rows.NetRestoreStages.length === rows.NetRestoreStages.length, "a module that throws is skipped like a missing one");
});

// ---------- the reports ----------
const NEW_REPORTS = ["restore-stages", "fibre-anomalies", "fibre-capacity", "shared-risk", "international", "client-health", "revenue-assurance", "handovers"];
const HEADER_NAMES = new Set(["_start", "_end", "_prevStart", "_dEnd", "_dStart", "_dPrev", "_grain"]);
const FUNCTIONS = new Set([...Object.keys(T.NETWORK_TIMELINE), "NetDayStart", "HistoryShift", "HotelDayStart"]);
const TYPES = new Set(["line", "area", "column", "combo", "stacked", "bar", "donut", "heatmap", "scorecard", "table"]);
const FORMATS = new Set(["qar", "qar2", "pct", "pct2", "csat", "num1", "num2", "minutes", "hours", "days", "duration", "ms", "x", "celsius", "int"]);
/** Unbalanced brackets or quotes in a query (strings skipped). */
function unbalanced(kql) {
  const stack = [];
  const pairs = { ")": "(", "]": "[", "}": "{" };
  for (let i = 0; i < kql.length; i++) {
    const c = kql[i];
    if (c === '"' || c === "'") {
      const end = kql.indexOf(c, i + 1);
      if (end < 0) return `an open ${c} at ${i}`;
      i = end;
    } else if ("([{".includes(c)) stack.push(c);
    else if (")]}".includes(c) && stack.pop() !== pairs[c]) return `a stray ${c} at ${i}`;
  }
  return stack.length ? `${stack.length} unclosed` : null;
}
const queriesOf = (r) => [r.kpis.kql, ...r.visuals.map((v) => v.kql)].filter(Boolean);

test("reports: the NOC, planning and executive reports are in the catalogue, complete and well formed", () => {
  const ids = TELECOM_REPORTS.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, "report IDs unique");
  for (const id of NEW_REPORTS) assert.ok(ids.includes(id), `${id} in the telecom reports`);
  const groups = new Set(TELECOM_GROUPS.map((g) => g.id));
  assert.ok(groups.has("planning"));
  for (const g of TELECOM_GROUPS) assert.ok(TELECOM_REPORTS.some((r) => r.group === g.id), `${g.id} has reports`);
  for (const r of TELECOM_REPORTS) {
    assert.ok(groups.has(r.group), `${r.id} group`);
    assert.ok(r.title && r.audience && r.summary?.length > 60 && r.icon, `${r.id} described`);
    assert.ok(r.kpis.tiles.length >= 4, `${r.id} tiles`);
    for (const t of r.kpis.tiles) {
      assert.match(r.kpis.kql, new RegExp(`\\b${t.key}\\s*=`), `${r.id}: the KPI query gives ${t.key}`);
      assert.ok(FORMATS.has(t.format), `${r.id} ${t.key} format ${t.format}`);
      assert.ok(["up", "down", "neutral"].includes(t.better), `${r.id} ${t.key} better`);
      if (t.sub) assert.match(r.kpis.kql, new RegExp(`\\b${t.sub}\\s*=`));
    }
    const vids = r.visuals.map((v) => v.id);
    assert.equal(new Set(vids).size, vids.length, `${r.id} visual IDs unique`);
    for (const v of r.visuals) {
      assert.ok(TYPES.has(v.type), `${r.id}/${v.id} type ${v.type}`);
      assert.ok(v.title && v.kql, `${r.id}/${v.id} titled, with its query`);
      for (const f of [v.format, ...Object.values(v.formats ?? {})].filter(Boolean)) assert.ok(FORMATS.has(f), `${r.id}/${v.id} format ${f}`);
      if (v.type === "table") continue;
      const fields = [v.x, ...(v.y ?? []), ...(v.bars ?? []), ...(v.lines ?? []), v.long?.series, v.long?.value].filter(Boolean);
      assert.ok(v.x && (v.y?.length || v.long || v.bars?.length), `${r.id}/${v.id} says what to draw`);
      for (const f of fields) assert.match(v.kql, new RegExp(`\\b${f}\\b`), `${r.id}/${v.id}: the query has ${f}`);
    }
  }
});

test("reports: their KQL calls only NetworkOps' functions and the period header, with balanced brackets and quotes", () => {
  for (const r of TELECOM_REPORTS) {
    for (const kql of queriesOf(r)) {
      assert.equal(unbalanced(kql), null, `${r.id}: ${kql.slice(0, 80)}`);
      const calls = [...kql.matchAll(/\b([A-Z][A-Za-z0-9]*)\s*\(/g)].map((m) => m[1]);
      for (const fn of calls) assert.ok(FUNCTIONS.has(fn), `${r.id}: ${fn}() is not a NetworkOps function`);
      for (const name of kql.match(/\b_[A-Za-z]+\b/g) ?? []) assert.ok(HEADER_NAMES.has(name), `${r.id}: ${name} is not in the period header`);
      for (const table of NOC) assert.doesNotMatch(kql, new RegExp(`\\b${table}\\b`), `${r.id} reads ${table} through its timeline function`);
    }
  }
  const uses = (id) => queriesOf(TELECOM_REPORTS.find((r) => r.id === id)).join("\n");
  const expected = { "restore-stages": "NetRestoreTimeline", "fibre-capacity": "NetCapacityDaily", "shared-risk": "NetResilienceDaily", international: "NetIntlDaily", "client-health": "NetClientHealthDaily", "revenue-assurance": "NetAssuranceFindings", handovers: "NetShiftHandovers", "fibre-anomalies": "NetTelemetry" };
  for (const [id, fn] of Object.entries(expected)) assert.match(uses(id), new RegExp(`\\b${fn}\\(\\)`), `${id} reads ${fn}()`);
  const anomalies = uses("fibre-anomalies");
  assert.match(anomalies, /make-series Loss = avg\(DeltaDb\)/);
  assert.match(anomalies, /series_decompose_anomalies\(Loss, /);
  assert.match(anomalies, /series_decompose_anomalies\(Das, /);
  assert.match(uses("fibre-health"), /series_decompose_anomalies/, "the fibre-health report shows the anomalies too");
  // Every column a NOC report filters or keys on is its table's (or one the query itself names).
  const COLUMNS = Object.fromEntries(Object.entries(N.NOC_TIMELINE).map(([fn, table]) => [fn, new Set(N.NOC_TABLES[table].columns.map(([n]) => n))]));
  for (const id of NEW_REPORTS.filter((x) => x !== "fibre-anomalies")) {
    for (const kql of queriesOf(TELECOM_REPORTS.find((r) => r.id === id))) {
      const fn = Object.keys(COLUMNS).find((f) => kql.includes(`${f}()`));
      if (!fn) continue;
      const named = new Set([...kql.matchAll(/\b([A-Z][A-Za-z0-9]*)\s*=(?!=)/g)].map((m) => m[1]));
      const known = (c) => COLUMNS[fn].has(c) || named.has(c) || ["Cur", "Day", "Today", "Before"].includes(c);
      for (const m of kql.matchAll(/arg_max\(Timestamp, \*\) by ([A-Za-z]+)(?:, ([A-Za-z]+))?/g)) for (const c of [m[1], m[2]].filter((x) => x && x !== "Day")) assert.ok(COLUMNS[fn].has(c), `${id}: ${fn}() has no ${c}`);
      for (const m of kql.matchAll(/\b(?:where|and|or) (?:not\()?([A-Z][A-Za-z0-9]*)\b/g)) assert.ok(known(m[1]), `${id}: filters on ${m[1]}, not a column of ${fn}()`);
      for (const m of kql.matchAll(/\b(?:sum|avg|min|max|dcount|count)if?\(([A-Z][A-Za-z0-9]*)\b/g)) assert.ok(known(m[1]), `${id}: aggregates ${m[1]}, not a column of ${fn}()`);
    }
  }
});

// ---------- the live rows ----------
// Noon in Doha today: the fixtures' "today" never straddles midnight.
const NOW = Date.parse(`${new Date(Date.now() + 3 * H).toISOString().slice(0, 10)}T12:00:00+03:00`);
const iso = (t) => new Date(t).toISOString();
function fixtureHandover(at) {
  const slotAt = at - 40 * 60_000;
  return {
    id: "HO-261125-0700",
    createdAt: iso(slotAt + 30_000),
    trigger: "schedule",
    by: "the 07:00 and 19:00 schedule",
    slot: { at: iso(slotAt), key: "2026-11-25T07", label: "07:00 handover · Wed 25 Nov" },
    outgoing: { kind: "night", label: "Night shift", crew: "D", manager: { name: "Suresh Pillai" } },
    incoming: { kind: "day", label: "Day shift", crew: "A", manager: { name: "Mariam Al-Sulaiti" } },
    incidents: [{ id: "NI-1" }, { id: "TT-26-1" }],
    deadlines: [{ id: "TT-26-1", late: true }, { id: "TT-26-2", late: false }, { id: "TT-26-3", late: false }],
    risks: [{ kind: "dig" }],
    works: { items: [{ id: "PW-1" }, { id: "CR-1" }], conflicts: [{ id: "CF-1" }], freezes: [] },
    approvals: [],
    kpis: { openTickets: 9, byPriority: { P1: 1, P2: 3, P3: 4, P4: 1 } },
    headline: "Tonight's works open both paths of a critical circuit at once: one must move",
    ai: { source: "ai" },
    delivery: { at: iso(slotAt + 60_000), email: { status: "sent" }, teams: { status: "sent" } },
    ack: null,
  };
}
const summaryOf = (h) => ({ id: h.id, slot: h.slot, createdAt: h.createdAt, ack: h.ack ? { by: h.ack.by, at: h.ack.at } : null, delivery: h.delivery ? { email: h.delivery.email?.status, teams: h.delivery.teams?.status } : null });
function fixtureRoom(at) {
  const opened = at - 20 * 60_000;
  const stage = (key, label, owner, after, target) => ({ key, label, owner: { kind: owner[0], name: owner[1], title: owner[2] }, at: after == null ? null : iso(opened + after * 60_000), startedAt: null, durationMin: null, targetMin: target, dueAt: null });
  const stages = [stage("detected", "Detected", ["system", "Remote fibre test system (RFTS)", "Monitoring"], 0, 0), stage("acknowledged", "Acknowledged · P1 declared", ["person", "Dr. Mariam Al-Sulaiti", "Duty NOC Manager"], 3, 15), stage("located", "Located (OTDR)", ["agent", "Yousef", "NOC incident agent"], null, 15)];
  stages[0].startedAt = iso(opened);
  stages[0].durationMin = 0;
  stages[1].startedAt = iso(opened);
  stages[1].durationMin = 3;
  stages[1].dueAt = iso(opened + 15 * 60_000);
  return { id: "NI-TEST01", mi: "MI-26-099", kind: "cut", severity: "P1", segmentId: "WB-MS-01", site: null, title: "Excavator cut West Bay ↔ Msheireb", region: "Doha", status: "active", openedAt: iso(opened), restoredAt: null, stages };
}
function fixtureFinding() {
  return { id: "RA-LP-TEST01", type: "late", typeLabel: "Late-payment charges not applied", direction: "leakage", client: "ACC-OOREDOO", clientName: "Ooredoo", title: "QAR 4,200 of late-payment charges not invoiced to Ooredoo", amountQar: 4200, recurring: false, monthlyQar: null, basis: "6.85% a year from the 15th day after the due date", owner: { team: "Credit control", person: "QNBN Finance", agent: "finance", agentName: "Amira" }, since: iso(NOW - 20 * DAY), refs: { invoices: ["INV-2610-0001"] }, status: "open", recovery: null };
}

test("live: the NOC services' changes become rows of their tables, only while the edition streams", async () => {
  const handover = fixtureHandover(NOW);
  const room = fixtureRoom(NOW);
  const finding = fixtureFinding();
  const events = { handover: new EventEmitter(), warroom: new EventEmitter(), "revenue-assurance": new EventEmitter(), international: new EventEmitter() };
  const fakes = {
    handover: { shiftHandover: { list: () => [summaryOf(handover)], get: (id) => (id === handover.id ? handover : null) } },
    warRoom: { warRoom: { list: async () => ({ active: [{ id: room.id, status: room.status, stage: { key: room.stages.find((s) => !s.at)?.key ?? "rfo" }, restoredAt: room.restoredAt, rfo: null }], recent: [{ id: "MI-26-041", source: "records", status: "restored" }] }), get: async (id) => (id === room.id ? room : null) } },
    assurance: { revenueAssurance: () => ({ findings: [finding] }) },
    international: { ...modules.international, view: (options) => modules.international.view({ ...options, twin: { downSegments: () => ["LS-MS-01"] } }) },
  };
  const writes = [];
  let streaming = true;
  const feed = NF.attachNocFeed({ services: Object.entries(events).map(([name, e]) => ({ name, events: e })), modules: fakes, write: (table, list) => writes.push([table, list]), streaming: () => streaming, now: () => NOW, timers: false, debounceMs: 5 });
  await feed.ready;
  assert.deepEqual(feed.followed.sort(), ["handover", "international", "revenue-assurance", "warroom"]);
  // On start: today's handover (written and sent) and the active war room's recorded stages; the findings only known.
  const of = (table) => writes.filter(([t]) => t === table).flatMap(([, list]) => list);
  assert.deepEqual(of("NetHandovers").map((r) => r.Event), ["written", "sent"]);
  assert.deepEqual(of("NetRestoreStages").map((r) => r.Stage), ["detected", "acknowledged"]);
  assert.equal(of("NetRevenueAssurance").length, 0);
  const written = of("NetHandovers")[0];
  assert.equal(written.HandoverId, handover.id);
  assert.equal(written.IncomingManager, "Mariam Al-Sulaiti");
  assert.deepEqual([written.Incidents, written.Deadlines, written.LateDeadlines, written.Works, written.Conflicts, written.OpenTickets, written.P1, written.P2], [2, 3, 1, 2, 1, 9, 1, 3]);
  const ack = of("NetRestoreStages")[1];
  assert.deepEqual([ack.IncidentId, ack.WarRoom, ack.Minutes, ack.TargetMin, ack.Late, ack.Owner, ack.Seq], ["MI-26-099", "NI-TEST01", 3, 15, false, "Dr. Mariam Al-Sulaiti", 2]);

  // The incoming manager acknowledges; the war room records the next stage; Finance puts a finding in recovery.
  handover.ack = { by: "Mariam Al-Sulaiti", at: iso(NOW - 25 * 60_000) };
  room.stages[2] = { ...room.stages[2], at: iso(NOW - 5 * 60_000), startedAt: room.stages[1].at, durationMin: 12 };
  Object.assign(finding, { status: "in_recovery", recovery: { by: "Dr. Mariam Al-Sulaiti", at: iso(NOW) } });
  writes.length = 0;
  events.handover.emit("change");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(of("NetHandovers").map((r) => r.Event), ["acknowledged"], "the change event wrote the acknowledgement");
  assert.equal(of("NetHandovers")[0].AckMinutes, 15);
  await feed.warroom();
  await feed.assurance();
  await feed.international();
  assert.deepEqual(of("NetRestoreStages").map((r) => [r.Stage, r.Minutes, r.Late]), [["located", 12, false]], "only the stage just recorded");
  const recovery = of("NetRevenueAssurance");
  assert.deepEqual(recovery.map((r) => [r.FindingId, r.Event, r.Status, r.By, r.Reference]), [["RA-LP-TEST01", "in-recovery", "in_recovery", "Dr. Mariam Al-Sulaiti", "INV-2610-0001"]]);
  const gbi = of("NetIntlCapacity");
  assert.equal(gbi.length, modules.international.INTERNATIONAL.SEGMENTS.length);
  assert.equal(gbi.find((r) => r.SegmentId === "QB").Status, "down", "QNBN's landing backhaul is down with LS-MS-01 cut");
  for (const [table, list] of writes) for (const r of list) assert.deepEqual(csvProblems(table, r), [], `${table} live row`);
  assert.ok(writes.every(([, list]) => list.every((r) => r.Source === "live")));
  // Nothing again for what was already written; nothing at all while the edition does not stream.
  writes.length = 0;
  await feed.handover();
  await feed.warroom();
  await feed.assurance();
  assert.equal(writes.length, 0, "no duplicates");
  // Finance recovers the finding: it closes with the outcome the report counts.
  Object.assign(finding, { status: "recovered", recovery: { by: "Dr. Mariam Al-Sulaiti", closedBy: "QNBN Finance", recoveredQar: 4200 } });
  await feed.assurance();
  assert.deepEqual(of("NetRevenueAssurance").map((r) => [r.Event, r.Status, r.Outcome, r.By, r.RecoveredQar]), [["recovered", "recovered", "Recovered by finance", "QNBN Finance", 4200]]);
  writes.length = 0;
  streaming = false;
  Object.assign(finding, { status: "open", recovery: null });
  await feed.assurance();
  await feed.international();
  assert.equal(writes.length, 0, "not streaming: nothing written");
  assert.equal(await feed.snapshot(), 0);
  assert.equal(feed.due(NOW), false, "no snapshot is due while the edition does not stream");
});

test("live: the daily snapshot reads every NOC module's live view, and a failing module only loses its table", async () => {
  const at = NOW;
  const snap = NF.nocSnapshotRows(modules, at);
  assert.deepEqual(snap.skipped, []);
  assert.equal(snap.rows.NetCableCapacity.length, NETWORK.segments.length);
  assert.equal(snap.rows.NetClientHealth.length, CLIENTS.length);
  assert.equal(snap.rows.NetIntlCapacity.length, modules.international.INTERNATIONAL.SEGMENTS.length);
  assert.equal(snap.rows.NetResilience.length, rows.NetResilience.length / DAYS);
  assert.ok(snap.rows.NetRevenueAssurance.length > 0 && snap.rows.NetRevenueAssurance.every((r) => r.Event === "checked"));
  for (const [table, list] of Object.entries(snap.rows)) for (const r of list) {
    assert.equal(r.Source, "live");
    assert.equal(r.Timestamp, iso(at));
    assert.deepEqual(csvProblems(table, r), [], `${table} snapshot row`);
  }
  // The live audit scores every circuit as the history's last morning did (the network has not changed).
  const lastScores = new Map(rows.NetResilience.slice(-snap.rows.NetResilience.length).map((r) => [r.CircuitId, r.Score]));
  assert.ok(snap.rows.NetResilience.every((r) => lastScores.get(r.CircuitId) === r.Score));
  const broken = NF.nocSnapshotRows({ ...modules, capacity: { liveCapacity: () => { throw new Error("capacity model offline"); } } }, at);
  assert.deepEqual(broken.skipped, [{ table: "NetCableCapacity", reason: "capacity model offline" }]);
  assert.ok(!broken.rows.NetCableCapacity && broken.rows.NetClientHealth.length === CLIENTS.length);
  // The feed writes it once a day, after 06:00 Doha (the war room and handovers are left out: only the snapshot matters here).
  const writes = [];
  const feed = NF.attachNocFeed({ modules: { ...modules, warRoom: null, handover: null }, write: (table, list) => writes.push([table, list.length]), now: () => at, timers: false });
  await feed.ready;
  const morning = Date.parse(`${new Date(at + 3 * H).toISOString().slice(0, 10)}T05:30:00+03:00`);
  assert.equal(feed.due(morning), false, "not before 06:00");
  assert.equal(feed.due(morning + H), true);
  assert.ok((await feed.snapshot({ at })) > 0);
  assert.deepEqual(writes.map(([t]) => t).sort(), ["NetCableCapacity", "NetClientHealth", "NetIntlCapacity", "NetResilience", "NetRevenueAssurance"]);
  assert.equal(feed.due(at + 60_000), false, "once a day");
});

test("live: without Fabric the stream does nothing (and the NOC feed is not started)", async () => {
  const { fabric } = await import("../server/fabric.js");
  const { startTelecomFeed, telecomStreaming } = await import("../server/fabric-telecom-feed.js");
  assert.equal(fabric.enabled, false);
  assert.equal(telecomStreaming(), false);
  assert.doesNotThrow(() => startTelecomFeed());
  fabric.write("NetHandovers", N.handoverRow(N.handoverFacts(fixtureHandover(NOW)), "written", NOW));
  assert.equal(fabric.stats.queued, 0, "nothing queued");
});
