import { randomBytes } from "node:crypto";
import { config } from "../config.js";
import { hotelClock } from "../clock.js";
import { hotelToday } from "../crm.js";
import { AGENTS, ownOrganisation } from "../personas.js";
import { capabilityBrief } from "../skills.js";
import { agentMemory } from "../agent-memory.js";
import { industry } from "../industry.js";
import { say, wordingNote } from "../vocabulary.js";

export const nowIso = () => new Date().toISOString();
export const dohaTime = (iso, options) => new Date(iso).toLocaleString("en-GB", { timeZone: config.hotel.timeZone, ...options });
// Times the agents say and write follow the hotel clock (which a presenter can move in demo mode).
export const stamp = () => `${dohaTime(nowIso(), { day: "numeric", month: "short" })}, ${hotelClock.hhmm()}`;
export const clockTime = () => hotelClock.hhmm();
export const dateLabel = (ymd) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const addDays = (ymd, days) => {
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
export const clip = (value, max) => (value == null ? null : String(value).trim().slice(0, max) || null);
/** Mission states that are over: a new report starts a new mission. */
export const CLOSED = new Set(["completed", "cancelled", "rejected"]);
/** A description with what the guest added later (unless it says nothing new). */
export const addDetail = (before, more) => (!more || String(before ?? "").toLowerCase().includes(String(more).toLowerCase()) ? before : clip(`${before} · ${more}`, 400));
export const plural = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;
export const newId = (prefix, bytes = 3) => `${prefix}-${randomBytes(bytes).toString("hex").toUpperCase()}`;
export const firstName = (name) => String(name).replace(/^((Mr|Ms|Mrs|Miss|Dr|Eng|Prof|Capt|Sheikh|Sheikha|Sir)\.?\s+)+/i, "").split(" ")[0];
// A colleague by first name; an account named after a role ("System Administrator") by its full name.
export const callName = (name) => (/\b(admin|administrator|system|service|desk|team|office|reception|support|account|dispatch|reservations|bookings|operations|control|centre|center)\b/i.test(String(name ?? "")) ? String(name).trim() : firstName(name ?? ""));

export const QUEUED_NOTE = " · queued: sends automatically (email limit)";

/** Relay step for an email: an email waiting for the ACS Email limit counts as done and goes out on its own. */
export function emailStep(email, sentDetail) {
  if (email.blocked) return { status: "failed", detail: email.reason, blocked: true };
  if (email.status === "sent") return { status: "done", detail: sentDetail, emailId: email.id };
  if (email.status === "queued" || email.status === "sending") return { status: "done", detail: `${sentDetail}${QUEUED_NOTE}`, emailId: email.id };
  if (email.status === "preview") return { status: "preview", detail: `Preview only (${email.reason})`, emailId: email.id };
  if (email.status === "simulated") return { status: "done", detail: `${sentDetail} (practice run: recorded, not sent)`, emailId: email.id };
  if (email.status === "cancelled") return { status: "skipped", detail: `Not sent: ${email.reason}` };
  return { status: "failed", detail: `Not sent: ${email.reason ?? "email error"}`, emailId: email.id };
}

export const END_CALL = {
  type: "function",
  name: "end_call",
  description: "End the call. Call this only after you have said goodbye.",
  parameters: {
    type: "object",
    properties: {
      outcome: { type: "string", enum: ["completed", "declined", "callback_requested", "voicemail"] },
      summary: { type: "string", description: "One or two sentences in English for the operations log." },
    },
    required: ["outcome", "summary"],
  },
};

/** Call control for a three-way call: the agent brings a partner into the live call (ACS add participant) and back out. */
export const conferenceTools = (contact) => [
  {
    type: "function",
    name: "add_to_call",
    description: `Add ${contact.name} (${[contact.role, contact.organisation].filter(Boolean).join(", ")}) to this live call as a third participant, so all three of you can talk. The current caller stays on the line.`,
    parameters: { type: "object", properties: { reason: { type: "string", description: "Why, in a few words of English." } }, required: ["reason"] },
  },
  {
    type: "function",
    name: "remove_from_call",
    description: `Take ${firstName(contact.name)} off the call once everything is agreed and you have thanked them. The current caller stays on the line.`,
    parameters: { type: "object", properties: {} },
  },
];

function clock() {
  const { timeZone } = config.hotel;
  const now = new Date();
  return {
    today: now.toLocaleDateString("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }),
    iso: hotelToday(),
    time: hotelClock.hhmm(),
  };
}

/** Phone manner shared by every agent-to-person call; each playbook supplies the goal, facts and steps. */
export function agentBrief({ agent, contact, goal, facts, steps, rules = [] }) {
  const { today, iso, time } = clock();
  const team = Object.values(AGENTS)
    .filter((a) => a.key !== agent.key)
    .map((a) => `${a.name} (${a.title})`)
    .join(", ");
  const site = config.hotel.terms?.site ?? industry.active().terms?.site ?? "hotel";
  const where = contact.organisation && !ownOrganisation(contact.organisation) ? `at ${contact.organisation}` : `at the ${site}`;
  const greeting = ownOrganisation(contact.organisation) ? `Hello ${firstName(contact.name)}` : "Hello";
  const who = capabilityBrief(agent);
  const contactKey = contact.key?.startsWith("guest:") ? null : contact.key;
  const guestId = contact.key?.startsWith("guest:") ? contact.key.slice(6) : null;
  const memory = agentMemory.brief(agent.key, { contact: contactKey, guestId });
  // Playbooks write in the hotel's words: the brief speaks the edition's, and says which words it uses instead.
  const note = wordingNote(config.hotel.vocab, config.hotel.name);
  return `${say(`# Role
You are ${agent.name}, the ${agent.title} of ${industry.orgLine()}. You are an AI agent and part of a team of AI agents: ${team}. You are on an OUTBOUND PHONE CALL to ${contact.name}, ${contact.role} ${where}. Today is ${today} (${iso}); the local time in Doha is ${time}.
${who ? `\n# Who you are\n${who}\n` : ""}${memory ? `\n${memory}\n` : ""}

# Goal of this call
${goal}

# Facts for this call
${facts.filter(Boolean).map((fact) => `- ${fact}`).join("\n")}

# How the call goes
- Wait for them to answer, then introduce yourself: "${greeting}, this is ${agent.name}, the ${site}'s AI ${agent.title.replace(/ Agent$/, "").toLowerCase()} agent; this call is recorded."
${steps.map((step) => `- ${step}`).join("\n")}
- If they ask you something, answer it (or say who will follow up) before you wrap up.
- Then thank them, say goodbye and call end_call.

# Style
- Professional, warm and concise: one or two short sentences per turn. Give the key facts once in one turn; repeat only what they ask about.
- Say times, numbers and amounts naturally.

# Rules
- Share only what this task needs; never share a guest's bill or other personal details.
- If asked, say clearly that you are an AI agent.
${rules.map((rule) => `- ${rule}`).join("\n")}`.trim())}${note ? `\n\n${note}` : ""}`;
}

/** Rehearsal persona for the person being called, played by a second Voice Live session. */
export function standInBrief({ contact, greeting, situation, behaviour, intro }) {
  const name = contact.standIn?.name ?? contact.name;
  const role = contact.standIn?.title ?? contact.role;
  const where = contact.organisation && !ownOrganisation(contact.organisation) ? ` at ${contact.organisation}` : ` at ${config.hotel.name}`;
  return say(`${intro ?? `You are ${name}, ${role}${where}, in Doha.`} You are answering your phone.
- When the call connects, answer in one short sentence: "${greeting ?? `${name} speaking.`}"
- The situation: ${situation}
- How you respond: ${behaviour}
- Speak naturally and briefly, one or two sentences per turn, in English. Do not repeat what the caller already said. When they say goodbye, say goodbye.`);
}
