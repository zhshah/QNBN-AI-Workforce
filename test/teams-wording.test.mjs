// Microsoft Teams' own wording in Admin › Messages: the welcome and help cards, approval cards and their notifications,
// the approvals list, a card whose approval is no longer in the app, refusals, assigning a job, the AI agents' replies
// and the test message. Until a Global Administrator saves other words, each card says exactly what the code always
// wrote (frozen here from the code before the templates, through the bot's own front door: activities in, and a local
// Bot Connector stand-in that records what the bot sends); a saved template reaches the next card; a template may use
// only its card's placeholders. Nothing leaves this computer and the scratch files are deleted at the end.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
for (const key of ["PUBLIC_HOSTNAME", "TEAMS_BOT_SECRET", "TEAMS_BOT_RESOURCE_ID", "D365_READ_URL"]) delete process.env[key];
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "teams-wording-"));
const BOT = "b0b0b0b0-0000-4000-8000-000000000001";
const TENANT = "7e7e7e7e-0000-4000-8000-000000000001";
const file = (name) => path.join(DIR, `${name}.json`);
Object.assign(process.env, {
  SETTINGS_FILE: file("settings"),
  TEAMS_FILE: file("teams"),
  ACCESS_FILE: file("access"),
  AGENT_ACCESS_FILE: file("agent-access"),
  DIRECTORY_FILE: file("directory"),
  DIRECTORY_SNAPSHOT_FILE: file("snapshot"),
  INDUSTRY_FILE: file("industry"),
  HUMAN_LOOP_FILE: file("human-loop"),
  QNBN_FILE: file("qnbn"),
  TEAMS_TEST: "on",
  TEAMS_BOT_ID: BOT,
  TEAMS_TENANT_ID: TENANT,
});
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const user = (key, id, name, upn) => ({ key, aad: id, name, upn, entry: { id, displayName: name, userPrincipalName: upn, mail: upn, jobTitle: null, department: null, accountEnabled: true, userType: "Member" } });
const MARIAM = user("mariam", "aaaaaaaa-0000-4000-8000-000000000001", "Mariam Al-Sulaiti", "mariam@contoso.test");
const HAMAD = user("hamad", "aaaaaaaa-0000-4000-8000-000000000002", "Hamad Al-Kuwari", "hamad@contoso.test");
const FATIMA = user("fatima", "aaaaaaaa-0000-4000-8000-000000000003", "Fatima Al-Mansoori", "fatima@contoso.test");
const OMAR = user("omar", "aaaaaaaa-0000-4000-8000-000000000004", "Omar Newcomer", "omar@contoso.test");
const PEOPLE = [MARIAM, HAMAD, FATIMA, OMAR];
fs.writeFileSync(process.env.DIRECTORY_SNAPSHOT_FILE, JSON.stringify({ version: 1, source: "snapshot", syncedAt: "2026-11-01T00:00:00.000Z", users: PEOPLE.map((p) => p.entry), groups: [] }));

// ---------- a Bot Connector stand-in: records every request the bot makes ----------
const requests = [];
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : null;
    const route = decodeURIComponent(new URL(req.url, "http://stub").pathname);
    const n = requests.push({ method: req.method, route, body });
    const send = (data) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const member = /\/members\/29:(.+)$/.exec(route);
    if (req.method === "GET" && member) {
      const p = PEOPLE.find((x) => x.aad === member[1]);
      return send({ id: `29:${member[1]}`, userPrincipalName: p?.upn, email: p?.upn });
    }
    if (req.method === "POST" && route === "/v3/conversations") return send({ id: `${body.channelData?.channel?.id};messageid=${n}`, activityId: `act-${n}` });
    send({ id: `act-${n}` });
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
after(() => server.close());
const STUB = `http://127.0.0.1:${server.address().port}`;

const { config } = await import("../server/config.js");
const { settings } = await import("../server/settings.js");
const { directory } = await import("../server/directory.js");
const { access } = await import("../server/access.js");
const { agentAccess } = await import("../server/agent-access.js");
const { workflows } = await import("../server/workflows.js");
const { mailer } = await import("../server/mailer.js");
const { agentChat } = await import("../server/agent-chat.js");
const { teams, answerReply, jobReply } = await import("../server/teams.js");
const { answerCard, approvalCard, replyCard } = await import("../server/teams-cards.js");
await directory.load();
await access.load();
await settings.load();
await agentAccess.load();
await teams.load();
const admin = { kind: "presenter", ...access.presenter() };
await access.assign({ principalType: "user", principalId: MARIAM.aad, roleId: "general-manager" }, admin);
await access.assign({ principalType: "user", principalId: HAMAD.aad, roleId: "operations-supervisor" }, admin);
await access.assign({ principalType: "user", principalId: FATIMA.aad, roleId: "auditor" }, admin);
await teams.updateSettings({ digest: false });
teams.start();

// ---------- activities in, what the bot sent out ----------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let seq = 0;
const personal = (p, extra) => ({ channelId: "msteams", serviceUrl: STUB, from: { id: `29:${p.aad}`, aadObjectId: p.aad, name: p.name }, recipient: { id: `28:${BOT}`, name: "bot" }, conversation: { id: `a:${p.aad}`, conversationType: "personal", tenantId: TENANT }, channelData: { tenant: { id: TENANT } }, ...extra });
const message = (p, text) => personal(p, { type: "message", id: `m-${++seq}`, text });
const press = (p, verb, data, replyToId = null) => personal(p, { type: "invoke", name: "adaptiveCard/action", id: `i-${++seq}`, replyToId, value: { action: { type: "Action.Execute", verb, data } } });
const installed = (p, added) => personal(p, { type: "installationUpdate", id: `u-${++seq}`, action: added ? "add" : "remove" });
const TEAM = { id: "19:general@thread.tacv2", name: "Network Operations", aadGroupId: "99999999-0000-4000-8000-000000000001" };
const teamInstalled = (added) => ({ type: "installationUpdate", id: `t-${++seq}`, action: added ? "add" : "remove", channelId: "msteams", serviceUrl: STUB, from: { id: `29:${MARIAM.aad}`, aadObjectId: MARIAM.aad, name: MARIAM.name }, recipient: { id: `28:${BOT}`, name: "bot" }, conversation: { id: TEAM.id, conversationType: "channel", tenantId: TENANT }, channelData: { tenant: { id: TENANT }, team: TEAM, channel: { id: TEAM.id } } });

const WORDS = new Set(["text", "title", "value", "placeholder", "label", "summary", "altText", "fallbackText"]);
// Hotel times and the references the app makes up, so the words can be compared from one run to the next.
const steady = (text) => text.replace(/\b([01]\d|2[0-3]):[0-5]\d\b/g, "HH:MM").replace(/\bAR-[0-9A-F]{6}\b/g, "AR-XXXXXX");
// What a card says: its texts, titles, facts and placeholders, in order.
const cardSays = (node) => (Array.isArray(node) ? node.flatMap(cardSays) : node && typeof node === "object" ? Object.entries(node).flatMap(([key, value]) => (typeof value === "string" ? (WORDS.has(key) ? [steady(value)] : []) : cardSays(value))) : []);
const activityOf = (r) => (r.route === "/v3/conversations" ? r.body.activity : r.body);
const said = (r) => {
  const a = activityOf(r);
  return { summary: steady(String(a.summary ?? "")), card: cardSays(a.attachments?.[0]?.content) };
};

/** The first message the bot sends after `from` that `test` accepts (it answers chat messages in the background). */
async function sent(from, test, what = "a message") {
  for (let waited = 0; waited < 6000; waited += 15) {
    const found = requests.slice(from).find((r) => r.method !== "GET" && activityOf(r)?.type === "message" && test(r));
    if (found) return found;
    await sleep(15);
  }
  throw new Error(`The bot sent no ${what}`);
}
const toChat = (p) => (r) => r.method === "POST" && r.route === `/v3/conversations/a:${p.aad}/activities`;
const toTeam = (r) => r.method === "POST" && r.route === "/v3/conversations";

/** A message from a person in their chat with the app: the bot's answer (a reply to it). */
async function ask(p, text) {
  const from = requests.length;
  const activity = message(p, text);
  await teams.receive(activity);
  return said(await sent(from, (r) => toChat(p)(r) && r.body.replyToId === activity.id, `answer to “${text}”`));
}

/** A button on a card: the card the bot answers with. */
async function button(p, verb, data, replyToId = null) {
  const reply = await teams.receive(press(p, verb, data, replyToId));
  return cardSays(reply.body.value);
}

/** A person adds the app (removed first, so it is a first install): their welcome card. */
async function welcome(p) {
  await teams.receive(installed(p, false));
  const from = requests.length;
  await teams.receive(installed(p, true));
  return said(await sent(from, toChat(p), "welcome"));
}

/** An AI agent's request for a person's decision (as an agent's tool asks): the cards go to the approvers with the app. */
async function request(amount = 300, what = "waive the late check-out fee for room 2105") {
  const from = requests.length;
  const r = await agentAccess.request({ kind: "tool", agent: "concierge", op: "fee.waive", what, detail: "The guest's flight leaves at 22:00", amount });
  await sent(from, toChat(MARIAM), "approval card");
  return { r, from };
}

// ---------- the rate change an approver decided: what the agent tells the person who asked (a stand-in mission) ----------
const RATE_CHANGE = (status, decision) => ({
  id: "WF-RATE01",
  type: "rate_change",
  lead: "frontoffice",
  status,
  emails: ["M-CONFIRM1"],
  data: {
    change: { kind: "type", roomType: "Deluxe King", nightsText: "tonight", rate: 1150, nights: ["2026-11-27"] },
    policy: { current: 1000, needsApproval: true, limitPct: 10 },
    decision,
    requester: { name: "Fatima Al-Mansoori", upn: FATIMA.upn },
    alternative: status === "rejected" ? 1100 : null,
    teams: { serviceUrl: STUB, conversationId: `a:${FATIMA.aad}` },
  },
});
async function outcome(status, decision) {
  const real = { get: workflows.get, update: workflows.update, mail: mailer.get };
  workflows.get = (id) => (id === "WF-RATE01" ? RATE_CHANGE(status, decision) : real.get.call(workflows, id));
  workflows.update = async () => null;
  mailer.get = () => ({ id: "M-CONFIRM1", cc: [{ name: "Khalid Al-Sada" }] });
  try {
    const from = requests.length;
    workflows.emit("teams-notify", { workflowId: "WF-RATE01" });
    return said(await sent(from, toChat(FATIMA), "rate change outcome"));
  } finally {
    Object.assign(workflows, { get: real.get, update: real.update });
    mailer.get = real.mail;
  }
}

// ---------- approval cards as Teams shows them (the card builder, with fixed models) ----------
const CTX = { product: "QNBN AI Workforce", organisation: "QNBN", brand: "QNBN", logo: null, photo: () => null, url: (p) => `https://console.example.test${p}` };
const AGENT = { key: "finance", name: "Amira", title: "Finance Agent", department: "Finance" };
const MODEL = {
  ref: "mission:WF-1A2B3C",
  kind: "mission",
  missionId: "WF-1A2B3C",
  kicker: "Purchase order approval",
  title: "PO-2026-00012 · QAR 650",
  subtitle: "Luxury airport drop-off · WF-1A2B3C",
  agent: AGENT,
  ask: "Asks you to approve a purchase order to Pearl Luxury Limousines",
  askSub: "Karim booked the car by phone; the guest is waiting for confirmation",
  facts: [["Amount", "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30"], ["Guest", "Mr. Kenji Tanaka · Platinum"], ["CRM case", null]],
  checks: [
    { ok: true, label: "Approved supplier", detail: "Pearl Luxury Limousines · V-2041" },
    { ok: false, label: "Budget GS-410", detail: "QAR 120 left this month" },
    { ok: null, label: "Contract", detail: "Not found" },
  ],
  why: "Confirmed transfer at the contracted rate",
  risks: ["Over budget", "New partner"],
  valueAtStake: "the guest's 3 night stay, QAR 6,000",
  amount: 650,
  status: "pending",
  decided: null,
  practice: false,
  links: { app: "https://console.example.test/?mission=WF-1A2B3C", crm: "https://crm.example.test/case/1", crmLabel: null },
};
const approvalCards = () => ({
  canDecide: cardSays(approvalCard(CTX, MODEL, { canDecide: true, userIds: ["29:x"] })),
  waiting: cardSays(approvalCard(CTX, MODEL, { reason: "Purchase orders are approved by Khalid Al-Sada: the people nominated in Access management › Approvers." })),
  practice: cardSays(approvalCard(CTX, { ...MODEL, practice: true, links: { app: null } }, { canDecide: true, notice: "Already decided: nothing changed.", error: "You can't approve this one: no" })),
  approved: cardSays(approvalCard(CTX, { ...MODEL, status: "approved", decided: { by: "Mariam Al-Sulaiti", via: "teams", clock: "14:05", comment: "Go ahead" } })),
  rejected: cardSays(approvalCard(CTX, { ...MODEL, status: "rejected", decided: { by: "Hamad", via: "phone", clock: "14:06", comment: null } })),
  closed: cardSays(approvalCard(CTX, { ...MODEL, status: "expired", missionId: null, decided: { by: "", via: null, clock: "14:07", comment: null, note: "The mission ended" } })),
  cancelled: cardSays(approvalCard(CTX, { ...MODEL, status: "cancelled", decided: { by: "", via: null, clock: null, comment: null, note: null } })),
  viaElsewhere: cardSays(approvalCard(CTX, { ...MODEL, status: "approved", decided: { by: "Ops", via: "email", clock: "09:00" } })) .concat(cardSays(approvalCard(CTX, { ...MODEL, status: "approved", decided: { by: "Rules", via: "policy", clock: "09:01" } })), cardSays(approvalCard(CTX, { ...MODEL, status: "approved", decided: { by: "Lina", via: "app", clock: "09:02" } }))),
  task: cardSays(approvalCard(CTX, { ...MODEL, kind: "request", ref: "request:AR-1A2B3C", task: true, verbs: ["Done", "Can't do it"], checks: [], risks: [], why: null, valueAtStake: null }, { canDecide: true })),
  taskDone: cardSays(approvalCard(CTX, { ...MODEL, kind: "request", ref: "request:AR-1A2B3C", task: true, status: "approved", decided: { by: "Hamad", via: "teams", clock: "15:00" } })),
  taskNotDone: cardSays(approvalCard(CTX, { ...MODEL, kind: "request", ref: "request:AR-1A2B3C", task: true, status: "rejected", decided: { by: "Hamad", via: "app", clock: "15:01" } })),
});

/** Everything Teams says in these situations, as it is said now. */
async function everything() {
  const out = { welcome: {}, chat: {}, buttons: {}, approvals: {} };
  for (const p of PEOPLE) out.welcome[p.key] = await welcome(p);
  await teams.receive(teamInstalled(false));
  const from = requests.length;
  await teams.receive(teamInstalled(true));
  out.welcome.team = said(await sent(from, toTeam, "team welcome"));

  out.chat.help = await ask(MARIAM, "help");
  out.chat.status = await ask(OMAR, "status");
  out.chat.missions = await ask(OMAR, "missions");
  out.chat.value = await ask(OMAR, "value");
  out.chat.question = await ask(OMAR, "How busy is the lobby?");
  out.chat.notApprover = await ask(FATIMA, "approvals");
  out.chat.noApprovals = await ask(MARIAM, "approvals");
  out.chat.assignWho = await ask(FATIMA, "assign");
  out.chat.assignWhat = await ask(FATIMA, "assign Layla");
  out.chat.assignRefused = await ask(FATIMA, "assign Layla check the flowers in the lobby");
  out.chat.back = await ask(FATIMA, "back to the assistant");
  const roster = await ask(FATIMA, "who's on duty?");
  const r = agentChat.roster();
  out.chat.roster = { summary: roster.summary === `Who's on duty: ${r.onDuty} of ${r.agents.length} AI agents` ? "Who's on duty: n of m AI agents" : roster.summary };

  out.buttons.noAgent = await button(FATIMA, "agent", { agent: "nobody" });
  out.buttons.agentsRefused = await button(OMAR, "agent", { agent: "concierge" });
  let mark = requests.length;
  out.buttons.chose = await button(FATIMA, "agent", { agent: "concierge" });
  await sent(mark, toChat(FATIMA), "the agent's hello");
  mark = requests.length;
  out.buttons.alternative = await button(FATIMA, "rate_alt", { mission: "WF-000000" });
  await sent(mark, toChat(FATIMA), "the agent's answer");
  await ask(FATIMA, "back to the assistant");
  out.buttons.goneOpened = await button(MARIAM, "refresh", { ref: "request:AR-0000AA" });
  out.buttons.goneDecided = await button(MARIAM, "approve", { ref: "request:AR-0000AA" });

  // Approvals: the cards and their notifications, each approver's list, a decision, the same button again, someone who
  // may not decide, and an approval whose item is no longer in the app when the app looks again (every copy says so).
  const small = await request(300, "waive the late check-out fee for room 2105");
  out.approvals.sent = said(await sent(small.from, toChat(MARIAM), "approval card"));
  const big = await request(6000, "waive the event room hire for the Al-Kuwari wedding");
  out.approvals.list = await ask(MARIAM, "approvals");
  out.approvals.listLimited = await ask(HAMAD, "approvals");
  out.approvals.refused = await button(FATIMA, "approve", { ref: `request:${small.r.id}` });
  out.approvals.decided = await button(MARIAM, "approve", { ref: `request:${small.r.id}`, comment: "Fine for a Platinum guest" });
  out.approvals.again = await button(MARIAM, "reject", { ref: `request:${small.r.id}` });
  out.approvals.listOne = await ask(MARIAM, "approvals");
  fs.writeFileSync(process.env.AGENT_ACCESS_FILE, JSON.stringify({ version: 1, agents: {}, requests: agentAccess.requests().filter((x) => x.id !== big.r.id), events: [] }));
  await agentAccess.load();
  mark = requests.length;
  workflows.emit("reset");
  // The card of the approval that went (QAR 6,000): the approved one's own copies may still be updating in the background.
  out.approvals.gone = said(await sent(mark, (x) => x.method === "PUT" && x.route.startsWith(`/v3/conversations/a:${MARIAM.aad}/activities/`) && JSON.stringify(activityOf(x)).includes("6,000"), "closed card"));

  out.outcome = { done: await outcome("completed", { by: "Mariam Al-Sulaiti", via: "teams", comment: "Fine", clock: "14:10" }), rejected: await outcome("rejected", { by: "Mariam Al-Sulaiti", via: "app", comment: null, clock: "14:12" }) };
  mark = requests.length;
  await teams.sendTest({ by: "Zahir Admin" });
  out.test = said(await sent(mark, toChat(MARIAM), "test message"));
  out.cards = approvalCards();
  return out;
}

// Frozen from the code before the templates (the same activities, the code's own words). A card whose approval is no
// longer in the app now says it was decided or closed elsewhere (the demo reset it used to name is gone).
const EXPECTED = {
  "welcome": {
    "mariam": {
      "summary": "Welcome to Al Thuraya AI Workforce",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · WELCOME",
        "Welcome, Mariam",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "I bring the AI workforce to Teams: talk to the AI agents by name, decide approvals right here, get alerts when a mission needs a person or completes, a VIP arrival brief, a daily digest, and answers to your questions.",
        "help",
        "What I can do for you in Teams",
        "status",
        "The operation right now: missions, approvals, calls and the autopilot",
        "approvals",
        "Approvals waiting for you, to decide here",
        "missions",
        "Missions running and the ones that need a person",
        "value",
        "Value the AI agents created today",
        "assign",
        "assign <agent> <job>: give an AI agent a job, if your role allows it",
        "In Access management you are General Manager: approval cards come to you here, with no limit.",
        "Talk to an AI agent by name: “Layla, how many rooms are free tonight?” (the chat stays with them until you name another or say “back to the assistant”), or ask “who's on duty?”.",
        "Or just ask a question in your own words: answers come from Azure AI Search, Microsoft Fabric, Dynamics 365 and the live operation, with their sources.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "Who's on duty",
        "Status",
        "Approvals",
        "Open the app"
      ]
    },
    "hamad": {
      "summary": "Welcome to Al Thuraya AI Workforce",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · WELCOME",
        "Welcome, Hamad",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "I bring the AI workforce to Teams: talk to the AI agents by name, decide approvals right here, get alerts when a mission needs a person or completes, a VIP arrival brief, a daily digest, and answers to your questions.",
        "help",
        "What I can do for you in Teams",
        "status",
        "The operation right now: missions, approvals, calls and the autopilot",
        "approvals",
        "Approvals waiting for you, to decide here",
        "missions",
        "Missions running and the ones that need a person",
        "value",
        "Value the AI agents created today",
        "assign",
        "assign <agent> <job>: give an AI agent a job, if your role allows it",
        "In Access management you are Operations Supervisor: approval cards come to you here up to QAR 5,000.",
        "Talk to an AI agent by name: “Layla, how many rooms are free tonight?” (the chat stays with them until you name another or say “back to the assistant”), or ask “who's on duty?”.",
        "Or just ask a question in your own words: answers come from Azure AI Search, Microsoft Fabric, Dynamics 365 and the live operation, with their sources.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "Who's on duty",
        "Status",
        "Approvals",
        "Open the app"
      ]
    },
    "fatima": {
      "summary": "Welcome to Al Thuraya AI Workforce",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · WELCOME",
        "Welcome, Fatima",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "I bring the AI workforce to Teams: talk to the AI agents by name, decide approvals right here, get alerts when a mission needs a person or completes, a VIP arrival brief, a daily digest, and answers to your questions.",
        "help",
        "What I can do for you in Teams",
        "status",
        "The operation right now: missions, approvals, calls and the autopilot",
        "approvals",
        "Approvals waiting for you, to decide here",
        "missions",
        "Missions running and the ones that need a person",
        "value",
        "Value the AI agents created today",
        "assign",
        "assign <agent> <job>: give an AI agent a job, if your role allows it",
        "In Access management you are Auditor / Viewer.",
        "Talk to an AI agent by name: “Layla, how many rooms are free tonight?” (the chat stays with them until you name another or say “back to the assistant”), or ask “who's on duty?”.",
        "Or just ask a question in your own words: answers come from Azure AI Search, Microsoft Fabric, Dynamics 365 and the live operation, with their sources.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "Who's on duty",
        "Status",
        "Approvals",
        "Open the app"
      ]
    },
    "omar": {
      "summary": "Welcome to Al Thuraya AI Workforce",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · WELCOME",
        "Welcome, Omar",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "I bring the AI workforce to Teams: talk to the AI agents by name, decide approvals right here, get alerts when a mission needs a person or completes, a VIP arrival brief, a daily digest, and answers to your questions.",
        "help",
        "What I can do for you in Teams",
        "status",
        "The operation right now: missions, approvals, calls and the autopilot",
        "approvals",
        "Approvals waiting for you, to decide here",
        "missions",
        "Missions running and the ones that need a person",
        "value",
        "Value the AI agents created today",
        "assign",
        "assign <agent> <job>: give an AI agent a job, if your role allows it",
        "You have no role in Access management yet: an administrator can give you one, then approvals and answers come here.",
        "Talk to an AI agent by name: “Layla, how many rooms are free tonight?” (the chat stays with them until you name another or say “back to the assistant”), or ask “who's on duty?”.",
        "Or just ask a question in your own words: answers come from Azure AI Search, Microsoft Fabric, Dynamics 365 and the live operation, with their sources.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "Who's on duty",
        "Status",
        "Approvals",
        "Open the app"
      ]
    },
    "team": {
      "summary": "Welcome to Al Thuraya AI Workforce",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · WELCOME",
        "Al Thuraya AI Workforce is in Network Operations",
        "Alerts and the daily digest come to this channel",
        "Mention me with a question or a command. Approvals go to each approver's own chat with the app.",
        "help",
        "What I can do for you in Teams",
        "status",
        "The operation right now: missions, approvals, calls and the autopilot",
        "approvals",
        "Approvals waiting for you, to decide here",
        "missions",
        "Missions running and the ones that need a person",
        "value",
        "Value the AI agents created today",
        "assign",
        "assign <agent> <job>: give an AI agent a job, if your role allows it",
        "Talk to an AI agent by name: “Layla, how many rooms are free tonight?” (the chat stays with them until you name another or say “back to the assistant”), or ask “who's on duty?”.",
        "Or just ask a question in your own words: answers come from Azure AI Search, Microsoft Fabric, Dynamics 365 and the live operation, with their sources.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "Who's on duty",
        "Status",
        "Approvals",
        "Open the app"
      ]
    }
  },
  "chat": {
    "help": {
      "summary": "What I can do",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · WELCOME",
        "Welcome, Mariam",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "I bring the AI workforce to Teams: talk to the AI agents by name, decide approvals right here, get alerts when a mission needs a person or completes, a VIP arrival brief, a daily digest, and answers to your questions.",
        "help",
        "What I can do for you in Teams",
        "status",
        "The operation right now: missions, approvals, calls and the autopilot",
        "approvals",
        "Approvals waiting for you, to decide here",
        "missions",
        "Missions running and the ones that need a person",
        "value",
        "Value the AI agents created today",
        "assign",
        "assign <agent> <job>: give an AI agent a job, if your role allows it",
        "In Access management you are General Manager: approval cards come to you here, with no limit.",
        "Talk to an AI agent by name: “Layla, how many rooms are free tonight?” (the chat stays with them until you name another or say “back to the assistant”), or ask “who's on duty?”.",
        "Or just ask a question in your own words: answers come from Azure AI Search, Microsoft Fabric, Dynamics 365 and the live operation, with their sources.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "Who's on duty",
        "Status",
        "Approvals",
        "Open the app"
      ]
    },
    "status": {
      "summary": "Not permitted: the operation",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · NOT PERMITTED",
        "You can't see the operation here",
        "Access management",
        "Omar Newcomer doesn't have the “Dashboards and operations” permission (View). An administrator can grant a role that includes it in Access management.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
      ]
    },
    "missions": {
      "summary": "Not permitted: missions",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · NOT PERMITTED",
        "You can't see missions here",
        "Access management",
        "Omar Newcomer doesn't have the “Dashboards and operations” permission (View). An administrator can grant a role that includes it in Access management.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
      ]
    },
    "value": {
      "summary": "Not permitted: finance figures",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · NOT PERMITTED",
        "You can't see finance figures here",
        "Access management",
        "Omar Newcomer doesn't have the “Finance figures” permission (View). An administrator can grant a role that includes it in Access management.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
      ]
    },
    "question": {
      "summary": "Not permitted: answers about the operation",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · NOT PERMITTED",
        "You can't see answers about the operation here",
        "Access management",
        "Omar Newcomer doesn't have the “Dashboards and operations” permission (View). An administrator can grant a role that includes it in Access management.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
      ]
    },
    "notApprover": {
      "summary": "Not permitted: approvals",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · APPROVALS",
        "Approvals are for approvers",
        "Access management",
        "Fatima Al-Mansoori doesn't have the “Approve and reject” permission (Operate). An administrator can grant a role that includes it in Access management.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
      ]
    },
    "noApprovals": {
      "summary": "Nothing waits for you",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · APPROVALS",
        "Nothing waits for you",
        "0",
        "Waiting for you",
        "0",
        "Waiting in total",
        "Waiting",
        "Nothing is waiting for approval",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "Open the app"
      ]
    },
    "assignWho": {
      "summary": "Which agent?",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · ASSIGN A JOB",
        "Which agent?",
        "Write: assign <agent> <what to do>, for example “assign Yousef the air conditioning in room 2105 is blowing warm air”.",
        "Layla",
        "Guest Concierge Agent",
        "Reem",
        "Front Office Agent",
        "Karim",
        "Transport Coordination Agent",
        "Yousef",
        "Operations Agent",
        "Amira",
        "Finance Agent",
        "Hana",
        "People & HR Agent",
        "Sam",
        "IT Admin Agent",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
      ]
    },
    "assignWhat": {
      "summary": "What should Layla do?",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · ASSIGN A JOB",
        "What should Layla do?",
        "Write: assign Layla <what to do>.",
        "Layla",
        "Guest Concierge Agent",
        "Reem",
        "Front Office Agent",
        "Karim",
        "Transport Coordination Agent",
        "Yousef",
        "Operations Agent",
        "Amira",
        "Finance Agent",
        "Hana",
        "People & HR Agent",
        "Sam",
        "IT Admin Agent",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
      ]
    },
    "assignRefused": {
      "summary": "Not permitted: assign a job",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · ASSIGN A JOB",
        "You can't give Layla work",
        "Access management",
        "Fatima Al-Mansoori doesn't have the “Start missions and scenarios” permission (Operate). An administrator can grant a role that includes it in Access management.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
      ]
    },
    "back": {
      "summary": "Back to the assistant",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · ASSISTANT",
        "Back to the assistant",
        "You are with the assistant: ask anything about the hotel, or start a message with an agent's name (“Layla, …”) to talk to them.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
      ]
    },
    "roster": {
      "summary": "Who's on duty: n of m AI agents"
    }
  },
  "buttons": {
    "noAgent": [
      "Al Thuraya",
      "AL THURAYA AI WORKFORCE · AI AGENTS",
      "That agent is no longer here",
      "Ask “who's on duty?” to see the agents.",
      "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
    ],
    "agentsRefused": [
      "Al Thuraya",
      "AL THURAYA AI WORKFORCE · NOT PERMITTED",
      "You can't talk to the AI agents here",
      "Access management",
      "Omar Newcomer doesn't have the “Dashboards and operations” permission (View). An administrator can grant a role that includes it in Access management.",
      "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
    ],
    "chose": [
      "Al Thuraya",
      "AL THURAYA AI WORKFORCE · AI AGENTS",
      "Layla is on it",
      "Fatima Al-Mansoori chose Layla: the answer follows in this chat.",
      "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
    ],
    "alternative": [
      "Al Thuraya",
      "AL THURAYA AI WORKFORCE · AI AGENTS",
      "On it",
      "Fatima Al-Mansoori asked for the change offered here: the answer follows in this chat.",
      "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
    ],
    "goneOpened": [
      "Al Thuraya",
      "AL THURAYA AI WORKFORCE · APPROVAL",
      "This approval is no longer in the app",
      "It was decided or closed elsewhere.",
      "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
    ],
    "goneDecided": [
      "Al Thuraya",
      "AL THURAYA AI WORKFORCE · APPROVAL",
      "This approval is no longer in the app",
      "It was decided or closed elsewhere. Nothing was changed.",
      "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
    ]
  },
  "approvals": {
    "sent": {
      "summary": "An AI agent asks a person: Waive fees · QAR 300",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · AN AI AGENT ASKS A PERSON",
        "Waive fees · QAR 300",
        "During a conversation with a guest",
        "Waiting for you",
        "Layla",
        "**Layla** · Guest Concierge Agent · Guest Services",
        "Asks to waive the late check-out fee for room 2105",
        "Why it asks: The guest's flight leaves at HH:MM",
        "Amount",
        "QAR 300",
        "Permission",
        "Waive fees: Denied",
        "Asked at",
        "HH:MM",
        "Add a comment (optional)",
        "AR-XXXXXX · Al Thuraya AI Workforce · decisions are checked against your role in Access management and audited",
        "Refresh",
        "Approve",
        "Reject",
        "Open in the app"
      ]
    },
    "list": {
      "summary": "2 approvals waiting for you",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · APPROVALS",
        "2 waiting for you",
        "2",
        "Waiting for you",
        "2",
        "Waiting in total",
        "Waiting",
        "An AI agent asks a person: Waive fees · QAR 6,000",
        "Asks to waive the event room hire for the Al-Kuwari wedding",
        "QAR 6,000",
        "An AI agent asks a person: Waive fees · QAR 300",
        "Asks to waive the late check-out fee for room 2105",
        "QAR 300",
        "Each one is in this chat as its own card: approve or reject it there.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "Open the app"
      ]
    },
    "listLimited": {
      "summary": "1 approval waiting for you",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · APPROVALS",
        "1 waiting for you",
        "1 more need someone with a higher approval limit",
        "1",
        "Waiting for you",
        "2",
        "Waiting in total",
        "Waiting",
        "An AI agent asks a person: Waive fees · QAR 300",
        "Asks to waive the late check-out fee for room 2105",
        "QAR 300",
        "Each one is in this chat as its own card: approve or reject it there.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "Open the app"
      ]
    },
    "refused": [
      "Al Thuraya",
      "AL THURAYA AI WORKFORCE · AN AI AGENT ASKS A PERSON",
      "Waive fees · QAR 300",
      "During a conversation with a guest",
      "Waiting",
      "You can't approve this one: Fatima Al-Mansoori doesn't have the “Approve and reject” permission (Operate). An administrator can grant a role that includes it in Access management.",
      "Layla",
      "**Layla** · Guest Concierge Agent · Guest Services",
      "Asks to waive the late check-out fee for room 2105",
      "Why it asks: The guest's flight leaves at HH:MM",
      "Amount",
      "QAR 300",
      "Permission",
      "Waive fees: Denied",
      "Asked at",
      "HH:MM",
      "AR-XXXXXX · Al Thuraya AI Workforce · decisions are checked against your role in Access management and audited",
      "Refresh",
      "Open in the app"
    ],
    "decided": [
      "Al Thuraya",
      "AL THURAYA AI WORKFORCE · AN AI AGENT ASKS A PERSON",
      "Waive fees · QAR 300",
      "During a conversation with a guest",
      "Approved",
      "Layla",
      "**Layla** · Guest Concierge Agent · Guest Services",
      "Asks to waive the late check-out fee for room 2105",
      "Why it asks: The guest's flight leaves at HH:MM",
      "Amount",
      "QAR 300",
      "Permission",
      "Waive fees: Denied",
      "Asked at",
      "HH:MM",
      "✓ **Approved by Mariam Al-Sulaiti** · HH:MM · in Microsoft Teams",
      "“Fine for a Platinum guest”",
      "AR-XXXXXX · Al Thuraya AI Workforce · decisions are checked against your role in Access management and audited",
      "Open in the app"
    ],
    "again": [
      "Al Thuraya",
      "AL THURAYA AI WORKFORCE · AN AI AGENT ASKS A PERSON",
      "Waive fees · QAR 300",
      "During a conversation with a guest",
      "Approved",
      "Already decided: nothing changed.",
      "Layla",
      "**Layla** · Guest Concierge Agent · Guest Services",
      "Asks to waive the late check-out fee for room 2105",
      "Why it asks: The guest's flight leaves at HH:MM",
      "Amount",
      "QAR 300",
      "Permission",
      "Waive fees: Denied",
      "Asked at",
      "HH:MM",
      "✓ **Approved by Mariam Al-Sulaiti** · HH:MM · in Microsoft Teams",
      "“Fine for a Platinum guest”",
      "AR-XXXXXX · Al Thuraya AI Workforce · decisions are checked against your role in Access management and audited",
      "Open in the app"
    ],
    "listOne": {
      "summary": "1 approval waiting for you",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · APPROVALS",
        "1 waiting for you",
        "1",
        "Waiting for you",
        "1",
        "Waiting in total",
        "Waiting",
        "An AI agent asks a person: Waive fees · QAR 6,000",
        "Asks to waive the event room hire for the Al-Kuwari wedding",
        "QAR 6,000",
        "Each one is in this chat as its own card: approve or reject it there.",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
        "Open the app"
      ]
    },
    "gone": {
      "summary": "Closed: Waive fees · QAR 6,000",
      "card": [
        "Al Thuraya",
        "AL THURAYA AI WORKFORCE · AN AI AGENT ASKS A PERSON",
        "Waive fees · QAR 6,000",
        "Closed",
        "No longer in the app: it was decided or closed elsewhere",
        "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts"
      ]
    }
  },
  "outcome": {
    "done": {
      "summary": "Reem: done, the Deluxe King rate tonight is now QAR 1,150",
      "card": [
        "Reem",
        "Reem",
        "Front Office Agent · Front Office & Reservations",
        "AI AGENT · AL THURAYA AI WORKFORCE",
        "Done: Mariam approved it in Teams (“Fine”). **Deluxe King** tonight is now **QAR 1,150** per night (was QAR 1,000). I've emailed you the confirmation, with Khalid in copy.",
        "Rate changed · approved by Mariam Al-Sulaiti in Teams",
        "Room type",
        "Deluxe King",
        "Nights",
        "tonight",
        "Rate",
        "QAR 1,000 → QAR 1,150",
        "Approved by",
        "Mariam Al-Sulaiti in Teams · HH:MM",
        "Confirmation",
        "Emailed to Fatima Al-Mansoori, copy to Khalid Al-Sada",
        "Mission",
        "WF-RATE01",
        "AI agent · acts only within the permissions set in Access management · Al Thuraya Grand Hotel & Resorts",
        "Open the mission"
      ]
    },
    "rejected": {
      "summary": "Reem: Mariam rejected QAR 1,150",
      "card": [
        "Reem",
        "Reem",
        "Front Office Agent · Front Office & Reservations",
        "AI AGENT · AL THURAYA AI WORKFORCE",
        "Mariam didn't approve QAR 1,150 in the app, so the Deluxe King rate tonight stays at **QAR 1,000**. I can still go to **QAR 1,100** myself, within my 10% limit, or ask Mariam again with a smaller change.",
        "Rejected by Mariam Al-Sulaiti in the app",
        "Asked",
        "QAR 1,000 → QAR 1,150",
        "Decision",
        "Rejected by Mariam Al-Sulaiti · HH:MM",
        "Stays at",
        "QAR 1,000",
        "Mission",
        "WF-RATE01",
        "AI agent · acts only within the permissions set in Access management · Al Thuraya Grand Hotel & Resorts",
        "Change it to QAR 1,100",
        "Open the mission"
      ]
    }
  },
  "test": {
    "summary": "Microsoft Teams is connected",
    "card": [
      "Al Thuraya",
      "AL THURAYA AI WORKFORCE · TEST MESSAGE",
      "Microsoft Teams is connected",
      "Sent from Al Thuraya AI Workforce at HH:MM",
      "Connected",
      "Layla",
      "**Layla** · Guest Concierge Agent · Guest Services",
      "Approvals, alerts and the AI workforce's answers arrive here.",
      "Sent by",
      "Zahir Admin",
      "Bot",
      "bot-althuraya-workforce · Azure Bot Service",
      "Identity",
      "The app's managed identity: no password or secret",
      "People with the app",
      "4",
      "Teams with the app",
      "1",
      "Al Thuraya AI Workforce · Al Thuraya Grand Hotel & Resorts",
      "Open the app"
    ]
  },
  "cards": {
    "canDecide": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Waiting for you",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "Add a comment (optional)",
      "WF-1A2B3C · QNBN AI Workforce · decisions are checked against your role in Access management and audited",
      "Refresh",
      "Approve",
      "Reject",
      "Open the mission",
      "Open the CRM case"
    ],
    "waiting": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Waiting",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "Purchase orders are approved by Khalid Al-Sada: the people nominated in Access management › Approvers.",
      "WF-1A2B3C · QNBN AI Workforce · decisions are checked against your role in Access management and audited",
      "Open the mission",
      "Open the CRM case"
    ],
    "practice": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Waiting for you",
      "You can't approve this one: no",
      "Already decided: nothing changed.",
      "Practice run: the autopilot's background mission. Deciding here is real for the mission, nothing leaves the app.",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "Add a comment (optional)",
      "WF-1A2B3C · QNBN AI Workforce · decisions are checked against your role in Access management and audited",
      "Approve",
      "Reject"
    ],
    "approved": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Approved",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "✓ **Approved by Mariam Al-Sulaiti** · HH:MM · in Microsoft Teams",
      "“Go ahead”",
      "WF-1A2B3C · QNBN AI Workforce · decisions are checked against your role in Access management and audited",
      "Open the mission",
      "Open the CRM case"
    ],
    "rejected": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Rejected",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "✗ **Rejected by Hamad** · HH:MM · on the phone",
      "WF-1A2B3C · QNBN AI Workforce · decisions are checked against your role in Access management and audited",
      "Open the mission",
      "Open the CRM case"
    ],
    "closed": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "No longer waiting",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "• **No longer waiting** · HH:MM",
      "The mission ended",
      "WF-1A2B3C · QNBN AI Workforce · decisions are checked against your role in Access management and audited",
      "Open in the app",
      "Open the CRM case"
    ],
    "cancelled": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Cancelled",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "• **Cancelled**",
      "WF-1A2B3C · QNBN AI Workforce · decisions are checked against your role in Access management and audited",
      "Open the mission",
      "Open the CRM case"
    ],
    "viaElsewhere": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Approved",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "✓ **Approved by Ops** · HH:MM · by email",
      "WF-1A2B3C · QNBN AI Workforce · decisions are checked against your role in Access management and audited",
      "Open the mission",
      "Open the CRM case",
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Approved",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "✓ **Approved by Rules** · HH:MM · by policy",
      "WF-1A2B3C · QNBN AI Workforce · decisions are checked against your role in Access management and audited",
      "Open the mission",
      "Open the CRM case",
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Approved",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "✓ **Approved by Lina** · HH:MM · in the app",
      "WF-1A2B3C · QNBN AI Workforce · decisions are checked against your role in Access management and audited",
      "Open the mission",
      "Open the CRM case"
    ],
    "task": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Waiting for you",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "What should the team know? (optional)",
      "AR-XXXXXX · QNBN AI Workforce · tasks are checked against your role in Access management and audited",
      "Done",
      "Can't do it",
      "Open the mission",
      "Open the CRM case"
    ],
    "taskDone": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Done",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "✓ **Done by Hamad** · HH:MM · in Microsoft Teams",
      "AR-XXXXXX · QNBN AI Workforce · tasks are checked against your role in Access management and audited",
      "Open the mission",
      "Open the CRM case"
    ],
    "taskNotDone": [
      "QNBN AI WORKFORCE · PURCHASE ORDER APPROVAL",
      "PO-2026-00012 · QAR 650",
      "Luxury airport drop-off · WF-1A2B3C",
      "Not done",
      "**Amira** · Finance Agent · Finance",
      "Asks you to approve a purchase order to Pearl Luxury Limousines",
      "Karim booked the car by phone; the guest is waiting for confirmation",
      "Amount",
      "QAR 650 · Pearl Luxury Limousines (V-2041) · Net 30",
      "Guest",
      "Mr. Kenji Tanaka · Platinum",
      "Checks",
      "✓ **Approved supplier** · Pearl Luxury Limousines · V-2041",
      "✗ **Budget GS-410** · QAR 120 left this month",
      "? **Contract** · Not found",
      "**Why:** Confirmed transfer at the contracted rate",
      "**Risk flags:** Over budget · New partner",
      "**At stake:** the guest's 3 night stay, QAR 6,000",
      "✗ **Not done by Hamad** · HH:MM · in the app",
      "AR-XXXXXX · QNBN AI Workforce · tasks are checked against your role in Access management and audited",
      "Open the mission",
      "Open the CRM case"
    ]
  }
};

const GROUPS = ["messages.teams.welcome", "messages.teams.approval-card", "messages.teams.approvals", "messages.teams.commands", "messages.teams.agents", "messages.teams.rates", "messages.teams.test"];

test("Admin › Messages: Teams' cards, read by Global Administrators only, with an example for every placeholder", () => {
  const groups = settings.view({ admin: true }).groups.filter((g) => GROUPS.includes(g.id));
  assert.deepEqual(groups.map((g) => g.id).sort(), [...GROUPS].sort());
  assert.ok(groups.every((g) => g.area === "Messages" && g.apply === "live"));
  assert.equal(settings.view({ admin: false }).groups.some((g) => GROUPS.includes(g.id)), false, "only the server and Global Administrators read the wording");
  for (const g of groups) for (const f of g.fields) for (const p of f.placeholders) assert.ok(f.sample[p] != null && f.placeholderHelp[p], `${g.id}.${f.key}: an example and an explanation for {{${p}}}`);
});

test("until an administrator saves, every Teams card says exactly what the code always wrote", async () => {
  assert.deepEqual(await everything(), EXPECTED);
});

test("the answer and job cards say what the code always wrote", () => {
  const result = { answer: "The lobby is busy [1].", citations: [{ id: 1, system: "Microsoft Fabric", title: "Lobby footfall", source: "lobby" }], model: "gpt-5.4", ms: 3240 };
  assert.deepEqual(answerReply(CTX, "How busy is the lobby?", result), {
    content: answerCard(CTX, { question: "How busy is the lobby?", answer: result.answer, citations: result.citations, footer: "Ask QNBN · gpt-5.4 · 3.2 s · 1 source · read-only", links: [["Open the app", "https://console.example.test/"]] }),
    summary: "The lobby is busy .",
  });
  assert.equal(answerReply(CTX, "Q", { ...result, citations: [], model: null }).content.body.at(-1).text, "Ask QNBN · AI · 3.2 s · 0 sources · read-only");
  const w = { id: "WF-1A2B3C", label: "Guest request", title: "Guest request for room 2105", lead: "operations", statusText: "Housekeeping is on the way", assigned: { priority: "high" } };
  assert.deepEqual(jobReply(CTX, { w, identity: { name: "Hamad Al-Kuwari" }, instruction: "the air conditioning in room 2105 is blowing warm air" }), {
    content: replyCard(CTX, { kicker: "Job assigned", title: w.title, status: "Started", tone: "Good", text: "Yousef leads it now: Housekeeping is on the way.", facts: [["Mission", "WF-1A2B3C · Guest request"], ["Assigned by", "Hamad Al-Kuwari"], ["Priority", "high"], ["Your words", "the air conditioning in room 2105 is blowing warm air"]], links: [["Open the mission", "https://console.example.test/?mission=WF-1A2B3C"]] }),
    summary: "Assigned: Guest request for room 2105",
  });
  const refused = Object.assign(new Error("Hamad may not start missions"), { status: 403 });
  assert.deepEqual(jobReply(CTX, { error: refused }), { content: replyCard(CTX, { kicker: "Assign a job", title: "Not permitted", status: "Access management", tone: "Warning", text: refused.message }), summary: "The job could not start" });
  const rules = Object.assign(new Error("Yousef takes jobs from 07:00"), { status: 409, jobRule: "hours" });
  assert.deepEqual(jobReply(CTX, { error: rules }), { content: replyCard(CTX, { kicker: "Assign a job", title: "The job could not start", status: "Job rules", tone: "Warning", text: rules.message }), summary: "The job could not start" });
});

test("a saved template reaches the next card; back to the defaults, the code's words return", async () => {
  await settings.save("messages.teams.welcome", { title: "Ahlan, {{name}}", agentsLine: "Ask {{example}} anything.", roster: "On duty" }, { name: "Admin" });
  const hello = await welcome(MARIAM);
  assert.equal(hello.card[2], "Ahlan, Mariam");
  assert.ok(hello.card.includes("Ask Layla anything.") && hello.card.includes("On duty"), hello.card.join(" / "));
  await settings.save("messages.teams.approval-card", { approve: "Yes", footer: "{{ref}} · audited", why: "Reason" });
  const card = cardSays(approvalCard(CTX, MODEL, { canDecide: true }));
  assert.ok(card.includes("Yes") && card.includes("WF-1A2B3C · audited") && card.includes("**Reason:** Confirmed transfer at the contracted rate"), card.join(" / "));
  await settings.save("messages.teams.approvals", { goneTitle: "Gone", goneText: "Closed elsewhere." });
  assert.deepEqual((await button(MARIAM, "refresh", { ref: "request:AR-0000AA" })).slice(2, 4), ["Gone", "Closed elsewhere."]);
  await settings.save("messages.teams.commands", { cantSee: "No access to {{what}}", theOperation: "the network", refusedSummary: "Refused: {{what}}" });
  const status = await ask(OMAR, "status");
  assert.equal(status.card[2], "No access to the network");
  assert.equal(status.summary, "Refused: the network");
  await settings.save("messages.teams.agents", { onItAgent: "{{agent}} will answer" });
  const mark = requests.length;
  assert.equal((await button(FATIMA, "agent", { agent: "concierge" }))[2], "Layla will answer");
  await sent(mark, toChat(FATIMA), "the agent's hello");
  await ask(FATIMA, "back to the assistant");
  await settings.save("messages.teams.rates", { approverWho: "The manager", inApp: "in the console" });
  const rejected = await outcome("rejected", { by: null, via: "app", comment: null, clock: null });
  assert.ok(rejected.card.includes("The manager didn't approve QAR 1,150 in the console, so the Deluxe King rate tonight stays at **QAR 1,000**. I can still go to **QAR 1,100** myself, within my 10% limit, or ask The manager again with a smaller change."), rejected.card.join(" / "));
  await settings.save("messages.teams.test", { title: "Teams works" });
  const from = requests.length;
  await teams.sendTest({ by: "Zahir Admin" });
  const test = said(await sent(from, toChat(MARIAM), "test message"));
  assert.equal(test.summary, "Teams works");

  for (const id of GROUPS) await settings.reset(id);
  assert.deepEqual(await everything(), EXPECTED);
});

test("a template may use only its card's placeholders, and keeps what the card needs", async () => {
  await assert.rejects(settings.save("messages.teams.welcome", { title: "Hi {{team}}" }), /Title: unknown placeholder \{\{team\}\}/);
  await assert.rejects(settings.save("messages.teams.approval-card", { approve: "{{name}}" }), /Button: approve: unknown placeholder \{\{name\}\}/);
  await assert.rejects(settings.save("messages.teams.approvals", { goneTitle: "  " }), /No longer in the app: title: required/);
  await assert.rejects(settings.save("messages.teams.rates", { doneSummary: "{{agent}}: {{guest}}" }), /unknown placeholder \{\{guest\}\}/);
  assert.equal(settings.view({ admin: true }).groups.filter((g) => GROUPS.includes(g.id)).some((g) => g.changed.length), false, "nothing of a refused save is kept");
});