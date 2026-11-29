// Reading what a party sends back about a case's request (server/cases.js): the reference codes a request carries
// ("Ref K7P3QA": six characters from an alphabet without look-alikes), the address or number it came from, and what it
// says: done, in progress or held up, when it will be done, and a short note. Rules read the plain cases; the AI reads
// only a reply the rules cannot tell (workload "cases").
import { randomBytes } from "node:crypto";
import { chatJson } from "./azure.js";
import { config } from "./config.js";
import { parseTime } from "./clock.js";
import { addDays, localParts, MINUTE, WEEKDAYS, zonedTime, zoneOf } from "./case-time.js";

// No 0/O, 1/I/L: a code read aloud or retyped from a phone stays the same code.
export const REF_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const REF_SHAPE = /^(?=[A-Z2-9]*[2-9])(?=[A-Z2-9]*[A-Z])[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
const REF_WORD = /\bref(?:erence)?\b[\s.:#-]*([A-Za-z0-9]{6})\b/gi;
const SIX = /\b([A-Za-z0-9]{6})\b/g;

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** Whether a text is a reference code's shape: six characters of the alphabet, at least one letter and one digit. */
export const isRef = (code) => REF_SHAPE.test(String(code ?? ""));

/** A new reference code that is none of `taken`. */
export function newRef(taken = new Set()) {
  for (let i = 0; i < 1000; i++) {
    const code = [...randomBytes(6)].map((b) => REF_ALPHABET[b % REF_ALPHABET.length]).join("");
    if (isRef(code) && !taken.has(code)) return code;
  }
  throw new Error("No free reference code");
}

/**
 * The reference codes a text quotes, in the order found: after "Ref" (or "Reference"), and, when `known` is given, any
 * six-character word that is one of them (a reply that quotes the code alone).
 */
export function refCodesIn(text, known = null) {
  const s = String(text ?? "");
  const out = [];
  const add = (raw) => {
    const code = raw.toUpperCase();
    if (isRef(code) && (!known || known.has(code)) && !out.includes(code)) out.push(code);
  };
  for (const m of s.matchAll(REF_WORD)) add(m[1]);
  if (known?.size) for (const m of s.matchAll(SIX)) add(m[1]);
  return out;
}

/** A phone number as the channels keep it (+ and digits); a Qatar number without its country code gets +974. */
export function phoneKey(value) {
  let p = String(value ?? "").replace(/^(whatsapp|sms|tel):/i, "").replace(/[\s().-]/g, "");
  if (/^00[1-9]/.test(p)) p = `+${p.slice(2)}`;
  if (/^[3-7]\d{7}$/.test(p)) p = `+974${p}`;
  return /^\+[1-9]\d{6,14}$/.test(p) ? p : null;
}

/** An email address in lower case, or null. */
export function emailKey(value) {
  const e = String(value ?? "").trim().toLowerCase();
  return /^[^\s@<>()",;:]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(e) ? e : null;
}

// ---------- what a message asks for ----------

const ASK = /\?|\b(?:please|kindly|could you|can you|would you|let (?:us|me) know|confirm|reply|respond|send (?:us|me)|provide|share|advise|we need|need(?:s|ed)? (?:you|your)|requires? (?:you|your)|by (?:today|tomorrow|end of)|dispatch|arrange|book|schedule|issue|approve|sign|quote|submit|deliver)\b/i;
/** Whether a message asks its reader for something (an answer, a document, a crew, a decision), not only tells them. */
export const asks = (text) => ASK.test(String(text ?? ""));

// ---------- what a reply says ----------

const DONE = /\b(?:done|completed?|finished|fixed|resolved|restored|repaired|delivered|installed|issued|approved|signed|accepted|sorted|handed over|back (?:up|online|in service)|working again|all good|up and running)\b/gi;
const PROGRESS = /\b(?:on (?:site|the way|my way|our way|route)|en route|dispatched|working on (?:it|this|that)|in progress|under ?way|started|starting|arriving|heading (?:there|over|out)|will (?:be|arrive|send|do|finish|complete|have)|scheduled|booked|confirm(?:ed)?|noted|received|acknowledged?|on it|shortly|soon|not yet|delay(?:ed|s)?|running late|postponed)\b/gi;
const BLOCKED = /\b(?:blocked|stuck|unable|can(?:no|')t|cannot|not able|held up|problem|issue|waiting (?:for|on)|need(?:s|ed)? (?:a |an |the |your )?(?:permit|approval|access|key|escort|information|info|details|confirmation|purchase order)|no (?:crew|access|permit|stock|power)|out of stock)\b/gi;
const DECLINE = /\b(?:declin(?:e|ed|ing)|reject(?:ed|ing)?|refus(?:e|ed|ing)|cannot accept|can'?t accept|not able to accept|will not (?:do|accept|be able)|won'?t (?:do|accept|be able))\b/i;
// Words that turn the next ones round ("not done", "no problem", "isn't finished").
const NEGATED = /\b(?:not|no|never|isn'?t|aren'?t|wasn'?t|weren'?t|haven'?t|hasn'?t|hadn'?t|didn'?t|won'?t|yet to)\s+(?:\w+\s+){0,1}$/i;

function found(text, pattern) {
  let any = false;
  for (const m of text.matchAll(pattern)) {
    if (NEGATED.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
    any = true;
  }
  return any;
}

const DAY_PART = { morning: 9 * 60, noon: 12 * 60, afternoon: 14 * 60, evening: 18 * 60, tonight: 20 * 60, night: 21 * 60 };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const NAMED_DATE = new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+${MONTH}\b|\b${MONTH}\s+(\d{1,2})(?:st|nd|rd|th)?\b`);
const CLOCK = /\b(?:eta|by|at|around|about|before|until|till|approx(?:imately)?|arriv\w*|ready|there|finish\w*|complete\w*|done|expected)\s*[:\-]?\s*(\d{1,2}:\d{2}\s*(?:am|pm|a\.m\.|p\.m\.)?|\d{1,2}\s*(?:am|pm|a\.m\.|p\.m\.)|noon|midnight)(?![\w:])/i;
const RELATIVE = /\b(?:in|within|eta(?:\s*[:\-])?)\s+(\d{1,3}|an?|half an?)\s*(minutes?|mins?|hours?|hrs?|h)\b/i;

/** A clock time in a reply's words: minutes after midnight, or null. */
function clockOf(text) {
  const m = CLOCK.exec(text);
  if (!m) return null;
  const word = m[1].toLowerCase();
  if (word === "noon") return 12 * 60;
  if (word === "midnight") return 24 * 60 - 1;
  return parseTime(word.replace(/\s+/g, " ").replace(/\./g, ""));
}

/** The local day a reply names: today, tomorrow, a weekday, or a date; null when it names none. */
function dayOf(text, now, timeZone) {
  const today = localParts(now, timeZone);
  const lower = text.toLowerCase();
  if (/\btomorrow\b/.test(lower)) return addDays(today, 1);
  if (/\b(today|tonight|this (?:morning|afternoon|evening))\b/.test(lower)) return { y: today.y, m: today.m, d: today.d };
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(lower);
  if (iso) return { y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) };
  const named = NAMED_DATE.exec(lower);
  if (named) {
    const d = Number(named[1] ?? named[4]);
    const m = MONTHS.indexOf((named[2] ?? named[3]).slice(0, 3)) + 1;
    const y = m < today.m - 6 ? today.y + 1 : today.y;
    return { y, m, d };
  }
  // A date with its year (a day and month alone, as in "24/7", is not taken for one).
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/.exec(lower);
  if (slash) return { y: Number(slash[3]), m: Number(slash[2]), d: Number(slash[1]) };
  const weekday = WEEKDAYS.findIndex((w) => new RegExp(`\\b(?:on |this |next )?${w.label.toLowerCase()}\\b`).test(lower));
  if (weekday >= 0) return addDays(today, ((weekday - today.weekday + 7) % 7) || 7);
  return null;
}

/**
 * When a reply says it will be done: "ETA 14:30", "by 3 pm", "in 40 minutes", "tomorrow morning", "on 3 Dec at 09:00"
 * (in the organisation's time zone). A time already past today is tomorrow's; a day without a time is its `endOfDay`.
 * ISO, or null.
 */
export function etaIn(text, { now = Date.now(), timeZone = zoneOf(), endOfDay = 17 * 60 } = {}) {
  const s = String(text ?? "");
  const rel = RELATIVE.exec(s);
  if (rel) {
    const n = /^\d/.test(rel[1]) ? Number(rel[1]) : /half/i.test(rel[1]) ? 0.5 : 1;
    const minutes = /^h/i.test(rel[2]) ? n * 60 : n;
    if (minutes > 0 && minutes <= 14 * 24 * 60) return new Date(now + minutes * MINUTE).toISOString();
  }
  const day = dayOf(s, now, timeZone);
  let clock = clockOf(s);
  if (clock == null) {
    const part = /\b(morning|noon|afternoon|evening|tonight|night)\b/i.exec(s);
    if (part && day) clock = DAY_PART[part[1].toLowerCase()];
    else if (/\btonight\b/i.test(s)) clock = DAY_PART.tonight;
  }
  if (clock == null && !day) return null;
  const local = day ?? localParts(now, timeZone);
  let at = zonedTime(local.y, local.m, local.d, clock ?? endOfDay, timeZone);
  if (!day && at < now - 30 * MINUTE) {
    const next = addDays(local, 1);
    at = zonedTime(next.y, next.m, next.d, clock, timeZone);
  }
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

/** The reply's own words without the quoted email under it, greetings, sign-offs and the reference. */
export function noteOf(text, max = 200) {
  const own = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (/^\s*(>|-{2,}\s*original message|on .{4,160} wrote:|from:\s)/i.test(line)) break;
    own.push(line);
  }
  const words = clip(
    own
      .join(" ")
      .replace(/\bref(?:erence)?\b[\s.:#-]*[A-Za-z0-9]{6}\b[:.,;-]?/gi, " ")
      .replace(/^\s*(?:hi|hello|dear|good (?:morning|afternoon|evening))\b[^,.!]{0,40}[,.!]?\s*/i, ""),
    2000,
  );
  const signed = words.replace(/\s*(?:many thanks|thanks|thank you|best regards|kind regards|regards|br|cheers)[,.!]?\s*[\p{L}.' -]{0,60}$/iu, "");
  return clip(signed.length >= 3 ? signed : words, max);
}

/**
 * What a reply says, by rules: { status: "done" | "in-progress" | "blocked" | null, eta, declined, sure }. `sure` is
 * false when the words say nothing plain or pull both ways (done and held up): then the AI reads it.
 */
export function extractFields(text, { now = Date.now(), timeZone = zoneOf(), endOfDay = 17 * 60 } = {}) {
  const s = String(text ?? "");
  const eta = etaIn(s, { now, timeZone, endOfDay });
  if (DECLINE.test(s) && !NEGATED.test(s.slice(0, Math.max(0, s.search(DECLINE))).slice(-24))) return { status: "blocked", eta, declined: true, sure: true };
  const done = found(s, DONE);
  const blocked = found(s, BLOCKED);
  const progress = found(s, PROGRESS);
  if (done && blocked) return { status: null, eta, declined: false, sure: false };
  if (blocked) return { status: "blocked", eta, declined: false, sure: true };
  if (done) return { status: "done", eta: null, declined: false, sure: true };
  if (progress || eta) return { status: "in-progress", eta, declined: false, sure: true };
  return { status: null, eta: null, declined: false, sure: false };
}

/** Whether a message from a party's own address or number reads as a reply to a request (not new business). */
export function plausibleReply({ subject = "", text = "" } = {}) {
  if (/^\s*(?:re|aw|sv|vs|antw|r)\s*(?:\[\d+\])?\s*:/i.test(subject)) return true;
  const f = extractFields(`${subject}\n${text}`);
  return Boolean(f.status || f.eta || f.declined);
}

/** The AI's reading of a reply the rules could not tell: { status, eta, note } or null (workload "cases"). */
export async function aiFields({ what, dueAt, text, now = Date.now(), timeZone = zoneOf() }) {
  const local = new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "full", timeStyle: "short" }).format(new Date(now));
  const out = await chatJson(
    [
      {
        role: "system",
        content: `A customer, partner or supplier answered a request from ${config.hotel.name}. Read their reply and return JSON only: {"status": "done" | "in-progress" | "blocked", "eta": when they say it will be done, as ISO 8601 with its UTC offset, or null, "note": what matters in their words, at most 140 characters}. done: what was asked is finished. in-progress: they are on it or acknowledge it. blocked: they cannot do it, or something stops them. Times are in ${timeZone} unless they say otherwise; it is now ${local}.`,
      },
      { role: "user", content: JSON.stringify({ asked: clip(what, 300), due: dueAt ?? null, reply: clip(text, 1500) }) },
    ],
    { maxTokens: 300, timeoutMs: 20_000, workload: "cases" },
  );
  const status = ["done", "in-progress", "blocked"].includes(out?.status) ? out.status : null;
  const eta = Number.isFinite(Date.parse(out?.eta ?? "")) ? new Date(Date.parse(out.eta)).toISOString() : null;
  return status ? { status, eta, note: clip(out?.note, 200) || null } : null;
}

/**
 * A reply read: { status, eta, note, declined, by: "rules" | "ai" }. Rules first; the AI when they are unsure; a reply
 * nobody can read is taken as "in progress" (they answered, and did not say it is done).
 */
export async function readReply({ text, what = "", dueAt = null, now = Date.now(), timeZone = zoneOf(), endOfDay = 17 * 60, ai = true }) {
  const rules = extractFields(text, { now, timeZone, endOfDay });
  const note = noteOf(text) || null;
  if (rules.sure) return { status: rules.status, eta: rules.eta, note, declined: rules.declined, by: "rules" };
  if (ai) {
    try {
      const read = await aiFields({ what, dueAt, text, now, timeZone });
      if (read) return { status: read.status, eta: read.eta ?? rules.eta, note: read.note ?? note, declined: false, by: "ai" };
    } catch {
      // The AI is off, paused or busy: the rules' reading stands.
    }
  }
  return { status: rules.status ?? "in-progress", eta: rules.eta, note, declined: false, by: "rules" };
}
