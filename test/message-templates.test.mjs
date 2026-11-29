// The wording of every message the platform sends to people (Admin › Messages): the booth lead email, Human in the
// loop's alerts (email, SMS, WhatsApp, Teams and the AI agent's call), the NOC's shift handover, the monthly board pack,
// the planned-works notices and what the AI agents say in Teams when the model does not write it. Until a Global
// Administrator saves other words, each renders exactly what the code always wrote (frozen here from the code before the
// templates); a saved template reaches the next message, values are escaped in HTML, and a template may use only the
// placeholders its message fills in. Nothing is sent and every file is a temporary one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "message-templates-"));
Object.assign(process.env, { SETTINGS_FILE: path.join(DIR, "settings.json"), LEADS_FILE: path.join(DIR, "leads.json"), HUMAN_LOOP_FILE: path.join(DIR, "human-loop.json"), NOC_DATA_DIR: DIR, QNBN_FILE: path.join(DIR, "qnbn.json"), INDUSTRY_FILE: path.join(DIR, "industry.json"), LEAD_NOTIFY_EMAIL: "presenter@example.com" });
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const { config } = await import("../server/config.js");
config.publicHost = "console.example.test";
config.hotel.brand = "Contoso Fibre";
const { settings } = await import("../server/settings.js");
const { mailer, renderEmail } = await import("../server/mailer.js");
const notified = [];
mailer.notify = async (message) => (notified.push(message), { ok: true, transport: "acs" });
mailer.fileSentCopy = async () => true;
const { leadEmail, leads } = await import("../server/leads.js");
const HL = await import("../server/human-loop.js");
const { handoverEmail, handoverNotice } = await import("../server/noc/handover.js");
const { packEmail } = await import("../server/noc/board-pack.js");
const { noticeEmail } = await import("../server/noc/changes.js");
const { agentAccess } = await import("../server/agent-access.js");
const { agentIdentity } = await import("../server/agent-identity.js");
const { agentChat } = await import("../server/agent-chat.js");
await settings.load();
await leads.load();
// Layla's permissions, fixed (her hello lists what she may do), and whether IT has blocked her.
agentAccess.profile = () => ({ ops: { "guest.read": { mode: "allow" }, "rate.change": { mode: "allow", limit: 10 }, "handoff.start": { mode: "ask" } } });
let blockLayla = false;
agentIdentity.blocked = (key) => (key === "concierge" && blockLayla ? { detail: "AlThuraya-Layla Identity is disabled in Microsoft Entra" } : null);

const LINK = "https://console.example.test/?view=humanloop&section=case%3AHL-1A2B3C";
const LEAD = { id: "LD-3F9A2C", createdAt: "2026-11-26T16:32:00.000Z", name: "Aisha O'Neil-Kuwari", title: "Head of Digital", company: "Example & Sons", email: "aisha@example.qa", mobile: "+974 5555 1234", interests: ["operations", "industry"], note: 'Call me "after" the event', edition: { id: "banking", name: "Banking" }, source: "qr" };
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const kase = (extra = {}) => ({ id: "HL-1A2B3C", kind: "email", source: { type: "inbound", id: "IN-1" }, title: "Email from Ali Al-Hajri: Fault on the MoI circuit", detail: "A disconnection on a government circuit", why: "The sender reports a disconnection: a person should act", agent: "concierge", clock: "14:05", createdAt: ago(7), status: "waiting", level: 0, repeats: 0, attempts: [], teams: [], canHandOver: true, timeline: [], ...extra });
const taken = () => kase({ status: "taken", takenAt: ago(65) });
const PERSON = { ref: "contact:duty_manager", kind: "contact", name: "Eng. Mariam Al-Sulaiti", role: "Duty Manager", email: "mariam@example.invalid", realEmail: "mariam@example.invalid", phone: "+97455500001", identity: { kind: "user", id: "u-mariam", upn: "mariam@example.invalid", name: "Mariam Al-Sulaiti" }, contactKey: "duty_manager" };
const HANDOVER = {
  id: "HO-261125-1900-1",
  slot: { label: "19:00 handover · Wed 25 Nov" },
  headline: "Fibre cut on LUS-WB-02: splicing under way",
  summary: "One fibre cut is open on the Lusail trunk; two P2 tickets fall due in the night.",
  outgoing: { label: "Day shift", crew: "A", manager: { name: "Mariam Al-Sulaiti" } },
  incoming: { label: "Night shift", crew: "D", window: "Wed 25 Nov 19:00 → Thu 26 Nov 07:00", start: "2026-11-25T16:00:00.000Z", manager: { name: "Eng. Suresh Pillai" } },
  kpis: { openTickets: 4, byPriority: { P1: 1, P2: 2 } },
  ai: { source: "ai" },
  priorities: [],
  workforce: null,
  incidents: [],
  deadlines: [],
  risks: [],
  works: { items: [], conflicts: [] },
  crews: { roster: [{ duty: "Duty field engineer", name: "Rajesh Menon", status: "On call" }] },
  approvals: [],
  notes: [],
  ack: { by: "Suresh" },
};
const BASE = "https://console.example.test";
const PACK = { id: "BP-2611-AB12", label: "November 2026", createdAt: "2026-11-26T05:00:00.000Z", slides: Array.from({ length: 12 }, () => ({})), headline: "Revenue up 4% on October", summary: "The network held 99.98% availability & every P1 met its SLA.", kpis: [{ label: "Revenue", value: "QAR 41.2 m", note: "+4%" }, { label: "Availability", value: "99.98%", note: null }], decisions: ["Approve the Lusail ring extension"], narrative: { source: "ai" } };
const WORKS = { id: "PW-2310", type: "Splice closure replacement", segment: "MS-RY-01", site: null, window: "Thu 26 Nov 01:00–04:00", where: "Msheireb → Al Rayyan", detail: "Replacement of splice closure SC-AS-07.", title: "Splice closure SC-AS-07 <urgent>", rollback: "Within 10 minutes", circuits: [{ id: "VFQ-LUS-06", clientId: "ACC-VF", effect: "interrupted" }, { id: "VFQ-MS-02", clientId: "ACC-VF", effect: "protected" }, { id: "OOR-1", clientId: "ACC-OOR", effect: "protected" }] };
const CLIENT = { id: "ACC-VF", name: "Vodafone Qatar" };
const CONTACT = { key: "c_vodafone", name: "Khalid Al-Sada", role: "NOC lead", email: "khalid@vodafone.example", realEmail: null };
const ME = { kind: "user", id: "u-1", name: "Fatima Al-Marri", upn: "fatima@example.invalid", permissions: [] };
const GROUPS = ["messages.leads", "messages.humanloop.email", "messages.humanloop.text", "messages.humanloop.teams", "messages.humanloop.call", "messages.handover", "messages.boardpack", "messages.changes", "messages.chat", "messages.chat.rates"];

// ---- what the code wrote before the templates, for these inputs ----
const LEAD_HTML = `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f5f9;font-family:Segoe UI,Arial,sans-serif;color:#1b2430">
<table role="presentation" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;border:1px solid #dde3ec" cellpadding="0" cellspacing="0" width="100%">
<tr><td style="padding:20px 24px;background:#0b2a55;border-radius:12px 12px 0 0;color:#ffffff">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7fd3ff">MWC Doha · Frontier AI Workforce</div>
<div style="font-size:20px;font-weight:600;margin-top:4px">Aisha O&#39;Neil-Kuwari wants a demo</div>
<div style="font-size:14px;color:#cfe3ff;margin-top:2px">Head of Digital at Example &amp; Sons</div></td></tr>
<tr><td style="padding:16px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.5">
<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">Name</td><td style="padding:6px 0;vertical-align:top">Aisha O&#39;Neil-Kuwari</td></tr>
<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">Role</td><td style="padding:6px 0;vertical-align:top">Head of Digital</td></tr>
<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">Company</td><td style="padding:6px 0;vertical-align:top">Example &amp; Sons</td></tr>
<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">Email</td><td style="padding:6px 0;vertical-align:top"><a href="mailto:aisha@example.qa">aisha@example.qa</a></td></tr>
<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">Mobile</td><td style="padding:6px 0;vertical-align:top"><a href="tel:+97455551234">+974 5555 1234</a></td></tr>
<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">Interested in</td><td style="padding:6px 0;vertical-align:top">Live operations and digital twins<br>An edition for my industry</td></tr>
<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">Their note</td><td style="padding:6px 0;vertical-align:top">Call me &quot;after&quot; the event</td></tr>
<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">On the screen</td><td style="padding:6px 0;vertical-align:top">Banking edition</td></tr>
<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">When</td><td style="padding:6px 0;vertical-align:top">2026-11-26 19:32 Doha</td></tr>
<tr><td style="padding:6px 12px 6px 0;color:#5b6778;white-space:nowrap;vertical-align:top">Reference</td><td style="padding:6px 0;vertical-align:top">LD-3F9A2C</td></tr>
</table></td></tr>
<tr><td style="padding:12px 24px 20px;font-size:12px;color:#5b6778">Reply to this email to write to Aisha directly.</td></tr>
</table></body></html>`;
const LEAD_TEXT = "Aisha O'Neil-Kuwari wants a demo (MWC Doha)\n\nName: Aisha O'Neil-Kuwari\nRole: Head of Digital\nCompany: Example & Sons\nEmail: aisha@example.qa\nMobile: +974 5555 1234\nInterested in: Live operations and digital twins, An edition for my industry\nTheir note: Call me \"after\" the event\nOn the screen: Banking edition\nWhen: 2026-11-26 19:32 Doha\nReference: LD-3F9A2C\n\nReply to this email to write to them directly.";
const ALERT_FACTS = { type: "facts", rows: [["What", "Email from Ali Al-Hajri: Fault on the MoI circuit"], ["Details", "A disconnection on a government circuit"], ["Why a person", "The sender reports a disconnection: a person should act"], ["Raised by", "Layla, Guest Concierge Agent"], ["Waiting since", "14:05"], ["Reference", "HL-1A2B3C"]] };
const alert = (subject, heading, opening, title, text) => ({ subject, heading, subheading: "Email from Ali Al-Hajri: Fault on the MoI circuit", blocks: [{ type: "paragraph", text: opening }, ALERT_FACTS, { type: "callout", tone: "warn", title, text }, { type: "paragraph", text: LINK }] });
const TO_TAKE = "Reply to this email (a word is enough), or open it in the app. The next step of the escalation stops as soon as someone takes it.";
const ALERT_EMAILS = [
  alert("[HL-1A2B3C] Needs a person: Email from Ali Al-Hajri: Fault on the MoI circuit", "Waiting for a person", "Mariam, this has waited 7 minutes for a person. Can you take it?", "To take it", TO_TAKE),
  alert("[HL-1A2B3C] Needs a person: Email from Ali Al-Hajri: Fault on the MoI circuit", "Waiting for a person", "Mariam, this has waited 1 minute for a person and nobody has taken it yet. Can you take it?", "To take it", TO_TAKE),
  alert("[HL-1A2B3C] Still open: Email from Ali Al-Hajri: Fault on the MoI circuit", "Still open", "Mariam, this is still open 65 minutes after you took it.", "Close it when it is done", "Open it in the app and mark it resolved, or hand it to the agents."),
];
const ALERT_TEXT = `Contoso Fibre: Email from Ali Al-Hajri: Fault on the MoI circuit has waited 7 min for a person (HL-1A2B3C). Take it: ${LINK}`;
const CALL_SCRIPT = "Say who you are and that you are calling because something waits for a person: Email from Ali Al-Hajri: Fault on the MoI circuit. One short turn.\nGive the one or two facts that matter, then ask whether they can take it now.\nIf they can, ask when they will act and whether the agents should do anything meanwhile, and record that they will take it.\nIf they cannot, ask who should, and record that they cannot.";
const HANDOVER_EMAIL = {
  subject: "Shift handover · 19:00 handover · Wed 25 Nov: Fibre cut on LUS-WB-02: splicing under way",
  heading: "Shift handover",
  subheading: "Day shift → Night shift · Wed 25 Nov 19:00 → Thu 26 Nov 07:00",
  blocks: [
    { type: "paragraph", text: "Suresh, your night shift starts at 19:00. One fibre cut is open on the Lusail trunk; two P2 tickets fall due in the night." },
    { type: "facts", rows: [["Handover", "19:00 handover · Wed 25 Nov"], ["From", "Mariam Al-Sulaiti (day shift, crew A)"], ["To", "Eng. Suresh Pillai (crew D)"], ["Open tickets", "4 (P1 1 · P2 2)"], ["Written by", "Yousef, NOC Incident Agent (AI, from the live records)"]] },
    { type: "list", title: "Works and changes in your shift", items: ["None planned"] },
    { type: "list", title: "On duty and standby", items: ["Duty field engineer: Rajesh Menon (On call)"] },
    { type: "callout", tone: "info", title: "Acknowledge the handover", text: "In the console: NOC › Shift handover › Acknowledge. The printable copy: https://console.example.test/api/noc/handover/HO-261125-1900-1/print" },
  ],
};
const PACK_EMAIL = {
  subject: "QNBN Group board pack · November 2026 (BP-2611-AB12)",
  heading: "The monthly board pack is ready",
  subheading: "November 2026 · 12 slides · prepared 26 Nov 2026",
  blocks: [
    { type: "paragraph", text: "Revenue up 4% on October." },
    { type: "paragraph", text: "The network held 99.98% availability & every P1 met its SLA." },
    { type: "facts", rows: [["Revenue", "QAR 41.2 m (+4%)"], ["Availability", "99.98%"]] },
    { type: "list", title: "For the board's decision", items: ["Approve the Lusail ring extension"] },
    { type: "callout", tone: "info", title: "Download the pack", text: "PowerPoint: https://console.example.test/api/noc/boardpack/BP-2611-AB12/pptx · Print version (save it as PDF from the browser): https://console.example.test/api/noc/boardpack/BP-2611-AB12/html" },
    { type: "paragraph", text: "From QNBN's own records and the live network. Narrative written by the AI model; programme statuses and cost estimates are demonstration figures." },
  ],
};
const NOTICE_EMAIL = {
  to: CONTACT,
  subject: "Planned works notice PW-2310: Splice closure replacement on MS-RY-01, Thu 26 Nov 01:00–04:00",
  heading: "Planned works notice",
  subheading: "Thu 26 Nov 01:00–04:00 · Msheireb → Al Rayyan",
  blocks: [
    { type: "paragraph", text: "Dear Khalid," },
    { type: "paragraph", text: "QNBN will carry out planned works on its network that touch your circuits. Replacement of splice closure SC-AS-07." },
    { type: "facts", rows: [["Works", "Splice closure SC-AS-07 <urgent>"], ["Window", "Thu 26 Nov 01:00–04:00 (Doha time)"], ["Reference", "PW-2310"], ["Your circuits", "VFQ-LUS-06 (interrupted); VFQ-MS-02 (protected)"], ["Expected interruption", "Up to 15 minutes for each unprotected circuit"], ["Rollback", "Within 10 minutes"]] },
    { type: "callout", tone: "info", title: "If this window clashes with critical activity", text: "Tell us within 3 working days with the reason: QNBN will propose another window. Scheduled maintenance is outside the service credits." },
    { type: "paragraph", text: "Rania, Major Incident Communications · QNBN Service Desk (24/7) · 800 7626" },
  ],
};
const HELLO = "Hello Fatima, Layla here, Guest Concierge Agent. I can check rooms and rates, look up bookings and guests' requests, change rates (up to 10% myself, more with approval), get colleagues working on rooms, transfers and guests' requests and tell you how the building and today's missions are doing. What can I do for you?";

const chat = (key, text) => agentChat.handle({ key, text, identity: ME });
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

test("Admin › Messages: a card for each message, read by Global Administrators only, with an example for every placeholder", () => {
  const groups = settings.view({ admin: true, edition: "telecom" }).groups.filter((g) => GROUPS.includes(g.id));
  // The booth's lead email is a demo tool's: kept and used, but not offered in Admin.
  assert.deepEqual(groups.map((g) => g.id).sort(), GROUPS.filter((id) => id !== "messages.leads").sort());
  assert.ok(settings.group("messages.leads")?.hidden, "the booth lead email is defined, hidden from Admin");
  assert.ok(groups.every((g) => g.area === "Messages"));
  assert.deepEqual(groups.filter((g) => !g.applies).map((g) => g.id), ["messages.chat.rates"], "the hotel's rate changes fold away in QNBN's edition");
  assert.equal(settings.view({ admin: false }).groups.some((g) => GROUPS.includes(g.id)), false, "only the server and Global Administrators read the wording");
  for (const g of groups) for (const f of g.fields) for (const p of f.placeholders) assert.ok(f.sample[p] != null && f.placeholderHelp[p], `${g.id}.${f.key}: an example and an explanation for {{${p}}}`);
});

test("until an administrator saves, every message says exactly what the code always wrote", async () => {
  assert.deepEqual(leadEmail(LEAD), { subject: "MWC Doha lead: Aisha O'Neil-Kuwari, Head of Digital at Example & Sons", html: LEAD_HTML, text: LEAD_TEXT });

  assert.deepEqual(HL.alertEmail(kase(), PERSON, { level: 0 }), ALERT_EMAILS[0]);
  assert.deepEqual(HL.alertEmail(kase({ createdAt: ago(1) }), PERSON, { level: 1 }), ALERT_EMAILS[1]);
  assert.deepEqual(HL.alertEmail(taken(), PERSON, { level: -1, reminder: true }), ALERT_EMAILS[2]);
  assert.equal(HL.alertText(kase(), PERSON, "sms"), ALERT_TEXT);
  assert.equal(HL.alertText(kase(), PERSON, "whatsapp"), ALERT_TEXT);
  assert.deepEqual(HL.alertTeams(kase(), PERSON, { level: 0 }), { summary: "Needs a person: Email from Ali Al-Hajri: Fault on the MoI circuit", notice: null });
  assert.deepEqual(HL.alertTeams(kase(), PERSON, { level: 2 }), { summary: "Needs a person: Email from Ali Al-Hajri: Fault on the MoI circuit", notice: "Reminder: still waiting for a person after 7 minutes" });
  assert.deepEqual(HL.alertTeams(taken(), PERSON, { level: -1, reminder: true }), { summary: "Still open: Email from Ali Al-Hajri: Fault on the MoI circuit", notice: "Still open 65 minutes after you took it" });
  const card = HL.humanLoop.cardModel(kase());
  assert.deepEqual([card.kicker, card.subtitle], ["Needs a person · email", "Waiting since 14:05 (7 min) · HL-1A2B3C"]);
  const [call] = HL.callScenario(kase(), PERSON, "concierge").steps;
  assert.deepEqual([call.goal, call.script], ["get Mariam to take an email that has waited 7 minutes for a person: Email from Ali Al-Hajri: Fault on the MoI circuit", CALL_SCRIPT]);
  assert.equal(HL.callScenario(kase({ kind: "approval" }), PERSON, "concierge").steps[0].goal, "get Mariam to take an approval that has waited 7 minutes for a person: Email from Ali Al-Hajri: Fault on the MoI circuit");

  assert.deepEqual(handoverEmail(HANDOVER), HANDOVER_EMAIL);
  const notice = handoverNotice(HANDOVER);
  assert.deepEqual([notice.kicker, notice.subtitle, notice.summary], ["Shift handover", "19:00 handover · Wed 25 Nov · Mariam Al-Sulaiti → Eng. Suresh Pillai", "Shift handover · Fibre cut on LUS-WB-02: splicing under way"]);

  const { agentKey, to, kind, links, ...pack } = packEmail(PACK, BASE);
  assert.deepEqual([agentKey, to.key, kind, links.pptx], ["finance", "c_ceo_office", "board-pack", `${BASE}/api/noc/boardpack/BP-2611-AB12/pptx`]);
  assert.deepEqual(pack, PACK_EMAIL);
  assert.equal(packEmail({ ...PACK, narrative: { source: "rules" } }, BASE).blocks.at(-1).text, "From QNBN's own records and the live network. Narrative written from the facts by rules; programme statuses and cost estimates are demonstration figures.");

  assert.deepEqual(noticeEmail(WORKS, CLIENT, CONTACT), NOTICE_EMAIL);
  assert.deepEqual(noticeEmail({ ...WORKS, segment: null, site: "SITE-TEST" }, { id: "ACC-NONE", name: "Nobody" }, { ...CONTACT, name: null }).blocks.slice(0, 2), [
    { type: "paragraph", text: "Dear colleague," },
    { type: "paragraph", text: "QNBN will carry out planned works on its network that may touch your services. Replacement of splice closure SC-AS-07." },
  ]);
  assert.match(noticeEmail({ ...WORKS, segment: null, site: "SITE-TEST" }, CLIENT, CONTACT).subject, /^Planned works notice PW-2310: Splice closure replacement at SITE-TEST, /);

  assert.equal((await chat("chat-1", "Layla")).text, HELLO);
  assert.equal((await chat("chat-1", "back to the assistant")).text, "Layla has stepped out: you are back with the assistant. Ask anything about the hotel, or name an agent to talk to them.");
  assert.equal((await chat("chat-2", "back to the assistant")).text, "You are with the assistant: ask anything about the hotel, or start a message with an agent's name (“Layla, …”) to talk to them.");
  blockLayla = true;
  try {
    const blocked = await chat("chat-3", "Layla, how many rooms are free tonight?");
    assert.equal(blocked.text, "I can't take this on: your IT has blocked me in Microsoft Entra Agent ID (AlThuraya-Layla Identity is disabled in Microsoft Entra). Ask a colleague instead (say “agents” for the team), or ask IT to enable my identity again.");
    assert.equal(blocked.status.text, "Blocked by IT · Microsoft Entra Agent ID");
  } finally {
    blockLayla = false;
  }
});

test("a saved template reaches the next message; back to the defaults, the code's words return", async () => {
  await settings.save("messages.leads", { subject: "New lead · {{company}}: {{name}}", heading: "{{firstName}} asked for a demo", closing: "", textHeading: "Lead {{reference}}: {{name}}" }, { name: "Admin" });
  const mail = leadEmail(LEAD);
  assert.equal(mail.subject, "New lead · Example & Sons: Aisha O'Neil-Kuwari");
  assert.ok(mail.html.includes(">Aisha asked for a demo</div>"));
  assert.ok(!mail.html.includes("Reply to this email"), "a line left empty leaves its row out");
  assert.ok(mail.text.startsWith("Lead LD-3F9A2C: Aisha O'Neil-Kuwari\n\nName: "));
  assert.ok(mail.text.endsWith("\n\nReply to this email to write to them directly."), "the plain-text closing keeps its own words");
  // A visitor's form: the email that goes out has the saved words.
  await leads.add({ name: "Omar Haddad", title: "CIO", company: "Gulf Bank", email: "omar@gulfbank.example", consent: true }, { ip: "10.1.1.1" });
  await settle();
  assert.equal(notified.at(-1).subject, "New lead · Gulf Bank: Omar Haddad");

  await settings.save("messages.humanloop.text", { sms: "{{organisation}} · {{id}} has waited {{waited}}: {{link}}" });
  assert.equal(HL.alertText(kase(), PERSON, "sms"), `Contoso Fibre · HL-1A2B3C has waited 7 minutes: ${LINK}`);
  assert.equal(HL.alertText(kase(), PERSON, "whatsapp"), ALERT_TEXT, "WhatsApp keeps its own words");
  await settings.save("messages.humanloop.email", { intro: "Hello {{firstName}},\n\n{{title}} has waited {{waited}}." });
  assert.deepEqual(HL.alertEmail(kase(), PERSON).blocks.slice(0, 2), [{ type: "paragraph", text: "Hello Mariam," }, { type: "paragraph", text: "Email from Ali Al-Hajri: Fault on the MoI circuit has waited 7 minutes." }]);
  await settings.save("messages.humanloop.teams", { kicker: "Action needed · {{kind}}", summary: "{{agent}} needs {{firstName}}: {{title}}" });
  assert.equal(HL.humanLoop.cardModel(kase()).kicker, "Action needed · email");
  assert.equal(HL.alertTeams(kase(), PERSON).summary, "Layla needs Mariam: Email from Ali Al-Hajri: Fault on the MoI circuit");
  await settings.save("messages.humanloop.call", { goal: "ask {{firstName}} to take {{id}} ({{title}})" });
  assert.equal(HL.callScenario(kase(), PERSON, "concierge").steps[0].goal, "ask Mariam to take HL-1A2B3C (Email from Ali Al-Hajri: Fault on the MoI circuit)");

  await settings.save("messages.handover", { cardSummary: "Handover for {{incomingManager}}: {{headline}}", intro: "{{firstName}}, the {{shift}} is yours from {{starts}}." });
  assert.equal(handoverNotice(HANDOVER).summary, "Handover for Eng. Suresh Pillai: Fibre cut on LUS-WB-02: splicing under way");
  assert.deepEqual(handoverEmail(HANDOVER).blocks[0], { type: "paragraph", text: "Suresh, the night shift is yours from 19:00." });
  await settings.save("messages.boardpack", { subject: "Board pack {{period}}", closing: "" });
  const pack = packEmail(PACK, BASE);
  assert.equal(pack.subject, "Board pack November 2026");
  assert.equal(pack.blocks.at(-1).type, "callout", "a closing left empty leaves its paragraph out");
  await settings.save("messages.changes", { signOff: "Kind regards,\nThe {{client}} account team" });
  assert.deepEqual(noticeEmail(WORKS, CLIENT, CONTACT).blocks.slice(-2), [{ type: "paragraph", text: "Kind regards," }, { type: "paragraph", text: "The Vodafone Qatar account team" }]);
  await settings.save("messages.chat", { greeting: "Hi {{name}}, it's {{agent}}. How can I help?" });
  assert.equal((await chat("chat-saved", "Layla")).text, "Hi Fatima, it's Layla. How can I help?");

  for (const id of GROUPS) await settings.reset(id);
  assert.equal(leadEmail(LEAD).html, LEAD_HTML);
  assert.deepEqual(HL.alertEmail(kase(), PERSON), ALERT_EMAILS[0]);
  assert.equal(HL.alertText(kase(), PERSON, "sms"), ALERT_TEXT);
  assert.deepEqual(handoverEmail(HANDOVER), HANDOVER_EMAIL);
  assert.deepEqual(noticeEmail(WORKS, CLIENT, CONTACT), NOTICE_EMAIL);
  assert.equal((await chat("chat-reset", "Layla")).text, HELLO);
});

test("in an HTML email every value is escaped, and the template's own words too", async () => {
  const lead = { ...LEAD, name: "<b>Ali</b> O'Neil", company: "R&D <Labs>" };
  const mail = leadEmail(lead);
  assert.ok(!mail.html.includes("<b>Ali"));
  assert.ok(mail.html.includes(">&lt;b&gt;Ali&lt;/b&gt; O&#39;Neil wants a demo</div>"));
  assert.ok(mail.html.includes(">Head of Digital at R&amp;D &lt;Labs&gt;</div>"));
  assert.equal(mail.subject, "MWC Doha lead: <b>Ali</b> O'Neil, Head of Digital at R&D <Labs>", "a subject is text, not HTML");
  await settings.save("messages.leads", { banner: "Booth <i>leads</i> & demos", closing: "Call {{firstName}}\nor reply." });
  const saved = leadEmail(lead);
  assert.ok(saved.html.includes(">Booth &lt;i&gt;leads&lt;/i&gt; &amp; demos</div>"));
  assert.ok(saved.html.includes(">Call &lt;b&gt;Ali&lt;/b&gt;<br>or reply.</td>"), "a line break in the template is kept");
  await settings.reset("messages.leads");
  // The mailer lays out the other emails and escapes their blocks: a value with markup stays text.
  const { html } = renderEmail({ agentKey: "concierge", ...HL.alertEmail(kase({ title: "Fault <script>alert(1)</script>" }), PERSON), to: { name: PERSON.name } });
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("Fault &lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("a template may use only the placeholders its message fills in, and keeps what the message needs", async () => {
  await assert.rejects(settings.save("messages.leads", { subject: "Lead from {{guest}}" }), /Subject: unknown placeholder \{\{guest\}\}/);
  await assert.rejects(settings.save("messages.handover", { cardSummary: "{{headline}} for {{client}}" }), /Teams notification: unknown placeholder \{\{client\}\}/);
  await assert.rejects(settings.save("messages.chat.rates", { offerClosed: "Closed for {{name}}" }), /unknown placeholder \{\{name\}\} \(it can use none\)/);
  await assert.rejects(settings.save("messages.humanloop.email", { subject: "Needs a person: {{title}}" }), /Subject: keep \[\{\{id\}\}\] in it/);
  await assert.rejects(settings.save("messages.humanloop.text", { sms: "  " }), /SMS: required/);
  assert.deepEqual(HL.alertEmail(kase(), PERSON), ALERT_EMAILS[0], "nothing of a refused save is kept");
  assert.equal(leadEmail(LEAD).subject, "MWC Doha lead: Aisha O'Neil-Kuwari, Head of Digital at Example & Sons");
});
