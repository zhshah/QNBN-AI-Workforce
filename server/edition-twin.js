// An industry's 3D digital twin, live: the assets of its spec (server/twins/<id>.js), each with the live alarm on its
// record (server/edition-live.js) and its sensors' readings. Readings move with the time of day and a seeded wobble. While an
// alarm is on an asset, the readings its spec ties to the alarm climb towards their value (`alarmValue` for any alarm on the
// asset, or `alarmValues`: alarm key → value, for only the alarms that concern that reading), and they settle back once it
// clears, so the 3D, the alarm's own words and the AI tell the same story. A real alarm raised here (incidentsOf) moves the
// readings its own words give. Seeded by the edition, the asset and the clock: every console shows the same readings at the
// same moment.
import { createHash } from "node:crypto";
import { modelOf } from "./edition-kit.js";
import { liveOf } from "./edition-live.js";

const TWIN_IDS = ["oilgas", "healthcare", "banking"];
export const TWIN_SPECS = {};
export const TWIN_ERRORS = [];
for (const id of TWIN_IDS) {
  try {
    TWIN_SPECS[id] = (await import(`./twins/${id}.js`)).default ?? null;
  } catch (error) {
    TWIN_SPECS[id] = null;
    if (error.code !== "ERR_MODULE_NOT_FOUND" || !new RegExp(`twins[\\\\/]${id}\\.js`).test(String(error.message))) {
      TWIN_ERRORS.push(`${id}: ${error.message}`);
      console.error(`[twin] the ${id} twin could not be loaded: ${error.message}`);
    }
  }
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
// How a reading moves: a new wobble every 5 s, smoothed; the history the sparklines draw, a point every 20 s.
const STEP_MS = 5 * SECOND;
const HISTORY = 24;
const HISTORY_MS = 20 * SECOND;
// An alarm's readings reach their alarm value over 2 minutes and settle back over 5 once it clears; a real alarm's (raised
// here, by a monitoring system or the Showcase) jump within 20 seconds, as a real sensor's would.
const RISE_MS = 2 * MINUTE;
const REAL_RISE_MS = 20 * SECOND;
const SETTLE_MS = 5 * MINUTE;
const SEVERE = new Set(["critical", "major"]);
const RANK = { critical: 0, major: 1, minor: 2, warning: 3 };

const hash01 = (text) => createHash("sha256").update(text).digest().readUInt32LE(0) / 4294967296;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const ease = (t) => t * t * (3 - 2 * t);

/** A smooth wobble in [-1, 1] for `seed` at `at`: seeded values every STEP_MS, eased between. */
function wobble(seed, at) {
  const b = Math.floor(at / STEP_MS);
  const f = ease((at - b * STEP_MS) / STEP_MS);
  const a = hash01(`${seed}:${b}`) * 2 - 1;
  const c = hash01(`${seed}:${b + 1}`) * 2 - 1;
  return a + (c - a) * f;
}

/** A reading at `at`: its base, a slow wave over `period` and the wobble; `pull` ({ hot 0-1, target }) draws it to an alarm's value. */
function reading(s, seed, at, pull = null, base = s.base ?? 0) {
  const amp = s.noise ?? 0;
  const period = Math.max(30, s.period ?? 600) * SECOND;
  const phase = hash01(`${seed}:phase`) * 2 * Math.PI;
  let v = base + amp * (0.65 * Math.sin((at / period) * 2 * Math.PI + phase) + 0.35 * wobble(seed, at));
  if (pull?.hot > 0) v += (pull.target - v) * pull.hot;
  return round(clamp(v, s.min ?? -Infinity, s.max ?? Infinity), s.decimals ?? 0);
}

/** How a reading compares with its thresholds: alarm > warn means high is bad, alarm < warn low is bad. */
function stateOf(s, v) {
  if (s.warn == null && s.alarm == null) return "ok";
  const high = (s.alarm ?? Infinity) >= (s.warn ?? -Infinity);
  if (s.alarm != null && (high ? v >= s.alarm : v <= s.alarm)) return "alarm";
  if (s.warn != null && (high ? v >= s.warn : v <= s.warn)) return "warn";
  return "ok";
}

/** How far an alarm has moved the readings it drives at `at` (0 none, 1 at its value). */
function heatOf(a, at) {
  const opened = Date.parse(a.openedAt);
  if (at < opened) return 0;
  const cleared = a.clearedAt ? Date.parse(a.clearedAt) : null;
  const rise = clamp((at - opened) / (a.real ? REAL_RISE_MS : RISE_MS), 0, 1);
  return cleared && at > cleared ? rise * clamp(1 - (at - cleared) / SETTLE_MS, 0, 1) : rise;
}

/** The pull on a reading at `at`: of the alarms that drive it (`drivers`: { alarm, value }), the one that moved it furthest. */
function pullOf(drivers, at) {
  let best = null;
  for (const d of drivers) {
    const hot = heatOf(d.alarm, at);
    if (hot > (best?.hot ?? 0)) best = { hot, target: d.value };
  }
  return best;
}

/** A number from a record's field ("62%", "QAR 1.9M", 0.62): a sensor may start from it (`baseFrom`). */
function numberOf(v) {
  if (typeof v === "number") return v;
  const m = String(v ?? "").replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/**
 * The reading a real alarm's own words give for a sensor ("at 24% LEL", "7.9 °C and rising", "dew point at −41 °C"): the
 * first number written with the sensor's unit, when it is on the bad side of normal. Null when the text gives none. A
 * minus sign counts where it starts the number, never as the hyphen of a name ("AIR-2").
 */
function valueIn(text, s) {
  const unit = String(s.unit ?? "").trim();
  if (!unit || (s.warn == null && s.alarm == null)) return null;
  const u = unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*");
  const re = new RegExp(`(?<![\\w.])([-\u2212]?)(\\d+(?:\\.\\d+)?)\\s*${u}(?![A-Za-z])`);
  const found = re.exec(String(text ?? "").replace(/(\d),(\d{3})/g, "$1$2"));
  if (!found) return null;
  const v = Number(found[2]) * (found[1] ? -1 : 1);
  const high = (s.alarm ?? Infinity) >= (s.warn ?? -Infinity);
  return (high ? v > s.base : v < s.base) ? v : null;
}

/**
 * The value an alarm draws one of an asset's readings to, or null when it does not move it. A real alarm's own words give
 * it where they can ("at 24% LEL"). Otherwise a reading the spec ties to alarm keys (`alarmValues`: key → value) moves
 * only for those keys, and one with an `alarmValue` for any alarm on its asset (a real alarm, which has no key: only on
 * the component its words picked out when the spec limits the asset to some keys).
 */
function driverValue(s, a, asset) {
  if (a.real) {
    const said = valueIn(`${a.title} ${a.detail}`, s);
    if (said != null) return said;
    if (s.alarmValues || s.alarmValue == null) return null;
    return !asset.keys?.length || a.component ? s.alarmValue : null;
  }
  if (s.alarmValues) return s.alarmValues[a.key] ?? null;
  return s.alarmValue ?? null;
}

const alarmOf = (a) => ({ id: a.id, key: a.key, severity: a.severity, severityLabel: a.severityLabel, title: a.title, detail: a.detail, source: a.source, state: a.state, stateLabel: a.stateLabel, stateText: a.stateText, agent: a.agent, agentName: a.agentName, approval: a.approval, steps: a.steps.slice(-5), clock: a.clock, openedAt: a.openedAt, expectedClearAt: a.expectedClearAt, real: Boolean(a.real), missionId: a.missionId ?? null });

/** Whether a twin's asset is the object of an alarm (its record, and its alarm keys when the spec limits them). */
const matches = (asset, record, a) => Boolean(asset.tab && record && a.tab === asset.tab && a.object === record && (!asset.keys?.length || asset.keys.includes(a.key)));

// ---------------- real alarms on the twin ----------------
// A real alarm (a monitoring system's, a Showcase story's, "Raise it for real" on the twin) is shown on the asset it names
// for as long as the mission its runbook started runs, and as cleared for a few minutes after; at most for 3 hours. One
// that started no mission (no runbook matched, or it was held) shows for 20 minutes.
const INCIDENT_MS = 3 * 60 * MINUTE;
const UNHANDLED_MS = 20 * MINUTE;
const STATE_LABEL = { new: "New", in_progress: "In progress", awaiting_approval: "Waiting for approval", cleared: "Cleared" };
const SEVERITY_LABEL = { critical: "Critical", major: "Major", minor: "Minor", warning: "Warning" };
const clip = (text, n) => {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
};
const clockOf = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Qatar" });

/** The words of an asset (its name, kind and short name) that an alarm's text may name. */
const wordsOf = (asset) => [...new Set(`${asset.name} ${asset.kind ?? ""} ${asset.short ?? ""}`.toLowerCase().match(/[a-z]{4,}/g) ?? [])];
/** The asset among `list` (assets on one record) an alarm's text points to: the most of its words, then one with no keys. */
function pick(list, text) {
  const t = String(text ?? "").toLowerCase();
  let best = null;
  let score = -1;
  for (const a of list) {
    const s = wordsOf(a).filter((w) => t.includes(w)).length * 2 + (a.keys?.length ? 0 : 1);
    if (s > score) [best, score] = [a, s];
  }
  return best;
}

/** One entry of a mission's log, in words (a call, an approval, an email, a record written, a person's task). */
function logText(e, agent) {
  const what = clip(e.title ?? e.type, 90);
  if (e.type === "call") return `${e.agentName ?? agent} called ${e.contactName ?? "a person"}${e.label ? `: ${clip(e.label, 60)}` : ""}`;
  if (e.type === "human") return `${what}${e.assignee ? ` (${e.assignee})` : ""}: ${e.result ?? "asked"}`;
  if (e.type === "end") return `Done: ${what}`;
  return `${agent} · ${what}${e.result ? `: ${e.result}` : ""}`;
}
const FEED_KIND = { end: "cleared" };

/**
 * The edition's real alarms as the twin shows them (`alarms`: the monitoring alarms raised in this server, newest first):
 * each on the record its text names ("<severity> alarm on <record>: <problem>"), with the state and the log of the
 * mission its runbook started (`missionOf(id)`). A cancelled mission drops off, and so does one that is gone (a demo
 * reset deletes the missions); a finished one shows cleared for a while. Alarms raised before `since` (the Showcase's
 * last "Reset for the next visitor") are the previous visitor's: not shown.
 */
export function incidentsOf(pack, alarms, missionOf = () => null, now = Date.now(), since = null) {
  const m = pack && TWIN_SPECS[pack.id] && modelOf(pack);
  if (!m) return [];
  const where = new Map();
  for (const t of m.records) for (const r of t.rows) if (r.id != null && !where.has(String(r.id).toLowerCase())) where.set(String(r.id).toLowerCase(), { tab: t.id, row: r });
  const agentName = (k) => pack.agents?.[k]?.name ?? k;
  const reset = since ? Date.parse(since) : null;
  const out = [];
  for (const a of alarms ?? []) {
    const age = now - Date.parse(a.at);
    if (a.edition !== pack.id || !(age >= 0 && age < INCIDENT_MS) || (reset && Date.parse(a.at) < reset)) continue;
    const said = /alarm on ([^:]{1,60}):\s*([\s\S]+)$/i.exec(a.text ?? "");
    const on = said && where.get(said[1].trim().toLowerCase());
    if (!on) continue;
    const w = a.missionId ? missionOf(a.missionId) : null;
    if (a.missionId ? !w : age > UNHANDLED_MS) continue;
    if (w && (w.status === "cancelled" || w.status === "rejected")) continue;
    const done = w?.status === "completed";
    const clearedAt = done ? (w.updatedAt ?? a.at) : null;
    if (done && now - Date.parse(clearedAt) > SETTLE_MS) continue;
    const state = done ? "cleared" : w?.status === "awaiting_approval" ? "awaiting_approval" : w && !["needs_attention", "failed"].includes(w.status) ? "in_progress" : "new";
    const agent = agentName(a.agent);
    const log = (w?.data?.log ?? []).filter((e) => e.at && e.type !== "handoff");
    const events = [
      { at: a.at, kind: "raised", text: `${SEVERITY_LABEL[a.severity] ?? "Major"} alarm from ${a.from ?? a.channelLabel ?? "monitoring"}: ${clip(said[2], 120)}` },
      ...(w ? [{ at: w.createdAt, kind: "taken", text: `${agent} started the runbook “${a.scenarioName ?? "the runbook"}” (mission ${w.id})` }] : []),
      ...log.map((e) => ({ at: e.at, kind: e.type === "approval" ? (e.result === "approved" ? "approved" : "approval") : (FEED_KIND[e.type] ?? "action"), text: logText(e, agent) })),
    ].sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
    out.push({
      id: a.id,
      key: null,
      real: true,
      missionId: w?.id ?? null,
      severity: a.severity,
      severityLabel: a.severityLabel ?? SEVERITY_LABEL[a.severity] ?? "Major",
      title: clip(said[2], 120),
      detail: a.text,
      source: a.from ?? a.channelLabel ?? "Monitoring",
      tab: on.tab,
      object: on.row.id,
      name: on.row.name ?? on.row.id,
      agent: a.agent,
      agentName: agent,
      openedAt: a.at,
      clock: a.clock ?? clockOf(a.at),
      state,
      stateLabel: STATE_LABEL[state],
      stateText: clip(done ? `Done at ${clockOf(clearedAt)}: ${w.statusText ?? "the runbook finished"}` : (w?.statusText ?? a.statusText ?? "A person should look at it"), 200),
      steps: events.slice(-6).map((e) => ({ clock: clockOf(e.at), text: e.text })),
      events,
      approval: null,
      expectedClearAt: null,
      clearedAt,
    });
  }
  return out;
}

/** The editions with a 3D twin. */
export const twinEditions = () => TWIN_IDS.filter((id) => TWIN_SPECS[id]);
export const hasTwin = (pack) => Boolean(pack && TWIN_SPECS[pack.id] && modelOf(pack));

/**
 * The edition's twin at `now` (null without one): its assets with their live alarms and readings, the twin's KPIs, its
 * alarms and what the agents are doing about them. A twin with subjects (the ATMs) shows one at a time: `subject` picks it,
 * else the one with a real alarm, else the one with the most severe live alarm. `incidents` are the real alarms
 * (incidentsOf): shown first, on the asset they name, with the real mission's progress.
 */
export function twinOf(pack, { now = Date.now(), subject = null, incidents = [] } = {}) {
  const spec = pack && TWIN_SPECS[pack.id];
  const m = spec && modelOf(pack);
  if (!m) return null;
  const live = liveOf(pack, m, now);
  const active = live?.active ?? [];
  const recent = (live?.today ?? []).filter((a) => a.state === "cleared" && now - Date.parse(a.clearedAt) < SETTLE_MS);
  const real = incidents.filter((a) => a.state !== "cleared");

  // The subjects (one ATM at a time) and the one on screen.
  let subjects = null;
  let current = null;
  if (spec.subjects?.tab) {
    const rows = m.records.find((t) => t.id === spec.subjects.tab)?.rows ?? [];
    const worst = (id) => [...real.filter((a) => a.tab === spec.subjects.tab && a.object === id), ...active.filter((a) => a.tab === spec.subjects.tab && a.object === id).sort((a, b) => RANK[a.severity] - RANK[b.severity])][0] ?? null;
    subjects = rows.map((r) => {
      const a = worst(r.id);
      return { id: r.id, name: r.name ?? r.id, location: r.location ?? null, status: a ? (SEVERE.has(a.severity) ? "alarm" : "warn") : "ok", severity: a?.severity ?? null, alarm: a?.title ?? null, real: Boolean(a?.real) };
    });
    current = rows.find((r) => r.id === subject) ?? rows.find((r) => r.id === subjects.find((s) => s.real)?.id) ?? rows.find((r) => r.id === subjects.find((s) => s.status === "alarm")?.id) ?? rows.find((r) => r.id === spec.subjects.default) ?? rows[0] ?? null;
  }
  const recordOf = (asset) => (asset.record === "$subject" ? (current?.id ?? null) : asset.record);
  const seedOf = (asset) => `${pack.id}:${current?.id ?? "-"}:${asset.id}`;

  // Each real alarm on one asset: of the assets on its record, the one its words name (marked `component` when it was
  // picked out among several, so it moves that component's alarm readings; see driverValue).
  const realOn = new Map();
  for (const a of incidents) {
    const list = (spec.assets ?? []).filter((x) => x.tab === a.tab && recordOf(x) === a.object);
    const asset = list.length > 1 ? pick(list, `${a.title} ${a.detail}`) : list[0];
    if (asset) realOn.set(asset.id, [...(realOn.get(asset.id) ?? []), list.length > 1 ? { ...a, component: true } : a]);
  }

  const assets = [];
  const alarms = [];
  for (const asset of spec.assets ?? []) {
    const record = recordOf(asset);
    const mine = realOn.get(asset.id) ?? [];
    const on = [...mine.filter((a) => a.state !== "cleared"), ...active.filter((a) => matches(asset, record, a)).sort((a, b) => RANK[a.severity] - RANK[b.severity])];
    const cleared = [...mine.filter((a) => a.state === "cleared"), ...recent.filter((a) => matches(asset, record, a))];
    const around = [...on, ...cleared];
    const sensors = (asset.sensors ?? []).map((s) => {
      const seed = `${seedOf(asset)}:${s.key}`;
      const base = s.baseFrom && current ? (numberOf(current[s.baseFrom]) ?? s.base) : s.base;
      // Each alarm around the asset that moves this reading, and to what.
      const drivers = around.map((a) => ({ alarm: a, value: driverValue(s, a, asset) })).filter((d) => d.value != null);
      const at = (t) => reading(s, seed, t, drivers.length ? pullOf(drivers, t) : null, base);
      const value = at(now);
      const history = Array.from({ length: HISTORY }, (_, i) => at(now - (HISTORY - 1 - i) * HISTORY_MS));
      return { key: s.key, label: s.label, unit: s.unit ?? "", value, state: stateOf(s, value), warn: s.warn ?? null, alarm: s.alarm ?? null, min: s.min ?? null, max: s.max ?? null, decimals: s.decimals ?? 0, history };
    });
    const top = on[0] ?? null;
    const sensorWorst = sensors.some((s) => s.state === "alarm") ? "warn" : null;
    const status = top ? (SEVERE.has(top.severity) ? "alarm" : "warn") : (sensorWorst ?? "ok");
    if (top) for (const a of on) alarms.push({ ...alarmOf(a), assetId: asset.id, assetName: asset.name });
    const restored = !top && cleared[0] ? { clock: clockOf(cleared[0].clearedAt), text: cleared[0].stateText, real: Boolean(cleared[0].real) } : null;
    assets.push({ id: asset.id, name: asset.name, short: asset.short ?? asset.name, kind: asset.kind ?? null, zone: asset.zone ?? null, tab: asset.tab ?? null, record, status, severity: top?.severity ?? null, alarm: top ? alarmOf(top) : null, restored, sensors });
  }
  alarms.sort((a, b) => Number(b.real) - Number(a.real) || RANK[a.severity] - RANK[b.severity] || Date.parse(b.openedAt) - Date.parse(a.openedAt));

  // The Showcase's alarms on this twin's assets: "Raise it for real" runs one (its monitoring system sends it for real).
  const raises = [];
  const subjectRows = spec.subjects?.tab ? (m.records.find((t) => t.id === spec.subjects.tab)?.rows ?? []) : [];
  for (const s of pack.alarms ? (m.showcase?.alarms ?? []) : []) {
    const object = String(s.payload?.object ?? "");
    const direct = (spec.assets ?? []).filter((x) => x.record && x.record !== "$subject" && x.record.toLowerCase() === object.toLowerCase());
    const bySubject = !direct.length && subjectRows.some((r) => r.id === object) ? (spec.assets ?? []).filter((x) => x.record === "$subject") : [];
    const list = direct.length ? direct : bySubject;
    if (!s.id || !list.length) continue;
    const asset = list.length > 1 ? pick(list, s.payload.problem) : list[0];
    const severity = SEVERITY_LABEL[String(s.payload.severity).toLowerCase()] ? String(s.payload.severity).toLowerCase() : "major";
    raises.push({ story: s.id, assetId: asset.id, assetName: asset.name, subject: bySubject.length ? object : null, object, severity, severityLabel: SEVERITY_LABEL[severity], problem: clip(s.payload.problem, 160) });
  }

  const kpis = (spec.kpis ?? []).map((k) => {
    const seed = `${pack.id}:${current?.id ?? "-"}:kpi:${k.key}`;
    const base = k.baseFrom && current ? (numberOf(current[k.baseFrom]) ?? k.base) : k.base;
    return { key: k.key, label: k.label, unit: k.unit ?? "", value: reading(k, seed, now, null, base), decimals: k.decimals ?? 0, history: Array.from({ length: HISTORY }, (_, i) => reading(k, seed, now - (HISTORY - 1 - i) * HISTORY_MS, null, base)) };
  });
  const shown = new Set(alarms.map((a) => a.id));
  const placed = new Set([...realOn.values()].flat().map((a) => a.id));
  // What the agents did: the live operation's entries on this twin's alarms, and the real missions' own log (an alarm that
  // joined a running mission shares its log: each entry once).
  const seen = new Set();
  const realFeed = incidents
    .filter((a) => placed.has(a.id))
    .flatMap((a) => a.events.map((e) => ({ alarmId: a.id, severity: a.severity, object: a.object, title: a.title, agent: a.agent, agentName: a.agentName, kind: e.kind, text: e.text, at: e.at, clock: clockOf(e.at), real: true })))
    .filter((e) => {
      const key = `${e.kind}|${e.at}|${e.text}`;
      return !seen.has(key) && seen.add(key);
    });
  const feed = [...realFeed, ...(live?.feed ?? []).filter((e) => shown.has(e.alarmId))].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 14);
  const count = (s) => assets.filter((a) => a.status === s).length;
  return {
    id: pack.id,
    title: spec.title,
    subtitle: spec.subtitle ?? null,
    organisation: pack.brand?.name ?? pack.name,
    now: new Date(now).toISOString(),
    subject: current ? { ...current, label: spec.subjects?.label ?? null } : null,
    subjects,
    kpis,
    assets,
    alarms,
    raises,
    feed,
    edition: { feed: (live?.feed ?? []).slice(0, 8), counts: live?.counts ?? null },
    counts: { assets: assets.length, alarm: count("alarm"), warn: count("warn"), ok: count("ok"), sensors: assets.reduce((n, a) => n + a.sensors.length, 0), real: alarms.filter((a) => a.real).length },
  };
}
