import { timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { telemetry } from "./telemetry.js";

/**
 * Infobip, the hotel's messaging partner. WhatsApp: the hotel's dedicated WhatsApp sender (free-form text inside the
 * 24-hour window, an approved template outside it). SMS: texts from the hotel's Infobip number to the countries the ACS
 * number cannot reach (Qatar included). Incoming messages and delivery reports arrive on the webhooks
 * (/api/whatsapp/infobip and /api/sms/infobip, ?token=…); the hosted app points the sender's inbound configuration at
 * them itself (Resource Management API).
 */
const ib = config.infobip;
const digits = (phone) => String(phone ?? "").replace(/\D/g, "");

function errorOf(status, body) {
  if (status === 401 || status === 403) return "Infobip refused the API key";
  if (status === 429) return "Infobip rate limit: try again shortly";
  const text = body?.requestError?.serviceException?.text ?? body?.requestError?.policyException?.text ?? body?.violations?.[0]?.violation ?? body?.description ?? body?.errorMessage;
  return String(text ?? `Infobip HTTP ${status}`).slice(0, 200);
}

async function call(method, path, body, op) {
  const response = await telemetry.time("infobip", op, () =>
    fetch(`${ib.baseUrl}${path}`, {
      method,
      headers: { Authorization: `App ${ib.apiKey}`, Accept: "application/json", ...(body && { "Content-Type": "application/json" }) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    }),
  );
  const result = await response.json().catch(() => ({}));
  return { response, result };
}
const post = (path, body, op) => call("POST", path, body, op);

async function get(path, op) {
  const { response, result } = await call("GET", path, null, op);
  if (!response.ok) throw Object.assign(new Error(errorOf(response.status, result)), { status: response.status });
  return result;
}

// Infobip's status groups for a sent message.
const FAILED_GROUPS = new Set(["REJECTED", "UNDELIVERABLE", "EXPIRED"]);

// Infobip times look like 2026-10-10T09:00:00.000+0300.
const iso = (value) => {
  const at = Date.parse(String(value ?? "").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return new Date(Number.isFinite(at) ? at : Date.now()).toISOString();
};

const TRIAL = "Infobip trial: only the verified number can receive. Add funds to the Infobip account, or verify this number in it";
const FLOODING = "too many texts to this number in an hour (Infobip's safety limit): try again later";
const NO_CREDIT = "the Infobip account is out of credit: top it up";
const SENDER = "the hotel's WhatsApp sender has a problem at Infobip or Meta: check it in the Infobip portal (Channels, WhatsApp, Senders)";
// What a text that did not arrive means for the hotel, by Infobip's error or status name.
const SMS_REASONS = {
  EC_DEST_ADDRESS_NOT_IN_SMS_DEMO: TRIAL,
  REJECTED_DESTINATION_NOT_REGISTERED: TRIAL,
  EC_EXCEEDED_THE_TIME_LIMIT_OF_SMS_DEMO: "the Infobip trial has ended: upgrade the Infobip account",
  EC_EXCEEDED_THE_MAX_NUMBER: "the Infobip trial's free texts are used up: upgrade the Infobip account",
  REJECTED_NOT_ENOUGH_CREDITS: NO_CREDIT,
  REJECTED_PREPAID_PACKAGE_EXPIRED: "the Infobip credit has expired: top up the account",
  EC_MONTHLY_LIMIT_REACHED: "the Infobip account reached its monthly limit",
  REJECTED_SOURCE: "Infobip does not accept this sender yet: register it in the Infobip account",
  REJECTED_SENDER: "the sender is blocked in the Infobip account",
  REJECTED_ROUTE_NOT_AVAILABLE: "the Infobip account cannot text this country yet: ask Infobip to enable it",
  REJECTED_NETWORK: "the Infobip account does not cover this mobile network",
  REJECTED_DESTINATION_BLOCKLISTED: "this number is blocked for texts",
  EC_BLACKLISTED_DESTINATIONADDRESS: "this number is blocked for texts",
  REJECTED_PREFIX_MISSING: "not a valid mobile number",
  REJECTED_DESTINATION: "not a valid mobile number",
  EC_INVALID_DESTINATION_ADDRESS: "not a valid mobile number",
  REJECTED_DND: "the number is on a do-not-disturb list",
  REJECTED_FLOODING_FILTER: FLOODING,
  EC_DESTINATION_FLOODING: FLOODING,
  EC_DESTINATION_TXT_FLOODING: FLOODING,
  EC_ABSENT_SUBSCRIBER: "the phone is switched off or out of coverage",
  EC_ABSENT_SUBSCRIBER_SM: "the phone is switched off or out of coverage",
  EC_UNKNOWN_SUBSCRIBER: "the mobile network does not know this number",
  SIGNALS_BLOCKED: "stopped by Infobip's fraud protection",
  EC_SIGNALS_BLOCKED: "stopped by Infobip's fraud protection",
};
// WhatsApp (Infobip's chat error codes): the same trial and credit rules, plus Meta's.
const WA_REASONS = {
  EC_DEST_ADDRESS_NOT_IN_SMS_DEMO: TRIAL,
  REJECTED_DESTINATION_NOT_REGISTERED: TRIAL,
  REJECTED_NOT_ENOUGH_CREDITS: NO_CREDIT,
  REJECTED_PREPAID_PACKAGE_EXPIRED: "the Infobip credit has expired: top up the account",
  EC_NO_SESSION: "more than 24 hours since this number last wrote to the hotel: WhatsApp needs an approved template",
  EC_INVALID_TEMPLATE: "WhatsApp refused the template: check it in the Infobip portal",
  EC_INVALID_TEMPLATE_ARGS: "WhatsApp refused the template's values (placeholders)",
  EC_TEMPLATE_BLOCKED_BY_USER: "the guest has blocked this template",
  EC_UNKNOWN_USER: "this number does not use WhatsApp",
  EC_BLOCKED_USER: "the guest has blocked the hotel's WhatsApp",
  EC_SENDER_NOT_REGISTERED: SENDER,
  EC_CONFIGURATION_ERROR: SENDER,
  EC_SERVICE_NOT_ACTIVATED: SENDER,
  EC_MISSING_SENDER_METADATA: SENDER,
  EC_ACCOUNT_ISSUE: SENDER,
  EC_UNAUTHORIZED_ACCESS: SENDER,
  EC_FORBIDDEN_ACCESS: SENDER,
  EC_LIMITED_FUNCTIONALITY: "Meta has limited the hotel's WhatsApp account: see Account quality in WhatsApp Manager",
  EC_SPAM_RATE: "WhatsApp's limit for the hotel's sender was reached (quality rating): try again later",
  EC_DESTINATION_MESSAGE_QUOTA_REACHED: "WhatsApp's limit for messages to this number was reached",
  EC_DISTINCT_DESTINATION_QUOTA_REACHED: "the hotel's WhatsApp sender reached its daily limit of new contacts",
  EC_MEDIA_UNSUPPORTED: "WhatsApp does not support this media",
  REJECTED_SOURCE: SENDER,
  REJECTED_SENDER: SENDER,
  SIGNALS_BLOCKED: "stopped by Infobip's fraud protection",
};

const errorName = (error) => (error?.name && error.name !== "NO_ERROR" ? error.name : null);

/** A text's state from Infobip's status and error: sent (on its way), delivered, or failed with a plain reason and the code. */
export function smsOutcome({ status, error } = {}) {
  const group = String(status?.groupName ?? "").toUpperCase();
  if (group === "DELIVERED") return { status: "delivered", reason: null, code: null };
  if (!FAILED_GROUPS.has(group)) return { status: "sent", reason: null, code: null };
  const name = errorName(error);
  const fallback =
    group === "EXPIRED" ? "not delivered in time: the phone may be off or out of coverage" : group === "UNDELIVERABLE" ? "the mobile operator could not deliver it" : `Infobip did not send it (${String(status?.description ?? status?.name ?? "no reason given").replace(/\.$/, "")})`;
  return { status: "failed", reason: SMS_REASONS[name] ?? SMS_REASONS[status?.name] ?? fallback, code: name ?? status?.name ?? group };
}

/** Why a WhatsApp message did not arrive, in plain words, with Infobip's code. */
export function waFailure({ status, error } = {}) {
  const name = errorName(error);
  const text = WA_REASONS[name] ?? WA_REASONS[status?.name] ?? error?.description ?? status?.description ?? "WhatsApp could not deliver it";
  return { reason: String(text).replace(/\.$/, ""), code: name ?? status?.name ?? null };
}

// On a shared number a text starts with the account's keyword: the concierge reads it without the keyword.
const inboundSms = (r) => {
  const clean = r.keyword && typeof r.cleanText === "string" ? r.cleanText.trim() : "";
  return { from: `+${digits(r.from)}`, to: digits(r.to), messageId: r.messageId ?? null, text: clean || String(r.text ?? r.cleanText ?? ""), receivedTimestamp: iso(r.receivedAt) };
};

/** Incoming texts and delivery reports in an Infobip SMS webhook body or inbox pull. */
export function parseInfobipSms(body) {
  const results = Array.isArray(body?.results) ? body.results : [];
  const inbound = results.filter((r) => r?.from && !r.status && typeof (r.text ?? r.cleanText) === "string").map(inboundSms);
  const reports = results.filter((r) => r?.status && (r.messageId || r.callbackData)).map((r) => ({ messageId: r.messageId ?? null, tag: r.callbackData ?? null, at: iso(r.doneAt ?? r.sentAt), ...smsOutcome(r) }));
  return { inbound, reports };
}

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return String(url).slice(0, 80);
  }
};
// A webhook address as the console and the log show it: never the token.
export const withoutToken = (url) => String(url ?? "").replace(/\?.*$/, "?token=…");

// ---- WhatsApp templates ----

// The hotel's own UTILITY template: the guest's name and one update. Requested from the WhatsApp page, never automatically.
export const HOTEL_TEMPLATE_NAME = "althuraya_stay_update";
export function hotelTemplate() {
  const { name } = config.hotel;
  return {
    name: HOTEL_TEMPLATE_NAME,
    language: "en",
    category: "UTILITY",
    structure: {
      body: {
        text: `Hello {{1}}, here is an update about your stay at ${name}: {{2}} Reply to this message to chat with our concierge.`,
        examples: ["Mr. Shah", "Your airport pickup is confirmed for 14:30 with Pearl Luxury Limousines."],
      },
      footer: { text: `${name} · Doha`.slice(0, 60) },
    },
  };
}

const placeholderCount = (text) => new Set(String(text ?? "").match(/\{\{\s*\d+\s*\}\}/g) ?? []).size;
const RETAIL = /\b(order|orders|ship|ships|shipping|shipped|delivery|purchase|cart|parcel|package)\b/i;

/**
 * Whether an approved template can carry a hotel update: English, the guest's name and the update at most (one or two
 * placeholders), no media header or button value to fill, and not written for online shopping.
 */
export function templateFit(t) {
  const body = t.structure?.body?.text ?? "";
  const count = placeholderCount(body);
  const header = t.structure?.header;
  const buttons = t.structure?.buttons ?? [];
  const no = (reason) => ({ fits: false, reason, placeholders: count });
  if (t.status !== "APPROVED") return no(`${String(t.status ?? "unknown").toLowerCase().replace(/_/g, " ")} at Meta`);
  if (!/^en/i.test(t.language ?? "")) return no("not in English");
  if (t.category === "AUTHENTICATION") return no("an authentication template");
  if (header && (header.format !== "TEXT" || placeholderCount(header.text))) return no("its header needs a picture or a value");
  if (buttons.some((b) => placeholderCount(b.url))) return no("its button needs a value");
  if (RETAIL.test(body) || RETAIL.test(header?.text)) return no("written for online orders and shipping, not a hotel stay");
  if (count === 0) return no("fixed text: it cannot carry an update");
  if (count > 2) return no(`needs ${count} details: it is written for one kind of booking`);
  if (buttons.some((b) => /example\.com/i.test(b.url ?? ""))) return no("its button links to example.com");
  return { fits: true, reason: count === 2 ? "the guest's name and the update" : "the update", placeholders: count };
}

export const infobip = {
  get available() {
    return Boolean(ib.baseUrl && ib.apiKey && ib.whatsappSender);
  },
  get sender() {
    return ib.whatsappSender ? `+${ib.whatsappSender}` : null;
  },
  get template() {
    return ib.whatsappTemplate || null;
  },

  /** The webhook addresses of the hosted app (Infobip calls them with each message and status change). */
  webhookUrl(kind) {
    return config.hosted && ib.webhookToken ? `https://${config.callbackHost}/api/${kind}/infobip?token=${encodeURIComponent(ib.webhookToken)}` : undefined;
  },
  notifyUrl() {
    return this.webhookUrl("whatsapp");
  },

  /** A webhook call is ours only with the configured token (compared in constant time). */
  verifies(token) {
    const expected = Buffer.from(ib.webhookToken || "");
    const given = Buffer.from(String(token ?? ""));
    return expected.length > 0 && expected.length === given.length && timingSafeEqual(expected, given);
  },

  /** Free-form text inside the 24-hour window. */
  async sendText({ to, text, messageId }) {
    const { response, result } = await post("/whatsapp/1/message/text", { from: ib.whatsappSender, to: digits(to), messageId, content: { text: String(text).slice(0, 4096) }, notifyUrl: this.notifyUrl() }, "send text");
    if (!response.ok) return { ok: false, reason: errorOf(response.status, result), code: `HTTP ${response.status}` };
    if (FAILED_GROUPS.has(result.status?.groupName)) return { ok: false, ...waFailure(result) };
    return { ok: true, messageId: result.messageId ?? messageId };
  },

  /** An approved template outside the window, with its placeholders in order (positional). */
  async sendTemplate({ to, template, placeholders, messageId }) {
    const values = placeholders.map((value) => String(value).replace(/\s+/g, " ").trim().slice(0, 1000));
    const message = { from: ib.whatsappSender, to: digits(to), messageId, content: { templateName: template.name, templateData: { body: { type: "POSITIONAL_PARAMETERS", placeholders: values } }, language: template.language }, notifyUrl: this.notifyUrl() };
    const { response, result } = await post("/whatsapp/1/message/template", { messages: [message] }, "send template");
    const sent = result.messages?.[0];
    if (!response.ok) return { ok: false, reason: errorOf(response.status, result), code: `HTTP ${response.status}` };
    if (FAILED_GROUPS.has(sent?.status?.groupName)) return { ok: false, ...waFailure(sent) };
    return { ok: true, messageId: sent?.messageId ?? messageId };
  },

  /** The sender's templates with Meta's status and whether each can carry a hotel update. */
  async templates() {
    const { templates = [] } = await get(`/whatsapp/2/senders/${ib.whatsappSender}/templates`, "templates");
    return templates.map((t) => ({
      id: t.id ?? null,
      name: t.name,
      language: t.language,
      status: t.status,
      category: t.category,
      body: t.structure?.body?.text ?? "",
      header: t.structure?.header?.text ?? null,
      buttons: (t.structure?.buttons ?? []).map((b) => b.text).filter(Boolean),
      createdAt: t.createdAt ?? null,
      ...templateFit(t),
    }));
  },

  /** Asks Meta (through Infobip) to approve the hotel's own UTILITY template. */
  async requestTemplate() {
    const { response, result } = await post(`/whatsapp/2/senders/${ib.whatsappSender}/templates`, hotelTemplate(), "request template");
    if (!response.ok) return { ok: false, status: response.status, reason: errorOf(response.status, result) };
    return { ok: true, template: { name: result.name ?? HOTEL_TEMPLATE_NAME, status: result.status ?? "PENDING", language: result.language ?? "en" } };
  },

  // ---- incoming messages: where Infobip sends them (Resource Management API) ----

  /**
   * How a number's inbound configuration hands over incoming messages for a channel: forwarding to this app (with the
   * current token), somewhere else, kept for pulling, or nowhere. The token is never part of what this returns.
   */
  async inboundSetting(channel, number, wanted) {
    try {
      const list = await get(`/resource-management/1/inbound-message-configurations?channel=${channel}&number=${number}`, "inbound settings");
      const configs = Array.isArray(list) ? list : (list?.results ?? list?.configurations ?? []);
      const setting = configs.find((c) => !c.keyword) ?? configs[0] ?? null;
      const forwarding = setting?.forwarding ?? null;
      const base = { configurationKey: setting?.configurationKey ?? null, checkedAt: new Date().toISOString() };
      if (!forwarding?.type || forwarding.type === "NO_ACTION") return { ...base, state: "none" };
      if (forwarding.type === "PULL") return { ...base, state: "pull" };
      if (forwarding.type !== "HTTP_FORWARD") return { ...base, state: "other", type: forwarding.type };
      if (wanted && forwarding.url === wanted) return { ...base, state: "forwarding", target: withoutToken(forwarding.url) };
      const ours = Boolean(config.publicHost) && [config.callbackHost, config.publicHost].includes(hostOf(forwarding.url));
      return { ...base, state: ours ? "stale" : "elsewhere", target: ours ? withoutToken(forwarding.url) : hostOf(forwarding.url) };
    } catch (error) {
      return { state: "unknown", checkedAt: new Date().toISOString(), reason: error.status === 401 || error.status === 403 ? "the API key may not read inbound settings (scope numbers:manage)" : error.message };
    }
  },

  /**
   * Points a number's inbound configuration for a channel at this app's webhook, if it does not already. Another app's
   * address is replaced only when a person asks (force). Returns the setting afterwards and whether it changed.
   */
  async ensureForwarding({ channel, number, kind, format, force = false }) {
    const url = this.webhookUrl(kind);
    if (!url) return { state: "skipped", reason: config.hosted ? "INFOBIP_WEBHOOK_TOKEN is not set" : "the app needs its public address (PUBLIC_HOSTNAME)", changed: false };
    const before = await this.inboundSetting(channel, number, url);
    if (before.state === "forwarding" || before.state === "unknown") return { ...before, changed: false };
    if (before.state === "elsewhere" && !force) return { ...before, changed: false, reason: `forwards to ${before.target}: set up forwarding here from the console to replace it` };
    const { response, result } = await post("/resource-management/1/inbound-message-configurations", { channel, number, forwarding: { type: "HTTP_FORWARD", url, format } }, "set inbound forwarding");
    if (!response.ok) return { ...before, changed: false, error: errorOf(response.status, result) };
    console.log(`[infobip] ${channel} to +${number} now forwards to ${withoutToken(url)}`);
    return { ...(await this.inboundSetting(channel, number, url)), changed: true };
  },

  // ---- SMS ----

  get smsAvailable() {
    return Boolean(ib.baseUrl && ib.apiKey && ib.smsSender);
  },
  get smsSender() {
    return ib.smsSender ? `+${ib.smsSender}` : null;
  },

  /** Where Infobip reports each text's delivery: the hosted app's SMS webhook with the token. */
  smsNotifyUrl() {
    return this.webhookUrl("sms");
  },

  /** One text from the hotel's Infobip number; `tag` comes back in the delivery report. */
  async sendSms({ to, text, tag }) {
    const url = this.smsNotifyUrl();
    const message = { sender: ib.smsSender, destinations: [{ to: digits(to) }], content: { text: String(text) }, webhooks: { ...(url && { delivery: { url } }), contentType: "application/json", callbackData: tag } };
    const { response, result } = await post("/sms/3/messages", { messages: [message] }, "send sms");
    if (!response.ok) return { ok: false, reason: errorOf(response.status, result), code: `HTTP ${response.status}` };
    const sent = result.messages?.[0];
    const outcome = smsOutcome(sent);
    if (outcome.status === "failed") return { ok: false, reason: outcome.reason, code: outcome.code, messageId: sent?.messageId ?? null };
    return { ok: true, messageId: sent?.messageId ?? null };
  },

  /** Incoming texts Infobip kept for the app: each is handed out once, and only for a number set to keep them. */
  async smsInbox() {
    return parseInfobipSms(await get("/sms/1/inbox/reports?limit=100", "sms inbox")).inbound;
  },

  /** Infobip's log of texts sent in the last 48 hours: delivery results that did not reach the webhook. */
  async smsLogs(messageIds) {
    const result = await get(`/sms/3/logs?messageId=${messageIds.map(encodeURIComponent).join(",")}&limit=${messageIds.length}`, "sms logs");
    return (result.results ?? []).filter((r) => r?.messageId).map((r) => ({ messageId: r.messageId, at: iso(r.doneAt ?? r.sentAt), ...smsOutcome(r) }));
  },

  /** The hotel's Infobip SMS number in the account: whether it is shared (a trial's: texts need its keyword). */
  async smsNumber() {
    const { numbers = [] } = await get("/numbers/1/numbers?limit=100", "numbers");
    const number = numbers.find((n) => digits(n.number) === ib.smsSender);
    return number ? { numberKey: number.numberKey ?? null, shared: Boolean(number.shared), keyword: number.shared ? ((number.keywords ?? []).find(Boolean) ?? null) : null } : null;
  },

  /**
   * What the hotel's Infobip SMS number does with incoming texts: forward them to this app, keep them for it, or else.
   * A dedicated number is read from its inbound configuration; a shared number (an Infobip trial's) passes on only the
   * texts that start with the account's keyword.
   */
  async smsInboundSetting() {
    try {
      const number = await this.smsNumber();
      if (!number) return { state: "unknown", reason: "the number is not in this Infobip account" };
      if (!number.shared) return { ...(await this.inboundSetting("SMS", ib.smsSender, this.smsNotifyUrl())), dedicated: true };
      const { configurations = [] } = await get(`/numbers/2/numbers/${encodeURIComponent(number.numberKey)}/sms`, "number settings");
      const setting = configurations.find((c) => String(c.keyword ?? "").toUpperCase() === String(number.keyword ?? "").toUpperCase()) ?? configurations[0];
      const action = setting?.action;
      const extra = number.keyword ? { keyword: number.keyword } : {};
      if (!action || action.type === "NO_ACTION") return { state: "none", ...extra };
      if (action.type === "PULL") return { state: "pull", ...extra };
      if (action.type !== "HTTP_FORWARD") return { state: "other", type: action.type, ...extra };
      const ours = /\/api\/sms\/infobip(\?|$)/.test(action.url ?? "") && (!config.publicHost || [config.callbackHost, config.publicHost].includes(hostOf(action.url)));
      return ours ? { state: "forwarding", ...extra } : { state: "elsewhere", target: hostOf(action.url ?? ""), ...extra };
    } catch (error) {
      return { state: "unknown", reason: error.status === 401 || error.status === 403 ? "the API key may not read the number's settings" : error.message };
    }
  },
};

/** What an incoming WhatsApp message says, for the chat and the AI: text, a button or list choice, a caption, a place. */
function describeWhatsApp(m) {
  const type = String(m.type ?? "TEXT").toUpperCase();
  if (type === "TEXT" || type === "ORDER") return String(m.text ?? "");
  if (type === "BUTTON") return String(m.text ?? m.payload ?? "[button]");
  if (type === "INTERACTIVE_BUTTON_REPLY") return String(m.title ?? m.id ?? "[button]");
  if (type === "INTERACTIVE_LIST_REPLY") return [m.title, m.description].filter(Boolean).join(": ") || "[list choice]";
  if (type === "LOCATION") {
    const place = [m.name, m.address].filter(Boolean).join(", ");
    const at = Number.isFinite(m.latitude) && Number.isFinite(m.longitude) ? `${m.latitude.toFixed(5)}, ${m.longitude.toFixed(5)}` : null;
    return `[location] ${[place, at && `(${at})`].filter(Boolean).join(" ")}`.trim();
  }
  if (type === "CONTACT") return `[contact] ${m.contacts?.[0]?.name?.formattedName ?? ""}`.trim();
  if (type === "REACTION") return `Reacted ${m.emoji ?? ""} to a message`.trim();
  if (["IMAGE", "VIDEO", "DOCUMENT", "AUDIO", "VOICE", "STICKER"].includes(type)) return `[${type.toLowerCase()}]${m.caption ? ` ${m.caption}` : ""}`;
  return `[${type.toLowerCase().replace(/_/g, " ")}]`;
}

/** Incoming messages, delivery reports and seen reports in an Infobip WhatsApp webhook body. */
export function parseInfobip(body) {
  const results = Array.isArray(body?.results) ? body.results : [];
  const inbound = results
    .filter((r) => r?.message && r.from)
    .map((r) => {
      const type = String(r.message.type ?? "TEXT").toLowerCase();
      return {
        from: `+${digits(r.contact?.phoneNumber ?? r.from)}`,
        to: digits(r.to),
        messageId: r.messageId ?? null,
        receivedTimestamp: iso(r.receivedAt),
        messageType: type,
        content: describeWhatsApp(r.message).slice(0, 4000),
        media: r.message.url ? { type, caption: r.message.caption ?? null } : null,
        location: type === "location" ? { latitude: r.message.latitude ?? null, longitude: r.message.longitude ?? null, name: r.message.name ?? null, address: r.message.address ?? null } : null,
        contactName: r.contact?.name ?? null,
        context: r.message.context?.id ? { id: r.message.context.id } : null,
      };
    });
  const reports = results
    .filter((r) => r?.messageId && !r.message && (r.status || r.seenAt))
    .map((r) => {
      if (!r.status) return { messageId: r.messageId, status: "read", receivedTimestamp: iso(r.seenAt) };
      const group = String(r.status.groupName ?? "").toUpperCase();
      const status = group === "DELIVERED" ? "delivered" : group === "SEEN" || /SEEN/.test(r.status.name ?? "") ? "read" : FAILED_GROUPS.has(group) ? "failed" : "sent";
      return { messageId: r.messageId, status, receivedTimestamp: iso(r.doneAt ?? r.seenAt ?? r.sentAt), error: status === "failed" ? waFailure(r) : null };
    });
  return { inbound, reports };
}
