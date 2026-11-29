import { actorOfRow, addTotals, barPoints, bars, capital, col, combine, ENTRY_COLUMNS, entryRow, finding, kpi, mergeRows, n, outcomePoints, pct, plural, PLATFORM_CATEGORIES, slotPoints, table, timeline, troubleTone } from "./kit.js";
import { periodWords } from "./periods.js";

/** Who did what: people's activity, the AI agents', approvals and human in the loop, communications, and data leaving the platform. */

const PEOPLE = "person,external";
/** The busiest few, in words: "Mariam Noor (42), Omar Haddad (17)". */
const busiest = (rows, count = 3) =>
  (rows ?? [])
    .slice(0, count)
    .map((r) => `${r.name ?? r.label ?? r.key} (${n(r.count)})`)
    .join(", ");

// ---------- People activity ----------

export async function people(run) {
  // The organisation's own people in everything they do; people of other organisations in what they do on the platform
  // (someone outside who only wrote in, or replied to a case, is in Communications and Cases instead).
  const staff = { actorKind: "person" };
  const outside = { actorKind: "external", category: PLATFORM_CATEGORIES };
  const settingsChanges = { actorKind: PEOPLE, category: "admin,access" };
  const appChanges = { actorKind: PEOPLE, category: "activity", source: "api" };
  const [staffNow, outsideNow, staffBefore, outsideBefore, staffRows, outsideRows, staffRowsBefore, outsideRowsBefore, settings, work, staffActions, outsideActions, staffSlots, outsideSlots] = await Promise.all([
    run.totals(staff),
    run.totals(outside),
    run.totals(staff, { previous: true }),
    run.totals(outside, { previous: true }),
    run.audit(staff, "actor", { top: 200 }),
    run.audit(outside, "actor", { top: 200 }),
    run.audit(staff, "actor", { top: 200, previous: true }),
    run.audit(outside, "actor", { top: 200, previous: true }),
    run.audit(settingsChanges, "actor", { top: 200 }),
    run.audit(appChanges, "actor", { top: 200 }),
    run.audit(staff, "action", { top: 200 }),
    run.audit(outside, "action", { top: 200 }),
    run.timeline(staff),
    run.timeline(outside),
  ]);
  const now = addTotals(staffNow, outsideNow);
  const before = addTotals(staffBefore, outsideBefore);
  const byPerson = combine(staffRows, outsideRows);
  const byPersonBefore = combine(staffRowsBefore, outsideRowsBefore);
  const actions = combine(staffActions, outsideActions);
  const slots = combine(staffSlots, outsideSlots, { timed: true });
  const rows = mergeRows(byPerson, { settings, work }).map((r) => ({ ...r, changes: r.settings + r.work }));
  const changes = settings && work ? settings.total + work.total : null;
  const outsiders = rows.filter((r) => r.kind === "external");

  const kpis = [
    kpi("people", "People active", byPerson?.rows.length, { previous: byPersonBefore?.rows.length, text: byPerson?.more ? "200+" : null, hint: outsiders.length ? `${n(outsiders.length)} of other organisations` : null }),
    kpi("actions", "Actions", now?.total, { previous: before?.total }),
    kpi("changes", "Changes", changes, { hint: "Settings, access and changes made in the app" }),
    kpi("refused", "Refused", now?.denied, { previous: before?.denied, tone: troubleTone(now?.denied, 50) }),
    kpi("failures", "Failed", now?.failures, { previous: before?.failures, tone: troubleTone(now?.failures, 50) }),
  ];
  const charts = [
    timeline(run, {
      id: "people-activity",
      title: "Activity over time",
      series: [
        { key: "entries", label: "Actions" },
        { key: "denied", label: "Refused", tone: "warn" },
        { key: "failures", label: "Failed", tone: "bad" },
      ],
      points: outcomePoints(run, slots),
    }),
    bars({ id: "top-actions", title: "Top actions", series: [{ key: "count", label: "Times" }], points: barPoints(actions?.rows) }),
  ];
  const tables = [
    table({
      id: "by-person",
      title: "By person",
      description: "Everyone who did something in the period, the busiest first.",
      columns: [col("actor", "Who", "actor"), col("count", "Actions", "count"), col("changes", "Changes", "count"), col("denied", "Refused", "count"), col("failures", "Failed", "count"), col("last", "Last seen", "time")],
      rows: rows.map((r) => ({ actor: actorOfRow(r), count: r.count, changes: r.changes, denied: r.denied, failures: r.failures, last: r.last, _drill: run.actorDrill("all", actorOfRow(r)) })),
      more: byPerson?.more,
      empty: "Nobody did anything in this period.",
      drill: run.drill("all", { actorKinds: ["person", "external"] }),
    }),
    table({
      id: "top-actions",
      title: "Top actions",
      columns: [col("action", "Action"), col("count", "Times", "count"), col("denied", "Refused", "count"), col("failures", "Failed", "count"), col("last", "Last", "time")],
      rows: (actions?.rows ?? []).map((r) => ({ action: r.key, count: r.count, denied: r.denied, failures: r.failures, last: r.last, _drill: run.drill("all", { action: r.key, actorKinds: ["person", "external"], exact: ["action"] }) })),
      more: actions?.more,
      empty: "Nobody did anything in this period.",
    }),
  ];
  const findings = [];
  for (const r of rows.filter((x) => x.denied >= 10).slice(0, 3)) findings.push(finding("medium", `${r.name} was refused ${n(r.denied)} times`, "Requests for what their role does not allow: a missing permission, or someone trying what they should not.", { drill: run.actorDrill("all", actorOfRow(r), { outcomes: ["denied"] }) }));
  if (outsiders.length) findings.push(finding("info", `${capital(plural(outsiders.length, "person", "people"))} of other organisations ${outsiders.length === 1 ? "was" : "were"} active`, busiest(outsiders), { drill: run.drill("all", { actorKinds: ["external"] }) }));

  const summary = `${capital(plural(byPerson?.rows.length, "person", "people"))} did ${plural(now?.total, "action")} over ${periodWords(run.period)}: ${plural(changes, "change")}, ${n(now?.denied)} refused and ${n(now?.failures)} failed.${rows.length ? ` The busiest: ${busiest(rows)}.` : ""}`;
  return {
    summary,
    kpis,
    charts,
    tables,
    findings,
    links: [
      { label: "Who did what", view: "reports", section: "who" },
      { label: "Audit & logs › User activity", view: "audit", section: "activity" },
    ],
  };
}

// ---------- AI agents activity ----------

export async function agents(run) {
  const work = { category: "agent" };
  const byAgents = { ...work, actorKind: "agent" };
  const asks = { category: "approval", actorKind: "agent" };
  const [now, before, byAgent, byAgentBefore, asked, askedNow, askedBefore, actions, slots, failed] = await Promise.all([
    run.totals(work),
    run.totals(work, { previous: true }),
    run.audit(byAgents, "actor", { top: 200 }),
    run.audit(byAgents, "actor", { top: 200, previous: true }),
    run.audit(asks, "actor", { top: 200 }),
    run.totals(asks),
    run.totals(asks, { previous: true }),
    run.audit(work, "action", { top: 10 }),
    run.timeline(work),
    run.entries({ ...work, outcome: "failure" }),
  ]);
  const rows = mergeRows(byAgent, { asked });
  // Agents that only asked for approvals are in the list too.
  for (const r of asked?.rows ?? []) if (!rows.some((x) => x.key === r.key)) rows.push({ ...r, count: 0, failures: 0, denied: 0, asked: r.count });
  const success = now ? pct(now.total - now.failures - now.denied, now.total) : null;
  const failRate = now ? pct(now.failures, now.total) : null;

  const kpis = [
    kpi("actions", "Agent actions", now?.total, { previous: before?.total }),
    kpi("agents", "Agents active", byAgent ? rows.length : null, { previous: byAgentBefore?.rows.length }),
    kpi("failures", "Failed", now?.failures, { previous: before?.failures, tone: failRate == null ? "neutral" : failRate >= 10 ? "bad" : failRate > 0 ? "warn" : "ok", hint: failRate != null ? `${failRate}% of actions` : null }),
    kpi("success", "Succeeded", success, { unit: "pct", tone: success == null ? "neutral" : success >= 95 ? "ok" : success >= 80 ? "warn" : "bad" }),
    kpi("asked", "Approvals asked for", askedNow?.total, { previous: askedBefore?.total, hint: "Requests the agents sent to people" }),
  ];
  const charts = [
    timeline(run, {
      id: "agent-activity",
      title: "Agent actions over time",
      series: [
        { key: "entries", label: "Actions" },
        { key: "failures", label: "Failed", tone: "bad" },
      ],
      points: slotPoints(run, { entries: slots, failures: slots }, (row, name) => (name === "entries" ? row.count : row.failures)),
    }),
    bars({ id: "by-agent", title: "Actions by agent", series: [{ key: "count", label: "Actions" }], points: barPoints(byAgent?.rows, { label: (r) => r.name }) }),
  ];
  const tables = [
    table({
      id: "by-agent",
      title: "By agent",
      columns: [col("actor", "Agent", "actor"), col("count", "Actions", "count"), col("failures", "Failed", "count"), col("denied", "Refused", "count"), col("asked", "Asked for approval", "count"), col("last", "Last active", "time")],
      rows: rows.map((r) => ({ actor: actorOfRow(r), count: r.count, failures: r.failures, denied: r.denied, asked: r.asked, last: r.last, _drill: run.actorDrill(r.count ? "agent" : "approval", actorOfRow(r)) })),
      more: byAgent?.more,
      empty: "No AI agent did anything in this period.",
      drill: run.drill("agent"),
    }),
    table({
      id: "top-actions",
      title: "Top actions",
      columns: [col("action", "Action"), col("count", "Times", "count"), col("failures", "Failed", "count"), col("last", "Last", "time")],
      rows: (actions?.rows ?? []).map((r) => ({ action: r.key, count: r.count, failures: r.failures, last: r.last, _drill: run.drill("agent", { action: r.key, exact: ["action"] }) })),
      more: actions?.more,
      empty: "No AI agent did anything in this period.",
    }),
    table({ id: "latest-failures", title: "Latest failures", description: "The newest first.", columns: ENTRY_COLUMNS, rows: failed.map((e) => entryRow(run, e, "agent")), more: (now?.failures ?? 0) > failed.length, empty: "No agent action failed in this period.", drill: run.drill("agent", { outcomes: ["failure"] }) }),
  ];
  const findings = [];
  for (const r of rows.filter((x) => x.failures >= 5 && x.failures / Math.max(1, x.count) >= 0.2).slice(0, 3)) findings.push(finding("medium", `${r.name}: ${n(r.failures)} of ${n(r.count)} actions failed`, "An agent failing this often needs a look: its tools, its connections or what it is asked to do.", { drill: run.actorDrill("agent", actorOfRow(r), { outcomes: ["failure"] }) }));
  if (success != null && success < 90 && now.total >= 20) findings.push(finding("medium", `Only ${success}% of agent actions succeeded`, `${n(now.failures)} failed and ${n(now.denied)} were refused out of ${n(now.total)}.`, { drill: run.drill("agent", { outcomes: ["failure", "denied"] }) }));

  const summary = `${capital(plural(rows.length, "AI agent"))} took ${plural(now?.total, "action")} over ${periodWords(run.period)}${success != null ? `, ${success}% succeeded` : ""}; they asked people for ${plural(askedNow?.total, "approval")}.${rows.length ? ` The busiest: ${busiest(rows)}.` : ""}`;
  return {
    summary,
    kpis,
    charts,
    tables,
    findings,
    links: [
      { label: "Audit & logs › AI agents", view: "audit", section: "agent" },
      { label: "Access management › AI agents", view: "access", section: "agents" },
    ],
  };
}

// ---------- Approvals & human in the loop ----------

// What an approval entry is, from its wording: the people's decisions start with their verb.
const DECISIONS = [
  ["expired", /expired/i],
  ["escalated", /escalat/i],
  ["declined", /^(declined|rejected)\b/i],
  ["approved", /^approved\b/i],
  ["requested", /asks? for approval|asked a manager to approve|approval request|requested approval/i],
];
const decisionOf = (action) => DECISIONS.find(([, pattern]) => pattern.test(action))?.[0] ?? "other";
// Where a decision was made, as the decision's own words say (server/person-actions.js): the words find its entries.
const WAYS = [
  ["Microsoft Teams", / in Microsoft Teams/i, "in Microsoft Teams"],
  ["Microsoft 365 Copilot", / in Microsoft 365 Copilot/i, "in Microsoft 365 Copilot"],
  ["Copilot Studio", / in Copilot Studio/i, "in Copilot Studio"],
  ["Agent 365", / through Agent 365/i, "through Agent 365"],
  ["MCP", / through an MCP client/i, "through an MCP client"],
  ["Another AI agent (A2A)", /\(A2A\)/i, "(A2A)"],
  ["A connected system's signal", / on a signal/i, "on a signal"],
  ["Email", /\bby email\b|\bemail\b/i, "email"],
];
const wayOf = (action) => WAYS.find(([, pattern]) => pattern.test(action)) ?? ["In the app", null, null];
const MODULES = { "human-loop": "Human in the loop", access: "Decisions in the app", autonomy: "Autonomy", "agent-access": "AI agents' requests", api: "The console", teams: "Microsoft Teams", mailer: "Email", events: "Platform events" };

function decisions(r) {
  if (!r) return null;
  const out = { approved: 0, declined: 0, escalated: 0, expired: 0, requested: 0, other: 0 };
  for (const row of r.rows) out[decisionOf(row.key)] += row.count;
  return out;
}

export async function approvals(run) {
  const cat = { category: "approval" };
  const people = { ...cat, actorKind: PEOPLE };
  const [now, before, actions, actionsBefore, slots, approvedBy, declinedBy, rejectedBy, bySource, latest] = await Promise.all([
    run.totals(cat),
    run.totals(cat, { previous: true }),
    run.audit(cat, "action", { top: 200 }),
    run.audit(cat, "action", { top: 200, previous: true }),
    run.timeline(cat),
    run.audit({ ...people, action: "approved" }, "actor", { top: 200 }),
    run.audit({ ...people, action: "declined" }, "actor", { top: 200 }),
    run.audit({ ...people, action: "rejected" }, "actor", { top: 200 }),
    run.audit(cat, "source", { top: 20 }),
    run.entries(cat),
  ]);
  const k = decisions(actions);
  const kb = decisions(actionsBefore);
  if (actions?.more) run.note("Approvals are counted from the 200 most frequent kinds of entry.");
  const decided = k ? k.approved + k.declined : null;
  const rate = k ? pct(k.approved, decided) : null;

  const approvers = new Map();
  const add = (r, field) => {
    for (const row of r?.rows ?? []) {
      const x = approvers.get(row.key) ?? { actor: actorOfRow(row), approved: 0, declined: 0, last: row.last };
      x[field] += row.count;
      if (row.last > x.last) x.last = row.last;
      approvers.set(row.key, x);
    }
  };
  add(approvedBy, "approved");
  add(declinedBy, "declined");
  add(rejectedBy, "declined");
  const byApprover = [...approvers.values()].map((x) => ({ ...x, decisions: x.approved + x.declined })).sort((a, b) => b.decisions - a.decisions);

  const ways = new Map();
  for (const row of actions?.rows ?? []) {
    const kind = decisionOf(row.key);
    if (kind !== "approved" && kind !== "declined") continue;
    const [way, , words] = wayOf(row.key);
    const x = ways.get(way) ?? { way, decisions: 0, approved: 0, declined: 0, ...(words ? { _drill: run.drill("approval", { q: words }) } : {}) };
    x.decisions += row.count;
    x[kind] += row.count;
    ways.set(way, x);
  }
  const byWay = [...ways.values()].sort((a, b) => b.decisions - a.decisions);

  const kpis = [
    kpi("requests", "Requests for approval", k?.requested, { previous: kb?.requested }),
    kpi("decisions", "Decisions", decided, { previous: kb ? kb.approved + kb.declined : null }),
    kpi("approved", "Approved", k?.approved, { previous: kb?.approved, hint: rate != null ? `${rate}% of decisions` : null }),
    kpi("declined", "Declined", k?.declined, { previous: kb?.declined }),
    kpi("escalations", "Escalations", k?.escalated, { previous: kb?.escalated, tone: troubleTone(k?.escalated, 20) }),
    kpi("expired", "Expired", k?.expired, { previous: kb?.expired, tone: troubleTone(k?.expired, 5), hint: "Nobody decided in time" }),
  ];
  const charts = [
    timeline(run, { id: "approval-activity", title: "Approvals over time", series: [{ key: "entries", label: "Entries" }], points: slotPoints(run, { entries: slots }) }),
    bars({
      id: "decisions-by-channel",
      title: "Decisions by channel",
      series: [
        { key: "approved", label: "Approved", tone: "ok" },
        { key: "declined", label: "Declined", tone: "warn" },
      ],
      points: byWay.map((x) => ({ key: x.way, label: x.way, values: { approved: x.approved, declined: x.declined } })),
    }),
  ];
  const tables = [
    table({
      id: "by-approver",
      title: "By approver",
      columns: [col("actor", "Who", "actor"), col("approved", "Approved", "count"), col("declined", "Declined", "count"), col("decisions", "Decisions", "count"), col("last", "Last decision", "time")],
      rows: byApprover.map((x) => ({ actor: x.actor, approved: x.approved, declined: x.declined, decisions: x.decisions, last: x.last, _drill: run.actorDrill("approval", x.actor) })),
      empty: "Nobody decided an approval in this period.",
    }),
    table({ id: "by-channel", title: "Decisions by channel", columns: [col("way", "Channel"), col("decisions", "Decisions", "count"), col("approved", "Approved", "count"), col("declined", "Declined", "count")], rows: byWay, empty: "No decision in this period." }),
    table({
      id: "by-module",
      title: "By module",
      description: "The part of the platform that recorded each entry.",
      columns: [col("module", "Module"), col("count", "Entries", "count"), col("failures", "Failed", "count"), col("last", "Last", "time")],
      rows: (bySource?.rows ?? []).map((r) => ({ module: MODULES[r.key] ?? capital(r.key ?? "Not named"), count: r.count, failures: r.failures, last: r.last, ...(/^[a-z0-9][a-z0-9._-]{0,59}$/i.test(r.key ?? "") ? { _drill: run.drill("approval", { sources: [r.key] }) } : {}) })),
      more: bySource?.more,
      empty: "No approval entry in this period.",
    }),
    table({ id: "latest", title: "Latest", description: "The newest first.", columns: ENTRY_COLUMNS, rows: latest.map((e) => entryRow(run, e, "approval")), more: (now?.total ?? 0) > latest.length, empty: "No approval entry in this period.", drill: run.drill("approval") }),
  ];
  const findings = [];
  if (k?.expired) findings.push(finding("medium", `${capital(plural(k.expired, "approval"))} expired`, "Nobody decided in time: check who is asked, and the escalation ladder in Admin › Human in the loop.", { drill: run.drill("approval", { action: "expired" }) }));
  if (k?.escalated >= 5) findings.push(finding("low", `${capital(plural(k.escalated, "escalation"))}`, "Work that waited for a person went up the escalation ladder.", { drill: run.drill("approval", { action: "escalat" }) }));

  const summary = `${capital(plural(k?.requested, "request"))} for approval and ${plural(decided, "decision")} over ${periodWords(run.period)}${rate != null ? ` (${rate}% approved)` : ""}; ${plural(k?.escalated, "escalation")} and ${n(k?.expired)} expired.`;
  return {
    summary,
    kpis,
    charts,
    tables,
    findings,
    links: [
      { label: "Human in the loop", view: "humanloop", section: null },
      { label: "Audit & logs › Approvals & human in the loop", view: "audit", section: "approval" },
    ],
  };
}

// ---------- Communications ----------

// The channel an entry is about, from its wording; the messages themselves are never read.
const CHANNELS = [
  ["WhatsApp", /whatsapp/i, "WhatsApp"],
  ["SMS", /\bsms\b|text message/i, "SMS"],
  ["Microsoft Teams", /\bteams\b/i, "Teams"],
  ["Calls", /\bcalls?\b|\bcalled\b|phone|voice/i, "call"],
  ["Email", /e-?mail|mailbox|outbox/i, "email"],
];
const OTHER = "Other messages";
const channelOf = (action) => CHANNELS.find(([, pattern]) => pattern.test(action))?.[0] ?? OTHER;

function channels(r) {
  if (!r) return null;
  const out = new Map([...CHANNELS.map(([name]) => name), OTHER].map((name) => [name, { channel: name, count: 0, failures: 0, denied: 0, last: null }]));
  for (const row of r.rows) {
    const c = out.get(channelOf(row.key));
    c.count += row.count;
    c.failures += row.failures;
    c.denied += row.denied;
    if (row.last && (!c.last || row.last > c.last)) c.last = row.last;
  }
  return out;
}

export async function communications(run) {
  const cat = { category: "communication" };
  const [now, before, actions, actionsBefore, slots, failed] = await Promise.all([
    run.totals(cat),
    run.totals(cat, { previous: true }),
    run.audit(cat, "action", { top: 200 }),
    run.audit(cat, "action", { top: 200, previous: true }),
    run.timeline(cat),
    run.entries({ ...cat, outcome: "failure" }),
  ]);
  if (actions?.more) run.note("Channels are counted from the 200 most frequent kinds of entry.");
  const c = channels(actions);
  const cb = channels(actionsBefore);
  const count = (map, name) => (map ? map.get(name).count : null);
  const list = c ? [...c.values()].filter((x) => x.count).sort((a, b) => b.count - a.count) : [];
  const failRate = now ? pct(now.failures, now.total) : null;

  const kpis = [
    kpi("messages", "Messages and calls", now?.total, { previous: before?.total }),
    kpi("failures", "Failed", now?.failures, { previous: before?.failures, tone: failRate == null ? "neutral" : failRate >= 10 ? "bad" : failRate > 0 ? "warn" : "ok", hint: failRate != null ? `${failRate}% of them` : null }),
    kpi("email", "Email", count(c, "Email"), { previous: count(cb, "Email") }),
    kpi("sms", "SMS", count(c, "SMS"), { previous: count(cb, "SMS") }),
    kpi("whatsapp", "WhatsApp", count(c, "WhatsApp"), { previous: count(cb, "WhatsApp") }),
    kpi("teams", "Microsoft Teams", count(c, "Microsoft Teams"), { previous: count(cb, "Microsoft Teams") }),
    kpi("calls", "Calls", count(c, "Calls"), { previous: count(cb, "Calls") }),
  ];
  const charts = [
    timeline(run, {
      id: "communication-activity",
      title: "Messages and calls over time",
      series: [
        { key: "entries", label: "Messages and calls" },
        { key: "failures", label: "Failed", tone: "bad" },
      ],
      points: slotPoints(run, { entries: slots, failures: slots }, (row, name) => (name === "entries" ? row.count : row.failures)),
    }),
    bars({
      id: "by-channel",
      title: "By channel",
      series: [
        { key: "count", label: "Messages and calls" },
        { key: "failures", label: "Failed", tone: "bad" },
      ],
      points: list.map((x) => ({ key: x.channel, label: x.channel, values: { count: x.count, failures: x.failures } })),
    }),
  ];
  const keyword = Object.fromEntries(CHANNELS.map(([name, , word]) => [name, word]));
  const tables = [
    table({
      id: "by-channel",
      title: "By channel",
      columns: [col("channel", "Channel"), col("count", "Messages and calls", "count"), col("failures", "Failed", "count"), col("rate", "Failure rate", "pct"), col("last", "Last", "time")],
      rows: list.map((x) => ({ channel: x.channel, count: x.count, failures: x.failures, rate: pct(x.failures, x.count), last: x.last, ...(keyword[x.channel] ? { _drill: run.drill("communication", { q: keyword[x.channel] }) } : {}) })),
      empty: "No message or call in this period.",
      drill: run.drill("communication"),
    }),
    table({
      id: "top-actions",
      title: "What happened",
      columns: [col("action", "Action"), col("channel", "Channel"), col("count", "Times", "count"), col("failures", "Failed", "count"), col("last", "Last", "time")],
      rows: (actions?.rows ?? []).map((r) => ({ action: r.key, channel: channelOf(r.key), count: r.count, failures: r.failures, last: r.last, _drill: run.drill("communication", { action: r.key, exact: ["action"] }) })),
      more: actions?.more,
      empty: "No message or call in this period.",
    }),
    table({
      id: "latest-failures",
      title: "Latest failures",
      description: "The newest first; open one in Audit & logs for its reason.",
      columns: [col("at", "Time", "time"), col("actor", "Who", "actor"), col("action", "Action"), col("channel", "Channel"), col("outcome", "Outcome", "outcome")],
      rows: failed.map((e) => {
        const { at, actor, action, outcome, _drill } = entryRow(run, e, "communication");
        return { at, actor, action, channel: channelOf(action), outcome, _drill };
      }),
      more: (now?.failures ?? 0) > failed.length,
      empty: "No message or call failed in this period.",
      drill: run.drill("communication", { outcomes: ["failure"] }),
    }),
  ];
  const findings = [];
  for (const x of list.filter((y) => y.failures >= 5 && y.failures / y.count >= 0.1)) findings.push(finding("medium", `${x.channel}: ${n(x.failures)} of ${n(x.count)} failed`, "Check the channel's setup and its provider in Admin › Communications.", keyword[x.channel] ? { drill: run.drill("communication", { q: keyword[x.channel], outcomes: ["failure"] }) } : {}));

  const summary = `${capital(plural(now?.total, "message or call", "messages and calls"))} over ${periodWords(run.period)}${list.length ? ` (${list.map((x) => `${x.channel} ${n(x.count)}`).join(", ")})` : ""}; ${n(now?.failures)} failed.`;
  return {
    summary,
    kpis,
    charts,
    tables,
    findings,
    links: [
      { label: "Messages", view: "mail", section: null },
      { label: "Audit & logs › Communications", view: "audit", section: "communication" },
    ],
  };
}

// ---------- Data access & exports ----------

const DATA_KINDS = [
  ["exports", "Exports", /export/i],
  ["downloads", "Downloads", /download/i],
  ["sent", "Reports sent", /\bsent\b.*\breport\b/i],
  ["runs", "Reports run", /\b(ran|opened|built|printed)\b.*\breport\b/i],
  ["recordings", "Call recordings opened", /recording/i],
];
const dataKindOf = (action) => DATA_KINDS.find(([, , pattern]) => pattern.test(action))?.[0] ?? "other";
const DATA_LABEL = { ...Object.fromEntries(DATA_KINDS.map(([id, label]) => [id, label])), other: "Other" };
// The audit log's own export (server/routes/audit-log.js), by its whole action.
const AUDIT_EXPORTS = { action: "Exported the audit log", exact: ["action"] };

function dataKinds(r) {
  if (!r) return null;
  const out = { exports: 0, downloads: 0, sent: 0, runs: 0, recordings: 0, other: 0 };
  for (const row of r.rows) out[dataKindOf(row.key)] += row.count;
  return out;
}

export async function dataAccess(run) {
  const cat = { category: "data" };
  const [now, before, actions, actionsBefore, byPerson, byPersonBefore, exportsBy, downloadsBy, slots, latest, auditExports] = await Promise.all([
    run.totals(cat),
    run.totals(cat, { previous: true }),
    run.audit(cat, "action", { top: 200 }),
    run.audit(cat, "action", { top: 200, previous: true }),
    run.audit(cat, "actor", { top: 200 }),
    run.audit(cat, "actor", { top: 200, previous: true }),
    run.audit({ ...cat, action: "export" }, "actor", { top: 200 }),
    run.audit({ ...cat, action: "download" }, "actor", { top: 200 }),
    run.timeline(cat),
    run.entries(cat),
    run.audit({ ...cat, ...AUDIT_EXPORTS }, "actor"),
  ]);
  if (actions?.more) run.note("Kinds are counted from the 200 most frequent kinds of entry.");
  const k = dataKinds(actions);
  const kb = dataKinds(actionsBefore);
  const rows = mergeRows(byPerson, { exports: exportsBy, downloads: downloadsBy });

  const kpis = [
    kpi("entries", "Data access entries", now?.total, { previous: before?.total }),
    kpi("exports", "Exports", k?.exports, { previous: kb?.exports }),
    kpi("downloads", "Downloads", k?.downloads, { previous: kb?.downloads }),
    kpi("runs", "Reports run", k?.runs, { previous: kb?.runs }),
    kpi("sent", "Reports sent", k?.sent, { previous: kb?.sent }),
    kpi("people", "People", byPerson?.rows.length, { previous: byPersonBefore?.rows.length, text: byPerson?.more ? "200+" : null }),
  ];
  const charts = [
    timeline(run, { id: "data-activity", title: "Data access over time", series: [{ key: "entries", label: "Entries" }], points: slotPoints(run, { entries: slots }) }),
    bars({ id: "by-kind", title: "By kind", series: [{ key: "count", label: "Entries" }], points: k ? Object.entries(k).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).map(([id, v]) => ({ key: id, label: DATA_LABEL[id], values: { count: v } })) : [] }),
  ];
  const tables = [
    table({
      id: "by-person",
      title: "By person",
      columns: [col("actor", "Who", "actor"), col("count", "Entries", "count"), col("exports", "Exports", "count"), col("downloads", "Downloads", "count"), col("last", "Last", "time")],
      rows: rows.map((r) => ({ actor: actorOfRow(r), count: r.count, exports: r.exports, downloads: r.downloads, last: r.last, _drill: run.actorDrill("data", actorOfRow(r)) })),
      more: byPerson?.more,
      empty: "Nothing was exported, downloaded or run in this period.",
      drill: run.drill("data"),
    }),
    table({
      id: "by-action",
      title: "By action",
      columns: [col("action", "Action"), col("kind", "Kind"), col("count", "Times", "count"), col("last", "Last", "time")],
      rows: (actions?.rows ?? []).map((r) => ({ action: r.key, kind: DATA_LABEL[dataKindOf(r.key)], count: r.count, last: r.last, _drill: run.drill("data", { action: r.key, exact: ["action"] }) })),
      more: actions?.more,
      empty: "Nothing was exported, downloaded or run in this period.",
    }),
    table({ id: "latest", title: "Latest", description: "The newest first.", columns: ENTRY_COLUMNS, rows: latest.map((e) => entryRow(run, e, "data")), more: (now?.total ?? 0) > latest.length, empty: "Nothing was exported, downloaded or run in this period.", drill: run.drill("data") }),
  ];
  const findings = [];
  for (const r of rows.filter((x) => x.exports >= 20).slice(0, 3)) findings.push(finding("medium", `${r.name} exported ${n(r.exports)} times`, "Many exports by one person: check they were needed.", { drill: run.actorDrill("data", actorOfRow(r), { action: "export" }) }));
  if (auditExports?.total) findings.push(finding("info", `The audit log was exported ${plural(auditExports.total, "time")}`, `By ${busiest(auditExports.rows, 5)}.`, { drill: run.drill("data", AUDIT_EXPORTS) }));

  const summary = now?.total
    ? `${capital(plural(now.total, "data access entry", "data access entries"))} over ${periodWords(run.period)}: ${plural(k?.exports, "export")}, ${plural(k?.downloads, "download")}, ${plural(k?.runs, "report")} run and ${n(k?.sent)} sent, by ${plural(byPerson?.rows.length, "person", "people")}.`
    : `Nothing was exported, downloaded or run over ${periodWords(run.period)}.`;
  return { summary, kpis, charts, tables, findings, links: [{ label: "Audit & logs › Data access & exports", view: "audit", section: "data" }] };
}
