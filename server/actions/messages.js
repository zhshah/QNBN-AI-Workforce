import { defineAction } from "../platform-actions.js";
import { channelReadiness, clip, fail, personData, personText, recipientOf, sendEmail, sendTeams, sendText } from "./kit.js";

/**
 * Messages: an email, a text, a WhatsApp message or a Microsoft Teams message to someone the organisation knows, sent
 * the way a designed process's steps send them (server/actions/kit.js): the channel's switches and previews, the sending
 * limits, WhatsApp's 24-hour window and a practice mission's “recorded, not sent” all apply.
 */

const TO = { key: "to", label: "To", type: "text", required: true, max: 200, help: "Who it is for: the reference people.find or contact.find gives (user:…, contact:…, guest:…, rep:…), or the email address or mobile number of someone on file", placeholder: "contact:c_noc_manager" };
const DELIVERY = [
  { key: "status", label: "What happened (sent, queued, held, preview, simulated)" },
  { key: "id", label: "The message's ID" },
  { key: "to", label: "Who it went to", type: "object" },
];

const NOUN = { email: "email", sms: "text", whatsapp: "WhatsApp message", teams: "Microsoft Teams message" };
const DONE = { email: "Emailed", sms: "Texted", whatsapp: "Sent on WhatsApp to", teams: "Sent in Microsoft Teams to" };

/** A send as the person reads it, and its data; a send that failed is an error (the run's status says failed). */
function outcome(channel, record, p, subject = null) {
  const to = personText(p);
  const status = record?.status ?? "failed";
  const data = { status, id: record?.id ?? null, to: personData(p), reason: record?.reason ?? null };
  const about = subject ? `: “${clip(subject, 120)}”` : "";
  if (status === "failed" || record?.blocked) throw fail(record?.blocked ? 403 : 502, `Not sent to ${p.name}: ${record?.reason ?? `the ${NOUN[channel]} did not go out`}`);
  if (status === "preview") return { summary: `Kept as a preview, not sent to ${to}${about}: ${record.reason}`, data };
  if (status === "simulated") return { summary: `Recorded for ${to}, not sent (a practice mission)${about}`, data };
  if (status === "queued") return { summary: `Queued for ${to}${about}: ${record.reason ?? "it goes out in a moment"}`, data };
  if (status === "held") return { summary: `Held for ${to}${about}: ${record.reason}`, data };
  if (status === "cancelled") return { summary: `Not sent to ${to}: ${record.reason ?? "the mission was cancelled"}`, data };
  return { summary: `${DONE[channel]} ${to}${about}`, data };
}

/** What a practice run says it would send. */
function wouldSend(channel, p, what, extra = {}) {
  const ready = channelReadiness(channel, p);
  return { summary: `Would ${what}${ready.detail ? `. ${ready.detail}` : ""}`, data: { practice: true, channel, to: personData(p), ready: ready.ready, readiness: ready.detail, ...extra } };
}

defineAction({
  id: "message.email",
  module: "Messages",
  title: "Send an email",
  description: "Emails a colleague, contact or customer on file, from the AI agent (or the organisation) through the organisation's mailbox. While email is switched off, or when the person has no address on file, it is kept as a preview.",
  inputs: [TO, { key: "subject", label: "Subject", type: "text", required: true, max: 200 }, { key: "message", label: "Message", type: "longtext", required: true, max: 6_000, help: "A blank line starts a new paragraph" }],
  outputs: DELIVERY,
  risk: "send",
  permission: "messages.send",
  agentOp: "email.send",
  async run(input, ctx) {
    const p = recipientOf(input.to);
    if (ctx.practice) return wouldSend("email", p, `email ${personText(p)}: “${clip(input.subject, 120)}”`, { subject: input.subject });
    return outcome("email", await sendEmail(p, { subject: input.subject, text: input.message }, ctx), p, input.subject);
  },
});

defineAction({
  id: "message.sms",
  module: "Messages",
  title: "Send a text message",
  description: "Texts someone on file on their mobile number. While texts are switched off, for a number the organisation's line cannot reach, or for someone without a mobile number, it is kept as a preview.",
  inputs: [TO, { key: "message", label: "Message", type: "longtext", required: true, max: 640 }],
  outputs: DELIVERY,
  risk: "send",
  permission: "messages.send",
  agentOp: "sms.send",
  async run(input, ctx) {
    const p = recipientOf(input.to);
    if (ctx.practice) return wouldSend("sms", p, `text ${personText(p)}: “${clip(input.message, 120)}”`);
    return outcome("sms", await sendText("sms", p, input.message, ctx), p);
  },
});

defineAction({
  id: "message.whatsapp",
  module: "Messages",
  title: "Send a WhatsApp message",
  description: "Sends someone on file a WhatsApp message on their mobile number. Outside WhatsApp's 24-hour window it goes as the organisation's approved template, or waits until they write; while WhatsApp is off it is kept as a preview.",
  inputs: [TO, { key: "message", label: "Message", type: "longtext", required: true, max: 1_000 }],
  outputs: DELIVERY,
  risk: "send",
  permission: "messages.send",
  agentOp: "whatsapp.send",
  async run(input, ctx) {
    const p = recipientOf(input.to);
    if (ctx.practice) return wouldSend("whatsapp", p, `send ${personText(p)} on WhatsApp: “${clip(input.message, 120)}”`);
    return outcome("whatsapp", await sendText("whatsapp", p, input.message, ctx), p);
  },
});

defineAction({
  id: "message.teams",
  module: "Messages",
  title: "Send a Microsoft Teams message to a person",
  description: "Sends a colleague a message card in their chat with the app in Microsoft Teams. It reaches colleagues who added the app; while Microsoft Teams is not set up it is kept as a preview.",
  inputs: [TO, { key: "title", label: "Title", type: "text", required: true, max: 150 }, { key: "message", label: "Message", type: "longtext", required: true, max: 2_000 }],
  outputs: DELIVERY,
  risk: "send",
  permission: "messages.send",
  agentOp: "teams.send",
  async run(input, ctx) {
    const p = recipientOf(input.to);
    if (ctx.practice) return wouldSend("teams", p, `send ${personText(p)} a Microsoft Teams message: “${clip(input.title, 120)}”`, { title: input.title });
    const sent = await sendTeams(p, { title: input.title, text: input.message }, ctx);
    if (sent.status === "not_sent") throw fail(502, `Not sent to ${p.name} in Microsoft Teams: ${sent.reason}`);
    return outcome("teams", { status: sent.status, reason: sent.reason, id: null }, p, input.title);
  },
});
