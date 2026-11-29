// Who is waiting on whom in an orchestrated run: from the plan, its execution and the live missions, every hand-off
// between the agents and the people, customers, partners' agents, systems and the other workstreams, with its state
// and how long it has waited. Pure (no React): the Orchestrator draws it, the tests check it.

/** Steps outside the plan's own missions: made when the person confirms, or run as their own missions or by the Orchestrator. */
export const OUTSIDE = new Set(["create_agent", "contact", "run_scenario", "run_playbook", "action", "agent_job"]);
/** Steps that hand a whole piece of work to a process or an AI workforce playbook (its own mission). */
export const JOBS = new Set(["run_scenario", "run_playbook"]);
/** Steps the Orchestrator runs itself, as their agent and the person who confirmed: a platform action, an AI agent job. */
export const RUNS = new Set(["action", "agent_job"]);
export const DONE = new Set(["done", "preview", "skipped"]);
// How an action or agent job's own status reads as a step's.
const RUN_STATUS = { queued: "queued", running: "running", waiting: "waiting", done: "done", skipped: "skipped", needs_approval: "failed", blocked: "failed", failed: "failed", stopped: "failed" };
const OVER = new Set(["completed", "cancelled", "rejected"]);
const MESSAGE = new Set(["call", "email", "whatsapp", "sms"]);
const LETTER = "ABCD";

/**
 * Each plan step's live state, from the missions its workstreams run: { status, mission, step (the mission's step), key }.
 * A conversation from before workstreams has one mission for all its steps, in order.
 */
export function liveSteps(plan, execution, workflows) {
  const out = new Map();
  if (!plan || !execution) return out;
  const byId = new Map((workflows ?? []).map((w) => [w.id, w]));
  const work = (ns) => ns.map((n) => plan.steps.find((s) => s.n === n)).filter((s) => s && !OUTSIDE.has(s.type));
  const lanes = execution.streams?.length ? execution.streams : [{ label: "Main", steps: plan.steps.map((s) => s.n), mission: execution.missions?.find((m) => m.kind === "plan")?.id ?? null }];
  for (const lane of lanes) {
    const w = lane.mission ? byId.get(lane.mission) : null;
    work(lane.steps).forEach((s, i) => {
      const key = `s${i + 1}`;
      const step = w?.steps?.find((x) => x.key === key) ?? null;
      const over = w && OVER.has(w.status);
      out.set(s.n, { status: step?.status ?? (!lane.mission ? "queued" : over ? "skipped" : "pending"), mission: w, step, key });
    });
  }
  const processes = (execution.missions ?? []).filter((m) => m.kind === "process");
  // Each process mission names its plan step (n); conversations from before that are matched in order.
  const numbered = processes.some((m) => m.n != null);
  const waiting = new Set((execution.pending ?? []).filter((p) => p.kind === "process" && p.n != null).map((p) => p.n));
  plan.steps
    .filter((s) => JOBS.has(s.type))
    .forEach((s, i) => {
      const m = numbered ? processes.find((x) => x.n === s.n) : processes[i];
      const w = m ? byId.get(m.id) : null;
      const status = !m ? (execution.finishedAt && !waiting.has(s.n) ? "skipped" : "queued") : w?.status === "completed" ? "done" : ["needs_attention", "failed", "rejected"].includes(w?.status) ? "failed" : w?.status === "cancelled" ? "skipped" : "running";
      out.set(s.n, { status, mission: w ?? null, step: null, key: null, job: m ?? null });
    });
  for (const s of plan.steps.filter((x) => x.type === "create_agent" || x.type === "contact")) out.set(s.n, { status: "done", mission: null, step: null, key: null });
  // The platform actions and agent jobs the Orchestrator runs: their own state, summary and (waiting) approval.
  for (const s of plan.steps.filter((x) => RUNS.has(x.type))) {
    const run = (execution.actions ?? []).find((a) => a.n === s.n) ?? null;
    const status = run ? (RUN_STATUS[run.status] ?? "pending") : execution.finishedAt ? "skipped" : "queued";
    out.set(s.n, { status, mission: null, step: run ? { title: run.title, detail: run.summary ?? null, at: run.finishedAt ?? run.startedAt ?? null, status: run.status } : null, key: null, run });
  }
  return out;
}

/** One state for several steps: working, waiting for a person, needs a person, done or next. */
export function stateOf(statuses) {
  if (!statuses.length) return "planned";
  if (statuses.some((s) => s === "waiting")) return "waiting";
  if (statuses.some((s) => s === "running")) return "active";
  if (statuses.some((s) => s === "failed")) return "failed";
  if (statuses.every((s) => DONE.has(s))) return "done";
  if (statuses.some((s) => s === "queued")) return "queued";
  return "pending";
}

const minutesSince = (iso, now) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 60_000)) : null;
};
const first = (text) => String(text ?? "").split(" (")[0];

/** Who or what a step's agent works with: a colleague, an approver, a contact (a customer, a partner's person), a partner's agent, a system or the AI workforce. */
function partyOf(s, { live, pending, people, partners, contactName, guestName }) {
  const contact = (key) => {
    if (!key) return null;
    if (key === "guest") return { kind: "customer", name: guestName ?? "The guest", sub: "guest", key };
    const p = people?.get?.(key);
    const name = p?.label ?? contactName?.(key) ?? String(key).replace(/^new:/, "");
    return { kind: p?.type === "customer" ? "customer" : p?.type === "partner" ? "partner" : "person", name, sub: p?.detail ?? "", key };
  };
  switch (s.type) {
    case "human": {
      const name = live?.step?.assignee ?? s.assigneePerson?.name ?? s.assignee ?? null;
      return name ? { kind: "colleague", name, sub: "their task" } : { ...(contact(s.to) ?? { kind: "person", name: "A person" }), sub: "their task" };
    }
    case "approval": {
      // Decided: who approved it, from the step ("Approved by Dr. Mariam Al-Sulaiti in Microsoft Teams").
      const decided = /^Approved by (.+?)(?: in Microsoft Teams)?(?: \(|$)/.exec(live?.step?.detail ?? "")?.[1] ?? null;
      return { kind: "approver", name: pending?.nominee ?? decided ?? s.approverPerson?.name ?? "An approver", sub: s.approverPerson || pending?.nominee || decided ? "approves" : "Access management decides who" };
    }
    case "partner": {
      const p = (partners ?? []).find((x) => x.id === s.partnerAgent);
      return { kind: "a2a", name: first(p?.organisation) || s.partnerAgent || "A partner's agent", sub: p ? `${p.name} · A2A` : "partner agent · A2A", org: p?.organisation ?? null };
    }
    case "d365record":
      // Above its threshold a person approves the write first: while that waits, they hold the work.
      if (pending) return { kind: "approver", name: pending.nominee ?? "An approver", sub: `approves ${String(s.recordView?.label ?? "the record").toLowerCase()} for Dynamics 365` };
      return { kind: "system", system: "d365", name: "Dynamics 365", sub: s.recordView ? `${s.recordView.op === "update" ? "updates" : "creates"} ${String(s.recordView.label).toLowerCase()}` : "record" };
    case "d365":
      return { kind: "system", system: "d365", name: "Dynamics 365", sub: "case and tasks" };
    case "record":
      return { kind: "system", system: "records", name: "QNBN records", sub: "tickets · orders · complaints" };
    case "data":
      return { kind: "system", system: "data", name: "Connected systems", sub: "reads the data" };
    case "run_playbook":
      return { kind: "workforce", name: s.playbookView?.label ?? s.title ?? s.playbook ?? "AI workforce", sub: "AI workforce playbook", agents: s.playbookView?.agents ?? [] };
    case "run_scenario":
      return { kind: "process", name: s.scenarioName ?? s.title ?? "Process", sub: "designed process" };
    case "action":
      // An action the agent must ask about: while a person decides, they hold the work.
      if (pending) return { kind: "approver", name: "An approver", sub: `approves ${String(s.actionView?.title ?? "the action").toLowerCase()}` };
      return { kind: "system", system: "actions", name: s.actionView?.module ?? "Platform action", sub: s.actionView?.title ?? s.action ?? "platform action" };
    case "agent_job":
      return { kind: "system", system: "actions", name: "AI agent job", sub: s.jobView?.toolCount ? `${s.jobView.toolCount} tools` : "its skills' tools" };
    default:
      return MESSAGE.has(s.type) ? contact(s.to) : null;
  }
}

/** Whose court the work is in for a step: them (a person, a partner's agent, a process), the agent, both (on a call), or nobody now. */
function holderOf(s, state, pending) {
  if (state === "waiting") return pending || s.type !== "call" ? "them" : "agent";
  if (state === "running") return s.type === "partner" || JOBS.has(s.type) ? "them" : s.type === "call" ? "both" : "agent";
  return null;
}

const ITEM_STATE = { done: "done", preview: "done", skipped: "skipped", failed: "failed", running: "running", waiting: "waiting", queued: "queued", pending: "pending" };
const LANE_STATE = { completed: "done", needs_attention: "failed", failed: "failed", rejected: "failed", cancelled: "skipped", awaiting_approval: "waiting" };

/**
 * The run's collaboration: { lanes, waits, counts, headline, finished }.
 * - lanes: each workstream with its lead, state, the step it takes over after (its hand-off) and its items: each step
 *   with the agent, who or what it works with (`party`), its state, whose court it is in (`holder`), since when, the
 *   approval or task to decide here (`pending`) and the replies it got (customers' emails, partners' agents, people).
 * - waits: what holds the work now, longest first: a person, a partner's agent, a customer, a process or another
 *   workstream.
 * `people`: contact key → { type, label, detail }; `partners`: the Agent Mesh; `contactName(key)`: a contact's name.
 */
export function collaboration(plan, execution, workflows, { live = null, people = null, partners = null, contactName = null, guestName = null, now = Date.now() } = {}) {
  if (!plan || !execution) return null;
  const states = live ?? liveSteps(plan, execution, workflows);
  const byId = new Map((workflows ?? []).map((w) => [w.id, w]));
  const streams = execution.streams?.length ? execution.streams : [{ label: "Main", lead: plan.lead ?? plan.steps.find((s) => s.agent)?.agent ?? null, steps: plan.steps.map((s) => s.n), mission: execution.missions?.find((m) => m.kind === "plan")?.id ?? null, after: null }];
  const laneOf = new Map(streams.flatMap((st, i) => st.steps.map((n) => [n, i])));
  const finished = Boolean(execution.finishedAt);

  const lanes = streams.map((st, i) => {
    const w = st.mission ? (byId.get(st.mission) ?? null) : null;
    const steps = st.steps.map((n) => plan.steps.find((s) => s.n === n)).filter((s) => s && s.type !== "contact" && s.type !== "create_agent");
    const items = steps.map((s) => {
      const l = states.get(s.n) ?? null;
      const state = ITEM_STATE[l?.status] ?? "pending";
      const mission = l?.mission ?? null;
      const pending = l?.key ? ((mission?.access?.pending ?? []).find((p) => p.step === l.key) ?? null) : l?.run?.status === "waiting" && l.run.requestId ? { id: l.run.requestId, nominee: null, amount: null } : null;
      const party = partyOf(s, { live: l, pending, people, partners, contactName, guestName });
      const holder = holderOf(s, state, pending);
      // Since when its state is what it is: the mission step's last change, or the job mission's start.
      const since = l?.step?.at ?? (JOBS.has(s.type) && state === "running" ? (mission?.createdAt ?? mission?.startedAt ?? null) : null);
      return {
        n: s.n,
        type: s.type,
        lane: i,
        title: l?.step?.title ?? s.title,
        agent: l?.step?.actor && !String(l.step.actor).startsWith("human:") ? l.step.actor : s.agent || st.lead || null,
        party,
        state,
        holder: finished ? null : holder,
        since: holder && !finished ? since : (l?.step?.at ?? null),
        minutes: holder && !finished ? minutesSince(since, now) : null,
        detail: l?.step?.detail ?? null,
        pending,
        amount: pending?.amount ?? s.amount ?? s.gate?.amount ?? null,
        replies: [],
        mission: mission?.id ?? l?.job?.id ?? null,
        key: l?.key ?? null,
        a2a: l?.step?.a2a ?? null,
        link: l?.step?.d365Url ?? null,
        // A record a person approves before it is written: a hand-off with a person, whatever its state.
        gated: s.type === "d365record" && Boolean(s.gate),
        handsTo: [],
      };
    });
    // What came back on the step: a customer's or a partner's email reply (reply_… steps after it), a partner agent's
    // answer over A2A, what a person reported when they marked their task done.
    if (w) {
      const byKey = new Map(items.filter((it) => it.key).map((it) => [it.key, it]));
      let current = null;
      for (const ms of w.steps ?? []) {
        if (byKey.has(ms.key)) current = byKey.get(ms.key);
        else if (String(ms.key).startsWith("reply_") && current) {
          const who = String(ms.actor ?? "").startsWith("human:") ? String(ms.actor).slice(6) : null;
          const p = who ? people?.get?.(who) : null;
          current.replies.push({ kind: p?.type === "customer" ? "customer" : p?.type === "partner" ? "partner" : current.party?.kind === "customer" ? "customer" : "person", name: p?.label ?? (who ? (contactName?.(who) ?? who) : (current.party?.name ?? "They")), title: ms.title ?? "", text: ms.detail ?? "", ok: ms.status !== "failed", at: ms.at ?? null, clock: ms.clock ?? null });
        }
      }
    }
    // The reply's own words: "Ashghal Permits Agent: “Granted”" and "Done by Fatima Al-Kuwari: marked" read as their text.
    const said = (text) => String(text ?? "").replace(/^(?:Done by [^:]{2,80}|[^:“"]{2,60}):\s*/, "").replace(/^“(.*)”$/s, "$1");
    for (const it of items) {
      if (it.type === "partner" && it.state === "done" && it.detail) it.replies.unshift({ kind: "a2a", name: it.party.name, title: "Answered over A2A", text: said(it.detail), ok: true, at: it.since, clock: null });
      if (it.type === "human" && (it.state === "done" || it.state === "failed") && it.detail) it.replies.unshift({ kind: "colleague", name: it.party.name, title: it.state === "done" ? "Done" : "Couldn't do it", text: said(it.detail), ok: it.state === "done", at: it.since, clock: null });
    }
    const handed = w?.data?.log?.find((e) => e.type === "handoff") ?? null;
    const from = st.after != null ? (laneOf.get(st.after) ?? null) : null;
    const source = st.after != null ? states.get(st.after) : null;
    const handoff =
      st.after != null
        ? {
            n: st.after,
            from,
            title: plan.steps.find((s) => s.n === st.after)?.title ?? `step ${st.after}`,
            state: w ? "done" : finished || ["failed", "skipped"].includes(source?.status) ? "stopped" : "waiting",
            answers: handed?.answers ?? null,
            since: execution.startedAt ?? null,
          }
        : null;
    const lead = st.lead ?? steps.find((s) => s.agent)?.agent ?? null;
    const state = w ? (LANE_STATE[w.status] ?? (items.some((it) => it.state === "waiting") ? "waiting" : "active")) : handoff?.state === "waiting" ? "queued" : items.length && items.every((it) => JOBS.has(it.type) || RUNS.has(it.type)) ? stateOf(items.map((it) => (it.state === "running" ? "running" : it.state))) : finished ? "skipped" : "queued";
    return { index: i, letter: LETTER[i] ?? String(i + 1), label: st.label === "Main" ? "The work" : st.label, lead, mission: w?.id ?? st.mission ?? null, missionStatus: w?.status ?? null, statusText: w?.statusText ?? null, state, handoff, items };
  });
  // The step each workstream takes over after: its hand-off, drawn on that step too.
  for (const lane of lanes) {
    if (lane.handoff?.from == null) continue;
    const at = lanes[lane.handoff.from]?.items.find((it) => it.n === lane.handoff.n);
    if (at) at.handsTo.push({ lane: lane.index, letter: lane.letter, label: lane.label, state: lane.handoff.state });
  }

  const waits = [];
  for (const lane of lanes) {
    for (const it of lane.items) {
      if (it.holder !== "them" && it.holder !== "both") continue;
      waits.push({ kind: it.holder === "both" ? "live" : (it.party?.kind ?? "person"), lane: lane.index, letter: lane.letter, laneLabel: lane.label, n: it.n, agent: it.agent, party: it.party, title: it.title, detail: it.detail, minutes: it.minutes, since: it.since, pending: it.pending, amount: it.amount, mission: it.mission, state: it.state });
    }
    if (lane.handoff?.state === "waiting") {
      const src = lanes[lane.handoff.from];
      const at = src?.items.find((it) => it.n === lane.handoff.n);
      waits.push({ kind: "workstream", lane: lane.index, letter: lane.letter, laneLabel: lane.label, n: lane.handoff.n, agent: lane.lead, party: { kind: "workstream", name: src?.label ?? `step ${lane.handoff.n}`, letter: src?.letter ?? null, sub: `step ${lane.handoff.n}: ${lane.handoff.title}`, lane: src?.index ?? null, agent: at?.agent ?? src?.lead ?? null }, title: `Takes over after step ${lane.handoff.n}`, detail: at?.state === "waiting" && at.party ? `that step waits on ${midSentence(at.party.name)}` : null, minutes: minutesSince(lane.handoff.since, now), since: lane.handoff.since, pending: null, amount: null, mission: null, state: "waiting" });
    }
  }
  // The longest waits first; a live call last (nobody waits on it).
  waits.sort((a, b) => Number(a.kind === "live") - Number(b.kind === "live") || (b.minutes ?? -1) - (a.minutes ?? -1) || a.lane - b.lane || a.n - b.n);

  const all = lanes.flatMap((l) => l.items);
  const PEOPLE = new Set(["colleague", "approver", "person"]);
  const handoff = (it) => it.gated || (it.party && it.party.kind !== "system");
  // Who took part (in the steps that ran), whatever happens now: each person, partner, customer once.
  const ran = all.filter((it) => !["pending", "queued", "skipped"].includes(it.state));
  const took = (kinds, extra = () => false) => new Set(ran.filter((it) => (it.party && kinds.has(it.party.kind)) || extra(it)).map((it) => (it.party && kinds.has(it.party.kind) ? it.party.name : `gate:${it.n}`))).size;
  const counts = {
    people: waits.filter((x) => PEOPLE.has(x.kind)).length,
    partners: waits.filter((x) => x.kind === "a2a" || x.kind === "partner").length,
    customers: waits.filter((x) => x.kind === "customer").length,
    workstreams: waits.filter((x) => x.kind === "workstream").length,
    workforce: waits.filter((x) => x.kind === "workforce" || x.kind === "process").length,
    live: waits.filter((x) => x.kind === "live").length,
    handoffs: all.filter(handoff).length + lanes.filter((l) => l.handoff).length,
    handoffsDone: all.filter((it) => handoff(it) && it.state === "done").length + lanes.filter((l) => l.handoff?.state === "done").length,
    replies: all.reduce((sum, it) => sum + it.replies.length, 0),
    agents: new Set(all.map((it) => it.agent).filter(Boolean)).size,
  };
  const involved = {
    people: took(PEOPLE, (it) => it.gated && it.party?.kind === "system"),
    partners: took(new Set(["a2a", "partner"])),
    customers: took(new Set(["customer"])),
    workstreams: lanes.filter((l) => l.handoff?.state === "done").length,
    workforce: took(new Set(["workforce", "process"])),
  };
  return { lanes, waits, counts, involved, finished, headline: headlineOf({ waits, counts, finished, failed: all.filter((it) => it.state === "failed").length }) };
}

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
/** A name in the middle of a sentence: "An approver" is "an approver" there; a person's name stays as it is. */
export const midSentence = (name) => (/^(An?|The)\s+[a-z]/.test(String(name ?? "")) ? `${name[0].toLowerCase()}${name.slice(1)}` : String(name ?? ""));

/** The view's one line, for a CEO: who holds the work now, or how it went. */
function headlineOf({ waits, counts, finished, failed }) {
  if (finished) return failed ? `The work stopped with a person: ${plural(failed, "step")} could not be done` : `Delivered: ${plural(counts.handoffsDone, "hand-off")} between agents, people and partners${counts.replies ? `, ${plural(counts.replies, "reply", "replies")} back` : ""}`;
  const open = waits.filter((w) => w.kind !== "live");
  if (!open.length) return counts.live ? "Nobody is waiting: an agent is on the call now" : "Nobody is waiting: the agents are working";
  if (open.length === 1) return `The work waits on ${midSentence(open[0].party?.name ?? "a person")}`;
  const parts = [counts.people && plural(counts.people, "person", "people"), counts.partners && plural(counts.partners, "partner"), counts.customers && plural(counts.customers, "customer"), counts.workforce && plural(counts.workforce, "AI workforce mission"), counts.workstreams && plural(counts.workstreams, "workstream")].filter(Boolean);
  return `${plural(open.length, "hand-off")} open: waiting on ${parts.join(", ").replace(/, ([^,]*)$/, " and $1")}`;
}
