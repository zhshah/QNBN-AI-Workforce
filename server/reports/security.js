import { access } from "../access.js";
import { agentAccess, limitText, MODE_LABEL, OPERATION } from "../agent-access.js";
import { actorOfRow, barPoints, bars, capital, col, ENTRY_COLUMNS, entryRow, finding, kpi, MAX_ROWS, n, plural, PLATFORM_CATEGORIES, slotPoints, sum, table, timeline, troubleTone } from "./kit.js";
import { DAY, periodWords, shortDateTime } from "./periods.js";

/** Security & access: the security overview, access and privileges, and administration changes. */

const ACCESS_LINK = { view: "access", section: "overview", label: "Open Access management" };
const riskFindings = (risks) => (risks ?? []).map((r) => finding(r.level, r.title, r.detail, { go: ACCESS_LINK }));
const riskTone = (risks) => (risks == null ? "neutral" : risks.some((r) => r.level === "high") ? "bad" : risks.some((r) => r.level === "medium") ? "warn" : "ok");

// ---------- Security overview ----------

export async function security(run) {
  const signins = { category: "signin", action: "Signed in", exact: ["action"] };
  const failed = { category: "signin", outcome: "failure,denied" };
  const refused = { category: "security", outcome: "denied" };
  const high = { severity: "high" };
  const [inNow, inBefore, failNow, failBefore, refNow, refBefore, highNow, highBefore, critical, inSlots, refSlots, highSlots, reasons, addresses, refusedWho, failedWho, outside, latestHigh, risks] = await Promise.all([
    run.totals(signins),
    run.totals(signins, { previous: true }),
    run.totals(failed),
    run.totals(failed, { previous: true }),
    run.totals(refused),
    run.totals(refused, { previous: true }),
    run.totals(high),
    run.totals(high, { previous: true }),
    run.totals({ severity: "critical" }),
    run.timeline(signins),
    run.timeline(refused),
    run.timeline(high),
    run.audit(refused, "action", { top: 8 }),
    run.audit(refused, "ip", { top: 200 }),
    run.audit(refused, "actor"),
    run.audit(failed, "actor"),
    run.audit({ actorKind: "external", category: PLATFORM_CATEGORIES }, "actor", { top: 200 }),
    run.entries(high),
    run.safe("Access management's access review", () => access.view().risks ?? [], null),
  ]);
  const addressCount = addresses ? addresses.rows.length : null;
  const people = outside ? outside.rows.length : null;
  const highRisks = (risks ?? []).filter((r) => r.level === "high").length;

  const kpis = [
    kpi("signins", "Sign-ins", inNow?.total, { previous: inBefore?.total }),
    kpi("failed-signins", "Failed sign-ins", failNow?.total, { previous: failBefore?.total, tone: troubleTone(failNow?.total, 10) }),
    kpi("refused", "Refused requests", refNow?.total, { previous: refBefore?.total, tone: troubleTone(refNow?.total, 100), hint: addressCount ? `From ${plural(addressCount, "address", "addresses")}${addresses.more ? " or more" : ""}` : null }),
    kpi("high", "High and critical events", highNow?.total, { previous: highBefore?.total, tone: critical?.total ? "bad" : highNow?.total ? "warn" : highNow ? "ok" : "neutral", hint: critical?.total ? `${n(critical.total)} critical` : null }),
    kpi("addresses", "Addresses refused", addressCount, { text: addresses?.more ? "200+" : null, hint: "Distinct addresses with a refused request" }),
    kpi("external", "Other organisations' people", people, { hint: outside ? `${plural(outside.total, "entry", "entries")} in the log` : null }),
    kpi("risks", "Access risks", risks?.length, { tone: riskTone(risks), hint: highRisks ? `${n(highRisks)} high` : "From Access management's access review" }),
  ];

  const charts = [
    timeline(run, {
      id: "security-activity",
      title: "Sign-ins, refused requests and high events",
      series: [
        { key: "signins", label: "Sign-ins" },
        { key: "refused", label: "Refused requests", tone: "warn" },
        { key: "high", label: "High and critical", tone: "bad" },
      ],
      points: slotPoints(run, { signins: inSlots, refused: refSlots, high: highSlots }),
    }),
    bars({ id: "refusal-reasons", title: "Why requests were refused", series: [{ key: "count", label: "Refused" }], points: barPoints(reasons?.rows) }),
  ];

  const tables = [
    table({
      id: "addresses",
      title: "Addresses with refused requests",
      description: "Where refused requests came from, the most first.",
      columns: [col("ip", "Address"), col("count", "Refused", "count"), col("first", "First", "time"), col("last", "Last", "time")],
      rows: (addresses?.rows ?? []).map((r) => ({ ip: r.key, count: r.count, first: r.first, last: r.last, _drill: run.drill("security", { ip: r.key, outcomes: ["denied"], exact: ["ip"] }) })),
      more: addresses?.more,
      empty: "No request was refused in this period.",
      drill: run.drill("security", { outcomes: ["denied"] }),
    }),
    table({
      id: "refused-people",
      title: "Who was refused",
      columns: [col("actor", "Who", "actor"), col("count", "Refused", "count"), col("last", "Last", "time")],
      rows: (refusedWho?.rows ?? []).map((r) => ({ actor: actorOfRow(r), count: r.count, last: r.last, _drill: run.actorDrill("security", actorOfRow(r), { outcomes: ["denied"] }) })),
      more: refusedWho?.more,
      empty: "Nobody was refused in this period.",
    }),
    table({
      id: "failed-signins",
      title: "Failed sign-ins",
      columns: [col("actor", "Who", "actor"), col("count", "Failed", "count"), col("last", "Last", "time")],
      rows: (failedWho?.rows ?? []).map((r) => ({ actor: actorOfRow(r), count: r.count, last: r.last, _drill: run.actorDrill("signin", actorOfRow(r), { outcomes: ["failure", "denied"] }) })),
      more: failedWho?.more,
      empty: "No sign-in failed in this period.",
      drill: run.drill("signin", { outcomes: ["failure", "denied"] }),
    }),
    table({
      id: "external",
      title: "Other organisations' people",
      description: "People of other organisations, signed in through Microsoft 365 Copilot or the MCP server.",
      columns: [col("actor", "Who", "actor"), col("count", "Entries", "count"), col("denied", "Refused", "count"), col("failures", "Failures", "count"), col("last", "Last seen", "time")],
      rows: (outside?.rows ?? []).map((r) => ({ actor: actorOfRow(r), count: r.count, denied: r.denied, failures: r.failures, last: r.last, _drill: run.actorDrill("all", actorOfRow(r)) })),
      more: outside?.more,
      empty: "Nobody of another organisation used the platform in this period.",
      drill: run.drill("all", { actorKinds: ["external"] }),
    }),
    table({
      id: "high-events",
      title: "High and critical events",
      description: "The newest first.",
      columns: [col("at", "Time", "time"), col("severity", "Severity", "severity"), col("category", "Category"), col("actor", "Who", "actor"), col("action", "Action"), col("target", "Target")],
      rows: latestHigh.map((e) => entryRow(run, e)),
      more: (highNow?.total ?? 0) > latestHigh.length,
      empty: "No high or critical event in this period.",
      drill: run.drill("all", { severity: "high" }),
    }),
  ];

  const findings = [];
  if (critical?.total) findings.push(finding("high", capital(plural(critical.total, "critical event")), "The most serious entries in the audit log in this period: open them to see what happened and who was involved.", { drill: run.drill("all", { severity: "critical", exact: ["severity"] }) }));
  const top = addresses?.rows[0];
  if (top && top.count >= 20) findings.push(finding("medium", `${n(top.count)} refused requests from ${top.key}`, `From ${shortDateTime(Date.parse(top.first), run.timeZone)} to ${shortDateTime(Date.parse(top.last), run.timeZone)}: a script, a scan or someone trying what they may not open.`, { drill: run.drill("security", { ip: top.key, outcomes: ["denied"], exact: ["ip"] }) }));
  if (refNow && refBefore && refNow.total >= 20 && refNow.total > 2 * refBefore.total) findings.push(finding("medium", "Refused requests more than doubled", `${n(refNow.total)} in this period against ${n(refBefore.total)} in ${run.period.previous.label}.`, { drill: run.drill("security", { outcomes: ["denied"] }) }));
  if (failNow?.total >= 5) findings.push(finding("medium", capital(plural(failNow.total, "failed sign-in")), "Sign-ins that did not complete: open them to see who and from where.", { drill: run.drill("signin", { outcomes: ["failure", "denied"] }) }));
  findings.push(...riskFindings(risks));

  const summary = `${capital(plural(inNow?.total, "sign-in"))} and ${plural(failNow?.total, "failed sign-in")} over ${periodWords(run.period)}; ${plural(refNow?.total, "request")} refused${addressCount ? ` from ${plural(addressCount, "address", "addresses")}` : ""}. ${highNow?.total ? capital(plural(highNow.total, "high or critical event", "high or critical events")) : "No high or critical event"}${risks ? `, and the access review lists ${plural(risks.length, "risk")}` : ""}.`;
  return {
    summary,
    kpis,
    charts,
    tables,
    findings,
    links: [
      { label: "Audit & logs › Security", view: "audit", section: "security" },
      { label: "Audit & logs › Sign-ins & sessions", view: "audit", section: "signin" },
      { label: "Access management", view: "access", section: "overview" },
    ],
  };
}

// ---------- Access & privileges ----------

const RANK = { deny: 0, ask: 1, allow: 2 };
/** What an AI agent may do beyond its defaults, as Access management's review counts it. */
function elevatedOf(agent) {
  return Object.entries(agent.ops ?? {})
    .filter(([op, v]) => {
      const d = agent.defaults?.[op];
      if (!d) return false;
      return RANK[v.mode] > RANK[d.mode] || (v.mode === "allow" && d.mode === "allow" && (v.limit == null ? d.limit != null : d.limit != null && v.limit > d.limit));
    })
    .map(([op, v]) => `${OPERATION[op]?.label ?? op}: ${MODE_LABEL[v.mode] ?? v.mode}${v.limit != null ? ` up to ${limitText(op, v.limit)}` : ""}`);
}

const TYPE = { user: "Person", group: "Group", external: "Other organisation" };
const whoOf = (a) => (a.principalUpn && a.principalType !== "group" && a.principalUpn !== a.principalName ? `${a.principalName} (${a.principalUpn})` : a.principalName);
const windowOf = (a) => (a.status === "scheduled" ? "Scheduled" : a.expiresAt ? "Time-bound" : "Permanent");
const nameOf = (by) => (typeof by === "string" ? by : (by?.name ?? null));

export async function accessReport(run) {
  const changes = { category: "access" };
  const [view, agents, now, before, slots, latest] = await Promise.all([
    run.safe("Access management", () => access.view(), null),
    run.safe("the AI agents' permissions", () => agentAccess.view().agents, null),
    run.totals(changes),
    run.totals(changes, { previous: true }),
    run.timeline(changes),
    run.entries(changes),
  ]);
  const list = (view?.assignments ?? []).filter((a) => a.status !== "expired");
  const active = list.filter((a) => a.active);
  const admins = list.filter((a) => a.roleId === "global-admin").sort((a, b) => Number(b.active) - Number(a.active) || String(a.principalName).localeCompare(String(b.principalName)));
  const activeAdmins = admins.filter((a) => a.active && a.principalType !== "external");
  const standing = activeAdmins.filter((a) => !a.expiresAt);
  const bounded = list.filter((a) => a.status === "time-bound" || a.status === "scheduled").sort((a, b) => String(a.expiresAt ?? "~").localeCompare(String(b.expiresAt ?? "~")));
  const soon = bounded.filter((a) => a.status === "time-bound" && Date.parse(a.expiresAt) - run.now <= 7 * DAY);
  const groups = list.filter((a) => a.principalType === "group");
  const outside = list.filter((a) => a.principalType === "external");
  const elevated = agents ? agents.map((a) => ({ agent: a, items: elevatedOf(a) })).filter((x) => x.items.length) : null;
  const roles = (view?.roles ?? []).slice().sort((a, b) => b.assignments - a.assignments || a.name.localeCompare(b.name));
  const risks = view ? (view.risks ?? []) : null;
  const sinceAssigned = (a) => run.since(a.assignedAt);

  const kpis = [
    kpi("roles", "Roles", view ? roles.length : null, { hint: view ? `${n(roles.filter((r) => !r.builtIn).length)} custom` : null }),
    kpi("assignments", "Active assignments", view ? active.length : null),
    kpi("global-admins", "Global Administrators", view ? activeAdmins.length : null, { tone: !view ? "neutral" : activeAdmins.length === 0 ? "bad" : activeAdmins.length > 3 ? "warn" : "ok", hint: view ? `${n(standing.length)} standing` : null }),
    kpi("time-bound", "Time-bound and scheduled", view ? bounded.length : null, { hint: soon.length ? `${n(soon.length)} end within 7 days` : null }),
    kpi("groups", "Assignments to groups", view ? groups.length : null),
    kpi("external", "Other organisations", view ? outside.length : null, { hint: "Assignments to their people" }),
    kpi("agents-elevated", "AI agents with elevated permissions", elevated?.length, { tone: elevated == null ? "neutral" : elevated.length ? "warn" : "ok" }),
    kpi("changes", "Access changes", now?.total, { previous: before?.total }),
    kpi("risks", "Access risks", risks?.length, { tone: riskTone(risks) }),
  ];

  const charts = [
    bars({ id: "role-holders", title: "Who holds which role", series: [{ key: "count", label: "Active assignments" }], points: roles.filter((r) => r.assignments > 0).slice(0, 10).map((r) => ({ key: r.id, label: r.name, values: { count: r.assignments } })) }),
    timeline(run, { id: "access-changes", title: "Access changes", series: [{ key: "changes", label: "Changes" }], points: slotPoints(run, { changes: slots }) }),
  ];

  const tables = [
    table({
      id: "global-admins",
      title: "Global Administrators",
      description: "Everyone who holds the role, and how: directly or through a group, permanently or for a time.",
      columns: [col("who", "Who"), col("type", "Type"), col("how", "Holds it"), col("window", "For"), col("ends", "Ends", "time"), col("assignedBy", "Assigned by"), col("assignedAt", "Assigned", "time")],
      rows: admins.map((a) => ({ who: whoOf(a), type: TYPE[a.principalType] ?? a.principalType, how: a.principalType === "group" ? `Through the group (${plural(a.members ?? 0, "member")})` : "Directly", window: windowOf(a), ends: a.expiresAt ?? null, assignedBy: nameOf(a.assignedBy), assignedAt: a.assignedAt ?? null, _drill: run.drill("access", { target: a.principalName }, sinceAssigned(a)) })),
      empty: "No Global Administrator is assigned.",
    }),
    table({
      id: "time-bound",
      title: "Time-bound and scheduled assignments",
      description: "The soonest to end first.",
      columns: [col("who", "Who"), col("type", "Type"), col("role", "Role"), col("window", "Status"), col("starts", "Starts", "time"), col("ends", "Ends", "time")],
      rows: bounded.map((a) => ({ who: whoOf(a), type: TYPE[a.principalType] ?? a.principalType, role: a.roleName, window: windowOf(a), starts: a.startsAt ?? null, ends: a.expiresAt ?? null, _drill: run.drill("access", { target: a.principalName }, sinceAssigned(a)) })),
      empty: "Every assignment is permanent.",
    }),
    table({
      id: "groups",
      title: "Assignments to groups",
      columns: [col("who", "Group"), col("role", "Role"), col("members", "Members", "count"), col("window", "For"), col("ends", "Ends", "time")],
      rows: groups.map((a) => ({ who: a.principalName, role: a.roleName, members: a.members ?? null, window: windowOf(a), ends: a.expiresAt ?? null, _drill: run.drill("access", { target: a.principalName }, sinceAssigned(a)) })),
      empty: "No role is assigned to a group.",
    }),
    table({
      id: "external",
      title: "Assignments to other organisations",
      description: "People of other organisations, by the account they sign in with through Microsoft 365 Copilot.",
      columns: [col("who", "Who"), col("account", "Account"), col("role", "Role"), col("organisation", "Organisation"), col("linked", "Linked"), col("ends", "Ends", "time")],
      rows: outside.map((a) => ({ who: a.principalName, account: a.principalUpn ?? null, role: a.roleName, organisation: a.tenantId ?? "Any allowed organisation", linked: a.linked ? "At their first sign-in" : "Not signed in yet", ends: a.expiresAt ?? null, _drill: run.drill("access", { target: a.principalName }, sinceAssigned(a)) })),
      empty: "No role is assigned to people of other organisations.",
    }),
    table({
      id: "agents-elevated",
      title: "AI agents with elevated permissions",
      description: "What each agent may do beyond its defaults (Access management › AI agents).",
      columns: [col("agent", "Agent"), col("elevated", "Beyond its defaults"), col("changedBy", "Changed by"), col("changedAt", "Changed", "time")],
      rows: (elevated ?? []).map(({ agent, items }) => ({ agent: agent.name, elevated: items.join(" · "), changedBy: nameOf(agent.updatedBy), changedAt: agent.updatedAt ?? null, _drill: run.drill("access", { q: agent.name }, run.since(agent.updatedAt)) })),
      empty: "Every AI agent works within its defaults.",
    }),
    table({
      id: "roles",
      title: "Roles",
      columns: [col("role", "Role"), col("kind", "Kind"), col("permissions", "Permissions"), col("holders", "Active assignments", "count")],
      rows: roles.map((r) => ({ role: r.name, kind: r.builtIn ? "Built-in" : "Custom", permissions: r.permissions.includes("*") ? "Every permission" : plural(r.permissions.length, "permission"), holders: r.assignments, _drill: run.drill("access", { q: r.name }, run.since(r.createdAt)) })),
      empty: "Access management could not be read.",
    }),
    table({ id: "access-changes", title: "Access changes in the period", description: "The newest first.", columns: ENTRY_COLUMNS, rows: latest.map((e) => entryRow(run, e, "access")), more: (now?.total ?? 0) > latest.length, empty: "No access change in this period.", drill: run.drill("access") }),
  ];

  const findings = riskFindings(risks);
  if (soon.length) findings.push(finding("info", `${plural(soon.length, "assignment")} end${soon.length === 1 ? "s" : ""} within 7 days`, soon.slice(0, 3).map((a) => `${a.principalName} (${a.roleName}) on ${shortDateTime(Date.parse(a.expiresAt), run.timeZone)}`).join(", "), { go: { view: "access", section: "users", label: "Open Access management › Users" } }));

  const summary = view
    ? `${capital(plural(activeAdmins.length, "Global Administrator"))} (${n(standing.length)} standing) and ${plural(active.length, "active role assignment")} across ${plural(roles.filter((r) => r.assignments > 0).length, "role")}: ${n(bounded.length)} time-bound or scheduled, ${n(outside.length)} for other organisations. ${capital(plural(now?.total, "access change"))} over ${periodWords(run.period)}${risks ? `; the access review lists ${plural(risks.length, "risk")}` : ""}.`
    : `Access management could not be read. ${capital(plural(now?.total, "access change"))} over ${periodWords(run.period)}.`;
  return {
    summary,
    kpis,
    charts,
    tables,
    findings,
    links: [
      { label: "Access management › Users", view: "access", section: "users" },
      { label: "Access management › Roles", view: "access", section: "roles" },
      { label: "Access management › AI agents", view: "access", section: "agents" },
      { label: "Audit & logs › Access & roles", view: "audit", section: "access" },
    ],
  };
}

// ---------- Administration changes ----------

export async function adminChanges(run) {
  const admin = { category: "admin" };
  const [now, before, byPerson, byPersonBefore, byArea, slots, hours, latest] = await Promise.all([
    run.totals(admin),
    run.totals(admin, { previous: true }),
    run.audit(admin, "actor", { top: 200 }),
    run.audit(admin, "actor", { top: 200, previous: true }),
    run.audit(admin, "target", { top: 200 }),
    run.timeline(admin),
    run.hours(admin),
    run.entries(admin, 500),
  ]);
  const late = hours ? sum(hours.filter((r) => run.outOfHours(r.key)), (r) => r.count) : null;
  const lateEntries = latest.filter((e) => run.outOfHours(e.at));

  const kpis = [
    kpi("changes", "Changes", now?.total, { previous: before?.total }),
    kpi("people", "People who changed something", byPerson?.rows.length, { previous: byPersonBefore?.rows.length, text: byPerson?.more ? "200+" : null }),
    kpi("areas", "Areas changed", byArea?.rows.length, { text: byArea?.more ? "200+" : null }),
    kpi("failures", "Changes that failed", now?.failures, { previous: before?.failures, tone: troubleTone(now?.failures, 10) }),
    kpi("out-of-hours", "Out of hours", late, { tone: late == null ? "neutral" : late ? "warn" : "ok", hint: "Before 07:00 or after 19:00" }),
  ];
  const charts = [
    timeline(run, {
      id: "admin-changes",
      title: "Changes over time",
      series: [
        { key: "changes", label: "Changes" },
        { key: "failures", label: "Failed", tone: "bad" },
      ],
      points: slotPoints(run, { changes: slots, failures: slots }, (row, name) => (name === "changes" ? row.count : row.failures)),
    }),
    bars({ id: "admin-areas", title: "Changes by area", series: [{ key: "count", label: "Changes" }], points: barPoints(byArea?.rows) }),
  ];
  const tables = [
    table({
      id: "by-person",
      title: "By person",
      columns: [col("actor", "Who", "actor"), col("count", "Changes", "count"), col("failures", "Failed", "count"), col("first", "First", "time"), col("last", "Last", "time")],
      rows: (byPerson?.rows ?? []).map((r) => ({ actor: actorOfRow(r), count: r.count, failures: r.failures, first: r.first, last: r.last, _drill: run.actorDrill("admin", actorOfRow(r)) })),
      more: byPerson?.more,
      empty: "Nobody changed anything in this period.",
    }),
    table({
      id: "by-area",
      title: "By area",
      columns: [col("area", "Area"), col("count", "Changes", "count"), col("failures", "Failed", "count"), col("last", "Last", "time")],
      rows: (byArea?.rows ?? []).map((r) => ({ area: r.key ?? "Not named", count: r.count, failures: r.failures, last: r.last, _drill: run.drill("admin", { target: r.key, exact: ["target"] }) })),
      more: byArea?.more,
      empty: "Nothing was changed in this period.",
    }),
    table({ id: "latest", title: "Latest changes", description: "The newest first, with what changed.", columns: ENTRY_COLUMNS, rows: latest.slice(0, MAX_ROWS).map((e) => entryRow(run, e, "admin")), more: (now?.total ?? 0) > MAX_ROWS, empty: "Nothing was changed in this period.", drill: run.drill("admin") }),
    table({
      id: "out-of-hours",
      title: "Changes out of hours",
      description: `Made before 07:00 or after 19:00 (${run.timeZone}), the newest first.`,
      columns: [col("at", "Time", "time"), col("actor", "Who", "actor"), col("action", "Action"), col("target", "Target")],
      rows: lateEntries.map((e) => entryRow(run, e, "admin", { detail: false })),
      more: (late ?? 0) > Math.min(lateEntries.length, MAX_ROWS),
      empty: "No change was made out of hours.",
    }),
  ];
  const findings = [];
  if (late) {
    const last = lateEntries[0];
    findings.push(finding(late >= 10 ? "medium" : "low", `${capital(plural(late, "change"))} made out of hours`, `Before 07:00 or after 19:00 (${run.timeZone})${last ? `: the latest by ${last.actor?.name ?? "someone"} at ${shortDateTime(Date.parse(last.at), run.timeZone)} (${last.action})` : ""}.`, { drill: run.drill("admin") }));
  }
  if (now?.failures) findings.push(finding("low", `${capital(plural(now.failures, "change"))} did not go through`, "A change was refused or failed: open them to see why.", { drill: run.drill("admin", { outcomes: ["failure"] }) }));

  const summary = `${capital(plural(now?.total, "change"))} by ${plural(byPerson?.rows.length, "person", "people")} in ${plural(byArea?.rows.length, "area")} over ${periodWords(run.period)}${late != null ? `; ${n(late)} out of hours` : ""}.`;
  return { summary, kpis, charts, tables, findings, links: [{ label: "Audit & logs › Administration", view: "audit", section: "admin" }] };
}
