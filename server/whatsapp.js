import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { acsMissing, config, onCommunications } from "./config.js";
import { auditLog } from "./audit-log.js";
import { getToken } from "./azure.js";
import { decodeEvents, eventQueues } from "./event-queues.js";
import { telemetry } from "./telemetry.js";
import { hotelClock } from "./clock.js";
import { crm } from "./crm.js";
import { AGENTS, CONTACTS, inEdition } from "./personas.js";
import { agentAccess } from "./agent-access.js";
import { readJson, writeQueue } from "./store.js";
import { HOTEL_TEMPLATE_NAME, infobip, parseInfobip } from "./infobip.js";
import { channelIdentity } from "./channel-identity.js";
import { say } from "./vocabulary.js";

const FILE = path.join(import.meta.dirname, "..", "data", "whatsapp.json");
const API_VERSION = "2024-08-30";
const ACS_SCOPE = "https://communication.azure.com/.default";
// Read when a message goes out: Admin › Communications may move the app to another Communication Services resource.
const endpoint = () => config.acs.endpoint.replace(/\/+$/, "");
// WhatsApp only allows free-form messages within 24 hours of the person's last message to the business.
const WINDOW_MS = 24 * 60 * 60_000 - 5 * 60_000;
// Updates held for a closed window are delivered when the person writes, if they are still recent.
const HELD_FOR_MS = 3 * 60 * 60_000;
const MAX_MESSAGES = 600;
const E164 = /^\+[1-9]\d{6,14}$/;
const RANK = { sending: 1, sent: 2, delivered: 3, read: 4 };
const CHANNEL_ERRORS = {
  131047: "more than 24 hours since this number last wrote to the hotel (WhatsApp rule)",
  131026: "undeliverable: the number may not use WhatsApp",
  131049: "not delivered: WhatsApp limited this message",
  131051: "unsupported message type",
  130472: "the number is part of a WhatsApp experiment and cannot receive it",
  131031: "Meta has locked the WhatsApp Business Account behind the hotel's ACS number",
};
// Meta locked the WhatsApp Business Account behind the ACS channel (error 131031): nothing it sends can be delivered.
const LOCKED = /business account (has been )?locked|131031/i;
const TEMPLATES_MS = 10 * 60_000;
const FORWARDING_CHECK_MS = 30 * 60_000;

/** "+97455572293" from "97455572293", "+974 5557 2293" or "+974-5557-2293"; null when it is not a phone number. */
export function toE164(value) {
  const digits = String(value ?? "").replace(/[^\d]/g, "");
  if (!digits) return null;
  const e164 = `+${digits}`;
  return E164.test(e164) ? e164 : null;
}

const newId = () => `W-${randomBytes(4).toString("hex")}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The guests and team contacts in the app that use a phone number (the demo number is shared by many). */
export function peopleWith(phone) {
  const guests = crm.list().filter((g) => toE164(g.phone) === phone);
  const contacts = Object.values(CONTACTS).filter((c) => toE164(c.phone) === phone && inEdition(c));
  return { guests, contacts };
}

export { decodeEvents };

/** What an incoming non-text message shows in the app. */
function describeInbound(data) {
  if (data.content) return data.content;
  if (data.button?.text) return data.button.text;
  if (data.interactive?.buttonReply?.title) return data.interactive.buttonReply.title;
  if (data.interactive?.listReply?.title) return data.interactive.listReply.title;
  if (data.reaction) return `Reacted ${data.reaction.emoji ?? ""} to a message`.trim();
  if (data.media) return `[${data.messageType ?? "media"}]${data.media.caption ? ` ${data.media.caption}` : ""}`;
  return `[${data.messageType ?? "message"}]`;
}

function friendlyError(status, body) {
  const code = body?.error?.code;
  if (code === "ChannelNotFound" || /DocumentNotFound/.test(body?.error?.innererror?.code ?? ""))
    return "the hotel's WhatsApp channel is not set up correctly: check it in Messages › WhatsApp";
  if (LOCKED.test(body?.error?.message ?? "")) return `${lockedText()}: replies cannot be delivered`;
  if (status === 401 || status === 403) return "the app is not allowed to send WhatsApp messages from the hotel's number";
  if (status === 429) return "WhatsApp sending is rate limited: try again shortly";
  return String(body?.error?.message ?? `HTTP ${status}`).slice(0, 200);
}

const readable = (phone) => String(phone).replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "+1 $1 $2 $3");
const lockedText = () => `Meta has locked the WhatsApp Business Account behind ${config.whatsapp.number ? readable(config.whatsapp.number) : "the hotel's ACS number"} (error 131031)`;
const lineKey = (line, phone) => `${line}|${phone}`;

/**
 * WhatsApp on two lines: the hotel's dedicated Infobip sender and the ACS Advanced Messaging channel. Sends text inside
 * WhatsApp's 24-hour window and an approved template outside it, and reads incoming messages and delivery receipts
 * (Infobip on its webhook, ACS through Event Grid and a Storage queue). A conversation stays on the line the person wrote
 * to. Emits "message" for every new or changed message and "inbound" for each message a person sends to the hotel.
 */
class WhatsAppChannel extends EventEmitter {
  #messages = new Map();
  #settings = { channelId: null, learnedAt: null, notifyGuests: true, notifyTeam: false, templateRequest: null, acsIssue: null };
  #lastInbound = new Map();
  #seenEvents = new Set();
  #write = writeQueue(FILE, "whatsapp");
  #queue = null;
  #queueUrl = null;
  #stopped = false;
  #activeUntil = 0;
  #templates = { list: null, at: 0, error: null };
  #forwarding = { state: "checking" };
  #infobipChecks = null;
  #started = false;
  status = { listening: false, lastEventAt: null, error: null };

  get channelId() {
    return config.whatsapp.channelId || this.#settings.channelId || null;
  }

  /** The line the hotel answers on: WHATSAPP_PROVIDER when it can send, else Infobip when configured, else ACS (none while switched off). */
  get provider() {
    if (config.whatsapp.enabled === false) return null;
    const wanted = config.whatsapp.provider;
    if (wanted && this.#canSend(wanted)) return wanted;
    return infobip.available ? "infobip" : this.#canSend("acs") ? "acs" : null;
  }

  // The ACS line needs its channel and a connected Communication Services resource.
  #canSend(line) {
    if (config.whatsapp.enabled === false) return false;
    return line === "infobip" ? infobip.available : line === "acs" ? Boolean(this.channelId && config.acs.endpoint) : false;
  }

  /** The line a message to this phone goes out on: the one the person last wrote to, while it can send. */
  #lineFor(phone) {
    const last = this.list().find((m) => m.direction === "in" && m.phone === phone);
    const line = last?.line ?? (last ? "acs" : null);
    return line && this.#canSend(line) ? line : this.provider;
  }

  #numberOf(line) {
    return line === "infobip" ? infobip.sender : config.whatsapp.number || null;
  }

  /** The number guests message: the line the hotel answers on. */
  get businessNumber() {
    return this.#numberOf(this.provider);
  }

  get settings() {
    return { ...this.#settings, channelId: this.channelId, channelSource: config.whatsapp.channelId ? "env" : this.#settings.channelId ? "learned" : null };
  }

  async load() {
    const data = await readJson(FILE);
    Object.assign(this.#settings, data?.settings ?? {});
    for (const message of data?.messages ?? []) this.#messages.set(message.id, message);
    for (const message of this.list()) {
      const key = lineKey(message.line ?? "acs", message.phone);
      if (message.direction === "in" && !this.#lastInbound.has(key)) this.#lastInbound.set(key, Date.parse(message.createdAt));
    }
    // A lock noticed before the flag existed: the latest ACS message with a final result tells.
    if (!this.#settings.acsIssue) {
      const last = this.list().find((m) => m.direction === "out" && (m.line ?? "acs") === "acs" && ["failed", "delivered", "read"].includes(m.status));
      if (last?.status === "failed" && (Number(last.code) === 131031 || LOCKED.test(last.reason ?? ""))) this.#settings.acsIssue = { code: 131031, at: last.createdAt };
    }
  }

  /** Starts reading the Event Grid queue (ACS) and checks the Infobip sender's forwarding and templates. */
  start() {
    this.#started = true;
    this.#watchInfobip();
    this.#follow();
  }

  /** Reads the queue Admin › Communications › Incoming events sets now: a new one from now on, the old one's loop ends. */
  #follow() {
    const url = config.whatsapp.eventsQueue;
    if (url === this.#queueUrl) return;
    this.#queueUrl = url;
    this.#queue = null;
    const infobipOnly = !this.channelId && this.provider === "infobip";
    Object.assign(this.status, { listening: false, error: url || infobipOnly ? null : config.hosted ? "No WhatsApp events queue is set (Admin › Communications › Incoming events): incoming ACS WhatsApp messages are not received" : "Incoming WhatsApp messages need the app's public address (PUBLIC_HOSTNAME)" });
    if (!url) return;
    // The first Azure sign-in takes several seconds: do it now rather than on the first message.
    getToken(ACS_SCOPE).catch(() => {});
    const queue = eventQueues.client(url);
    this.#queue = queue;
    this.#poll(queue);
  }

  #watchInfobip() {
    if (!infobip.available) return;
    this.#checkInfobip();
    this.#infobipChecks ??= setInterval(() => this.#checkInfobip(), FORWARDING_CHECK_MS).unref();
  }

  /** Admin › Communications changed the lines or the queue (`config` has them): a new Infobip sender is checked at once, with its own templates, and a new queue read. */
  reconfigure() {
    if (!this.#started) return;
    this.#templates = { list: null, at: 0, error: null };
    this.#watchInfobip();
    this.#follow();
    this.emit("status");
  }

  /** The hosted app keeps the Infobip sender forwarding to it (unless INFOBIP_FORWARDING=off); copies only read the setting. */
  async #checkInfobip() {
    if (!infobip.available) return;
    await (config.hosted && config.infobip.forwarding ? this.ensureForwarding() : this.#readForwarding()).catch((error) => console.error("[whatsapp] Infobip forwarding check failed:", error.message));
    await this.templates({ fresh: true }).catch(() => {});
  }

  async #readForwarding() {
    const setting = await infobip.inboundSetting("WHATSAPP", config.infobip.whatsappSender, infobip.webhookUrl("whatsapp"));
    this.#forwarding = config.hosted ? setting : { ...setting, note: "the app needs its public address (PUBLIC_HOSTNAME) to set up forwarding" };
    this.emit("status");
    return this.#forwarding;
  }

  /** Points the Infobip sender's incoming WhatsApp messages at this app's webhook (a person may replace another app's). */
  async ensureForwarding({ force = false } = {}) {
    if (!infobip.available) throw Object.assign(new Error("Infobip WhatsApp is not configured"), { status: 409 });
    if (!config.hosted) return this.#readForwarding();
    this.#forwarding = await infobip.ensureForwarding({ channel: "WHATSAPP", number: config.infobip.whatsappSender, kind: "whatsapp", format: "MO_OTT_CONTACT", force });
    this.emit("status");
    return this.#forwarding;
  }

  /** "Check again" in the console: Infobip's forwarding setting and the templates' approval, read now. */
  async refresh() {
    if (!infobip.available) throw Object.assign(new Error("Infobip WhatsApp is not configured"), { status: 409 });
    await this.#readForwarding();
    await this.templates({ fresh: true });
    return this.view();
  }

  /** The Infobip sender's templates (cached for ten minutes), each with whether it can carry a hotel update. */
  async templates({ fresh = false } = {}) {
    if (!infobip.available) return [];
    if (!fresh && this.#templates.list && Date.now() - this.#templates.at < TEMPLATES_MS) return this.#templates.list;
    try {
      const list = await infobip.templates();
      this.#templates = { list, at: Date.now(), error: null };
      const request = this.#settings.templateRequest;
      const ours = request && list.find((t) => t.name === request.name);
      if (ours && ours.status !== request.status) {
        this.#settings.templateRequest = { ...request, status: ours.status, checkedAt: new Date().toISOString() };
        await this.#persist();
      }
    } catch (error) {
      this.#templates = { list: this.#templates.list, at: Date.now(), error: error.message };
    }
    this.emit("status");
    return this.#templates.list ?? [];
  }

  /** The approved template an update outside the window goes in: the preferred one, the hotel's own, else one that fits. */
  async #template() {
    const fitting = (await this.templates()).filter((t) => t.fits);
    const [name, language] = (config.infobip.whatsappTemplate || "").split(":");
    return fitting.find((t) => t.name === name && (!language || t.language === language)) ?? fitting.find((t) => t.name === HOTEL_TEMPLATE_NAME) ?? fitting[0] ?? null;
  }

  /** Asks Meta, through Infobip, to approve the hotel's own UTILITY template for updates outside the 24-hour window. */
  async requestTemplate() {
    if (!infobip.available) throw Object.assign(new Error("Infobip WhatsApp is not configured"), { status: 409 });
    const result = await infobip.requestTemplate();
    const exists = !result.ok && result.status === 400 && /exist/i.test(result.reason ?? "");
    if (!result.ok && !exists) throw Object.assign(new Error(`Infobip did not accept the template: ${result.reason}`), { status: 502 });
    this.#settings.templateRequest = { name: result.template?.name ?? HOTEL_TEMPLATE_NAME, status: result.template?.status ?? "PENDING", requestedAt: new Date().toISOString() };
    await this.#persist();
    await this.templates({ fresh: true });
    return this.view();
  }

  stop() {
    this.#stopped = true;
  }

  list() {
    return [...this.#messages.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id) {
    return this.#messages.get(id) ?? null;
  }

  /** Whether this phone wrote to the hotel's line (by default the line a reply would go out on) within 24 hours. */
  windowOpen(phone, line = this.#lineFor(phone)) {
    const last = line ? this.#lastInbound.get(lineKey(line, phone)) : null;
    return Boolean(last && Date.now() - last < WINDOW_MS);
  }

  #windowEnd(phone) {
    const line = this.#lineFor(phone);
    return this.windowOpen(phone, line) ? new Date(this.#lastInbound.get(lineKey(line, phone)) + WINDOW_MS).toISOString() : null;
  }

  /** The Infobip line for the console: number, forwarding of incoming messages and the templates for closed windows. */
  #infobipView() {
    const request = this.#settings.templateRequest;
    const list = this.#templates.list ?? [];
    return {
      configured: infobip.available,
      sender: infobip.sender,
      webhook: "/api/whatsapp/infobip",
      tokenSet: Boolean(config.infobip.webhookToken),
      forwarding: this.#forwarding,
      templates: list.map(({ name, language, status, category, body, fits, reason, placeholders }) => ({ name, language, status, category, body, fits, reason, placeholders })),
      templatesError: this.#templates.error,
      templatesCheckedAt: this.#templates.at ? new Date(this.#templates.at).toISOString() : null,
      usable: list.find((t) => t.fits && t.name === HOTEL_TEMPLATE_NAME)?.name ?? list.find((t) => t.fits)?.name ?? null,
      hotelTemplate: { name: HOTEL_TEMPLATE_NAME, status: list.find((t) => t.name === HOTEL_TEMPLATE_NAME)?.status ?? request?.status ?? null, requestedAt: request?.requestedAt ?? null },
    };
  }

  view() {
    const phones = new Set(this.list().filter((m) => m.direction === "in").map((m) => m.phone));
    const windows = Object.fromEntries([...phones].map((phone) => [phone, this.#windowEnd(phone)]).filter(([, end]) => end));
    // Through Infobip, incoming messages arrive on the webhook rather than the Event Grid queue.
    const webhook = this.provider === "infobip" ? { listening: Boolean(config.infobip.webhookToken), error: config.infobip.webhookToken ? null : "INFOBIP_WEBHOOK_TOKEN is not set: incoming WhatsApp messages are not received" } : {};
    // The presenter's phone: its window and the updates waiting for it to write (the ones that go out when it does).
    const demo = toE164(config.demoGuestPhone);
    const held = demo ? this.list().filter((m) => m.direction === "out" && m.phone === demo && m.status === "held" && Date.now() - Date.parse(m.createdAt) < HELD_FOR_MS).length : 0;
    const businessNumber = this.businessNumber;
    return {
      status: {
        ...this.status,
        ...webhook,
        channelId: this.channelId,
        channelSource: this.settings.channelSource,
        provider: this.provider,
        preferred: config.whatsapp.provider || null,
        infobip: this.#infobipView(),
        acs: this.channelId || config.whatsapp.eventsQueue || this.#settings.acsIssue ? { number: config.whatsapp.number || null, channelId: this.channelId, issue: this.#settings.acsIssue, diagnosis: this.#settings.acsIssue ? lockedText() : null } : null,
        businessNumber,
        chatLink: businessNumber ? `https://wa.me/${businessNumber.replace(/\D/g, "")}?text=${encodeURIComponent("Hi")}` : null,
        queue: config.whatsapp.eventsQueue ? new URL(config.whatsapp.eventsQueue).host.split(".")[0] + new URL(config.whatsapp.eventsQueue).pathname : null,
        aiReplies: config.whatsapp.aiReplies,
        template: this.provider === "infobip" ? this.#infobipView().usable : config.whatsapp.template || null,
        hosted: config.hosted,
      },
      settings: { notifyGuests: this.#settings.notifyGuests, notifyTeam: this.#settings.notifyTeam },
      windows,
      demo: demo ? { phone: demo, held, windowEndsAt: windows[demo] ?? null } : null,
      messages: this.list().slice(0, 300),
    };
  }

  async updateSettings({ channelId, notifyGuests, notifyTeam }) {
    if (channelId !== undefined) {
      const id = String(channelId ?? "").trim();
      if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw Object.assign(new Error("The channel ID is a GUID, e.g. 1a2b3c4d-…"), { status: 400 });
      Object.assign(this.#settings, { channelId: id || null, learnedAt: id ? new Date().toISOString() : null });
    }
    if (typeof notifyGuests === "boolean") this.#settings.notifyGuests = notifyGuests;
    if (typeof notifyTeam === "boolean") this.#settings.notifyTeam = notifyTeam;
    await this.#persist();
    this.emit("status");
    return this.view();
  }

  /** The chat keeps a month of history across hotel days (background missions' simulated messages three days). */
  async prune(days = 30) {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    const simulated = new Date(Date.now() - 3 * 86_400_000).toISOString();
    for (const [id, m] of this.#messages) if (m.createdAt < cutoff || (m.status === "simulated" && m.createdAt < simulated)) this.#messages.delete(id);
    await this.#persist();
  }

  async reset() {
    this.#messages.clear();
    await this.#persist();
    this.emit("status");
  }

  /**
   * Sends a WhatsApp text from the hotel, on the line the person wrote to. Outside the 24-hour window it goes as an
   * approved template that fits a hotel update; without one it is held and delivered as soon as the person writes. A
   * simulated message (a background mission's) is only recorded.
   */
  async send({ to, text, kind = "update", agentKey = null, author = "ai", name = null, role = null, workflowId = null, guestId = null, conversationId = null, simulated = false }) {
    const phone = toE164(to);
    const record = {
      id: newId(),
      direction: "out",
      phone,
      name,
      role,
      // An agent's update speaks the edition; what a person types and the AI's live chat replies go as written.
      text: String((author === "ai" && kind !== "chat" ? say(text) : text) ?? "").slice(0, 4000),
      kind,
      agentKey,
      author,
      workflowId,
      guestId,
      conversationId,
      status: "sending",
      reason: null,
      messageId: null,
      viaTemplate: false,
      createdAt: new Date().toISOString(),
      clock: hotelClock.hhmm(),
    };
    if (!phone) return this.#save({ ...record, status: "failed", reason: "no WhatsApp number on file" });
    if (simulated) return this.#save({ ...record, status: "simulated", reason: "Practice run: recorded, not sent" });
    const line = this.#lineFor(phone);
    if (!line) return this.#save({ ...record, status: "preview", reason: config.whatsapp.enabled === false ? "WhatsApp is switched off (Admin › Communications)" : this.channelId && !config.acs.endpoint && !infobip.available ? `WhatsApp is not sent: ${acsMissing()}` : `WhatsApp is not connected yet: send any WhatsApp message to ${config.whatsapp.number || "the hotel's number"} to connect it, or connect Infobip` });
    const closed = this.windowOpen(phone, line) ? null : await this.#closedWindow(line);
    if (closed) return this.#save({ ...record, line, status: "held", reason: closed });
    await this.#save({ ...record, line, transport: line });
    return this.#deliver(this.get(record.id));
  }

  /** Why an update cannot go out while this phone's window is closed, or null when an approved template can carry it. */
  async #closedWindow(line) {
    const waiting = "waiting for this number to write to the hotel (WhatsApp allows business messages only within 24 hours of the person's last message)";
    if (line === "acs") return config.whatsapp.template ? null : waiting;
    return (await this.#template()) ? null : `${waiting}; no approved template fits a hotel update yet (request the ${config.hotel.brand} template in Messages › WhatsApp)`;
  }

  async #deliver(record) {
    return (record.line ?? record.transport ?? this.provider) === "infobip" ? this.#deliverInfobip(record) : this.#deliverAcs(record);
  }

  async #deliverInfobip(record) {
    const template = this.windowOpen(record.phone, "infobip") ? null : await this.#template();
    if (!template && !this.windowOpen(record.phone, "infobip")) return this.#save({ ...record, status: "held", reason: await this.#closedWindow("infobip"), transport: "infobip" });
    const placeholders = template?.placeholders === 2 ? [record.name ?? "there", record.text] : [record.text];
    try {
      const sent = template ? await infobip.sendTemplate({ to: record.phone, template, placeholders, messageId: record.id }) : await infobip.sendText({ to: record.phone, text: record.text, messageId: record.id });
      const via = { transport: "infobip", viaTemplate: Boolean(template), template: template?.name ?? null };
      if (!sent.ok) return this.#save({ ...record, ...via, status: "failed", reason: sent.reason, code: sent.code ?? null });
      return this.#sent(await this.#save({ ...record, ...via, status: "sent", messageId: sent.messageId, reason: null }));
    } catch (error) {
      return this.#save({ ...record, status: "failed", reason: String(error.message).slice(0, 200), transport: "infobip" });
    }
  }

  async #deliverAcs(record) {
    if (!config.acs.endpoint) return this.#save({ ...record, status: "failed", reason: acsMissing(), transport: "acs" });
    const viaTemplate = !this.windowOpen(record.phone, "acs");
    const [name, language = "en_US"] = config.whatsapp.template.split(":");
    const body = viaTemplate
      ? { channelRegistrationId: this.channelId, to: [record.phone], kind: "template", template: { name, language, values: [{ kind: "text", name: "update", text: record.text.replace(/\s+/g, " ").slice(0, 1000) }], bindings: { kind: "whatsApp", body: [{ refValue: "update" }] } } }
      : { channelRegistrationId: this.channelId, to: [record.phone], kind: "text", content: record.text };
    try {
      const response = await fetch(`${endpoint()}/messages/notifications:send?api-version=${API_VERSION}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await getToken(ACS_SCOPE)}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (LOCKED.test(result?.error?.message ?? "")) await this.#acsLocked(true);
        return this.#save({ ...record, status: "failed", reason: friendlyError(response.status, result), transport: "acs" });
      }
      await this.#acsLocked(false);
      return this.#sent(await this.#save({ ...record, status: "sent", messageId: result.receipts?.[0]?.messageId ?? null, viaTemplate, reason: null, transport: "acs" }));
    } catch (error) {
      return this.#save({ ...record, status: "failed", reason: String(error.message).slice(0, 200), transport: "acs" });
    }
  }

  /** A WhatsApp message the line took, in the audit log: to whom and its template, never its words (one not delivered is message.failed). */
  #sent(m) {
    const template = m.viaTemplate ? m.template || String(config.whatsapp.template ?? "").split(":")[0] || "approved template" : null;
    auditLog.record({ category: "communication", action: template ? "Sent a WhatsApp template message" : "Sent a WhatsApp message", actor: m.author === "ai" && AGENTS[m.agentKey] ? { kind: "agent", name: AGENTS[m.agentKey].name, id: m.agentKey } : undefined, target: m.name ? `${m.name} (${m.phone})` : m.phone, detail: [`${m.kind} message`, template ? `template “${template}” (outside the 24-hour window)` : null, m.transport === "infobip" ? "Infobip" : "Azure Communication Services"].filter(Boolean).join(" · "), source: "whatsapp", correlationId: m.workflowId ?? undefined, data: { messageId: m.id, to: m.phone, kind: m.kind, transport: m.transport ?? null, template, missionId: m.workflowId ?? null, guestId: m.guestId ?? null } });
    return m;
  }

  /** Meta locked (or unlocked) the WhatsApp Business Account behind the ACS channel: the console shows the diagnosis. */
  async #acsLocked(locked) {
    if (Boolean(this.#settings.acsIssue) === locked) return;
    this.#settings.acsIssue = locked ? { code: 131031, at: new Date().toISOString() } : null;
    if (locked) console.warn(`[whatsapp] ${lockedText()}: replies on that line cannot be delivered`);
    await this.#persist();
    this.emit("status");
  }

  /** The person wrote to the hotel: updates held for the closed window on that line go out now (only recent ones; none while switched off). */
  async #releaseHeld(phone, line) {
    if (config.whatsapp.enabled === false) return;
    const held = this.list()
      .filter((m) => m.direction === "out" && m.phone === phone && m.status === "held" && (m.line ?? line) === line && Date.now() - Date.parse(m.createdAt) < HELD_FOR_MS)
      .reverse();
    for (const message of held) {
      await this.#save({ ...message, line, status: "sending", reason: null });
      await this.#deliver(this.get(message.id));
    }
  }

  async #poll(queue) {
    let backoff = 0;
    while (!this.#stopped && this.#queue === queue) {
      let received = 0;
      try {
        const { receivedMessageItems } = await telemetry.time("queues", "whatsapp events", () => queue.receiveMessages({ numberOfMessages: 32, visibilityTimeout: 60 }));
        telemetry.count("eventgrid", receivedMessageItems.length);
        received = receivedMessageItems.length;
        for (const item of receivedMessageItems) {
          try {
            for (const event of decodeEvents(item.messageText)) await this.#handle(event);
          } catch (error) {
            console.error("[whatsapp] could not read an event:", error.message);
          }
          await queue.deleteMessage(item.messageId, item.popReceipt).catch((error) => console.error("[whatsapp] could not remove an event:", error.message));
        }
        if (this.#queue === queue && (!this.status.listening || this.status.error)) {
          Object.assign(this.status, { listening: true, error: null });
          this.emit("status");
        }
        backoff = 0;
      } catch (error) {
        backoff = Math.min((backoff || 2000) * 2, 30_000);
        const reason = error.statusCode === 403 ? "no permission to read the WhatsApp events queue (Storage Queue Data role)" : String(error.message).slice(0, 160);
        if (this.#queue === queue) {
          if (this.status.error !== reason) console.error(`[whatsapp] events queue unavailable: ${reason}`);
          Object.assign(this.status, { listening: false, error: reason });
          this.emit("status");
        }
      }
      await sleep(backoff || (received ? 100 : Date.now() < this.#activeUntil ? 1200 : 3000));
    }
  }

  async #handle(event) {
    if (!event?.eventType || this.#seenEvents.has(event.id)) return;
    this.#seenEvents.add(event.id);
    if (this.#seenEvents.size > 2000) this.#seenEvents.delete(this.#seenEvents.values().next().value);
    this.status.lastEventAt = new Date().toISOString();
    this.#activeUntil = Date.now() + 5 * 60_000;
    const data = event.data ?? {};
    if (event.eventType === "Microsoft.Communication.AdvancedMessageReceived" && data.channelType === "whatsapp") return this.#received(data, { line: "acs" });
    if (event.eventType === "Microsoft.Communication.AdvancedMessageDeliveryStatusUpdated") return this.#receipt(data);
  }

  /** An Infobip webhook call: incoming messages reach the agents like ACS ones; delivery and seen reports update the status. */
  async receiveInfobip(body) {
    const { inbound, reports } = parseInfobip(body);
    if (inbound.length || reports.length) {
      this.status.lastEventAt = new Date().toISOString();
      this.#activeUntil = Date.now() + 5 * 60_000;
    }
    for (const data of inbound) {
      if (data.messageId && this.#seenEvents.has(`ib-${data.messageId}`)) continue;
      if (data.messageId) this.#seenEvents.add(`ib-${data.messageId}`);
      await this.#received(data, { learn: false, line: "infobip" });
    }
    for (const data of reports) await this.#receipt(data);
    return { inbound: inbound.length, reports: reports.length };
  }

  async #received(data, { learn = true, line = "acs" } = {}) {
    if (learn && !this.channelId && data.to) {
      Object.assign(this.#settings, { channelId: data.to, learnedAt: new Date().toISOString() });
      console.log(`[whatsapp] channel connected: ${data.to} (learned from the first incoming message)`);
      this.emit("status");
    }
    const phone = toE164(data.from);
    if (!phone) return;
    const at = Date.parse(data.receivedTimestamp) || Date.now();
    const key = lineKey(line, phone);
    this.#lastInbound.set(key, Math.max(at, this.#lastInbound.get(key) ?? 0));
    const { contacts } = peopleWith(phone);
    const { guest, identity } = channelIdentity.forPhone(phone, "whatsapp");
    const message = await this.#save({
      id: newId(),
      direction: "in",
      phone,
      line,
      name: guest?.fullName ?? (contacts.length === 1 ? contacts[0].name : (data.contactName ?? null)),
      role: null,
      text: describeInbound(data).slice(0, 4000),
      kind: data.messageType ?? "text",
      ...(data.location ? { location: data.location } : {}),
      verified: identity ? { guestId: identity.guestId, guestName: identity.guestName, how: identity.how, label: identity.label } : null,
      status: "received",
      messageId: data.messageId ?? null,
      replyTo: data.context?.id ?? null,
      createdAt: new Date(at).toISOString(),
      clock: hotelClock.hhmm(),
    });
    this.emit("inbound", message);
    this.#releaseHeld(phone, line).catch((error) => console.error("[whatsapp] held updates failed:", error.message));
  }

  async #receipt(data) {
    const message = data.messageId ? this.list().find((m) => m.messageId === data.messageId) : null;
    if (!message) return;
    const status = String(data.status ?? "").toLowerCase();
    if (status === "failed") {
      const code = data.error?.channelCode;
      const reason = data.error?.reason ?? CHANNEL_ERRORS[code] ?? data.error?.channelMessage ?? "WhatsApp could not deliver it";
      const locked = Number(code) === 131031 || LOCKED.test(reason);
      if (locked) await this.#acsLocked(true);
      return this.#save({ ...message, status: "failed", reason: locked ? `${lockedText()}: replies cannot be delivered` : reason, code: data.error?.code ?? code ?? null });
    }
    if ((RANK[status] ?? 0) > (RANK[message.status] ?? 0)) return this.#save({ ...message, status, [`${status}At`]: new Date(Date.parse(data.receivedTimestamp) || Date.now()).toISOString() });
  }

  async #save(record) {
    this.#messages.set(record.id, record);
    if (this.#messages.size > MAX_MESSAGES) this.#messages.delete(this.list().at(-1).id);
    await this.#persist();
    this.emit("message", record);
    return record;
  }

  #persist() {
    return this.#write(JSON.stringify({ version: 1, settings: this.#settings, messages: [...this.#messages.values()] }, null, 2));
  }

  /**
   * The WhatsApp version of an email an agent sends in a mission: guests get it on their number; team contacts only when
   * that is switched on. Returns the message, or null when no WhatsApp update applies.
   */
  notifyFromEmail({ to, subject, heading, blocks = [], agentKey, workflowId, guestId, simulated = false }) {
    const guestFacing = /^(guest|waitlist):/.test(to?.key ?? "");
    if (guestFacing ? !this.#settings.notifyGuests : !this.#settings.notifyTeam) return null;
    const phone = toE164(to?.phone);
    if (!phone) return null;
    const agent = AGENTS[agentKey];
    if (agent && !agentAccess.allows(agentKey, "whatsapp.send")) {
      agentAccess.log({ agent: agentKey, op: "whatsapp.send", outcome: "blocked", what: `send ${to.name ?? "a contact"} the WhatsApp copy of “${String(subject ?? "").slice(0, 90)}”`, missionId: workflowId ?? null, practice: simulated });
      return null;
    }
    const paragraphs = blocks.filter((b) => b.type === "paragraph").map((b) => b.text);
    const facts = blocks.filter((b) => b.type === "facts").flatMap((b) => b.rows.filter(([, v]) => v != null && v !== "").slice(0, 6).map(([k, v]) => `• ${k}: ${v}`));
    const callouts = blocks.filter((b) => b.type === "callout").map((b) => `*${b.title}*${b.text ? ` ${b.text}` : ""}`);
    const text = [
      guestFacing ? null : `_For ${to.name}${to.role ? `, ${to.role}` : ""}_`,
      `*${config.hotel.name}*`,
      `*${heading ?? subject}*`,
      "",
      paragraphs.slice(0, 2).join("\n\n"),
      callouts.length ? `\n${callouts.slice(0, 2).join("\n")}` : null,
      facts.length ? `\n${facts.join("\n")}` : null,
      "",
      agent ? `— ${agent.name}, ${agent.title}` : null,
    ]
      .filter((line) => line !== null)
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 1500);
    return this.send({ to: phone, text, kind: "update", agentKey, author: "ai", name: to.name, role: to.role ?? null, workflowId, guestId, simulated });
  }
}

export const whatsapp = new WhatsAppChannel();
onCommunications(({ channel }) => ["whatsapp", "infobip", "events", "acs"].includes(channel) && whatsapp.reconfigure());
