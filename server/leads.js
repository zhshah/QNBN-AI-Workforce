// Booth visitors who want to see this for their own business (MWC Doha): they scan the QR code on the big screen and leave
// their details on their phone (/lead, a page that needs no sign-in). Each one is kept here and emailed at once to the
// notification address (LEAD_NOTIFY_EMAIL; a demo tool's, so Admin doesn't offer it or the email's wording): through ACS
// Email (it reaches any address), the mailbox only when ACS is not set up; either way the mailbox's Sent Items keeps a
// copy. The email is where a lead is followed up; GET /api/leads (and its CSV) still lists them for the API. Visitors'
// details never reach the demo's CRM or any screen the audience sees: the big screen only counts them.
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import path from "node:path";
import { config } from "./config.js";
import { mailer } from "./mailer.js";
import { defineMessages, html, line, templates } from "./message-wording.js";
import { fill } from "./settings.js";
import { readJson, writeQueue } from "./store.js";

// LEADS_FILE: a different file (the tests use a temporary one).
const FILE = process.env.LEADS_FILE || path.join(import.meta.dirname, "..", "data", "leads.json");
const MAX_LEADS = 5000;
const HOUR = 3_600_000;
const DOHA = 3 * HOUR;
export const INTERESTS = [
  ["workforce", "AI agents working with our people"],
  ["operations", "Live operations and digital twins"],
  ["customers", "Customer service: calls, WhatsApp, email"],
  ["copilot", "Microsoft 365 Copilot and Agent 365"],
  ["industry", "An edition for my industry"],
  ["partner", "Partnering with Microsoft"],
];
const INTEREST = new Map(INTERESTS);
const EMAIL = /^[^\s@"<>(),;:]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;
const PHONE = /^\+?[0-9 ().-]{6,24}$/;
// A few from one address (visitors on the venue's Wi-Fi share one), a sane number from the whole booth.
const PER_ADDRESS = { max: 20, windowMs: 10 * 60_000 };
const PER_HOUR = { max: 120, windowMs: HOUR };
// Lead emails have their own budget (the agents' emails keep theirs): beyond it they wait their turn.
const EMAILS_PER_HOUR = 30;
// A visitor who sends the form twice in a few minutes is one lead.
const SAME_VISITOR_MS = 15 * 60_000;
const RETRY_MS = 2 * 60_000;
const MAX_ATTEMPTS = 6;

const clean = (v, max) =>
  String(v ?? "")
    .replace(/[\u0000-\u001f\u007f<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
const escape = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// The plain-text version reads the HTML rows back as words.
const unescape = (s) => String(s ?? "").replace(/&(amp|lt|gt|quot|#39);/g, (_m, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]);
const dohaTime = (iso) => `${new Date(Date.parse(iso) + DOHA).toISOString().slice(0, 16).replace("T", " ")} Doha`;
const dohaDay = (ms) => new Date(ms + DOHA).toISOString().slice(0, 10);
const fail = (message, field = null) => Object.assign(new Error(message), { status: 400, field });

/**
 * Whether a lead's email went out through the mailbox (Exchange Online) to an address outside the mailbox's domain, and
 * was not sent again yet, while ACS Email can send: a demo tenant's Exchange may refuse to deliver outside its
 * organisation (its bounce, 550 5.7.708, comes later), so it is sent once more through ACS.
 */
export function needsResend(lead, { to, mailbox, acs }) {
  const domain = (address) => String(address ?? "").split("@")[1]?.toLowerCase() ?? "";
  return Boolean(acs && to && lead?.notified?.ok && lead.notified.transport === "exchange" && !lead.notified.resent && domain(to) !== domain(mailbox));
}

/** A visitor's form, checked and tidied (an Error with status 400 and the field when something is missing or wrong). */
export function leadOf(body = {}) {
  const name = clean(body.name, 80);
  const title = clean(body.title, 80);
  const company = clean(body.company, 100);
  const email = clean(body.email, 120).toLowerCase();
  const mobile = clean(body.mobile, 24);
  const note = clean(body.note, 500);
  if (name.length < 2) throw fail("Please tell us your name", "name");
  if (title.length < 2) throw fail("Please tell us your role", "title");
  if (company.length < 2) throw fail("Please tell us your company", "company");
  if (!EMAIL.test(email)) throw fail("Please check your email address", "email");
  if (mobile && !PHONE.test(mobile)) throw fail("Please check your mobile number (digits, and + for the country code)", "mobile");
  if (body.consent !== true) throw fail("Please tick the box so we may contact you", "consent");
  const interests = [...new Set((Array.isArray(body.interests) ? body.interests : []).map(String))].filter((k) => INTEREST.has(k)).slice(0, INTERESTS.length);
  return { name, title, company, email, mobile: mobile || null, interests, note: note || null };
}

// The notification's wording (Admin › Messages); the visitor's details are listed under it as they are.
const LEAD_VARS = {
  name: ["The visitor's name", "Aisha Al-Kuwari"],
  firstName: ["Their first name", "Aisha"],
  title: ["Their role", "Head of Digital"],
  company: ["Their company", "Example Holding"],
  email: ["Their email address", "aisha@example.qa"],
  mobile: ["Their mobile number (empty when they gave none)", "+974 5555 1234"],
  screen: ["What the big screen showed: “Banking edition”, or “The console”", "Banking edition"],
  when: ["When they sent the form, in Doha time", "2026-11-26 19:32 Doha"],
  reference: ["The lead's reference", "LD-3F9A2C"],
};
export const leadMessages = defineMessages({
  id: "messages.leads",
  title: "Booth lead email",
  // A demonstration booth's: kept and used while the demo tools collect leads, not offered in Admin.
  hidden: true,
  description: "The email each booth visitor's details go out in, to the notification address; Reply writes to the visitor. Their details are listed between the heading and the closing line.",
  fields: templates(LEAD_VARS, [
    { key: "subject", label: "Subject", required: true, max: 300, default: "MWC Doha lead: {{name}}, {{title}} at {{company}}" },
    { key: "banner", label: "Banner", help: "The small line in capitals above the heading", max: 120, default: "MWC Doha · Frontier AI Workforce" },
    { key: "heading", label: "Heading", required: true, max: 200, default: "{{name}} wants a demo" },
    { key: "subheading", label: "Under the heading", max: 200, default: "{{title}} at {{company}}" },
    { key: "closing", label: "Closing line", help: "Under the visitor's details", default: "Reply to this email to write to {{firstName}} directly." },
    { key: "textHeading", label: "Plain-text version: first line", help: "Mail apps that show no HTML show the plain-text version: this line, the visitor's details and the last line", required: true, max: 200, default: "{{name}} wants a demo (MWC Doha)" },
    { key: "textClosing", label: "Plain-text version: last line", default: "Reply to this email to write to them directly." },
  ]),
});

/** The notification: everything to follow up, and Reply goes straight to the visitor. */
export function leadEmail(lead) {
  const t = leadMessages.get();
  const screen = lead.edition?.name ? `${lead.edition.name} edition` : "The console";
  const vars = { name: lead.name, firstName: lead.name.split(" ")[0], title: lead.title, company: lead.company, email: lead.email, mobile: lead.mobile, screen, when: dohaTime(lead.createdAt), reference: lead.id };
  const [banner, subheading, closing] = [html(t.banner, vars), html(t.subheading, vars), html(t.closing, vars)];
  const textClosing = fill(t.textClosing, vars);
  const rows = [
    ["Name", escape(lead.name)],
    ["Role", escape(lead.title)],
    ["Company", escape(lead.company)],
    ["Email", `<a href="mailto:${escape(lead.email)}">${escape(lead.email)}</a>`],
    ["Mobile", lead.mobile ? `<a href="tel:${escape(lead.mobile.replace(/[^\d+]/g, ""))}">${escape(lead.mobile)}</a>` : "Not given"],
    ["Interested in", lead.interests.length ? lead.interests.map((k) => escape(INTEREST.get(k))).join("<br>") : "Not said"],
    ["Their note", lead.note ? escape(lead.note) : "None"],
    ["On the screen", escape(screen)],
    ["When", escape(dohaTime(lead.createdAt))],
    ["Reference", escape(lead.id)],
  ];
  const body = `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f5f9;font-family:Segoe UI,Arial,sans-serif;color:#1b2430">
<table role="presentation" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;border:1px solid #dde3ec" cellpadding="0" cellspacing="0" width="100%">
<tr><td style="padding:20px 24px;background:#0b2a55;border-radius:12px 12px 0 0;color:#ffffff">
${banner ? `<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7fd3ff">${banner}</div>\n` : ""}<div style="font-size:20px;font-weight:600;margin-top:4px">${html(t.heading, vars)}</div>${subheading ? `\n<div style="font-size:14px;color:#cfe3ff;margin-top:2px">${subheading}</div>` : ""}</td></tr>
<tr><td style="padding:16px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.5">
${rows.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">${k}</td><td style="padding:6px 0;vertical-align:top">${v}</td></tr>`).join("\n")}
</table></td></tr>
${closing ? `<tr><td style="padding:12px 24px 20px;font-size:12px;color:#5b6778">${closing}</td></tr>\n` : ""}</table></body></html>`;
  const text = [fill(t.textHeading, vars), "", ...rows.map(([k, v]) => `${k}: ${unescape(v.replace(/<br>/g, ", ").replace(/<[^>]+>/g, ""))}`), ...(textClosing ? ["", textClosing] : [])].join("\n");
  return { subject: line(t.subject, vars), html: body, text };
}

const CSV_COLUMNS = [
  ["id", "Reference"],
  ["createdAt", "When (UTC)"],
  ["name", "Name"],
  ["title", "Role"],
  ["company", "Company"],
  ["email", "Email"],
  ["mobile", "Mobile"],
  ["interests", "Interested in"],
  ["note", "Note"],
  ["edition", "On the screen"],
  ["source", "Came from"],
  ["notified", "Emailed"],
];
// A cell that a spreadsheet would run as a formula starts with an apostrophe.
const cell = (v) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

class Leads extends EventEmitter {
  #items = [];
  #write = writeQueue(FILE, "leads");
  #hits = new Map();
  #recent = [];
  #emailed = [];
  #retry = null;
  #loaded = false;

  async load() {
    const data = await readJson(FILE);
    this.#items = Array.isArray(data?.leads) ? data.leads : [];
    this.#loaded = true;
    // Emails that went out through the mailbox (Exchange Online) to an outside address while ACS Email can send: sent
    // once more through ACS (a demo tenant's Exchange may not deliver outside its organisation).
    const acs = Boolean(config.email.sender && config.acs.endpoint);
    const again = this.#items.filter((l) => needsResend(l, { to: config.leads.notify, mailbox: config.email.mailbox, acs }));
    for (const l of again) l.notified = { ...l.notified, ok: false, attempts: 0, resent: true, reason: "Sending again through Azure Communication Services Email" };
    if (again.length) {
      console.log(`[leads] ${again.length} lead email(s) went out through Exchange Online to an outside address: sending again through ACS Email`);
      await this.#save();
    }
    this.#copyEarlier().catch((error) => console.error(`[leads] Sent Items copies: ${error.message}`));
    this.#retryLater(15_000);
  }

  /**
   * Lead emails ACS Email sent before the mailbox kept a copy of each: filed in its Sent Items once, dated when they went
   * out (the email is not sent again).
   */
  async #copyEarlier() {
    const to = config.leads.notify;
    const earlier = to && config.email.mailbox ? this.#items.filter((l) => l.notified?.ok && l.notified.transport === "acs" && l.notified.sentCopy === undefined) : [];
    for (const lead of earlier) {
      const sentCopy = await mailer.fileSentCopy({ to, ...leadEmail(lead), replyTo: { address: lead.email, name: lead.name }, at: lead.notified.at ?? lead.createdAt });
      lead.notified = { ...lead.notified, sentCopy };
    }
    if (!earlier.length) return;
    console.log(`[leads] ${earlier.filter((l) => l.notified.sentCopy).length} of ${earlier.length} earlier lead email(s) filed in the mailbox's Sent Items`);
    await this.#save();
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, leads: this.#items }, null, 1));
  }

  /** Whether one address (a phone, or the venue's Wi-Fi) or the whole booth sent too many just now. */
  #limited(ip, now) {
    this.#recent = this.#recent.filter((t) => now - t < PER_HOUR.windowMs);
    if (this.#recent.length >= PER_HOUR.max) return true;
    const mine = (this.#hits.get(ip) ?? []).filter((t) => now - t < PER_ADDRESS.windowMs);
    if (this.#hits.size > 5000) this.#hits.clear();
    this.#hits.set(ip, mine);
    return mine.length >= PER_ADDRESS.max;
  }

  /**
   * A visitor's details, from the form. `bot` is the form's hidden field (people never fill it): such a form is thanked
   * and dropped. Returns { id, first } for the thank-you page; throws status 400 (what to fix), 429 (too many from one
   * place just now: nothing was kept, and the visitor is told so) or 503 (starting up, or full).
   */
  async add(body, { ip = "unknown", edition = null, source = "qr", bot = false, now = Date.now() } = {}) {
    if (!this.#loaded) throw Object.assign(new Error("Just starting up: please send it again in a moment."), { status: 503 });
    const fields = leadOf(body);
    if (this.#limited(ip, now)) throw Object.assign(new Error("Too many forms from this network just now, so yours was not sent. Please try again in a few minutes, or leave your details with the team at the stand."), { status: 429 });
    this.#hits.get(ip).push(now);
    this.#recent.push(now);
    if (bot) return { id: `LD-${randomBytes(3).toString("hex").toUpperCase()}`, first: fields.name.split(" ")[0] };
    const same = this.#items.find((l) => l.email === fields.email && now - Date.parse(l.createdAt) < SAME_VISITOR_MS);
    if (same) {
      Object.assign(same, { ...fields, updatedAt: new Date(now).toISOString() });
      await this.#save();
      return { id: same.id, first: same.name.split(" ")[0] };
    }
    // Full: no new lead rather than losing the earliest ones.
    if (this.#items.length >= MAX_LEADS) throw Object.assign(new Error("We cannot take more details online right now: please leave them with the team at the stand."), { status: 503 });
    const lead = { id: `LD-${randomBytes(3).toString("hex").toUpperCase()}`, createdAt: new Date(now).toISOString(), ...fields, edition: edition ? { id: edition.id, name: edition.name } : null, source: source === "link" ? "link" : "qr", notified: { ok: false, at: null, attempts: 0, reason: null } };
    this.#items.unshift(lead);
    await this.#save();
    this.emit("lead", this.stats(now));
    this.#notify(lead).catch((error) => console.error(`[leads] ${lead.id}: ${error.message}`));
    return { id: lead.id, first: lead.name.split(" ")[0] };
  }

  /** Emails the lead to the notification address: within the leads' own hourly budget, else later (and again on a failure). */
  async #notify(lead) {
    const to = config.leads.notify;
    if (!to) {
      lead.notified = { ...lead.notified, reason: "No notification address is set (LEAD_NOTIFY_EMAIL): kept in the app only" };
      return this.#save();
    }
    const now = Date.now();
    this.#emailed = this.#emailed.filter((t) => now - t < HOUR);
    if (this.#emailed.length >= EMAILS_PER_HOUR) {
      lead.notified = { ...lead.notified, reason: `Waiting its turn: at most ${EMAILS_PER_HOUR} lead emails an hour` };
      this.#retryLater(10 * 60_000);
      return this.#save();
    }
    const result = await mailer.notify({ to, ...leadEmail(lead), replyTo: { address: lead.email, name: lead.name } });
    // At a sending limit or throttled: sent a little later, and not counted as a failed attempt.
    if (result.wait) {
      lead.notified = { ...lead.notified, ok: false, reason: result.reason };
      this.#retryLater(5 * 60_000);
      return this.#save();
    }
    this.#emailed.push(now);
    const attempts = (lead.notified?.attempts ?? 0) + 1;
    lead.notified = { ok: result.ok, at: new Date().toISOString(), attempts, reason: result.ok ? null : result.reason, transport: result.transport ?? null, ...(result.ok ? { sentCopy: Boolean(result.sentCopy) } : {}), ...(lead.notified?.resent ? { resent: true } : {}) };
    if (result.ok) console.log(`[leads] ${lead.id} emailed (${result.transport}${result.sentCopy ? ", a copy in the mailbox's Sent Items" : ", no copy in Sent Items"})`);
    else {
      console.warn(`[leads] ${lead.id} not emailed yet (attempt ${attempts}): ${result.reason}`);
      if (attempts < MAX_ATTEMPTS) this.#retryLater(RETRY_MS * attempts);
    }
    await this.#save();
  }

  /** Email again (POST /api/leads/:id/notify): the lead's email once more, now. */
  async resend(id) {
    const lead = this.#items.find((l) => l.id === id);
    if (!lead) throw Object.assign(new Error("No such lead"), { status: 404 });
    if (!config.leads.notify) throw Object.assign(new Error("No notification address is set (LEAD_NOTIFY_EMAIL)"), { status: 409 });
    lead.notified = { ...lead.notified, ok: false, attempts: 0 };
    await this.#notify(lead);
    return { id: lead.id, notified: lead.notified };
  }

  #retryLater(ms) {
    if (this.#retry) return;
    this.#retry = setTimeout(() => {
      this.#retry = null;
      for (const lead of this.#items.filter((l) => !l.notified?.ok && (l.notified?.attempts ?? 0) < MAX_ATTEMPTS && config.leads.notify).slice(0, 20)) this.#notify(lead).catch(() => {});
    }, ms);
    this.#retry.unref?.();
  }

  /** What the big screen may show: how many, never who. */
  stats(now = Date.now()) {
    const today = dohaDay(now);
    return { total: this.#items.length, today: this.#items.filter((l) => dohaDay(Date.parse(l.createdAt)) === today).length, lastAt: this.#items[0]?.createdAt ?? null };
  }

  /** Every lead, newest first (GET /api/leads). */
  list() {
    return this.#items.map((l) => ({ ...l, interestLabels: l.interests.map((k) => INTEREST.get(k) ?? k) }));
  }

  async remove(id) {
    const before = this.#items.length;
    this.#items = this.#items.filter((l) => l.id !== id);
    if (this.#items.length === before) throw Object.assign(new Error("No such lead"), { status: 404 });
    await this.#save();
    this.emit("lead", this.stats());
    return { ok: true };
  }

  /** The leads as a CSV file for a spreadsheet or a CRM import. */
  csv() {
    const value = (l, k) => (k === "interests" ? l.interests.map((x) => INTEREST.get(x) ?? x).join("; ") : k === "edition" ? (l.edition?.name ?? "") : k === "notified" ? (l.notified?.ok ? "Yes" : "No") : l[k]);
    return [CSV_COLUMNS.map(([, label]) => label).join(","), ...this.#items.map((l) => CSV_COLUMNS.map(([k]) => cell(value(l, k))).join(","))].join("\r\n");
  }
}

export const leads = new Leads();
