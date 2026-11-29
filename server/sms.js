import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { acsMissing, config, onCommunications } from "./config.js";
import { auditLog } from "./audit-log.js";
import { getToken } from "./azure.js";
import { eventQueues } from "./event-queues.js";
import { telemetry } from "./telemetry.js";
import { hotelClock } from "./clock.js";
import { fullName } from "./crm.js";
import { AGENTS } from "./personas.js";
import { agentAccess } from "./agent-access.js";
import { readJson, writeQueue } from "./store.js";
import { decodeEvents, peopleWith, toE164 } from "./whatsapp.js";
import { infobip, parseInfobipSms } from "./infobip.js";
import { channelIdentity } from "./channel-identity.js";
import { say } from "./vocabulary.js";

const FILE = path.join(import.meta.dirname, "..", "data", "sms.json");
const API_VERSION = "2021-03-07";
// Messaging Connect requests (a partner number and its API key) need the preview SMS API.
const MC_API_VERSION = "2025-05-29-preview";
const MC = config.sms.messagingConnect;
// ACS's own lines (its number, Messaging Connect) need a connected Communication Services resource.
const acsOn = () => Boolean(config.acs.endpoint);
const mcReady = () => Boolean(acsOn() && MC.from && MC.apiKey);
const ACS_SCOPE = "https://communication.azure.com/.default";
// Read when a text goes out: Admin › Communications may move the app to another Communication Services resource.
const endpoint = () => config.acs.endpoint.replace(/\/+$/, "");
const MAX_MESSAGES = 600;
const MAX_TEXT = 640;
const RANK = { sending: 1, sent: 2, delivered: 3 };
const COUNTRIES = { 1: "the US, Canada and Puerto Rico", 7: "Russia", 20: "Egypt", 33: "France", 44: "the UK", 49: "Germany", 61: "Australia", 81: "Japan", 86: "China", 91: "India", 92: "Pakistan", 965: "Kuwait", 966: "Saudi Arabia", 968: "Oman", 971: "the UAE", 973: "Bahrain", 974: "Qatar" };
// Carriers act on these for toll-free numbers (ACS relays them): the hotel stops texting the number, and the AI never answers them.
const OPT_OUT = /^(stop|stopall|unsubscribe|cancel|end|quit|revoke|opt ?out)$/i;
const OPT_IN = /^(start|unstop)$/i;
// Infobip: incoming texts it keeps for the app are collected this often (every few seconds for a minute after a send).
const PULL_MS = 30_000;
const QUICK_PULL_MS = 5_000;
const SETTING_CHECK_MS = 10 * 60_000;
// A delivery result that has not reached the webhook is looked up in Infobip's log for this long after sending.
const LOG_LOOKUP_MS = 60 * 60_000;
// Infobip's trial refuses texts to every number but the one verified at sign-up.
const TRIAL_CODES = new Set(["EC_DEST_ADDRESS_NOT_IN_SMS_DEMO", "REJECTED_DESTINATION_NOT_REGISTERED"]);

const newId = () => `S-${randomBytes(4).toString("hex")}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function countryOf(phone) {
  const digits = String(phone ?? "").slice(1);
  for (const length of [3, 2, 1]) if (COUNTRIES[digits.slice(0, length)]) return COUNTRIES[digits.slice(0, length)];
  return null;
}

const reachText = (codes) => codes.map((code) => COUNTRIES[code.slice(1)] ?? code).join(", ");
// NANP numbers 555-0100 to 555-0199 are reserved for fiction: the demo guests' made-up numbers.
const fictional = (phone) => /^\+1\d{3}55501\d{2}$/.test(phone);
const isTollFree = (number) => /^\+18(00|33|44|55|66|77|88)\d{7}$/.test(number ?? "");

/** Text that reads well as an SMS: no WhatsApp or Markdown markers, emoji or typographic characters outside GSM-7. */
export function smsText(text, max = MAX_TEXT) {
  const plain = String(text ?? "")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?:;])/g, "$1$2")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\u2022\u00B7]/g, "-")
    .replace(/\u00A0/g, " ")
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 3).replace(/\s+\S*$/, "")}...` : plain;
}

/** SMS parts the text takes: 160 GSM-7 characters per single message (153 when split), 70 (67) for Unicode such as Arabic. */
function segmentsOf(text) {
  const [single, part] = /^[\n\r\x20-\x7E£¥èéùìòÇØøÅåÄÖÑÜäöñüàÉ€]*$/.test(text) ? [160, 153] : [70, 67];
  return text.length <= single ? 1 : Math.ceil(text.length / part);
}

function friendlyError(status, body, receipt) {
  if (status === 401 || status === 403) return "the app is not allowed to send texts from the hotel's number";
  if (status === 429) return "SMS sending is rate limited: try again shortly";
  return String(receipt?.errorMessage ?? body?.error?.message ?? `HTTP ${status}`).slice(0, 200);
}

/**
 * SMS through Azure Communication Services and Infobip: texts guests and contacts from the hotel's ACS number in its own
 * country and from its Infobip number everywhere else (Qatar included). ACS's incoming texts and delivery reports come
 * through Event Grid and a Storage queue (keyless); Infobip's on its webhook, and the hosted app also collects incoming
 * texts Infobip keeps for it. The demo handset lets the presenter text the hotel as a guest from the console: those
 * texts take the same path to the AI but never reach a carrier.
 * Emits "message" for every new or changed message and "inbound" for each text a person sends to the hotel.
 */
class SmsChannel extends EventEmitter {
  #messages = new Map();
  #settings = { notifyGuests: true, notifyTeam: false, optedOut: [] };
  #seenEvents = new Set();
  #write = writeQueue(FILE, "sms");
  #queue = null;
  #queueUrl = null;
  #stopped = false;
  #activeUntil = 0;
  #ib = { setting: { state: "checking" }, pulling: false, lastPullAt: null, lastInbound: null, error: null };
  #ibTimer = null;
  #ibChecks = null;
  #ibBusy = false;
  #quickUntil = 0;
  #started = false;
  status = { listening: false, lastEventAt: null, error: null };

  async load() {
    const data = await readJson(FILE);
    Object.assign(this.#settings, data?.settings ?? {});
    for (const message of data?.messages ?? []) this.#messages.set(message.id, message);
  }

  /** Starts reading the Event Grid queue (incoming texts and delivery reports) and, with Infobip, its incoming texts. */
  start() {
    this.#started = true;
    this.#startInfobip();
    this.#follow();
  }

  /** Reads the queue Admin › Communications › Incoming events sets now: a new one from now on, the old one's loop ends. */
  #follow() {
    const url = config.sms.eventsQueue;
    if (url === this.#queueUrl) return;
    this.#queueUrl = url;
    this.#queue = null;
    Object.assign(this.status, { listening: false, error: url ? null : config.hosted ? "No SMS events queue is set (Admin › Communications › Incoming events): incoming texts and delivery reports are not received" : "Incoming texts need the app's public address (PUBLIC_HOSTNAME)" });
    if (!url) return;
    getToken(ACS_SCOPE).catch(() => {});
    const queue = eventQueues.client(url);
    this.#queue = queue;
    this.#poll(queue);
  }

  stop() {
    this.#stopped = true;
    clearTimeout(this.#ibTimer);
  }

  list() {
    return [...this.#messages.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id) {
    return this.#messages.get(id) ?? null;
  }

  /** Whether this number has texted the hotel (a colleague may then reply to it). */
  hasWritten(phone) {
    return this.list().some((m) => m.direction === "in" && !m.handset && m.phone === phone);
  }

  /**
   * Whether a text can reach this number, and how: a conversation stays on the line the person texted; otherwise the ACS
   * number in its own country, Infobip for every other country, or ACS Messaging Connect.
   */
  reach(phone) {
    if (config.sms.enabled === false) return { ok: false, reason: "texts are switched off (Admin › Communications)" };
    const { countries } = config.sms;
    if (infobip.smsAvailable && this.#lineOf(phone) === "infobip") return { ok: true, via: "infobip" };
    if (acsOn() && config.sms.from && (!countries.length || countries.some((code) => phone.startsWith(code)))) return { ok: true, via: "acs" };
    if (infobip.smsAvailable) return { ok: true, via: "infobip" };
    if (mcReady()) return { ok: true, via: "mc" };
    if (!config.sms.from) return { ok: false, reason: "no SMS number is set up for the hotel" };
    if (!acsOn()) return { ok: false, reason: acsMissing() };
    return { ok: false, reason: `not sent to ${countryOf(phone) ?? "this country"}: the ${isTollFree(config.sms.from) ? "toll-free " : ""}SMS number texts ${reachText(countries)} only (other countries need a local sender)` };
  }

  /** The hotel number a text to this phone comes from. */
  senderFor(phone) {
    const { via } = phone ? this.reach(phone) : {};
    return via === "infobip" ? infobip.smsSender : via === "mc" ? MC.from : config.sms.from || null;
  }

  /** The line ("infobip" or "acs") this number last texted the hotel on, if it has. */
  #lineOf(phone) {
    return this.list().find((m) => m.direction === "in" && !m.handset && m.phone === phone)?.via ?? null;
  }

  view() {
    const queue = config.sms.eventsQueue ? new URL(config.sms.eventsQueue) : null;
    return {
      status: {
        ...this.status,
        from: config.sms.from || null,
        tollFree: isTollFree(config.sms.from),
        reaches: config.sms.countries.length ? reachText(config.sms.countries) : null,
        messagingConnect: { configured: mcReady(), from: MC.from || null, partner: MC.partner },
        infobip: infobip.smsAvailable ? this.#infobipView() : null,
        demoPhone: toE164(config.demoGuestPhone),
        hosted: config.hosted,
        queue: queue ? `${queue.host.split(".")[0]}${queue.pathname}` : null,
        aiReplies: config.sms.aiReplies,
      },
      settings: { notifyGuests: this.#settings.notifyGuests, notifyTeam: this.#settings.notifyTeam },
      messages: this.list().slice(0, 300),
    };
  }

  /** Infobip's line: its number, webhook, how incoming texts arrive (forwarded or collected) and any problem. */
  #infobipView() {
    const forwarding = this.#ib.setting.state === "forwarding" || this.#ib.lastInbound?.via === "webhook";
    const token = Boolean(config.infobip.webhookToken);
    const refused = this.list().find((m) => m.direction === "out" && m.via === "infobip" && ["failed", "delivered"].includes(m.status));
    return {
      sender: infobip.smsSender,
      webhook: config.callbackHost ? `https://${config.callbackHost}/api/sms/infobip` : "/api/sms/infobip",
      tokenSet: token,
      setting: this.#ib.setting,
      dedicated: Boolean(this.#ib.setting.dedicated),
      inbound: forwarding ? "forwarding" : config.hosted ? "pull" : "off",
      listening: config.hosted && (forwarding ? token : this.#ib.pulling),
      lastPullAt: this.#ib.lastPullAt,
      lastInbound: this.#ib.lastInbound,
      // The last result decides: a trial refusal shows until a text gets through.
      trial: refused?.status === "failed" && TRIAL_CODES.has(refused.code) ? { phone: refused.phone, at: refused.createdAt } : null,
      error: config.hosted && !token ? "INFOBIP_WEBHOOK_TOKEN is not set: Infobip cannot report deliveries or forward texts to the app" : this.#ib.error,
    };
  }

  async updateSettings({ notifyGuests, notifyTeam }) {
    if (typeof notifyGuests === "boolean") this.#settings.notifyGuests = notifyGuests;
    if (typeof notifyTeam === "boolean") this.#settings.notifyTeam = notifyTeam;
    await this.#persist();
    this.emit("status");
    return this.view();
  }

  /** The texts keep a month of history across hotel days (background missions' simulated texts three days). */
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
   * Texts a person from the hotel. A text for the demo handset stays in the app; one the sender cannot deliver (another
   * country, a made-up demo number, or a copy of the app that is not the hosted one) is kept as a preview, and a
   * simulated one (a background mission's) is only recorded.
   */
  async send({ to, text, kind = "update", agentKey = null, author = "ai", name = null, role = null, workflowId = null, guestId = null, conversationId = null, handset = null, simulated = false }) {
    const phone = toE164(to);
    // An agent's update speaks the edition; what a person types and the AI's live chat replies go as written.
    const body = smsText(author === "ai" && kind !== "chat" ? say(text) : text);
    const record = {
      id: newId(),
      direction: "out",
      phone,
      name,
      role,
      text: body,
      kind,
      agentKey,
      author,
      workflowId,
      guestId,
      conversationId,
      handset,
      status: "sending",
      reason: null,
      messageId: null,
      segments: segmentsOf(body),
      createdAt: new Date().toISOString(),
      clock: hotelClock.hhmm(),
    };
    if (handset) return this.#save({ ...record, status: "handset" });
    if (!phone) return this.#save({ ...record, status: "failed", reason: "no mobile number on file" });
    if (this.#settings.optedOut.includes(phone)) return this.#save({ ...record, status: "failed", reason: "this number replied STOP: no texts until it sends START" });
    if (simulated) return this.#save({ ...record, status: "simulated", reason: "Practice run: recorded, not sent" });
    if (fictional(phone)) return this.#save({ ...record, status: "preview", reason: "a made-up demo number (555-01xx): not sent" });
    const reach = this.reach(phone);
    if (!reach.ok) return this.#save({ ...record, status: "preview", reason: reach.reason });
    if (!config.hosted) return this.#save({ ...record, status: "preview", reason: "texts need the app's public address" });
    await this.#save({ ...record, via: reach.via });
    return this.#deliver(this.get(record.id));
  }

  async #deliver(record) {
    if (record.via === "infobip") return this.#deliverInfobip(record);
    const viaMc = record.via === "mc";
    try {
      const response = await fetch(`${endpoint()}/sms?api-version=${viaMc ? MC_API_VERSION : API_VERSION}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await getToken(ACS_SCOPE)}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: viaMc ? MC.from : config.sms.from,
          smsRecipients: [{ to: record.phone }],
          message: record.text,
          smsSendOptions: { enableDeliveryReport: true, tag: record.id, ...(viaMc && { messagingConnect: { apiKey: MC.apiKey, partner: MC.partner } }) },
        }),
        signal: AbortSignal.timeout(20_000),
      });
      const result = await response.json().catch(() => ({}));
      const receipt = result.value?.[0];
      if (!response.ok || !receipt?.successful) return this.#save({ ...record, status: "failed", reason: friendlyError(response.status, result, receipt) });
      return this.#sent(await this.#save({ ...record, status: "sent", messageId: receipt.messageId ?? null }));
    } catch (error) {
      return this.#save({ ...record, status: "failed", reason: String(error.message).slice(0, 200) });
    }
  }

  async #deliverInfobip(record) {
    let sent;
    try {
      sent = await infobip.sendSms({ to: record.phone, text: record.text, tag: record.id });
    } catch (error) {
      sent = { ok: false, reason: String(error.message).slice(0, 200) };
    }
    this.#quickPull();
    if (sent.ok) return this.#sent(await this.#save({ ...record, status: "sent", messageId: sent.messageId }));
    console.warn(`[sms] Infobip did not send ${record.id}: ${sent.code ?? sent.reason}`);
    return this.#save({ ...record, status: "failed", reason: sent.reason, code: sent.code ?? null, messageId: sent.messageId ?? null });
  }

  /** A text the carrier took, in the audit log: to whom, never its words (one not delivered is the platform's message.failed event). */
  #sent(m) {
    const via = { infobip: "Infobip", mc: "Messaging Connect" }[m.via] ?? "Azure Communication Services";
    auditLog.record({ category: "communication", action: "Sent an SMS", actor: m.author === "ai" && AGENTS[m.agentKey] ? { kind: "agent", name: AGENTS[m.agentKey].name, id: m.agentKey } : undefined, target: m.name ? `${m.name} (${m.phone})` : m.phone, detail: `${m.kind} text · ${m.segments} segment${m.segments === 1 ? "" : "s"} · ${via}`, source: "sms", correlationId: m.workflowId ?? undefined, data: { messageId: m.id, to: m.phone, kind: m.kind, via: m.via ?? "acs", segments: m.segments, missionId: m.workflowId ?? null, guestId: m.guestId ?? null } });
    return m;
  }

  /** An Infobip SMS webhook call: incoming texts reach the AI like any other; delivery reports update the texts. */
  async receiveInfobip(body) {
    const { inbound, reports } = parseInfobipSms(body);
    for (const data of inbound) await this.#receivedInfobip(data, "webhook");
    for (const report of reports) await this.#reportInfobip(report);
    return { inbound: inbound.length, reports: reports.length };
  }

  #startInfobip() {
    if (!infobip.smsAvailable) return;
    const check = () => this.#checkInfobip().catch((error) => console.error("[sms] Infobip setting check failed:", error.message));
    check();
    this.#ibChecks ??= setInterval(check, SETTING_CHECK_MS).unref();
    if (config.hosted) this.#pullInfobip();
  }

  /** Admin › Communications changed the lines or the queue (`config` has them): a new Infobip number is checked and read at once, a new queue read. */
  reconfigure() {
    if (!this.#started) return;
    this.#startInfobip();
    this.#follow();
    this.emit("status");
  }

  /** Reads the number's inbound setting; the hosted app points a dedicated number's texts at its webhook (INFOBIP_FORWARDING). */
  async #checkInfobip({ force = false } = {}) {
    if (!infobip.smsAvailable) return this.#ib.setting;
    let setting = await infobip.smsInboundSetting();
    const fixable = setting.dedicated && ["none", "stale", "pull"].includes(setting.state);
    if (config.hosted && setting.dedicated && (force || (config.infobip.forwarding && fixable))) {
      setting = { ...(await infobip.ensureForwarding({ channel: "SMS", number: config.infobip.smsSender, kind: "sms", format: "MO_JSON_2", force })), dedicated: true };
    }
    const changed = ["state", "type", "target", "reason", "error"].some((key) => setting[key] !== this.#ib.setting[key]);
    this.#ib.setting = { ...setting, checkedAt: new Date().toISOString() };
    if (changed) this.emit("status");
    return this.#ib.setting;
  }

  /** "Set up forwarding" in the console: the hotel's dedicated Infobip number forwards incoming texts to this app. */
  async ensureForwarding() {
    if (!infobip.smsAvailable) throw Object.assign(new Error("Infobip SMS is not configured"), { status: 409 });
    await this.#checkInfobip({ force: true });
    return this.view();
  }

  /** Faster collection for a minute after a send, so a delivery result shows quickly even without the webhook. */
  #quickPull() {
    this.#quickUntil = Date.now() + 60_000;
    if (!this.#ibBusy) this.#scheduleInfobip(QUICK_PULL_MS);
  }

  #scheduleInfobip(ms) {
    if (this.#stopped || !config.hosted || !infobip.smsAvailable) return;
    clearTimeout(this.#ibTimer);
    this.#ibTimer = setTimeout(() => this.#pullInfobip(), ms);
  }

  /** Collects the incoming texts Infobip kept for the app and looks up delivery results the webhook has not brought. */
  async #pullInfobip() {
    if (this.#ibBusy) return;
    this.#ibBusy = true;
    const before = `${this.#ib.pulling}|${this.#ib.error}`;
    try {
      // Infobip hands each incoming text out once: one that cannot be taken must not lose the others.
      for (const data of await infobip.smsInbox()) await this.#receivedInfobip(data, "pull").catch((error) => console.error("[sms] could not take an incoming text:", error.message));
      Object.assign(this.#ib, { pulling: true, error: null, lastPullAt: new Date().toISOString() });
      await this.#lookUpDeliveries().catch((error) => console.error("[sms] Infobip delivery log unavailable:", error.message));
    } catch (error) {
      if (this.#ib.error !== error.message) console.error("[sms] Infobip incoming texts unavailable:", error.message);
      Object.assign(this.#ib, { pulling: false, error: error.message });
    } finally {
      this.#ibBusy = false;
    }
    if (`${this.#ib.pulling}|${this.#ib.error}` !== before) this.emit("status");
    this.#scheduleInfobip(Date.now() < this.#quickUntil ? QUICK_PULL_MS : PULL_MS);
  }

  async #lookUpDeliveries() {
    const waiting = this.list()
      .filter((m) => m.via === "infobip" && m.direction === "out" && m.status === "sent" && m.messageId && Date.now() - Date.parse(m.createdAt) < LOG_LOOKUP_MS)
      .slice(0, 20);
    if (!waiting.length) return;
    for (const report of await infobip.smsLogs(waiting.map((m) => m.messageId))) await this.#reportInfobip(report);
  }

  /** An incoming text through Infobip, once (the webhook and the inbox can both hand it over). */
  async #receivedInfobip(data, how) {
    const key = `ib-${data.messageId}`;
    if (data.messageId && (this.#seenEvents.has(key) || this.list().some((m) => m.direction === "in" && m.messageId === data.messageId))) return;
    if (data.messageId) this.#remember(key);
    const firstOfKind = this.#ib.lastInbound?.via !== how;
    this.#ib.lastInbound = { via: how, at: new Date().toISOString() };
    this.status.lastEventAt = this.#ib.lastInbound.at;
    await this.#received({ from: data.from, message: data.text, receivedTimestamp: data.receivedTimestamp, messageId: data.messageId }, "infobip");
    if (firstOfKind) this.emit("status");
  }

  async #reportInfobip({ messageId, tag, status, reason, code, at }) {
    const message = this.list().find((m) => m.direction === "out" && m.via === "infobip" && ((messageId && m.messageId === messageId) || (tag && m.id === tag)));
    if (!message || status === "sent") return;
    if (status === "delivered" && (RANK[message.status] ?? 0) < RANK.delivered) return this.#save({ ...message, status: "delivered", messageId: message.messageId ?? messageId, deliveredAt: at });
    if (status === "failed" && !["failed", "delivered"].includes(message.status)) return this.#save({ ...message, status: "failed", reason, code, messageId: message.messageId ?? messageId });
  }

  #remember(key) {
    this.#seenEvents.add(key);
    if (this.#seenEvents.size > 2000) this.#seenEvents.delete(this.#seenEvents.values().next().value);
  }

  /** The demo handset: the presenter texts the hotel as this guest; the text reaches the AI like a real one. */
  async handsetMessage(guest, text) {
    const message = await this.#save({
      id: newId(),
      direction: "in",
      phone: toE164(guest.phone),
      name: fullName(guest),
      role: null,
      text: smsText(text),
      kind: "text",
      handset: guest.id,
      status: "received",
      messageId: null,
      createdAt: new Date().toISOString(),
      clock: hotelClock.hhmm(),
    });
    this.emit("inbound", message);
    return message;
  }

  /**
   * The SMS version of an email an agent sends in a mission: guests get it on their mobile; team contacts only when that
   * is switched on. Returns the message, or null when no text applies.
   */
  notifyFromEmail({ to, subject, heading, blocks = [], agentKey, workflowId, guestId, simulated = false }) {
    const guestFacing = /^(guest|waitlist):/.test(to?.key ?? "");
    if (guestFacing ? !this.#settings.notifyGuests : !this.#settings.notifyTeam) return null;
    const phone = toE164(to?.phone);
    if (!phone) return null;
    const agent = AGENTS[agentKey];
    if (agent && !agentAccess.allows(agentKey, "sms.send")) {
      agentAccess.log({ agent: agentKey, op: "sms.send", outcome: "blocked", what: `text ${to.name ?? "a contact"} the SMS copy of “${String(subject ?? "").slice(0, 90)}”`, missionId: workflowId ?? null, practice: simulated });
      return null;
    }
    const title = smsText(heading ?? subject, 90);
    const paragraph = blocks.find((b) => b.type === "paragraph")?.text ?? "";
    const lead = smsText(paragraph.replace(/^(dear|hello|hi)\s[^,]{1,60},\s*/i, "").replace(/^\w/, (c) => c.toUpperCase()), 180);
    const facts = blocks
      .filter((b) => b.type === "facts")
      .flatMap((b) => b.rows.filter(([, v]) => v != null && v !== ""))
      .slice(0, 2)
      .map(([k, v]) => `${k}: ${v}`);
    // A shared Infobip number (a trial's) passes on only the replies that start with the account's keyword.
    const keyword = guestFacing && this.reach(phone).via === "infobip" ? this.#ib.setting.keyword : null;
    const text = [
      guestFacing ? null : `For ${to.name}:`,
      `${config.hotel.brand}: ${/[.!?]$/.test(title) ? title : `${title}.`}`,
      lead,
      facts.length ? smsText(facts.join("; "), 120) : null,
      guestFacing ? `Reply to this text${keyword ? `, starting with ${keyword},` : ""} to reach ${AGENTS.concierge.name}, our AI concierge.` : agent ? `- ${agent.name}, ${agent.title}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    return this.send({ to: phone, text, kind: "update", agentKey, author: "ai", name: to.name, role: to.role ?? null, workflowId, guestId, simulated });
  }

  async #poll(queue) {
    let backoff = 0;
    while (!this.#stopped && this.#queue === queue) {
      let received = 0;
      try {
        const { receivedMessageItems } = await telemetry.time("queues", "sms events", () => queue.receiveMessages({ numberOfMessages: 32, visibilityTimeout: 60 }));
        telemetry.count("eventgrid", receivedMessageItems.length);
        received = receivedMessageItems.length;
        for (const item of receivedMessageItems) {
          try {
            for (const event of decodeEvents(item.messageText)) await this.#handle(event);
          } catch (error) {
            console.error("[sms] could not read an event:", error.message);
          }
          await queue.deleteMessage(item.messageId, item.popReceipt).catch((error) => console.error("[sms] could not remove an event:", error.message));
        }
        if (this.#queue === queue && (!this.status.listening || this.status.error)) {
          Object.assign(this.status, { listening: true, error: null });
          this.emit("status");
        }
        backoff = 0;
      } catch (error) {
        backoff = Math.min((backoff || 2000) * 2, 30_000);
        const reason = error.statusCode === 403 ? "no permission to read the SMS events queue (Storage Queue Data role)" : String(error.message).slice(0, 160);
        if (this.#queue === queue) {
          if (this.status.error !== reason) console.error(`[sms] events queue unavailable: ${reason}`);
          Object.assign(this.status, { listening: false, error: reason });
          this.emit("status");
        }
      }
      await sleep(backoff || (received ? 100 : Date.now() < this.#activeUntil ? 1200 : 3000));
    }
  }

  async #handle(event) {
    if (!event?.eventType || this.#seenEvents.has(event.id)) return;
    this.#remember(event.id);
    this.status.lastEventAt = new Date().toISOString();
    this.#activeUntil = Date.now() + 5 * 60_000;
    const data = event.data ?? {};
    if (event.eventType === "Microsoft.Communication.SMSReceived") return this.#received(data);
    if (event.eventType === "Microsoft.Communication.SMSDeliveryReportReceived") return this.#report(data);
  }

  async #received(data, via = "acs") {
    const phone = toE164(data.from);
    // The hotel's own numbers never talk to themselves (no reply loops).
    if (!phone || [config.sms.from, MC.from, infobip.smsSender].some((own) => phone === toE164(own))) return;
    const text = String(data.message ?? "").trim();
    const keyword = OPT_OUT.test(text) ? "stop" : OPT_IN.test(text) ? "start" : null;
    if (keyword) {
      const optedOut = new Set(this.#settings.optedOut);
      if (keyword === "stop") optedOut.add(phone);
      else optedOut.delete(phone);
      this.#settings.optedOut = [...optedOut];
    }
    const { guests, contacts } = peopleWith(phone);
    const { guest, identity } = channelIdentity.forPhone(phone, "sms");
    const at = Date.parse(data.receivedTimestamp) || Date.now();
    const message = await this.#save({
      id: newId(),
      direction: "in",
      phone,
      name: guest ? fullName(guest) : guests.length === 0 && contacts.length === 1 ? contacts[0].name : null,
      role: null,
      text: text.slice(0, 2000),
      kind: keyword ? "keyword" : "text",
      handset: null,
      verified: identity ? { guestId: identity.guestId, guestName: identity.guestName, how: identity.how, label: identity.label } : null,
      status: "received",
      via,
      messageId: data.messageId ?? null,
      createdAt: new Date(at).toISOString(),
      clock: hotelClock.hhmm(),
    });
    if (!keyword) this.emit("inbound", message);
  }

  async #report(data) {
    const message = this.list().find((m) => m.direction === "out" && ((data.messageId && m.messageId === data.messageId) || (data.tag && m.id === data.tag)));
    const status = String(data.deliveryStatus ?? "").toLowerCase();
    if (!message) return console.log(`[sms] delivery report for a text sent outside the app: ${data.deliveryStatus ?? "unknown"}${data.deliveryStatusDetails ? ` (${data.deliveryStatusDetails})` : ""}`);
    if (status === "delivered" && (RANK[message.status] ?? 0) < RANK.delivered) return this.#save({ ...message, status: "delivered", deliveredAt: new Date(Date.parse(data.receivedTimestamp) || Date.now()).toISOString() });
    if (status === "failed") return this.#save({ ...message, status: "failed", reason: String(data.deliveryStatusDetails || "the carrier could not deliver it").slice(0, 200) });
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
}

export const sms = new SmsChannel();
onCommunications(({ channel }) => ["sms", "infobip", "events", "acs"].includes(channel) && sms.reconfigure());
