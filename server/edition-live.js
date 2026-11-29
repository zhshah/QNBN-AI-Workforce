// Live operations for an edition built on the edition kit: what its monitoring and business systems raise through the
// day, and what the AI agents do about it. Each Doha day gets a plan of alarms (about 60, busiest in the working day)
// drawn from the edition's alarm catalogue (model.alarms, from server/editions/more/<id>.js), each on one of its own
// records. An alarm is raised, its agent takes it within a couple of minutes, works it through its actions, waits for a
// person when it needs an approval, and clears it. The plan is seeded by the edition and the day, so every console and
// the AI see the same operation at the same moment, across restarts. While an alarm is active its record shows the
// alarm's status, a critical or major one is a P1 or P2 case on the SLA clock, and the home page's feed tells each step.
import { createHash } from "node:crypto";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DOHA = 3 * HOUR;
// Alarms an hour (Doha time): quiet overnight, busiest in the working day; about 58 a day.
const RATE = [1.1, 0.9, 0.8, 0.8, 0.9, 1.2, 1.8, 2.6, 3.2, 3.4, 3.4, 3.3, 3.1, 3.1, 3.2, 3.3, 3.4, 3.3, 3.0, 2.7, 2.3, 1.9, 1.6, 1.3];
// How often a template is drawn, by its severity: a critical alarm comes a few times a day.
const WEIGHT = { critical: 0.35, major: 1.2, minor: 1.6, warning: 1.5 };
const RANK = { critical: 0, major: 1, minor: 2, warning: 3 };
export const SEVERITY_LABEL = { critical: "Critical", major: "Major", minor: "Minor", warning: "Warning" };
const PRIORITY = { critical: "P1", major: "P2" };
const MAX_FEED = 40;
const MAX_CACHE = 24;

function random(seed) {
  let a = createHash("sha256").update(String(seed)).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hex = (text) => createHash("sha256").update(text).digest("hex");
const dohaDay = (ms) => new Date(ms + DOHA).toISOString().slice(0, 10);
const dayStart = (ymd) => Date.parse(`${ymd}T00:00:00+03:00`);
const clockOf = (ms) => new Date(ms + DOHA).toISOString().slice(11, 16);
const between = (r, lo, hi) => lo + r() * (hi - lo);
const seconds = (r, lo, hi) => Math.round(between(r, lo, hi)) * 1000;

/** How many alarms come in an hour that averages `lambda` (Knuth's method; the same draw for the same seed). */
function poisson(r, lambda) {
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = r();
  while (p > limit && k < 12) {
    k += 1;
    p *= r();
  }
  return k;
}

// A record is named by its name, else by who it is for (a complaint by its customer, an order by its client).
const nameOf = (row, object) => row?.name ?? row?.title ?? row?.account ?? row?.customer ?? row?.client ?? row?.patient ?? row?.flight ?? object;
const fill = (text, row, object) => String(text ?? "").replaceAll("{id}", object).replaceAll("{name}", nameOf(row, object));

/**
 * One day's alarms, in order: when each is raised, on which record, and when each of its steps happens. A template is
 * not raised again while it is active, and a record carries one alarm at a time.
 */
function dayPlan(pack, m, ymd) {
  const templates = m.alarms ?? [];
  if (!templates.length) return [];
  const r = random(`${pack.id}:live:${ymd}`);
  const start = dayStart(ymd);
  const rows = new Map(m.records.map((t) => [t.id, new Map(t.rows.map((row) => [row.id, row]))]));
  const total = templates.reduce((s, t) => s + WEIGHT[t.severity], 0);
  const busyKey = new Map();
  const busyRecord = new Map();
  const out = [];
  for (let h = 0; h < 24; h++) {
    const times = Array.from({ length: poisson(r, RATE[h]) }, () => Math.floor(r() * 3600)).sort((a, b) => a - b);
    for (const second of times) {
      const t0 = start + h * HOUR + second * 1000;
      let chosen = null;
      for (let attempt = 0; attempt < 8 && !chosen; attempt++) {
        let x = r() * total;
        const t = templates.find((c) => (x -= WEIGHT[c.severity]) < 0) ?? templates.at(-1);
        if ((busyKey.get(t.key) ?? 0) > t0) continue;
        const free = t.objects.filter((o) => rows.get(t.tab)?.has(o) && (busyRecord.get(`${t.tab}:${o}`) ?? 0) <= t0);
        if (free.length) chosen = { t, object: free[Math.floor(r() * free.length)] };
      }
      if (!chosen) continue;
      const { t, object } = chosen;
      const row = rows.get(t.tab).get(object);
      const ack = t0 + seconds(r, 20, 150);
      let at = ack + seconds(r, 50, 210);
      const steps = t.actions.map((text, i) => {
        if (i) at += seconds(r, 100, 420);
        return { at, text: fill(text, row, object) };
      });
      let approval = null;
      let doneAt = at;
      if (t.approval) {
        const askedAt = at + seconds(r, 40, 160);
        approval = { text: fill(t.approval, row, object), askedAt, decidedAt: askedAt + seconds(r, 180, 1080) };
        doneAt = approval.decidedAt;
      }
      const clearAt = Math.max(t0 + seconds(r, t.minutes[0] * 60, t.minutes[1] * 60), doneAt + seconds(r, 120, 420));
      out.push({
        id: `ALM-${hex(`${pack.id}:${ymd}:${out.length}`).slice(0, 6).toUpperCase()}`,
        key: t.key,
        severity: t.severity,
        source: t.source,
        tab: t.tab,
        object,
        name: nameOf(row, object),
        title: fill(t.title, row, object),
        detail: fill(t.detail, row, object),
        status: t.status,
        account: fill(t.account, row, object),
        cause: t.cause,
        agent: t.agent,
        t0,
        ack,
        steps,
        approval,
        clearAt,
        resolve: fill(t.resolve, row, object),
      });
      busyKey.set(t.key, clearAt);
      busyRecord.set(`${t.tab}:${object}`, clearAt);
    }
  }
  return out;
}

const cache = new Map();
function planOf(pack, m, ymd) {
  const key = `${pack.id}|${pack.createdAt ?? "built-in"}|${m.alarms.length}|${ymd}`;
  let plan = cache.get(key);
  if (!plan) {
    plan = dayPlan(pack, m, ymd);
    if (cache.size >= MAX_CACHE) cache.clear();
    cache.set(key, plan);
  }
  return plan;
}

/** Where an active alarm stands at `now`, in a line a person reads. */
function stateOf(o, now, agent) {
  if (now < o.ack) return { state: "new", text: `Raised by ${o.source}` };
  if (o.approval && now >= o.approval.askedAt && now < o.approval.decidedAt) return { state: "awaiting_approval", text: `Waiting for a person: ${o.approval.text}` };
  const done = o.steps.filter((s) => s.at <= now);
  if (o.approval && now >= o.approval.decidedAt) return { state: "in_progress", text: `Approved in Microsoft Teams: ${agent} is finishing the work` };
  if (!done.length) return { state: "acknowledged", text: `${agent} has taken it` };
  return { state: "in_progress", text: `${agent} ${done.at(-1).text}` };
}
const STATE_LABEL = { new: "New", acknowledged: "Acknowledged", in_progress: "In progress", awaiting_approval: "Waiting for approval", cleared: "Cleared" };

/** An alarm as the screens and the AI show it (`now` decides its state). */
function viewOf(o, now, agentName, causeLabel) {
  const agent = agentName(o.agent);
  const active = o.clearAt > now;
  const s = active ? stateOf(o, now, agent) : { state: "cleared", text: `Cleared at ${clockOf(o.clearAt)}: ${o.resolve}` };
  return {
    id: o.id,
    key: o.key,
    severity: o.severity,
    severityLabel: SEVERITY_LABEL[o.severity],
    source: o.source,
    tab: o.tab,
    object: o.object,
    name: o.name,
    title: o.title,
    detail: o.detail,
    status: o.status,
    account: o.account,
    cause: o.cause,
    causeLabel: causeLabel(o.cause),
    agent: o.agent,
    agentName: agent,
    openedAt: new Date(o.t0).toISOString(),
    clock: clockOf(o.t0),
    state: s.state,
    stateLabel: STATE_LABEL[s.state],
    stateText: s.text,
    steps: [{ at: o.ack, text: `${agent} took it` }, ...o.steps.map((x) => ({ at: x.at, text: `${agent} ${x.text}` })), ...(o.approval ? [{ at: o.approval.askedAt, text: `Asked a person: ${o.approval.text}` }, { at: o.approval.decidedAt, text: "Approved in Microsoft Teams" }] : []), { at: o.clearAt, text: `Cleared: ${o.resolve}` }]
      .filter((x) => x.at <= now)
      .map((x) => ({ clock: clockOf(x.at), text: x.text })),
    approval: o.approval?.text ?? null,
    expectedClearAt: active ? new Date(o.clearAt).toISOString() : null,
    clearedAt: active ? null : new Date(o.clearAt).toISOString(),
    minutes: Math.max(0, Math.round((Math.min(now, o.clearAt) - o.t0) / MIN)),
  };
}

/**
 * The edition's live operation at `now` (null when its model has no alarms): the active alarms (most severe first), the
 * feed of what happened (newest first), today's counts, the cases the active critical and major alarms opened, today's
 * alarms (for the records page) and which records an active alarm is on.
 */
export function liveOf(pack, m, now = Date.now()) {
  if (!m?.alarms?.length) return null;
  const today = dohaDay(now);
  const start = dayStart(today);
  const yesterday = dohaDay(start - 12 * HOUR);
  const raised = [...planOf(pack, m, yesterday), ...planOf(pack, m, today)].filter((o) => o.t0 <= now);
  const agentName = (k) => pack.agents?.[k]?.name ?? k;
  const causeLabel = (k) => m.causes?.items?.find((c) => c.key === k)?.label ?? null;
  const active = raised
    .filter((o) => o.clearAt > now)
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.t0 - a.t0)
    .map((o) => viewOf(o, now, agentName, causeLabel));

  const events = [];
  for (const o of raised) {
    const agent = agentName(o.agent);
    const base = { alarmId: o.id, severity: o.severity, object: o.object, title: o.title, agent: o.agent, agentName: agent };
    const add = (at, kind, text) => at <= now && events.push({ ...base, at, kind, text });
    add(o.t0, "raised", `${SEVERITY_LABEL[o.severity]} alarm from ${o.source}: ${o.title}`);
    add(o.ack, "taken", `${agent} took ${o.id} (${o.object})`);
    for (const s of o.steps) add(s.at, "action", `${agent} ${s.text}`);
    if (o.approval) {
      add(o.approval.askedAt, "approval", `Waiting for a person: ${o.approval.text}`);
      add(o.approval.decidedAt, "approved", `Approved in Microsoft Teams (${o.id})`);
    }
    add(o.clearAt, "cleared", `${o.id} cleared: ${o.resolve}`);
  }
  events.sort((a, b) => b.at - a.at);
  const feed = events.slice(0, MAX_FEED).map((e) => ({ ...e, at: new Date(e.at).toISOString(), clock: clockOf(e.at) }));

  const yy = today.slice(2, 4);
  const queue = active
    .filter((a) => PRIORITY[a.severity])
    .map((a) => {
      const priority = PRIORITY[a.severity];
      const opened = Date.parse(a.openedAt);
      const due = opened + (m.queue?.sla?.[priority] ?? (priority === "P1" ? 4 : 12)) * HOUR;
      const n = 10_000 + ((parseInt(hex(a.id).slice(0, 4), 16) * 7) % 89_999);
      return { id: `${m.queue?.prefix ?? "CS"}-${yy}-${n}`, priority, account: a.account, title: a.title, cause: a.cause, causeLabel: a.causeLabel, agent: a.agent, openedAt: a.openedAt, dueAt: new Date(due).toISOString(), overdue: due < now, alarmId: a.id };
    });

  const onRecord = new Map();
  for (const a of active) if (!onRecord.has(`${a.tab}:${a.object}`)) onRecord.set(`${a.tab}:${a.object}`, a);
  const todays = raised.filter((o) => o.t0 >= start);
  const count = (severity) => active.filter((a) => a.severity === severity).length;
  return {
    active,
    feed,
    queue,
    onRecord,
    today: todays.sort((a, b) => b.t0 - a.t0).map((o) => viewOf(o, now, agentName, causeLabel)),
    counts: {
      active: active.length,
      critical: count("critical"),
      major: count("major"),
      minor: count("minor"),
      warning: count("warning"),
      waiting: active.filter((a) => a.state === "awaiting_approval").length,
      raisedToday: todays.length,
      clearedToday: todays.filter((o) => o.clearAt <= now).length,
    },
  };
}

/**
 * What the plan raises in the next `hours` (Foresight's view of the edition: its early warnings come true later). Each
 * with when it is due, how likely the model rates it and what it would cost if nobody acted.
 */
export function upcomingOf(pack, m, now = Date.now(), hours = 8) {
  if (!m?.alarms?.length) return [];
  const today = dohaDay(now);
  const tomorrow = dohaDay(dayStart(today) + 36 * HOUR);
  const until = now + hours * HOUR;
  const rank = { critical: 0, major: 1, minor: 2, warning: 3 };
  return [...planOf(pack, m, today), ...planOf(pack, m, tomorrow)]
    .filter((o) => o.t0 > now + 10 * MIN && o.t0 <= until && o.severity !== "warning")
    .sort((a, b) => rank[a.severity] - rank[b.severity] || a.t0 - b.t0)
    .map((o) => {
      const r = random(`${o.id}:forecast`);
      return { id: o.id, key: o.key, severity: o.severity, source: o.source, tab: o.tab, object: o.object, name: o.name, title: o.title, detail: o.detail, account: o.account, cause: o.cause, agent: o.agent, dueAt: new Date(o.t0).toISOString(), clock: clockOf(o.t0), probability: Math.round((o.severity === "critical" ? 0.62 + r() * 0.2 : 0.7 + r() * 0.23) * 100) / 100 };
    });
}
