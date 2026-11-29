import { config } from "./config.js";
import { AGENTS } from "./personas.js";
import { settings } from "./settings.js";
import { AUTONOMY, BUILT_IN_SKILLS, LANGUAGES, SKILLS } from "./skills.js";

/**
 * Each AI agent's name, job and way of working as the organisation sets it (Admin › Agents, or the Agent Studio), in
 * every industry edition and at any time. It is the last layer on the agents: over the hotel's defaults, the Agent
 * Studio's saved profiles and the edition's own recast, so it always wins, and it is kept per edition (a copy that
 * switches editions keeps each one's names). An empty field keeps what the layers below say. Pictures are the edition's
 * branding (Admin › Agents' pictures).
 */

export const OVERRIDES = ["name", "title", "department", "summary", "persona", "voice"];
const REF = /^[a-z][a-z0-9-]{0,40}:[a-z][a-z0-9_]{1,39}$/;
const VOICE = /^[a-z]{2,3}-[A-Z]{2,4}-[A-Za-z0-9]+(:[A-Za-z0-9]+)?$/;
// A skill by its key: the platform's and the organisation's own (Admin › Skills). A key that no longer names a skill (an
// own skill removed since) stays in a saved profile and is left out wherever the skills are used.
const SKILL = /^[a-z][a-z0-9_]{1,39}$/;
// A built-in agent's autonomy when nothing set one (as the Agent Studio shows it, server/designer.js agentRow).
const defaultAutonomy = (key) => ({ mode: key === "finance" ? "approve" : "auto", spendLimitQar: key === "finance" ? config.finance.approvalThreshold : 0 });
const autonomyOf = (agent, key) => ({ ...defaultAutonomy(key), ...(agent?.autonomy ?? {}) });
export { autonomyOf };

export const agentProfiles = settings.define({
  id: "agents.profiles",
  title: "Each agent's name, job and way of working",
  area: "Agents",
  description: "Rename any AI agent, give it a title, a department and its own instructions (its expertise, manner and rules), a voice, skills, languages, how far it acts on its own and whether it remembers, in this edition. Changes reach every screen, call, message and prompt at once; an empty field keeps the edition's own.",
  read: "admin",
  fields: [
    {
      key: "profiles",
      label: "Agents",
      type: "list",
      unique: "ref",
      max: 400,
      addLabel: "Add an agent",
      default: [],
      fields: [
        { key: "ref", label: "Agent (edition:key)", type: "text", max: 82, pattern: REF, patternHelp: "the edition and the agent's key, e.g. telecom:concierge" },
        { key: "name", label: "Name", type: "text", max: 40 },
        { key: "title", label: "Title", type: "text", max: 80 },
        { key: "department", label: "Department", type: "text", max: 80 },
        { key: "summary", label: "What it does", type: "text", max: 300, multiline: true },
        { key: "persona", label: "How it works (instructions)", type: "text", max: 2000, multiline: true },
        { key: "voice", label: "Voice", type: "text", max: 64, pattern: VOICE, patternHelp: "an Azure AI Speech voice, e.g. en-US-Emma:DragonHDLatestNeural" },
        { key: "skills", label: "Skills", help: "The platform's skills and the organisation's own (Admin › Skills)", type: "tags", pattern: SKILL, patternHelp: "a skill's key, e.g. email", itemMax: 40, default: [] },
        { key: "languages", label: "Languages", type: "tags", options: LANGUAGES, default: [] },
        { key: "autonomy", label: "Autonomy", type: "select", options: [{ value: "", label: "The edition's" }, ...Object.entries(AUTONOMY).map(([value, label]) => ({ value, label }))], default: "" },
        { key: "spendLimitQar", label: "Spend limit (QAR)", help: "Used when it acts on its own; empty keeps the edition's", type: "text", max: 7, pattern: /^\d{1,7}$/, patternHelp: "a whole amount in QAR, or empty", default: "" },
        { key: "memory", label: "Memory", type: "select", options: [{ value: "", label: "The edition's" }, { value: "on", label: "Remembers people and lessons" }, { value: "off", label: "Remembers nothing" }], default: "" },
      ],
    },
  ],
  validate: (values) =>
    values.profiles.flatMap((p, i) => {
      const unknown = p.skills.filter((k) => !SKILLS[k]);
      return [!p.ref && `Agents row ${i + 1}: choose the agent`, unknown.length && `Agents row ${i + 1}: ${unknown.slice(0, 3).join(", ")} ${unknown.length === 1 ? "is not a skill" : "are not skills"} (Admin › Skills)`].filter(Boolean);
    }),
});

/** An edition's saved profile of one agent (null when it has none). */
export const profileOf = (edition, key) => agentProfiles.value("profiles").find((p) => p.ref === `${edition}:${key}`) ?? null;

// What the last application changed ({ key: { field: { set, before } } }): undone before the next one, so a profile that
// was removed or emptied gives the agent back what the layers below say, whichever of them ran since.
let applied = new Map();

/** The edition's profiles onto its agents: called last, after the Agent Studio's and the edition's own layers. */
export function applyAgentProfiles(edition) {
  for (const [key, fields] of applied) {
    const agent = AGENTS[key];
    if (!agent) continue;
    for (const [field, { set, before }] of Object.entries(fields)) {
      if (agent[field] !== set) continue;
      if (before === undefined) delete agent[field];
      else agent[field] = before;
    }
  }
  applied = new Map();
  for (const p of agentProfiles.value("profiles")) {
    const [ed, key] = p.ref.split(":");
    const agent = AGENTS[key];
    if (ed !== edition || !agent) continue;
    const changes = {};
    const put = (field, value) => {
      changes[field] = { set: value, before: agent[field] };
      agent[field] = value;
    };
    for (const field of OVERRIDES) if (p[field]) put(field, p[field]);
    if (p.skills.length) put("skills", [...p.skills]);
    if (p.languages.length) put("languages", [...p.languages]);
    if (p.autonomy || p.spendLimitQar) {
      const before = autonomyOf(agent, key);
      put("autonomy", { mode: p.autonomy || before.mode, spendLimitQar: p.spendLimitQar ? Number(p.spendLimitQar) : before.spendLimitQar });
    }
    if (p.memory) put("memory", p.memory === "on");
    if (Object.keys(changes).length) applied.set(key, changes);
  }
}

/** An agent as the layers below the profiles make it (what an empty field of its profile falls back to). */
export function baseOf(key) {
  const agent = AGENTS[key];
  if (!agent) return null;
  const out = { ...agent };
  for (const [field, { set, before }] of Object.entries(applied.get(key) ?? {})) if (agent[field] === set) out[field] = before;
  return out;
}

/** Saves what the Agent Studio (or Admin) sends for one agent as the edition's profile: only what differs is kept. */
export async function saveAgentProfile(edition, key, input, identity) {
  if (!AGENTS[key]) throw Object.assign(new Error("Agent not found"), { status: 404 });
  const base = baseOf(key);
  const row = { ref: `${edition}:${key}` };
  for (const field of OVERRIDES) {
    const value = typeof input?.[field] === "string" ? input[field].trim() : "";
    row[field] = value && value !== (base[field] ?? "") ? value : "";
  }
  for (const list of ["skills", "languages"]) {
    const value = Array.isArray(input?.[list]) ? input[list].map(String) : [];
    const before = base[list] ?? (list === "skills" ? (BUILT_IN_SKILLS[key] ?? []) : []);
    row[list] = JSON.stringify([...value].sort()) === JSON.stringify([...before].map(String).sort()) ? [] : value;
  }
  const autonomy = autonomyOf(base, key);
  const mode = input?.autonomy?.mode;
  row.autonomy = Object.hasOwn(AUTONOMY, mode ?? "") && mode !== autonomy.mode ? mode : "";
  const limit = Number(input?.autonomy?.spendLimitQar);
  row.spendLimitQar = Number.isInteger(limit) && limit >= 0 && limit <= 9_999_999 && limit !== autonomy.spendLimitQar ? String(limit) : "";
  row.memory = typeof input?.memory === "boolean" && input.memory !== (base.memory !== false) ? (input.memory ? "on" : "off") : "";
  const rest = agentProfiles.value("profiles").filter((p) => p.ref !== row.ref);
  const empty = OVERRIDES.every((f) => !row[f]) && !row.skills.length && !row.languages.length && !row.autonomy && !row.spendLimitQar && !row.memory;
  return settings.save("agents.profiles", { profiles: empty ? rest : [...rest, row] }, identity);
}

/** Back to the edition's own agent (its profile removed). */
export async function resetAgentProfile(edition, key, identity) {
  const rest = agentProfiles.value("profiles").filter((p) => p.ref !== `${edition}:${key}`);
  return settings.save("agents.profiles", { profiles: rest }, identity);
}