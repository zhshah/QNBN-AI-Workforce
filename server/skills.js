import { settings } from "./settings.js";

// What an AI agent can do: the skills the Agent Studio and Admin › Agents give it. Each skill is backed by real
// integrations of the platform and grants the platform actions (server/platform-actions.js) an agent with it uses as
// tools in a job (server/agent-work.js); every action is still checked against the agent's permissions and the
// guardrails when it runs. Designed processes and the agents' instructions use the skills too; a custom agent only gets
// the skills it was given. Global Administrators add the organisation's own skills (Admin › Skills): they join SKILLS
// while they are defined.

const PLATFORM_SKILLS = {
  phone_call: { label: "Phone calls", detail: "Calls people and partners by phone (Azure Communication Services + Voice Live)", steps: ["call"], actions: [] },
  email: { label: "Email", detail: "Sends email from the organisation's mailbox (Exchange Online, or ACS Email)", steps: ["email"], actions: ["message.email"], guidance: "Write each email once, complete and in the organisation's tone, and send it only to the people the job is about." },
  whatsapp: { label: "WhatsApp", detail: "Messages customers and partners on WhatsApp (ACS Advanced Messaging)", steps: ["whatsapp"], actions: ["message.whatsapp"], guidance: "Keep WhatsApp messages short and send each one once." },
  sms: { label: "SMS", detail: "Texts customers and partners (ACS SMS)", steps: ["sms"], actions: ["message.sms"], guidance: "Keep text messages short and send each one once." },
  d365_case: { label: "Dynamics 365 cases", detail: "Finds, opens, updates and resolves cases, tasks and records in Dynamics 365", steps: ["d365", "d365record"], actions: ["crm.find", "crm.create", "crm.update"], guidance: "Look a record up before you create one, and update the one you find instead of creating a duplicate." },
  bookings: { label: "Bookings", detail: "Reads and changes bookings and passes on customers' requests", steps: ["task"], actions: ["booking.find", "guest.request", "records.search"], guidance: "Find the booking before you change anything on it or pass on a request for it." },
  knowledge: { label: "Knowledge", detail: "Answers from the organisation's knowledge and records with Azure AI Search (RAG)", steps: ["data", "decide"], actions: ["knowledge.search", "records.search"], guidance: "Answer from the knowledge and the records, and say which document or record a fact comes from." },
  approvals: { label: "Approvals", detail: "Approves spend up to its limit and asks a manager above it", steps: ["approval"], actions: [] },
  iot: { label: "IoT & predictions", detail: "Reads the plant's sensors and the AI's failure predictions", steps: ["task"], actions: ["health.status"] },
  analytics: { label: "Analytics (Fabric)", detail: "Queries the organisation's history in Microsoft Fabric (KQL), the value created, the goals and the predictions", steps: ["fabric", "data"], actions: ["fabric.query", "value.summary", "goals.status", "foresight.predictions"], guidance: "Ask Microsoft Fabric for plain data over a stated period, and quote the figures it returns." },
  scheduling: { label: "Scheduling", detail: "Plans work windows, shifts and appointments, and starts the designed processes", steps: ["task", "wait", "parallel", "subprocess"], actions: ["time.now", "process.list", "process.start"], guidance: "List the processes before you start one, and start only the one the job needs." },
  handover: { label: "Hand over to people", detail: "Passes a case to a person with full context", steps: ["task", "human"], actions: ["person.task", "humanloop.queue", "message.teams"], guidance: "Hand work to a person with the whole context: what happened, what is needed and by when." },
  partners: { label: "Partner agents (A2A)", detail: "Works with partner organisations' AI agents over the A2A protocol (the Agent Mesh)", steps: ["partner"], actions: [] },
  integrations: { label: "Integrations", detail: "Calls the organisation's connected systems that allow AI agents (Admin › Connections)", steps: [], actions: ["connection.list", "connection.call"], guidance: "List the connections first, and call a connection only for what the job needs." },
  network_ops: { label: "Network operations", detail: "Reads the network's status and alarms, raises incidents, opens trouble tickets and starts the network's playbooks", steps: [], actions: ["network.status", "network.alarms", "network.incident", "ticket.create", "playbook.start"], guidance: "Read the network's status and alarms before you raise an incident or open a trouble ticket; a trouble ticket names the client's circuit." },
  orders: { label: "Orders", detail: "Places and follows orders, and reads the services a client has", steps: [], actions: ["order.create", "order.status", "client.services"], guidance: "Read the client's services and the order's status before you place a new order." },
  people: { label: "People directory", detail: "Finds colleagues in Microsoft Entra ID and the people in the organisation's contacts", steps: [], actions: ["people.find", "contact.find"] },
  monitoring: { label: "Monitoring", detail: "Reads the platform's health and follows the missions", steps: [], actions: ["health.status", "mission.list", "mission.get"] },
};

/**
 * Every skill an agent can have: the platform's and the organisation's own (Admin › Skills, `custom: true`). A live
 * object without a prototype: a key from a profile or a plan ("constructor") never finds a skill it isn't.
 */
export const SKILLS = Object.assign(Object.create(null), PLATFORM_SKILLS);
/** The skills' keys, kept current in place as the organisation's own skills change. */
export const SKILL_KEYS = Object.keys(SKILLS);

/** What the seven built-in agents do in every edition (their playbooks), shown as their skills. */
const ROLE_SKILLS = {
  concierge: ["phone_call", "whatsapp", "sms", "knowledge", "bookings", "handover", "people"],
  frontoffice: ["phone_call", "email", "bookings", "d365_case", "handover", "people"],
  transport: ["phone_call", "email", "scheduling", "bookings", "people"],
  operations: ["phone_call", "email", "iot", "d365_case", "scheduling", "handover", "monitoring"],
  finance: ["phone_call", "email", "approvals", "analytics"],
  hr: ["phone_call", "email", "scheduling", "people"],
  it: ["phone_call", "email", "iot", "d365_case", "monitoring", "integrations"],
};
// What an edition's own work adds to them: QNBN's service desk opens trouble tickets, its delivery agent runs orders.
const EDITION_SKILLS = {
  telecom: {
    concierge: ["network_ops", "orders"],
    frontoffice: ["orders", "network_ops"],
    transport: ["network_ops"],
    operations: ["network_ops"],
    it: ["network_ops"],
  },
};
let skillsEdition = null;

/** The edition whose work the built-in agents' skills follow (server/agent-work.js keeps it current). */
export function useSkillsEdition(id) {
  skillsEdition = id ?? null;
}

/** The built-in agents' skills in the running edition. */
export const BUILT_IN_SKILLS = {};
for (const key of Object.keys(ROLE_SKILLS)) Object.defineProperty(BUILT_IN_SKILLS, key, { enumerable: true, get: () => [...new Set([...ROLE_SKILLS[key], ...(EDITION_SKILLS[skillsEdition]?.[key] ?? [])])] });

export const AUTONOMY = {
  auto: "Acts on its own within its limit",
  approve: "Prepares the action and asks a manager",
  suggest: "Suggests; a person decides",
};

export const LANGUAGES = ["English", "Arabic", "French", "Hindi", "Urdu", "Tagalog", "Spanish", "German", "Russian", "Chinese"];

// ---- the organisation's own skills (Admin › Skills) ----

const SKILL_KEY = /^[a-z][a-z0-9_]{1,39}$/;
const ACTION_ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,2}$/;
// A key an object already answers for ("constructor", "toString"…) is never a skill's.
const TAKEN = new Set(Object.getOwnPropertyNames(Object.prototype));
let actionNamed = null;

/** How the skills' validation finds an action by its id (the action catalog, given by the module that loads it). */
export function useActionCatalog(lookup) {
  actionNamed = typeof lookup === "function" ? lookup : null;
}

function problems(rows) {
  const out = [];
  rows.forEach((s, i) => {
    const name = `Skills row ${i + 1}${s.label ? ` (${s.label})` : ""}`;
    if (!s.key) out.push(`${name}: give it a key`);
    else if (Object.hasOwn(PLATFORM_SKILLS, s.key)) out.push(`${name}: “${s.key}” is one of the platform's own skills: choose another key`);
    else if (TAKEN.has(s.key)) out.push(`${name}: “${s.key}” can't be a skill's key: choose another`);
    if (!s.label) out.push(`${name}: give it a name`);
    if (!s.actions.length) out.push(`${name}: choose at least one platform action it grants`);
    const unknown = actionNamed ? s.actions.filter((id) => !actionNamed(id)) : [];
    if (unknown.length) out.push(`${name}: ${unknown.slice(0, 3).join(", ")} ${unknown.length === 1 ? "is not a platform action" : "are not platform actions"}`);
  });
  return out;
}

export const customSkills = settings.define({
  id: "agents.skills",
  title: "The organisation's own skills",
  area: "Skills",
  description: "Skills of your own beside the platform's: each one grants the agents who have it a set of platform actions as tools, with guidance on using them. Give them to agents in Admin › Agents or the Agent Studio; every action an agent takes is still checked against its permissions and the guardrails.",
  read: "admin",
  fields: [
    {
      key: "skills",
      label: "Skills",
      type: "list",
      unique: "key",
      max: 40,
      addLabel: "Add a skill",
      default: [],
      fields: [
        { key: "key", label: "Key", help: "How the agents' profiles and processes name it", type: "text", max: 40, pattern: SKILL_KEY, patternHelp: "lower-case letters, digits and _, starting with a letter, e.g. vendor_claims", default: "" },
        { key: "label", label: "Name", type: "text", max: 60, default: "" },
        { key: "detail", label: "What it lets an agent do", type: "text", max: 300, multiline: true, default: "" },
        { key: "guidance", label: "Guidance for the AI", help: "How and when an agent uses these tools: added to its instructions in every job", type: "text", max: 1500, multiline: true, default: "" },
        { key: "actions", label: "Platform actions it grants", type: "tags", pattern: ACTION_ID, patternHelp: "a platform action's id, e.g. crm.find", itemMax: 80, max: 40, default: [] },
      ],
    },
  ],
  validate: (values) => problems(values.skills),
});

/** The organisation's own skills into SKILLS (and SKILL_KEYS), in place: every module that reads them sees them at once. */
function applyCustomSkills() {
  for (const key of Object.keys(SKILLS)) if (SKILLS[key].custom) delete SKILLS[key];
  for (const s of customSkills.value("skills")) {
    if (!s.key || Object.hasOwn(PLATFORM_SKILLS, s.key) || TAKEN.has(s.key)) continue;
    SKILLS[s.key] = Object.freeze({ label: s.label || s.key, detail: s.detail, guidance: s.guidance, steps: [], actions: Object.freeze([...s.actions]), custom: true });
  }
  SKILL_KEYS.splice(0, SKILL_KEYS.length, ...Object.keys(SKILLS));
}
applyCustomSkills();
settings.on("change", ({ id }) => {
  if (id === "agents.skills") applyCustomSkills();
});

// ---- an agent's skills and the tools they give ----

/** An agent's skills: its own (Agent Studio, Admin › Agents), else the built-in agent's; only skills that exist. */
export function skillsOf(agent) {
  const list = agent?.skills ?? BUILT_IN_SKILLS[agent?.key] ?? [];
  return [...new Set(list)].filter((k) => SKILLS[k]);
}

/** The platform actions an agent's skills grant (ids, in the skills' order): what it may use as tools in a job. */
export function skillActions(agent) {
  return [...new Set(skillsOf(agent).flatMap((k) => SKILLS[k].actions ?? []))];
}

/** How an agent should use its skills' tools, one line per skill that says (its own skills' guidance first). */
export function skillGuidance(agent) {
  const skills = skillsOf(agent).filter((k) => SKILLS[k].guidance);
  return [...skills.filter((k) => SKILLS[k].custom), ...skills.filter((k) => !SKILLS[k].custom)].map((k) => `${SKILLS[k].label}: ${SKILLS[k].guidance}`);
}

/** Every skill for the console and the API: what it lets an agent do and the platform actions it grants. */
export function skillsView() {
  return Object.entries(SKILLS).map(([key, s]) => ({ key, label: s.label, detail: s.detail, actions: [...(s.actions ?? [])], custom: Boolean(s.custom) }));
}

/** A short paragraph for an agent's instructions: who they are and what they may do. */
export function capabilityBrief(agent) {
  const skills = (agent.skills ?? BUILT_IN_SKILLS[agent.key] ?? []).filter((k) => SKILLS[k]);
  const studioMade = agent.custom && !Object.hasOwn(BUILT_IN_SKILLS, agent.key);
  const lines = [];
  if (agent.persona) lines.push(agent.persona.trim());
  if (skills.length && agent.custom) lines.push(`You can: ${skills.map((k) => SKILLS[k].detail.toLowerCase()).join("; ")}. Do not offer anything outside these.`);
  if (agent.autonomy?.mode === "approve" || agent.autonomy?.mode === "suggest") lines.push(agent.autonomy.mode === "approve" ? `You never commit spend yourself: you prepare it and say a manager will approve it.` : `You suggest options; a person decides. Say so when asked to commit.`);
  // The spend limit is an approval permission: without the Approvals skill a new agent has none (Agent access denies it).
  else if (studioMade && skills.includes("approvals")) lines.push(`You may approve spend up to QAR ${Number(agent.autonomy?.spendLimitQar ?? 0).toLocaleString("en-US")} on your own; above that a manager approves.`);
  else if (studioMade) lines.push(`You do not approve or commit spend: anything that costs money goes to a manager.`);
  if (agent.languages?.length) lines.push(`You speak ${agent.languages.join(", ")}.`);
  return lines.join("\n");
}
