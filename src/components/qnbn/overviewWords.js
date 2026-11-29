/**
 * The Executive overview's words (Telecommunications): what QNBN's AI workforce did and delivered, said in business
 * terms, from the overview's records and the workforce's day (GET /api/noc/workforce/today). Pure functions (no React,
 * no requests), so the page and its tests word everything the same way.
 */

// QNBN's agents by their role in the runbooks, with the names they ship with: the running edition's names win.
export const AGENT_NAMES = { concierge: "Layla", frontoffice: "Reem", transport: "Karim", operations: "Yousef", finance: "Amira", hr: "Hana", it: "Sam", x_aya: "Aya", x_basel: "Basel", x_lina: "Lina", x_ziad: "Ziad", x_rania: "Rania" };
const SPECIALIST_REFS = new Set(["aya", "basel", "lina", "ziad", "rania"]);

// The partners QNBN's runbooks work with behind the figures: the maintenance contractor and the permits authority.
export const PARTNERS = { contractor: "Gulf FiberWorks", permits: "Ashghal" };

// ---- numbers ----
const finite = (n) => n != null && n !== "" && Number.isFinite(Number(n));
export const int = (n) => (finite(n) ? Math.round(Number(n)).toLocaleString("en-US") : "—");
export const plural = (n, one, many = `${one}s`) => `${int(n)} ${Math.round(Number(n)) === 1 ? one : many}`;
/** A share (0-1) as a percentage: 0.914 → "91.4%". */
export const pct = (v, digits = 1) => (finite(v) ? `${(Number(v) * 100).toFixed(digits)}%` : "—");

/** Money as the headlines show it: QAR 4,200 · QAR 96.0K · QAR 1.84M · QAR 39.9M. */
export function qar(n) {
  if (!finite(n)) return "—";
  const v = Number(n);
  const a = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (a >= 1e6) return `${sign}QAR ${(a / 1e6).toFixed(a >= 1e8 ? 0 : a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e4) return `${sign}QAR ${(a / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;
  return `${sign}QAR ${Math.round(a).toLocaleString("en-US")}`;
}

/** Hours of people's time: "37.5 h", "4 h", "120 h". */
export function hoursText(h) {
  if (!finite(h)) return "—";
  const v = Number(h);
  return v >= 10 ? `${Math.round(v).toLocaleString("en-US")} h` : `${String(Math.round(v * 10) / 10)} h`;
}

// ---- the agents ----
/** The running app's key for an agent: a specialist's ref ("aya") becomes its agent key ("x_aya"). */
export const agentKey = (ref) => {
  const r = String(ref ?? "").trim();
  return SPECIALIST_REFS.has(r) ? `x_${r}` : r;
};

/**
 * The team's agent for a key, a specialist's ref, a name or an agent-like object ("x_aya", "aya", "Aya", { key }); one of
 * QNBN's agents the team does not list is known by the name it ships with.
 */
export function findAgent(agents = [], ref) {
  if (ref == null || ref === "") return null;
  if (typeof ref === "object") return findAgent(agents, ref.key ?? ref.ref ?? ref.name) ?? (ref.name ? { ...ref, key: agentKey(ref.key ?? ref.ref ?? "") || null } : null);
  const key = agentKey(ref);
  const lower = String(ref).trim().toLowerCase();
  const found = agents.find((a) => a.key === key) ?? agents.find((a) => a.name && a.name.toLowerCase() === lower);
  if (found) return found;
  const known = AGENT_NAMES[key] ? key : Object.keys(AGENT_NAMES).find((k) => AGENT_NAMES[k].toLowerCase() === lower);
  return known ? { key: known, name: AGENT_NAMES[known] } : null;
}

/** An agent's name: the team's, else the name it ships with, else what was given. */
export function nameOf(agents, ref) {
  return findAgent(agents, ref)?.name ?? (typeof ref === "object" ? (ref?.name ?? "") : String(ref ?? ""));
}

/** Names as a sentence: "Yousef", "Yousef and Karim", "Yousef, Karim and Aya". */
export function joinNames(names) {
  const list = [...new Set((names ?? []).filter(Boolean))];
  if (list.length <= 1) return list[0] ?? "";
  return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

const story = (agents, text) => ({ agents, text });

/**
 * What the AI workforce delivered behind each headline tile: the agents who did it (keys, in the order they are named)
 * and one sentence. `o` is QNBN's overview, `hist` the last 30 days (its totals), `months` the revenue months, `today`
 * the workforce's day (or null: then `missions` and `staffHours`, the console's own count, stand in).
 */
export function tileStories({ o, hist = null, months = [], today = null, missions = null, staffHours = null, agents = [] }) {
  const n = (ref) => nameOf(agents, ref);
  const p = o?.tickets?.byPriority ?? {};
  const urgent = (p.P1 ?? 0) + (p.P2 ?? 0);
  const routine = (p.P3 ?? 0) + (p.P4 ?? 0);
  const majors = hist?.totals?.majors ?? null;
  const last = months?.at?.(-1) ?? null;
  const open = o?.orders?.open ?? 0;
  const onTrack = Math.max(0, open - (o?.orders?.atRisk ?? 0));
  const done = today?.totals?.completed ?? missions?.done ?? null;
  // People's time back is the value ledger's, as "Success, measured" says it; the workforce's day stands in until it is read.
  const back = staffHours ?? today?.value?.hoursReturned;
  const busiest = (today?.byAgent ?? [])
    .filter((a) => (a.completed ?? 0) + (a.running ?? 0) > 0)
    .sort((a, b) => (b.completed ?? 0) - (a.completed ?? 0) || (b.running ?? 0) - (a.running ?? 0))
    .slice(0, 3)
    .map((a) => findAgent(agents, a)?.key ?? agentKey(a.key));
  const faults = !o?.tickets?.open
    ? story(["operations", "concierge"], `${n("operations")} and ${n("concierge")}: every service is up`)
    : !routine
      ? story(["operations"], `${n("operations")} on ${int(urgent)} urgent`)
      : !urgent
        ? story(["concierge"], `${n("concierge")} on ${int(routine)} · none urgent`)
        : story(["operations", "concierge"], `${n("operations")} on ${int(urgent)} urgent · ${n("concierge")} on ${int(routine)}`);
  return {
    availability: story(["operations", "x_aya"], majors ? `${n("operations")} and ${n("x_aya")} restored ${plural(majors, "major incident")}` : `${n("operations")} and ${n("x_aya")} on every cable, around the clock`),
    services: story(["frontoffice"], o?.orders ? `${n("frontoffice")} delivered ${int(o.orders.delivered90)} new in 90 days` : `${n("frontoffice")} delivers every new service`),
    faults,
    repairs: story(["operations", "transport"], `${n("operations")} and ${n("transport")} with ${PARTNERS.contractor}`),
    supply: story(["frontoffice", "x_basel"], `${n("frontoffice")} and ${n("x_basel")}, with ${PARTNERS.permits} permits`),
    revenue: story(["finance"], last ? `${n("finance")} billed ${int(last.services)} services` : `${n("finance")} bills every service`),
    orders: story(["frontoffice"], `${n("frontoffice")} delivering ${int(onTrack)} on track`),
    value: story(busiest.length ? busiest : ["operations", "frontoffice", "finance"], done == null ? "Counting the day's missions…" : `${plural(done, "mission")} done${finite(back) && back > 0 ? ` · ${hoursText(back)} back to people` : ""}`),
  };
}

/** The words under each chart: what the agents did with what it shows, and who (agent keys). */
export function chartStories({ o, hist = null, months = [], agents = [] }) {
  const n = (ref) => nameOf(agents, ref);
  const t = hist?.totals ?? null;
  const within = hist?.averages?.withinSlaPct;
  const last = months?.at?.(-1) ?? null;
  return {
    days: story(["operations", "transport"], t ? `${n("operations")} and ${n("transport")}: ${int(t.repaired)} repairs${finite(within) ? `, ${Number(within).toFixed(1)}% inside the SLA` : ""}` : "last 30 days"),
    hours: story(["x_aya", "operations"], `${n("x_aya")} reads every cable each minute${t ? ` · ${plural(t.alarms24h, "alarm")} triaged` : ""}`),
    causes: story(["x_basel"], `90 days · ${n("x_basel")} tracks ${o?.permits ? plural(o.permits.active, "dig") : "the digs"} near the fibre today`),
    revenue: story(["finance"], last ? `${qar(last.mrc)} billed this month by ${n("finance")}` : `billed by ${n("finance")}`),
    orders: story(["frontoffice", "x_basel", "transport"], o?.orders ? `${n("frontoffice")} moves ${plural(o.orders.open, "order")} to handover · ${int(o.orders.delivered90)} delivered in 90 days` : `${n("frontoffice")} moves every order to handover`),
    queue: story(["operations", "transport"], `${int(o?.tickets?.open ?? 0)} open · ${n("operations")} and ${n("transport")} on every repair clock`),
  };
}

/**
 * The agents on shift, busiest first: what each is doing now, its running and finished missions today and the mission
 * to open. From the workforce's day when there is one, else from the console's own missions: `work` is
 * [{ agent, running, completed, now, missionId, onCall }].
 */
export function onShift({ today = null, agents = [], work = [] }) {
  const rows = today?.byAgent?.length
    ? today.byAgent.map((a) => {
        const t = findAgent(agents, a);
        return { key: t?.key ?? agentKey(a.key), name: a.name ?? t?.name ?? nameOf(agents, a.key), title: a.title ?? t?.title ?? "", portrait: a.portrait ?? t?.portrait ?? null, running: a.running ?? 0, completed: a.completed ?? 0, now: a.now || null, missionId: a.missionId ?? null, onCall: false };
      })
    : work.map((w) => ({ key: w.agent.key, name: w.agent.name, title: w.agent.title ?? "", portrait: w.agent.portrait ?? null, running: w.running ?? 0, completed: w.completed ?? 0, now: w.now || (w.onCall ? "On a call" : null), missionId: w.missionId ?? null, onCall: Boolean(w.onCall) }));
  const busy = (r) => (r.running > 0 || r.onCall ? 2 : r.now ? 1 : 0);
  return rows.filter((r) => r.key || r.name).sort((a, b) => busy(b) - busy(a) || b.running - a.running || b.completed - a.completed || String(a.name).localeCompare(String(b.name)));
}

/**
 * Who the agents worked with, as counts and names, whichever shape the day gives: numbers, or lists of people
 * ({ name, role }), partners' agents and clients ({ name, org }: the organisation is what an executive knows them by).
 */
export function castOf(cast) {
  const label = (p, person) => (typeof p === "string" ? p : person ? [p?.name, p?.role].filter(Boolean).join(", ") : (p?.org ?? p?.name ?? ""));
  const one = (x, person = false) => {
    if (!Array.isArray(x)) return { count: finite(x) ? Number(x) : 0, names: [] };
    const names = [...new Set(x.map((p) => label(p, person)).filter(Boolean))];
    return { count: person ? x.length : names.length || x.length, names };
  };
  return { people: one(cast?.people, true), partners: one(cast?.partners), customers: one(cast?.customers) };
}

/** The day in one line: "23 missions done · 6 running · 2 waiting on people · 1 needs attention". */
export function dayLine(today, fallback = null) {
  const t = today?.totals;
  if (!t) return fallback ? `${plural(fallback.done, "mission")} done · ${int(fallback.running)} running` : "";
  const parts = [`${plural(t.completed ?? 0, "mission")} done`, `${int(t.running ?? 0)} running`];
  if (t.waitingOnPeople) parts.push(`${int(t.waitingOnPeople)} waiting on people`);
  if (t.needsAttention) parts.push(`${int(t.needsAttention)} ${t.needsAttention === 1 ? "needs" : "need"} attention`);
  return parts.join(" · ");
}
