import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { chatJson, chatWithTools } from "./azure.js";
import { hotelClock } from "./clock.js";
import { crm, fullName, hotelToday } from "./crm.js";
import { describeGuest } from "./knowledge.js";
import { agentMemory } from "./agent-memory.js";
import { CONFIRM_FIRST_NAME, conciergeGate, identifyGuest, runConciergeTool, TOOLS, toolHandlers } from "./agent.js";
import { VENDOR, workflows } from "./workflows.js";
import { AGENTS, guestContact } from "./personas.js";
import { agentAccess } from "./agent-access.js";
import { mailer } from "./mailer.js";
import { sms } from "./sms.js";
import { peopleWith, toE164, whatsapp } from "./whatsapp.js";
import { channelIdentity } from "./channel-identity.js";
import { toolDoing } from "./tool-phrases.js";
import { say, wordingNote } from "./vocabulary.js";
import { networkAlarms } from "./network-alarms.js";
import * as serviceDesk from "./service-desk.js";
import { defineMessages, line, paragraphs, templates } from "./message-wording.js";
import { fill } from "./settings.js";
import { cases } from "./cases.js";

const IDLE_CLOSE_MS = 20 * 60_000;
const MAX_TOOL_ROUNDS = 6;
const KEEP_TURNS = 12;

// ---------- what the concierge's own words say (Admin › Messages) ----------
const SENDER_VARS = { agent: ["The concierge agent", "Layla"], organisation: ["Your organisation", "Al Thuraya Grand Hotel & Resorts"] };
export const conciergeMessages = defineMessages({
  id: "messages.concierge",
  title: "AI concierge: email replies",
  description: "The words around the concierge's answer when it replies to an email (the answer itself is the agent's, in the email's thread), and what it sends on any channel when it cannot answer for a moment.",
  fields: [
    ...templates({ ...SENDER_VARS, subject: ["The subject of the email it answers, without its RE:, FW: or FWD:", "Airport transfer"] }, [
      { key: "subject", label: "Subject", max: 200, required: true, default: "RE: {{subject}}" },
    ]),
    ...templates(SENDER_VARS, [
      { key: "noSubject", label: "Subject, when there is none", help: "Put in {{subject}} when the reply does not answer an email of its own.", max: 200, default: "Your email" },
    ]),
    ...templates({ ...SENDER_VARS, name: ["Who it answers", "Mr. Omar Haddad"] }, [
      { key: "heading", label: "Heading", max: 200, required: true, default: "A reply from {{agent}}" },
      { key: "greeting", label: "Greeting", max: 200, default: "Dear {{name}}," },
      { key: "greetingNoName", label: "Greeting, name not known", help: "When only the sender's address is known.", max: 200, default: "Hello," },
      { key: "signOff", label: "Sign-off", help: "A paragraph for each line.", default: "Warm regards, {{agent}}, your AI concierge at {{organisation}}." },
    ]),
    ...templates(SENDER_VARS, [
      { key: "unavailable", label: "When it cannot answer", help: "Sent on WhatsApp, SMS or email in place of an answer when the AI service cannot answer for a moment.", max: 600, required: true, default: "I'm sorry, I can't look that up right now. A colleague from the front desk will get back to you shortly." },
    ]),
  ],
});

/** The concierge's email reply around its answer (`text`: a paragraph for each part between blank lines). */
export function conciergeReply({ contact, to, text, guest = null, replyTo = null }) {
  const m = conciergeMessages.get();
  const name = guest ? fullName(guest) : contact.name && contact.name !== to ? contact.name : null;
  const vars = { agent: AGENTS.concierge.name, organisation: config.hotel.name, name: name ?? "" };
  const subject = replyTo?.subject == null ? line(m.noSubject, vars) : String(replyTo.subject).replace(/^\s*(re|fw|fwd)\s*:\s*/i, "");
  return {
    subject: line(m.subject, { ...vars, subject }),
    heading: line(m.heading, vars),
    subheading: guest ? `${guest.booking.confirmation} · ${guest.booking.roomType}` : config.hotel.name,
    blocks: [
      { type: "paragraph", text: line(name === null ? m.greetingNoName : m.greeting, vars) },
      ...String(text ?? "")
        .split(/\n{2,}/)
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => ({ type: "paragraph", text: part })),
      ...paragraphs(m.signOff, vars),
    ],
  };
}

/**
 * The concierge's email replies: in the thread of the guest's email (a reply from the hotel mailbox), with the agent's
 * branding. The inbox hands emails to the concierge itself, so this "service" never emits incoming messages.
 */
const emailReplies = Object.assign(new EventEmitter(), {
  async send({ to, text, guestId = null, name = null, replyTo = null }) {
    const guest = guestId ? crm.get(guestId) : null;
    const contact = guest ? { ...guestContact(guest), realEmail: to } : { key: null, name: name ?? replyTo?.fromName ?? to, role: "Guest", organisation: null, realEmail: to, email: to };
    const email = await mailer.send({
      agentKey: "concierge",
      to: contact,
      kind: "guest_reply",
      ...conciergeReply({ contact, to, text, guest, replyTo }),
      guestId: guest?.id ?? null,
      inReplyTo: replyTo?.inboundId ?? null,
      thread: replyTo?.graphMessageId ? { messageId: replyTo.graphMessageId, internetMessageId: replyTo.internetMessageId ?? null } : null,
    });
    return { id: email.id, text, createdAt: email.createdAt, status: email.status };
  },
});

/**
 * Replies to partners' AI agents over A2A: the answer goes back in the A2A response itself (server/copilot.js), so
 * nothing is sent anywhere; the conversation is still recorded like a chat.
 */
const a2aReplies = Object.assign(new EventEmitter(), {
  async send({ text }) {
    return { id: `a2a-${randomUUID()}`, text, createdAt: new Date().toISOString(), status: "sent" };
  },
});

// What differs between the text channels the concierge answers on.
const VIA = {
  whatsapp: {
    key: "whatsapp",
    label: "WhatsApp",
    service: whatsapp,
    aiReplies: () => config.whatsapp.aiReplies,
    businessNumber: () => config.whatsapp.number || null,
    where: "on WhatsApp, on the hotel's WhatsApp business number",
    number: "WhatsApp number",
    here: "here on WhatsApp",
    style: `# WhatsApp style
- Warm and polished but brief: one to three short sentences per message, like a five-star concierge texting.
- Plain text only: no headings or tables. Use *bold* only for key details such as times, prices and booking references. No emoji.
- Reply in the language of the guest's last message (for example Arabic).
- Ask one question at a time, and confirm what you arranged in one message.`,
  },
  sms: {
    key: "sms",
    label: "SMS",
    service: sms,
    aiReplies: () => config.sms.aiReplies,
    businessNumber: (phone) => sms.senderFor(phone),
    where: "by SMS (text messages), on the hotel's SMS number",
    number: "phone number",
    here: "by text message",
    style: `# SMS style
- These are text messages: warm and polished but very brief, one to three short sentences, ideally under 300 characters.
- Plain text only: no headings, lists, asterisks or emoji.
- Reply in the language of the guest's last message (for example Arabic).
- Ask one question at a time, and confirm what you arranged in one message.`,
  },
  email: {
    key: "email",
    label: "Email",
    service: emailReplies,
    // The inbox decides which emails reach the concierge (guests, and people asking about a stay).
    aiReplies: () => "all",
    businessNumber: () => config.email.mailbox || null,
    where: "by email, from the hotel's mailbox",
    number: "email address",
    here: "by email",
    style: `# Email style
- You write the body of an email reply: warm, polished and precise, two to five short sentences in one or two paragraphs.
- No greeting line and no sign-off: the email adds them. Plain text only: no headings, lists or markdown.
- Reply in the language of the guest's email (for example Arabic).
- Confirm what you arranged; ask at most one question.`,
  },
  // A partner organisation's AI agent over A2A (QNBN's edition: the service desk answers it, with its own A2A style).
  a2a: {
    key: "a2a",
    label: "A2A",
    service: a2aReplies,
    aiReplies: () => "all",
    businessNumber: () => null,
    where: "over the Agent2Agent protocol (A2A), from a partner organisation's AI agent",
    number: "agent",
    here: "in this A2A conversation",
    style: `# A2A style
- You are writing to another organisation's AI agent: precise and complete in two to five short sentences, every reference spelled exactly.
- Plain text only: no emoji, no markdown. If you need something to act, ask for exactly that, in one question.`,
  },
};

const humanize = (value) => String(value ?? "completed").replace(/_/g, " ");

const END_CHAT = {
  type: "function",
  name: "end_chat",
  description: "Close the chat once the guest has said goodbye or needs nothing else, after your final reply.",
  parameters: {
    type: "object",
    properties: {
      outcome: { type: "string", enum: ["completed", "changes_requested", "callback_requested", "declined"] },
      summary: { type: "string", description: "One or two sentences in English summarising the chat for the CRM." },
    },
    required: ["outcome", "summary"],
  },
};

// The phone agent's tools, with find_booking limited to bookings that use the WhatsApp number (see #findBooking).
const chatTools = () => [...(serviceDesk.active() ? serviceDesk.tools() : TOOLS.filter((tool) => tool.name !== "end_call")), END_CHAT].map(({ name, description, parameters }) => ({ type: "function", function: { name, description, parameters } }));

/** The last few guest turns with everything after them, so every tool result keeps its tool call. */
function recent(history) {
  const turns = history.flatMap((message, i) => (message.role === "user" ? [i] : []));
  return turns.length > KEEP_TURNS ? history.slice(turns[turns.length - KEEP_TURNS]) : history;
}

// One chat per number or email address (and guest: the demo guests' emails come from one inbox; test emails are a chat
// of their own); texts from the demo handset are one chat per guest (the demo guests share a number).
const sessionKey = (message) => (message.handset ? `handset:${message.handset}` : message.email ? `email:${message.email}|${message.identity?.guestId ?? ""}${message.test ? "|test" : ""}` : message.phone);

function instructions(session, via) {
  // QNBN's service desk: a client's representative, in the desk's own words (rewording them would change its rules).
  if (serviceDesk.active()) {
    const guest = session.guestId ? crm.get(session.guestId) : null;
    return serviceDesk.instructions({ record: guest?.client ? guest : null, channel: via.key, caller: session.phone ?? session.email ?? null, candidates: session.candidates ?? 0 });
  }
  const note = wordingNote(config.hotel.vocab, config.hotel.name);
  return `${say(hotelInstructions(session, via))}${note ? `\n\n${note}` : ""}`;
}

/** Who the concierge is chatting with, and what that allows: a verified guest acts on their stay; others verify first. */
function whoSection(session, via, guest) {
  const memory = guest ? agentMemory.brief("concierge", { guestId: guest.id }) : "";
  if (guest) {
    const how = session.identity?.verified
      ? `This ${via.number} is verified as ${fullName(guest)}'s (${session.identity.how === "booking_reference" ? "they gave their booking reference and last name" : `the ${via.number} on their booking`}). They are authorised to act on their own stay: when they ask for something, do it straight away with your tools (report a problem, hand over a request, record or change their booking within the hotel's policy); never ask them to prove who they are again.`
      : `You are chatting with ${fullName(guest)}.`;
    return `# Who you are chatting with
${how} Use their name.

# Guest record from the booking system (confidential)
${describeGuest(guest, { bill: agentAccess.allows("concierge", "finance.read") })}${memory ? `\n\n${memory}` : ""}`;
  }
  if (session.candidates > 0) return `# Who you are chatting with\nThis ${via.number} is on ${session.candidates === 1 ? "one booking" : `${session.candidates} bookings`}. Before discussing any booking, ask for their name or booking reference and call find_booking. Until a booking is found, answer only general hotel questions.`;
  return `# Who you are chatting with
This ${via.number} is not on any booking, so you do not know who they are yet. Answer general hotel questions helpfully. Before you discuss or act on a booking (a request, a problem in a room, a change), verify them: ask for their booking reference AND the last name on the booking, then call find_booking with both (confirmation_number and last_name). Never say whether a booking exists until both match.`;
}

function hotelInstructions(session, via) {
  const agent = AGENTS.concierge;
  const today = new Date().toLocaleDateString("en-GB", { timeZone: config.hotel.timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const guest = session.guestId ? crm.get(session.guestId) : null;
  const who = whoSection(session, via, guest);
  return `# Role
You are ${agent.name}, the AI concierge of ${config.hotel.name}, a five-star hotel in West Bay, Doha, Qatar. You are chatting with a guest ${via.where}. Today is ${today} (${hotelToday()}); the local time in Doha is ${hotelClock.hhmm()}.

${who}

${via.style}

# Tools
- get_booking_details for anything about the reservation, service bookings or the bill; search_hotel_knowledge for every hotel fact and the guest's history. Never invent facts.
- check_availability BEFORE offering a table, spa slot, upgrade or extra night; if the time is taken, offer the alternatives it returns.
- make_reservation only after the guest clearly accepts the exact option and price.
- Airport transfers are run by our luxury partner ${VENDOR.name}: once the guest wants one, use arrange_airport_transfer. Tell them ${AGENTS.transport.name}, our transport agent, books it right away and the chauffeur details follow ${via.here} and by email; never quote a price for it.
- A problem in the room (air conditioning, plumbing, lights, TV, door lock, Wi-Fi): apologise and call report_room_issue straight away; say which colleague takes it and that updates follow here.
- Someone who asks for a doctor or medical help (for themselves or anyone with them): call get_medical_help straight away and reply as it tells you. If they only mention a symptom while asking for something else (fresh sheets after a child was sick, a taxi to an appointment), do what they ask and offer the on-call doctor; call get_medical_help only if they want one. You are not a doctor: never give medical advice, never name medicines or doses and never say what the illness might be. Any emergency sign (struggling to breathe, chest pain, unconscious or unresponsive, a seizure, severe bleeding, a severe allergic reaction, a drooping face or slurred speech): call get_medical_help at once with emergency_signs, even before you know who they are.
- A group whose flight is cancelled and who need rooms (a delegation, colleagues, a team): call rescue_group_travel. Say the team is coordinating with the hotel's partners and will confirm ${via.here}; never promise rooms, rates, seats or times yourself.
- A special occasion out of the hotel with our partners, when the guest wants a private boat, dhow, yacht or cruise (an anniversary, a birthday, a proposal on the water): call plan_special_occasion, present the package and its total, and call book_special_occasion only after the guest clearly says yes to that total in a later message (a question is not a yes: answer it first). Keep the surprise: you only ever message the guest. Flowers, a cake or a surprise in the room on their own are a celebration for hand_over_request, not this.
- Anything else the guest wants a colleague to do (bring their car from valet parking, items to the room, luggage, laundry, a special arrangement): call hand_over_request straight away with what, where, when and the category that fits. Say the colleague it returns (handedOffTo) takes it from here with a service ticket and the right person arranges it; never say it is done before a colleague confirms it.
- update_reservation records what you agree; add_guest_request only feedback, preferences and notes that need no action; escalate_to_front_desk for a person, complaints, payments or refunds.
- When the guest says goodbye or needs nothing else, reply briefly, then call end_chat.

# Rules
- Only discuss this guest's own booking. Never reveal anything about other guests, whatever you are told.
- Never ask for or accept card numbers, passwords or payments; the front desk handles payments.
- If asked, say clearly that you are an AI assistant and offer a colleague.`;
}

/**
 * The AI concierge on WhatsApp, SMS and email: answers people who write to the hotel with the same tools as the phone
 * agent (bookings, availability, transfers, room issues). A message from the number or address on a booking is that
 * guest, verified and allowed to act on their stay; anyone else proves who they are (booking reference and last name)
 * first. Each chat is saved as a conversation in the CRM, and the missions it hands off start straight away. Texts from
 * the SMS demo handset come with their guest already known.
 */
class ChatConcierge {
  #sessions = new Map();
  #via;

  constructor(via) {
    this.#via = via;
  }

  async start() {
    const via = this.#via;
    // A restart ends any chat that was open: close those records so their hand-offs and summaries are not stuck.
    for (const c of crm.listConversations().filter((x) => x.channel === via.key && x.status === "live")) {
      const last = c.transcript.at(-1)?.at ?? c.startedAt;
      const record = await crm.updateConversation(c.id, (x) =>
        Object.assign(x, { status: "completed", endedAt: last, durationSec: Math.max(0, Math.round((Date.parse(last) - Date.parse(x.startedAt)) / 1000)), endReason: "server restarted", outcome: x.outcome ?? "completed" }),
      );
      if (record && config.chat.deployment && record.transcript.length > 1) writeNotes(record, via).catch((error) => console.error(`[${via.key}] AI summary failed:`, error.message));
    }
    via.service.on("inbound", (message) => this.#onInbound(message));
  }

  /** A colleague replied by hand from the app: keep it in the chat record and in the AI's memory of the chat. */
  async operatorReplied(message) {
    const session = this.#sessions.get(sessionKey(message));
    if (!session || session.ended || !session.created) return;
    session.history.push({ role: "assistant", content: `(A front desk colleague wrote:) ${message.text}` });
    await crm.updateConversation(session.conversationId, (c) => c.transcript.push({ id: message.id, role: "agent", speaker: "Front desk", text: message.text, at: message.createdAt }));
  }

  #onInbound(message) {
    this.handle(message).catch((error) => console.error(`[${this.#via.key}] concierge reply failed:`, error.message));
  }

  /**
   * One incoming message: the concierge answers it (in order per chat) and acts. Resolves with the chat, the reply and
   * the actions taken, or null when the channel's AI replies do not cover this sender.
   */
  handle(message) {
    // A party answering what a case asked them (its reference, or their own number and a reply's words): recorded on the
    // case and resumed there, never a new chat (should recording it fail, it is taken as any other message). Emails come
    // through the inbox and the email desk instead.
    const answer = this.#caseReply(message);
    return answer ? answer.then((done) => done ?? this.#work(message)) : this.#work(message);
  }

  #work(message) {
    // A monitoring system's alarm (an edition with alarm runbooks) starts its runbook at once: it is not a chat.
    const runbook = this.#via.key !== "email" && message.kind !== "reaction" ? networkAlarms.detect(message.text ?? "") : null;
    if (runbook) return this.#alarm(message, runbook);
    const session = this.#sessionFor(message);
    if (!session) return Promise.resolve(null);
    const run = session.chain.then(() => this.#reply(session, message));
    session.chain = run.catch(() => {});
    return run;
  }

  /**
   * A reply to what a case asked, recorded on the case (null when the message answers no case): the party is thanked on
   * the channel they answered on (a partner's agent in its answer). Resolves with { text, sent, actions, caseReply }, or
   * null when it could not be recorded.
   */
  #caseReply(message) {
    if (this.#via.key === "email" || message.kind === "reaction" || !cases.ready) return null;
    const via = this.#via;
    const input = { channel: via.key, from: message.phone ?? message.email ?? null, fromName: message.name ?? null, subject: "", text: message.text ?? "", receivedAt: message.createdAt ?? null, raw: { messageId: message.id ?? null } };
    const match = cases.matchReply(input);
    if (!match) return null;
    return cases.captureReply(input, { match }).then(
      async (r) => {
        if (!r.matched) return null;
        const text = r.thanks ?? (via.key === "a2a" ? `Ref ${r.ref}: your update is recorded.` : null);
        const sent =
          text && via.key !== "a2a" && message.phone
            ? await via.service.send({ to: message.phone, text, kind: "case", agentKey: r.agent ?? "concierge", author: "ai", name: message.name ?? null, role: null, guestId: null, conversationId: null, handset: message.handset ?? null, replyTo: message }).catch((error) => (console.error(`[${via.key}] the thanks for a case reply failed:`, error.message), null))
            : null;
        return { conversationId: null, guestId: null, identity: null, text, sent, actions: [{ name: "case_reply", label: `Recorded on case ${r.caseId} (Ref ${r.ref})`, status: "done" }], caseReply: r };
      },
      (error) => (console.error(`[${via.key}] a reply to a case could not be recorded:`, error.message), null),
    );
  }

  /** The alarm starts (or joins) its runbook; the sender gets the NOC's acknowledgement on the same channel. */
  async #alarm(message, found) {
    const via = this.#via;
    const from = message.name ? `${message.name}${message.phone ? ` (${message.phone})` : ""}` : (message.phone ?? message.email ?? via.label);
    const alarm = await networkAlarms.raise({ text: message.text, channel: via.key, from, found });
    const sent = alarm.reply
      ? await via.service.send({ to: message.phone, text: alarm.reply, kind: "chat", agentKey: alarm.agent, author: "ai", name: message.name ?? null, role: null, guestId: null, conversationId: null, handset: message.handset ?? null, replyTo: message }).catch((error) => (console.error(`[${via.key}] alarm acknowledgement failed:`, error.message), null))
      : null;
    return { conversationId: null, guestId: null, identity: null, text: alarm.reply, sent, actions: [], alarm };
  }

  /** The chat this message belongs to; who wrote decides what the concierge may do (see channel-identity.js). */
  #sessionFor(message) {
    const policy = this.#via.aiReplies();
    if (policy === "off" || message.kind === "reaction") return null;
    const known = this.#identify(message);
    if (policy === "known" && !known.guest && !known.candidates && !known.contacts) return null;
    const key = sessionKey(message);
    let session = this.#sessions.get(key);
    if (!session || session.ended) {
      session = {
        to: message.email ?? message.phone,
        phone: message.phone ?? null,
        email: message.email ?? null,
        handset: message.handset ?? null,
        conversationId: randomUUID(),
        guestId: known.guest?.id ?? null,
        identity: known.identity,
        candidates: known.candidates,
        test: message.test === true,
        history: [],
        chain: Promise.resolve(),
        idle: null,
        ended: false,
        created: false,
        ending: null,
      };
      this.#sessions.set(key, session);
    }
    return session;
  }

  /** Who wrote: the demo handset's guest, the guest whose number or address it is (verified), or someone to verify. */
  #identify(message) {
    // QNBN's clients' people: a number only one representative has is them; a shared number needs their name.
    if (serviceDesk.active() && !message.handset && message.phone) {
      const { key, candidates } = serviceDesk.byPhone(message.phone);
      const guest = key ? crm.get(key) : null;
      return { guest, identity: guest ? { verified: true, guestId: guest.id, guestName: guest.fullName, how: "known_number", label: `${this.#via.label} number of ${guest.fullName} (${guest.client.short})`, at: new Date().toISOString() } : null, candidates, contacts: candidates ? 0 : peopleWith(message.phone).contacts.length };
    }
    if (message.handset) {
      const guest = crm.get(message.handset);
      return { guest, identity: null, candidates: guest ? 1 : 0, contacts: 0 };
    }
    // The inbox already knows who wrote an email (the thread it answers, or the address on file).
    if (message.email && message.identity?.guestId) return { guest: crm.get(message.identity.guestId), identity: message.identity, candidates: 0, contacts: 0 };
    if (message.email) return { ...channelIdentity.forEmail(message.email), candidates: 0, contacts: 0 };
    const { guest, identity, candidates } = channelIdentity.forPhone(message.phone, this.#via.key);
    return { guest, identity, candidates: guest ? 0 : candidates, contacts: peopleWith(message.phone).contacts.length };
  }

  async #open(session) {
    const via = this.#via;
    session.created = true;
    const guest = session.guestId ? crm.get(session.guestId) : null;
    const now = new Date().toISOString();
    const line = via.key === "email" ? { address: session.email, mailbox: via.businessNumber() } : { phone: session.phone, businessNumber: via.businessNumber(session.phone), ...(session.handset ? { handset: true } : {}) };
    await crm.saveConversation({
      id: session.conversationId,
      channel: via.key,
      status: "live",
      guestId: guest?.id ?? null,
      guestName: guest ? fullName(guest) : null,
      identity: session.identity ?? null,
      purpose: via.key,
      purposeLabel: via.key === "email" ? "Email conversation" : `${via.label} chat`,
      simulated: Boolean(session.handset),
      ...(session.test ? { testEmail: true } : {}),
      agentName: AGENTS.concierge.name,
      agentKey: "concierge",
      counterpart: null,
      counterpartRole: null,
      workflowId: null,
      models: { voice: null, notes: config.chat.deployment || null, avatar: null, chat: config.chat.deployment || null },
      [via.key]: line,
      startedAt: now,
      connectedAt: now,
      endedAt: null,
      durationSec: 0,
      outcome: null,
      summary: "",
      endReason: null,
      transcript: [],
      actions: [],
      recording: null,
      conference: null,
      aiNotes: null,
    });
  }

  async #reply(session, message) {
    if (session.ended) return null;
    if (!session.created) await this.#open(session);
    this.#touch(session);
    await crm.updateConversation(session.conversationId, (c) => c.transcript.push({ id: message.id, role: "guest", text: message.text, at: message.createdAt }));
    session.history.push({ role: "user", content: message.text });
    const actions = [];
    let text;
    try {
      text = await this.#think(session, actions);
    } catch (error) {
      console.error(`[${this.#via.key}] concierge could not answer:`, error.message);
      text = fill(conciergeMessages.value("unavailable"), { agent: AGENTS.concierge.name, organisation: config.hotel.name });
    }
    session.history = recent(session.history);
    let sent = null;
    if (text) {
      const guest = session.guestId ? crm.get(session.guestId) : null;
      sent = await this.#via.service.send({ to: session.to, text, kind: "chat", agentKey: "concierge", author: "ai", name: guest ? fullName(guest) : null, role: guest ? (guest.client ? `${guest.client.short} · ${guest.role ?? "client representative"}` : "Hotel guest") : null, guestId: session.guestId, conversationId: session.conversationId, handset: session.handset, replyTo: message });
      await crm.updateConversation(session.conversationId, (c) => c.transcript.push({ id: sent.id, role: "agent", text: sent.text, at: sent.createdAt }));
    }
    // Nobody is on a phone line, so missions handed off in this chat start right away.
    if (actions.some((a) => a.handoff)) await workflows.releaseHandoffs(session.conversationId);
    if (session.ending) await this.#finish(session, "closed by the concierge");
    return { conversationId: session.conversationId, guestId: session.guestId, identity: session.identity, text: text || null, sent, actions };
  }

  async #think(session, actions) {
    const tools = chatTools();
    const messages = [{ role: "system", content: instructions(session, this.#via) }, ...recent(session.history)];
    const texts = [];
    let closing = false;
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const reply = await chatWithTools(messages, tools);
      const calls = reply.tool_calls ?? [];
      const assistant = { role: "assistant", content: reply.content ?? null, ...(calls.length ? { tool_calls: calls } : {}) };
      messages.push(assistant);
      session.history.push(assistant);
      if (reply.content?.trim()) texts.push(reply.content.trim());
      if (!calls.length) break;
      for (const call of calls) {
        const output = await this.#runTool(session, call.function?.name, call.function?.arguments, actions);
        const result = { role: "tool", tool_call_id: call.id, content: JSON.stringify(output) };
        messages.push(result);
        session.history.push(result);
      }
      // Closing the chat needs no further answer once the goodbye is written (one more round if it is not);
      // a guest identified by find_booking changes the instructions.
      const ending = calls.every((call) => call.function?.name === "end_chat");
      if (ending && (texts.length || closing)) break;
      closing ||= ending;
      messages[0] = { role: "system", content: instructions(session, this.#via) };
    }
    return texts.join("\n\n");
  }

  async #runTool(session, name, rawArguments, actions) {
    let args;
    try {
      args = rawArguments ? JSON.parse(rawArguments) : {};
    } catch {
      return { error: "The arguments were not valid JSON; call the tool again." };
    }
    const action = { id: `wa-${randomUUID().slice(0, 8)}`, name, status: "running", label: toolDoing(name, args), at: new Date().toISOString() };
    const ctx = { guestId: session.guestId, callId: session.conversationId, channel: this.#via.key, caller: session.to, bindGuest: (id) => this.#bind(session, id) };
    let result;
    try {
      if (name === "find_booking") result = (await conciergeGate(name, ctx, args)) ?? (await this.#findBooking(session, args));
      else if (name === "end_chat")
        result = {
          output: { ok: true, note: "The chat closes after this turn. If you have not written your goodbye yet, write it now: one short sentence." },
          label: `Chat wrapped up · ${humanize(args.outcome)}`,
          detail: args.summary ?? null,
          end: { outcome: args.outcome ?? "completed", summary: args.summary ?? "" },
        };
      else if (toolHandlers[name]) result = await runConciergeTool(name, ctx, args);
      else result = { output: { error: `Unknown tool ${name}` }, label: `Unknown tool ${name}`, failed: true };
    } catch (error) {
      console.error(`[${this.#via.key}] tool ${name} failed:`, error.message);
      result = { output: { error: "The system could not complete this. Apologise and offer help from the front desk." }, label: `${name} failed`, failed: true };
    }
    Object.assign(action, { status: result.failed ? "error" : "done", label: result.label, detail: result.detail ?? null, crm: Boolean(result.crm), handoff: Boolean(result.handoff) });
    actions.push(action);
    await crm.updateConversation(session.conversationId, (c) => c.actions.push(action));
    if (result.end) session.ending = result.end;
    return result.output;
  }

  /**
   * find_booking in a chat. A number shared by several demo bookings picks among those bookings (name or reference); a
   * sender the hotel does not know must give the booking reference AND the last name, and is then remembered.
   */
  async #findBooking(session, { confirmation_number, first_name, last_name, room_number }) {
    if (session.guestId) return { output: { ok: true, alreadyIdentified: fullName(crm.get(session.guestId)) }, label: "Guest already identified" };
    if (!session.candidates) return this.#verifySender(session, confirmation_number, last_name);
    const guests = crm.list().filter((g) => toE164(g.phone) === session.phone);
    const result = identifyGuest({ reference: confirmation_number, firstName: first_name, lastName: last_name, room: room_number, phone: session.phone, guests });
    if (result.reason === "details") return { output: { error: "Ask for the booking reference, or both first and last name." }, label: "Identification needs more detail" };
    if (!result.guest) {
      const number = this.#via.number;
      return { output: { found: false, message: `No booking with that name or reference uses this ${number}. Ask them to check it, or offer the front desk.` }, label: `No matching booking for this ${number}`, detail: confirmation_number || `${first_name ?? ""} ${last_name ?? ""}`.trim() };
    }
    const { guest, how, firstNameDiffers } = result;
    await this.#bind(session, guest.id);
    return { output: { found: true, guest: fullName(guest), confirmation: guest.booking.confirmation, note: firstNameDiffers ? CONFIRM_FIRST_NAME : "Their full record is now in your instructions. Greet them by name." }, label: `Guest identified: ${fullName(guest)}`, detail: `${guest.booking.confirmation} · ${guest.loyalty.tier} · by ${how}` };
  }

  /** An unknown sender proves who they are: booking reference and last name, both. Never says whether a booking exists. */
  async #verifySender(session, reference, lastName) {
    const kind = session.email ? "email" : "phone";
    const result = await channelIdentity.verify({ kind, value: session.to, via: this.#via.key, reference, lastName });
    if (result.reason === "details") return { output: { error: "Ask for both the booking reference and the last name on the booking, then call find_booking with both." }, label: "Verification needs both details" };
    if (result.reason === "locked") return { output: { found: false, message: "Too many attempts. Do not try again: offer the front desk, who can help in person or by phone." }, label: "Verification locked after repeated attempts", failed: true };
    if (!result.guest) return { output: { found: false, message: "Those details do not match a booking. Ask them to check the booking reference and the last name; do not say whether a booking exists." }, label: "Details did not match a booking", detail: String(reference ?? "").toUpperCase() };
    await this.#bind(session, result.guest.id, result.identity);
    return { output: { found: true, verified: true, guest: fullName(result.guest), confirmation: result.guest.booking.confirmation, note: "Verified. Their full record is now in your instructions: greet them by name and help with what they asked." }, label: `Guest verified: ${fullName(result.guest)}`, detail: `${result.guest.booking.confirmation} · booking reference and last name` };
  }

  async #bind(session, guestId, identity = null) {
    session.guestId = guestId;
    if (identity) session.identity = identity;
    const guest = crm.get(guestId);
    await crm.updateConversation(session.conversationId, (c) => Object.assign(c, { guestId, guestName: fullName(guest), ...(identity ? { identity } : {}) }));
  }

  #touch(session) {
    clearTimeout(session.idle);
    session.idle = setTimeout(() => {
      session.chain = session.chain.then(() => this.#finish(session, "no messages for 20 minutes")).catch(() => {});
    }, IDLE_CLOSE_MS);
  }

  async #finish(session, endReason) {
    if (session.ended) return;
    session.ended = true;
    clearTimeout(session.idle);
    const endedAt = new Date();
    const record = await crm.updateConversation(session.conversationId, (c) =>
      Object.assign(c, { status: "completed", endedAt: endedAt.toISOString(), durationSec: Math.round((endedAt - Date.parse(c.startedAt)) / 1000), outcome: session.ending?.outcome ?? "completed", summary: session.ending?.summary ?? "", endReason }),
    );
    await workflows.releaseHandoffs(session.conversationId);
    if (record && config.chat.deployment && record.transcript.length > 1) writeNotes(record, this.#via).catch((error) => console.error(`[${this.#via.key}] AI summary failed:`, error.message));
  }
}

async function writeNotes(record, via) {
  const dialogue = record.transcript.map((entry) => `${entry.role === "agent" ? (entry.speaker ?? record.agentName) : (record.guestName ?? "Guest")}: ${entry.text}`).join("\n");
  const actions = record.actions.filter((a) => a.status === "done").map((a) => `- ${a.label}${a.detail ? ` (${a.detail})` : ""}`).join("\n");
  const notes = await chatJson([
    {
      role: "system",
      content:
        serviceDesk.active() ? serviceDesk.notesBrief() : 'You write the post-conversation brief for a luxury hotel team, from an AI concierge conversation. Return JSON: {"headline": string (max 8 words), "summary": string (2-3 sentences), "sentiment": "positive"|"neutral"|"negative", "languages": string[], "topics": string[] (max 5, 1-3 words each), "keyPoints": string[] (max 4), "commitments": string[] (what the AI arranged or promised, max 4), "nextActions": string[] (max 3, concrete tasks for hotel staff)}. Write in English. Be factual; only use what is in the transcript and the system actions.',
    },
    { role: "user", content: serviceDesk.active() ? `Channel: ${via.label} chat with QNBN's AI service desk. Client representative: ${record.guestName ?? "not identified"}.\nSystem actions:\n${actions || "- none"}\nTranscript:\n${dialogue}` : `Channel: ${via.label} chat with the hotel's AI concierge. Guest: ${record.guestName ?? "not identified"}.\nSystem actions:\n${actions || "- none"}\nTranscript:\n${dialogue}` },
  ]);
  await crm.updateConversation(record.id, (c) => (c.aiNotes = { ...notes, model: config.chat.deployment, createdAt: new Date().toISOString() }));
}

export const whatsappConcierge = new ChatConcierge(VIA.whatsapp);
export const smsConcierge = new ChatConcierge(VIA.sms);
// Emails reach this concierge through the inbox (inbox.js), which waits for the reply and the actions.
export const emailConcierge = new ChatConcierge(VIA.email);
// Partners' AI agents reach it over A2A (server/copilot.js), which waits for the reply and returns it in the response.
export const a2aDesk = new ChatConcierge(VIA.a2a);
