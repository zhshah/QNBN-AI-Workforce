import { chatJson, chatText } from "./azure.js";
import { config } from "./config.js";
import { crm, isAutopilot } from "./crm.js";
import { AGENTS, CONTACTS, inEdition } from "./personas.js";
import { AUTONOMY, capabilityBrief, LANGUAGES, SKILLS } from "./skills.js";
import { checkScenario, VOICES } from "./designer.js";
import { agentMemory } from "./agent-memory.js";
import { industry } from "./industry.js";
import { adjustedNote, aiReady, designContext, modelDraft, ruleDraft, scenarioSchema } from "./designer-ai.js";

/**
 * The studio's AI: drafts a new agent from a description and lets a person talk to any agent before it goes live (a
 * whole business process is drafted by server/designer-ai.js). "Hire an agent for this process" drafts both: a new
 * specialist agent and the process it runs, reviewed together and saved together. Drafts are never saved by themselves:
 * the person reviews them in the editor first.
 */

const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const team = () => Object.values(AGENTS).map((a) => `${a.name} (${a.title}, ${a.department ?? ""})`).join("; ");

function hotelContext() {
  const pack = industry.active();
  return pack.id === "hospitality"
    ? `${config.hotel.name}, a five-star hotel in West Bay, Doha, Qatar (300 rooms on 25 floors, spa, restaurants, ballroom, central plant with chillers, solar, EV chargers)`
    : `${config.hotel.name}, ${config.hotel.description}`;
}

/** A new agent from a description (not saved). */
export async function draftAgent(description) {
  const text = clip(description, 600);
  if (text.length < 12) throw Object.assign(new Error("Describe the agent in a sentence or two"), { status: 400 });
  const { existing, free } = namesAndVoices();
  const result = await chatJson(
    [
      {
        role: "system",
        content: `You design AI agents for the AI workforce of ${hotelContext()}. The team today: ${team()}.
Return JSON only: {"name": "a first name not already used (${existing.join(", ")})", "title": "e.g. Revenue Management Agent", "department": "e.g. Revenue", "summary": "1-2 sentences in the third person starting with a verb, like the team's (\\"Watches arrivals, departures and room inventory; handles late arrivals.\\"): what it does for the business", "persona": "4-7 sentences in the second person (You are...): role, tone, what it checks, who it works with in the team, what it must never do", "skills": [subset of ${JSON.stringify(Object.keys(SKILLS))}], "voice": one of ${JSON.stringify((free.length ? free : VOICES).map((v) => v.id))}, "autonomy": {"mode": one of ${JSON.stringify(Object.keys(AUTONOMY))}, "spendLimitQar": number}, "languages": [subset of ${JSON.stringify(LANGUAGES)}]}
Pick skills the job really needs (${Object.entries(SKILLS).map(([k, s]) => `${k}: ${s.detail}`).join("; ")}). Choose "approve" autonomy for anything that spends money above a small limit; give the "approvals" skill only to an agent that approves spend itself.`,
      },
      { role: "user", content: text },
    ],
    { maxTokens: 3000 },
  );
  return agentFrom(result, { existing, free });
}

/** The names agents have (here and in the editions) and the voices nobody uses yet. */
function namesAndVoices() {
  const existing = [...new Set([...Object.values(AGENTS).map((a) => a.name), ...Object.values(industry.pack("hospitality").agents).map((a) => a.name), ...Object.values(industry.active().agents ?? {}).map((a) => a.name), ...(industry.active().specialists ?? []).map((s) => s.name)])].filter(Boolean);
  // Callers must tell the agents apart: a new agent gets a voice no agent or rehearsal stand-in uses yet.
  const used = new Set([...Object.values(AGENTS).map((a) => a.voice), ...Object.values(CONTACTS).map((c) => c.standIn?.voice)]);
  return { existing, free: VOICES.filter((v) => !used.has(v.id)) };
}

const FIRST_NAMES = ["Nour", "Nadia", "Omar", "Salma", "Faisal", "Dana", "Tariq", "Mariam", "Huda", "Jassim", "Maha", "Fahad", "Noura", "Khalifa", "Rashid", "Lulwa"];
const MALE_NAMES = new Set(["Omar", "Faisal", "Tariq", "Jassim", "Fahad", "Khalifa", "Rashid"]);

/** An agent profile cleaned as the studio saves it: a name no agent has, a free voice, known skills and languages. */
function agentFrom(result, { existing, free }, seed = 0) {
  const taken = new Set(existing.map((n) => n.toLowerCase()));
  let name = clip(result?.name, 40).replace(/[^\p{L}\p{M} .'-]/gu, "") || "";
  if (!name || taken.has(name.toLowerCase())) name = [...FIRST_NAMES.slice(seed % FIRST_NAMES.length), ...FIRST_NAMES].find((n) => !taken.has(n.toLowerCase())) ?? (name || "Nour");
  return {
    name,
    title: clip(result?.title, 80) || "Business Agent",
    department: clip(result?.department, 80) || "Operations",
    summary: clip(result?.summary, 300),
    persona: String(result?.persona ?? "").trim().slice(0, 2000),
    skills: [...new Set((Array.isArray(result?.skills) ? result.skills : []).filter((s) => SKILLS[s]))].slice(0, 12),
    voice: freeVoice(result?.voice, free),
    autonomy: { mode: Object.hasOwn(AUTONOMY, result?.autonomy?.mode) ? result.autonomy.mode : "approve", spendLimitQar: Math.max(0, Math.min(1_000_000, Math.round(Number(result?.autonomy?.spendLimitQar) || 0))) },
    languages: (Array.isArray(result?.languages) ? result.languages : []).filter((l) => LANGUAGES.includes(l)).slice(0, 6),
    memory: true,
  };
}

// The model's voice when no one uses it yet, else a free voice of the same gender (labels say "female" or "male").
function freeVoice(id, free) {
  if (free.some((v) => v.id === id)) return id;
  const gender = / · (female|male)\b/.exec(VOICES.find((v) => v.id === id)?.label ?? "")?.[1];
  return (free.find((v) => gender && v.label.includes(` · ${gender}`)) ?? free[0] ?? VOICES[0]).id;
}

// ---------- hire an agent for a process ----------
/** The key a hired agent's steps carry until it is created (the editor swaps in its real key before saving the process). */
export const NEW_AGENT = "@new";
// The kind of specialist the words ask for: its title, its department and what it does in a few words.
const HIRE_ROLES = [
  [/\b(ftth|buildings?|homes?)\b/, "FTTH Delivery Agent", "Orders & Provisioning", "Connects new buildings to fibre"],
  [/\b(towers?|5g|backhaul)\b/, "Operator Delivery Agent", "Wholesale Delivery", "Delivers operators' tower and backhaul links"],
  [/\b(gbi|subsea|international|wavelength)\b/, "International Capacity Agent", "Wholesale & International", "Sells and delivers international capacity over GBI"],
  [/\b(campus|private networks?)\b/, "Private Networks Agent", "Enterprise Solutions", "Designs and delivers private campus networks"],
  [/\b(point[- ]to[- ]point|p2p|enterprise links?)\b/, "Enterprise Delivery Agent", "Enterprise Sales & Delivery", "Takes enterprise links from quote to activation"],
  [/\b(colocation|central offices?|racks?)\b/, "Colocation Access Agent", "Central Offices", "Runs clients' access to the central offices"],
  [/\b(joiners?|onboard\w*|new starters?|new hires?)\b/, "Onboarding Agent", "Human Resources", "Gets new joiners ready for day one"],
  [/\b(disputes?|billing|invoices?|credit notes?)\b/, "Billing Resolution Agent", "Finance & Billing", "Resolves billing disputes with clients"],
  [/\b(renew\w*|retention|churn)\b/, "Account Retention Agent", "Commercial", "Keeps renewals on track and saves accounts at risk"],
  [/\b(reviews?|quarterly)\b/, "Client Review Agent", "Client Success", "Prepares and runs clients' service reviews"],
  [/\b(claims?|damage|cost recovery)\b/, "Cost Recovery Agent", "Wayleaves & Civil Works", "Recovers the cost of damage by others"],
  [/\b(planned works?|maintenance|change windows?)\b/, "Change Coordination Agent", "Network Operations Centre", "Plans and runs network changes safely"],
  [/\b(cuts?|outages?|incidents?|faults?)\b/, "Incident Coordination Agent", "Network Operations Centre", "Coordinates restorations and keeps clients told"],
];
const SKILL_OF = { call: "phone_call", email: "email", sms: "sms", whatsapp: "whatsapp", d365: "d365_case", d365record: "d365_case", record: "d365_case", partner: "partners", data: "knowledge", decide: "knowledge", human: "handover", wait: "scheduling", parallel: "scheduling", task: "scheduling", subprocess: "scheduling" };
const hash = (text) => [...String(text)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Which of the seven stands in for the hired agent while its process is checked (the closest job). */
function standInFor(text) {
  const t = text.toLowerCase();
  if (/\b(cut|outage|incident|fault|planned works?|maintenance)\b/.test(t)) return "operations";
  if (/\b(dispute|billing|invoice|renew\w*|review|quarterly|claim)\b/.test(t)) return "finance";
  if (/\b(joiner|onboard\w*|new starter|new hire)\b/.test(t)) return "hr";
  if (/\b(colocation|central office|rack|access)\b/.test(t)) return "concierge";
  return "frontoffice";
}

/** The hired agent's profile from the words and the process it runs (no AI): its role, skills, autonomy and instructions. */
function ruleAgent(text, scenario) {
  const t = ` ${text.toLowerCase()} `;
  const [, title, department, does] = HIRE_ROLES.find(([re]) => re.test(t)) ?? [null, "Process Coordination Agent", "Operations", "Runs the process end to end"];
  const steps = scenario.steps;
  const mine = steps.filter((s) => s.agent === NEW_AGENT);
  const nameOf = (key) => AGENTS[key]?.name ?? key;
  const partnerNames = (id) => ({ "ashghal-permits": "Ashghal", "gulf-fiberworks": "Gulf FiberWorks", "kahramaa-grid": "Kahramaa", "cra-reporting": "the CRA", "ooredoo-noc": "Ooredoo's NOC", "vodafone-noc": "Vodafone's NOC" })[id] ?? id;
  const own = new Set([config.hotel.name, industry.active().brand?.name].filter(Boolean));
  const clientTo = steps.find((s) => ["email", "sms", "whatsapp"].includes(s.type) && CONTACTS[s.to] && !own.has(CONTACTS[s.to].organisation))?.to;
  const client = clientTo ? (CONTACTS[clientTo].organisation ?? CONTACTS[clientTo].name) : null;
  const parts = [];
  const clauses = [];
  const planner = steps.find((s) => s.type === "data" && s.agent !== NEW_AGENT);
  if (planner) {
    parts.push(`plans with ${nameOf(planner.agent)}`);
    clauses.push(`${nameOf(planner.agent)} plans it`);
  }
  for (const s of steps.filter((x) => x.type === "partner")) {
    parts.push(s.partner === "ashghal-permits" ? `gets permits through ${nameOf(s.agent)} and Ashghal` : s.partner === "gulf-fiberworks" ? `books Gulf FiberWorks through ${nameOf(s.agent)}` : `works with ${partnerNames(s.partner)} over A2A`);
    clauses.push(s.partner === "ashghal-permits" ? `${nameOf(s.agent)} gets the permits from Ashghal` : s.partner === "gulf-fiberworks" ? `${nameOf(s.agent)} books Gulf FiberWorks` : `${s.agent === NEW_AGENT ? "you work" : `${nameOf(s.agent)} works`} with ${partnerNames(s.partner)} over A2A`);
  }
  if (steps.some((s) => s.type === "approval")) {
    parts.push("asks a manager to approve the spend");
    clauses.push("a manager approves the spend");
  }
  if (steps.some((s) => s.type === "human" && s.agent === "transport")) {
    parts.push("has the field engineer test the work");
    clauses.push("the field engineer tests the work");
  }
  const join = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? ""));
  const teamWork = [...new Set(parts)];
  const teamClauses = [...new Set(clauses)];
  const logs = steps.some((s) => s.type === "d365record" || s.type === "d365");
  const summary = join([...teamWork, client ? `keeps ${client} informed` : null, logs ? "logs every milestone in Dynamics 365" : null].filter(Boolean)) || "keeps everyone informed";
  const skills = [...new Set([...mine.map((s) => SKILL_OF[s.type]), "handover"].filter((k) => k && SKILLS[k]))];
  if (!skills.includes("email")) skills.unshift("email");
  const languages = ["English", "Arabic", ...LANGUAGES.filter((l) => !["English", "Arabic"].includes(l) && t.includes(l.toLowerCase()))];
  const org = industry.active().brand?.short ?? config.hotel.name;
  const people = [...(industry.active().contacts ?? []), ...Object.values(CONTACTS).filter(inEdition)];
  const manager = (people.find((c) => /duty noc manager/i.test(c.role ?? "")) ?? people.find((c) => /duty manager/i.test(c.role ?? "")))?.name ?? "the duty manager";
  return {
    name: "",
    title,
    department,
    summary: clip(`${does} end to end: ${summary}.`, 300),
    persona: [
      `You are {name}, ${org}'s ${title} in the ${department} team.`,
      `You run "${scenario.name}" end to end with the AI workforce${teamClauses.length ? `: ${join(teamClauses)}` : ""}.`,
      `You tell ${client ?? "everyone involved"} what is done, what comes next and when, in plain words${logs ? ", and you record every milestone in Dynamics 365" : ""}.`,
      `You ask ${manager} before anything is spent or committed, and you never promise a date the field teams have not agreed.`,
      "You never share one client's details with another, and you hand over to a person when something is unclear.",
    ].join(" "),
    skills,
    voice: "",
    autonomy: { mode: steps.some((s) => s.type === "approval") ? "approve" : "auto", spendLimitQar: 0 },
    languages,
  };
}

/** The hired agent's steps checked with its stand-in in its place: the process normalised, with the new agent's key back. */
function checkHired(process, standIn) {
  const p = process && typeof process === "object" ? process : {};
  const steps = Array.isArray(p.steps) ? p.steps : [];
  const mine = new Set(steps.filter((s) => s?.agent === NEW_AGENT).map((s) => s.id));
  const leads = p.leadAgent === NEW_AGENT || !p.leadAgent;
  const { scenario, warnings } = checkScenario({ ...p, leadAgent: leads ? standIn : p.leadAgent, steps: steps.map((s) => (mine.has(s?.id) ? { ...s, agent: standIn } : s)) }, "SC-000000");
  const { id: _id, ...out } = scenario;
  return { scenario: { ...out, ...(leads ? { leadAgent: NEW_AGENT } : {}), steps: out.steps.map((s) => (mine.has(s.id) ? { ...s, agent: NEW_AGENT } : s)) }, warnings };
}

/**
 * "Hire an agent for this process": from one description, a new specialist agent and the process it runs, neither
 * saved: { agent, scenario, warnings, source, key }. The process names the new agent "@new" (NEW_AGENT) wherever it
 * acts; the studio creates the agent first, swaps in its key and saves the process. With the AI model, both come from
 * one answer: the process made valid where it can be without asking anyone, sent back once with any problems left,
 * and the agent's missing parts filled from the words. Without the model, when it cannot answer, or when its process
 * still needs too many fixes, both come from the words by rules. What is returned always passes the checks.
 */
export async function draftHire(description) {
  const text = clip(description, 1200);
  if (text.length < 20) throw Object.assign(new Error("Describe the job and the process in a few sentences: what the agent runs, with whom, and what it delivers"), { status: 400 });
  const standIn = standInFor(text);
  const { existing, free } = namesAndVoices();
  const seed = hash(text);
  let tooManyFixes = false;
  if (aiReady()) {
    try {
      const messages = [
        {
          role: "system",
          content: `You hire a new AI agent for the AI workforce of ${hotelContext()} and design the process it runs, together. The team today: ${team()}.
Return JSON only: {"agent": {"name": "a first name not already used (${existing.join(", ")})", "title", "department", "summary": "1-2 sentences starting with a verb", "persona": "4-7 sentences in the second person (You are...)", "skills": [subset of ${JSON.stringify(Object.keys(SKILLS))}], "voice": one of ${JSON.stringify((free.length ? free : VOICES).map((v) => v.id))}, "autonomy": {"mode": one of ${JSON.stringify(Object.keys(AUTONOMY))}, "spendLimitQar": number}, "languages": [subset of ${JSON.stringify(LANGUAGES)}]}, "process": the process in this shape: ${scenarioSchema()}}
The new agent is "${NEW_AGENT}": use it as the process's leadAgent and on the steps it does itself (coordination, messages, records, waits, decisions); give specialist work to the team's agents whose job it is. What you can use: ${JSON.stringify(designContext())}. 4-20 steps; every path ends in an "end" step; an approval before money is spent; a step that writes to "record" (the record's contact) needs "subject": {"type":"record","source": a list key,"recordId":null}.`,
        },
        { role: "user", content: text },
      ];
      const out = await modelDraft(messages, { text, hire: NEW_AGENT, pick: (o) => [o?.process, o?.scenario].find((x) => x && typeof x === "object" && !Array.isArray(x)) ?? (Array.isArray(o?.steps) ? o : null), check: (p) => checkHired(p, standIn) });
      return { agent: hiredAgent(out.out?.agent, text, out.scenario, { existing, free }, seed), scenario: out.scenario, warnings: [...adjustedNote(out.fixes), ...out.warnings], source: "ai", key: NEW_AGENT };
    } catch (error) {
      tooManyFixes = error.status === 422;
      console.warn(`[studio] the AI could not draft the hire (${clip(error.message, 300)}); drafting it by rules`);
    }
  }
  const draft = ruleDraft(text, { hire: { key: NEW_AGENT, standIn } });
  const profile = ruleAgent(text, draft.scenario);
  const agent = agentFrom(profile, { existing, free }, seed);
  // A voice that suits the name (the labels say "female" or "male"), no agent or stand-in uses yet.
  const gender = MALE_NAMES.has(agent.name) ? "male" : "female";
  agent.voice = (free.find((v, i) => i >= seed % Math.max(1, free.length) && v.label.includes(` · ${gender}`)) ?? free.find((v) => v.label.includes(` · ${gender}`)) ?? free[0] ?? VOICES[0]).id;
  agent.persona = profile.persona.replace("{name}", agent.name);
  const note = tooManyFixes
    ? "The AI's draft needed too many fixes, so the agent and its process come from your words by rules: check them before hiring."
    : aiReady()
      ? "The AI model could not draft it just now, so the agent and its process come from your words by rules: check them before hiring."
      : "Drafted from your words without the AI model (it is not configured here): check the agent and its process before hiring.";
  return { agent, scenario: draft.scenario, warnings: [note, ...draft.warnings.filter((w) => !/without the AI model|could not draft/.test(w))], source: "rules", key: NEW_AGENT };
}

/** The AI's agent as the studio saves it, its missing parts (what it does, its instructions, skills, languages) from the words and its process. */
function hiredAgent(result, text, scenario, names, seed) {
  const agent = agentFrom(result, names, seed);
  const profile = ruleAgent(text, scenario);
  if (!clip(result?.title, 80)) agent.title = profile.title;
  if (!clip(result?.department, 80)) agent.department = profile.department;
  if (!agent.summary) agent.summary = profile.summary;
  if (!agent.persona) agent.persona = profile.persona.replace("{name}", agent.name);
  if (!agent.skills.length) agent.skills = profile.skills;
  if (!agent.languages.length) agent.languages = profile.languages;
  return agent;
}

/** One reply from an agent in the studio's test chat, as it would answer at work. */
export async function testAgent(key, messages) {
  const agent = AGENTS[key];
  if (!agent) throw Object.assign(new Error("Agent not found"), { status: 404 });
  return { reply: await answer(agent, messages, agentMemory.brief(key, {})), agent: { key, name: agent.name } };
}

/** "Try it": a reply from an agent that is not created yet, from the profile in the editor (nothing is saved). */
export async function tryAgent(profile, messages) {
  const p = profile && typeof profile === "object" ? profile : {};
  const agent = {
    name: clip(p.name, 40) || "the new agent",
    title: clip(p.title, 80) || "AI Agent",
    department: clip(p.department, 80),
    summary: clip(p.summary, 300),
    persona: String(p.persona ?? "").trim().slice(0, 2000),
    skills: (Array.isArray(p.skills) ? p.skills : []).filter((s) => Object.hasOwn(SKILLS, s)),
    autonomy: { mode: Object.hasOwn(AUTONOMY, p.autonomy?.mode) ? p.autonomy.mode : "approve", spendLimitQar: Math.max(0, Math.min(1_000_000, Math.round(Number(p.autonomy?.spendLimitQar) || 0))) },
    languages: (Array.isArray(p.languages) ? p.languages : []).filter((l) => LANGUAGES.includes(l)),
  };
  return { reply: await answer(agent, messages, ""), agent: { key: null, name: agent.name } };
}

async function answer(agent, messages, memory) {
  const history = (Array.isArray(messages) ? messages : [])
    .slice(-12)
    .map((m) => ({ role: m?.role === "assistant" ? "assistant" : "user", content: clip(m?.content, 800) }))
    .filter((m) => m.content);
  if (!history.length || history.at(-1).role !== "user") throw Object.assign(new Error("Write a message for the agent"), { status: 400 });
  const who = capabilityBrief({ ...agent, custom: true, skills: agent.skills ?? [] });
  const system = `You are ${agent.name}, the ${agent.title} of ${hotelContext()}, in the ${agent.department || "operations"} team. You are an AI agent in a team of AI agents: ${team()}.
This is a test conversation in the Agent Studio with management. Answer as you would at work: concise (2-5 sentences), concrete, honest about what you can and cannot do. If something needs another agent, say who.
${who ? `\n# Who you are\n${who}\n` : ""}${agent.summary ? `\n# Your job\n${agent.summary}\n` : ""}${memory ? `\n${memory}\n` : ""}`;
  const reply = await chatText([{ role: "system", content: system }, ...history], { maxTokens: 2000 });
  return reply.trim() || "(no answer)";
}

/** Guests a draft can be about (for the editor). */
export const draftGuests = () => crm.list().filter((g) => !isAutopilot(g)).map((g) => ({ id: g.id, name: g.fullName }));
