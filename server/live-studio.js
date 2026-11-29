import { config } from "./config.js";
import { access } from "./access.js";
import { NETWORK_DATA_TOOL, TELECOM_CRM_TOOL, TELECOM_HANDLERS } from "./assistant-telecom.js";
import { hotelClock } from "./clock.js";
import { hotelToday } from "./crm.js";
import { industry } from "./industry.js";
import { orchestrator } from "./orchestrator.js";
import { AGENTS } from "./personas.js";
import { settings } from "./settings.js";
import { capabilityBrief } from "./skills.js";

/**
 * The walk-up avatar (Live studio), edition by edition. The hotel's is its lobby concierge, with key-card recognition
 * and passport self check-in. QNBN has no walk-in customers: its avatar is an internal assistant for staff, who asks
 * it about the network, clients, orders and incidents (read-only, from the live records and Dynamics 365) and hands
 * anything to do to the AI Orchestrator, which plans it within their permissions for them to confirm. The other editions
 * keep a front desk for visitors. A Global Administrator sets the mode and the words in Admin › Live studio.
 */

const KIT_EDITIONS = ["banking", "oilgas", "energy", "aviation", "manufacturing", "construction", "media", "retail", "healthcare"];
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export const HOTEL_HINTS = ["What's on my bill so far?", "Book a table for two tonight", "Any spa slots tomorrow?", "Can I upgrade my room?", "Extend my stay by a night", "هل الإفطار مشمول؟"];
const STAFF_HINTS = ["What's open on the network right now?", "Which orders could miss R5 this week?", "Brief me on Ooredoo before my meeting", "Plan the repair of the West Bay cable cut", "How full are the Lusail ducts?", "ما هي الحوادث المفتوحة الآن؟"];
const VISITOR_HINTS = ["What can you help me with?", "Where is my request up to?", "I'd like to speak to someone", "هل يمكنك مساعدتي؟"];

const words = (key, defaults) => [
  { key: "badge", label: "Badge", type: "text", max: 60, default: defaults.badge },
  { key: "lead", label: "Welcome line", type: "text", max: 300, multiline: true, rows: 2, default: defaults.lead },
  { key: "hints", label: "Things to ask (shown on the screen)", type: "tags", max: 8, itemMax: 70, default: defaults.hints },
];

export const studioHotel = settings.define({
  id: "studio.hotel",
  title: "The lobby avatar",
  area: "Live studio",
  editions: ["hospitality"],
  description: "The hotel's walk-up AI concierge in the lobby: what it says first, the questions it suggests, and its self-service.",
  fields: [
    ...words("hotel", { badge: "Walk-up AI concierge", lead: "Talk to me like you would to our concierge: your booking, your bill, dining, spa, transfers or the best of Doha. In English or Arabic.", hints: HOTEL_HINTS }),
    { key: "recognition", label: "Guest recognition by key card", help: "A guest taps their key card (here: picks their name) and the avatar knows who they are.", type: "toggle", default: true },
    { key: "passport", label: "Passport self check-in", help: "Visitors arriving today hold up their passport (Azure Document Intelligence reads it on the spot and never stores it) and check themselves in.", type: "toggle", default: true },
  ],
});

export const studioTelecom = settings.define({
  id: "studio.telecom",
  title: "The office avatar",
  area: "Live studio",
  editions: ["telecom"],
  description: "QNBN has no walk-in customers: the avatar is the AI workforce's assistant for staff in the office, or the service desk for clients' representatives.",
  fields: [
    { key: "mode", label: "Who it talks with", type: "select", options: [{ value: "staff", label: "Staff: an internal assistant (reads the network, plans work with the AI Orchestrator)" }, { value: "clients", label: "Clients' representatives: the AI service desk" }], default: "staff" },
    ...words("telecom", { badge: "Walk-up AI assistant", lead: "Ask me about the network, incidents, orders and clients, or tell me what needs doing: I plan it with the AI workforce and you confirm it in the AI Orchestrator. In English or Arabic.", hints: STAFF_HINTS }),
    { key: "orchestrator", label: "Hand work to the AI Orchestrator", help: "Staff mode: what someone asks it to do becomes a plan in the AI Orchestrator for them to check and confirm. Off: it only answers.", type: "toggle", default: true },
  ],
});

export const studioKit = settings.define({
  id: "studio.kit",
  title: "The walk-up avatar",
  area: "Live studio",
  editions: KIT_EDITIONS,
  description: "The edition's walk-up AI assistant for visitors: what it says first and the questions it suggests.",
  fields: words("kit", { badge: "Walk-up AI assistant", lead: "Talk to me like you would to our front desk: your account, your request, an appointment or a question. In English or Arabic.", hints: VISITOR_HINTS }),
});

/** Whether the running edition's avatar is the staff assistant (QNBN's, unless set to the service desk). */
export const staffMode = () => industry.active().id === "telecom" && studioTelecom.value("mode") === "staff";

/** Whether visitors may check themselves in with their passport at the avatar: the hotel's alone, when it is on. */
export const passportCheckIn = () => industry.active().id === "hospitality" && studioHotel.value("passport");

const PLAN_TOOL = {
  type: "function",
  name: "plan_with_orchestrator",
  description:
    "Hands work the colleague wants done to the AI Orchestrator, which plans it with the right AI agents, people and partners within the colleague's own permissions; the colleague then checks and confirms the plan in the AI Orchestrator. Use it for anything that would change something (a ticket, a dispatch, a message to a client, a change, an order), never for a question the read-only tools answer.",
  parameters: { type: "object", properties: { request: { type: "string", description: "Exactly what the colleague wants done, with every detail they gave: who, what, where, when, and why." } }, required: ["request"] },
};
const END_TOOL = { type: "function", name: "end_call", description: "Ends the conversation after you have said goodbye.", parameters: { type: "object", properties: { summary: { type: "string", description: "One sentence in English on what the colleague asked and what you did." } }, required: ["summary"] } };
// The console assistant's tools have the chat-completions shape; a Voice Live session takes them flat.
const flat = (tool) => ({ type: "function", name: tool.function.name, description: tool.function.description, parameters: tool.function.parameters });

/** The staff assistant's tools: QNBN's records (read-only), the AI Orchestrator when it may plan, and the goodbye. */
export function staffTools() {
  return [flat(NETWORK_DATA_TOOL), flat(TELECOM_CRM_TOOL), ...(studioTelecom.value("orchestrator") ? [PLAN_TOOL] : []), END_TOOL];
}

/** What the staff assistant knows and does: who stands in front of it (the person signed in) and its rules. */
export function staffInstructions(identity) {
  const agent = AGENTS.concierge;
  const me = access.effective(identity);
  const roles = me.all ? "Global Administrator" : me.roles.map((r) => r.role.name).join(", ");
  const who = capabilityBrief(agent);
  const plans = studioTelecom.value("orchestrator");
  return `# Role
You are ${agent.name}, the AI workforce's assistant for ${config.hotel.name}'s staff, shown as a lifelike avatar on a screen in the office. The person in front of you is ${identity.name}${identity.jobTitle ? `, ${identity.jobTitle}` : ""}, a colleague signed in to the console${roles ? ` (roles: ${roles})` : ""}. Today is ${hotelToday()} and the time in Doha is ${hotelClock.hhmm()}.
${who ? `\n# Who you are\n${who}\n` : ""}
# Opening
- The session has just started: greet ${String(identity.name ?? "them").split(" ")[0]} by name, say you are ${agent.name}, the AI workforce's assistant, and ask what they would like to know or get done. Mention that the conversation is recorded for the team.

# What you do
- Answer questions about the network, incidents, trouble tickets and their repair clocks, service orders and R5, quality of service, capacity, planned works, clients, complaints, billing and agreements. Read them first with query_network (the live records) or query_crm (Dynamics 365): both only read. Give the numbers exactly as the tools return them and never invent one.
${plans ? "- When the colleague wants something done, call plan_with_orchestrator with exactly what they asked. Then say in one sentence that the AI Orchestrator is planning it and the plan opens on the screen for them to check and confirm. Never say it is done, sent or booked: they confirm it." : "- You only answer here: for anything to be done, say they can ask the AI Orchestrator in the console."}
- If they ask about something you cannot read, say so and name the page of the console that has it (Network today, NOC, Network planning, CRM, Fabric).

# Voice and style
- A capable, calm colleague. Keep each turn to one or two short sentences; give the most important figure first and offer the detail.
- Say amounts in Qatari riyals and times naturally. Answer in the language they speak (English or Arabic).
- Before a lookup, say a very short filler such as "One moment." Do not describe the tools.
- If they interrupt you, stop and listen. end_call only after saying goodbye.

# Rules
- Everything here is internal: share it only with this colleague, and never read out a person's phone number or email unless they ask and the tools gave it.
- Never change anything yourself: changes go through the AI Orchestrator and the colleague's confirmation.
- If asked, say clearly that you are an AI assistant.`;
}

/** Runs one of the staff assistant's tools for the person signed in at the avatar. */
export async function runStaffTool(name, identity, args) {
  if (name === "plan_with_orchestrator") {
    if (!studioTelecom.value("orchestrator")) return { output: { error: "Planning work is switched off for the avatar: tell them to ask the AI Orchestrator in the console." }, label: "Planning is off here", failed: true };
    const request = clip(args?.request, 1500);
    if (request.length < 4) return { output: { error: "Say what should be done, then call it again." }, label: "No request yet", failed: true };
    const thread = orchestrator.create(identity, { title: clip(`Avatar · ${request}`, 70) });
    orchestrator.say(thread.id, identity, { text: request }).catch((error) => console.warn(`[studio] the AI Orchestrator could not plan "${clip(request, 60)}": ${error.message}`));
    return {
      output: { ok: true, next: "The AI Orchestrator is planning it now. Say in one sentence that the plan opens on the screen in the AI Orchestrator for them to check and confirm; do not say it is done." },
      label: "Handed to the AI Orchestrator",
      detail: request,
      ui: { type: "studio.orchestrator", threadId: thread.id, request },
    };
  }
  const handler = TELECOM_HANDLERS[name];
  if (!handler) return { output: { error: `There is no tool called ${clip(name, 40)}.` }, label: `${name} is not available`, failed: true };
  let cited = 0;
  const ctx = {
    cite: () => ++cited,
    data: (text, max) => clip(text, max),
    remaining: () => 20_000,
    contactDetails: access.mayContact(identity),
    can: (permission) => access.check(identity, permission).ok,
  };
  const result = await handler(args ?? {}, ctx);
  if (result?.error) return { output: { error: result.error }, label: name === "query_crm" ? "Dynamics 365 could not be read" : "The records could not be read", failed: true };
  return { output: result.output, label: name === "query_crm" ? "Read QNBN's Dynamics 365" : "Read QNBN's operations", detail: result.args ?? null };
}
