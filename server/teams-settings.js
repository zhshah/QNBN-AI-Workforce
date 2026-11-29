import { savedValuesSync, settings } from "./settings.js";
import { APPROVAL_DETAILS } from "./teams-cards.js";

/**
 * Admin › Microsoft Teams: the bot the app talks to Teams with, the Teams app people add, where approval cards go and
 * which AI agents people chat with in Teams, set by a Global Administrator in the app (no code change, no redeployment).
 * The bot's defaults are the deployment's own (TEAMS_BOT_ID or the app's AZURE_CLIENT_ID, TEAMS_TENANT_ID, TEAMS_BOT_NAME,
 * TEAMS_BOT_RESOURCE_ID); a bot that signs in as an app registration needs its secret (TEAMS_BOT_SECRET), set write-only in
 * Admin and kept in Key Vault (server/secrets.js) or the deployment's, never in these settings. server/config.js calls applyTeamsSettings once it has built `config`: the groups are
 * defined then, the saved bot goes into `config.teams`, and again the moment it is saved. The Teams service reads
 * `config.teams` and these groups whenever it works, so every change applies at once.
 */

const AREA = "Microsoft Teams";
export const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const BOT_RESOURCE = /^\/subscriptions\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/resourceGroups\/[\w.()-]{1,90}\/providers\/Microsoft\.BotService\/botServices\/[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/i;
const BOT_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{1,63}$/;
// A team (its Microsoft 365 group's ID, from "Get link to team", or its 19:…@thread ID) and a channel (19:…@thread).
export const TEAM_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|19:[^\s@/]+@thread\.[a-z0-9]+)$/i;
export const CHANNEL_ID = /^19:[^\s@/]+@thread\.[a-z0-9]+$/i;
const HTTPS = /^https:\/\/[^\s/?#]+\.[^\s/?#]+(\/\S*)?$/i;
const AGENT_KEY = /^[a-z0-9_-]{1,32}$/;

export const AUTH = [
  { value: "managed-identity", label: "The app's managed identity (no secret)" },
  { value: "app-registration", label: "A single-tenant app registration (its secret, TEAMS_BOT_SECRET, is set on the bot's card and kept in Key Vault)" },
];
const DETAIL_LABEL = {
  agent: "The AI agent and what it asks",
  facts: "The facts (amount, partner, guest, policy…)",
  checks: "The checks",
  why: "Why",
  risks: "Risk flags",
  value: "Value at stake",
  comment: "A comment box",
  links: "Links to the mission and the CRM case",
};
export const DETAILS = APPROVAL_DETAILS.map((value) => ({ value, label: DETAIL_LABEL[value] }));

export let teamsBot = null;
export let teamsApp = null;
export let teamsApprovals = null;
export let teamsAgents = null;
let deployed = null;

/** Whether people may chat with this AI agent in Teams now. */
export function agentInTeams(key) {
  const a = teamsAgents.get();
  return a.enabled && (a.who === "all" || a.agents.includes(key));
}

/** What the deployment set for the bot (before anything saved in Admin). */
export const deployedBot = () => deployed;

/** The bot's values as `config.teams` takes them, each checked as Admin checks it (else the deployment's). */
function checked(values) {
  const v = { ...deployed, ...values };
  const ok = (key, test) => (v[key] === deployed[key] || v[key] === "" || (typeof v[key] === "string" && test.test(v[key])) ? v[key] : deployed[key]);
  return { appId: ok("appId", GUID), auth: AUTH.some((a) => a.value === v.auth) ? v.auth : deployed.auth, tenantId: ok("tenantId", GUID), botName: ok("botName", BOT_NAME), resourceId: ok("resourceId", BOT_RESOURCE) };
}

function put(config, v) {
  Object.assign(config.teams, { botId: String(v.appId ?? "").trim().toLowerCase(), auth: v.auth, tenantId: String(v.tenantId ?? "").trim().toLowerCase(), botName: v.botName, resourceId: v.resourceId });
}

/** Errors for the fields an administrator changed that are not in their form (the deployment's own values stand). */
const formErrors = (values, rules) => rules.filter(([key, pattern]) => values[key] !== deployed[key] && values[key] !== "" && !pattern.test(values[key])).map(([, , message]) => message);

function define(config) {
  const env = process.env;
  const appClient = String(env.AZURE_CLIENT_ID ?? "").trim().toLowerCase();
  const secret = Boolean(env.TEAMS_BOT_SECRET?.trim());
  deployed = Object.freeze({
    appId: config.teams.botId,
    auth: secret && config.teams.botId && config.teams.botId !== appClient ? "app-registration" : "managed-identity",
    tenantId: config.teams.tenantId,
    botName: config.teams.botName,
    resourceId: env.TEAMS_BOT_RESOURCE_ID?.trim() ?? "",
  });
  const group = (g) => settings.define({ area: AREA, tab: "card", read: "admin", apply: "live", ...g });

  teamsBot = group({
    id: "teams.bot",
    title: "The bot",
    description: "The Azure Bot that brings the app to Microsoft Teams, and how it signs in. The defaults are the deployment's. Another bot means another Teams app: download the new package below and people add it again.",
    fields: [
      { key: "appId", label: "Bot app ID", type: "text", max: 36, placeholder: "00000000-0000-0000-0000-000000000000", help: "The Azure Bot's Microsoft App ID (Azure Bot › Configuration). Running as the app's managed identity, it is that identity's client ID. Empty: Teams is off.", default: deployed.appId },
      { key: "auth", label: "How the bot signs in", type: "select", options: AUTH, help: "As the Azure Bot's type says: User-assigned managed identity, or Single tenant. A managed identity other than the app's own must be assigned to the container app too.", default: deployed.auth },
      { key: "tenantId", label: "Microsoft Entra tenant", type: "text", max: 36, placeholder: "00000000-0000-0000-0000-000000000000", help: "The organisation the bot belongs to: messages from any other organisation are ignored, and an app registration signs in here.", default: deployed.tenantId },
      { key: "botName", label: "Azure Bot name", type: "text", max: 64, help: "The Azure Bot resource's name, as the Teams page and the test card show it.", default: deployed.botName },
      { key: "resourceId", label: "Azure Bot resource ID", type: "text", max: 300, placeholder: "/subscriptions/…/resourceGroups/…/providers/Microsoft.BotService/botServices/…", help: "Azure Bot › Properties › Resource ID. Check the bot reads its messaging endpoint, app ID and Teams channel with the app's identity: Reader on the bot is enough, and Contributor lets the app fix the endpoint.", default: deployed.resourceId },
    ],
    validate: (v) => {
      const errors = formErrors(v, [
        ["appId", GUID, "Bot app ID: a GUID, e.g. 00000000-0000-0000-0000-000000000000"],
        ["tenantId", GUID, "Microsoft Entra tenant: its ID, a GUID"],
        ["botName", BOT_NAME, "Azure Bot name: 2 to 64 letters, digits, dots, dashes and underscores"],
        ["resourceId", BOT_RESOURCE, "Azure Bot resource ID: /subscriptions/<id>/resourceGroups/<group>/providers/Microsoft.BotService/botServices/<name>"],
      ]);
      if (v.auth === "app-registration" && (!v.appId || !v.tenantId)) errors.push("An app registration needs the bot app ID and the tenant it belongs to");
      return errors;
    },
  });

  teamsApp = group({
    id: "teams.app",
    title: "The Teams app",
    description: "The app people add in Microsoft Teams. Its name and colours come from Admin › Branding, its bot and address from the app's settings. Any change makes a new version of the package: upload it again in the Teams admin center.",
    fields: [
      { key: "icon", label: "App icon", type: "select", options: [{ value: "emblem", label: "The organisation's emblem, in its brand colours" }, { value: "crest", label: "The AI workforce's crest, in the theme's colours" }], help: "Teams shows it in the app bar, the apps list and on every message: a 192 × 192 colour icon and a 32 × 32 white outline, both made by the app.", default: "emblem" },
      { key: "shortDescription", label: "Short description", type: "text", max: 80, placeholder: "Empty: made from the branding", help: "Under the app's name in Teams (at most 80 characters).", default: "" },
      { key: "fullDescription", label: "Full description", type: "text", multiline: true, max: 4000, placeholder: "Empty: made from the branding", help: "The app's page in Teams and in the Teams admin center.", default: "" },
      { key: "privacyUrl", label: "Privacy statement", type: "text", max: 300, placeholder: "Empty: the app's own address", help: "An https:// address the app's page links to.", default: "" },
      { key: "termsUrl", label: "Terms of use", type: "text", max: 300, placeholder: "Empty: the app's own address", help: "An https:// address the app's page links to.", default: "" },
    ],
    validate: (v) =>
      [
        ["privacyUrl", "Privacy statement"],
        ["termsUrl", "Terms of use"],
      ]
        .filter(([key]) => v[key] && !HTTPS.test(v[key]))
        .map(([, label]) => `${label}: an https:// address`),
  });

  teamsApprovals = group({
    id: "teams.approvals",
    title: "Approvals in Teams",
    description: "Where approval cards go, what happens when nobody who may decide can be reached in Teams, reminders and what the card shows. Who may decide stays with Access management (their role and approval limit, and the designated approvers): whoever presses Approve or Reject is checked, wherever the card is.",
    fields: [
      {
        key: "deliver",
        label: "Approval cards go to",
        type: "select",
        options: [
          { value: "personal", label: "Each approver's own chat with the app" },
          { value: "channel", label: "A team channel" },
          { value: "both", label: "Both" },
        ],
        help: "In a channel everyone in it sees the card; only the people whose role allows it can decide.",
        default: "personal",
      },
      { key: "team", label: "Team", type: "text", max: 120, placeholder: "The team's ID, e.g. 0e6b… or 19:…@thread.tacv2", help: "Teams › the team › Get link to team: the groupId in the link (or its 19:… ID). The app must be added to the team.", default: "" },
      { key: "channel", label: "Channel", type: "text", max: 160, placeholder: "19:…@thread.tacv2 (empty: General)", help: "The channel › Get link to channel: the 19:…@thread.tacv2 part of the link. Empty: the team's General channel.", default: "" },
      {
        key: "unreachable",
        label: "When nobody who may decide can be reached in Teams",
        type: "select",
        options: [
          { value: "wait", label: "It waits in the app" },
          { value: "email", label: "Email the approvers a link to decide in the app" },
        ],
        help: "The designated approvers (Access management › Approvers), else the people whose role may approve it. Human in the loop may page them as well.",
        default: "wait",
      },
      { key: "remindAfter", label: "Remind after", type: "number", integer: true, min: 0, max: 1440, unit: "minutes", help: "A new copy of the card while it still waits, to whoever got it. 0: no reminders. Human in the loop reminds about the AI agents' requests it escalates.", default: 0 },
      { key: "reminders", label: "Reminders at most", type: "number", integer: true, min: 1, max: 5, default: 1 },
      { key: "details", label: "The card shows", type: "tags", options: DETAILS, help: "The title, the amount, the decision and the buttons always show.", default: DETAILS.map((d) => d.value) },
    ],
    validate: (v) => {
      const errors = [];
      if (v.deliver !== "personal" && !v.team) errors.push("Team: the team the approval cards go to (or send them to each approver's own chat)");
      if (v.team && !TEAM_ID.test(v.team)) errors.push("Team: the groupId from the team's link, or its 19:…@thread.tacv2 ID");
      if (v.channel && !CHANNEL_ID.test(v.channel)) errors.push("Channel: the 19:…@thread.tacv2 ID from the channel's link");
      return errors;
    },
  });

  teamsAgents = group({
    id: "teams.agents",
    title: "AI agents in Teams",
    description: "Whether people chat with the AI agents by name in Teams (and in Microsoft 365 Copilot Chat), and with which. What an agent may do in a chat stays with Access management, for the person and for the agent.",
    fields: [
      { key: "enabled", label: "People chat with the AI agents in Teams", type: "toggle", help: "Off: commands, approvals and the assistant's answers only.", default: true },
      {
        key: "who",
        label: "Which agents",
        type: "select",
        options: [
          { value: "all", label: "Every AI agent" },
          { value: "chosen", label: "Only the agents chosen below" },
        ],
        default: "all",
      },
      { key: "agents", label: "The agents people can chat with", type: "tags", max: 40, placeholder: "An agent's key, e.g. concierge", help: "An agent not chosen answers that it doesn't chat in Teams.", default: [] },
    ],
    validate: (v) => {
      const errors = [];
      const wrong = v.agents.filter((k) => !AGENT_KEY.test(k));
      if (wrong.length) errors.push(`The agents people can chat with: ${wrong.slice(0, 3).join(", ")} is not an agent's key`);
      if (v.enabled && v.who === "chosen" && !v.agents.length) errors.push("Which agents: choose at least one, or every AI agent");
      return errors;
    },
  });
}

/**
 * Defines Admin › Microsoft Teams (the bot's defaults are the deployment's, in `config`) and puts the saved bot into
 * `config.teams`: as the app starts, and again whenever it is saved.
 */
export function applyTeamsSettings(config) {
  if (!teamsBot) {
    define(config);
    settings.on("change", ({ id, values }) => {
      if (id === "teams.bot") put(config, checked(values));
    });
  }
  put(config, checked(savedValuesSync("teams.bot")));
  return config.teams;
}
