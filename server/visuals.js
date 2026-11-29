/**
 * Visual answers. The tools attach visuals to what they read: KPI tiles, charts, maps, impact graphs and timelines,
 * always built from the systems' own data, never from the model's words. The AI Orchestrator places them in its answer
 * with [[V1]] tags, and ends with follow-up questions ([[next: …]]) and jobs it could plan ([[act: …]]). layoutAnswer()
 * turns that into the blocks the console draws.
 */

export const MAX_PLACED = 4;
const MAX_ROWS = 60;
const TONES = new Set(["ok", "warn", "bad", "info", "ai"]);
const FORMATS = new Set(["int", "num1", "num2", "qar", "pct", "ratio", "text"]);
// Which visuals say the most at a glance, for an answer that did not place any.
const PRIORITY = { kpis: 0, map: 1, impact: 2, timeline: 3, donut: 4, bar: 4, column: 4, line: 4, combo: 4, area: 4, stacked: 4, heatmap: 5, scorecard: 5, number: 6, table: 7 };
// An answer shows one of each of these (a second map or set of tiles only repeats the first).
const ONE_OF = new Set(["kpis", "map", "impact", "timeline"]);
const CHART_TYPES = new Set(["donut", "bar", "column", "line", "combo", "area", "stacked", "heatmap", "scorecard", "number", "table"]);
const TAG = /\[\[\s*(?:(V\d{1,2})|(next|act)\s*:\s*([^\]\n]*?))\s*\]\]/gi;

const clip = (text, max) => {
  const flat = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const round = (v, d = 5) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * KPI tiles: the figures that answer the question at a glance (six at most). Each: label, value, format (int, num1, num2,
 * qar, pct for a percentage, ratio for a fraction shown as one, text), unit, tone (ok, warn, bad, info, ai), hint, `of`
 * (a total: "4 of 6") and spark (a short trend). Tiles without a value are left out.
 */
export function kpiTiles(title, items) {
  const list = (items ?? [])
    .filter((i) => i && i.value !== null && i.value !== undefined && i.value !== "" && (typeof i.value !== "number" || finite(i.value)))
    .slice(0, 6)
    .map((i) => {
      const format = FORMATS.has(i.format) ? i.format : typeof i.value === "number" ? (Number.isInteger(i.value) ? "int" : "num1") : "text";
      return {
        label: clip(i.label, 40),
        value: typeof i.value === "number" ? i.value : clip(i.value, 40),
        format,
        ...(i.unit ? { unit: clip(i.unit, 12) } : {}),
        ...(finite(i.of) ? { of: i.of } : {}),
        tone: TONES.has(i.tone) ? i.tone : null,
        ...(i.hint ? { hint: clip(i.hint, 80) } : {}),
        ...(Array.isArray(i.spark) && i.spark.filter(finite).length > 1 ? { spark: i.spark.filter(finite).slice(-30) } : {}),
      };
    });
  return list.length ? { type: "kpis", title: clip(title, 90), items: list } : null;
}

const columnsFor = (label, value, rows) => [
  { name: label, type: "string" },
  { name: value, type: rows.every((r) => Number.isInteger(r[value])) ? "int" : "real" },
];

/** A donut of shares (at least two slices with a value). `entries`: [label, value] pairs. */
export function donutOf(title, entries, { label = "Category", value = "Count", format = "int" } = {}) {
  const rows = (entries ?? []).filter(([, v]) => finite(Number(v)) && Number(v) > 0).map(([k, v]) => ({ [label]: clip(k, 60), [value]: Number(v) }));
  rows.sort((a, b) => b[value] - a[value]);
  return rows.length >= 2 ? { type: "donut", title: clip(title, 90), x: label, y: [value], columns: columnsFor(label, value, rows), rows, formats: { [value]: format } } : null;
}

/** Horizontal bars, largest first (a ranking). `entries`: [label, value] pairs. */
export function barsOf(title, entries, { label = "Name", value = "Value", format = "int", sort = true, limit = 12 } = {}) {
  const rows = (entries ?? []).filter(([, v]) => finite(Number(v))).map(([k, v]) => ({ [label]: clip(k, 60), [value]: Number(v) }));
  if (sort) rows.sort((a, b) => b[value] - a[value]);
  const shown = rows.slice(0, limit);
  return shown.length >= 2 ? { type: "bar", title: clip(title, 90), x: label, y: [value], columns: columnsFor(label, value, shown), rows: shown, formats: { [value]: format } } : null;
}

/**
 * A timeline: events and windows in time order (the twelve nearest to now, so what is coming is never crowded out by
 * what is long past), with "now" marked. Each item: label, detail, start (ISO), end (ISO, for a window), tone and kind
 * (permit, works, incident, visit, renewal…).
 */
export function timelineOf(title, items, { now = Date.now() } = {}) {
  const startOf = (i) => Date.parse(i.start);
  const endOf = (i) => (i.end && Date.parse(i.end) > startOf(i) ? Date.parse(i.end) : startOf(i));
  // How far an item is from now: 0 while it is under way.
  const away = (i) => (now < startOf(i) ? startOf(i) - now : now > endOf(i) ? now - endOf(i) : 0);
  const list = (items ?? [])
    .filter((i) => i && Number.isFinite(Date.parse(i.start)))
    .sort((a, b) => away(a) - away(b))
    .slice(0, 12)
    .sort((a, b) => startOf(a) - startOf(b))
    .map((i) => ({
      ...(i.id ? { id: clip(i.id, 30) } : {}),
      label: clip(i.label, 90),
      ...(i.detail ? { detail: clip(i.detail, 140) } : {}),
      start: new Date(Date.parse(i.start)).toISOString(),
      ...(i.end && Number.isFinite(Date.parse(i.end)) && Date.parse(i.end) > Date.parse(i.start) ? { end: new Date(Date.parse(i.end)).toISOString() } : {}),
      tone: TONES.has(i.tone) ? i.tone : "info",
      ...(i.kind ? { kind: clip(i.kind, 20) } : {}),
    }));
  return list.length ? { type: "timeline", title: clip(title, 90), now: new Date(now).toISOString(), items: list } : null;
}

/**
 * An impact graph (blast radius): what one thing failing takes with it. `center`: the thing; `nodes`: who is hit (label,
 * sub, down, rerouted, critical, value); `totals`: KPI-style figures beside it.
 */
export function impactGraph(title, { center, nodes, totals = [], note = null }) {
  const list = (nodes ?? []).filter((n) => n && n.label);
  if (!list.length) return null;
  const tiles = kpiTiles("", totals)?.items ?? [];
  return {
    type: "impact",
    title: clip(title, 90),
    center: { label: clip(center?.label, 30), sub: clip(center?.sub, 60), tone: TONES.has(center?.tone) ? center.tone : "bad" },
    nodes: list.slice(0, 10).map((n) => ({
      label: clip(n.label, 36),
      ...(n.sub ? { sub: clip(n.sub, 40) } : {}),
      down: finite(n.down) ? n.down : 0,
      rerouted: finite(n.rerouted) ? n.rerouted : 0,
      critical: finite(n.critical) ? n.critical : 0,
      ...(finite(n.value) ? { value: n.value } : {}),
    })),
    more: Math.max(0, list.length - 10),
    totals: tiles,
    ...(note ? { note: clip(note, 160) } : {}),
  };
}

/**
 * A map: lines ([lat, lon] points) and points over QNBN's network, framed on `bbox` [minLon, minLat, maxLon, maxLat].
 * The console draws Qatar and the rest of the network under it (GET /api/network/basemap).
 */
export function mapOf(title, { bbox, lines = [], points = [], rings = [], legend = [], open = null, caption = null }) {
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(finite)) return null;
  const pt = ([lat, lon]) => [round(lat), round(lon)];
  return {
    type: "map",
    title: clip(title, 90),
    bbox: bbox.map((v) => round(v, 4)),
    lines: lines
      .filter((l) => Array.isArray(l.points) && l.points.length > 1)
      .slice(0, 24)
      .map((l) => ({ ...(l.id ? { id: clip(l.id, 30) } : {}), points: l.points.slice(0, 200).map(pt), tone: l.tone ?? "focus", ...(l.label ? { label: clip(l.label, 40) } : {}), ...(l.dashed ? { dashed: true } : {}) })),
    points: points
      .filter((p) => finite(p.lat) && finite(p.lon))
      .slice(0, 60)
      .map((p) => ({ ...(p.id ? { id: clip(p.id, 30) } : {}), lat: round(p.lat), lon: round(p.lon), kind: p.kind ?? "site", tone: p.tone ?? "info", ...(p.label ? { label: clip(p.label, 40) } : {}), ...(p.detail ? { detail: clip(p.detail, 120) } : {}), ...(p.pulse ? { pulse: true } : {}) })),
    rings: rings.filter((r) => finite(r.lat) && finite(r.lon) && finite(r.km)).slice(0, 12).map((r) => ({ lat: round(r.lat), lon: round(r.lon), km: round(r.km, 3), tone: r.tone ?? "warn" })),
    legend: legend.slice(0, 6).map((x) => ({ tone: x.tone, label: clip(x.label, 40), kind: x.kind ?? "line" })),
    ...(open ? { open: clip(open, 60) } : {}),
    ...(caption ? { caption: clip(caption, 140) } : {}),
  };
}

/** A visual kept with a message: rows and points capped, so a conversation stays small. */
export function compactVisual(v) {
  if (!v || typeof v !== "object") return null;
  if (Array.isArray(v.rows) && v.rows.length > MAX_ROWS) return { ...v, rows: v.rows.slice(0, MAX_ROWS), truncated: v.rows.length };
  return v;
}

/** What the model is told about a visual it may place: its id, kind and title. */
export const visualRef = ({ id, visual }) => ({ id, type: visual.type, title: visual.title ?? "" });

/** A visual's identity, to keep one of two that say the same (the same tool asked twice). */
const sameAs = (v) => `${v.type}|${v.title ?? ""}|${v.rows?.length ?? v.items?.length ?? v.lines?.length ?? v.nodes?.length ?? 0}`;

/**
 * The answer as blocks: its text, with each [[V1]] replaced by that visual (once, MAX_PLACED at most), and the follow-up
 * questions and jobs it ended with. `available`: [{ id, visual }] from this turn's tools. When the answer placed none, the
 * most telling ones (`auto` at most: KPI tiles, a map, an impact graph, a chart…) go after its opening paragraph.
 */
export function layoutAnswer(text, available = [], { max = MAX_PLACED, auto = 3 } = {}) {
  const byId = new Map(available.filter((x) => x?.visual).map((x) => [String(x.id).toUpperCase(), x]));
  const source = String(text ?? "");
  const blocks = [];
  const followups = [];
  const actions = [];
  const placed = [];
  const seen = new Set();
  let buffer = "";
  const flush = () => {
    const t = buffer
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (t) blocks.push({ type: "text", text: t });
    buffer = "";
  };
  const kinds = new Set();
  const place = (entry) => {
    const key = sameAs(entry.visual);
    if (placed.includes(entry.id) || seen.has(key) || placed.length >= max || (ONE_OF.has(entry.visual.type) && kinds.has(entry.visual.type))) return;
    kinds.add(entry.visual.type);
    flush();
    blocks.push({ type: "visual", id: entry.id, visual: compactVisual(entry.visual) });
    placed.push(entry.id);
    seen.add(key);
  };
  let last = 0;
  for (const m of source.matchAll(TAG)) {
    buffer += source.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[1]) {
      const entry = byId.get(m[1].toUpperCase());
      if (entry) place(entry);
      continue;
    }
    const list = m[2].toLowerCase() === "next" ? followups : actions;
    for (const part of m[3].split("|")) {
      const s = clip(part.trim().replace(/^["“”']+|["“”']+$/g, ""), 140);
      if (s.length >= 3 && list.length < 3 && !list.includes(s)) list.push(s);
    }
  }
  buffer += source.slice(last);
  flush();
  // An answer that placed a single visual gets the most telling chart beside it (shares, a ranking), from the same
  // tool's result when there is one.
  if (placed.length === 1 && auto > 0) {
    const first = byId.get(placed[0].toUpperCase());
    const extra = [...byId.values()]
      .filter((e) => !placed.includes(e.id) && !kinds.has(e.visual.type) && CHART_TYPES.has(e.visual.type) && !["table", "number"].includes(e.visual.type) && !seen.has(sameAs(e.visual)))
      .sort((a, b) => (a.step === first?.step ? 0 : 1) - (b.step === first?.step ? 0 : 1) || (PRIORITY[a.visual.type] ?? 9) - (PRIORITY[b.visual.type] ?? 9))[0];
    if (extra) {
      blocks.splice(blocks.findIndex((b) => b.type === "visual") + 1, 0, { type: "visual", id: extra.id, visual: compactVisual(extra.visual) });
      placed.push(extra.id);
      kinds.add(extra.visual.type);
    }
  }
  if (!placed.length && auto > 0 && byId.size) {
    const ranked = [...byId.values()]
      .map((entry, order) => ({ entry, order, rank: PRIORITY[entry.visual.type] ?? 9 }))
      .sort((a, b) => a.rank - b.rank || a.order - b.order);
    const types = new Set();
    const picks = [];
    for (const { entry, rank } of ranked) {
      if (picks.length >= Math.min(auto, max)) break;
      // One of each kind, and a plain table only when nothing better was read.
      const kind = CHART_TYPES.has(entry.visual.type) && entry.visual.type !== "table" ? "chart" : entry.visual.type;
      if (types.has(kind) || (rank >= 7 && picks.length)) continue;
      types.add(kind);
      picks.push(entry);
    }
    // The opening paragraph (to the first blank line, else the first line) stays on top.
    const lead = blocks.findIndex((b) => b.type === "text");
    if (lead >= 0) {
      const t = blocks[lead].text;
      const blank = t.search(/\n\s*\n/);
      const cut = blank >= 0 ? blank : t.indexOf("\n");
      if (cut > 0) blocks.splice(lead, 1, { type: "text", text: t.slice(0, cut).trim() }, { type: "text", text: t.slice(cut).trim() });
    }
    const tail = blocks.splice(lead < 0 ? 0 : lead + 1);
    for (const entry of picks) place(entry);
    blocks.push(...tail);
  }
  const clean = blocks
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n\n");
  return { text: clean, blocks, followups, actions, placed };
}

/** The tags an answer may hold, removed (for a reply shown or stored without its visuals). */
export const stripTags = (text) =>
  String(text ?? "")
    .replace(TAG, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
