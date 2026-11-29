import { access, addRules } from "../access.js";
import { agentAccess, limitText } from "../agent-access.js";
import { approvers, APPROVAL_TYPES, countApprovals, useMissions } from "../approvers.js";
import { auditLog } from "../audit-log.js";
import { autonomy } from "../autonomy.js";
import { config } from "../config.js";
import { hotelToday } from "../crm.js";
import { industry } from "../industry.js";
import { qnbn } from "../qnbn.js";
import { teams } from "../teams.js";
import { teamsApprovals } from "../teams-settings.js";
import { poWaiting } from "../teams-views.js";
import { workflows } from "../workflows.js";

/**
 * Access management › Approvers: who approves which requests. The catalogue of the kinds of approval (what arrives, from
 * where, how the approvers are told, who decides and how many there were) and the routing map of every approval and
 * decision in the platform (server/approvers.js), with the live parts: the edition, the roles that may approve, whether
 * Microsoft Teams and the email fallback are on, what the agents do on their own and the counts. Read with "Access and
 * audit"; the nominees themselves change with PUT /api/approvers (Access management).
 */

addRules({ reads: [[/^\/api\/approvers\/catalog$/, "view.access", "Approvers: who approves which requests"]] });

const DAY = 86_400_000;
const COUNTS_MS = 15_000;
const AUDIT_MAX = 5_000;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const andList = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? ""));
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;

/** The roles that may approve (Approve and reject, or every permission), with their limit and how many hold them. */
function approverRoles() {
  const assignments = access.view().assignments.filter((a) => a.active);
  return access
    .roles()
    .filter((r) => r.permissions.includes("*") || r.permissions.includes("missions.approve"))
    .map((r) => ({ id: r.id, name: r.name, limit: r.approvalLimit ?? null, holders: assignments.filter((a) => a.roleId === r.id).length }))
    .sort((a, b) => (a.limit ?? Infinity) === (b.limit ?? Infinity) ? a.name.localeCompare(b.name) : (b.limit ?? Infinity) - (a.limit ?? Infinity));
}

/** Whether the ways of telling an approver beyond the app are on now, and how. */
function channelsNow() {
  const t = teamsApprovals?.get?.() ?? {};
  const on = Boolean(teams.enabled);
  const where = t.deliver === "channel" ? "in the team channel" : t.deliver === "both" ? "in the first approver's chat with the app and in the team channel" : "in the first approver's chat with the app";
  const paging = Boolean(config.organisation?.humanLoopAlerts);
  return {
    app: { detail: `Human in the loop's queue, the mission and the page the request belongs to${paging ? "; Human in the loop pages the approver as its rules say" : "; paging is off (Admin › Organisation)"}` },
    teams: { on, detail: on ? `A card ${where} (Admin › Microsoft Teams)` : "Microsoft Teams is not set up (Admin › Microsoft Teams): approvals wait in the app" },
    email: { on: on && t.unreachable === "email", detail: on && t.unreachable === "email" ? "A link to decide in the app, when nobody who may decide has the app in Microsoft Teams" : "Off: when nobody who may decide has the app in Microsoft Teams, it waits in the app (Admin › Microsoft Teams)" },
    sms: { on: paging, detail: "Human in the loop's escalation rules" },
    whatsapp: { on: paging, detail: "Human in the loop's escalation rules" },
    phone: { on: paging, detail: "Human in the loop's escalation rules: an AI agent calls the person" },
  };
}

/** What the AI agents do on their own before a kind reaches a person, one line each (the kinds with an agent limit). */
function ownLines() {
  const agents = agentAccess.view().agents;
  const out = {};
  for (const t of APPROVAL_TYPES) {
    if (!t.ops?.length) continue;
    const alone = [];
    const ask = [];
    for (const a of agents) {
      const op = t.ops.find((o) => a.ops[o] && a.ops[o].mode !== "deny");
      if (!op) continue;
      const p = a.ops[op];
      if (p.mode === "allow") alone.push(`${a.name} ${p.limit == null ? "without a limit" : `up to ${limitText(op, p.limit)}`}`);
      else ask.push(a.name);
    }
    const parts = [];
    if (alone.length) parts.push(`On their own: ${andList(alone.slice(0, 4))}${alone.length > 4 ? ` and ${alone.length - 4} more` : ""}; above that, a person decides.`);
    if (ask.length) parts.push(`${andList(ask.slice(0, 4))}${ask.length > 4 ? ` and ${ask.length - 4} more` : ""} ${ask.length === 1 ? "asks" : "ask"} a person every time.`);
    out[t.key] = parts.join(" ") || "No AI agent may do this, so the agents' own work sends none of these.";
  }
  const p = autonomy.policy;
  out.autonomy = p.enabled ? `The autonomy policy lets the agents act on their own up to ${qar(p.spendLimitQar)} at ${Math.round(p.minConfidence * 100)}% confidence; above that, a person decides.` : "Autonomous mode is off: the policy only records what it would do. Each agent's permissions still send what they say to ask about.";
  return out;
}

let cache = { at: 0, value: null };

/** The approvals of each kind now and in the last 30 days (worked out at most every 15 seconds). */
async function countsNow(now = Date.now()) {
  if (cache.value && now - cache.at < COUNTS_MS) return cache.value;
  const audit = [];
  try {
    for await (const e of auditLog.rows({ category: "approval", from: new Date(now - 30 * DAY).toISOString() }, AUDIT_MAX)) if (["approval.requested", "approval.decided"].includes(e.data?.type)) audit.push(e);
  } catch {
    // The audit log can't be read right now: the requests the app keeps still count.
  }
  const telecom = industry.active().id === "telecom" && qnbn.ready;
  const recent = (iso) => Boolean(iso) && Date.parse(iso) >= now - 30 * DAY;
  const value = countApprovals(
    {
      requests: agentAccess.requests(),
      audit,
      decisions: autonomy.decisions(),
      purchases: workflows
        .list()
        .filter((w) => w.data?.po)
        .map((mission) => ({ mission, waiting: poWaiting(mission) })),
      access: telecom ? qnbn.accessRequests({ days: 30, limit: 5_000 }).items : [],
      disputes: telecom ? qnbn.disputes().items.filter((x) => x.open || recent(x.noticeAt) || recent(x.resolvedAt)) : [],
    },
    { now, today: hotelToday() },
  );
  cache = { at: now, value };
  return value;
}

/** The catalogue with everything live, as the page reads it. */
export async function catalogNow() {
  const edition = industry.active();
  const view = approvers.catalog({ edition: { id: edition.id, name: edition.name }, roles: approverRoles(), channels: channelsNow(), counts: await countsNow(), own: ownLines() });
  const waiting = view.types.reduce((n, t) => n + (t.inEdition ? t.counts.pending : 0), 0);
  return { ...view, summary: { kinds: view.types.filter((t) => t.inEdition).length, nominated: view.types.filter((t) => t.inEdition && t.approvers.some((p) => p.active)).length, waiting, waitingText: plural(waiting, "approval") } };
}

export default function register(app) {
  // An approval raised in a designed process, a plan or an order's run is typed by its mission.
  useMissions((id) => workflows.get(id));
  app.get("/api/approvers/catalog", async (_req, res) => {
    res.set("Cache-Control", "no-store").json(await catalogNow());
  });
}
