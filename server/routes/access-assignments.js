import { access, addRules } from "../access.js";
import { config } from "../config.js";
import { directory } from "../directory.js";
import { AGENTS } from "../personas.js";
import { settings } from "../settings.js";

/**
 * Time-bound role assignments (Access management): an assignment extended, shortened or ended early, and a sweeper that
 * records each scheduled assignment's start and each time-bound one's end in the audit trail (every console refreshes at
 * once) and emails the people concerned as Admin › Organisation › Time-bound access says. Roles apply and lapse on the
 * dot whatever the sweeper does: server/access.js checks each request against the assignments' start and end.
 */

const ASSIGNMENT_ID = /^RA-[0-9A-F]{6}$/;
const EMAIL = /^[^\s@<>()",;:]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const SYSTEM = { kind: "system", name: "Access management" };

addRules({ changing: [["PATCH", /^\/api\/access\/assignments\/RA-[0-9A-F]{6}$/, "access.manage", "Extend, shorten or end a role assignment"]] });

/** How long before a time-bound assignment ends its people are reminded. */
export const REMIND = { off: 0, "15m": 15 * 60_000, "1h": 60 * 60_000, "1d": 24 * 60 * 60_000 };

export const timebound = settings.define({
  id: "access.timebound",
  title: "Time-bound access",
  area: "Organisation",
  description: "Who is emailed when a time-bound or scheduled role assignment (Access management) starts, is about to end and ends. The role applies and lapses on time either way: these are notices only, sent when an email service is set up (Admin › Communications).",
  read: "admin",
  fields: [
    { key: "notifyPerson", label: "Email the person when their access starts and ends", type: "toggle", default: true, help: "A group is emailed at its own mailbox, if it has one; someone of another organisation at the account name they sign in with." },
    { key: "notifyAssigner", label: "Email whoever assigned it too", type: "toggle", default: false },
    {
      key: "remindBefore",
      label: "Remind before it ends",
      type: "select",
      options: [
        { value: "off", label: "Off" },
        { value: "15m", label: "15 minutes before" },
        { value: "1h", label: "1 hour before" },
        { value: "1d", label: "1 day before" },
      ],
      default: "1h",
      help: "Once per assignment (again after it is extended), to whoever is emailed above, so they can ask for more time in good time.",
    },
  ],
});

/** "29 Nov 07:00 GMT+3" in the organisation's time zone. */
const dateTime = (at) => new Date(at).toLocaleString("en-GB", { timeZone: config.hotel.timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "short" }).replace(",", "");
const firstName = (name) => String(name ?? "").trim().split(/\s+/)[0] || "there";
const targetOf = (a) => `${a.principalName}${a.principalType === "group" ? " (group)" : a.principalType === "external" ? " (another organisation)" : ""} · ${a.roleName}`;
/** "about 1 hour", "about 15 minutes", "about 1 day". */
function aboutText(ms) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `about ${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 60);
  if (hours < 36) return `about ${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.round(hours / 24);
  return `about ${days} day${days === 1 ? "" : "s"}`;
}

/** The audit trail's words for an assignment: its role, its window, who assigned it and why. */
function detailOf(a) {
  const window = a.expiresAt ? `${a.scheduled ? `from ${dateTime(a.startsAt)} ` : ""}until ${dateTime(a.expiresAt)}` : `permanent, from ${dateTime(a.startsAt)}`;
  return [a.roleName, window, a.assignedBy?.name && `assigned by ${a.assignedBy.name}`, a.justification && `“${a.justification}”`].filter(Boolean).join(" · ");
}

/**
 * Who hears about an assignment's moments: the person (a group at its own mailbox, someone of another organisation at
 * the account name they sign in with) and whoever assigned it, as the settings say. Never the one who assigned it for a
 * start they made themselves a minute ago.
 */
export function recipientsOf(a, values, kind) {
  const list = [];
  if (values.notifyPerson) {
    if (a.principalType === "user") {
      const u = directory.user(a.principalId);
      if (u?.accountEnabled !== false) list.push({ name: u?.displayName ?? a.principalName, address: u?.mail || u?.userPrincipalName || a.principalUpn, self: true });
    } else if (a.principalType === "group") {
      const g = directory.group(a.principalId);
      if (g?.mail) list.push({ name: g.displayName, address: g.mail, self: true, group: true });
    } else list.push({ name: a.principalName, address: a.principalUpn, self: true });
  }
  if (values.notifyAssigner && a.assignedBy?.upn && !(kind === "started" && !a.scheduled)) list.push({ name: a.assignedBy.name, address: a.assignedBy.upn, self: false });
  const seen = new Set();
  return list.filter((r) => {
    const key = String(r.address ?? "").toLowerCase();
    if (!EMAIL.test(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** One notice: what started, is about to end or ended, to the person (or their group) or to whoever assigned it. */
export function noticeOf(kind, a, to, now = Date.now()) {
  const role = a.roleName;
  const end = a.expiresAt ? dateTime(a.expiresAt) : null;
  const you = to.self && !to.group;
  const who = a.principalType === "group" ? `The members of ${a.principalName}` : a.principalName;
  const whose = you ? "Your" : `${a.principalName}'s`;
  const has = you || a.principalType === "group" ? "have" : "has";
  const ask = a.assignedBy?.name && a.assignedBy.name !== to.name ? `ask ${a.assignedBy.name}` : "ask a Global Administrator";
  const facts = { type: "facts", rows: [["Role", role], ["Who", a.principalName], ["From", dateTime(a.startsAt)], ["Until", end ?? "No end date"], ["Assigned by", a.assignedBy?.name ?? null], ["Why", a.justification || null]].filter(([, v]) => v) };
  const greeting = { type: "paragraph", text: `Dear ${to.group ? "colleagues" : firstName(to.name)},` };
  let text;
  let heading;
  let subheading;
  let title;
  if (kind === "started") {
    title = `${whose} ${role} access has started`;
    heading = `${role}: access has started`;
    subheading = end ? `Until ${end}: it ends by itself` : "No end date";
    text = `${you ? "You" : who} ${has} the ${role} role in ${config.hotel.product} from now${end ? ` until ${end}. It ends by itself then${to.self ? `: if more time is needed, ${ask} to extend it in Access management.` : "; extend it or end it early in Access management."}` : " on."}`;
  } else if (kind === "ending") {
    title = `${whose} ${role} access ends ${end}`;
    heading = `${role}: access ends soon`;
    subheading = `At ${end}, in ${aboutText(Date.parse(a.expiresAt) - now)}`;
    text = `${whose} ${role} role ends at ${end}, in ${aboutText(Date.parse(a.expiresAt) - now)}. ${to.self ? `If it is still needed, ${ask} to extend it in Access management; otherwise there is nothing to do.` : "Extend it in Access management if it is still needed; otherwise there is nothing to do."}`;
  } else {
    title = `${whose} ${role} access has ended`;
    heading = `${role}: access has ended`;
    subheading = `Ended ${end}, as planned`;
    text = `${whose} ${role} role ended at ${end}, as planned.${to.self ? ` If it is needed again, ${ask}.` : ""}`;
  }
  return { subject: title, heading, subheading, blocks: [greeting, { type: "paragraph", text }, facts] };
}

/** Sends one notice with the platform's email service; nothing when none is set up (or email is switched off). */
async function sendEmail(to, notice) {
  const { mailer } = await import("../mailer.js");
  if (config.email.enabled === false || !mailer.ready) return null;
  return mailer.send({ agentKey: AGENTS.it ? "it" : null, kind: "access-notice", to: { key: null, name: to.name, role: null, email: to.address, realEmail: to.address }, ...notice });
}

/**
 * One look at the assignments: each scheduled assignment that started and each time-bound one that ended by itself is
 * recorded in the audit trail, every console is told (access.updated), and the people concerned are emailed (not about
 * what happened while the app was stopped). `send(to, notice, moment)` delivers one email; the tests pass their own.
 */
export async function sweepAssignments({ now = Date.now(), send = sendEmail } = {}) {
  const values = timebound.get();
  const moments = await access.sweepAssignments({ now, remindMs: REMIND[values.remindBefore] ?? 0 });
  for (const m of moments) {
    const a = m.assignment;
    if (m.kind === "started" && a.scheduled) access.audit(SYSTEM, { category: "assignment", action: "Access started", target: targetOf(a), detail: detailOf(a) });
    if (m.kind === "ended") access.audit(SYSTEM, { category: "assignment", action: "Access ended automatically", target: targetOf(a), detail: detailOf(a) });
    if (m.late) continue;
    for (const to of recipientsOf(a, values, m.kind)) {
      try {
        await send(to, noticeOf(m.kind, a, to, now), m);
      } catch (error) {
        console.warn(`[access] could not email ${to.address} about ${a.id}: ${error.message}`);
      }
    }
  }
  if (moments.length) access.emit("change");
  return moments;
}

let timer = null;
let sweeping = false;

/** Every minute, never keeping the process alive; the first look a minute after the start, once access has loaded. */
export function startSweeper(everyMs = 60_000) {
  if (timer) return;
  timer = setInterval(async () => {
    if (sweeping) return;
    sweeping = true;
    try {
      await sweepAssignments();
    } catch (error) {
      console.error(`[access] time-bound access: ${error.message}`);
    } finally {
      sweeping = false;
    }
  }, everyMs);
  timer.unref();
}

export function stopSweeper() {
  clearInterval(timer);
  timer = null;
}

export default function register(app, { adminRoute }) {
  // { expiresAt } | { hours } | { extendHours } | { endNow: true }, and { startsAt } while it hasn't started; { justification }.
  app.patch(
    "/api/access/assignments/:assignmentId",
    adminRoute((req, identity) => {
      if (!ASSIGNMENT_ID.test(req.params.assignmentId)) throw Object.assign(new Error("Assignment not found"), { status: 404 });
      return access.updateAssignment(req.params.assignmentId, req.body ?? {}, identity);
    }),
  );
  startSweeper();
}
