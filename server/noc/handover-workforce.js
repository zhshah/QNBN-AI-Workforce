// The AI workforce on the NOC's shift (Telecommunications edition): the agents the NOC works with (Yousef, Karim, Layla,
// Rania, Amira, Sam, Aya, Basel, Ziad and Hana), what each is doing now, its missions running and done today, the
// people, partners and clients in the loop, the approvals waiting for a person and its latest outcomes; the hand-offs
// between agents, people and partners as they happen; and what the AI workforce did in a shift, for the handover. The
// missions are read as the workforce foundation's mission cards (server/noc/workforce.js missionCard) when it is there,
// else as cards built here from the missions themselves; the shift and the duty NOC manager come from the handover's
// rota. The board's functions are pure (cards in, board out): the live ones read the missions and the NOC's systems.
import { TELECOM } from "../industry-telecom.js";
import { CLIENTS, dohaDay, dohaMidnight } from "../qnbn-data.js";
import { nextSlot, onCallRoster, shiftAt } from "./handover.js";

const FINAL = new Set(["completed", "rejected", "cancelled"]);
const OPEN = (status) => !FINAL.has(status);
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const ms = (v) => (typeof v === "number" ? v : v ? Date.parse(v) : NaN);
const iso = (t) => (Number.isFinite(t) ? new Date(t).toISOString() : null);
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const SPECIALIST = Object.fromEntries(TELECOM.specialists.map((s) => [s.ref, s]));
const PACK = new Map(TELECOM.contacts.map((c) => [c.key, c]));
const CLIENT_NAMES = new Set(CLIENTS.flatMap((c) => [c.name, c.short]));
const CLIENT_CONTACTS = new Set(CLIENTS.map((c) => c.contact).filter(Boolean));
const QNBN = /Qatar National Broadband|^QNBN$/i;

// ---------- the crew ----------
/** The AI workforce the NOC works with, in the order the board shows them, and what each looks after. */
export const NOC_CREW = [
  { ref: "operations", focus: "Incidents", watching: "Watching every alarm and the RFTS, ready to correlate the next storm" },
  { ref: "transport", focus: "Field dispatch", watching: "Crews and contractors on call, ready to dispatch" },
  { ref: "concierge", focus: "Clients · service desk", watching: "Answering the clients on every channel" },
  { ref: "rania", focus: "Clients · incident communications", watching: "No client update due" },
  { ref: "finance", focus: "SLA and the CRA", watching: "Keeping the SLA clocks and the CRA's QoS figures" },
  { ref: "it", focus: "Cyber", watching: "Watching the security alerts with the SOC" },
  { ref: "aya", focus: "Network twin", watching: "Watching the twin: OTDR trends, DAS and the closures' sensors" },
  { ref: "basel", focus: "Permits", watching: "Watching the dig permits near the trunks" },
  { ref: "ziad", focus: "Partners", watching: "Gulf FiberWorks and Gulf MEP Services on 24/7 call-out" },
  { ref: "hr", focus: "On-call", watching: "Keeping the on-call roster full" },
];

/** The crew with this copy's agent keys, names and portraits (an edition specialist is an Agent Studio agent here). */
export function crewOf(agents = {}) {
  return NOC_CREW.map((m) => {
    const sp = SPECIALIST[m.ref];
    if (!sp) {
      const a = agents[m.ref];
      const pack = TELECOM.agents[m.ref];
      return { ...m, key: m.ref, name: a?.industry === "telecom" ? a.name : (pack?.name ?? a?.name ?? m.ref), title: a?.industry === "telecom" ? a.title : (pack?.title ?? a?.title ?? ""), portrait: null, specialist: false };
    }
    const found = Object.entries(agents).find(([, a]) => a?.custom && a.name === sp.name && (!a.industry || a.industry === "telecom"));
    return { ...m, key: found?.[0] ?? `x_${m.ref}`, name: sp.name, title: sp.title, portrait: sp.portrait ?? `/agents/${m.ref}.webp`, specialist: true };
  });
}

// ---------- mission cards (when the workforce foundation is not there) ----------
// Minutes of staff time each kind of step saves (calls, bookings, messages, records): the hours the workforce returns.
const STEP_MINUTES = { partner: 15, email: 6, whatsapp: 4, sms: 3, call: 12, human: 6, approval: 5, data: 10, task: 6, d365: 5, record: 6, decide: 5, crm: 5, each: 10, vendor: 10, condition: 1, end: 0 };
const kindOfContact = (key, c) => (!c ? "person" : CLIENT_CONTACTS.has(key) || (CLIENT_NAMES.has(c.organisation) && !/Gulf FiberWorks|Gulf MEP|Civil/i.test(c.organisation ?? "") && key !== "c_ashghal_engineer") ? "customer" : !c.organisation || QNBN.test(c.organisation) ? "person" : "partner");

/**
 * A mission as a card of the foundation's shape: its lead, steps with who acts, the cast (agents, people, partners,
 * clients), what waits for a person and its outcome. `agents`, `contacts` and `partners` are the app's directories.
 */
export function cardOf(w, { agents = {}, contacts = {}, partners = () => null } = {}) {
  const scenario = w.data?.scenario ?? null;
  const stepById = new Map((scenario?.steps ?? []).map((s) => [s.id, s]));
  const visit = new Map((w.data?.visits ?? []).map((v) => [v.key, stepById.get(v.stepId) ?? null]));
  const agentOf = (key) => (agents[key] ? { key, name: agents[key].name, title: agents[key].title ?? "", portrait: agents[key].portrait ?? null } : null);
  const cast = { agents: new Map(), people: new Map(), partners: new Map(), customers: new Map() };
  const lead = agentOf(w.lead) ?? { key: w.lead, name: w.lead, title: "", portrait: null };
  cast.agents.set(lead.key, lead);
  const personOf = (key) => {
    const c = contacts[key] ?? PACK.get(key) ?? null;
    if (!c) return null;
    const kind = kindOfContact(key, c);
    return { kind, name: c.name, org: c.organisation ?? null, role: c.role ?? null };
  };
  const steps = (w.steps ?? []).map((s) => {
    const def = visit.get(s.key) ?? null;
    const a = agentOf(s.actor);
    if (a) cast.agents.set(a.key, a);
    let actor = a ? { kind: "agent", name: a.name, org: null, key: a.key } : { kind: "system", name: s.actor ?? "System", org: null };
    const via = a ? { key: a.key, name: a.name } : null;
    if (def?.type === "partner") {
      const p = partners(def.partner);
      actor = { kind: "partner", name: p?.name ?? def.partner, org: p?.organisation ?? null, via };
      cast.partners.set(actor.name, { name: actor.name, org: actor.org });
    } else if (["email", "sms", "whatsapp", "call", "human"].includes(def?.type)) {
      const who = personOf(def.to ?? def.contact);
      if (who) {
        actor = { kind: who.kind, name: who.name, org: who.org, via };
        cast[who.kind === "customer" ? "customers" : who.kind === "partner" ? "partners" : "people"].set(who.name, who.kind === "person" ? { name: who.name, role: who.role } : { name: who.name, org: who.org });
      }
    } else if (def?.type === "approval" && s.status !== "pending") {
      actor = { kind: "person", name: "Duty NOC manager", org: null, via };
      cast.people.set("Duty NOC manager", { name: "Duty NOC manager", role: "Approver" });
    }
    return { key: s.key, title: s.title, type: def?.type ?? "task", status: s.status, actor, detail: s.detail ?? null, at: s.at ?? null };
  });
  const minutes = steps.filter((s) => s.status === "done").reduce((sum, s) => sum + (STEP_MINUTES[s.type] ?? 5), 0);
  const waiting = (w.access?.pending ?? []).map((p) => ({ stepKey: p.step ?? null, kind: p.task ? "person" : "approval", title: p.what, who: p.assignee ?? p.nominee ?? "A person", actions: { approve: "approve", decline: "reject" } }));
  const value = w.data?.context?.value ?? null;
  return {
    id: w.id,
    title: w.title,
    status: w.status,
    statusText: w.statusText ?? null,
    context: w.data?.context ?? null,
    startedAt: w.createdAt,
    updatedAt: w.updatedAt ?? w.createdAt,
    outcome: FINAL.has(w.status) || w.status === "needs_attention" ? (w.statusText ?? null) : null,
    lead,
    steps,
    cast: { agents: [...cast.agents.values()], people: [...cast.people.values()], partners: [...cast.partners.values()], customers: [...cast.customers.values()] },
    waiting,
    value: value ? { ...value, hoursReturned: value.hoursReturned ?? round(minutes / 60, 2) } : minutes ? { revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 0, hoursReturned: round(minutes / 60, 2) } : null,
  };
}

// ---------- the board ----------
const involves = (card, key) => card.lead?.key === key || (card.cast?.agents ?? []).some((a) => a.key === key);
// A step is the agent's own when it acts on it, or when it is the agent behind a person's, partner's or client's step.
const actsOn = (s, m) => !s.planned && ((s.actor?.kind === "agent" && (s.actor.key === m.key || s.actor.name === m.name)) || s.actor?.via?.key === m.key || (s.actor?.via?.name && s.actor.via.name === m.name));
const dayOf = (card) => ms(card.updatedAt ?? card.startedAt);
// The NOC's day on the board: since midnight, or since the shift under way started when that was earlier (a night shift).
const windowStart = (now) => Math.min(dohaMidnight(dohaDay(now)), shiftAt(now).start);
const uniqueBy = (list, key) => [...new Map(list.filter(Boolean).map((x) => [key(x), x])).values()];
const sumValue = (cards) => {
  const v = { revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 0, hoursReturned: 0 };
  for (const c of cards) for (const k of Object.keys(v)) v[k] += Number(c.value?.[k]) || 0;
  v.hoursReturned = round(v.hoursReturned, 1);
  return v;
};

/**
 * Each crew member's card from the mission cards: what it is doing now (its own step under way, the mission it leads,
 * or what it watches), its missions running and done today, the people, partners and clients in the loop, what waits
 * for a person on the missions it leads, and its latest outcomes. `watch` = { ref: "what it watches now" }.
 */
export function crewBoard(cards, { crew = crewOf(), now = Date.now(), watch = {} } = {}) {
  const since = windowStart(now);
  return crew.map((m) => {
    const mine = cards.filter((c) => involves(c, m.key));
    const running = mine.filter((c) => OPEN(c.status));
    const recent = mine.filter((c) => OPEN(c.status) || dayOf(c) >= since);
    const done = recent.filter((c) => c.status === "completed");
    const newest = (list) => list.sort((a, b) => (ms(b.s.at) || dayOf(b.c)) - (ms(a.s.at) || dayOf(a.c)))[0];
    const stepsOf = (test) => running.flatMap((c) => (c.steps ?? []).filter((s) => test(s)).map((s) => ({ c, s })));
    const step = newest(stepsOf((s) => ["running", "waiting"].includes(s.status) && actsOn(s, m)));
    const led = running.filter((c) => c.lead?.key === m.key).sort((a, b) => dayOf(b) - dayOf(a))[0];
    // In a mission without a step of its own under way: the step it did last there, else the one it takes next.
    const last = step || led ? null : newest(stepsOf((s) => s.status === "done" && actsOn(s, m)));
    const next = step || led || last ? null : running.flatMap((c) => (c.steps ?? []).filter((s) => s.planned && actsOn({ ...s, planned: false }, m)).slice(0, 1).map((s) => ({ c, s })))[0];
    const nowLine = step
      ? { text: step.s.title, detail: step.s.detail ?? null, status: step.s.status, missionId: step.c.id, mission: step.c.title }
      : led
        ? { text: led.statusText || led.title, detail: null, status: led.status, missionId: led.id, mission: led.title }
        : last
          ? { text: last.s.title, detail: last.s.detail ?? null, status: "done", missionId: last.c.id, mission: last.c.title }
          : next
            ? { text: next.s.title, detail: null, status: "next", missionId: next.c.id, mission: next.c.title }
            : { text: watch[m.ref] ?? m.watching, detail: null, status: "watching", missionId: null, mission: null };
    const castOf = (field) => uniqueBy(recent.flatMap((c) => c.cast?.[field] ?? []), (x) => x.name).slice(0, 8);
    const waiting = recent.filter((c) => c.lead?.key === m.key && OPEN(c.status)).flatMap((c) => (c.waiting ?? []).map((x) => ({ ...x, missionId: c.id, mission: c.title })));
    return {
      ref: m.ref,
      key: m.key,
      name: m.name,
      title: m.title,
      portrait: m.portrait,
      focus: m.focus,
      now: nowLine,
      running: running.length,
      completed: done.length,
      missions: recent.sort((a, b) => Number(OPEN(b.status)) - Number(OPEN(a.status)) || dayOf(b) - dayOf(a)).slice(0, 4).map((c) => ({ id: c.id, title: c.title, status: c.status, statusText: c.statusText, lead: c.lead?.key === m.key })),
      people: castOf("people"),
      partners: castOf("partners"),
      customers: castOf("customers"),
      waiting,
      outcomes: done.sort((a, b) => dayOf(b) - dayOf(a)).slice(0, 3).map((c) => ({ missionId: c.id, text: clip(c.outcome ?? c.statusText ?? c.title, 160), at: c.updatedAt })),
      value: sumValue(done.filter((c) => c.lead?.key === m.key)),
    };
  });
}

/**
 * The hand-offs as they happen: on each mission, every time the work passes from one actor to another: an agent to
 * another agent, or an agent to a person, a partner's agent or a client (the agent behind the step hands it over;
 * `after` is the agent who had the work before it, when another), newest first.
 */
export function handoffsOf(cards, { limit = 14, since = 0 } = {}) {
  const out = [];
  const asAgent = (a) => (a ? { kind: "agent", name: a.name, org: null, key: a.key ?? null } : null);
  for (const c of cards) {
    let agent = asAgent(c.lead);
    for (const s of c.steps ?? []) {
      if (s.planned || !["done", "running", "waiting", "failed", "preview"].includes(s.status) || !s.actor) continue;
      const at = ms(s.at) || dayOf(c);
      const push = (from, to, after = null) => from && to && from.name !== to.name && at >= since && out.push({ id: `${c.id}:${s.key}`, at: iso(at), missionId: c.id, mission: c.title, from, to: { kind: to.kind, name: to.name, org: to.org ?? null }, after: after && after.name !== from.name ? after : null, text: s.title, status: s.status });
      if (s.actor.kind === "agent") {
        push(agent, s.actor);
        agent = asAgent(s.actor);
      } else {
        const via = s.actor.via ? asAgent(s.actor.via) : agent;
        push(via, s.actor, agent);
        if (via) agent = via;
      }
    }
  }
  return out.sort((a, b) => ms(b.at) - ms(a.at) || a.id.localeCompare(b.id)).slice(0, limit);
}

/**
 * What the AI workforce did in a shift ([from, to]): the missions that ran in it, their outcomes, the hours returned and
 * the value, who was in the loop, and what is still waiting for a person (the incoming duty manager's approvals).
 */
export function shiftSummary(cards, { from, to, now = Date.now() } = {}) {
  const end = Math.min(to ?? now, now);
  const inShift = cards.filter((c) => ms(c.startedAt) < end && (dayOf(c) >= from || OPEN(c.status)));
  const completed = inShift.filter((c) => c.status === "completed");
  const running = inShift.filter((c) => OPEN(c.status) && c.status !== "needs_attention");
  const attention = inShift.filter((c) => c.status === "needs_attention");
  const people = uniqueBy(inShift.flatMap((c) => c.cast?.people ?? []), (x) => x.name);
  const partners = uniqueBy(inShift.flatMap((c) => c.cast?.partners ?? []), (x) => x.name);
  const customers = uniqueBy(inShift.flatMap((c) => c.cast?.customers ?? []), (x) => x.name);
  const byLead = new Map();
  for (const c of inShift) {
    const k = c.lead?.key ?? "?";
    const e = byLead.get(k) ?? { key: k, name: c.lead?.name ?? k, missions: 0, completed: 0 };
    e.missions++;
    if (c.status === "completed") e.completed++;
    byLead.set(k, e);
  }
  const value = sumValue(completed);
  return {
    from: iso(from),
    to: iso(end),
    missions: inShift
      .sort((a, b) => ms(b.startedAt) - ms(a.startedAt))
      .slice(0, 20)
      .map((c) => ({ id: c.id, title: clip(c.title, 140), lead: c.lead?.name ?? null, leadKey: c.lead?.key ?? null, status: c.status, statusText: clip(c.statusText, 160), outcome: c.outcome ? clip(c.outcome, 200) : null, startedAt: c.startedAt, updatedAt: c.updatedAt, context: c.context ? { kind: c.context.kind, id: c.context.id, label: c.context.label ?? null } : null, hoursReturned: c.value?.hoursReturned ?? null })),
    counts: { missions: inShift.length, completed: completed.length, running: running.length, attention: attention.length },
    outcomes: completed
      .sort((a, b) => dayOf(b) - dayOf(a))
      .slice(0, 8)
      .map((c) => ({ missionId: c.id, lead: c.lead?.name ?? null, text: clip(c.outcome ?? c.statusText ?? c.title, 200), at: c.updatedAt })),
    hoursReturned: value.hoursReturned,
    value,
    cast: { people: people.map((p) => p.name), partners: partners.map((p) => p.name), customers: customers.map((p) => p.name) },
    waiting: inShift.filter((c) => OPEN(c.status)).flatMap((c) => (c.waiting ?? []).filter((x) => x.actions).map((x) => ({ missionId: c.id, mission: clip(c.title, 120), kind: x.kind, title: clip(x.title, 160), who: x.who ?? null, since: x.since ?? null, amountQar: x.amountQar ?? null, actions: x.actions ?? null, via: x.via ?? null, requestId: x.requestId ?? null }))),
    byAgent: [...byLead.values()].sort((a, b) => b.missions - a.missions || a.name.localeCompare(b.name)),
  };
}

/** The shift summary in plain words: the handover's sentence for it. */
export function shiftSentence(s) {
  if (!s.counts.missions) return "The AI workforce ran no mission in this shift.";
  const value = [s.value.creditsAvoidedQar ? `QAR ${Math.round(s.value.creditsAvoidedQar).toLocaleString("en-US")} of service credits avoided` : null, s.value.revenueProtectedQar ? `QAR ${Math.round(s.value.revenueProtectedQar).toLocaleString("en-US")} a month of revenue protected` : null].filter(Boolean);
  return `${plural(s.counts.missions, "mission")} (${s.counts.completed} completed, ${s.counts.running} under way${s.counts.attention ? `, ${s.counts.attention} needing a person` : ""}) with ${plural(s.cast.people.length, "person", "people")}, ${plural(s.cast.partners.length, "partner")} and ${plural(s.cast.customers.length, "client")}: ${s.hoursReturned} hours returned${value.length ? `, ${value.join(", ")}` : ""}${s.waiting.length ? `; ${plural(s.waiting.length, "approval")} waiting for you` : ""}.`;
}

// ---------- live ----------
async function directories() {
  const [personas, mesh] = await Promise.all([import("../personas.js").catch(() => null), import("../agent-mesh.js").catch(() => null)]);
  return { agents: personas?.AGENTS ?? {}, contacts: personas?.CONTACTS ?? {}, partners: (id) => mesh?.agentMesh?.known?.(id) ?? null };
}

/** The mission cards of the missions under way or touched since `since` (the foundation's cards when it is there). */
export async function liveCards({ since = 0, now = Date.now(), limit = 200 } = {}) {
  const [flows, foundation, dirs] = await Promise.all([import("../workflows.js").catch(() => null), import("./workforce.js").catch(() => null), directories()]);
  let list = [];
  try {
    list = flows?.workflows?.list?.() ?? [];
  } catch {
    list = [];
  }
  const card = typeof foundation?.missionCard === "function" ? (w) => foundation.missionCard(w) : (w) => cardOf(w, dirs);
  const out = [];
  for (const w of list) {
    if (out.length >= limit) break;
    if (w.data?.autopilot) continue;
    const t = ms(w.updatedAt ?? w.createdAt);
    if (!(OPEN(w.status) || t >= since) || ms(w.createdAt) > now) continue;
    try {
      const c = card(w);
      if (c) out.push(c);
    } catch {
      // A mission the card cannot read is left out of the board.
    }
  }
  return { cards: out, foundation: typeof foundation?.missionCard === "function", sentenceOf: typeof foundation?.sentenceOf === "function" ? foundation.sentenceOf : null, dirs };
}

// What each agent watches when it has no mission, from the NOC's own systems (read at most every 30 seconds).
let watchCache = { at: 0, value: {} };
async function watchLines(now) {
  if (now - watchCache.at < 30_000) return watchCache.value;
  const out = {};
  const safe = async (fn) => {
    try {
      await fn();
    } catch {
      // A system that cannot be read leaves the agent's usual line.
    }
  };
  const [storm, otdr, qn, sec, war] = await Promise.all([import("./alarm-storm.js").catch(() => null), import("./otdr.js").catch(() => null), import("../qnbn.js").catch(() => null), import("./security.js").catch(() => null), import("./war-room.js").catch(() => null)]);
  await safe(() => {
    const s = storm.alarmView({ minutes: 60, now }).stats;
    out.operations = `Watching every alarm: ${plural(s.raw, "alarm")} in the last hour → ${plural(s.groups, "root cause")}, ${s.activeIncidents ? `${plural(s.activeIncidents, "incident")} open` : "no incident open"}`;
  });
  await safe(() => {
    const c = otdr.cablesView({ now }).summary;
    out.aya = `Watching the twin: ${c.cables} cables, ${c.breaks} cut, ${c.degraded + c.water} degrading, ${c.watch} with digging nearby`;
  });
  await safe(() => {
    const q = qn.qnbn;
    const open = q.tickets({ status: "open", limit: 400 }).items.filter((t) => ms(t.openedAt) <= now);
    out.concierge = `Service desk: ${plural(open.length, "ticket")} open (P1 ${open.filter((t) => t.priority === "P1").length} · P2 ${open.filter((t) => t.priority === "P2").length}), every client answered`;
    const jobs = (q.jobs({ days: 2 }) ?? []).filter((j) => ms(j.dispatchedAt) <= now && !(ms(j.completedAt) <= now));
    out.transport = jobs.length ? `${plural(jobs.length, "crew")} in the field; the duty engineer on call` : "No crew in the field; the duty and standby engineers on call";
    const r6 = q.qos?.()?.r6;
    if (r6?.value != null) out.finance = `R6 this quarter ${(r6.value * 100).toFixed(1)}% (target ${Math.round((r6.target ?? 0.9) * 100)}%): the SLA clocks and the CRA's figures`;
    const digs = (q.permits({ state: "active" }) ?? []).filter((p) => p.distanceM <= 30);
    out.basel = digs.length ? `Watching ${plural(digs.length, "dig permit")} within 30 m of QNBN's ducts, the closest ${Math.min(...digs.map((p) => p.distanceM))} m` : "No digging within 30 m of QNBN's ducts";
  });
  await safe(async () => {
    const s = (await sec.security.view({ now })).summary;
    out.it = s.open ? `Security: ${plural(s.open, "open alert")}, ${s.waiting} waiting for a decision` : "Security: no open alert";
  });
  await safe(async () => {
    const list = await war.warRoom.list();
    const next = (list.active ?? []).map((r) => ms(r.nextUpdateAt)).filter(Number.isFinite).sort((a, b) => a - b)[0];
    out.rania = next ? `Next client update in ${Math.max(0, Math.round((next - now) / 60_000))} min (${plural(list.active.length, "incident")} open)` : "No incident open: no client update due";
  });
  out.hr = `On call: ${onCallRoster(shiftAt(now).kind).slice(0, 3).map((r) => r.name).join(", ")}`;
  watchCache = { at: now, value: out };
  return out;
}

/** The shift under way: the duty NOC manager on the rota, the window, the next handover and who is on duty or call. */
export function shiftNow(now = Date.now()) {
  const s = shiftAt(now);
  const up = nextSlot(now);
  return { kind: s.kind, label: s.label, crew: s.manager.crew, manager: { name: s.manager.name, role: s.manager.role, key: s.manager.key }, start: iso(s.start), end: iso(s.end), nextHandover: { at: iso(up.at), incoming: up.incoming.manager.name, crew: up.incoming.manager.crew }, roster: onCallRoster(s.kind).map((r) => ({ key: r.key, name: r.name, duty: r.duty, status: r.status, organisation: r.organisation })) };
}

/**
 * The AI workforce tab from mission cards: the shift, each crew member's card, the hand-offs, what waits for a person,
 * the day's totals and value, and the latest outcomes. `watch` = what each agent watches; `sentenceOf(card)` = the
 * foundation's plain sentence for an outcome.
 */
export function boardOf(cards, { crew = crewOf(), now = Date.now(), watch = {}, sentenceOf = null, source = "workforce" } = {}) {
  const since = windowStart(now);
  const board = crewBoard(cards, { crew, now, watch });
  const today = cards.filter((c) => OPEN(c.status) || dayOf(c) >= since);
  const completed = today.filter((c) => c.status === "completed").sort((a, b) => dayOf(b) - dayOf(a));
  const waiting = board.flatMap((a) => a.waiting.map((x) => ({ ...x, agent: a.name })));
  const sentence = (c) => {
    try {
      return clip(sentenceOf ? sentenceOf(c) : (c.outcome ?? c.statusText ?? c.title), 220);
    } catch {
      return clip(c.outcome ?? c.statusText ?? c.title, 220);
    }
  };
  return {
    at: iso(now),
    source,
    shift: shiftNow(now),
    totals: {
      running: today.filter((c) => OPEN(c.status)).length,
      completed: completed.length,
      needsAttention: today.filter((c) => c.status === "needs_attention").length,
      waitingOnPeople: waiting.filter((x) => x.actions).length,
      agentsWorking: board.filter((a) => a.running).length,
      people: uniqueBy(today.flatMap((c) => c.cast?.people ?? []), (x) => x.name).length,
      partners: uniqueBy(today.flatMap((c) => c.cast?.partners ?? []), (x) => x.name).length,
      customers: uniqueBy(today.flatMap((c) => c.cast?.customers ?? []), (x) => x.name).length,
    },
    value: sumValue(completed),
    inFlight: sumValue(today.filter((c) => OPEN(c.status))),
    crew: board,
    waiting,
    handoffs: handoffsOf(today, { limit: 16 }),
    outcomes: completed.slice(0, 6).map((c) => ({ missionId: c.id, lead: c.lead?.name ?? null, text: sentence(c), at: c.updatedAt })),
  };
}

/** The AI workforce tab, live: the board of the missions under way and today's, with what each idle agent watches. */
export async function workforceOnShift({ now = Date.now() } = {}) {
  const { cards, foundation, sentenceOf, dirs } = await liveCards({ since: windowStart(now), now });
  return boardOf(cards, { crew: crewOf(dirs.agents), now, watch: await watchLines(now), sentenceOf, source: foundation ? "workforce" : "missions" });
}

/** What the AI workforce did in a shift (default: the one under way, to now): the handover's section. */
export async function workforceInShift({ from = null, to = null, now = Date.now() } = {}) {
  const s = shiftAt(now);
  const start = Number.isFinite(ms(from)) ? ms(from) : s.start;
  const end = Number.isFinite(ms(to)) ? ms(to) : now;
  const { cards } = await liveCards({ since: start - 12 * 3_600_000, now });
  const summary = shiftSummary(cards, { from: start, to: end, now });
  return { ...summary, sentence: shiftSentence(summary) };
}

/**
 * The video wall's panel from mission cards (the NOC's day: since midnight, or since a night shift started): the agents
 * working and on what (as on the board), the people a decision waits for, the partners engaged and the latest outcome.
 */
export function wallPanelOf(cards, { crew = crewOf(), now = Date.now(), watch = {} } = {}) {
  const since = windowStart(now);
  const today = cards.filter((c) => OPEN(c.status) || dayOf(c) >= since);
  const PREFIX = { done: "Did: ", next: "Next: " };
  const working = crewBoard(today, { crew, now, watch })
    .filter((a) => a.running)
    .map((a) => ({ key: a.key, ref: a.ref, name: a.name, title: a.title, portrait: a.portrait, focus: a.focus, missions: a.running, now: clip(`${PREFIX[a.now.status] ?? ""}${a.now.text}`, 120) }));
  const waiting = today.filter((c) => OPEN(c.status)).flatMap((c) => (c.waiting ?? []).filter((x) => x.actions).map((x) => ({ missionId: c.id, title: clip(x.title, 120), who: x.who ?? null, kind: x.kind })));
  const partners = uniqueBy(today.flatMap((c) => c.cast?.partners ?? []), (x) => x.name).map((p) => p.name);
  const latest = today.filter((c) => c.status === "completed").sort((a, b) => dayOf(b) - dayOf(a))[0] ?? null;
  return {
    working,
    waiting: waiting.slice(0, 8),
    partners: partners.slice(0, 10),
    customers: uniqueBy(today.flatMap((c) => c.cast?.customers ?? []), (x) => x.name).length,
    completed: today.filter((c) => c.status === "completed").length,
    running: today.filter((c) => OPEN(c.status)).length,
    hoursReturned: sumValue(today.filter((c) => c.status === "completed")).hoursReturned,
    latest: latest ? { missionId: latest.id, lead: latest.lead?.name ?? null, text: clip(latest.outcome ?? latest.statusText ?? latest.title, 160), at: latest.updatedAt } : null,
  };
}

/** The video wall's panel: agents working, people waiting, partners engaged and the latest outcome (light). */
export async function wallPanel({ now = Date.now() } = {}) {
  const { cards, dirs } = await liveCards({ since: windowStart(now), now });
  return wallPanelOf(cards, { crew: crewOf(dirs.agents), now });
}
