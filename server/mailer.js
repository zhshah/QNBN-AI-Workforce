import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { EmailClient } from "@azure/communication-email";
import { auditLog } from "./audit-log.js";
import { acsMissing, config, DEFAULT_EMAIL_FOOTER, onCommunications } from "./config.js";
import { credential } from "./azure.js";
import { decodeEvents, eventQueues } from "./event-queues.js";
import { graphToken, mailboxUrl } from "./graph.js";
import { hotelClock } from "./clock.js";
import { AGENTS } from "./personas.js";
import { fill } from "./settings.js";
import { readJson, writeQueue } from "./store.js";
import { telemetry } from "./telemetry.js";
import { noEmoji, say, sayAll } from "./vocabulary.js";

// EMAILS_FILE: another file for the outbox (the tests use a temporary one).
const FILE = process.env.EMAILS_FILE || path.join(import.meta.dirname, "..", "data", "emails.json");
// Made again for another endpoint (Admin › Communications); an email already on its way keeps the client it went with.
let acsEmail = null;
function emailClient() {
  if (!config.acs.endpoint) throw Object.assign(new Error(acsMissing()), { status: 409 });
  if (acsEmail?.endpoint !== config.acs.endpoint) acsEmail = { endpoint: config.acs.endpoint, sdk: new EmailClient(config.acs.endpoint, credential) };
  return acsEmail.sdk;
}
// ACS Email's delivery reports (Event Grid): a final one that is not "Delivered" means the email did not reach the person.
const UNDELIVERED = { bounced: "the recipient's mail server refused it (bounced)", suppressed: "the address is on the domain's suppression list (an earlier bounce or unsubscribe)", quarantined: "the recipient's mail server quarantined it", filteredspam: "the recipient's mail server filtered it as spam", expired: "it could not be delivered in time (expired)", failed: "it could not be delivered" };

/** An email after ACS Email's delivery report on it: delivered, or failed with the reason it did not reach the person. */
export function afterDeliveryReport(email, data) {
  const status = String(data?.status ?? "");
  const detail = String(data?.deliveryStatusDetails?.statusMessage ?? "").slice(0, 200) || null;
  const delivery = { status, detail, at: data?.deliveryAttemptTimestamp ?? new Date().toISOString() };
  const undelivered = UNDELIVERED[status.toLowerCase()];
  return undelivered && email.status === "sent" ? { ...email, delivery, status: "failed", reason: `Not delivered: ${undelivered}${detail ? ` (${detail})` : ""}` } : { ...email, delivery };
}

const maskAddress = (address) => String(address ?? "").replace(/^(.)[^@]*(@.*)$/, "$1•••$2");

/** An email that went out, in the audit log: to whom and its subject, never its body (one not delivered is the platform's message.failed event). */
function auditSent(e) {
  auditLog.record({
    category: "communication",
    action: "Sent an email",
    actor: AGENTS[e.agentKey] ? { kind: "agent", name: AGENTS[e.agentKey].name, id: e.agentKey } : undefined,
    target: `${e.to?.name ? `${e.to.name} ` : ""}<${e.deliveredTo}>`,
    detail: [`“${e.subject}”`, e.kind ? `${e.kind} email` : null, e.transport === "exchange" ? `from the mailbox${e.threaded ? ", a reply in its thread" : ""}` : "with ACS Email", e.cc?.length ? `copied to ${e.cc.map((c) => c.address).join(", ")}` : null].filter(Boolean).join(" · "),
    source: "mailer",
    correlationId: e.workflowId ?? undefined,
    data: { emailId: e.id, kind: e.kind ?? null, transport: e.transport ?? null, from: e.from?.address ?? null, to: e.deliveredTo, toName: e.to?.name ?? null, cc: e.cc?.length ? e.cc.map((c) => c.address) : null, missionId: e.workflowId ?? null, guestId: e.guestId ?? null },
  });
}

const palette = () => config.hotel.palette;
/** A hex colour moved towards white (tint) or black (darken) by t, from 0 to 1. */
const mixWith = (target) => (hex, t) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t) + target * t).toString(16).padStart(2, "0")).join("")}`;
const tint = mixWith(255);
const darken = mixWith(0);
// Every agent signs in the organisation's accent colour: emails look like one company's, not one colour per agent.
const toneOf = (tone) => (tone === "amber" ? darken(palette().highlight, 0.2) : palette().accent);
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Wording an administrator wrote (Admin › Communications), as HTML: its own text and every value escaped, line breaks kept. */
const wordingHtml = (template, values) => fill(escape(template), values, escape).replace(/\n/g, "<br>");
export const qar = (amount) => `QAR ${Number(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Mission emails carry their mission's reference in the subject: a reply keeps it, so the agents know what it answers.
export const REF_PATTERN = /\bWF-[0-9A-F]{6}\b/i;
const withReference = (subject, reference) => (reference && !subject.toUpperCase().includes(reference) ? `${subject} · Ref ${reference}` : subject);

// The organisation's logo travels inside each email as an inline image (the app is not reachable from a mail client).
export const LOGO_CID = "althuraya-logo";
const DEFAULT_LOGO = ["dist", "public"].map((dir) => path.join(import.meta.dirname, "..", dir, "brand", "email-logo.png"));
const logos = new Map();
/** The default PNG logo, an uploaded PNG or JPEG wordmark (Admin → branding), or null: then the name is set in type. */
function emailLogo() {
  const custom = config.hotel.emailLogo;
  if (custom === null) return null;
  const file = custom?.file ?? DEFAULT_LOGO.find((f) => existsSync(f));
  if (!file || !existsSync(file)) return null;
  if (!logos.has(file)) logos.set(file, { base64: readFileSync(file).toString("base64"), contentType: custom?.contentType ?? "image/png", name: `logo${path.extname(file)}` });
  return logos.get(file);
}

const textBrand = () => `<div style="font-family:Georgia,'Times New Roman',serif;font-size:18px;letter-spacing:1px;color:${palette().brand}">${escape(config.hotel.name)}</div>`;
const LOGO_TAG = new RegExp(`<img src="cid:${LOGO_CID}"[^>]*>`);

/** The email as it goes out: with the logo to attach, or with the name in type when there is no logo to inline. */
function withLogo(sending) {
  if (!sending.html.includes(`cid:${LOGO_CID}`)) return { html: sending.html, logo: null };
  const logo = emailLogo();
  return { html: logo ? sending.html : sending.html.replace(LOGO_TAG, textBrand()), logo };
}

/** Renders one block of an email. Every dynamic value is escaped: agents and partners supply some of this text. */
function renderBlock(block, accent) {
  switch (block.type) {
    case "paragraph":
      return `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#0b1526">${escape(block.text)}</p>`;
    case "facts":
      return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:4px 0 16px">${block.rows
        .filter(([, value]) => value != null && value !== "")
        .map(([label, value]) => `<tr><td style="padding:6px 12px 6px 0;color:#6b7a93;font-size:13px;width:36%;vertical-align:top">${escape(label)}</td><td style="padding:6px 0;color:#0b1526;font-size:13px;font-weight:600">${escape(value)}</td></tr>`)
        .join("")}</table>`;
    case "lines": {
      const rows = block.rows
        .map(
          (line) =>
            `<tr><td style="padding:10px 12px;border-bottom:1px solid #e9edf5;font-size:13px">${escape(line.description)}</td><td style="padding:10px 12px;border-bottom:1px solid #e9edf5;font-size:13px;text-align:center">${escape(line.quantity)}</td><td style="padding:10px 12px;border-bottom:1px solid #e9edf5;font-size:13px;text-align:right">${qar(line.unitPrice)}</td><td style="padding:10px 12px;border-bottom:1px solid #e9edf5;font-size:13px;text-align:right">${qar(line.quantity * line.unitPrice)}</td></tr>`,
        )
        .join("");
      return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 16px;border:1px solid #e9edf5;border-radius:10px;border-collapse:separate;overflow:hidden"><tr style="background:#f5f8fc"><th align="left" style="padding:10px 12px;font-size:12px;color:#6b7a93">Description</th><th style="padding:10px 12px;font-size:12px;color:#6b7a93">Qty</th><th align="right" style="padding:10px 12px;font-size:12px;color:#6b7a93">Unit price</th><th align="right" style="padding:10px 12px;font-size:12px;color:#6b7a93">Amount</th></tr>${rows}<tr><td colspan="3" style="padding:12px;font-size:14px;font-weight:700;text-align:right">Total</td><td style="padding:12px;font-size:14px;font-weight:700;text-align:right">${qar(block.total)}</td></tr></table>`;
    }
    case "callout": {
      const color = { ok: "#0e7a47", warn: "#9a5b00", info: accent, bad: "#c4314b" }[block.tone ?? "info"];
      return `<div style="margin:0 0 16px;padding:12px 14px;border-radius:10px;border-left:4px solid ${color};background:#f7f9fc"><div style="font-size:13px;font-weight:700;color:${color}">${escape(block.title)}</div>${block.text ? `<div style="margin-top:4px;font-size:13px;line-height:1.5;color:#0b1526">${escape(block.text)}</div>` : ""}</div>`;
    }
    case "list":
      return `${block.title ? `<div style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6b7a93">${escape(block.title)}</div>` : ""}<ul style="margin:0 0 16px;padding-left:20px">${block.items.map((item) => `<li style="margin:0 0 4px;font-size:13px;line-height:1.5">${escape(item)}</li>`).join("")}</ul>`;
    default:
      return "";
  }
}

/** Branded email: hotel header, the sending agent's persona badge, blocks, and (in demo routing) who it was meant for. */
export function renderEmail({ agentKey, heading, subheading, blocks, to, routedTo, reference = null }) {
  const agent = AGENTS[agentKey] ?? { name: "Hotel operations", title: "Automated system", department: config.hotel.name, tone: "blue" };
  const accent = toneOf(agent.tone);
  const { brand: navy, highlight } = palette();
  // The footer's wording is Admin › Communications' (Email); the code's own until an administrator words it.
  const signer = { agent: agent.name, title: agent.title, department: agent.department, organisation: config.hotel.name };
  const { footer, footerReference } = config.email;
  const referenceLine = reference && footerReference;
  const routing =
    routedTo && to?.email !== routedTo
      ? `<tr><td style="padding:10px 28px;background:#fff7eb;border-bottom:1px solid #f5d9a8;font-size:12px;color:#8a5200">Demo routing: this email is intended for <b>${escape(to.name)}</b>${to.role ? ` (${escape(to.role)})` : ""}${to.email ? ` &lt;${escape(to.email)}&gt;` : ""} and was delivered to the demo inbox.</td></tr>`
      : "";
  const brand = emailLogo()
    ? `<img src="cid:${LOGO_CID}" width="200" alt="${escape(config.hotel.name)}" style="display:block;width:200px;max-width:100%;height:auto;border:0">`
    : textBrand();
  const html = `<!doctype html><html><body style="margin:0;background:${tint(highlight, 0.89)};font-family:'Segoe UI',Arial,sans-serif;color:#0b1526">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${tint(highlight, 0.89)};padding:24px 8px"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid ${tint(highlight, 0.72)}">
<tr><td style="padding:20px 28px 16px;background:#ffffff"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
<td style="vertical-align:middle">${brand}</td>
<td align="right" style="vertical-align:middle;font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:13px;color:${darken(highlight, 0.17)}">${escape(config.hotel.tagline)}</td>
</tr></table></td></tr>
<tr><td style="height:3px;line-height:3px;font-size:0;background:${highlight};background:linear-gradient(90deg,${darken(highlight, 0.18)},${tint(highlight, 0.45)} 50%,${darken(highlight, 0.18)})">&nbsp;</td></tr>
<tr><td style="background:${navy};background:linear-gradient(100deg,${navy},${tint(navy, 0.06)} 60%,${tint(navy, 0.12)});padding:20px 28px;color:#ffffff">
<div style="font-size:22px;font-weight:700">${escape(heading)}</div>
${subheading ? `<div style="font-size:13px;opacity:.8;margin-top:4px">${escape(subheading)}</div>` : ""}
</td></tr>
${routing}
<tr><td style="padding:14px 28px 0"><span style="display:inline-block;padding:5px 12px;border-radius:999px;background:${accent};color:#ffffff;font-size:12px;font-weight:700">${escape(agent.name)} · ${escape(agent.title)}</span></td></tr>
<tr><td style="padding:16px 28px 8px">${blocks.map((block) => renderBlock(block, accent)).join("")}</td></tr>
<tr><td style="padding:14px 28px;background:${tint(highlight, 0.93)};border-top:1px solid ${tint(highlight, 0.78)};font-size:11px;color:#6b7a93">${wordingHtml(footer, signer)}${referenceLine ? `<br>${wordingHtml(footerReference, { reference })}` : ""}</td></tr>
</table></td></tr></table></body></html>`;

  const text = [
    `${config.hotel.name} - ${heading}`,
    subheading ?? "",
    routedTo && to?.email !== routedTo ? `(Demo routing: intended for ${to.name}${to.role ? `, ${to.role}` : ""})` : "",
    "",
    ...blocks.flatMap((block) => {
      if (block.type === "paragraph") return [block.text, ""];
      if (block.type === "facts") return [...block.rows.filter(([, v]) => v != null && v !== "").map(([k, v]) => `${k}: ${v}`), ""];
      if (block.type === "lines") return [...block.rows.map((l) => `- ${l.description}: ${l.quantity} x ${qar(l.unitPrice)}`), `Total ${qar(block.total)}`, ""];
      if (block.type === "callout") return [`${block.title}${block.text ? ` - ${block.text}` : ""}`, ""];
      if (block.type === "list") return [...(block.title ? [block.title] : []), ...block.items.map((i) => `- ${i}`), ""];
      return [];
    }),
    // The plain-text copy keeps its own shorter line until an administrator words the footer.
    footer === DEFAULT_EMAIL_FOOTER ? `Sent by ${agent.name} (${agent.title}), an AI agent of ${config.hotel.name}.` : fill(footer, signer),
    ...(referenceLine ? [fill(footerReference, { reference })] : []),
  ]
    .filter((line, i, all) => !(line === "" && all[i - 1] === ""))
    .join("\n");
  return { html, text };
}

/** Guest-facing emails jump the outbox queue when the sending limit is reached. */
const guestFacing = (to) => /^(guest|waitlist):/.test(to?.key ?? "");
// Microsoft Graph's copy recipients of an email record.
const ccOf = (email) => (email.cc?.length ? { ccRecipients: email.cc.map((c) => ({ emailAddress: { address: c.address, name: c.name } })) } : {});
const LIMITS = (transport) =>
  transport === "exchange"
    ? [
        { windowMs: 60_000, max: config.email.exchangeLimitPerMinute, label: "per minute" },
        { windowMs: 3_600_000, max: config.email.exchangeLimitPerHour, label: "per hour" },
      ]
    : [
        { windowMs: 60_000, max: config.email.limitPerMinute, label: "per minute" },
        { windowMs: 3_600_000, max: config.email.limitPerHour, label: "per hour" },
      ];
const inLastHour = (at) => Date.now() - Date.parse(at) < 3_600_000;

/**
 * The service an email goes out with right now: with a mailbox set, Exchange once it lets the app send and nothing else
 * (null while it doesn't: the email waits); ACS Email only on a copy without a mailbox.
 */
export const transportFor = ({ mailbox, sender, exchange, acs = true }) => (mailbox ? (exchange === "ready" ? "exchange" : null) : sender && acs ? "acs" : null);

// With a mailbox set, only it sends: while Exchange refuses the app, emails wait in the outbox (never another sender's
// address) and the permission is checked again within a minute while any wait, every 10 minutes otherwise.
const EXCHANGE_RECHECK_MS = 10 * 60_000;
const EXCHANGE_RETRY_MS = 60_000;
const notAllowed = () => `Exchange Online has not allowed this app to send from ${config.email.mailbox} yet`;
function graphError(status, body) {
  try {
    const { error } = JSON.parse(body);
    return `Exchange Online: ${error.code}: ${error.message}`.slice(0, 240);
  } catch {
    return `Exchange Online returned HTTP ${status}`;
  }
}

/**
 * Outbox of every email the agents send. With a Microsoft 365 mailbox set (M365_MAILBOX) every email goes out from it
 * (Exchange Online, through Microsoft Graph) and only from it: while Exchange does not let the app send, emails wait.
 * ACS Email sends only on a copy with no mailbox. Each service has a sending limit per minute and per hour: emails beyond
 * it wait in the outbox (guest emails first) and go out automatically.
 */
class Mailer extends EventEmitter {
  #items = new Map();
  #attempts = [];
  #exchangeAttempts = [];
  // "off" (no mailbox), "checking", "ready" (the app may send from the mailbox) or "denied" (not allowed yet).
  #exchange = { state: config.email.mailbox ? "checking" : "off", reason: null, checkedAt: null };
  // The mailbox #exchange is about: Admin › Communications may set another (reconfigure).
  #mailbox = config.email.mailbox;
  #started = false;
  #recheck = null;
  #recheckAt = 0;
  #write = writeQueue(FILE, "mail");
  #timer = null;
  #pumping = false;
  // ACS Email's delivery reports, read from the queue Admin › Communications › Incoming events sets.
  #reports = { url: null, queue: null, listening: false, error: null, lastAt: null };

  async load() {
    const data = await readJson(FILE);
    for (const email of data?.emails ?? []) this.#items.set(email.id, email);
    this.#attempts = (data?.attempts ?? []).filter(inLastHour);
    this.#exchangeAttempts = (data?.exchangeAttempts ?? []).filter(inLastHour);
    // An email that was being sent when the app stopped goes back in the queue.
    for (const email of this.#items.values()) if (email.status === "sending") this.#items.set(email.id, { ...email, status: "queued" });
  }

  /** Sends what is waiting in the outbox (after startup, once the missions its emails belong to are loaded). */
  start() {
    this.#started = true;
    if (this.#exchange.state === "off") this.#schedule();
    else this.#checkExchange();
    this.#follow();
  }

  /** Whether the outbox is sending (startup has loaded what its emails belong to). */
  get started() {
    return this.#started;
  }

  /**
   * Admin › Communications changed email (`config` has it): a new mailbox is checked with Exchange Online at once (none:
   * off), and the waiting emails say again what they wait for, or go out when a sender can take them now.
   */
  reconfigure() {
    if (config.email.mailbox !== this.#mailbox) {
      this.#mailbox = config.email.mailbox;
      clearTimeout(this.#recheck);
      this.#recheck = null;
      this.#exchange = { state: this.#mailbox ? "checking" : "off", reason: null, checkedAt: null };
      if (this.#started && this.#mailbox) this.#checkExchange();
    }
    if (!this.#started) return;
    this.#follow();
    const waitingFor = this.#limitReason();
    for (const email of this.#queued()) if (!email.retryAt && email.reason !== waitingFor) this.#save({ ...email, reason: waitingFor }).catch(() => {});
    this.emit("transport", this.quota());
    this.#schedule();
  }

  /** Something to send from: the mailbox, or an ACS Email sender address on a connected Communication Services resource. */
  get ready() {
    return Boolean(config.email.mailbox || (config.email.sender && config.acs.endpoint));
  }

  /** Whether ACS Email's delivery reports are read: { queue, listening, error, lastAt }. */
  reports() {
    const { url, listening, error, lastAt } = this.#reports;
    return { queue: url || null, listening, error, lastAt };
  }

  /** Reads the delivery reports' queue set now: a new one from now on (the loop on the old one ends), none: not read. */
  #follow() {
    const url = config.email.eventsQueue;
    if (url === this.#reports.url) return;
    const queue = url ? eventQueues.client(url) : null;
    Object.assign(this.#reports, { url, queue, listening: false, error: null });
    if (queue) this.#pollReports(queue);
  }

  async #pollReports(queue) {
    let backoff = 0;
    while (this.#reports.queue === queue) {
      let received = 0;
      try {
        const { receivedMessageItems } = await telemetry.time("queues", "email events", () => queue.receiveMessages({ numberOfMessages: 32, visibilityTimeout: 60 }));
        telemetry.count("eventgrid", receivedMessageItems.length);
        received = receivedMessageItems.length;
        for (const item of receivedMessageItems) {
          try {
            for (const event of decodeEvents(item.messageText)) await this.#report(event);
          } catch (error) {
            console.error("[mail] could not read a delivery report:", error.message);
          }
          await queue.deleteMessage(item.messageId, item.popReceipt).catch((error) => console.error("[mail] could not remove a delivery report:", error.message));
        }
        if (this.#reports.queue === queue) Object.assign(this.#reports, { listening: true, error: null });
        backoff = 0;
      } catch (error) {
        backoff = Math.min((backoff || 2000) * 2, 60_000);
        const reason = error.statusCode === 403 ? "no permission to read the email events queue (Storage Queue Data role)" : String(error.message).slice(0, 160);
        if (this.#reports.queue === queue) {
          if (this.#reports.error !== reason) console.error(`[mail] email events queue unavailable: ${reason}`);
          Object.assign(this.#reports, { listening: false, error: reason });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, backoff || (received ? 200 : 5000)));
    }
  }

  /** An ACS Email delivery report: the email shows whether it reached the person, and why not. */
  async #report(event) {
    if (event?.eventType !== "Microsoft.Communication.EmailDeliveryReportReceived") return;
    const data = event.data ?? {};
    this.#reports.lastAt = new Date().toISOString();
    const email = data.messageId ? this.list().find((e) => e.transport === "acs" && e.messageId === data.messageId) : null;
    if (email) await this.#save(afterDeliveryReport(email, data));
  }

  /** The Microsoft 365 mailbox and whether Exchange lets the app send from it. */
  exchange() {
    return { mailbox: config.email.mailbox || null, ...this.#exchange };
  }

  list() {
    return [...this.#items.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id) {
    return this.#items.get(id) ?? null;
  }

  /** Sending limit use for the outbox header, for the service the next email goes out with. */
  quota() {
    const now = Date.now();
    const transport = this.#planned();
    const limits = LIMITS(transport).map(({ windowMs, max, label }) => ({ label, max, used: this.#attemptsOf(transport).filter((at) => now - Date.parse(at) < windowMs).length }));
    const queued = this.list().filter((e) => e.status === "queued");
    const wait = this.#waitMs();
    return { transport, exchange: this.exchange(), limits, queued: queued.length, nextSendAt: queued.length && wait !== null ? new Date(now + wait).toISOString() : null };
  }

  /** The outbox keeps a month of history across hotel days (background missions' simulated emails three days). */
  async prune(days = 30) {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
    const simulated = new Date(Date.now() - 3 * 86_400_000).toISOString();
    for (const [id, e] of this.#items) if (e.createdAt < cutoff || (e.status === "simulated" && e.createdAt < simulated)) this.#items.delete(id);
    await this.#persist();
  }

  async reset() {
    // Sends in the last hour still count at ACS, so the attempts survive a demo reset.
    this.#items.clear();
    await this.#persist();
  }

  /**
   * Sends an email from an agent. `to` is a contact ({ name, role, email, realEmail }): real addresses are used when
   * configured, otherwise the email goes to the demo inbox. Returns the stored record (preview|sent|failed, or queued
   * when the sending limit is reached: it then goes out automatically). A simulated email (a background mission's) is
   * only recorded: never delivered, and it uses none of the sending limit. `thread` ({ messageId, internetMessageId } of
   * an email in the hotel mailbox) makes it a reply in that email's thread when it goes out from the mailbox. `cc` lists
   * contacts to copy: only those with a real address are copied (never the demo inbox twice).
   */
  async send({ agentKey, to, cc = [], subject, heading, subheading, blocks, kind, workflowId = null, guestId = null, simulated = false, inReplyTo = null, thread = null }) {
    // Written in the hotel's words: the email goes out in the edition's.
    ({ subject, heading, subheading, blocks } = sayAll({ subject, heading, subheading, blocks }, (t) => noEmoji(say(t))));
    const deliverTo = simulated ? null : to.realEmail || config.email.demoInbox || null;
    // Practice (autopilot) emails are never sent, so nobody can reply to them.
    const reference = simulated ? null : workflowId;
    const { html, text } = renderEmail({ agentKey, heading, subheading, blocks, to, routedTo: deliverTo, reference });
    const agent = AGENTS[agentKey];
    const record = {
      id: `M-${randomBytes(4).toString("hex")}`,
      kind,
      agentKey,
      from: { name: agent ? `${agent.name} · ${agent.title}` : config.hotel.name, address: (this.#planned() === "exchange" ? config.email.mailbox : config.email.sender) || null },
      to: { key: to.key ?? null, name: to.name, role: to.role ?? null, email: to.email ?? null },
      cc: simulated ? [] : cc.filter((c) => c?.realEmail && c.realEmail !== deliverTo).map((c) => ({ name: c.name, role: c.role ?? null, address: c.realEmail })),
      deliveredTo: deliverTo,
      subject: withReference(subject, reference),
      html,
      text,
      workflowId,
      guestId,
      inReplyTo,
      thread: simulated || !thread?.messageId ? null : { messageId: thread.messageId, internetMessageId: thread.internetMessageId ?? null },
      priority: guestFacing(to) ? 0 : 1,
      status: simulated ? "simulated" : this.ready && deliverTo ? "queued" : "preview",
      reason: simulated ? "Practice run: recorded, not sent" : !this.ready ? (config.email.enabled === false ? "Email is switched off (Admin › Communications)" : config.email.sender && !config.acs.endpoint ? `ACS Email can't send: ${acsMissing()}` : "No sending mailbox is set up") : !deliverTo ? "No email address on file for this contact" : null,
      messageId: null,
      createdAt: new Date().toISOString(),
      clock: hotelClock.hhmm(),
      queuedAt: null,
      sentAt: null,
    };
    await this.#save(record);
    if (record.status !== "queued") return record;
    // Straight out when the limit allows and nothing more important is waiting; otherwise it waits its turn.
    if (this.#waitMs() === 0 && this.#next()?.id === record.id) return this.#deliver(record);
    const wait = this.#waitMs();
    const waiting = await this.#save({ ...record, queuedAt: new Date().toISOString(), sendAfter: wait === null ? null : new Date(Date.now() + wait).toISOString(), reason: this.#limitReason() });
    if (this.#exchange.state === "denied") this.#recheckIn(EXCHANGE_RETRY_MS);
    this.#schedule();
    return waiting;
  }

  #queued() {
    return [...this.#items.values()].filter((e) => e.status === "queued").sort((a, b) => a.priority - b.priority || a.createdAt.localeCompare(b.createdAt));
  }

  #next() {
    return this.#queued().find((e) => !e.retryAt || Date.parse(e.retryAt) <= Date.now()) ?? null;
  }

  /** The mailbox (Exchange) once it lets the app send, and only it when one is set; ACS Email on a copy without one. */
  #transport() {
    return transportFor({ mailbox: config.email.mailbox, sender: config.email.sender, exchange: this.#exchange.state, acs: Boolean(config.acs.endpoint) });
  }

  /** The service the next email is meant to go out with, even while none can send yet. */
  #planned() {
    return this.#transport() ?? (config.email.mailbox ? "exchange" : "acs");
  }

  #attemptsOf(transport) {
    return transport === "exchange" ? this.#exchangeAttempts : this.#attempts;
  }

  /** Milliseconds until the sending limit allows another email (0 = now; null = no service can send yet). */
  #waitMs() {
    const transport = this.#transport();
    return transport ? this.#waitFor(transport) : null;
  }

  /** Milliseconds until `transport`'s sending limit allows another email (0 = now). */
  #waitFor(transport) {
    const now = Date.now();
    let wait = 0;
    for (const { windowMs, max } of LIMITS(transport)) {
      const recent = this.#attemptsOf(transport).map((at) => Date.parse(at)).filter((at) => now - at < windowMs).sort((a, b) => a - b);
      if (recent.length >= max) wait = Math.max(wait, recent[recent.length - max] + windowMs - now);
    }
    return wait;
  }

  #limitReason() {
    const transport = this.#transport();
    if (!transport && !config.email.mailbox) return config.email.enabled === false ? "Email is switched off (Admin › Communications): it waits in the outbox" : config.email.sender && !config.acs.endpoint ? `ACS Email can't send: ${acsMissing()}. It waits in the outbox` : "No sending mailbox is set up: it waits in the outbox";
    if (!transport) return this.#exchange.state === "checking" ? "Checking the Exchange Online mailbox" : `Waiting for Exchange Online to send from ${config.email.mailbox} (checked again every minute)`;
    const now = Date.now();
    // Name the limit that holds the email longest (the hourly one once both are used up).
    const hit = LIMITS(transport)
      .filter(({ windowMs, max }) => this.#attemptsOf(transport).filter((at) => now - Date.parse(at) < windowMs).length >= max)
      .sort((a, b) => b.windowMs - a.windowMs)[0];
    if (!hit) return "Waiting for earlier emails in the outbox";
    const domain = config.email.sender.split("@")[1];
    return transport === "exchange" ? `Exchange Online limit reached (${hit.max} ${hit.label})` : `ACS Email limit reached (${hit.max} ${hit.label}${domain ? ` from ${domain}` : ""})`;
  }

  async #deliver(record) {
    const transport = this.#transport();
    // Nothing can send right now (with a mailbox set: Exchange not ready): it waits rather than go out another way.
    if (!transport) return this.#requeue(record, 0, this.#limitReason());
    this.#attemptsOf(transport).push(new Date().toISOString());
    const sending = await this.#save({ ...record, status: "sending", reason: null });
    return transport === "exchange" ? this.#sendWithExchange(sending) : this.#sendWithAcs(sending);
  }

  /** Back in the queue, retried after `seconds` (or once Exchange allows the app again). */
  async #requeue(email, seconds, reason) {
    const retryAt = new Date(Date.now() + seconds * 1000).toISOString();
    const queued = await this.#save({ ...email, status: "queued", retryAt, sendAfter: retryAt, queuedAt: email.queuedAt ?? new Date().toISOString(), reason });
    this.#schedule();
    return queued;
  }

  /** A call on the hotel mailbox in Microsoft Graph, with the app's identity. */
  async #graph(pathname, { method = "GET", body } = {}) {
    return fetch(mailboxUrl(pathname), {
      method,
      headers: { Authorization: `Bearer ${await graphToken()}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  }

  /** Microsoft Graph sendMail from the mailbox, with the app's identity. */
  #graphSend(body) {
    return this.#graph("/sendMail", { method: "POST", body });
  }

  /**
   * A private notification (a booth visitor's details for the presenter), never in the outbox the console shows, so
   * neither it nor the address it goes to is ever on screen. ACS Email first: it reaches any address, while a demo
   * tenant's Exchange Online may not send outside its organisation (550 5.7.708, reported later in a bounce). The mailbox
   * (Exchange) when ACS is not set up, or for an address in the mailbox's own domain when ACS refuses. `replyTo`
   * ({ address, name }) is who a reply goes to. Either way the mailbox's Sent Items keeps a copy, like every email sent in
   * its name: Exchange files its own, and the app files one for ACS Email (which keeps none). Returns { ok, transport,
   * sentCopy, reason, wait }: `wait` when the routes are at their sending limit or throttled (try again later: not a
   * failure), `sentCopy` whether the copy is in Sent Items.
   */
  async notify({ to, subject, html, text, replyTo = null }) {
    const acs = Boolean(config.email.sender && config.acs.endpoint);
    const domainOf = (address) => String(address ?? "").split("@")[1]?.toLowerCase() ?? "";
    const exchange = this.#exchange.state === "ready" && (!acs || domainOf(to) === domainOf(config.email.mailbox));
    const routes = [acs ? "acs" : null, exchange ? "exchange" : null].filter(Boolean);
    if (!routes.length) return { ok: false, transport: null, wait: Boolean(config.email.mailbox), reason: config.email.mailbox ? this.#limitReason() : config.email.enabled === false ? "Email is switched off (Admin › Communications)" : config.email.sender && !config.acs.endpoint ? `ACS Email can't send: ${acsMissing()}` : "No email service is set up (EMAIL_SENDER or M365_MAILBOX)" };
    let last = null;
    for (const transport of routes) {
      // Within the route's sending limit (the agents' emails share the mailbox's): at the limit, the next route or later.
      if (this.#waitFor(transport) !== 0) {
        last = { ok: false, transport, wait: true, reason: `${transport === "acs" ? "ACS Email" : "Exchange Online"} sending limit reached: sent shortly` };
        continue;
      }
      this.#attemptsOf(transport).push(new Date().toISOString());
      last = transport === "acs" ? await this.#notifyAcs({ to, subject, html, text, replyTo }) : await this.#notifyExchange({ to, subject, html, replyTo });
      if (last.ok) {
        // A private notification: its address stays off the screens, so the audit log keeps it masked too.
        auditLog.record({ category: "communication", action: "Sent a notification email", target: maskAddress(to), detail: `${transport === "acs" ? "with ACS Email" : "from the mailbox"} · a private notification, not in the outbox`, source: "mailer" });
        return transport === "acs" ? { ...last, sentCopy: await this.fileSentCopy({ to, subject, html, replyTo }) } : last;
      }
    }
    return last;
  }

  /**
   * Files a copy of an email that went out without Exchange (ACS Email keeps none) in the mailbox's Sent Items, so the
   * mailbox shows everything sent in its name. Sent and read, never a draft (PR_MESSAGE_FLAGS 0x0E07 = read, not unsent),
   * dated when it went out (`at`: PR_CLIENT_SUBMIT_TIME and PR_MESSAGE_DELIVERY_TIME). Best effort: false when there is
   * no mailbox or Exchange did not take it; the email itself has gone out either way.
   */
  async fileSentCopy({ to, subject, html, replyTo = null, from = config.email.sender, at = new Date().toISOString() }) {
    if (!config.email.mailbox) return false;
    try {
      const address = { emailAddress: { address: from || config.email.mailbox } };
      const response = await this.#graph("/mailFolders/sentitems/messages", {
        method: "POST",
        body: {
          subject,
          body: { contentType: "HTML", content: html },
          from: address,
          sender: address,
          toRecipients: [{ emailAddress: { address: to } }],
          ...(replyTo ? { replyTo: [{ emailAddress: { address: replyTo.address, name: replyTo.name } }] } : {}),
          isRead: true,
          singleValueExtendedProperties: [
            { id: "Integer 0x0E07", value: "1" },
            { id: "SystemTime 0x0039", value: at },
            { id: "SystemTime 0x0E06", value: at },
          ],
        },
      });
      if (!response.ok) {
        console.warn(`[mail] no copy in Sent Items: ${graphError(response.status, await response.text().catch(() => ""))}`);
        return false;
      }
      const created = await response.json().catch(() => ({}));
      if (created.isDraft) {
        if (created.id) await this.#graph(`/messages/${encodeURIComponent(created.id)}`, { method: "DELETE" }).catch(() => {});
        console.warn("[mail] no copy in Sent Items: Exchange kept it as a draft");
        return false;
      }
      return true;
    } catch (error) {
      console.warn(`[mail] no copy in Sent Items: ${error.message}`);
      return false;
    }
  }

  async #notifyAcs({ to, subject, html, text, replyTo }) {
    try {
      const poller = await emailClient().beginSend({ senderAddress: config.email.sender, content: { subject, html, plainText: text }, recipients: { to: [{ address: to }] }, ...(replyTo ? { replyTo: [{ address: replyTo.address, displayName: replyTo.name }] } : {}) });
      const result = await poller.pollUntilDone();
      return result.status === "Succeeded" ? { ok: true, transport: "acs" } : { ok: false, transport: "acs", reason: result.error?.message ?? `ACS Email: ${result.status}` };
    } catch (error) {
      const throttled = error.statusCode === 429 || /try again after/i.test(error.message);
      return { ok: false, transport: "acs", wait: throttled, reason: throttled ? "Throttled by ACS Email: sent shortly" : error.message };
    }
  }

  async #notifyExchange({ to, subject, html, replyTo }) {
    try {
      const response = await this.#graphSend({ message: { subject, body: { contentType: "HTML", content: html }, toRecipients: [{ emailAddress: { address: to } }], ...(replyTo ? { replyTo: [{ emailAddress: { address: replyTo.address, name: replyTo.name } }] } : {}) }, saveToSentItems: true });
      if (response.status === 202) return { ok: true, transport: "exchange", sentCopy: true };
      const throttled = response.status === 429 || response.status >= 500;
      return { ok: false, transport: "exchange", wait: throttled, reason: graphError(response.status, await response.text().catch(() => "")) };
    } catch (error) {
      return { ok: false, transport: "exchange", reason: error.message };
    }
  }

  /**
   * A reply in the thread of an email in the mailbox: Graph createReply (Exchange sets In-Reply-To and References), the
   * agent's branded body and logo, then send. Returns Graph's answer, or null when the email cannot be answered in its
   * thread (gone, or replies not allowed): the caller then sends a new email.
   */
  async #replyInThread(sending, html, logo) {
    const { messageId, internetMessageId } = sending.thread;
    const reply = (id) => this.#graph(`/messages/${encodeURIComponent(id)}/createReply`, { method: "POST", body: {} });
    let draft = await reply(messageId);
    // Filed in the agents' folder since then: Exchange gave it a new id; its Internet message id stays.
    if (draft.status === 404 && internetMessageId) {
      const filter = encodeURIComponent(`internetMessageId eq '${internetMessageId.replace(/'/g, "''")}'`);
      const found = await this.#graph(`/messages?$filter=${filter}&$select=id&$top=1`);
      const id = found.ok ? (await found.json()).value?.[0]?.id : null;
      if (id) draft = await reply(id);
    }
    if (!draft.ok) return [401, 403, 404].includes(draft.status) ? null : draft;
    const draftUrl = `/messages/${encodeURIComponent((await draft.json()).id)}`;
    const steps = [
      () => this.#graph(draftUrl, { method: "PATCH", body: { body: { contentType: "HTML", content: html }, toRecipients: [{ emailAddress: { address: sending.deliveredTo, name: sending.to.name } }], ...ccOf(sending) } }),
      ...(logo ? [() => this.#graph(`${draftUrl}/attachments`, { method: "POST", body: { "@odata.type": "#microsoft.graph.fileAttachment", name: logo.name, contentType: logo.contentType, contentBytes: logo.base64, contentId: LOGO_CID, isInline: true } })] : []),
      () => this.#graph(`${draftUrl}/send`, { method: "POST" }),
    ];
    for (const step of steps) {
      const response = await step();
      if (response.ok) continue;
      // No half-written reply stays behind in the mailbox's drafts.
      await this.#graph(draftUrl, { method: "DELETE" }).catch(() => {});
      return response;
    }
    return { ok: true, status: 202 };
  }

  /**
   * Asks Exchange whether the app may send from the mailbox, without sending anything: a message with no recipients is
   * rejected as invalid (400) when the app may send, and as access denied (401/403) when it may not.
   */
  async #checkExchange() {
    // An answer about a mailbox that is no longer the one set (Admin › Communications) says nothing about the new one.
    const mailbox = this.#mailbox;
    const settle = (state, reason) => mailbox === this.#mailbox && this.#setExchange(state, reason);
    try {
      const response = await this.#graphSend({ message: { subject: "Permission check (never sent)" }, saveToSentItems: false });
      if (response.status === 400 || response.status === 202) return settle("ready");
      const body = await response.text().catch(() => "");
      settle("denied", response.status === 401 || response.status === 403 ? notAllowed() : graphError(response.status, body));
    } catch (error) {
      settle("denied", `Exchange Online could not be reached: ${error.message}`);
    }
  }

  #setExchange(state, reason = null) {
    const changed = state !== this.#exchange.state;
    this.#exchange = { state, reason, checkedAt: new Date().toISOString() };
    clearTimeout(this.#recheck);
    this.#recheck = null;
    if (state === "denied") this.#recheckIn(this.#queued().length ? EXCHANGE_RETRY_MS : EXCHANGE_RECHECK_MS);
    if (changed) {
      console.log(state === "ready" ? `[mail] Exchange Online: sending from ${config.email.mailbox}` : `[mail] ${reason}: emails wait in the outbox for ${config.email.mailbox}`);
      // Emails held during the check now say what they wait for (throttled ones keep their own reason).
      const waitingFor = this.#limitReason();
      for (const email of this.#queued()) if (!email.retryAt && email.reason !== waitingFor) this.#save({ ...email, reason: waitingFor }).catch(() => {});
      this.emit("transport", this.quota());
    }
    this.#schedule();
  }

  /** The next permission check in `ms` at the latest (an earlier one already planned stands). */
  #recheckIn(ms) {
    const at = Date.now() + ms;
    if (this.#recheck && this.#recheckAt <= at) return;
    clearTimeout(this.#recheck);
    this.#recheckAt = at;
    this.#recheck = setTimeout(() => {
      this.#recheck = null;
      this.#checkExchange();
    }, ms);
    this.#recheck.unref?.();
  }

  async #sendWithExchange(sending) {
    const mailbox = config.email.mailbox;
    const { html, logo } = withLogo(sending);
    const message = {
      subject: sending.subject,
      body: { contentType: "HTML", content: html },
      toRecipients: [{ emailAddress: { address: sending.deliveredTo, name: sending.to.name } }],
      ...ccOf(sending),
      ...(config.email.replyTo ? { replyTo: [{ emailAddress: { address: config.email.replyTo } }] } : {}),
      ...(logo ? { attachments: [{ "@odata.type": "#microsoft.graph.fileAttachment", name: logo.name, contentType: logo.contentType, contentBytes: logo.base64, contentId: LOGO_CID, isInline: true }] } : {}),
    };
    let response;
    let threaded = false;
    try {
      if (sending.thread) {
        response = await this.#replyInThread(sending, html, logo);
        threaded = response?.status === 202;
      }
      response ??= await this.#graphSend({ message, saveToSentItems: true });
    } catch (error) {
      console.warn(`[mail] ${sending.id}: Exchange Online did not answer (${error.message}); retrying`);
      return this.#requeue(sending, 60, "Exchange Online did not answer: retrying automatically");
    }
    if (response.status === 202) return this.#save({ ...sending, status: "sent", transport: "exchange", threaded, from: { ...sending.from, address: mailbox }, messageId: null, reason: null, sentAt: new Date().toISOString(), retryAt: null, sendAfter: null });
    const body = await response.text().catch(() => "");
    if (response.status === 401 || response.status === 403) {
      // Back in the queue first: the permission check then sees it waiting and comes again within a minute.
      const queued = await this.#requeue(sending, 0, `Waiting for Exchange Online to send from ${mailbox} (checked again every minute)`);
      this.#setExchange("denied", notAllowed());
      return queued;
    }
    if (response.status === 429 || response.status >= 500) {
      const seconds = Number(response.headers.get("retry-after")) || 60;
      return this.#requeue(sending, Math.max(seconds, 30), "Throttled by Exchange Online: retrying automatically");
    }
    const reason = graphError(response.status, body);
    console.error(`[mail] ${sending.id} failed:`, reason);
    return this.#save({ ...sending, status: "failed", transport: "exchange", reason, sendAfter: null });
  }

  async #sendWithAcs(sending) {
    const { html, logo } = withLogo(sending);
    try {
      const result = await telemetry.time("acs-email", "send", async () => {
        const poller = await emailClient().beginSend({
          senderAddress: config.email.sender,
          content: { subject: sending.subject, html, plainText: sending.text },
          recipients: { to: [{ address: sending.deliveredTo, displayName: sending.to.name }], ...(sending.cc?.length ? { cc: sending.cc.map((c) => ({ address: c.address, displayName: c.name })) } : {}) },
          ...(logo ? { attachments: [{ name: logo.name, contentType: logo.contentType, contentInBase64: logo.base64, contentId: LOGO_CID }] } : {}),
          ...(config.email.replyTo ? { replyTo: [{ address: config.email.replyTo }] } : {}),
        });
        return poller.pollUntilDone();
      });
      return this.#save({ ...sending, status: result.status === "Succeeded" ? "sent" : "failed", transport: "acs", from: { ...sending.from, address: config.email.sender }, messageId: result.id, reason: result.error?.message ?? null, sentAt: new Date().toISOString(), retryAt: null, sendAfter: null });
    } catch (error) {
      // Throttled by ACS (for example another app on the same subscription): back in the queue.
      if (error.statusCode === 429 || /try again after/i.test(error.message)) {
        const seconds = Number(error.response?.headers?.get?.("retry-after")) || 60;
        return this.#requeue(sending, Math.max(seconds, 30), "Throttled by ACS Email: retrying automatically");
      }
      // Inline images are a preview feature of ACS Email: if the logo is refused, the email still goes out.
      if (logo && error.statusCode === 400) {
        console.warn(`[mail] ${sending.id}: the inline logo was refused (${error.message}); sending with the hotel name instead`);
        return this.#deliver({ ...sending, html: sending.html.replace(LOGO_TAG, textBrand()) });
      }
      console.error(`[mail] ${sending.id} failed:`, error.message);
      return this.#save({ ...sending, status: "failed", transport: "acs", reason: String(error.message).slice(0, 240), sendAfter: null });
    }
  }

  #schedule() {
    clearTimeout(this.#timer);
    const queue = this.#queued();
    const wait = this.#waitMs();
    // With no service able to send yet, the queue waits for the next Exchange permission check.
    if (!queue.length || wait === null) return;
    const retry = Math.min(...queue.map((e) => (e.retryAt ? Math.max(0, Date.parse(e.retryAt) - Date.now()) : 0)));
    this.#timer = setTimeout(() => this.#pump(), Math.max(wait, retry) + 500);
  }

  async #pump() {
    if (this.#pumping) return;
    this.#pumping = true;
    try {
      for (let next = this.#next(); next && this.#waitMs() === 0; next = this.#next()) await this.#deliver(next);
    } finally {
      this.#pumping = false;
      this.#schedule();
    }
  }

  async #save(record) {
    const before = this.#items.get(record.id);
    this.#items.set(record.id, record);
    await this.#persist();
    this.emit("email", record);
    if (record.status === "sent" && before?.status !== "sent") auditSent(record);
    return record;
  }

  #persist() {
    return this.#write(JSON.stringify({ version: 1, attempts: this.#attempts.filter(inLastHour), exchangeAttempts: this.#exchangeAttempts.filter(inLastHour), emails: [...this.#items.values()] }, null, 2));
  }
}

export const mailer = new Mailer();
onCommunications(({ channel }) => ["email", "events", "acs"].includes(channel) && mailer.reconfigure());
