import { EventEmitter } from "node:events";
import { savedValuesSync, settings } from "./settings.js";

/**
 * Admin's platform settings, set in the app instead of the deployment: the AI services (the text model, the embeddings
 * model, Azure AI Search, Document Intelligence), the avatar's look, the Designer's Azure SQL database, Azure Maps, the
 * organisation's time zone, approvals and notifications, and who may sign in from Copilot and MCP clients. Each group's
 * defaults are what the deployment set (its environment settings): nothing changes until a Global Administrator saves.
 *
 * A saved value replaces the deployment's in `config` as the app starts, before any service reads it, and again the
 * moment it is saved. Three groups apply when the app restarts ("restart"): the search index is set up, the embeddings
 * fill it and the database is connected as the app starts (server/platform-restart.js restarts the hosted app once no
 * call is in progress). server/config.js hands `config` in, last, while it is still loading: never import it here.
 */

const env = process.env;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>()",;:]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
// The app sends its identity's tokens to these addresses: Azure's own hosts only.
const AI_URL = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.(cognitiveservices\.azure\.com|openai\.azure\.com|services\.ai\.azure\.com)\/?$/i;
const SEARCH_URL = /^https:\/\/[a-z0-9][a-z0-9-]{0,59}\.search\.windows\.net\/?$/i;
const SQL_HOST = /^[a-z0-9][a-z0-9-]{0,62}\.database\.windows\.net$/i;
const SQL_DATABASE = /^[A-Za-z0-9_][A-Za-z0-9 _.-]{0,127}$/;
const DEPLOYMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// Azure AI Search index names: lower-case letters, digits and dashes, starting and ending with a letter or digit.
const INDEX = /^[a-z0-9]([a-z0-9-]{0,126}[a-z0-9])?$/;
const API_VERSION = /^\d{4}-\d{2}-\d{2}(-preview)?$/;
const CHARACTER = /^[a-z][a-z0-9-]{1,39}$/;
const STYLE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const COLOUR = /^#[0-9A-Fa-f]{8}$/;
const AUDIENCE = /^(api:\/\/[^\s,]{1,200}|https:\/\/[^\s,]{1,200}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const SCOPE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const RESTART_GROUPS = ["platform.embeddings", "platform.search", "platform.sql"];

const trimSlash = (url) => String(url ?? "").trim().replace(/\/+$/, "");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const lower = (list) => [...new Set(list.map((t) => t.trim().toLowerCase()).filter(Boolean))];
const optionValues = (field) => (field.options ?? []).map((o) => (typeof o === "object" ? o.value : o));
const matches = (pattern) => (value) => pattern.test(value);
const matchesOrEmpty = (pattern) => (value) => value === "" || pattern.test(value);
const each = (pattern) => (list) => list.every((item) => pattern.test(item));

/** The UTC offset of a time zone at a moment, in minutes. */
function offsetMinutes(zone, at) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
  const m = /GMT([+-])(\d{1,2})(?::?(\d{2}))?/.exec(name);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
}

/**
 * The time zones the platform can run on: UTC+3 all year. Its days, schedules and the Fabric reports' KQL functions are
 * worked out on UTC+3 (no daylight saving) across the server, so another offset would put the clock and the days apart.
 */
export const TIME_ZONES = (() => {
  const year = new Date().getUTCFullYear();
  const moments = [new Date(Date.UTC(year, 0, 15)), new Date(Date.UTC(year, 6, 15))];
  let zones = [];
  try {
    zones = Intl.supportedValuesOf("timeZone").filter((zone) => moments.every((at) => offsetMinutes(zone, at) === 180));
  } catch {
    zones = [];
  }
  return [...new Set(["Asia/Qatar", ...zones])].sort();
})();
const zoneLabel = (zone) => `${zone.split("/").at(-1).replace(/_/g, " ")} · ${zone}`;

/** A number field whose range takes in the deployment's own value (a default is always a valid value). */
function numberField(key, label, help, value, { min, max, unit, fallback }) {
  const deployed = Number.isFinite(value) ? value : fallback;
  return { key, label, help, type: "number", integer: Number.isInteger(deployed), min: Math.min(min, deployed), max: Math.max(max, deployed), unit, default: deployed };
}

/** Whether a value is one the field takes (for values read straight from the file, or sent for a check). */
function fits(f, v) {
  if (f.type === "toggle") return typeof v === "boolean";
  if (f.type === "select") return optionValues(f).includes(v);
  if (f.type === "number") return Number.isFinite(v) && (!f.integer || Number.isInteger(v)) && v >= f.min && v <= f.max;
  if (f.type === "tags") return Array.isArray(v) && v.length <= (f.max ?? 60) && v.every((t) => typeof t === "string" && t.length <= (f.itemMax ?? 80));
  return typeof v === "string" && v.length <= (f.max ?? 200);
}

/** A value as the form sends it, in the field's own shape (a check uses what is typed, before it is saved). */
function shaped(f, v) {
  if (f.type === "toggle") return v === true;
  if (f.type === "number") return typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  if (f.type === "tags") return Array.isArray(v) ? [...new Set(v.map((t) => String(t ?? "").trim()).filter(Boolean))] : v;
  if (f.type === "text") return String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, f.max ?? 200);
  return v;
}

const changed = new EventEmitter();
const GROUPS = new Map();
// What each group put into `config`: as the app started (a restart group keeps it until the next start), and since.
const startedWith = new Map();
const applied = new Map();
// Other modules' groups that apply as the app starts: what they started with, and what they would start with now.
const TRACKED = new Map();
let target = null;
let roleLookup = null;

/**
 * A settings group another module takes as the app starts (apply "restart"): `started` its values then, `now()` the
 * values it would start with now. Admin lists it with the settings that wait for a restart, and Restart now applies it.
 */
export const trackRestart = (id, started, now) => void TRACKED.set(id, { started, now });

/**
 * How Access management names a role (server/routes/platform-config.js sets it: access.js loads after this module):
 * (value) → { id, name, readOnly } or null. Until then a role is taken as written.
 */
export const useRoleLookup = (lookup) => void (roleLookup = lookup);
const roleOf = (value) => (value && roleLookup ? roleLookup(value) : null);

/**
 * One group. `rules` check the form of what an administrator enters ({ key: [test, help] }; the deployment's own values
 * stand as they are, whatever their form); `cross` checks the fields together; `apply` puts the values into `config`.
 */
function group(id, { title, area, tab = null, description, fields, rules = {}, cross = () => [], apply, restart = false }) {
  const defaults = Object.fromEntries(fields.map((f) => [f.key, f.default]));
  const formErrors = (values) =>
    Object.entries(rules)
      .filter(([key, [ok]]) => !same(values[key], defaults[key]) && !ok(values[key]))
      .map(([key, [, help]]) => `${fields.find((f) => f.key === key).label}: ${help}`);
  const validate = (values) => {
    const errors = formErrors(values);
    return errors.length ? errors : cross(values, defaults);
  };
  const accessor = settings.define({ id, title, area, tab, description, read: "admin", apply: restart ? "restart" : "live", fields, validate });
  GROUPS.set(id, { id, title, area, rules, defaults, apply, restart, formErrors, accessor });
  return accessor;
}

/** A group's values as `config` takes them, each checked as Admin checks it (else the deployment's): a damaged file puts nothing odd into `config`. */
function checkedValues(id, values) {
  const { rules, defaults } = GROUPS.get(id);
  const checked = { ...defaults };
  for (const f of settings.group(id).fields) {
    const v = values?.[f.key];
    if (v === undefined || !fits(f, v)) continue;
    if (same(v, defaults[f.key]) || !rules[f.key] || rules[f.key][0](v)) checked[f.key] = v;
  }
  return checked;
}

const show = (v) => (typeof v === "boolean" ? (v ? "on" : "off") : Array.isArray(v) ? v.join(", ") || "none" : String(v ?? "") || "empty");

/** Microsoft Entra ID sign-in for Copilot and MCP clients as `config.copilot` sets it: who may sign in, for which audiences, and whether it is on. */
export function signInState(c) {
  const audiences = [...new Set([...(c.entraClientId ? [c.entraClientId, `api://${c.entraClientId}`] : []), ...c.entraAudiences])];
  // The organisations whose people may sign in, else the app's own tenant only.
  const tenants = c.entraAllowedTenants.length ? c.entraAllowedTenants : c.entraTenantId ? [c.entraTenantId] : [];
  return { on: Boolean(tenants.length && audiences.length), tenants, home: c.homeTenantId, audiences };
}

/** Everything server/routes/platform-config.js needs: a check's values, the restarts that wait, live changes, full control. */
export const platform = {
  /**
   * The values a check uses: the group's own, with what the form sends on top, each in its field's shape. Refused (400)
   * when a value is not in the form Admin takes: a check sends the app's tokens only where a saved value could go.
   */
  draft(id, input = {}) {
    const def = GROUPS.get(id);
    if (!def) throw Object.assign(new Error("No such settings"), { status: 404 });
    const values = def.accessor.get();
    const errors = [];
    for (const f of settings.group(id).fields) {
      if (!input || !(f.key in input)) continue;
      const v = shaped(f, input[f.key]);
      if (fits(f, v)) values[f.key] = v;
      else errors.push(`${f.label}: not in the expected form`);
    }
    errors.push(...def.formErrors(values));
    if (errors.length) throw Object.assign(new Error(errors.join(" · ")), { status: 400, errors });
    return values;
  },
  /** Saved settings the app does not run with yet: they apply when it restarts. */
  pendingRestart() {
    const waiting = (id, was, now) => {
      const def = settings.group(id);
      const fields = def ? def.fields.filter((f) => !same(now[f.key], was[f.key])) : [];
      return fields.length ? [{ id, title: def.title, area: def.area, changes: fields.map((f) => ({ label: f.label, from: show(was[f.key]), to: show(now[f.key]) })) }] : [];
    };
    return [...RESTART_GROUPS.filter((id) => GROUPS.has(id)).flatMap((id) => waiting(id, startedWith.get(id), checkedValues(id, settings.get(id)))), ...[...TRACKED].flatMap(([id, t]) => waiting(id, t.started, t.now()))];
  },
  /** Runs `listener({ id, values, before })` after a live group's values reached `config`. */
  onChange: (listener) => void changed.on("change", listener),
};

/**
 * Defines the groups with the deployment's values as their defaults, puts the saved values into `config` and follows
 * every save. server/config.js calls it once, after `config` is built.
 */
export function applyPlatformConfig(config) {
  if (target) return platform;
  target = config;
  config.organisation ??= {};
  defineGroups(config);
  const saved = [];
  for (const [id, def] of GROUPS) {
    const values = savedValuesSync(id);
    const checked = checkedValues(id, values);
    def.apply(checked, config);
    applied.set(id, checked);
    if (def.restart) startedWith.set(id, checked);
    if (Object.keys(values).length) saved.push(def.title);
  }
  if (saved.length) console.log(`[config] ${saved.join(", ")}: the settings saved in Admin`);
  settings.on("change", ({ id, values }) => {
    const def = GROUPS.get(id);
    if (!def || def.restart) return;
    const before = applied.get(id);
    const checked = checkedValues(id, values);
    if (same(before, checked)) return;
    def.apply(checked, target);
    applied.set(id, checked);
    changed.emit("change", { id, values: checked, before });
  });
  return platform;
}

function defineGroups(config) {
  const deployedEndpoint = (name) => trimSlash(env[name]);
  const ai = [matches(AI_URL), "https://<resource>.openai.azure.com, https://<resource>.cognitiveservices.azure.com or https://<resource>.services.ai.azure.com"];

  // ---- AI services ----
  group("platform.chat", {
    title: "Text model",
    area: "AI control center",
    tab: "models",
    description: "The Azure OpenAI deployment the agents think, write and plan with: chats, missions, summaries, the AI Orchestrator, reports and drafts. The app reaches it with its own identity (Cognitive Services OpenAI User on the resource): no keys.",
    fields: [
      { key: "endpoint", label: "Azure OpenAI endpoint", type: "text", max: 120, placeholder: "https://<resource>.openai.azure.com", help: "The AI resource the deployment is on (its Keys and Endpoint page; a Foundry resource's Azure OpenAI endpoint). Without one in the deployment, the Voice Live resource's.", default: trimSlash(config.chat.endpoint) },
      { key: "deployment", label: "Deployment name", type: "text", max: 64, placeholder: "gpt-5.6-luna", help: "The chat model's deployment on that resource. Empty: the AI features say that no model is configured.", default: config.chat.deployment ?? "" },
    ],
    rules: { endpoint: ai, deployment: [matchesOrEmpty(DEPLOYMENT), "a deployment name such as gpt-5.6-luna"] },
    apply: (v, c) => Object.assign(c.chat, { endpoint: trimSlash(v.endpoint), deployment: v.deployment }),
  });
  group("platform.embeddings", {
    title: "Embeddings model",
    area: "AI control center",
    tab: "models",
    description: `Turns documents, records and questions into vectors for the knowledge search. The search index stores ${config.embeddings.dimensions} numbers per text, so the model has to return as many (Check says). Another model needs the index built again: the app does it when it restarts.`,
    restart: true,
    fields: [
      { key: "endpoint", label: "Azure OpenAI endpoint", type: "text", max: 120, placeholder: "https://<resource>.openai.azure.com", help: "The AI resource the embeddings deployment is on.", default: deployedEndpoint("EMBEDDING_ENDPOINT") },
      { key: "deployment", label: "Deployment name", type: "text", max: 64, placeholder: "text-embedding-3-small", help: `An embeddings model's deployment that returns ${config.embeddings.dimensions} dimensions, e.g. text-embedding-3-small.`, default: config.embeddings.deployment ?? "" },
    ],
    rules: { endpoint: ai, deployment: [matches(DEPLOYMENT), "a deployment name such as text-embedding-3-small"] },
    cross: (v) => (!v.endpoint || !v.deployment ? ["The knowledge search needs both the endpoint and the deployment"] : []),
    apply: (v, c) => Object.assign(c.embeddings, { endpoint: trimSlash(v.endpoint), deployment: v.deployment }),
  });
  group("platform.search", {
    title: "Azure AI Search",
    area: "AI control center",
    tab: "models",
    description: "Where the agents' knowledge is indexed and searched: the organisation's documents, profiles, records and knowledge sources. As it starts, the app creates the index when it is missing and fills it. Its identity needs Search Service Contributor and Search Index Data Contributor on the service.",
    restart: true,
    fields: [
      { key: "endpoint", label: "Search service endpoint", type: "text", max: 120, placeholder: "https://<service>.search.windows.net", help: "The service's Url (its Overview page).", default: deployedEndpoint("SEARCH_ENDPOINT") },
      { key: "index", label: "Index name", type: "text", max: 128, placeholder: "hotel-concierge", help: "Lower-case letters, digits and dashes. A new name starts an empty index, which the app fills as it starts.", default: config.search.index },
    ],
    rules: { endpoint: [matches(SEARCH_URL), "https://<service>.search.windows.net"], index: [matches(INDEX), "lower-case letters, digits and dashes, starting and ending with a letter or digit"] },
    cross: (v) => (!v.endpoint || !v.index ? ["The knowledge search needs both the service endpoint and the index name"] : []),
    apply: (v, c) => Object.assign(c.search, { endpoint: trimSlash(v.endpoint), index: v.index }),
  });
  group("platform.docintel", {
    title: "Document Intelligence",
    area: "AI control center",
    tab: "models",
    description: "Azure AI Document Intelligence reads passports at the avatar's self check-in and the PDF and Office files of knowledge sources and emails. The app's identity needs Cognitive Services User on the resource.",
    fields: [
      { key: "endpoint", label: "Endpoint", type: "text", max: 120, placeholder: "https://<resource>.cognitiveservices.azure.com", help: "The AI resource with Document Intelligence. Empty: passports and files are not read.", default: trimSlash(config.docIntel.endpoint) },
      { key: "apiVersion", label: "API version", type: "text", max: 32, placeholder: "2024-11-30", help: "e.g. 2024-11-30.", default: config.docIntel.apiVersion },
    ],
    rules: { endpoint: [matchesOrEmpty(AI_URL), ai[1]], apiVersion: [matches(API_VERSION), "a date such as 2024-11-30"] },
    apply: (v, c) => Object.assign(c.docIntel, { endpoint: trimSlash(v.endpoint), apiVersion: v.apiVersion }),
  });

  // ---- Live studio: the avatar's look (Azure AI Voice Live) ----
  group("platform.avatar", {
    title: "The avatar's appearance",
    area: "Live studio",
    description: "The Azure AI Voice Live avatar people talk to at the walk-up screen: a standard character, its style and the colour behind it. The next conversation uses them.",
    fields: [
      { key: "character", label: "Character", type: "text", max: 40, placeholder: "celine", help: "A standard avatar character in lower case, e.g. celine, nia, rowan, malik, lisa or harry.", default: config.voiceLive.avatarCharacter },
      { key: "style", label: "Style", type: "text", max: 40, placeholder: "casual-sitting", help: "Only the older characters have styles (e.g. Lisa: casual-sitting, graceful-standing, technical-sitting). Leave it empty for Celine, Nia, Rowan and Malik.", default: config.voiceLive.avatarStyle ?? "" },
      { key: "background", label: "Background colour", type: "text", max: 9, placeholder: "#0A1830FF", help: "The colour behind the avatar as #RRGGBBAA.", default: config.voiceLive.avatarBackground },
    ],
    rules: { character: [matches(CHARACTER), "a character's name in lower case, e.g. celine"], style: [matchesOrEmpty(STYLE), "a style in lower case, e.g. casual-sitting, or empty"], background: [matches(COLOUR), "a colour as #RRGGBBAA, e.g. #0A1830FF"] },
    apply: (v, c) => Object.assign(c.voiceLive, { avatarCharacter: v.character, avatarStyle: v.style, avatarBackground: v.background }),
  });

  // ---- Data & storage ----
  group("platform.sql", {
    title: "Designer database (Azure SQL)",
    area: "Data & storage",
    tab: "card",
    description: "Where the Designer keeps the processes, contacts, agents, customers and data sources, and the asset registry. The app signs in with its own identity (a database user made FROM EXTERNAL PROVIDER): no passwords. A copy is kept with the app, so the console starts even when the database cannot be reached; another database starts with the Designer's defaults.",
    restart: true,
    fields: [
      { key: "server", label: "Server", type: "text", max: 128, placeholder: "<server>.database.windows.net", help: "The logical server's fully qualified name (its Overview page). Empty: the Designer keeps its settings with the app only.", default: config.designer.sqlServer ?? "" },
      { key: "database", label: "Database", type: "text", max: 128, placeholder: "concierge-designer", help: "The database on that server.", default: config.designer.sqlDatabase ?? "" },
    ],
    rules: { server: [matchesOrEmpty(SQL_HOST), "the server's name, <server>.database.windows.net"], database: [matchesOrEmpty(SQL_DATABASE), "letters, digits, spaces, dots, dashes or underscores"] },
    cross: (v) => (Boolean(v.server) !== Boolean(v.database) ? ["The server and the database go together: both, or neither (the Designer keeps its settings with the app)"] : []),
    apply: (v, c) => Object.assign(c.designer, { sqlServer: v.server, sqlDatabase: v.database }),
  });
  group("platform.maps", {
    title: "Azure Maps",
    area: "Data & storage",
    tab: "card",
    description: "The maps of the network twin and the field views, and the weather and drive times the agents read. Keyless: the app's identity needs Azure Maps Data Reader on the account, and browsers get a Microsoft Entra token from the app.",
    fields: [{ key: "clientId", label: "Azure Maps account client ID", type: "text", max: 36, placeholder: "00000000-0000-0000-0000-000000000000", help: "The account's Client ID (Authentication page), a GUID. Empty: no maps; the twin and Foresight use climate and distance estimates.", default: config.maps.clientId ?? "" }],
    rules: { clientId: [matchesOrEmpty(GUID), "the account's client ID, a GUID"] },
    apply: (v, c) => Object.assign(c.maps, { clientId: v.clientId }),
  });

  // ---- Organisation ----
  const approvalMinutes = Number(env.FRONTIER_APPROVAL_MINUTES) > 0 ? Number(env.FRONTIER_APPROVAL_MINUTES) : 10;
  group("platform.policies", {
    title: "Time zone and approvals",
    area: "Organisation",
    tab: "card",
    description: "The clock every screen, message and report uses, the amount the Finance agent approves by itself and how long a designated approver has to decide.",
    fields: [
      { key: "timeZone", label: "Time zone", type: "select", options: TIME_ZONES.map((zone) => ({ value: zone, label: zoneLabel(zone) })), help: "This version works out days, schedules and the Fabric reports on UTC+3, so the zones offered are the ones on UTC+3 all year.", default: TIME_ZONES.includes(config.hotel.timeZone) ? config.hotel.timeZone : "Asia/Qatar" },
      numberField("approvalThreshold", "Purchase orders the Finance agent approves by itself", "Up to this amount the Finance agent approves a purchase order on its own; above it, the finance manager decides. An agent's own limit in Access management › AI agents wins.", config.finance.approvalThreshold, { min: 0, max: 10_000_000, unit: "QAR", fallback: 250 }),
      numberField("approvalMinutes", "Time to decide a guest's urgent request", "How long the designated approver has to decide an urgent request (a medical need, a group, an occasion) before the agents take the fallback.", approvalMinutes, { min: 1, max: 1440, unit: "minutes", fallback: 10 }),
    ],
    apply: (v, c) => {
      c.hotel.timeZone = v.timeZone;
      c.finance.approvalThreshold = v.approvalThreshold;
      c.organisation.approvalMinutes = v.approvalMinutes;
    },
  });
  const alerts = { on: true, off: false }[env.HUMAN_LOOP_ALERTS?.trim().toLowerCase()] ?? config.hosted;
  group("platform.notifications", {
    title: "Notifications and the mailbox",
    area: "Organisation",
    tab: "card",
    description: "Where the platform's notifications go, whether people are paged when something waits for them, and whether the agents read the organisation's mailbox.",
    fields: [
      { key: "humanLoopAlerts", label: "Page people when something waits for them", type: "toggle", help: "Human in the loop alerts the people on its ladders (Teams, email, text, phone) when an email, an approval or a mission waits for a person. Off: the queue still lists them; nobody is paged.", default: alerts },
      { key: "inboxRead", label: "The agents read the mailbox", type: "toggle", help: "The agents read the Microsoft 365 mailbox (Communications › Email) every minute and act on what arrives. Off: only test emails arrive.", default: config.email.inbox.read },
      { key: "ceoOfficeEmail", label: "The CEO's office mailbox", type: "text", max: 254, placeholder: "ceo.office@contoso.com", help: "The board pack and the CEO's briefs are emailed here (Telecommunications edition). Empty: they go to the inbox for people without an address. An address set on the contact in Designer › Contacts wins.", default: env.CONTACT_CEO_OFFICE_EMAIL?.trim() ?? "" },
      { key: "leadNotify", label: "Booth leads go to", type: "text", max: 254, placeholder: "events@contoso.com", help: "Each booth visitor's details are emailed to this address, which the app never shows. Empty: they are kept in the app only.", default: config.leads.notify ?? "", hidden: true },
    ],
    rules: { ceoOfficeEmail: [matchesOrEmpty(EMAIL), "an email address"], leadNotify: [matchesOrEmpty(EMAIL), "an email address"] },
    apply: (v, c) => {
      c.leads.notify = v.leadNotify;
      c.email.inbox.read = v.inboxRead;
      Object.assign(c.organisation, { ceoOfficeEmail: v.ceoOfficeEmail, humanLoopAlerts: v.humanLoopAlerts });
    },
  });

  // ---- Copilot & MCP sign-in ----
  const copilot = config.copilot;
  group("platform.signin", {
    title: "Microsoft Entra ID sign-in",
    area: "Copilot & MCP sign-in",
    tab: "card",
    description: "Microsoft 365 Copilot (Entra SSO), Copilot Studio (OAuth 2.0) and other MCP and A2A clients call the app with a person's Microsoft Entra ID token, and the agents act as that person, within their role. Without the app ID or an audience only connector keys are accepted. Every change is audited.",
    fields: [
      { key: "clientId", label: "Entra app (client) ID", type: "text", max: 36, placeholder: "00000000-0000-0000-0000-000000000000", help: "The app registration that secures /mcp and /a2a: tokens for it, or for api://<this ID>, are accepted.", default: copilot.entraClientId ?? "" },
      { key: "audiences", label: "More audiences", type: "tags", max: 10, itemMax: 200, placeholder: "api://…", help: "Other audiences a token may be for, e.g. the Application ID URI the Teams developer portal's Entra SSO registration created.", default: [...(copilot.entraAudiences ?? [])] },
      { key: "allowedTenants", label: "Organisations whose people may sign in", type: "tags", max: 20, itemMax: 36, placeholder: "Tenant ID", help: "Tenant IDs. Empty: the app's own organisation only. List the app's own too when you add another (Microsoft 365 Copilot licensed in a partner's tenant), or its own people can no longer sign in.", default: [...(copilot.entraAllowedTenants ?? [])] },
      { key: "scope", label: "Required scope", type: "text", max: 64, placeholder: "access_as_user", help: "A scope every token must carry. Empty: any of the app's scopes.", default: copilot.entraScope ?? "" },
      { key: "clientApps", label: "Client apps allowed to ask for tokens", type: "tags", max: 20, itemMax: 36, placeholder: "App ID", help: "Their app IDs (e.g. Microsoft 365 Copilot's token store). Empty: any app of the allowed organisations.", default: [...(copilot.entraClients ?? [])] },
      { key: "externalDefaultRole", label: "Role for people of other organisations", type: "text", max: 80, help: "What everyone of another allowed organisation may do without a role of their own: nothing (recommended), or only see, with a read-only role such as Auditor / Viewer. Give a person more by name in Access management › Users & groups › Other organisations; Global Administrator stays with your own organisation's people.", default: copilot.externalDefaultRole ?? "" },
    ],
    rules: {
      clientId: [matchesOrEmpty(GUID), "the app registration's Application (client) ID, a GUID"],
      audiences: [each(AUDIENCE), "Application ID URIs (api://…) or app IDs"],
      allowedTenants: [each(GUID), "tenant IDs (GUIDs)"],
      scope: [matchesOrEmpty(SCOPE), "a scope name such as access_as_user"],
      clientApps: [each(GUID), "app IDs (GUIDs)"],
    },
    cross: (v) => {
      const role = v.externalDefaultRole.trim();
      if (!role || !roleLookup) return [];
      const found = roleOf(role);
      if (!found) return [`Role for people of other organisations: there is no role “${role}” (Access management › Roles lists them)`];
      // Everyone of another organisation at once: at most a role that only sees. More goes to named people, by name.
      if (!found.readOnly) return [`Role for people of other organisations: none, or a read-only role such as Auditor / Viewer. ${found.full ? `${found.name} stays with your own organisation's people` : `Give ${found.name} to named people in Access management › Users & groups › Other organisations`}`];
      return [];
    },
    apply: (v, c) =>
      Object.assign(c.copilot, {
        entraClientId: v.clientId.toLowerCase(),
        entraAudiences: [...new Set(v.audiences)],
        entraAllowedTenants: lower(v.allowedTenants),
        entraScope: v.scope || null,
        entraClients: lower(v.clientApps),
        externalDefaultRole: v.externalDefaultRole.trim() || null,
      }),
  });
}
