import { EventEmitter } from "node:events";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { config } from "./config.js";
import { callbackUrl, consoleUrl } from "./addresses.js";
import { auditLog } from "./audit-log.js";
import { chatJson } from "./azure.js";
import { readJson, writeQueue } from "./store.js";
import { hotelClock, parseTime, realMinutes } from "./clock.js";
import { crm } from "./crm.js";
import { workflows } from "./workflows.js";
import { agentAccess } from "./agent-access.js";
import { autonomy } from "./autonomy.js";
import { access } from "./access.js";
import { directory } from "./directory.js";
import { AGENTS } from "./personas.js";
import { branding } from "./branding.js";
import { industry } from "./industry.js";
import { chat as askAssistant } from "./assistant.js";
import { jobsFor, jobSubjects } from "./job-board.js";
import { verifyBotToken } from "./teams-auth.js";
import { buildManifest, buildPackage, COMMANDS, COPILOT_MANIFEST_VERSION, drawIcons, guidFrom, MANIFEST_VERSION } from "./teams-package.js";
import { agentCard, answerCard, approvalCard as buildApprovalCard, approvalWords, CARD, cardMessage, helpCard, noticeCard, replyCard, rosterCard, summaryCard } from "./teams-cards.js";
import { approvalModel, attentionNotice, completedNotice, decisionWaiting, digestSummary, isVip, missionLink, missionsSummary, pendingKeys, poWaiting, sampleApproval, statusSummary, valueSummary, vipNotice } from "./teams-views.js";
import { assignJob, decideAgentRequest, decideAutonomy, decideMission, operatorFor } from "./person-actions.js";
import { nightsFrom, nightsText, rateBounds, rates, ROOM_TYPE_NAMES, roomTypeOf } from "./rates.js";
import { addressOf, agentChat } from "./agent-chat.js";
import { approvers, samePerson } from "./approvers.js";
import { mailer } from "./mailer.js";
import { callName } from "./playbooks/common.js";
import { defineMessages, line, paragraphs, templates } from "./message-wording.js";
import { fill, settings } from "./settings.js";
import { botSignIn, botToken, crestIcons } from "./teams-setup.js";
import { agentInTeams, teamsAgents, teamsApp, teamsApprovals } from "./teams-settings.js";
import { agentWords, approvalTexts, commandWords, rateWords, testWords, welcomeWords } from "./teams-wording.js";

/**
 * Microsoft Teams, through Azure Bot Service over the Bot Framework REST API (no SDK): the bot runs as the app's
 * user-assigned managed identity by default, so there is no secret (Admin › Microsoft Teams sets the bot, how it signs in,
 * where approval cards go and which AI agents chat in Teams). It keeps a conversation reference for every person and team
 * that added the app, sends approval cards to the people whose roles allow them to decide (Universal Actions: the
 * decision goes through the same code as in the console, and every copy of the card updates), alerts and a daily digest,
 * and answers chat with the AI workforce (commands and the multi-source assistant). Its words are Admin › Messages'.
 */

// TEAMS_FILE: another file (the tests use a temporary one).
const FILE = process.env.TEAMS_FILE || path.join(import.meta.dirname, "..", "data", "teams.json");
export const ASSET_DIR = path.join(import.meta.dirname, "teams-assets");
const MAX_LOG = 300;
const MAX_APPROVALS = 200;
// Where the Bot Connector lives (public cloud and government clouds); anything else never gets the bot's token.
const TRUSTED = [/^smba\.trafficmanager\.net$/, /\.botframework\.(com|us)$/, /\.teams\.microsoft\.(com|us)$/];
const PORTRAITS = new Set(["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it"]);
const REF = /^(mission:WF-[0-9A-F]{6}|request:AR-[0-9A-F]{6}|decision:AD-[0-9A-F]{6})$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const TOGGLES = ["approvals", "practice", "attention", "completed", "vip", "digest", "personal", "channel", "copilot"];
export const DEFAULT_SETTINGS = Object.freeze({ approvals: true, practice: false, attention: true, completed: true, vip: true, digest: true, digestTime: "18:00", personal: true, channel: true, copilot: false });
const SETTING_LABEL = { approvals: "Approvals in Teams", practice: "The autopilot's practice missions", attention: "Missions that need a person", completed: "Missions completed", vip: "VIP arrivals", digest: "Daily digest", personal: "Personal chats", channel: "Team channels", copilot: "Also in Microsoft 365 Copilot Chat", digestTime: "Digest time" };

const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const lower = (value) => String(value ?? "").trim().toLowerCase();
const nowIso = () => new Date().toISOString();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dohaDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date());
const sha = (data) => createHash("sha256").update(data).digest("hex");
const blank = () => ({ version: 1, settings: { ...DEFAULT_SETTINGS }, users: {}, teams: {}, chats: {}, approvals: [], log: [], notified: {}, digest: { lastDay: null, lastAt: null }, package: { hash: null, n: 0, at: null }, lastInbound: null });
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const VIA_TEXT = { teams: "in Microsoft Teams", app: "in the app", phone: "on the phone", email: "by email", policy: "by policy" };
const DONE_WORD = { approved: "Approved", rejected: "Rejected", expired: "Closed", cancelled: "Cancelled" };
const MAX_CARDS = 200;
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
/** A message from Microsoft 365 Copilot Chat (this bot as a custom engine agent): Teams' channel, with Copilot's product entity. */
const fromCopilot = (activity) => (Array.isArray(activity?.entities) ? activity.entities : []).some((e) => /^productinfo$/i.test(String(e?.type ?? "")) && [e.id, e.product].some((v) => String(v ?? "").toUpperCase() === "COPILOT"));
const agentRef = (key) => (AGENTS[key] ? { key, name: AGENTS[key].name, title: AGENTS[key].title, department: AGENTS[key].department ?? "" } : null);

// What the app answers when something goes wrong (Admin › Messages).
export const teamsMessages = defineMessages({
  id: "messages.teams",
  title: "Microsoft Teams: when something goes wrong",
  description: "The card the app answers with in Microsoft Teams (and Microsoft 365 Copilot) when it could not answer a message, or a button on an AI agent's card did not work. Its title is also what Teams shows in the activity feed.",
  fields: templates({ name: ["What the app calls the person (their first name)", "Fatima"], product: ["The product's name", "Al Thuraya AI Workforce"] }, [
    { key: "kicker", label: "Above the title", required: true, max: 60, default: "Sorry" },
    { key: "answerTitle", label: "Could not answer: title", required: true, max: 200, default: "I couldn't answer that right now" },
    { key: "answerText", label: "Could not answer", help: "Unless the app's own reason says what to do", required: true, max: 400, default: "Something went wrong on my side: please try again in a moment." },
    { key: "actionTitle", label: "A button did not work: title", required: true, max: 200, default: "That didn't work" },
    { key: "actionText", label: "A button did not work", required: true, max: 400, default: "Something went wrong on my side: please try again in a moment." },
  ]),
});
/** The card for a message the app could not answer, or (`action`) a button that did not work; `detail` replaces the text. */
export function errorReply(ctx, identity, { action = false, detail = null } = {}) {
  const t = teamsMessages.get();
  const vars = { name: callName(identity?.name), product: ctx.product };
  const title = line(action ? t.actionTitle : t.answerTitle, vars);
  return { content: replyCard(ctx, { kicker: line(t.kicker, vars), title, text: detail ?? fill(action ? t.actionText : t.answerText, vars) }), summary: title };
}

/** An approval card with the details Admin › Microsoft Teams › Approvals in Teams shows. */
const approvalCard = (ctx, m, options = {}) => buildApprovalCard(ctx, m, { show: teamsApprovals.get().details, ...options });

/** An approval's outcome as its notifications say it: the approval card's words, or "Closed" when it closed without one. */
function outcomeWord(status) {
  const t = approvalWords.get();
  return line({ approved: t.approved, rejected: t.rejected, cancelled: t.cancelled }[status] ?? approvalTexts.value("closed"));
}

/** A refusal by Access management in Teams: what the person can't see or do, and why. */
function refusal(ctx, { kicker = null, title, text, summary }) {
  const t = commandWords.get();
  return { content: replyCard(ctx, { kicker: kicker ?? line(t.notPermitted), title, status: line(t.accessManagement), tone: "Warning", text }), summary };
}

/** The assistant's answer to a question, with its sources and how it was found. */
export function answerReply(ctx, question, result) {
  const t = commandWords.get();
  const n = result.citations.length;
  const footer = line(t.answerFooter, { brand: ctx.brand, model: result.model ?? "AI", seconds: (result.ms / 1000).toFixed(1), sources: `${n} source${n === 1 ? "" : "s"}` });
  return { content: answerCard(ctx, { question, answer: result.answer, citations: result.citations, footer, links: [[line(t.openApp), ctx.url("/")]] }), summary: clip(result.answer.replace(/\[\d+\]/g, ""), 140) };
}

/** A job given to an AI agent in Teams: the mission it started (`w`), or why it could not start (`error`). */
export function jobReply(ctx, { w = null, identity = null, instruction = "", error = null }) {
  const t = commandWords.get();
  if (error) return { content: replyCard(ctx, { kicker: line(t.assignKicker), title: line(error.status === 403 ? t.notPermitted : t.assignFailed), status: error.jobRule ? line(t.jobRules) : error.status === 403 ? line(t.accessManagement) : null, tone: "Warning", text: error.message }), summary: line(t.assignFailed) };
  const facts = [
    [line(t.factMission), `${w.id} · ${w.label}`],
    [line(t.factAssignedBy), identity.name],
    [line(t.factPriority), w.assigned?.priority ?? "normal"],
    [line(t.factWords), instruction],
  ];
  return { content: replyCard(ctx, { kicker: line(t.assignedKicker), title: w.title, status: line(t.assignedStatus), tone: "Good", text: fill(t.assignedText, { agent: AGENTS[w.lead]?.name ?? w.lead, status: w.statusText }), facts, links: [[line(t.openMission), missionLink(ctx, w.id)]] }), summary: line(t.assignedSummary, { title: w.title }) };
}

/** Where an approval's email goes when Teams cannot reach anyone who may decide: from the hosted app only (a test replaces it). */
export const approvalMail = { allowed: () => config.hosted, send: (message) => mailer.send(message) };

/** A message's words without the @mention of the bot, HTML and entities. */
export function plainText(value) {
  return String(value ?? "")
    .replace(/<at>[^<]*<\/at>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);
}

class Teams extends EventEmitter {
  #data = blank();
  #write = writeQueue(FILE, "teams");
  #history = new Map();
  #missionStatus = new Map();
  #guestStatus = new Map();
  #locks = new Map();
  #icons = { key: null, value: null };
  #started = false;
  // The agents' cards sent in chats, by activity: a hand-over button on one keeps the card, with a line about it.
  #cards = new Map();

  /** The bot works where it can reach Teams: the hosted app (its managed identity), or a copy in test mode. */
  get enabled() {
    return Boolean(config.teams.botId) && (config.hosted || config.teams.test);
  }

  /** The Teams app's own ID: stable for this bot, so an updated package replaces the installed app. */
  get appId() {
    return guidFrom(`teams-app:${config.teams.botId || "not-configured"}`);
  }

  async load() {
    const saved = await readJson(FILE);
    if (saved?.version === 1) this.#data = { ...blank(), ...saved, settings: { ...DEFAULT_SETTINGS, ...(saved.settings ?? {}) } };
  }

  #save() {
    return this.#write(JSON.stringify(this.#data, null, 1));
  }

  #changed() {
    this.#save();
    this.emit("change");
  }

  #log(kind, text, extra = {}) {
    const entry = { id: newId("TL"), at: nowIso(), clock: hotelClock.hhmm(), kind, text: clip(text, 300), ...extra };
    this.#data.log = [entry, ...this.#data.log].slice(0, MAX_LOG);
    this.#changed();
    return entry;
  }

  /** Runs `fn` after any earlier work on the same key (one approval is decided, settled and updated one step at a time). */
  #locked(key, fn) {
    const run = (this.#locks.get(key) ?? Promise.resolve()).then(fn, fn);
    const tail = run.catch(() => {});
    this.#locks.set(key, tail);
    tail.then(() => this.#locks.get(key) === tail && this.#locks.delete(key));
    return run;
  }

  start() {
    if (this.#started) return;
    this.#started = true;
    for (const w of workflows.list()) this.#missionStatus.set(w.id, w.status);
    this.#snapshotGuests();
    const warn = (what) => (error) => console.error(`[teams] ${what}:`, error.message);
    workflows.on("workflow", (w) => this.#onWorkflow(w).catch(warn("mission update")));
    workflows.on("reset", () => this.#sweep().catch(warn("reset")));
    // A rate change an agent was asked for in a chat has an outcome: the agent tells the person who asked.
    workflows.on("teams-notify", ({ workflowId }) => this.#tellRequester(workflowId).catch(warn("rate change outcome")));
    // A mission's urgent alert (a medical emergency, a doctor on the way) to everyone who may see the operation: how many chats it reached.
    workflows.on("teams-alert", ({ workflowId, notice, done }) => {
      const send = async () => {
        if (!this.enabled) return null;
        const a = AGENTS[notice.agent];
        const ctx = this.#ctx();
        const alert = { ...notice, agent: a ? { key: notice.agent, name: a.name, title: a.title, department: a.department ?? "" } : null, links: [["Open the mission", missionLink(ctx, workflowId)], ...(notice.links ?? [])], summary: notice.summary ?? `${notice.kicker}: ${notice.title}` };
        // Each alert is deliberate (the mission decides when): never folded into an earlier one.
        return this.#notify(`frontier:${workflowId}:${notice.kicker}:${notice.status ?? ""}:${Date.now()}`, alert, { permission: "view.operations" });
      };
      send().then(done, (error) => {
        warn("mission alert")(error);
        done(null);
      });
    });
    // The Teams page shows the designated approvers.
    approvers.on("change", () => this.emit("change"));
    // …and the bot, the app and where approval cards go (Admin › Microsoft Teams).
    settings.on("change", ({ id }) => {
      if (/^teams\./.test(id)) this.emit("change");
    });
    agentAccess.on("request", (r) => this.#offer(`request:${r.id}`).catch(warn("approval request")));
    agentAccess.on("decided", (r) => this.#settle(`request:${r.id}`).catch(warn("request decided")));
    agentAccess.on("expired", (r) => this.#settle(`request:${r.id}`).catch(warn("request expired")));
    let decisions;
    autonomy.on("change", () => {
      clearTimeout(decisions);
      decisions = setTimeout(() => this.#scanDecisions().catch(warn("autonomous decisions")), 400);
    });
    crm.on("guest", (g) => this.#onGuest(g).catch(warn("guest update")));
    crm.on("reset", () => this.#snapshotGuests());
    setInterval(() => this.#tick().catch(warn("digest")), 30_000).unref();
    // What changed while the app was stopped, and approvals already waiting when it starts (sent to approvers who have the app).
    setTimeout(() => this.#sweep().then(() => Promise.all(pendingKeys().map((key) => this.#offer(key)))).catch(warn("startup")), 5_000).unref();
  }

  // ---- inbound: the Bot Framework's activities ----

  /** Whether the Authorization header can be a Bot Connector token at all (checked before the body is read). */
  accepts(authorization) {
    if (!this.enabled) return false;
    return config.teams.test || /^Bearer\s+[\w-]+\.[\w-]+\.[\w-]+$/i.test(authorization ?? "");
  }

  /** The full check of an activity's token (unless in test mode): { ok, reason }. */
  async authenticate(authorization, activity) {
    if (!this.enabled) return { ok: false, reason: "Microsoft Teams is not set up (Admin › Microsoft Teams)" };
    if (config.teams.test) return { ok: true, reason: "test mode" };
    return verifyBotToken(authorization, activity, config.teams.botId);
  }

  /** One activity from Teams: { status, body } for the HTTP answer (invokes answer with a card). */
  async receive(activity) {
    if (!activity || typeof activity !== "object" || typeof activity.type !== "string") return { status: 400, body: { error: "Not an activity" } };
    const tenant = lower(activity.channelData?.tenant?.id ?? activity.conversation?.tenantId);
    this.#data.lastInbound = { at: nowIso(), type: activity.type, name: clip(activity.name, 60) || null, from: clip(activity.from?.name, 80) || null, tenant: tenant || null };
    if (activity.channelId !== "msteams" || (config.teams.tenantId && tenant !== config.teams.tenantId)) {
      this.#log("ignored", `Ignored a ${activity.type} from ${activity.channelId === "msteams" ? "another Microsoft 365 organisation" : `channel ${clip(activity.channelId, 20)}`}`);
      return { status: 200, body: activity.type === "invoke" ? { statusCode: 200, type: "application/vnd.microsoft.activity.message", value: "This app belongs to another organisation." } : null };
    }
    if (activity.type === "invoke") {
      this.#remember(activity);
      this.#changed();
      return this.#onInvoke(activity);
    }
    if (activity.type === "message") {
      this.#remember(activity);
      this.#changed();
      this.#onMessage(activity).catch((error) => console.error("[teams] message:", error.message));
      return { status: 200, body: null };
    }
    if (activity.type === "installationUpdate") {
      const added = String(activity.action ?? "").startsWith("add");
      await this.#installed(activity, added);
      return { status: 200, body: null };
    }
    if (activity.type === "conversationUpdate") {
      const bot = activity.recipient?.id;
      if ((activity.membersAdded ?? []).some((m) => m.id === bot)) await this.#installed(activity, true);
      else if ((activity.membersRemoved ?? []).some((m) => m.id === bot)) await this.#installed(activity, false);
      else this.#remember(activity);
      this.#changed();
      return { status: 200, body: null };
    }
    this.#changed();
    return { status: 200, body: null };
  }

  /** Stores the conversation reference this activity came on (a person's chat with the bot, a team's channel, a group chat). */
  #remember(activity) {
    const conversation = activity.conversation ?? {};
    const type = conversation.conversationType ?? (conversation.isGroup ? "groupChat" : "personal");
    const base = { serviceUrl: String(activity.serviceUrl ?? ""), tenantId: lower(activity.channelData?.tenant?.id ?? conversation.tenantId) || null, botId: activity.recipient?.id ?? null, lastSeenAt: nowIso() };
    if (type === "personal") {
      const aad = lower(activity.from?.aadObjectId);
      if (!aad || !activity.from?.id) return null;
      const known = this.#data.users[aad];
      const u = (this.#data.users[aad] ??= { aadObjectId: aad, installedAt: nowIso(), upn: null });
      // Whoever writes to the bot has it; a removal marks them right after.
      Object.assign(u, base, { status: "installed", teamsId: activity.from.id, name: clip(activity.from.name, 120) || u.name || "A Teams user", conversationId: String(conversation.id ?? u.conversationId ?? "") });
      if (!known || !u.upn) this.#lookUp(u).catch(() => {});
      return { kind: "user", ref: u };
    }
    if (type === "channel") {
      const team = activity.channelData?.team;
      if (!team?.id) return null;
      const t = (this.#data.teams[team.id] ??= { teamId: team.id, installedAt: nowIso() });
      // The team's Microsoft 365 group (the groupId in its link): Admin › Microsoft Teams finds the team by it.
      Object.assign(t, base, { status: "installed", name: clip(team.name, 120) || t.name || "A team", channelId: t.channelId ?? team.id, channelName: t.channelName ?? "General", aadGroupId: lower(team.aadGroupId) || t.aadGroupId || null });
      return { kind: "team", ref: t };
    }
    const c = (this.#data.chats[conversation.id] ??= { conversationId: conversation.id, installedAt: nowIso() });
    Object.assign(c, base, { status: "installed", name: clip(conversation.name, 120) || c.name || "Group chat" });
    return { kind: "chat", ref: c };
  }

  /** The person's account name and email from Teams (the directory is matched on them when the object ID is new). */
  async #lookUp(u) {
    if (!u.conversationId || !u.teamsId) return;
    const member = await this.#request("GET", u.serviceUrl, `/v3/conversations/${encodeURIComponent(u.conversationId)}/members/${encodeURIComponent(u.teamsId)}`);
    const upn = lower(member?.userPrincipalName ?? member?.email);
    if (upn && upn !== u.upn) {
      u.upn = upn;
      u.email = lower(member.email) || null;
      this.#changed();
    }
  }

  async #installed(activity, added) {
    const where = this.#remember(activity);
    if (!where) return;
    const { kind, ref } = where;
    const by = clip(activity.from?.name, 80) || "someone";
    if (!added) {
      Object.assign(ref, { status: "removed", removedAt: nowIso(), welcomedAt: null });
      this.#log("uninstall", kind === "user" ? `${ref.name} removed the app` : `The app was removed from ${ref.name}`, { who: by });
      return;
    }
    const fresh = !ref.welcomedAt;
    Object.assign(ref, { status: "installed", removedAt: null });
    if (kind === "team") ref.installedBy = by;
    if (!fresh) return void this.#changed();
    ref.welcomedAt = nowIso();
    this.#log("install", kind === "user" ? `${ref.name} added the app` : `${by} added the app to ${ref.name}${kind === "team" ? ` (${ref.channelName})` : ""}`, { who: by });
    if (!this.enabled) return;
    const ctx = this.#ctx();
    const w = welcomeWords.get();
    const welcome = kind === "user" ? this.#welcome(ctx, this.#identity(ref)) : this.#help(ctx, { title: line(w.teamTitle, { product: config.hotel.product, team: ref.name }), subtitle: line(w.teamSubtitle, { product: config.hotel.product, team: ref.name }) || null, intro: fill(w.teamIntro, { product: config.hotel.product, team: ref.name }) });
    await this.#deliver(where, cardMessage(welcome, line(w.summary, { name: "", product: config.hotel.product, organisation: config.hotel.name })), "welcome");
    // Approvals already waiting for this person arrive right after the welcome.
    if (kind === "user") for (const key of pendingKeys()) await this.#offer(key).catch(() => {});
  }

  /** The help card in the organisation's words: what the app does, its commands and buttons (the AI agents' only while they chat in Teams). */
  #help(ctx, card) {
    const w = welcomeWords.get();
    const agents = teamsAgents.get().enabled;
    const example = AGENTS.concierge && agentInTeams("concierge") ? AGENTS.concierge.name : (Object.values(AGENTS).find((a) => agentInTeams(a.key))?.name ?? "Layla");
    const vars = { product: config.hotel.product, organisation: config.hotel.name };
    return helpCard(ctx, {
      kicker: line(w.kicker, { name: "", ...vars }),
      commands: COMMANDS,
      appUrl: ctx.url("/"),
      agentsLine: agents ? fill(w.agentsLine, { example }) : null,
      askLine: fill(w.askLine),
      labels: { roster: line(w.roster), status: line(w.status), approvals: line(w.approvals), open: line(w.open) },
      ...card,
    });
  }

  #welcome(ctx, identity) {
    const w = welcomeWords.get();
    const eff = access.effective(identity);
    const roles = eff.roles.map((r) => r.role.name);
    const approver = eff.all || eff.permissions.has("missions.approve");
    const designated = approvers.view().types.filter((t) => t.people.some((p) => samePerson(p, identity))).map((t) => t.label.toLowerCase());
    const who = { roles: roles.join(", "), limit: eff.approvalLimit == null ? "" : `QAR ${eff.approvalLimit.toLocaleString("en-US")}` };
    const role = !approver ? fill(w.you, who) : eff.approvalLimit == null ? fill(w.youApproverNoLimit, who) : fill(w.youApprover, who);
    const you = roles.length ? `${role}${designated.length ? ` ${fill(w.designated, { kinds: designated.join(", ") })}` : ""}` : fill(w.noRole);
    const vars = { name: callName(identity.name), product: config.hotel.product, organisation: config.hotel.name };
    return this.#help(ctx, { title: line(w.title, vars), subtitle: line(w.subtitle, vars) || null, intro: fill(teamsAgents.get().enabled ? w.intro : w.introNoAgents, vars), you });
  }

  // ---- who is who: Teams users, Microsoft Entra ID users and their roles ----

  /** The person behind a Teams account, as Access management knows them (object ID, else their account name). */
  #identityOf(from) {
    const aad = lower(from?.aadObjectId);
    const stored = aad ? this.#data.users[aad] : null;
    const upn = stored?.upn ?? (from?.upn ? lower(from.upn) : null);
    const user = (aad && directory.user(aad)) || (upn && directory.byUpn(upn)) || null;
    return { kind: "teams", id: user?.id ?? (aad || null), name: user?.displayName ?? stored?.name ?? clip(from?.name, 120) ?? "A Teams user", upn: user?.userPrincipalName ?? upn, jobTitle: user?.jobTitle ?? null, user };
  }

  #identity(u) {
    return this.#identityOf({ aadObjectId: u.aadObjectId, name: u.name, upn: u.upn });
  }

  #people() {
    return Object.values(this.#data.users).filter((u) => u.status === "installed" && u.conversationId);
  }

  /** Whether a Teams user is this person ({ id, upn }: directory object ID or account name). */
  #isPerson(u, p) {
    const identity = this.#identity(u);
    return samePerson({ id: u.aadObjectId, upn: u.upn }, p) || samePerson({ id: identity.id, upn: identity.upn }, p);
  }

  /** Whether this person has added the app in Teams (a card can reach them). */
  hasApp(p) {
    return this.#people().some((u) => this.#isPerson(u, p));
  }

  /** Whether this person may decide this approval: their role and approval limit, then the designated (or named) approvers. A person's task needs the role that runs missions. */
  #mayDecide(identity, model) {
    const role = model.task ? access.check(identity, "missions.start") : access.check(identity, "missions.approve", { amount: model.amount });
    if (!role.ok) return role;
    return approvers.mayDecide(identity, { type: model.approvalType ?? "other", requester: model.requester ?? null, nominee: model.nominee ?? null });
  }

  /** People with the app who hold `permission` (personal chats on) and the teams with it (channels on). */
  #audience(permission, { channels = true } = {}) {
    const s = this.#data.settings;
    const people = s.personal ? this.#people().filter((u) => access.check(this.#identity(u), permission).ok) : [];
    const teams = channels && s.channel ? Object.values(this.#data.teams).filter((t) => t.status === "installed") : [];
    return { people, teams };
  }

  /**
   * Who gets an approval card: the person a plan named for it; else the first designated approver of its kind with the
   * app who did not ask for it; with nobody nominated, people with the app whose role may approve this amount, else the
   * presenter and Global Administrators.
   */
  #approvers(model) {
    const people = this.#people();
    const requester = model.requester ?? null;
    const route = approvers.route(model.approvalType ?? "other", { requester, nominee: model.nominee ?? null });
    if (route.nominated) {
      const first = route.people.map((p) => people.find((u) => this.#isPerson(u, p))).find(Boolean);
      return first ? [first] : [];
    }
    const others = requester ? people.filter((u) => !this.#isPerson(u, requester)) : people;
    // A person's task goes to the people whose role runs missions (they mark it done); an approval to those who may approve it.
    const allowed = others.filter((u) => (model.task ? access.check(this.#identity(u), "missions.start") : access.check(this.#identity(u), "missions.approve", { amount: model.amount })).ok);
    if (allowed.length) return allowed;
    const presenter = access.presenter();
    const admins = access.view().assignments.filter((a) => a.roleId === "global-admin" && a.active);
    const fallback = new Set([presenter.id, presenter.upn, ...admins.flatMap((a) => [a.principalId, a.principalUpn])].filter(Boolean).map(lower));
    return others.filter((u) => fallback.has(u.aadObjectId) || fallback.has(lower(u.upn)) || fallback.has(lower(this.#identity(u).id)));
  }

  // ---- outbound: the Bot Connector, with the managed identity's token ----

  #trusted(serviceUrl) {
    let u;
    try {
      u = new URL(serviceUrl);
    } catch {
      return false;
    }
    if (config.teams.test && u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname)) return true;
    return u.protocol === "https:" && TRUSTED.some((pattern) => pattern.test(u.hostname));
  }

  async #request(method, serviceUrl, route, body = null) {
    if (!this.enabled) throw bad("Microsoft Teams is not set up (Admin › Microsoft Teams)", 503);
    if (!this.#trusted(serviceUrl)) throw bad("Refused: not a Bot Connector address", 400);
    const url = `${String(serviceUrl).replace(/\/+$/, "")}${route}`;
    for (let attempt = 0; ; attempt++) {
      const token = config.teams.test ? "test-token" : await botToken();
      const response = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
      // Teams throttles bots per conversation: wait as long as it asks, three times at most.
      if (response.status === 429 && attempt < 3) {
        const wait = Number(response.headers.get("retry-after")) * 1000 || 1000 * 2 ** attempt;
        await response.text().catch(() => {});
        await sleep(Math.min(wait, 15_000));
        continue;
      }
      if ([500, 502, 503, 504].includes(response.status) && attempt < 2) {
        await response.text().catch(() => {});
        await sleep(800 * (attempt + 1));
        continue;
      }
      const text = await response.text();
      if (!response.ok) throw Object.assign(new Error(`Teams answered HTTP ${response.status}${text ? `: ${clip(text, 160)}` : ""}`), { status: response.status, connector: true });
      try {
        return text ? JSON.parse(text) : {};
      } catch {
        return {};
      }
    }
  }

  #post(ref, activity) {
    return this.#request("POST", ref.serviceUrl, `/v3/conversations/${encodeURIComponent(ref.conversationId)}/activities`, activity);
  }

  #update(copy, activity) {
    return this.#request("PUT", copy.serviceUrl, `/v3/conversations/${encodeURIComponent(copy.conversationId)}/activities/${encodeURIComponent(copy.activityId)}`, { ...activity, id: copy.activityId });
  }

  /** A new post in a team's channel (a new conversation in the channel, as Teams wants proactive posts). */
  #channelPost(team, activity) {
    return this.#request("POST", team.serviceUrl, "/v3/conversations", { isGroup: true, channelData: { channel: { id: team.channelId }, ...(team.tenantId ? { tenant: { id: team.tenantId } } : {}) }, activity, ...(team.botId ? { bot: { id: team.botId } } : {}), ...(team.tenantId ? { tenantId: team.tenantId } : {}) });
  }

  /** Sends to a person, team or chat; a removed app marks the reference so nothing more is sent there. Returns the activity ID. */
  async #deliver({ kind, ref }, activity, what) {
    const to = `${ref.name ?? "A chat"}${kind === "team" ? " (team channel)" : ref.upn ? ` <${ref.upn}>` : ""}`;
    try {
      const result = kind === "team" ? await this.#channelPost(ref, activity) : await this.#post(ref, activity);
      ref.lastSentAt = nowIso();
      this.#audit(what, to, activity);
      return result?.activityId ?? result?.id ?? null;
    } catch (error) {
      if ([403, 404].includes(error.status)) ref.status = "removed";
      this.#log("error", `Could not send ${what} to ${ref.name}: ${error.message}`, { ok: false });
      this.#audit(what, to, activity, error);
      return null;
    }
  }

  /** A card or message the app sent (or could not send) in the audit log: to whom and its summary line, never the card itself. */
  #audit(what, target, activity, error = null) {
    // A reply in a conversation someone started is part of answering them: that conversation is logged where it arrives.
    if (what === "a reply") return;
    auditLog.record({ category: "communication", action: error ? "Could not send a Teams card" : "Sent a Teams card", outcome: error ? "failure" : "success", target, detail: [`${what}${activity?.summary ? `: “${clip(activity.summary, 200)}”` : ""}`, error ? clip(error.message, 200) : null].filter(Boolean).join(" · "), source: "teams" });
  }

  #team(id) {
    const key = lower(id);
    return key ? (Object.values(this.#data.teams).find((t) => lower(t.teamId) === key || (t.aadGroupId && t.aadGroupId === key)) ?? null) : null;
  }

  /**
   * The team channel approval cards go to (Admin › Microsoft Teams › Approvals in Teams): a team the app was added to (by
   * its group ID or its 19:… ID) and one of its channels. { ok, team, channelId, name }, or { ok: false, reason }.
   */
  approvalChannel(a = teamsApprovals.get()) {
    if (a.deliver === "personal") return { ok: false, reason: "Approval cards go to each approver's own chat with the app" };
    if (!a.team) return { ok: false, reason: "No team is set" };
    const team = this.#team(a.team);
    if (!team) return { ok: false, reason: "The app has not been added to that team yet: in Teams, open the team's Apps and add it" };
    if (team.status !== "installed") return { ok: false, reason: `The app was removed from ${team.name}: add it to the team again` };
    const channelId = a.channel || team.teamId;
    const known = (team.channels ?? []).find((c) => lower(c.id) === lower(channelId));
    return { ok: true, team, channelId, name: `${team.name} › ${known?.name ?? (channelId === team.teamId ? "General" : "the channel set in Admin")}` };
  }

  /** The teams the app was added to: what Admin › Microsoft Teams offers for approval cards. */
  teamsWithApp() {
    return Object.values(this.#data.teams)
      .filter((t) => t.status === "installed")
      .map((t) => ({ teamId: t.teamId, aadGroupId: t.aadGroupId ?? null, name: t.name, channels: t.channels ?? null }));
  }

  /** A team's channels as the Bot Connector lists them (the app must be in the team): { team, channels: [{ id, name }] }. */
  async channelsOf(id) {
    const team = this.#team(id);
    if (!team || team.status !== "installed") throw bad("The app is not in that team: add it to the team in Teams first", 404);
    const result = await this.#request("GET", team.serviceUrl, `/v3/teams/${encodeURIComponent(team.teamId)}/conversations`);
    team.channels = (result?.conversations ?? []).map((c) => ({ id: String(c.id), name: clip(c.name, 120) || "General" })).slice(0, 200);
    this.#changed();
    return { team: { teamId: team.teamId, aadGroupId: team.aadGroupId ?? null, name: team.name }, channels: team.channels };
  }

  /** A new post in the approvals' channel: its thread and activity (to update the card later), or null when Teams refused it. */
  async #postToChannel(where, activity, what) {
    try {
      const result = await this.#channelPost({ ...where.team, channelId: where.channelId }, activity);
      where.team.lastSentAt = nowIso();
      this.#audit(what, `${where.name} (team channel)`, activity);
      return { conversationId: result?.id ?? null, activityId: result?.activityId ?? result?.id ?? null };
    } catch (error) {
      this.#log("error", `Could not post ${what} in ${where.name}: ${error.message}`, { ok: false });
      this.#audit(what, `${where.name} (team channel)`, activity, error);
      return null;
    }
  }

  // ---- links, names and pictures on the cards ----

  #ctx() {
    // Links open the console (the organisation's people); Teams fetches the pictures from outside the network.
    const url = (p) => consoleUrl(p);
    const asset = (p) => callbackUrl(p);
    const look = branding.view();
    // Teams cards show PNG and JPEG reliably (not WebP): uploaded PNG/JPEG brand images, else the built-in ones.
    const upload = (u) => (/^\/brand-assets\/[a-f0-9]{32}\.(png|jpg)$/.test(u ?? "") ? u : null);
    // An Agent Studio agent's crest follows its name and the theme: its URL changes with them, so Teams fetches it again.
    const colours = `${look.theme?.colors?.accent ?? ""}${look.theme?.colors?.highlight ?? ""}`;
    const crest = (agent) => `/api/teams/assets/crests/${agent.key}.png?v=${createHash("sha256").update(`${agent.name}|${colours}`).digest("hex").slice(0, 10)}`;
    return {
      product: config.hotel.product,
      organisation: config.hotel.name,
      brand: config.hotel.brand,
      logo: asset(upload(look.logos?.emblem) ?? upload(look.logos?.favicon) ?? "/api/teams/assets/app-icon.png"),
      photo: (key) => {
        const custom = upload(look.agents?.[key]?.photo);
        if (custom) return asset(custom);
        // A built-in portrait picked in Admin (the gallery's faces included), else the agent's own: its JPEG copy.
        const portrait = (u) => /^\/agents\/([a-z][a-z0-9-]{1,15})\.webp$/.exec(u ?? "")?.[1] ?? null;
        const picked = portrait(look.agents?.[key]?.photo);
        if (picked) return asset(`/api/teams/assets/agents/${picked}.jpg`);
        if (PORTRAITS.has(key)) return asset(`/api/teams/assets/agents/${key}.jpg`);
        const own = portrait(AGENTS[key]?.portrait);
        if (own) return asset(`/api/teams/assets/agents/${own}.jpg`);
        return AGENTS[key]?.custom ? asset(crest(AGENTS[key])) : null;
      },
      url,
    };
  }

  // ---- Human in the loop (server/human-loop.js): a person's own card, its buttons and its copies ----

  #loop = null;
  /** Human in the loop answers its cards' buttons and decides which alerts it covers (it imports this module, not the reverse). */
  useHumanLoop(loop) {
    this.#loop = loop;
  }

  /** The people who added the app (a card can reach them): { id, upn, name }. */
  teamsPeople() {
    return this.#people().map((u) => {
      const identity = this.#identity(u);
      return { id: identity.id, upn: identity.upn, name: identity.name };
    });
  }

  /** The names, pictures and links the cards use. */
  cardContext() {
    return this.#ctx();
  }

  /** A card to one person in their chat with the app: { ok, copy } (to update it later), or { ok: false, reason }. */
  async sendCardTo(person, content, summary) {
    if (!this.enabled) return { ok: false, reason: "Microsoft Teams is not set up (Admin › Microsoft Teams)" };
    const u = this.#people().find((x) => this.#isPerson(x, person));
    if (!u) return { ok: false, reason: `${person?.name ?? "This person"} has not added the app in Teams yet` };
    const activityId = await this.#deliver({ kind: "user", ref: u }, cardMessage(content, summary), "an alert");
    if (!activityId) return { ok: false, reason: "Teams did not accept the card" };
    this.#log("humanloop", `${clip(summary, 160)} → ${this.#identity(u).name}`, { ok: true });
    return { ok: true, copy: { aad: u.aadObjectId, name: this.#identity(u).name, conversationId: u.conversationId, serviceUrl: u.serviceUrl, activityId } };
  }

  /** Every copy of a card shows the same new content (an item taken, handed to the agents or resolved). */
  async updateCopies(copies, content, summary) {
    if (!this.enabled) return 0;
    let updated = 0;
    for (const copy of copies ?? []) {
      try {
        await this.#update(copy, cardMessage(content, summary));
        updated += 1;
      } catch (error) {
        this.#log("error", `Could not update ${copy.name}'s card: ${error.message}`, { ok: false });
      }
    }
    return updated;
  }

  /** An approval's card to one person (a reminder sends another copy; otherwise someone who has one gets nothing new). */
  async offerApprovalTo(requestId, person, { reminder = false } = {}) {
    if (!this.enabled) return { ok: false, reason: "Microsoft Teams is not set up (Admin › Microsoft Teams)" };
    if (!this.#data.settings.approvals) return { ok: false, reason: "Approvals in Teams are switched off (Platform › Microsoft Teams)" };
    const key = `request:${requestId}`;
    const u = this.#people().find((x) => this.#isPerson(x, person));
    if (!u) return { ok: false, reason: `${person?.name ?? "This person"} has not added the app in Teams yet` };
    if (!reminder && this.#approval(key)?.sent.some((s) => s.aad === u.aadObjectId)) return { ok: true, already: true };
    const sent = await this.#offer(key, { only: u });
    return sent ? { ok: true } : { ok: false, reason: "The approval is no longer waiting, or Teams did not accept the card" };
  }

  // ---- approvals ----

  #approval(key) {
    return this.#data.approvals.find((a) => a.key === key) ?? null;
  }

  #track(key, model) {
    const found = this.#approval(key);
    if (found) return found;
    const [kind, refId] = key.split(":");
    const rec = { key, kind, refId, missionId: model?.missionId ?? null, title: clip(model?.title ?? key, 160), kicker: model?.kicker ?? null, amount: model?.amount ?? null, practice: Boolean(model?.practice), createdAt: nowIso(), clock: hotelClock.hhmm(), status: "pending", sent: [], decided: null };
    this.#data.approvals = [rec, ...this.#data.approvals].slice(0, MAX_APPROVALS);
    return rec;
  }

  /**
   * Sends an approval's card where Admin › Microsoft Teams says: each approver's own chat (the people who may decide it),
   * a team channel, or both; or to `only`, a person who asked for it. Each copy is remembered: once anyone decides,
   * wherever they do, every copy is updated. A `reminder` is a new copy to whoever got one. When nobody who may decide
   * could be reached in Teams, it waits in the app, or (as Admin says) they are emailed a link to decide there.
   */
  #offer(key, { only = null, reminder = false } = {}) {
    return this.#locked(key, async () => {
      if (!this.enabled || !this.#data.settings.approvals || !REF.test(key)) return 0;
      const ctx = this.#ctx();
      const [kind, refId] = key.split(":");
      const model = approvalModel(ctx, this.#approval(key) ?? { key, kind, refId });
      if (!model || model.status !== "pending" || (model.practice && !this.#data.settings.practice)) return 0;
      const known = Boolean(this.#approval(key));
      const rec = this.#track(key, model);
      const plan = teamsApprovals.get();
      const t = approvalTexts.get();
      const summary = line(reminder ? t.reminderSummary : t.summary, { kicker: model.kicker, title: model.title });
      const waited = reminder ? Math.max(1, Math.round(((reminder.at ?? Date.now()) - Date.parse(rec.createdAt)) / 60_000)) : 0;
      const notice = reminder ? line(t.reminderNotice, { waited: `${waited} minute${waited === 1 ? "" : "s"}` }) : null;
      const personal = Boolean(only) || plan.deliver !== "channel";
      const targets = !personal ? [] : only ? [only] : reminder ? this.#remindees(rec, model) : this.#approvers(model).filter((u) => !rec.sent.some((s) => s.aad === u.aadObjectId));
      const names = [];
      for (const u of targets) {
        const identity = this.#identity(u);
        const verdict = this.#mayDecide(identity, model);
        const content = approvalCard(ctx, model, { canDecide: verdict.ok, userIds: [u.teamsId], reason: verdict.ok ? null : verdict.message, notice });
        const activityId = await this.#deliver({ kind: "user", ref: u }, cardMessage(content, summary), "an approval card");
        if (!activityId) continue;
        rec.sent.push({ aad: u.aadObjectId, name: identity.name, upn: identity.upn, conversationId: u.conversationId, serviceUrl: u.serviceUrl, activityId, at: nowIso(), clock: hotelClock.hhmm(), canDecide: verdict.ok });
        names.push(identity.name);
      }
      // A team channel: one card for everyone in it (a reminder posts another). Whoever presses a button is checked then.
      if (!only && plan.deliver !== "personal" && (reminder || !rec.sent.some((s) => s.channel))) {
        const where = this.approvalChannel(plan);
        if (where.ok) {
          const userIds = this.#people().filter((u) => this.#mayDecide(this.#identity(u), model).ok).map((u) => u.teamsId);
          const posted = await this.#postToChannel(where, cardMessage(approvalCard(ctx, model, { canDecide: true, userIds, notice }), summary), "an approval card");
          if (posted?.activityId) {
            rec.sent.push({ channel: true, aad: null, name: where.name, conversationId: posted.conversationId, serviceUrl: where.team.serviceUrl, activityId: posted.activityId, at: nowIso(), clock: hotelClock.hhmm(), canDecide: true });
            names.push(where.name);
          }
        } else if (!rec.channelMissed) {
          rec.channelMissed = true;
          this.#log("approval.unsent", `${model.kicker}: ${model.title} · not posted in a team channel: ${where.reason}`, { ref: key, missionId: model.missionId, ok: false });
        }
      }
      if (names.length) {
        const route = approvers.route(model.approvalType ?? "other", { requester: model.requester ?? null, nominee: model.nominee ?? null });
        this.#log("approval.sent", `${reminder ? "Reminder · " : ""}${model.kicker}: ${model.title} → ${names.join(", ")}${route.named ? " (named in the plan)" : route.nominated ? " (designated approver)" : ""}`, { ref: key, missionId: model.missionId });
      } else if (!rec.sent.length && !rec.unsent) {
        rec.unsent = true;
        const route = approvers.route(model.approvalType ?? "other", { requester: model.requester ?? null, nominee: model.nominee ?? null });
        // Human in the loop's ladder emails about the AI agents' requests it escalates: Teams does not as well.
        const email = plan.unreachable === "email" && !(rec.kind === "request" && this.#loop?.covers("approval"));
        const then = email ? "the approvers are emailed a link to decide in the app" : "it waits in the app";
        this.#log("approval.unsent", `${model.kicker}: ${model.title} · ${route.nominated ? `${route.people.map((p) => p.name).join(" or ") || "no other designated approver"} ${route.people.length === 1 ? "has" : "have"} not added the app in Teams yet: ${then}` : `nobody who can approve it has the app in Teams yet${email ? `: ${then}` : ""}`}`, { ref: key, missionId: model.missionId });
        if (email) await this.#emailInstead(rec, model, ctx);
      } else if (!known) this.#changed();
      return names.length;
    });
  }

  /** Who a reminder goes to: the people who got the card in their own chat and still may decide it. */
  #remindees(rec, model) {
    const aads = [...new Set(rec.sent.filter((s) => s.aad).map((s) => s.aad))];
    return aads.map((aad) => this.#data.users[aad]).filter((u) => u?.status === "installed" && u.conversationId && this.#mayDecide(this.#identity(u), model).ok);
  }

  /**
   * Who is emailed an approval nobody could get in Teams: its designated approver (the first who did not ask for it), else
   * the people whose own role may decide it (up to five), each with an email address.
   */
  #approverEmails(model) {
    const person = (id, upn) => {
      const u = (id && directory.user(id)) || (upn && directory.byUpn(upn)) || null;
      return u && u.accountEnabled !== false ? { id: u.id, name: u.displayName, role: u.jobTitle ?? null, email: lower(u.mail || u.userPrincipalName) || null, identity: { kind: "teams", id: u.id, name: u.displayName, upn: u.userPrincipalName, jobTitle: u.jobTitle ?? null, user: u } } : null;
    };
    const route = approvers.route(model.approvalType ?? "other", { requester: model.requester ?? null, nominee: model.nominee ?? null });
    let list = [];
    if (route.nominated) list = route.people.slice(0, 1).map((p) => person(p.id, p.upn));
    else {
      const assigned = access.view().assignments.filter((a) => a.principalType === "user" && a.active);
      const may = (p) => p && !samePerson(p.identity, model.requester) && this.#mayDecide(p.identity, model).ok;
      list = [...new Map(assigned.map((a) => person(a.principalId, a.principalUpn)).filter(may).map((p) => [p.id, p])).values()].slice(0, 5);
    }
    return list.filter((p) => p?.email);
  }

  /** Nobody who may decide could be reached in Teams: each approver is emailed the approval and the link that opens it in the app. */
  async #emailInstead(rec, model, ctx) {
    if (rec.emailed) return;
    rec.emailed = { at: nowIso(), to: [] };
    const people = this.#approverEmails(model);
    if (!people.length) return void this.#log("approval.unsent", `${model.kicker}: ${model.title} · no approver has an email address to write to`, { ref: rec.key, missionId: model.missionId, ok: false });
    if (!approvalMail.allowed()) return void this.#log("approval.unsent", `${model.kicker}: ${model.title} · ${people.map((p) => p.name).join(", ")} would be emailed: the app has no public address (PUBLIC_HOSTNAME), so no email is sent`, { ref: rec.key, missionId: model.missionId });
    const t = approvalTexts.get();
    const link = model.links?.app ?? ctx.url("/");
    const facts = teamsApprovals.get().details.includes("facts") ? (model.facts ?? []).filter(([, v]) => v != null && v !== "") : [];
    for (const p of people) {
      const vars = { firstName: callName(p.name), kicker: model.kicker, title: model.title, product: ctx.product, link };
      try {
        const e = await approvalMail.send({ agentKey: model.agent?.key ?? null, to: { key: null, name: p.name, role: p.role, email: p.email, realEmail: p.email }, kind: "approval", subject: line(t.emailSubject, vars), heading: line(t.emailHeading, vars), subheading: model.title, blocks: [...paragraphs(t.emailIntro, vars), ...(facts.length ? [{ type: "facts", rows: facts }] : []), ...paragraphs(t.emailAction, vars)] });
        if (["sent", "queued"].includes(e?.status)) rec.emailed.to.push(p.name);
        else this.#log("error", `Could not email ${p.name} about ${rec.title}: ${e?.reason ?? e?.status ?? "not sent"}`, { ok: false, ref: rec.key });
      } catch (error) {
        this.#log("error", `Could not email ${p.name} about ${rec.title}: ${error.message}`, { ok: false, ref: rec.key });
      }
    }
    if (rec.emailed.to.length) this.#log("approval.emailed", `${model.kicker}: ${model.title} → emailed ${rec.emailed.to.join(", ")} (nobody who may decide has the app in Teams)`, { ref: rec.key, missionId: model.missionId });
    else this.#changed();
  }

  /**
   * Reminders (Admin › Microsoft Teams › Approvals in Teams): a new copy of each card still waiting after the time set, to
   * whoever got one, as many times as set. Human in the loop reminds about the AI agents' requests it escalates.
   */
  async remindApprovals(now = Date.now()) {
    const a = teamsApprovals.get();
    if (!this.enabled || !a.remindAfter) return 0;
    let sent = 0;
    for (const rec of this.#data.approvals.filter((x) => x.status === "pending" && x.sent.length)) {
      if (rec.kind === "request" && this.#loop?.covers("approval")) continue;
      if ((rec.reminders ?? 0) >= a.reminders || now - Date.parse(rec.remindedAt ?? rec.createdAt) < a.remindAfter * 60_000) continue;
      rec.reminders = (rec.reminders ?? 0) + 1;
      rec.remindedAt = new Date(now).toISOString();
      sent += await this.#offer(rec.key, { reminder: { at: now } });
    }
    return sent;
  }

  /** The item was decided (in Teams, the console, on the phone or by email) or went away: every copy shows the outcome. */
  #settle(key) {
    return this.#locked(key, async () => {
      const rec = this.#approval(key);
      if (!rec || rec.status !== "pending") return;
      const ctx = this.#ctx();
      const model = approvalModel(ctx, rec);
      const status = model?.status ?? "expired";
      if (status === "pending") return;
      const decided = { ...(model?.decided ?? {}), clock: model?.decided?.clock ?? hotelClock.hhmm() };
      if (rec.deciding) Object.assign(decided, { via: "teams", comment: decided.comment ?? (rec.deciding.comment || null) });
      if (!model) decided.note = line(approvalTexts.value("goneNote"));
      const skip = rec.deciding?.skip ?? null;
      Object.assign(rec, { status, decided, decidedAt: nowIso() });
      delete rec.deciding;
      const by = decided.by ? ` by ${decided.by}` : "";
      this.#log("approval.decided", `${DONE_WORD[status] ?? status}${by}${decided.via ? ` ${VIA_TEXT[decided.via] ?? decided.via}` : ""}: ${rec.title}`, { ref: key, missionId: rec.missionId, via: decided.via ?? null, who: decided.by ?? null });
      this.#refreshCopies(rec, model, skip).catch((error) => console.error("[teams] card update:", error.message));
    });
  }

  async #refreshCopies(rec, model, skip) {
    const ctx = this.#ctx();
    const t = approvalTexts.get();
    const content = model ? approvalCard(ctx, model) : replyCard(ctx, { kicker: rec.kicker ?? line(t.kicker), title: rec.title, status: line(t.closed), text: rec.decided?.note ?? fill(t.closedText) });
    const summary = line(t.updatedSummary, { outcome: outcomeWord(rec.status), title: rec.title });
    let updated = 0;
    // The card someone pressed shows its outcome to them already; in a channel everyone else sees it only when it is updated.
    for (const copy of rec.sent.filter((c) => c.channel || c.activityId !== skip)) {
      try {
        await this.#update(copy, cardMessage(content, summary));
        updated += 1;
      } catch (error) {
        this.#log("error", `Could not update ${copy.name}'s card for ${rec.title}: ${error.message}`, { ok: false, ref: rec.key });
      }
    }
    if (updated) this.#log("approval.updated", `${rec.title}: ${updated} card${updated === 1 ? "" : "s"} updated in Teams`, { ref: rec.key });
  }

  /** Approvals whose item changed while nobody listened (a restart). */
  async #sweep() {
    for (const rec of this.#data.approvals.filter((a) => a.status === "pending")) await this.#settle(rec.key);
  }

  async #scanDecisions() {
    for (const d of autonomy.decisions().filter(decisionWaiting)) await this.#offer(`decision:${d.id}`);
    for (const rec of this.#data.approvals.filter((a) => a.kind === "decision" && a.status === "pending")) await this.#settle(rec.key);
  }

  /** Approve or Reject on a card: the same code path as in the console, as this person; returns the card to show. */
  async #decide(key, verb, identity, comment, activity) {
    const ctx = this.#ctx();
    const early = await this.#locked(key, async () => {
      const [kind, refId] = key.split(":");
      const probe = this.#approval(key) ?? { key, kind, refId };
      const before = approvalModel(ctx, probe);
      const t = approvalTexts.get();
      if (!before) return replyCard(ctx, { kicker: line(t.kicker), title: line(t.goneTitle), text: fill(t.goneUnchanged) });
      if (before.status !== "pending") return approvalCard(ctx, before, { notice: line(t.alreadyDecided) });
      const rec = this.#track(key, before);
      rec.deciding = { by: identity.name, comment: clip(comment, 300), skip: activity.replyToId ?? null };
      try {
        const approve = verb === "approve";
        if (rec.kind === "mission") await decideMission(identity, rec.refId, approve ? "approve" : "reject", { comment: rec.deciding.comment, via: "teams" });
        else if (rec.kind === "request") await decideAgentRequest(identity, rec.refId, approve, { via: "teams", comment: rec.deciding.comment || null });
        else await decideAutonomy(identity, rec.refId, approve, { via: "teams" });
        return null;
      } catch (error) {
        delete rec.deciding;
        if (!error.status) throw error;
        const refused = error.status === 403;
        this.#log(refused ? "approval.refused" : "error", `${identity.name} could not ${verb} ${rec.title}: ${error.message}`, { ref: key, who: identity.name, ok: false });
        // The approval simulator wants the refusal itself, not a card that shows it.
        if (activity.rethrow) throw error;
        const now = approvalModel(ctx, rec) ?? before;
        return approvalCard(ctx, now, { canDecide: !refused && now.status === "pending", userIds: [activity.from?.id].filter(Boolean), error: refused ? line(t.refused, { verb, reason: error.message }) : error.message });
      }
    });
    if (early) return early;
    await this.#settle(key);
    const rec = this.#approval(key);
    const final = rec && approvalModel(ctx, rec);
    const t = approvalTexts.get();
    return final ? approvalCard(ctx, final) : replyCard(ctx, { kicker: line(t.kicker), title: line(t.doneTitle), text: fill(t.doneText) });
  }

  /** The card as this person should see it now (a refresh when they open it, or "show" from the approvals list). */
  #cardFor(key, identity, teamsId) {
    const ctx = this.#ctx();
    const [kind, refId] = key.split(":");
    const model = approvalModel(ctx, this.#approval(key) ?? { key, kind, refId });
    const t = approvalTexts.get();
    if (!model) return replyCard(ctx, { kicker: line(t.kicker), title: line(t.goneTitle), text: fill(t.goneText) });
    const verdict = model.status === "pending" ? this.#mayDecide(identity, model) : { ok: false, message: null };
    return approvalCard(ctx, model, { canDecide: verdict.ok, userIds: teamsId ? [teamsId] : [], reason: verdict.ok ? null : verdict.message });
  }

  async #onInvoke(activity) {
    const card = (value) => ({ status: 200, body: { statusCode: 200, type: CARD, value } });
    if (activity.name !== "adaptiveCard/action") return { status: 200, body: {} };
    const action = activity.value?.action ?? {};
    const verb = String(action.verb ?? "");
    const data = action.data && typeof action.data === "object" ? action.data : {};
    const identity = this.#identityOf(activity.from);
    try {
      if (["approve", "reject", "refresh"].includes(verb)) {
        const key = String(data.ref ?? "");
        if (!REF.test(key)) return { status: 200, body: { statusCode: 400, type: "application/vnd.microsoft.error", value: { code: "BadRequest", message: "Unknown approval" } } };
        if (verb === "refresh") return card(this.#cardFor(key, identity, activity.from?.id));
        return card(await this.#decide(key, verb, identity, data.comment, activity));
      }
      if (["status", "approvals", "missions", "value", "help"].includes(verb)) {
        const { content } = await this.#command(verb, "", identity, activity);
        return card(content);
      }
      if (verb === "roster") return card(this.#roster(activity.conversation?.id ?? identity.id).content);
      // Human in the loop: Take it, Let the agents handle it, Resolved (and the card's refresh).
      if (["hl_take", "hl_agents", "hl_done", "hl_refresh"].includes(verb) && this.#loop) {
        const content = await this.#loop.teamsAction(verb.slice(3), data, identity, activity.from?.id ?? null);
        if (verb !== "hl_refresh") this.#log("humanloop", `${identity.name} ${{ take: "took", agents: "handed to the agents", done: "resolved" }[verb.slice(3)]} ${clip(data.case, 12)}`, { who: identity.name });
        return card(content);
      }
      if (["agent", "rate_alt"].includes(verb)) return card(this.#agentAction(verb, data, identity, activity));
    } catch (error) {
      console.error("[teams] card action failed:", error.message);
      return { status: 200, body: { statusCode: 500, type: "application/vnd.microsoft.error", value: { code: "InternalError", message: "Something went wrong: try again in a moment" } } };
    }
    return { status: 200, body: { statusCode: 400, type: "application/vnd.microsoft.error", value: { code: "BadRequest", message: "Unknown action" } } };
  }

  // ---- chat with the AI workforce ----

  async #onMessage(activity) {
    const text = plainText(activity.text);
    const identity = this.#identityOf(activity.from);
    const conversation = { serviceUrl: activity.serviceUrl, conversationId: activity.conversation?.id };
    const named = addressOf(text);
    const talking = named?.kind === "agent" ? named.key : named ? null : agentChat.agentOf(activity.conversation?.id ?? identity.id);
    this.#log("chat.in", `${identity.name}${fromCopilot(activity) ? " (in Microsoft 365 Copilot)" : ""}${talking && AGENTS[talking] ? ` → ${AGENTS[talking].name}` : ""}: ${text || "(no text)"}`, { who: identity.name, agent: talking && AGENTS[talking] ? talking : null });
    this.emit("message", { from: identity.name, upn: identity.upn ?? null, text: clip(text, 300), agent: talking && AGENTS[talking] ? talking : null, copilot: fromCopilot(activity), conversationId: activity.conversation?.id ?? null });
    if (!this.enabled) return;
    this.#post(conversation, { type: "typing" }).catch(() => {});
    let reply;
    try {
      reply = (await this.#agentTurn(text, identity, activity)) ?? (await this.#command(text.split(" ")[0].toLowerCase().replace(/[.!,:;]+$/, ""), text, identity, activity));
    } catch (error) {
      console.error("[teams] answer failed:", error.message);
      reply = errorReply(this.#ctx(), identity, { detail: error.status && error.status < 500 ? error.message : null });
    }
    await this.#answer(conversation, identity, reply, activity.id);
  }

  async #answer(conversation, identity, reply, replyToId = null) {
    const activityId = await this.#deliver({ kind: "chat", ref: { ...conversation, name: identity.name } }, { ...cardMessage(reply.content, reply.summary), ...(replyToId ? { replyToId } : {}) }, "a reply");
    if (!activityId) return null;
    if (reply.agent) this.#keepCard(activityId, reply.content);
    const agentName = reply.agent ? (AGENTS[reply.agent]?.name ?? reply.agent) : null;
    const said = agentName && String(reply.summary).startsWith(`${agentName}: `) ? String(reply.summary).slice(agentName.length + 2) : reply.summary;
    this.#log("chat.out", agentName ? `${agentName} → ${identity.name}: ${said}` : `To ${identity.name}: ${said}`, { who: identity.name, agent: reply.agent ?? null, missionId: reply.missionId ?? null });
    return activityId;
  }

  #keepCard(activityId, content) {
    this.#cards.set(activityId, content);
    if (this.#cards.size > MAX_CARDS) this.#cards.delete(this.#cards.keys().next().value);
  }

  /**
   * A message for an AI agent by name (or the agent this chat is with): its reply, or null for the assistant and commands.
   * Only the agents Admin › Microsoft Teams lets people chat with answer; the others say so.
   */
  async #agentTurn(text, identity, activity) {
    if (!access.check(identity, "view.operations").ok) return null;
    const named = addressOf(text);
    if (named?.kind === "agent" && !agentInTeams(named.key)) return this.#notInTeams(named.key);
    if (named?.kind === "roster" && !teamsAgents.get().enabled) return this.#notInTeams(null);
    // A chat that was with an agent no longer chatting in Teams goes on with the assistant and the commands.
    if (!named && !agentInTeams(agentChat.agentOf(activity.conversation?.id ?? identity.id))) return null;
    const model = await agentChat.handle(this.#chatInput(text, identity, activity));
    return model && this.#agentReply(model);
  }

  /** What an AI agent people may not chat with in Teams says (or, with `key` null, that none chats there). */
  #notInTeams(key) {
    const t = agentWords.get();
    const ctx = this.#ctx();
    const agent = AGENTS[key]?.name ?? null;
    const title = key && teamsAgents.get().enabled ? line(t.unavailableTitle, { agent }) : line(t.offTitle);
    return { content: replyCard(ctx, { kicker: line(t.kicker), title, text: fill(key && teamsAgents.get().enabled ? t.unavailableText : t.offText, { agent }) }), summary: title };
  }

  /** "Who's on duty?": the AI agents people may chat with in Teams. */
  #roster(conversationKey) {
    if (!teamsAgents.get().enabled) return this.#notInTeams(null);
    return this.#agentReply({ mode: "roster", ...agentChat.roster(), current: agentChat.agentOf(conversationKey) });
  }

  #chatInput(text, identity, activity) {
    return {
      key: activity.conversation?.id ?? identity.id,
      text,
      identity,
      conversation: { serviceUrl: activity.serviceUrl, conversationId: activity.conversation?.id, aad: activity.from?.aadObjectId ?? null, name: identity.name, scope: activity.conversation?.conversationType ?? "personal" },
      hasApp: (p) => this.hasApp(p),
      ...(fromCopilot(activity) ? { channel: "Microsoft 365 Copilot", via: "copilot" } : {}),
    };
  }

  /** The card for an agent's reply, "who's on duty" (the agents people may chat with in Teams) or the way back to the assistant. */
  #agentReply(m) {
    const ctx = this.#ctx();
    const t = agentWords.get();
    if (m.mode === "roster") {
      const agents = m.agents.filter((a) => agentInTeams(a.key));
      const roster = { ...m, agents, onDuty: agents.filter((a) => a.onDuty).length };
      return { content: rosterCard(ctx, roster), summary: line(t.rosterSummary, { onDuty: roster.onDuty, agents: agents.length }) };
    }
    if (m.mode === "back") {
      const title = line(t.backTitle);
      return { content: replyCard(ctx, { kicker: line(t.backKicker), title, text: m.text }), summary: title };
    }
    const links = m.missionId ? [[line(t.openMission), missionLink(ctx, m.missionId)]] : [];
    const content = agentCard(ctx, { ...m, agent: agentRef(m.agent), handedFrom: m.handedFrom ? agentRef(m.handedFrom) : null, links });
    return { content, summary: m.summary, agent: m.agent, missionId: m.missionId ?? null };
  }

  /**
   * A button on an agent's card (or the roster): "talk to" / "hand over to" an agent, or the change an agent offered after
   * a rejection. The click is answered at once (the card stays, with a line about it); the agent's reply follows in the chat.
   */
  #agentAction(verb, data, identity, activity) {
    const ctx = this.#ctx();
    const t = agentWords.get();
    const key = String(data.agent ?? "");
    if (verb === "agent" && !AGENTS[key]) return replyCard(ctx, { kicker: line(t.kicker), title: line(t.goneTitle), text: fill(t.goneText) });
    if (!access.check(identity, "view.operations").ok) return refusal(ctx, { title: line(t.refused), text: access.check(identity, "view.operations").message }).content;
    // An agent people may not chat with in Teams (Admin › Microsoft Teams) says so, and nothing else happens.
    const lead = verb === "agent" ? key : workflows.get(String(data.mission ?? ""))?.lead;
    if (lead && !agentInTeams(lead)) return this.#notInTeams(lead).content;
    const input = this.#chatInput("", identity, activity);
    const conversation = { serviceUrl: activity.serviceUrl, conversationId: activity.conversation?.id };
    const work = verb === "agent" ? agentChat.switchTo(input, key) : agentChat.alternative(input, String(data.mission ?? ""));
    work
      .then((model) => this.#answer(conversation, identity, this.#agentReply(model)))
      .catch((error) => {
        console.error("[teams] agent action failed:", error.message);
        return this.#answer(conversation, identity, errorReply(ctx, identity, { action: true }));
      });
    const note = verb === "rate_alt" ? line(t.askedChange, { name: identity.name, agent: "" }) : line(t.chose, { name: identity.name, agent: AGENTS[key].name });
    if (data.roster) return this.#agentReply({ mode: "roster", ...agentChat.roster(), current: key }).content;
    const kept = this.#cards.get(activity.replyToId);
    if (!kept) return replyCard(ctx, { kicker: line(t.kicker), title: verb === "agent" ? line(t.onItAgent, { agent: AGENTS[key].name }) : line(t.onIt), text: fill(t.follows, { note }) });
    // The same card, without its buttons, saying what was chosen.
    const body = [...kept.body];
    body.splice(body.length - 1, 0, { type: "TextBlock", text: `${note} · ${hotelClock.hhmm()}`, wrap: true, size: "Small", weight: "Bolder", color: "Accent", spacing: "Medium" });
    return { ...kept, body, actions: (kept.actions ?? []).filter((a) => a.type === "Action.OpenUrl") };
  }

  /** The outcome of a rate change asked for in a chat: the agent tells the person in the same chat, then the mission records it. */
  async #tellRequester(id) {
    const w = workflows.get(id);
    if (!w || w.type !== "rate_change" || !w.data?.teams?.conversationId) return;
    const step = (status, detail) => workflows.update(id, (x) => void workflows.step(x, "notify", { status, detail }));
    if (w.status === "completed" && !w.data.policy.needsApproval) return step("done", `Told ${w.data.requester.name} in the chat when it was changed`);
    if (!this.enabled) return step("skipped", "Microsoft Teams is not set up (Admin › Microsoft Teams)");
    const model = this.#outcome(w);
    if (!model) return;
    const reply = this.#agentReply(model);
    const sent = await this.#answer({ serviceUrl: w.data.teams.serviceUrl, conversationId: w.data.teams.conversationId }, { name: w.data.requester.name }, reply);
    await step(sent ? "done" : "failed", sent ? `${AGENTS[w.lead]?.name ?? "The agent"} told ${w.data.requester.name} in Microsoft Teams` : "Could not reach the chat in Microsoft Teams");
  }

  /** What the agent says when the approver decided: done (and emailed), or not (with what it can still do). */
  #outcome(w) {
    const t = rateWords.get();
    const { change: c, policy: p, decision: d, requester } = w.data;
    const room = { guest: c.guestName, ref: c.ref, roomType: c.roomType, nights: c.nightsText, rate: qar(c.rate) };
    const subject = line(c.kind === "booking" ? t.subjectBooking : t.subjectRoom, room);
    const who = (d?.by && callName(d.by)) || line(t.approverWho);
    const place = d?.via === "teams" ? line(t.inTeams) : d?.via === "app" ? line(t.inApp) : "";
    const where = place ? ` ${place}` : "";
    const said = d?.comment ? ` (“${d.comment}”)` : "";
    const by = d?.by ?? line(t.approverBy);
    const agent = AGENTS[w.lead]?.name;
    const base = { mode: "agent", agent: w.lead, missionId: w.id, details: null, actions: [] };
    if (w.status === "completed") {
      const email = mailer.get(w.emails.at(0));
      const cc = email?.cc?.map((x) => callName(x.name)) ?? [];
      const change = fill(c.kind === "booking" ? t.changeBooking : t.changeRoom, room);
      const confirmation = email ? line(t.emailedTo, { name: requester.name, copy: cc.length ? `, ${line(t.copyTo, { names: email.cc.map((x) => x.name).join(", ") })}` : "" }) : null;
      return {
        ...base,
        text: fill(t.doneText, { who, where, said, change, was: qar(p.current), copy: cc.length ? `, ${line(t.copied, { names: cc.join(" and ") })}` : "", guest: c.kind === "booking" ? `, ${line(t.toldGuest)}` : "" }),
        status: { tone: "Good", text: line(t.doneStatus, { by, where }) },
        facts: [[line(t.factRoomType), c.roomType], c.kind === "booking" ? [line(t.factBooking), `${c.guestName} · ${c.ref}`] : [line(t.factNights), c.nightsText], [line(t.factRate), `${qar(p.current)} → ${qar(c.rate)}`], [line(t.factApprovedBy), `${d?.by ?? "—"}${where}${d?.clock ? ` · ${d.clock}` : ""}`], [line(t.factConfirmation), confirmation], [line(t.factMission), w.id]],
        summary: line(t.doneSummary, { agent, subject, rate: qar(c.rate) }),
      };
    }
    if (w.status === "rejected") {
      const alt = w.data.alternative;
      const then = ` ${alt ? fill(t.offer, { alt: qar(alt), limit: p.limitPct, who }) : fill(t.askAgain)}`;
      return {
        ...base,
        text: fill(t.rejectedText, { who, rate: qar(c.rate), where, said, subject, current: qar(p.current), then }),
        status: { tone: "Attention", text: line(t.rejectedStatus, { by, where }) },
        facts: [[line(t.factAsked), `${qar(p.current)} → ${qar(c.rate)}`], [line(t.factDecision), `${line(t.rejectedBy, { by: d?.by ?? "—" })}${d?.clock ? ` · ${d.clock}` : ""}`], [line(t.factStays), qar(p.current)], [line(t.factMission), w.id]],
        actions: alt ? [{ title: line(t.changeTo, { rate: qar(alt) }), verb: "rate_alt", data: { mission: w.id }, style: "positive" }] : [],
        summary: line(t.rejectedSummary, { agent, who, rate: qar(c.rate) }),
      };
    }
    return null;
  }

  /** A command (or a question for the assistant) from a person: answered with what their roles allow. */
  async #command(word, text, identity, activity) {
    const ctx = this.#ctx();
    const t = commandWords.get();
    const can = (permission) => access.check(identity, permission);
    const refuse = (permission, words) => {
      const what = line(words);
      return refusal(ctx, { title: line(t.cantSee, { what }), text: can(permission).message, summary: line(t.refusedSummary, { what }) });
    };
    const command = ["help", "hi", "hello", "hey", "menu", "?", ""].includes(word) ? "help" : word;
    if (command === "help") return { content: this.#welcome(ctx, identity), summary: line(welcomeWords.value("helpSummary")) };
    if (command === "status") return can("view.operations").ok ? { content: summaryCard(ctx, statusSummary(ctx, { finance: can("view.finance").ok })), summary: line(t.statusSummary) } : refuse("view.operations", t.theOperation);
    if (command === "missions") return can("view.operations").ok ? { content: summaryCard(ctx, missionsSummary(ctx)), summary: line(t.missionsSummary) } : refuse("view.operations", t.theMissions);
    if (command === "value") return can("view.finance").ok ? { content: summaryCard(ctx, await valueSummary(ctx)), summary: line(t.valueSummary) } : refuse("view.finance", t.theFinance);
    if (command === "approvals") return this.#approvalsFor(identity, activity);
    if (command === "assign") return this.#assign(text, identity);
    if (!can("view.operations").ok) return refuse("view.operations", t.theAnswers);
    return this.#ask(text, identity, activity);
  }

  /** The approvals (and people's tasks) waiting for this person: a list, and each card sent to them to decide here. */
  async #approvalsFor(identity, activity) {
    const ctx = this.#ctx();
    const t = approvalTexts.get();
    // Approvers see approvals; anyone whose role runs missions sees the people's tasks too.
    if (!can(identity, "missions.approve") && !can(identity, "missions.start")) return refusal(ctx, { kicker: line(t.listKicker), title: line(t.notApprover), text: access.check(identity, "missions.approve").message, summary: line(t.notApproverSummary) });
    const models = pendingKeys()
      .map((key) => {
        const [kind, refId] = key.split(":");
        return approvalModel(ctx, this.#approval(key) ?? { key, kind, refId });
      })
      .filter((m) => m && m.status === "pending" && (!m.practice || this.#data.settings.practice));
    const mine = models.filter((m) => this.#mayDecide(identity, m).ok);
    const u = this.#data.users[lower(activity.from?.aadObjectId)];
    const inChat = activity.conversation?.conversationType === "personal" && u;
    if (inChat) for (const m of mine.slice(0, 5)) await this.#offer(m.ref, { only: u });
    const rows = mine.map((m) => [`${m.kicker}: ${m.title}`, m.amount != null ? `QAR ${Math.round(m.amount).toLocaleString("en-US")}` : null, m.ask]);
    const none = line(t.listNone, { count: 0 });
    return {
      content: summaryCard(ctx, {
        kicker: line(t.listKicker),
        title: mine.length ? line(t.listTitle, { count: mine.length }) : none,
        subtitle: models.length > mine.length ? line(t.listMore, { count: models.length - mine.length }) : null,
        kpis: [{ label: line(t.listMine), value: mine.length, tone: mine.length ? "Warning" : "Good" }, { label: line(t.listAll), value: models.length }],
        sections: [{ title: line(t.listSection), rows, empty: line(t.listEmpty) }],
        note: mine.length ? fill(inChat ? t.listHere : t.listElsewhere) : null,
        links: [[line(t.open), ctx.url("/")]],
      }),
      summary: mine.length ? line(mine.length === 1 ? t.listSummaryOne : t.listSummary, { count: mine.length }) : none,
    };
  }

  async #ask(question, identity, activity) {
    const ctx = this.#ctx();
    const key = activity.conversation?.id ?? identity.id;
    const history = this.#history.get(key) ?? [];
    const result = await askAssistant({ question, history }, { identity });
    this.#history.set(key, [...history, { role: "user", content: question }, { role: "assistant", content: result.answer, sources: result.citations.map((c) => c.title || c.source) }].slice(-8));
    return answerReply(ctx, question, result);
  }

  /** "assign <agent> <what to do>": a job for that agent, if the person may give it work (the agent's job rules apply). */
  async #assign(text, identity) {
    const ctx = this.#ctx();
    const t = commandWords.get();
    const usage = (title, detail) => ({ content: replyCard(ctx, { kicker: line(t.assignKicker), title, text: detail, facts: Object.values(AGENTS).map((a) => [a.name, a.title]) }), summary: title });
    const rest = text.replace(/^assign\s*/i, "").trim();
    const words = rest.split(" ");
    const key = Object.keys(AGENTS).find((k) => [AGENTS[k].name, k].some((n) => lower(n) === lower(words[0]) || lower(n) === lower(`${words[0]} ${words[1] ?? ""}`)));
    if (!key) return usage(line(t.assignWho), fill(t.assignHow));
    const agent = { agent: AGENTS[key].name };
    const instruction = words.slice(lower(AGENTS[key].name).includes(" ") ? 2 : 1).join(" ").replace(/^(to|with)\s+/i, "");
    if (!instruction) return usage(line(t.assignWhat, agent), fill(t.assignWhatHow, agent));
    const allowed = access.check(identity, "missions.start");
    if (!allowed.ok) {
      this.#log("assign.refused", `${identity.name} may not assign jobs: ${instruction}`, { who: identity.name, ok: false });
      return refusal(ctx, { kicker: line(t.assignKicker), title: line(t.assignRefused, agent), text: allowed.message, summary: line(t.assignRefusedSummary) });
    }
    const body = await this.#jobFor(key, instruction);
    if (!body.job) return usage(line(t.assignNoJob, agent), body.reason ?? fill(t.assignNoJobHow));
    try {
      const w = await assignJob(identity, key, body, { via: "teams" });
      this.#log("assign", `${identity.name} assigned ${AGENTS[key].name}: ${w.title} (${w.id})`, { who: identity.name, missionId: w.id });
      return jobReply(ctx, { w, identity, instruction });
    } catch (error) {
      if (!error.status) throw error;
      this.#log(error.status === 403 ? "assign.refused" : "assign.error", `${identity.name} → ${AGENTS[key].name}: ${error.message}`, { who: identity.name, ok: false });
      return jobReply(ctx, { error });
    }
  }

  /** The job board entry and its details for a request in plain words (the AI picks; buildJob checks everything). */
  async #jobFor(key, instruction) {
    const { builtIn, designed } = jobsFor(key);
    const subjects = jobSubjects();
    const jobs = [...builtIn, ...designed].map((j) => ({ id: j.id, label: j.label, detail: j.detail, subject: j.subject, fields: j.fields?.map((f) => ({ key: f.key, label: f.label, type: f.type, options: f.options?.map((o) => o.value), required: Boolean(f.required) })) }));
    try {
      const pick = await chatJson(
        [
          { role: "system", content: `You turn a manager's instruction in Microsoft Teams into one job on the hotel's job board for the AI agent ${AGENTS[key].name} (${AGENTS[key].title}). Choose "job" from the jobs' ids. When the job is about a guest, set "guestId" from the guests list (match their name or room). For waitlist or asset jobs set "entryId" or "insightId" from those lists. Fill "fields" with the job's field keys (select fields take one of their options; times as HH:MM). "priority" is normal, high or urgent; "due" is an HH:MM hotel time only if the instruction gives a deadline; "note" is the instruction in one short sentence. Return JSON {"job":string|null,"guestId":string|null,"entryId":string|null,"insightId":string|null,"fields":object,"priority":string,"due":string|null,"note":string|null,"reason":string}. If no job fits, set job to null and say why in reason.` },
          { role: "user", content: JSON.stringify({ instruction, hotelTime: hotelClock.hhmm(), jobs, guests: subjects.guests.staying.map((g) => ({ id: g.id, name: g.name, room: g.room, status: g.status })), waitlist: subjects.waitlist, insights: subjects.insights }) },
        ],
        { maxTokens: 2000, timeoutMs: 30_000 },
      );
      return { job: pick.job ?? null, guestId: pick.guestId ?? undefined, entryId: pick.entryId ?? undefined, insightId: pick.insightId ?? undefined, fields: pick.fields ?? {}, priority: pick.priority, due: pick.due ?? null, note: pick.note ?? instruction, reason: pick.reason ?? null };
    } catch (error) {
      console.warn("[teams] job picker failed, using a guest request:", error.message);
      const lowered = lower(instruction);
      const guest = subjects.guests.staying.find((g) => lowered.includes(lower(g.name.split(" ").at(-1))) || (g.room && lowered.includes(g.room)));
      return builtIn.some((j) => j.id === "builtin:guest_request") ? { job: "builtin:guest_request", guestId: guest?.id, fields: { request: instruction, category: "other" }, note: instruction } : { job: null, reason: fill(commandWords.value("assignUnreadable")) };
    }
  }

  // ---- alerts: missions, VIP arrivals and the daily digest ----

  #snapshotGuests() {
    this.#guestStatus = new Map(crm.list().map((g) => [g.id, g.booking?.status]));
  }

  async #onWorkflow(w) {
    const before = this.#missionStatus.get(w.id);
    this.#missionStatus.set(w.id, w.status);
    const key = `mission:${w.id}`;
    if (poWaiting(w)) await this.#offer(key);
    else if (this.#approval(key)?.status === "pending") await this.#settle(key);
    if (before === undefined || before === w.status || !this.enabled) return;
    const s = this.#data.settings;
    if (w.data?.autopilot && !s.practice) return;
    const ctx = this.#ctx();
    // Human in the loop sends a mission that needs a person to its named person (and climbs its ladder): no broadcast as well.
    if (w.status === "needs_attention" && s.attention && !this.#loop?.covers("mission")) await this.#notify(`attention:${w.id}`, attentionNotice(ctx, w), { permission: "view.operations", minutes: 15 });
    if (w.status === "completed" && s.completed) await this.#notify(`completed:${w.id}`, completedNotice(ctx, w), { permission: "view.operations" });
  }

  async #onGuest(g) {
    const before = this.#guestStatus.get(g.id);
    this.#guestStatus.set(g.id, g.booking?.status);
    if (before !== "Reserved" || g.booking?.status !== "CheckedIn" || !isVip(g) || !this.enabled || !this.#data.settings.vip) return;
    await this.#notify(`vip:${g.id}:${g.booking.checkIn}`, vipNotice(this.#ctx(), g), { permission: "view.guests" });
  }

  /** One alert to everyone it is for (once per key; `minutes` lets the same alert come again after that long). */
  async #notify(key, notice, { permission, minutes = null }) {
    const last = this.#data.notified[key];
    if (last && (minutes == null || Date.now() - Date.parse(last) < minutes * 60_000)) return 0;
    this.#data.notified[key] = nowIso();
    const keys = Object.keys(this.#data.notified);
    if (keys.length > 600) for (const old of keys.slice(0, keys.length - 500)) delete this.#data.notified[old];
    const { people, teams } = this.#audience(permission);
    const message = cardMessage(noticeCard(this.#ctx(), notice), notice.summary ?? notice.title);
    let sent = 0;
    for (const u of people) if (await this.#deliver({ kind: "user", ref: u }, message, "an alert")) sent += 1;
    for (const t of teams) if (await this.#deliver({ kind: "team", ref: t }, message, "an alert")) sent += 1;
    this.#log("notify", `${notice.kicker}: ${notice.title} → ${sent ? `${sent} chat${sent === 1 ? "" : "s"}` : "nobody (no one with the app may see it)"}`, { ref: key.split(":").slice(0, 2).join(":"), ok: sent > 0 });
    return sent;
  }

  async #tick() {
    await this.remindApprovals();
    const s = this.#data.settings;
    if (!this.enabled || !s.digest) return;
    const at = parseTime(s.digestTime);
    const now = realMinutes();
    const day = dohaDay();
    // Due from its time for an hour (a restart later in the evening does not send yesterday's news).
    if (this.#data.digest.lastDay === day || at == null || now < at || now >= at + 60) return;
    this.#data.digest.lastDay = day;
    await this.sendDigest({ by: "the daily schedule" });
  }

  /** Today's digest to everyone who may see the operation (finance figures only to those who may see them) and the channels. */
  async sendDigest({ by = "a person" } = {}) {
    if (!this.enabled) throw bad("Microsoft Teams is not set up (Admin › Microsoft Teams)", 503);
    const ctx = this.#ctx();
    const { people, teams } = this.#audience("view.operations");
    if (!people.length && !teams.length) throw bad("Nobody who may see the operation has the app in Teams yet", 409);
    let sent = 0;
    for (const u of people) {
      const content = summaryCard(ctx, digestSummary(ctx, { finance: access.check(this.#identity(u), "view.finance").ok }));
      if (await this.#deliver({ kind: "user", ref: u }, cardMessage(content, `Daily digest · ${config.hotel.brand}`), "the digest")) sent += 1;
    }
    for (const t of teams) if (await this.#deliver({ kind: "team", ref: t }, cardMessage(summaryCard(ctx, digestSummary(ctx, { finance: true })), `Daily digest · ${config.hotel.brand}`), "the digest")) sent += 1;
    this.#data.digest.lastAt = nowIso();
    this.#log("digest", `Daily digest sent to ${sent} chat${sent === 1 ? "" : "s"} (${by})`, { who: by, ok: sent > 0 });
    return { sent, people: people.length, teams: teams.length };
  }

  /** The test message's card: Teams is connected, from which bot and identity, and who has the app. */
  #testNotice(ctx, by, people, teams) {
    const t = testWords.get();
    const title = line(t.title);
    return {
      kicker: line(t.kicker),
      title,
      subtitle: line(t.subtitle, { product: config.hotel.product, clock: hotelClock.hhmm() }) || null,
      status: line(t.status),
      tone: "Good",
      agent: { key: "concierge", name: AGENTS.concierge.name, title: AGENTS.concierge.title, department: AGENTS.concierge.department },
      line: fill(t.line),
      facts: [[line(t.factBy), by], [line(t.factBot), line(t.botValue, { bot: config.teams.botName })], [line(t.factIdentity), line(botSignIn().kind === "secret" ? t.identityRegistration : t.identityManaged)], [line(t.factPeople), String(people)], [line(t.factTeams), String(teams)]],
      links: [[line(t.open), ctx.url("/?view=platform&section=teams")]],
      summary: title,
    };
  }

  /** A test message to everyone with the app (and the channels): shows Teams is connected. */
  async sendTest({ by = "a person" } = {}) {
    if (!this.enabled) throw bad("Microsoft Teams is not set up (Admin › Microsoft Teams)", 503);
    const people = this.#people();
    const teams = Object.values(this.#data.teams).filter((t) => t.status === "installed");
    if (!people.length && !teams.length) throw bad("Nobody has added the app in Teams yet: upload the package, then add it", 409);
    const ctx = this.#ctx();
    const notice = this.#testNotice(ctx, by, people.length, teams.length);
    const message = cardMessage(noticeCard(ctx, notice), notice.summary);
    let sent = 0;
    for (const u of people) if (await this.#deliver({ kind: "user", ref: u }, message, "the test message")) sent += 1;
    for (const t of teams) if (await this.#deliver({ kind: "team", ref: t }, message, "the test message")) sent += 1;
    this.#log("test", `Test message sent to ${sent} of ${people.length + teams.length} chats (${by})`, { who: by, ok: sent > 0 });
    return { sent, of: people.length + teams.length };
  }

  /**
   * The test card to one person, in their own chat with the app (Admin › Microsoft Teams): { sent, detail }, or, when they
   * have no chat with the bot, { sent: false, noChat: true, detail, link } with how to start one.
   */
  async sendTestCardTo(person) {
    const chat = `https://teams.microsoft.com/l/chat/0/0?users=28:${encodeURIComponent(config.teams.botId)}&message=help`;
    if (!this.enabled) return { sent: false, detail: config.teams.botId ? "Teams reaches the bot through the app's public address, and this server has none (PUBLIC_HOSTNAME): the test card cannot be sent." : "No bot is set up: enter the Azure Bot's app ID first." };
    const u = this.#people().find((x) => this.#isPerson(x, person));
    if (!u) return { sent: false, noChat: true, link: chat, detail: `You have no chat with the bot in Teams yet. Add ${config.hotel.product} in Teams (Apps › Built for your organisation), or open the chat with the bot and say hi, then send the test card again.` };
    const ctx = this.#ctx();
    const notice = this.#testNotice(ctx, person.name ?? "Admin", this.#people().length, Object.values(this.#data.teams).filter((t) => t.status === "installed").length);
    const activityId = await this.#deliver({ kind: "user", ref: u }, cardMessage(noticeCard(ctx, notice), notice.summary), "the test card");
    this.#log("test", activityId ? `Test card sent to ${this.#identity(u).name} (Admin › Microsoft Teams)` : `The test card to ${this.#identity(u).name} was not accepted by Teams`, { who: person.name ?? null, ok: Boolean(activityId) });
    return activityId ? { sent: true, detail: `Sent to ${this.#identity(u).name} in Microsoft Teams: it shows in their chat with ${config.hotel.product}.` } : { sent: false, detail: "Teams did not accept the card: run “Check the bot” to see why." };
  }

  // ---- the approval simulator (Platform › Microsoft Teams): the whole loop on one screen, without a phone ----

  /**
   * Who would press the card's button: the person it went to in Teams, else the first designated approver of its kind
   * (or, with nobody nominated, someone whose role may approve the amount) who did not ask for it. { u, identity, verdict }.
   */
  #deciderFor(rec, model) {
    const candidates = [];
    for (const s of rec.sent ?? []) if (this.#data.users[s.aad]) candidates.push(this.#data.users[s.aad]);
    const route = approvers.route(model.approvalType ?? "other", { requester: model.requester ?? null, nominee: model.nominee ?? null });
    for (const p of route.people) {
      const user = (p.id && directory.user(p.id)) || (p.upn && directory.byUpn(p.upn)) || null;
      candidates.push({ kind: "teams", id: user?.id ?? p.id ?? null, name: user?.displayName ?? p.name, upn: user?.userPrincipalName ?? p.upn ?? null, jobTitle: user?.jobTitle ?? null, user });
    }
    if (!route.nominated) candidates.push(...this.#approvers(model), access.presenter());
    let first = null;
    for (const c of candidates) {
      const u = c.aadObjectId ? c : (this.#people().find((x) => this.#isPerson(x, { id: c.id, upn: c.upn })) ?? null);
      const identity = c.aadObjectId ? this.#identity(c) : { kind: "teams", ...c };
      const verdict = this.#mayDecide(identity, model);
      if (verdict.ok) return { u, identity, verdict };
      first ??= { u, identity, verdict };
    }
    return first;
  }

  /** The simulator's page: what is waiting (and the latest decided), each card as its approver sees it, and its mission. */
  simulatorView() {
    const ctx = this.#ctx();
    const practice = this.#data.settings.practice;
    const keys = [...new Set([...pendingKeys(), ...this.#data.approvals.slice(0, 12).map((a) => a.key)])];
    const items = [];
    for (const key of keys) {
      const [kind, refId] = key.split(":");
      const rec = this.#approval(key) ?? { key, kind, refId, sent: [] };
      const model = approvalModel(ctx, rec);
      if (!model || (model.practice && !practice)) continue;
      const pending = model.status === "pending";
      const decider = pending ? this.#deciderFor(rec, model) : null;
      const w = model.missionId ? workflows.get(model.missionId) : null;
      const askedAt = rec.createdAt ?? (kind === "request" ? agentAccess.get(refId)?.at : kind === "mission" ? workflows.get(refId)?.createdAt : autonomy.decisions().find((d) => d.id === refId)?.at) ?? null;
      items.push({
        key,
        status: model.status,
        kicker: model.kicker,
        title: model.title,
        amount: model.amount ?? null,
        agent: model.agent?.name ?? null,
        missionId: model.missionId ?? null,
        at: askedAt,
        sentTo: (rec.sent ?? []).map((s) => s.name),
        decider: decider ? { name: decider.identity.name, ok: decider.verdict.ok, reason: decider.verdict.ok ? null : decider.verdict.message, hasApp: Boolean(decider.u) } : null,
        decided: model.decided ?? null,
        simulated: rec.simulated ?? null,
        card: approvalCard(ctx, model, { canDecide: pending && Boolean(decider?.verdict.ok) }),
        mission: w ? { id: w.id, title: w.title, status: w.status, statusText: w.statusText ?? null, steps: (w.steps ?? []).map((s) => ({ key: s.key, title: s.title, status: s.status, detail: s.detail ?? null })) } : null,
      });
    }
    items.sort((a, b) => (a.status === "pending") - (b.status === "pending") || String(a.at ?? "").localeCompare(String(b.at ?? "")));
    items.reverse();
    const tonight = nightsFrom("tonight", 1).nights;
    const agents = ["frontoffice", "concierge"].filter((key) => AGENTS[key]).map((key) => {
      const own = agentAccess.profile(key)?.ops["rate.change"];
      return { key, name: AGENTS[key].name, title: AGENTS[key].title, mode: own?.mode ?? "deny", limitPct: own?.limit ?? null };
    });
    const rooms = ROOM_TYPE_NAMES.map((roomType) => {
      const q = rates.quote(roomType, tonight)[0];
      return { roomType, current: q.rate, sold: q.sold, rooms: q.rooms, ...rateBounds(roomType) };
    });
    return { enabled: this.enabled, practice, demo: !config.access.requireSignIn, items: items.slice(0, 10), agents, rooms, night: nightsText(tonight) };
  }

  /** Approvals waiting for a person, in short, with who decides each (the MCP server's pending_approvals). */
  waiting() {
    const ctx = this.#ctx();
    const practice = this.#data.settings.practice;
    const list = [];
    for (const key of pendingKeys()) {
      const [kind, refId] = key.split(":");
      const rec = this.#approval(key) ?? { key, kind, refId, sent: [] };
      const model = approvalModel(ctx, rec);
      if (!model || model.status !== "pending" || (model.practice && !practice)) continue;
      const decider = this.#deciderFor(rec, model);
      list.push({ ref: key, kind: model.kicker, title: model.title, agent: model.agent?.name ?? null, amountQar: model.amount ?? null, mission: model.missionId ?? null, approver: decider?.identity.name ?? null, approverHasTeams: Boolean(decider?.u), cardsInTeams: (rec.sent ?? []).length });
    }
    return list;
  }

  /**
   * The simulator's first step: an AI agent is asked for a rate change above its own limit, as a person asks it in Teams:
   * the same rate change mission, policy check and designated approver. The card goes to the approvers who have the app.
   */
  async simulateRateChange(identity, input = {}) {
    const agent = ["frontoffice", "concierge"].includes(input.agent) && AGENTS[input.agent] ? input.agent : "frontoffice";
    const name = AGENTS[agent].name;
    const roomType = roomTypeOf(input.roomType) ?? ROOM_TYPE_NAMES[1] ?? ROOM_TYPE_NAMES[0];
    if (agentAccess.decide(agent, "rate.change").mode === "deny") throw bad(`${name} may not change room rates (Access management › AI agents)`, 409);
    const may = access.check(identity, "missions.start");
    if (!may.ok) throw Object.assign(bad(may.message, 403), { denied: true });
    const { nights } = nightsFrom("tonight", 1);
    const rate = Math.round(Number(input.rate));
    if (!Number.isFinite(rate) || rate <= 0) throw bad("Give the new rate per night in QAR");
    const policy = rates.policy(agent, { roomType, nights, rate });
    if (policy.notPermitted || policy.refused) throw bad(policy.refused || `${name} may not change room rates`, 409);
    if (!policy.needsApproval) throw bad(`${qar(rate)} is within ${name}'s own ${policy.limitPct}% limit, so ${name} would change it without asking: choose a bigger change`, 409);
    const person = { id: identity.id ?? null, name: identity.name, upn: identity.upn ?? null };
    const route = approvers.route("rates", { requester: person });
    const first = route.people.find((p) => this.hasApp(p)) ?? route.people[0] ?? null;
    const approver = first ? { ...first, teams: this.hasApp(first) } : null;
    // The person who asked hears the outcome in their own chat with the app, as when they ask there.
    const mine = this.#people().find((u) => this.#isPerson(u, person));
    const chat = mine ? { serviceUrl: mine.serviceUrl, conversationId: mine.conversationId, aad: mine.aadObjectId, name: identity.name, scope: "personal" } : null;
    const change = { kind: "type", roomType, nights, nightsText: nightsText(nights), rate, reason: clip(input.reason, 200) || null };
    const w = await workflows.asOperator(operatorFor(identity), () => workflows.start("rate_change", { agent, change, policy, requester: person, approver, teams: chat }));
    access.audit(identity, { category: "job", action: "Asked an AI agent for a rate change (approval simulator)", target: `${name} · ${roomType} ${change.nightsText}`, detail: `${qar(policy.current)} → ${qar(rate)} · to ${approver?.name ?? "an approver by role"} · ${w.id}` });
    this.#log("simulated", `Approval simulator: ${identity.name} asked ${name} to change the ${roomType} rate ${change.nightsText} to ${qar(rate)}`, { who: identity.name, missionId: w.id, agent });
    return { missionId: w.id, approver: approver?.name ?? null };
  }

  /**
   * The simulator's Approve or Reject: what the approver's button on the card does in Teams, as that person and through
   * the same decision (recorded in Microsoft Teams, marked as simulated, with the person who pressed it in the audit
   * trail). Real copies in Teams update too. Demo mode only: with sign-in enforced, approvers decide for themselves.
   */
  async simulateDecision(operator, key, verb, comment = "") {
    if (config.access.requireSignIn) throw Object.assign(bad("Sign-in is enforced, so approvers decide for themselves, in Microsoft Teams or in the app. The simulator presses the button as someone else, so it works only in demo mode.", 403), { denied: true, action: "Simulate an approver's decision" });
    if (!REF.test(key)) throw bad("Unknown approval");
    if (!["approve", "reject"].includes(verb)) throw bad("Approve or reject");
    const ctx = this.#ctx();
    const [kind, refId] = key.split(":");
    const model = approvalModel(ctx, this.#approval(key) ?? { key, kind, refId, sent: [] });
    if (!model) throw bad("This approval is no longer in the app", 404);
    if (model.status !== "pending") throw bad(`This one was already ${(DONE_WORD[model.status] ?? model.status).toLowerCase()}`, 409);
    const decider = this.#deciderFor(this.#approval(key) ?? { key, sent: [] }, model);
    if (!decider?.verdict.ok) throw bad(decider?.verdict.message ?? "Nobody may decide it: nominate an approver in Access management › Approvers", 409);
    // The decision is the approver's; the audit trail also records who pressed the button for them.
    const as = { ...decider.identity, presenter: { id: operator.id ?? null, name: operator.name } };
    const card = await this.#decide(key, verb, as, clip(comment, 300), { replyToId: null, from: { id: decider.u?.teamsId ?? null }, rethrow: true });
    const rec = this.#approval(key);
    if (!rec || rec.status === "pending") throw bad("The decision did not go through: try again", 409);
    rec.simulated = { by: operator.name, as: decider.identity.name, at: nowIso(), clock: hotelClock.hhmm() };
    const pressed = verb === "approve" ? "Approve" : "Reject";
    this.#log("simulated", `Approval simulator: ${operator.name} pressed ${pressed} as ${decider.identity.name} · ${model.title}`, { who: operator.name, ref: key, missionId: model.missionId });
    access.audit(operator, { category: "approval", action: `Pressed ${pressed} in the Microsoft Teams approval simulator`, target: model.title, detail: `as ${decider.identity.name}${comment ? ` · “${clip(comment, 120)}”` : ""}` });
    return { card, status: rec.status, decider: decider.identity.name };
  }

  // ---- settings, the app package and the page ----

  async updateSettings(input) {
    if (!input || typeof input !== "object") throw bad("Send the settings as a JSON object");
    const next = { ...this.#data.settings };
    const errors = [];
    for (const key of TOGGLES) {
      if (input[key] === undefined) continue;
      if (typeof input[key] !== "boolean") errors.push(`${SETTING_LABEL[key]}: on or off`);
      else next[key] = input[key];
    }
    if (input.digestTime !== undefined) {
      if (typeof input.digestTime !== "string" || !HHMM.test(input.digestTime)) errors.push("Digest time: HH:MM");
      else next.digestTime = input.digestTime;
    }
    if (errors.length) throw Object.assign(bad(errors.join(" · ")), { errors });
    const changes = Object.keys(next).filter((k) => next[k] !== this.#data.settings[k]).map((k) => `${SETTING_LABEL[k]} ${typeof next[k] === "boolean" ? (next[k] ? "on" : "off") : next[k]}`);
    // A new digest time today sends today's digest at that time, even if one went out earlier.
    if (input.digestTime !== undefined && next.digestTime !== this.#data.settings.digestTime) this.#data.digest.lastDay = null;
    this.#data.settings = next;
    if (changes.length) this.#log("settings", `Settings: ${changes.join(" · ")}`);
    return { settings: { ...next }, changes };
  }

  /**
   * The upload-ready Teams app (.zip): its version goes up whenever the manifest or the icons change. The icons, the
   * descriptions and the developer's links follow Admin › Microsoft Teams › The Teams app.
   */
  appPackage() {
    const look = teamsApp.get();
    const palette = config.hotel.palette ?? {};
    const theme = look.icon === "crest" ? (branding.view().theme?.colors ?? {}) : null;
    const iconKey = JSON.stringify(theme ? ["crest", config.hotel.product, theme.accent, theme.highlight] : palette);
    if (this.#icons.key !== iconKey) this.#icons = { key: iconKey, value: theme ? crestIcons(config.hotel.product, theme) : drawIcons(palette) };
    const icons = this.#icons.value;
    const accent = /^#[0-9a-f]{6}$/i.test(palette.brand ?? "") ? palette.brand.toUpperCase() : "#0C192D";
    const fields = { appId: this.appId, botId: config.teams.botId || "00000000-0000-0000-0000-000000000000", host: config.publicHost, callbackHost: config.callbackHost, product: config.hotel.product, organisation: config.hotel.name, shortName: config.hotel.brand, edition: industry.active().name, accentColor: accent, copilot: Boolean(this.#data.settings.copilot) };
    const built = buildManifest({ ...fields, version: "1.0.0" });
    // What an administrator wrote replaces what the branding makes (nothing written: the manifest as before).
    const draft = {
      ...built,
      developer: { ...built.developer, ...(look.privacyUrl ? { privacyUrl: look.privacyUrl } : {}), ...(look.termsUrl ? { termsOfUseUrl: look.termsUrl } : {}) },
      description: { short: look.shortDescription || built.description.short, full: look.fullDescription || built.description.full },
    };
    const hash = sha(JSON.stringify(draft) + sha(icons.color) + sha(icons.outline));
    if (hash !== this.#data.package.hash) {
      this.#data.package = { hash, n: (this.#data.package.n ?? 0) + 1, at: nowIso() };
      this.#changed();
    }
    const version = `1.0.${this.#data.package.n}`;
    const manifest = { ...draft, version };
    const slug = String(config.hotel.product).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "ai-workforce";
    return { zip: buildPackage(manifest, icons), manifest, icons, fileName: `${slug}-teams-${version}.zip` };
  }

  #personView(u) {
    const identity = this.#identity(u);
    const eff = access.effective(identity);
    return { aadObjectId: u.aadObjectId, name: identity.name, upn: identity.upn, jobTitle: identity.jobTitle, status: u.status, installedAt: u.installedAt, lastSeenAt: u.lastSeenAt, inDirectory: Boolean(identity.user), roles: eff.roles.map((r) => r.role.name), canApprove: eff.all || eff.permissions.has("missions.approve"), approvalLimit: eff.approvalLimit };
  }

  view() {
    const ctx = this.#ctx();
    const today = dohaDay();
    const todays = this.#data.log.filter((e) => new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date(e.at)) === today);
    const latest = this.#data.approvals.find((a) => approvalModel(ctx, a)) ?? null;
    const model = latest ? approvalModel(ctx, latest) : sampleApproval(ctx);
    return {
      configured: Boolean(config.teams.botId),
      enabled: this.enabled,
      test: config.teams.test,
      hosted: config.hosted,
      bot: { id: config.teams.botId || null, name: config.teams.botName, tenantId: config.teams.tenantId || null, endpoint: config.callbackHost ? `https://${config.callbackHost}/api/teams/messages` : null, identity: botSignIn().label, auth: config.teams.auth ?? "managed-identity", service: "Azure Bot Service · F0 · Microsoft Teams channel" },
      approvalsTo: teamsApprovals.get().deliver,
      app: { id: this.appId, version: `1.0.${this.#data.package.n || 1}`, manifestVersion: this.#data.settings.copilot ? COPILOT_MANIFEST_VERSION : MANIFEST_VERSION, copilot: Boolean(this.#data.settings.copilot), commands: COMMANDS, name: config.hotel.product },
      settings: { ...this.#data.settings },
      people: Object.values(this.#data.users).map((u) => this.#personView(u)).sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt))),
      teams: Object.values(this.#data.teams).map(({ name, channelName, status, installedAt, installedBy, lastSeenAt }) => ({ name, channelName, status, installedAt, installedBy: installedBy ?? null, lastSeenAt })),
      chats: Object.values(this.#data.chats).filter((c) => c.status === "installed").length,
      lastInbound: this.#data.lastInbound,
      approvals: this.#data.approvals.slice(0, 60).map(({ sent, deciding, unsent, ...a }) => ({ ...a, sentTo: sent.map((s) => ({ name: s.name, clock: s.clock, at: s.at, canDecide: s.canDecide })) })),
      log: this.#data.log.slice(0, 150),
      today: { approvalsSent: todays.filter((e) => e.kind === "approval.sent").length, decidedInTeams: todays.filter((e) => e.kind === "approval.decided" && e.via === "teams").length, alerts: todays.filter((e) => ["notify", "digest"].includes(e.kind)).length, chats: todays.filter((e) => e.kind === "chat.in").length, agentChats: todays.filter((e) => e.kind === "chat.in" && e.agent).length },
      designated: approvers.view().types.map((t) => ({ key: t.key, label: t.label, detail: t.detail, people: t.people.map((p) => ({ ...p, hasApp: this.hasApp({ id: p.id, upn: p.upn }) })) })),
      agentExample: AGENTS.concierge?.name ?? null,
      digest: { ...this.#data.digest, time: this.#data.settings.digestTime },
      preview: { sample: !latest, ref: model.ref, card: approvalCard(ctx, model, { canDecide: model.status === "pending" }) },
    };
  }
}

const can = (identity, permission) => access.check(identity, permission).ok;

export const teams = new Teams();
