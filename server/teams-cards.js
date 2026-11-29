/**
 * Adaptive Cards (schema 1.5, Universal Actions) for Microsoft Teams: approvals that update in place once someone decides,
 * alerts, the daily digest and the AI workforce's answers. Builders: the models come from server/teams-views.js, and the
 * approval card's own words from Admin › Messages (approvalWords).
 */
import { defineMessages, line, templates } from "./message-wording.js";

export const CARD = "application/vnd.microsoft.card.adaptive";

const flat = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const text = (value, extra = {}) => ({ type: "TextBlock", text: String(value ?? ""), wrap: true, ...extra });
const col = (items, width = "stretch", extra = {}) => ({ type: "Column", width, items: items.filter(Boolean), ...extra });
const cols = (columns, extra = {}) => ({ type: "ColumnSet", columns: columns.filter(Boolean), ...extra });
const img = (url, extra = {}) => (url ? { type: "Image", url, ...extra } : null);
const factSet = (rows) => {
  const facts = rows.filter((r) => r && r[1] != null && flat(r[1]) !== "").map(([title, value]) => ({ title, value: flat(value) }));
  return facts.length ? { type: "FactSet", facts, spacing: "Medium" } : null;
};
const openUrl = (title, url) => (url ? { type: "Action.OpenUrl", title, url } : null);
const execute = (title, verb, data, extra = {}) => ({ type: "Action.Execute", title, verb, data, ...extra });
const md = (value) => flat(value).replace(/([*_[\]`])/g, "\\$1");

/** Optional parts are written `condition && element`: drops the empty ones at every level (Teams rejects null elements). */
function prune(node) {
  if (Array.isArray(node)) return node.filter(Boolean).map(prune);
  if (node && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, prune(value)]));
  return node;
}

/** A card with the given body and actions (empty parts dropped), full width in Teams. */
export function card(body, actions = [], extra = {}) {
  const out = { type: "AdaptiveCard", $schema: "http://adaptivecards.io/schemas/adaptive-card.json", version: "1.5", body: prune(body.flat()), msteams: { width: "Full" }, ...extra };
  const list = prune(actions);
  if (list.length) out.actions = list;
  return out;
}

/** The message activity carrying a card (`summary` is the notification and chat-list preview text). */
export const cardMessage = (content, summary) => ({ type: "message", summary: flat(summary).slice(0, 200), attachments: [{ contentType: CARD, content }] });

/** The organisation's strip on every card: its logo, a kicker line and the title, with a status on the right. */
function header(ctx, { kicker, title, subtitle = null, status = null, tone = "Default" }) {
  return cols([
    ctx.logo && col([img(ctx.logo, { size: "Small", style: "Person", altText: ctx.brand })], "auto", { verticalContentAlignment: "Center" }),
    col([text(`${ctx.product.toUpperCase()} · ${kicker.toUpperCase()}`, { size: "Small", weight: "Bolder", color: "Accent", spacing: "None" }), text(title, { size: "Large", weight: "Bolder", spacing: "Small" }), subtitle && text(subtitle, { isSubtle: true, spacing: "None" })], "stretch", { verticalContentAlignment: "Center" }),
    status && col([text(status, { weight: "Bolder", color: tone, horizontalAlignment: "Right" })], "auto", { verticalContentAlignment: "Center" }),
  ]);
}

/** An agent with its portrait and one line about what it does or asks. */
function agentStrip(ctx, agent, line, sub = null) {
  if (!agent) return line ? text(line, { spacing: "Medium" }) : null;
  return {
    type: "Container",
    style: "emphasis",
    spacing: "Medium",
    items: [
      cols([
        col([img(ctx.photo(agent.key), { size: "Small", style: "Person", altText: agent.name })], "auto", { verticalContentAlignment: "Center" }),
        col([text(`**${md(agent.name)}** · ${md(agent.title)}${agent.department ? ` · ${md(agent.department)}` : ""}`, { size: "Small", spacing: "None" }), line && text(line, { spacing: "None", weight: "Bolder" }), sub && text(sub, { isSubtle: true, size: "Small", spacing: "None" })], "stretch", { verticalContentAlignment: "Center" }),
      ]),
    ],
  };
}

const footer = (ctx, words) => text(words ?? `${ctx.product} · ${ctx.organisation}`, { size: "Small", isSubtle: true, spacing: "Medium" });

// The approval card's own words (Admin › Messages): its statuses, headings and buttons. What it is about comes with the model.
export const approvalWords = defineMessages({
  id: "messages.teams.approval-card",
  title: "Microsoft Teams: the approval card",
  description: "The words on every approval card in Teams (purchase orders, AI agents' requests, autonomous decisions and people's tasks): its status, the headings of its details, who decided and where, the comment box and the buttons. What the approval is about comes with it.",
  fields: [
    ...templates({}, [
      { key: "waitingForYou", label: "Status: waiting for them", help: "On the card of someone who may decide it", required: true, max: 60, default: "Waiting for you" },
      { key: "waiting", label: "Status: waiting", help: "On the card of someone who may not decide it", required: true, max: 60, default: "Waiting" },
      { key: "approved", label: "Status: approved", required: true, max: 60, default: "Approved" },
      { key: "rejected", label: "Status: rejected", required: true, max: 60, default: "Rejected" },
      { key: "closed", label: "Status: no longer waiting", help: "Closed without a decision", required: true, max: 60, default: "No longer waiting" },
      { key: "cancelled", label: "Status: cancelled", required: true, max: 60, default: "Cancelled" },
      { key: "taskDone", label: "A person's task: done", required: true, max: 60, default: "Done" },
      { key: "taskNotDone", label: "A person's task: not done", required: true, max: 60, default: "Not done" },
      { key: "practice", label: "Practice run", help: "On the autopilot's practice missions", required: true, max: 300, default: "Practice run: the autopilot's background mission. Deciding here is real for the mission, nothing leaves the app." },
      { key: "checks", label: "Heading: the checks", required: true, max: 60, default: "Checks" },
      { key: "why", label: "Heading: why", required: true, max: 60, default: "Why" },
      { key: "risks", label: "Heading: risk flags", required: true, max: 60, default: "Risk flags" },
      { key: "atStake", label: "Heading: at stake", required: true, max: 60, default: "At stake" },
      { key: "viaTeams", label: "Decided in Microsoft Teams", required: true, max: 60, default: "in Microsoft Teams" },
      { key: "viaApp", label: "Decided in the app", required: true, max: 60, default: "in the app" },
      { key: "viaPhone", label: "Decided on the phone", required: true, max: 60, default: "on the phone" },
      { key: "viaEmail", label: "Decided by email", required: true, max: 60, default: "by email" },
      { key: "viaPolicy", label: "Decided by policy", required: true, max: 60, default: "by policy" },
      { key: "comment", label: "Comment box", help: "Shown in the box while it is empty", required: true, max: 120, default: "Add a comment (optional)" },
      { key: "taskComment", label: "Comment box, a person's task", required: true, max: 120, default: "What should the team know? (optional)" },
      { key: "approve", label: "Button: approve", required: true, max: 40, default: "Approve" },
      { key: "reject", label: "Button: reject", required: true, max: 40, default: "Reject" },
      { key: "openMission", label: "Button: open the mission", required: true, max: 60, default: "Open the mission" },
      { key: "openApp", label: "Button: open in the app", help: "When the approval has no mission", required: true, max: 60, default: "Open in the app" },
      { key: "openCrm", label: "Button: open the CRM case", required: true, max: 60, default: "Open the CRM case" },
    ]),
    ...templates({ outcome: ["How it ended (a status above)", "Approved"], name: ["Who decided", "Mariam Al-Sulaiti"] }, [
      { key: "decidedBy", label: "Who decided", help: "The time and where they decided follow it", required: true, max: 120, default: "{{outcome}} by {{name}}" },
    ]),
    ...templates({ ref: ["The approval's reference", "WF-1A2B3C"], product: ["The product's name", "QNBN AI Workforce"] }, [
      { key: "footer", label: "Footer", required: true, max: 300, default: "{{ref}} · {{product}} · decisions are checked against your role in Access management and audited" },
      { key: "taskFooter", label: "Footer, a person's task", required: true, max: 300, default: "{{ref}} · {{product}} · tasks are checked against your role in Access management and audited" },
    ]),
  ],
});

const TONE = { approved: "Good", rejected: "Attention", expired: "Default", cancelled: "Default", pending: "Warning" };
const VIA = { teams: "viaTeams", app: "viaApp", phone: "viaPhone", email: "viaEmail", policy: "viaPolicy" };
// What an approval card can leave out (Admin › Microsoft Teams › Approvals in Teams): it shows everything unless told.
export const APPROVAL_DETAILS = ["agent", "facts", "checks", "why", "risks", "value", "comment", "links"];

/** The card's status word and tone: a person's task is done or not, rather than approved or rejected. */
function outcomeOf(t, m) {
  const words = { approved: m.task ? t.taskDone : t.approved, rejected: m.task ? t.taskNotDone : t.rejected, expired: t.closed, cancelled: t.cancelled, pending: t.waitingForYou };
  const status = Object.hasOwn(words, m.status) ? m.status : "pending";
  return [line(words[status]), TONE[status]];
}

/**
 * An approval as Teams shows it. `canDecide` adds the comment box and Approve / Reject (Action.Execute); `userIds` sets
 * the automatic refresh, so whoever opens the card sees its latest state; `notice` or `error` add a line at the top;
 * `show` lists the details it shows (APPROVAL_DETAILS).
 */
export function approvalCard(ctx, m, { canDecide = false, userIds = [], notice = null, error = null, reason = null, show = APPROVAL_DETAILS } = {}) {
  const t = approvalWords.get();
  const shows = new Set(show);
  const [label, tone] = outcomeOf(t, m);
  const pending = m.status === "pending";
  const decided = m.decided;
  const heading = (key) => md(line(t[key]));
  const via = (v) => (VIA[v] ? line(t[VIA[v]]) : md(v));
  const body = [
    header(ctx, { kicker: m.kicker, title: m.title, subtitle: m.subtitle, status: pending && !canDecide ? line(t.waiting) : label, tone }),
    error && { type: "Container", style: "attention", spacing: "Medium", items: [text(error, { weight: "Bolder", size: "Small" })] },
    notice && { type: "Container", style: "accent", spacing: "Medium", items: [text(notice, { size: "Small" })] },
    m.practice && text(line(t.practice), { size: "Small", color: "Warning" }),
    shows.has("agent") && agentStrip(ctx, m.agent, m.ask, m.askSub),
    shows.has("facts") && factSet(m.facts),
    shows.has("checks") &&
      m.checks?.length && {
        type: "Container",
        spacing: "Medium",
        items: [text(line(t.checks), { weight: "Bolder", size: "Small" }), ...m.checks.map((c) => text(`${c.ok === false ? "✗" : c.ok ? "✓" : "?"} **${md(c.label)}** · ${md(c.detail)}`, { size: "Small", spacing: "None", color: c.ok === false ? "Attention" : "Default" }))],
      },
    shows.has("why") && m.why && text(`**${heading("why")}:** ${md(m.why)}`, { size: "Small", spacing: "Medium" }),
    shows.has("risks") && m.risks?.length && text(`**${heading("risks")}:** ${m.risks.map(md).join(" · ")}`, { size: "Small", color: "Warning", spacing: "Small" }),
    shows.has("value") && m.valueAtStake && text(`**${heading("atStake")}:** ${md(m.valueAtStake)}`, { size: "Small", spacing: "Small" }),
    decided && {
      type: "Container",
      style: m.status === "approved" ? "good" : m.status === "rejected" ? "attention" : "emphasis",
      spacing: "Medium",
      items: [
        decided.by
          ? text(`${m.status === "approved" ? "✓" : m.status === "rejected" ? "✗" : "•"} **${md(line(t.decidedBy, { outcome: label, name: decided.by }))}** · ${decided.clock ?? ""}${decided.via ? ` · ${via(decided.via)}` : ""}`, { spacing: "None" })
          : text(`• **${label}**${decided.clock ? ` · ${decided.clock}` : ""}`, { spacing: "None" }),
        decided.comment && text(`“${md(decided.comment)}”`, { isSubtle: true, size: "Small", spacing: "None" }),
        decided.note && text(md(decided.note), { isSubtle: true, size: "Small", spacing: "None" }),
      ],
    },
    pending && !canDecide && reason && text(reason, { size: "Small", isSubtle: true, spacing: "Medium" }),
    pending && canDecide && shows.has("comment") && { type: "Input.Text", id: "comment", placeholder: line(m.task ? t.taskComment : t.comment), isMultiline: true, maxLength: 300, spacing: "Medium" },
    footer(ctx, line(m.task ? t.taskFooter : t.footer, { ref: m.ref.split(":")[1], product: ctx.product })),
  ];
  const actions = [
    pending && canDecide && execute(m.verbs?.[0] ?? line(t.approve), "approve", { ref: m.ref }, { style: "positive" }),
    pending && canDecide && execute(m.verbs?.[1] ?? line(t.reject), "reject", { ref: m.ref }, { style: "destructive" }),
    shows.has("links") && openUrl(line(m.missionId ? t.openMission : t.openApp), m.links?.app),
    shows.has("links") && openUrl(m.links?.crmLabel ?? line(t.openCrm), m.links?.crm),
  ];
  const refresh = pending && userIds.length ? { refresh: { action: execute("Refresh", "refresh", { ref: m.ref }), userIds: userIds.slice(0, 60) } } : {};
  return card(body, actions, refresh);
}

/**
 * Something that waits for a person (Human in the loop, server/human-loop.js): what it is, why it needs them, who was
 * alerted, and the buttons that apply now: Take it, Let the agents handle it (an email), Resolved. `canAct` shows them
 * (the server checks the person's role when one is pressed); `userIds` keeps the card current when it is opened. The
 * model brings the buttons' and the note box's words (`labels`, `prompts`) and the footer (Admin › Messages).
 */
export function escalationCard(ctx, m, { canAct = false, userIds = [], notice = null, error = null } = {}) {
  const a = canAct ? (m.actions ?? {}) : {};
  const any = Boolean(a.take || a.agents || a.done);
  const body = [
    header(ctx, { kicker: m.kicker, title: m.title, subtitle: m.subtitle, status: m.status, tone: m.tone }),
    error && { type: "Container", style: "attention", spacing: "Medium", items: [text(error, { weight: "Bolder", size: "Small" })] },
    notice && { type: "Container", style: "warning", spacing: "Medium", items: [text(notice, { size: "Small", weight: "Bolder" })] },
    agentStrip(ctx, m.agent, m.line, m.sub),
    factSet(m.facts ?? []),
    any && { type: "Input.Text", id: "comment", placeholder: a.agents ? m.prompts?.agents : m.prompts?.note, isMultiline: true, maxLength: 300, spacing: "Medium" },
    footer(ctx, m.footer),
  ];
  const actions = [
    a.take && execute(m.labels?.take, "hl_take", { case: m.id }, { style: "positive" }),
    a.agents && execute(m.labels?.agents, "hl_agents", { case: m.id }),
    a.done && execute(m.labels?.done, "hl_done", { case: m.id }),
    openUrl(m.labels?.open, m.link),
  ];
  const refresh = any && userIds.length ? { refresh: { action: execute("Refresh", "hl_refresh", { case: m.id }), userIds: userIds.slice(0, 60) } } : {};
  return card(body, actions, refresh);
}

/** A notification: a mission that needs a person, a completed one, a VIP arrival, a test message or a welcome. */
export function noticeCard(ctx, n) {
  return card(
    [
      header(ctx, { kicker: n.kicker, title: n.title, subtitle: n.subtitle, status: n.status, tone: n.tone }),
      agentStrip(ctx, n.agent, n.line, n.lineSub),
      !n.agent && n.line && text(n.line, { spacing: "Medium" }),
      factSet(n.facts ?? []),
      n.bullets?.length && { type: "Container", spacing: "Medium", items: n.bullets.map((b) => text(`• ${b}`, { size: "Small", spacing: "None" })) },
      n.note && text(n.note, { size: "Small", isSubtle: true, spacing: "Medium" }),
      footer(ctx, n.footer),
    ],
    [...(n.links ?? []).map(([title, url]) => openUrl(title, url)), ...(n.actions ?? [])],
  );
}

/** A small table of rows: [label, value, detail] lines under a title (status, missions, value, digest). */
function rowsBlock(title, rows, emptyText) {
  return {
    type: "Container",
    spacing: "Medium",
    items: [
      text(title, { weight: "Bolder", size: "Small" }),
      ...(rows.length
        ? rows.map(([left, right, sub]) =>
            cols(
              [col([text(left, { size: "Small", spacing: "None" }), sub && text(sub, { size: "Small", isSubtle: true, spacing: "None" })]), right != null && col([text(String(right), { size: "Small", weight: "Bolder", horizontalAlignment: "Right" })], "auto")],
              { spacing: "Small" },
            ),
          )
        : [text(emptyText, { size: "Small", isSubtle: true, spacing: "None" })]),
    ],
  };
}

/** Big numbers side by side (the digest and status). */
function kpis(items) {
  return cols(
    items.filter(Boolean).map((k) => col([text(String(k.value), { size: "ExtraLarge", weight: "Bolder", spacing: "None", color: k.tone ?? "Default" }), text(k.label, { size: "Small", isSubtle: true, spacing: "None" })], "stretch")),
    { spacing: "Medium" },
  );
}

/** The operation at a glance; also the daily digest (with its own kicker). */
export function summaryCard(ctx, s) {
  return card(
    [
      header(ctx, { kicker: s.kicker, title: s.title, subtitle: s.subtitle }),
      kpis(s.kpis),
      ...(s.sections ?? []).map((sec) => rowsBlock(sec.title, sec.rows, sec.empty ?? "Nothing right now")),
      s.note && text(s.note, { size: "Small", isSubtle: true, spacing: "Medium" }),
      footer(ctx, s.footer),
    ],
    [...(s.links ?? []).map(([title, url]) => openUrl(title, url)), s.refreshVerb && execute("Refresh", s.refreshVerb, { ref: s.refreshVerb })],
  );
}

/** The AI workforce's answer to a question, with the sources it used (numbered as in the answer). */
export function answerCard(ctx, a) {
  const lines = String(a.answer ?? "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  return card(
    [
      header(ctx, { kicker: `Ask ${ctx.brand}`, title: a.title ?? "Answer", subtitle: a.question ? `“${flat(a.question).slice(0, 160)}”` : null }),
      ...lines.map((l, i) => text(l.startsWith("- ") ? `• ${l.slice(2)}` : l, { spacing: i ? "Small" : "Medium" })),
      a.citations?.length && {
        type: "Container",
        spacing: "Medium",
        separator: true,
        items: [text("Sources", { weight: "Bolder", size: "Small" }), ...a.citations.slice(0, 8).map((c) => text(`[${c.id}] **${md(c.system)}** · ${c.link ? `[${md(c.title || c.source)}](${c.link})` : md(c.title || c.source)}${c.detail ? ` — ${md(String(c.detail).slice(0, 140))}` : ""}`, { size: "Small", spacing: "Small" }))],
      },
      footer(ctx, a.footer),
    ],
    (a.links ?? []).map(([title, url]) => openUrl(title, url)),
  );
}

/**
 * Commands and what they do, plus who the person is to the platform. The words come with the model (Admin › Messages);
 * `agentsLine` null leaves out the line about the AI agents and the roster's button (they don't chat in Teams).
 */
export function helpCard(ctx, h) {
  const labels = h.labels ?? {};
  const agentsLine = h.agentsLine === undefined ? `Talk to an AI agent by name: “${h.example ?? "Layla"}, how many rooms are free tonight?” (the chat stays with them until you name another or say “back to the assistant”), or ask “who's on duty?”.` : h.agentsLine;
  const askLine = h.askLine === undefined ? "Or just ask a question in your own words: answers come from Azure AI Search, Microsoft Fabric, Dynamics 365 and the live operation, with their sources." : h.askLine;
  return card(
    [
      header(ctx, { kicker: h.kicker ?? "Help", title: h.title, subtitle: h.subtitle }),
      h.intro && text(h.intro, { spacing: "Medium" }),
      factSet(h.commands.map((c) => [c.title, c.description])),
      h.you && text(h.you, { size: "Small", spacing: "Medium" }),
      agentsLine && text(agentsLine, { size: "Small", spacing: "Medium" }),
      askLine && text(askLine, { size: "Small", isSubtle: true, spacing: "Medium" }),
      footer(ctx),
    ],
    [agentsLine && execute(labels.roster ?? "Who's on duty", "roster", { ref: "roster" }), execute(labels.status ?? "Status", "status", { ref: "status" }), execute(labels.approvals ?? "Approvals", "approvals", { ref: "approvals" }), openUrl(labels.open ?? "Open the app", h.appUrl)],
  );
}

/** A short reply card (a refusal, a confirmation or an error) with optional links. */
export function replyCard(ctx, r) {
  return card(
    [
      header(ctx, { kicker: r.kicker, title: r.title, status: r.status, tone: r.tone }),
      r.text && text(r.text, { spacing: "Medium" }),
      factSet(r.facts ?? []),
      footer(ctx, r.footer),
    ],
    (r.links ?? []).map(([title, url]) => openUrl(title, url)),
  );
}

const STATUS_STYLE = { Good: "good", Warning: "warning", Attention: "attention", Accent: "accent" };

/** An AI agent's own header: its portrait, name and title, and that it is an AI agent. */
function agentHeader(ctx, agent, line = null) {
  return cols([
    col([img(ctx.photo(agent.key), { size: "Medium", style: "Person", altText: agent.name })], "auto", { verticalContentAlignment: "Center" }),
    col(
      [
        text(agent.name, { size: "Large", weight: "Bolder", spacing: "None" }),
        text(`${agent.title}${agent.department ? ` · ${agent.department}` : ""}`, { isSubtle: true, spacing: "None" }),
        text(`AI AGENT · ${ctx.product.toUpperCase()}${line ? ` · ${line.toUpperCase()}` : ""}`, { size: "Small", weight: "Bolder", color: "Accent", spacing: "Small" }),
      ],
      "stretch",
      { verticalContentAlignment: "Center" },
    ),
  ]);
}

/**
 * What an AI agent says in a chat: its header, its words, what happened (a rate change made or sent for approval, a
 * mission started) and the figures it used. `actions` are card buttons ({ title, verb, data }); `links` open the app.
 */
export function agentCard(ctx, m) {
  const paragraphs = String(m.text ?? "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  return card(
    [
      agentHeader(ctx, m.agent, m.line),
      m.handedFrom && text(`Handed over by ${m.handedFrom.name}`, { size: "Small", isSubtle: true, spacing: "Small" }),
      ...paragraphs.map((p, i) => text(p.startsWith("- ") ? `• ${p.slice(2)}` : p, { spacing: i ? "Small" : "Medium" })),
      m.status && { type: "Container", style: STATUS_STYLE[m.status.tone] ?? "emphasis", spacing: "Medium", items: [text(m.status.text, { weight: "Bolder", size: "Small" })] },
      factSet(m.facts ?? []),
      m.details?.rows?.length && rowsBlock(m.details.title, m.details.rows.slice(0, 8), "Nothing to show"),
      footer(ctx, m.footer ?? `AI agent · acts only within the permissions set in Access management · ${ctx.organisation}`),
    ],
    [...(m.actions ?? []).map((a) => execute(a.title, a.verb, a.data, a.style ? { style: a.style } : {})), ...(m.links ?? []).map(([title, url]) => openUrl(title, url))],
  );
}

/** "Who's on duty?": every AI agent with its portrait, what it is doing and its hours; select one to talk to it. */
export function rosterCard(ctx, r) {
  return card(
    [
      header(ctx, { kicker: "Who's on duty", title: `${r.onDuty} of ${r.agents.length} AI agents on duty`, subtitle: `Hotel time ${r.at}${r.manager ? ` · duty manager ${r.manager}` : ""}` }),
      ...r.agents.map((a) =>
        cols(
          [
            col([img(ctx.photo(a.key), { size: "Small", style: "Person", altText: a.name })], "auto", { verticalContentAlignment: "Center" }),
            col([text(`**${md(a.name)}** · ${md(a.title)}${a.key === r.current ? " · talking with you" : ""}`, { spacing: "None" }), text(`${a.status} · ${a.hours}`, { size: "Small", isSubtle: true, spacing: "None" })], "stretch", { verticalContentAlignment: "Center" }),
            col([text(a.onDuty ? "On duty" : "Off shift", { size: "Small", weight: "Bolder", color: a.onDuty ? "Good" : "Default", horizontalAlignment: "Right" })], "auto", { verticalContentAlignment: "Center" }),
          ],
          { spacing: "Medium", selectAction: execute(`Talk to ${a.name}`, "agent", { agent: a.key, roster: true }) },
        ),
      ),
      text(`Select an agent to talk to them, or start a message with their name: “${r.agents[0]?.name ?? "Layla"}, how many rooms are free tonight?”. “Back to the assistant” ends it.`, { size: "Small", isSubtle: true, spacing: "Medium" }),
      footer(ctx),
    ],
    [],
  );
}
