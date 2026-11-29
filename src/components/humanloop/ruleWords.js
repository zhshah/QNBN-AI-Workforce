// Human in the loop › Escalation rules in plain words: the one-sentence summary at the top of a rule, each step's line on
// its timeline, what keeps a step from reaching its person (and the fix), what stops a rule from being saved, and whose
// Microsoft Entra ID photo the cards ask for. Pure functions of a rule's draft and the page's data (GET /api/human-loop),
// so the tests read them without a browser.

export const ROLE_ORDER = ["owner", "backup", "manager"];
export const ROLE_WORDS = { owner: "first responder", backup: "backup", manager: "manager" };
export const ROLE_HINT = {
  owner: "Alerted first: usually whoever is on duty",
  backup: "Alerted when the first responder hasn't taken it",
  manager: "The last step, when nobody else has taken it",
};
export const CHANNEL_KEYS = ["teams", "email", "sms", "whatsapp", "call"];
export const APPROVER = "approver";
export const MAX_STEPS = 6;
export const MAX_MINUTES = 1440;

const WHEN = { email: "When an email needs a person", approval: "When an approval needs a person", mission: "When a mission needs a person" };
const CHANNEL_WORDS = { teams: "Teams", email: "email", sms: "SMS", whatsapp: "WhatsApp", call: "a phone call" };
const OFF_WORDS = { teams: "Teams", email: "email", sms: "SMS", whatsapp: "WhatsApp", call: "phone calls" };
const MOBILE = new Set(["sms", "whatsapp", "call"]);
const TITLE = /^(eng|dr|mr|mrs|ms)\.?\s+/i;
const NAME = /^\p{Lu}[\p{L}'’.-]*( [\p{L}][\p{L}'’.-]*){1,4}$/u;

const capital = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);

/** "a", "a and b", "a, b and c". */
export const listWords = (items) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Channels as a sentence says them: "Teams, email and a phone call". */
export const channelWords = (keys) => listWords(keys.map((k) => CHANNEL_WORDS[k] ?? k));

/** "10 min", "1 h", "1 h 30 min". */
export function minutesWords(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

/** Whether a wait is what the server takes: a whole number of minutes from 0 to MAX_MINUTES. */
export const whole = (value) => String(value ?? "").trim() !== "" && Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= MAX_MINUTES;

/** When each step runs, in minutes after the item starts waiting (each step waits after the one before it). */
export function startsAt(steps) {
  let total = 0;
  return steps.map((s) => (total += whole(s.after) ? Number(s.after) : 0));
}

/** The editable copy of a saved rule: the people's references, the steps, the repeat and the reminder. */
export const draftOf = (rule) => ({
  enabled: rule.enabled,
  people: Object.fromEntries(ROLE_ORDER.map((role) => [role, rule.people?.[role]?.ref ?? ""])),
  steps: rule.steps.map((s) => ({ after: s.after, to: s.to, channels: CHANNEL_KEYS.filter((k) => s.channels.includes(k)) })),
  repeat: rule.repeat,
  remind: rule.remind,
});

const plain = (d) => {
  const n = (v) => (whole(v) ? String(Number(v)) : String(v ?? "").trim());
  return JSON.stringify([d.enabled, ROLE_ORDER.map((r) => d.people[r] ?? ""), d.steps.map((s) => [n(s.after), s.to, [...s.channels].sort()]), n(d.repeat), n(d.remind)]);
};

/** Whether a draft differs from the saved rule. */
export const isDirty = (draft, saved) => plain(draft) !== plain(saved);

/**
 * A person a rule names: from the page's people (with the channels that reach them), else someone just picked from a
 * search (`ctx.extra`), else the saved rule's name for them. The designated approver stands for whoever Access management
 * names for that kind of approval.
 */
export function personFor(ref, ctx = {}) {
  if (!ref) return null;
  if (ref === APPROVER) return { ref, approver: true, name: "The designated approver", role: "Access management › Approvers" };
  const known = (ctx.people ?? []).find((p) => p.ref === ref) ?? ctx.extra?.[ref];
  if (known) return known;
  const saved = (ctx.saved ?? []).find((p) => p?.ref === ref);
  return { ref, name: saved?.name ?? "Someone not in the directory now", role: saved?.role ?? null, unknown: true };
}

const firstOf = (p) => {
  const name = String(p.name ?? "").replace(TITLE, "").trim();
  const first = name.split(" ")[0];
  return NAME.test(name) && !/^\p{Lu}{2,}$/u.test(first) ? first : String(p.name ?? "");
};

/** The names a rule's sentences use: each chosen person's first name, or their full name when two share it. */
export function namesOf(draft, ctx = {}) {
  const chosen = ROLE_ORDER.map((role) => personFor(draft.people[role], ctx)).filter((p) => p && !p.approver);
  const refs = new Map();
  for (const p of chosen) {
    const key = firstOf(p).toLowerCase();
    refs.set(key, new Set([...(refs.get(key) ?? []), p.ref]));
  }
  return Object.fromEntries(chosen.map((p) => [p.ref, refs.get(firstOf(p).toLowerCase()).size > 1 ? p.name : firstOf(p)]));
}

function who(role, draft, ctx, names) {
  const p = personFor(draft.people[role], ctx);
  if (!p) return { text: `the ${ROLE_WORDS[role]} (not chosen yet)`, short: `the ${ROLE_WORDS[role]}`, p };
  if (p.approver) return { text: "the designated approver", short: "the designated approver", p };
  const short = names[p.ref] ?? p.name;
  return { text: `${short} (${ROLE_WORDS[role]})`, short, p };
}

// A step that alerts someone an earlier step already alerted reminds them.
const remindsAt = (draft, i) => {
  const ref = draft.people[draft.steps[i].to];
  return Boolean(ref) && draft.steps.slice(0, i).some((s) => draft.people[s.to] === ref);
};

const offIn = (keys, ctx) => keys.filter((key) => (ctx.channels ?? []).find((c) => c.key === key)?.on === false);

function howWords(step, ctx) {
  if (!step.channels.length) return "on no channel yet";
  const off = offIn(step.channels, ctx);
  const by = `by ${channelWords(step.channels)}`;
  return off.length ? `${by} (${listWords(off.map((k) => OFF_WORDS[k]))} off in Channels)` : by;
}

/** A step on the timeline: when it runs, on what condition, who it alerts (or reminds) and how. */
export function stepLine(i, draft, ctx = {}) {
  const s = draft.steps[i];
  const at = startsAt(draft.steps)[i];
  const w = who(s.to, draft, ctx, namesOf(draft, ctx));
  const reminder = remindsAt(draft, i);
  return { when: at === 0 ? "At once" : `After ${minutesWords(at)}`, condition: i === 0 ? null : "if nobody has taken it", action: `${reminder ? "Remind" : "Alert"} ${w.text}`, how: howWords(s, ctx), reminder };
}

/** The rule in one sentence, as it stands in the draft. */
export function summary(rule, draft, ctx = {}) {
  const lead = WHEN[rule.kind] ?? `When it waits for a person (${rule.label})`;
  if (!draft.enabled) return `${lead}, nobody is alerted: this rule is off, so it only waits in the queue.`;
  if (!draft.steps.length) return `${lead}, nobody is alerted yet: add a step.`;
  const names = namesOf(draft, ctx);
  const at = startsAt(draft.steps);
  const clauses = draft.steps.map((s, i) => {
    const w = who(s.to, draft, ctx, names);
    const reminder = remindsAt(draft, i);
    return `${reminder ? w.short : w.text} is ${reminder ? "reminded" : "alerted"} ${at[i] === 0 ? "at once" : `after ${minutesWords(at[i])}`} ${howWords(s, ctx)}`;
  });
  const [first, ...rest] = clauses;
  let text = `${lead}, ${first}`;
  if (rest.length) text += `; if nobody takes it, ${rest.join(", then ")}`;
  const repeat = whole(draft.repeat) ? Number(draft.repeat) : 0;
  const remind = whole(draft.remind) ? Number(draft.remind) : 0;
  if (repeat) text += `; ${draft.steps.length > 1 ? "the last step" : "the alert"} repeats every ${minutesWords(repeat)} until someone takes it`;
  if (remind) text += `${repeat ? ", and" : ";"} whoever takes it is reminded after ${minutesWords(remind)} if it is still open`;
  return `${text}.`;
}

/** The channels the steps for a role use, in the channels' order. */
export const channelsFor = (role, draft) => CHANNEL_KEYS.filter((k) => draft.steps.some((s) => s.to === role && s.channels.includes(k)));

/** The steps (1, 2…) that alert a role. */
export const stepsFor = (role, draft) => draft.steps.flatMap((s, i) => (s.to === role ? [i + 1] : []));

/** What keeps the channels from reaching a person: no Teams app, no email address, no mobile number (with its fix). */
export function reachNotes(p, channels) {
  if (!p || p.approver || p.unknown) return [];
  const notes = [];
  if (channels.includes("teams") && !p.teams) notes.push({ tone: "warn", text: `${p.name} doesn't have the Teams app yet, so the Teams card won't reach them` });
  if (channels.includes("email") && !p.email) notes.push({ tone: "warn", text: `${p.name} has no email address, so the alert email won't reach them` });
  const mobile = channels.filter((c) => MOBILE.has(c) && !(c === "call" ? p.call : p.phone));
  if (mobile.length) notes.push({ tone: "warn", fix: "phone", text: p.phone ? `${p.name}'s number isn't kept with a contact yet, so ${channelWords(mobile)} won't reach them` : `${p.name} has no mobile number, so ${channelWords(mobile)} won't reach them` });
  return notes;
}

/** What to look at on a step: what stops the rule from being saved ("bad"), and what won't reach its person ("warn"). */
export function stepNotes(i, draft, ctx = {}) {
  const s = draft.steps[i];
  const ref = draft.people[s.to];
  const notes = [];
  if (!whole(s.after)) notes.push({ tone: "bad", text: `The wait is a whole number of minutes from 0 to ${MAX_MINUTES}` });
  if (!ref) notes.push({ tone: "bad", text: `Nobody is chosen as ${ROLE_WORDS[s.to]} yet: choose someone under Who, or alert someone else at this step` });
  if (!s.channels.length) notes.push({ tone: "bad", text: "Choose at least one channel" });
  const off = offIn(s.channels, ctx);
  if (off.length) {
    const many = off.length > 1 || off[0] === "call";
    notes.push({ tone: "warn", text: `${capital(listWords(off.map((k) => OFF_WORDS[k])))} ${many ? "are" : "is"} switched off on the Channels page: this step skips ${many ? "them" : "it"}` });
  }
  return [
    ...notes,
    ...reachNotes(
      personFor(ref, ctx),
      s.channels.filter((c) => !off.includes(c)),
    ),
  ];
}

/** What stops a draft from being saved (the server refuses the same). */
export function problems(draft) {
  const out = [];
  if (!draft.steps.length) out.push("Add at least one step");
  if (draft.steps.length > MAX_STEPS) out.push(`At most ${MAX_STEPS} steps`);
  draft.steps.forEach((s, i) => {
    if (!whole(s.after)) out.push(`Step ${i + 1}: the wait is a whole number of minutes from 0 to ${MAX_MINUTES}`);
    if (!draft.people[s.to]) out.push(`Step ${i + 1}: choose the ${ROLE_WORDS[s.to]} first`);
    if (!s.channels.length) out.push(`Step ${i + 1}: choose at least one channel`);
  });
  if (!whole(draft.repeat)) out.push(`Repeat the last step: a whole number of minutes from 0 (never) to ${MAX_MINUTES}`);
  if (!whole(draft.remind)) out.push(`Remind whoever took it: a whole number of minutes from 0 (never) to ${MAX_MINUTES}`);
  return out;
}

/**
 * Another rule's saved people for this rule. The designated approver stays with approvals: copied to another kind of
 * rule, that role keeps its person (`kept`).
 */
export function peopleFrom(source, kind) {
  const people = {};
  const kept = [];
  for (const role of ROLE_ORDER) {
    const ref = source.people?.[role]?.ref ?? "";
    if (ref === APPROVER && kind !== "approval") kept.push(role);
    else people[role] = ref;
  }
  return { people, kept };
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Where a colleague's Microsoft Entra ID photo is (GET /api/people/<object ID>/photo): for "user:<object ID>" or an
 * object ID itself; null for anyone else (a contact, the designated approver), so nothing is asked for them.
 */
export function photoOf(ref) {
  const text = String(ref ?? "");
  const id = text.startsWith("user:") ? text.slice(5) : text;
  return GUID.test(id) ? `/api/people/${id.toLowerCase()}/photo` : null;
}

/** The people Access management › Approvers names (GET /api/approvers), each once with the kinds of approval they decide. */
export function nomineesOf(view) {
  const byId = new Map();
  for (const type of view?.types ?? []) {
    for (const p of type.people ?? []) {
      if (!p?.id || p.inDirectory === false || p.enabled === false) continue;
      const entry = byId.get(p.id) ?? { ref: p.id, name: p.name, kinds: [] };
      entry.kinds.push(type.label);
      byId.set(p.id, entry);
    }
  }
  return [...byId.values()];
}
