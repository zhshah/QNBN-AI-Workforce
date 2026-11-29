// The live rows of QNBN's NOC, planning and executive tables in Microsoft Fabric (server/fabric-telecom-noc.js), while the
// Telecommunications edition streams to NetworkOps (server/fabric-telecom-feed.js starts it):
// - a snapshot once a day (after 06:00 Doha, or as soon as the app streams after it): every cable's capacity, every
//   circuit's shared-route audit, every client's health, every GBI segment and every revenue assurance finding ("checked");
// - the NOC services' changes (server/noc/registry.js nocServices(), each with an `events` emitter): a shift handover
//   written, sent or acknowledged; a war room's stage recorded; a revenue assurance finding recovered or dismissed; a
//   subsea fault on GBI (the segments again).
// Everything is read through the modules' own functions; a module that is missing or failing only leaves its table out.
import { capacityRow, clientHealthRow, findingRow, handoverFacts, handoverRow, intlFigures, intlRow, nocModules, peakShareOf, resilienceRow, SNAPSHOT_HOUR, stageRow } from "./fabric-telecom-noc.js";

const toMs = (v) => (v == null || v === "" ? null : typeof v === "number" ? v : Number.isFinite(Date.parse(v)) ? Date.parse(v) : null);
const dohaDay = (ms) => new Date(ms + 3 * 3_600_000).toISOString().slice(0, 10);
const dohaHour = (ms) => new Date(ms + 3 * 3_600_000).getUTCHours();
const STATUS_EVENT = { open: "reopened", in_recovery: "in-recovery", recovered: "recovered", dismissed: "dismissed" };
// Why a finding closed, when finance closed it (the morning run's own reasons are the history's "cleared" outcomes).
const CLOSED_OUTCOME = { recovered: "Recovered by finance", dismissed: "Dismissed after review" };
const MAX_KEPT = 600;
const LIVE = "live";

/** The rows of today's snapshot from the live modules (`m`: nocModules()), keyed by table; `skipped` says what could not be read. */
export function nocSnapshotRows(m, at = Date.now()) {
  const rows = {};
  const skipped = [];
  const take = (table, read) => {
    try {
      const list = read();
      if (list?.length) rows[table] = list;
    } catch (error) {
      skipped.push({ table, reason: String(error?.message ?? error).slice(0, 300) });
    }
  };
  take("NetCableCapacity", () => m.capacity.liveCapacity().cables.map((c) => capacityRow(c, at, LIVE)));
  take("NetResilience", () => {
    const a = m.resilience.liveAudit();
    return a.rows.map((r) => resilienceRow(r, a.model, at, LIVE, { creditsQar: typeof m.resilience.creditsAt === "function" ? m.resilience.creditsAt([r], a.model.mttrHours) : null }));
  });
  take("NetClientHealth", () => m.health.clientHealth({ now: at }).clients.map((c) => clientHealthRow(c, at, LIVE)));
  take("NetIntlCapacity", () => intlLiveRows(m.international, at));
  take("NetRevenueAssurance", () => m.assurance.revenueAssurance({ now: at }).findings.map((f) => findingRow(f, "checked", at, LIVE, { by: f.recovery?.closedBy ?? f.recovery?.by ?? null })));
  return { rows, skipped };
}

/** Every GBI segment now (international.js view: the subsea fault being worked and the twin's cuts). */
export function intlLiveRows(intl, at = Date.now()) {
  const v = intl.view({ now: at });
  const load = intl.INTERNATIONAL?.LOAD ?? {};
  return v.segments.map((s) => intlRow(intlFigures(s, load[s.id]), at, LIVE, { peakShare: peakShareOf(s.id, dohaDay(at)) }));
}

/** A war room's stages as stageRow takes them (war-room.js get(): the stages recorded, their minutes and targets). */
export function warRoomStages(v) {
  const x = { incident: v.mi ?? v.id, room: v.id, kind: v.kind, severity: v.severity ?? null, segment: v.segmentId ?? v.segment?.id ?? null, site: v.site?.id ?? null, title: v.title, region: v.region ?? null };
  return (v.stages ?? [])
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.at)
    .map(({ s, i }) => ({ key: `${v.id}|${s.key}`, row: stageRow(x, { key: s.key, label: s.label, seq: i + 1, startedAt: s.startedAt ?? s.at, endedAt: s.at, minutes: s.durationMin ?? 0, targetMin: s.targetMin ?? null, dueAt: s.dueAt ?? null, owner: s.owner }, LIVE) }));
}

/**
 * Follows the NOC services and writes their rows. `services`: nocServices() ([{ name, events }]); `modules`: the NOC
 * modules (nocModules(), or a test's fixtures with the same functions); `write(table, rows)`: the Fabric client's;
 * `streaming()`: whether the edition streams now. Handlers can be called directly (the tests do); `timers: false` keeps
 * the daily snapshot to `snapshot()` calls.
 */
export function attachNocFeed({ services = [], modules = {}, write, streaming = () => true, now = () => Date.now(), timers = true, debounceMs = 1500, log = console } = {}) {
  const m = modules;
  const state = { handovers: new Map(), rooms: new Map(), stages: new Set(), findings: new Map(), snapshotDay: null, written: 0 };
  const warned = new Set();
  const warn = (what, error) => {
    if (warned.has(what)) return;
    warned.add(what);
    log.warn?.(`[fabric] NOC ${what} not streamed: ${String(error?.message ?? error).slice(0, 200)}`);
  };
  const emit = (table, rows) => {
    if (!rows?.length || !streaming()) return 0;
    write(table, rows);
    state.written += rows.length;
    return rows.length;
  };
  const trim = (collection) => {
    if (collection.size <= MAX_KEPT) return;
    for (const key of [...collection.keys()].slice(0, collection.size - MAX_KEPT)) collection.delete(key);
  };

  // ---- shift handovers: written, sent, acknowledged ----
  const shiftHandover = () => m.handover?.shiftHandover ?? null;
  async function handover({ seed = false } = {}) {
    const ho = shiftHandover();
    if (!ho) return 0;
    const today = dohaDay(now());
    const rows = [];
    for (const s of ho.list?.() ?? []) {
      const known = state.handovers.get(s.id);
      const sent = Boolean(s.delivery?.email || s.delivery?.teams);
      const acked = Boolean(s.ack);
      if (known && known.sent === sent && known.acked === acked) continue;
      state.handovers.set(s.id, { sent, acked });
      // On start, only today's are written again (the timeline shows the history up to yesterday, then today's rows).
      if (seed && dohaDay(toMs(s.createdAt) ?? 0) !== today) continue;
      const h = ho.get?.(s.id);
      if (!h) continue;
      const f = handoverFacts(h);
      if (!known) rows.push(handoverRow(f, "written", toMs(h.createdAt) ?? now(), LIVE));
      if (sent && !known?.sent) rows.push(handoverRow(f, "sent", toMs(h.delivery?.at) ?? now(), LIVE));
      if (acked && !known?.acked) rows.push(handoverRow(f, "acknowledged", toMs(h.ack?.at) ?? now(), LIVE));
    }
    trim(state.handovers);
    return emit("NetHandovers", rows);
  }

  // ---- war rooms: each stage once it is recorded ----
  const warRoomOf = () => m.warRoom?.warRoom ?? null;
  async function warroom({ seed = false } = {}) {
    const wr = warRoomOf();
    if (!wr?.list || !wr?.get) return 0;
    const today = dohaDay(now());
    const list = await wr.list();
    const rows = [];
    for (const s of [...(list?.active ?? []), ...(list?.recent ?? [])]) {
      if (!s?.id || s.source === "records") continue;
      const sig = `${s.status}|${s.stage?.key ?? ""}|${s.restoredAt ?? ""}|${s.rfo?.sentAt ?? ""}`;
      if (state.rooms.get(s.id) === sig) continue;
      state.rooms.set(s.id, sig);
      let v;
      try {
        v = await wr.get(s.id);
      } catch {
        continue;
      }
      const fresh = !seed || dohaDay(toMs(v?.openedAt) ?? 0) === today || v?.status === "active";
      for (const { key, row } of warRoomStages(v ?? {})) {
        if (state.stages.has(key)) continue;
        state.stages.add(key);
        if (fresh) rows.push(row);
      }
    }
    trim(state.rooms);
    if (state.stages.size > MAX_KEPT * 4) state.stages = new Set([...state.stages].slice(-MAX_KEPT * 2));
    return emit("NetRestoreStages", rows);
  }

  // ---- revenue assurance: a finding put in recovery, recovered, dismissed (or reopened by the demo reset) ----
  async function assurance({ seed = false } = {}) {
    if (typeof m.assurance?.revenueAssurance !== "function") return 0;
    const at = now();
    const rows = [];
    for (const f of m.assurance.revenueAssurance({ now: at }).findings ?? []) {
      const before = state.findings.get(f.id);
      if (before === f.status) continue;
      state.findings.set(f.id, f.status);
      if (seed) continue;
      const by = f.recovery?.closedBy ?? f.recovery?.by ?? null;
      rows.push(findingRow(f, before === undefined ? "found" : (STATUS_EVENT[f.status] ?? f.status), at, LIVE, { by, recoveredQar: f.recovery?.recoveredQar ?? null, outcome: before === undefined ? null : (CLOSED_OUTCOME[f.status] ?? null) }));
    }
    trim(state.findings);
    return emit("NetRevenueAssurance", rows);
  }

  // ---- GBI: a subsea fault (or a cut on QNBN's backhaul) changes the segments ----
  async function international() {
    if (typeof m.international?.view !== "function") return 0;
    return emit("NetIntlCapacity", intlLiveRows(m.international, now()));
  }

  // ---- the daily snapshot ----
  async function snapshot({ at = now() } = {}) {
    if (!streaming()) return 0;
    state.snapshotDay = dohaDay(at);
    const { rows, skipped } = nocSnapshotRows(m, at);
    for (const s of skipped) warn(`${s.table} snapshot`, s.reason);
    let n = 0;
    for (const [table, list] of Object.entries(rows)) {
      n += emit(table, list);
      await new Promise((resolve) => setImmediate(resolve));
    }
    for (const r of rows.NetRevenueAssurance ?? []) state.findings.set(r.FindingId, r.Status);
    return n;
  }
  function due(at = now()) {
    return streaming() && state.snapshotDay !== dohaDay(at) && dohaHour(at) >= SNAPSHOT_HOUR;
  }

  // ---- wiring ----
  const guarded = (name, fn) => async (options) => {
    try {
      return await fn(options);
    } catch (error) {
      warn(name, error);
      return 0;
    }
  };
  const handlers = { handover: guarded("handovers", handover), warroom: guarded("war room stages", warroom), "revenue-assurance": guarded("revenue assurance", assurance), international: guarded("GBI segments", international) };
  const emitterOf = (name, fallback) => services.find((s) => s.name === name)?.events ?? fallback ?? null;
  const FALLBACK = { handover: () => shiftHandover(), warroom: () => warRoomOf()?.events, "revenue-assurance": () => m.assurance?.events, international: () => m.international?.events };
  const followed = [];
  for (const [name, run] of Object.entries(handlers)) {
    const events = emitterOf(name, FALLBACK[name]());
    if (typeof events?.on !== "function") continue;
    let timer = null;
    events.on("change", () => {
      clearTimeout(timer);
      timer = setTimeout(() => run(), debounceMs);
      timer.unref?.();
    });
    followed.push(name);
  }
  // What the services hold already is known before their next change (today's handovers and war rooms are written again).
  const ready = (async () => {
    await handlers.handover({ seed: true });
    await handlers.warroom({ seed: true });
    await handlers["revenue-assurance"]({ seed: true });
  })();
  if (timers) {
    const tick = () => {
      if (due()) guarded("daily snapshot", snapshot)();
    };
    setTimeout(tick, 90_000).unref?.();
    setInterval(tick, 15 * 60_000).unref?.();
  }
  return { ...handlers, handover: handlers.handover, warroom: handlers.warroom, assurance: handlers["revenue-assurance"], international: handlers.international, snapshot: guarded("daily snapshot", snapshot), due, ready, state, followed };
}

let started = null;
/**
 * Starts the NOC rows for the app: the NOC modules and services (once the registry has loaded them), written with
 * `write(table, rows)` while `streaming()`. Safe to call once; without Fabric the caller does not call it.
 */
export function startNocFeed({ write, streaming = () => true, log = console } = {}) {
  started ??= (async () => {
    const [modules, services] = await Promise.all([
      nocModules(),
      import("./noc/registry.js")
        .then((r) => r.loadNoc().then(() => r.nocServices()))
        .catch(() => []),
    ]);
    for (const [name, reason] of Object.entries(modules.errors ?? {})) log.warn?.(`[fabric] server/noc/${name} is not available for the NOC rows: ${reason}`);
    const feed = attachNocFeed({ services, modules, write, streaming, log });
    await feed.ready;
    return feed;
  })().catch((error) => {
    log.warn?.(`[fabric] the NOC rows are not streamed: ${String(error?.message ?? error).slice(0, 200)}`);
    return null;
  });
  return started;
}
