// The NOC's shifts and on-call (Telecommunications edition): four crews on 12-hour shifts, day from 07:00 and night from
// 19:00 in the organisation's time zone (Admin › Organisation), on a rotation of two days, two nights and four days off.
// Each crew has its duty NOC manager, its engineers and leads; those marked on call are who the alert centre's escalation
// reaches first. A Global Administrator saves the crews and the pattern; a NOC manager swaps a crew for one shift (an
// override, with the reason). Until a rota is saved, the crews and duty managers are the ones the shift handover uses
// (server/noc/handover.js). Kept in NOC_SHIFTS_FILE (default data/noc-shifts.json).
import { EventEmitter } from "node:events";
import { config } from "../config.js";
import { auditLog } from "../audit-log.js";
import { readJson, writeQueue } from "../store.js";
import { nocFile } from "./files.js";
import { DUTY_MANAGERS, ROTA_ANCHOR } from "./handover.js";

const FILE = () => process.env.NOC_SHIFTS_FILE || nocFile("shifts");
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const ROLES = ["engineer", "lead", "duty-manager"];
export const ROLE_LABEL = { engineer: "Engineer", lead: "Shift lead", "duty-manager": "Duty NOC manager" };
const SLOTS = ["day", "night"];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CREW_ID = /^[A-Za-z0-9_-]{1,12}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/;
const MAX_CREWS = 8;
const MAX_MEMBERS = 40;
const SCHEDULE_DAYS = 14;

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const fail = (status, message, errors = null) => Object.assign(new Error(message), { status, ...(errors ? { errors } : {}) });
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const pad = (n) => String(n).padStart(2, "0");
const mod = (n, m) => ((n % m) + m) % m;
const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};

/** A phone number in E.164 form (+974…), or null. */
export function e164(value) {
  let text = String(value ?? "").replace(/[\s().-]/g, "");
  if (text.startsWith("00")) text = `+${text.slice(2)}`;
  return /^\+[1-9]\d{6,14}$/.test(text) ? text : null;
}
/** A number as the console shows it to people who don't edit the rota: its country code and last four digits. */
export const maskPhone = (n) => (n ? `${n.slice(0, 4)} •••• ${n.slice(-4)}` : null);

// ---------- the organisation's time zone ----------
const formatters = new Map();
/** The organisation's time zone (Admin › Organisation), Asia/Qatar when it is not one this runtime knows. */
export function timeZone() {
  const zone = config.hotel?.timeZone || "Asia/Qatar";
  if (!formatters.has(zone)) {
    try {
      formatters.set(zone, new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    } catch {
      return "Asia/Qatar";
    }
  }
  return zone;
}
function partsAt(ms, zone) {
  if (!formatters.has(zone)) timeZone();
  const f = formatters.get(zone) ?? formatters.get("Asia/Qatar") ?? new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Qatar", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const out = {};
  for (const p of f.formatToParts(new Date(ms))) if (p.type !== "literal") out[p.type] = Number(p.value);
  if (out.hour === 24) out.hour = 0;
  return out;
}
/** How far the zone's wall clock is ahead of UTC at a moment (ms). */
export function zoneOffset(ms, zone = timeZone()) {
  const p = partsAt(ms, zone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}
/** The date (YYYY-MM-DD) of a moment in the zone. */
export function zoneDay(ms, zone = timeZone()) {
  const p = partsAt(ms, zone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}
/** Minutes after midnight of a moment in the zone. */
export function zoneMinutes(ms, zone = timeZone()) {
  const p = partsAt(ms, zone);
  return p.hour * 60 + p.minute;
}
/** The moment a date's wall-clock time (minutes after midnight) happens in the zone. */
export function zoneTime(day, minutes, zone = timeZone()) {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d) + minutes * MIN;
  let t = wall - zoneOffset(wall, zone);
  const again = wall - zoneOffset(t, zone);
  if (again !== t) t = again;
  return t;
}
export const addDays = (day, n) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const daysBetween = (a, b) => {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY);
};
/** "Fri 27 Nov" for a date. */
export const dayLabel = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
/** "14:05" for a moment in the zone. */
export const clockOf = (ms, zone = timeZone()) => {
  const p = partsAt(ms, zone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
};

// ---------- the default rota: the shift handover's crews and duty managers ----------
// Each crew's on-call engineer first; crews A and B are on call through the edition's field engineers' contact entries.
const DEFAULT_ENGINEERS = {
  A: [
    { id: "contact:c_duty_engineer", name: "Khalid Al-Marri", role: "engineer", onCall: true },
    { id: "noc-a-2", name: "Hamad Saleh", role: "lead" },
  ],
  B: [
    { id: "contact:c_standby_engineer", name: "Anil Kumar", role: "engineer", onCall: true },
    { id: "noc-b-2", name: "Joseph Mathew", role: "lead" },
  ],
  C: [
    { id: "noc-c-1", name: "Omar Al-Malki", role: "engineer", onCall: true },
    { id: "noc-c-2", name: "Priya Raman", role: "lead" },
  ],
  D: [
    { id: "noc-d-1", name: "Tamer Hassan", role: "engineer", onCall: true },
    { id: "noc-d-2", name: "Fatima Al-Shammari", role: "lead" },
  ],
};
function defaultRota() {
  const crews = DUTY_MANAGERS.map((m) => ({
    id: m.crew,
    name: `Crew ${m.crew}`,
    members: [{ id: m.key === "c_noc_manager" ? "contact:c_noc_manager" : m.key, name: m.name, upn: m.upn ?? null, role: "duty-manager", phone: null, onCall: true }, ...(DEFAULT_ENGINEERS[m.crew] ?? []).map((e) => ({ upn: null, phone: null, onCall: false, ...e }))],
  }));
  return { crews, pattern: { dayStart: "07:00", nightStart: "19:00", rotation: crews.map((c) => c.id), anchorDate: ROTA_ANCHOR } };
}

// ---------- checking what an administrator saves ----------
function checkMember(m, where, errors) {
  if (!m || typeof m !== "object" || Array.isArray(m)) {
    errors.push(`${where}: not a person`);
    return null;
  }
  const name = clip(m.name, 80);
  if (!name) errors.push(`${where}: a name`);
  const role = ROLES.includes(m.role) ? m.role : null;
  if (!role) errors.push(`${where}: role is engineer, lead or duty-manager`);
  const upn = clip(m.upn, 200) || null;
  if (upn && !EMAIL.test(upn)) errors.push(`${where}: the account (UPN) is not an email address`);
  const raw = clip(m.phone, 30);
  const phone = raw && !raw.includes("•") ? e164(raw) : null;
  if (raw && !raw.includes("•") && !phone) errors.push(`${where}: the phone is not a number in international form (+974…)`);
  const id = clip(m.id, 120) || `member-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`;
  return { id, name, upn, role: role ?? "engineer", phone, onCall: m.onCall === true, masked: Boolean(raw && raw.includes("•")) };
}

function checkRota(input, previous) {
  const errors = [];
  const b = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const crewsIn = Array.isArray(b.crews) ? b.crews : null;
  if (!crewsIn?.length) errors.push("Crews: at least one");
  else if (crewsIn.length > MAX_CREWS) errors.push(`Crews: at most ${MAX_CREWS}`);
  const known = new Map((previous?.crews ?? []).flatMap((c) => c.members.map((m) => [m.id, m])));
  const crews = (crewsIn ?? []).slice(0, MAX_CREWS).map((c, i) => {
    const where = `Crew ${i + 1}`;
    const id = clip(c?.id, 12);
    if (!CREW_ID.test(id)) errors.push(`${where}: an ID of 1 to 12 letters, digits, - or _`);
    const name = clip(c?.name, 60) || `Crew ${id}`;
    const list = Array.isArray(c?.members) ? c.members : [];
    if (list.length > MAX_MEMBERS) errors.push(`${where}: at most ${MAX_MEMBERS} people`);
    const members = list
      .slice(0, MAX_MEMBERS)
      .map((m, j) => checkMember(m, `${name}, person ${j + 1}`, errors))
      .filter(Boolean)
      // A number shown masked comes back as it was saved.
      .map(({ masked, ...m }) => (masked && !m.phone ? { ...m, phone: known.get(m.id)?.phone ?? null } : m));
    const ids = members.map((m) => m.id);
    const twice = ids.find((x, k) => ids.indexOf(x) !== k);
    if (twice) errors.push(`${name}: “${twice}” is listed twice`);
    return { id, name, members };
  });
  const crewIds = crews.map((c) => c.id);
  const dup = crewIds.find((x, k) => crewIds.indexOf(x) !== k);
  if (dup) errors.push(`Crew “${dup}” is listed twice`);
  const p = b.pattern && typeof b.pattern === "object" ? b.pattern : {};
  const pattern = {
    dayStart: HHMM.test(p.dayStart ?? "") ? p.dayStart : null,
    nightStart: HHMM.test(p.nightStart ?? "") ? p.nightStart : null,
    rotation: Array.isArray(p.rotation) ? p.rotation.map((x) => clip(x, 12)).filter(Boolean) : [],
    anchorDate: DATE.test(p.anchorDate ?? "") && !Number.isNaN(Date.parse(`${p.anchorDate}T00:00:00Z`)) ? p.anchorDate : null,
  };
  if (!pattern.dayStart) errors.push("Day shift starts: a time such as 07:00");
  if (!pattern.nightStart) errors.push("Night shift starts: a time such as 19:00");
  if (pattern.dayStart && pattern.nightStart && toMinutes(pattern.dayStart) >= toMinutes(pattern.nightStart)) errors.push("The day shift starts before the night shift");
  if (!pattern.rotation.length) errors.push("Rotation: the crews in the order they work");
  if (pattern.rotation.length > MAX_CREWS) errors.push(`Rotation: at most ${MAX_CREWS} crews`);
  const unknown = pattern.rotation.filter((x) => !crewIds.includes(x));
  if (unknown.length) errors.push(`Rotation: ${unknown.slice(0, 3).join(", ")} ${unknown.length === 1 ? "is not a crew" : "are not crews"}`);
  if (new Set(pattern.rotation).size !== pattern.rotation.length) errors.push("Rotation: each crew once");
  if (!pattern.anchorDate) errors.push("Rotation starts on: a date (YYYY-MM-DD), the first day shift of the first crew");
  if (errors.length) throw fail(400, errors.join(" · "), errors);
  return { crews, pattern };
}

class Shifts extends EventEmitter {
  #data = { version: 1, rota: null, overrides: [], updatedAt: null, updatedBy: null };
  #write = null;
  #loaded = null;

  /** Reads the saved rota and overrides (once). */
  load() {
    this.#loaded ??= (async () => {
      const data = await readJson(FILE()).catch(() => null);
      if (data?.version === 1) this.#data = { version: 1, rota: data.rota ?? null, overrides: Array.isArray(data.overrides) ? data.overrides : [], updatedAt: data.updatedAt ?? null, updatedBy: data.updatedBy ?? null };
    })();
    return this.#loaded;
  }

  #save() {
    this.#write ??= writeQueue(FILE(), "noc-shifts");
    return this.#write(JSON.stringify(this.#data, null, 1));
  }

  /** The tests: back to the default rota, no overrides. */
  async reset() {
    this.#data = { version: 1, rota: null, overrides: [], updatedAt: null, updatedBy: null };
    await this.#save();
    this.emit("change");
  }

  /** The rota in use: the saved one, else the default (the shift handover's crews and duty managers). */
  rota() {
    return this.#data.rota ?? defaultRota();
  }

  crews() {
    return this.rota().crews;
  }

  crew(id) {
    return this.crews().find((c) => c.id === id) ?? null;
  }

  /** A person on the rota by their ID (or account): { ...member, crew }. */
  member(ref) {
    const key = String(ref ?? "").trim().toLowerCase();
    if (!key) return null;
    for (const c of this.crews()) {
      const m = c.members.find((x) => x.id.toLowerCase() === key || (x.upn && x.upn.toLowerCase() === key));
      if (m) return { ...m, crew: { id: c.id, name: c.name } };
    }
    return null;
  }

  /** The crew that works a date's day or night shift: an override for that shift, else the rotation. */
  crewOn(day, slot) {
    const rota = this.rota();
    const o = this.#data.overrides.find((x) => x.date === day && x.slot === slot);
    const swapped = o ? rota.crews.find((c) => c.id === o.crewId) : null;
    if (swapped) return { crew: swapped, override: o };
    const { rotation, anchorDate } = rota.pattern;
    const n = rotation.length;
    const block = Math.floor(mod(daysBetween(anchorDate, day), 2 * n) / 2);
    const id = slot === "day" ? rotation[block % n] : rotation[(block + n - 1) % n];
    return { crew: rota.crews.find((c) => c.id === id) ?? rota.crews[0], override: null };
  }

  /** The shift a moment falls in, with its crew, duty manager and who is on call. */
  shiftAt(t = Date.now()) {
    const { dayStart, nightStart } = this.rota().pattern;
    const [ds, ns] = [toMinutes(dayStart), toMinutes(nightStart)];
    const today = zoneDay(t);
    const m = zoneMinutes(t);
    const [date, slot] = m >= ds && m < ns ? [today, "day"] : m >= ns ? [today, "night"] : [addDays(today, -1), "night"];
    const start = zoneTime(date, slot === "day" ? ds : ns);
    const end = slot === "day" ? zoneTime(date, ns) : zoneTime(addDays(date, 1), ds);
    return this.#shift(date, slot, start, end);
  }

  /** The shift after the one a moment falls in. */
  nextShift(t = Date.now()) {
    return this.shiftAt(Date.parse(this.shiftAt(t).endsAt) + 1000);
  }

  #shift(date, slot, start, end) {
    const { crew, override } = this.crewOn(date, slot);
    const members = crew.members.map((m) => ({ ...m }));
    const dm = members.find((m) => m.role === "duty-manager") ?? null;
    const onCall = [...(dm ? [dm] : []), ...members.filter((m) => m.onCall && m !== dm)].map((m) => ({ role: m.role, id: m.id, name: m.name, upn: m.upn ?? null }));
    return {
      crew: { id: crew.id, name: crew.name },
      slot,
      date,
      label: `${slot === "day" ? "Day" : "Night"} shift · ${dayLabel(date)}`,
      startsAt: iso(start),
      endsAt: iso(end),
      window: `${clockOf(start)}–${clockOf(end)}`,
      dutyManager: dm ? { id: dm.id, name: dm.name } : null,
      onCall,
      members,
      overridden: Boolean(override),
      ...(override ? { override: { reason: override.reason, by: override.by ?? null, at: override.at ?? null } } : {}),
    };
  }

  /** The on-call people of a moment's shift, by role: `role` engineer, lead or duty-manager (null: everyone on call). */
  onCallAt(t = Date.now(), role = null) {
    const s = this.shiftAt(t);
    const list = s.members.filter((m) => (m.onCall || m.role === "duty-manager") && (!role || m.role === role));
    return list.map((m) => ({ ...m, crew: s.crew }));
  }

  /** What an alert is stamped with: the crew and duty manager on shift when it was raised. */
  stampAt(t = Date.now()) {
    try {
      const s = this.shiftAt(t);
      return { crew: s.crew.name, crewId: s.crew.id, slot: s.slot, dutyManager: s.dutyManager?.name ?? null };
    } catch {
      return null;
    }
  }

  /** The summary's "on call now": the crew, the duty manager and the on-call engineers' names. */
  onCallSummary(t = Date.now()) {
    const s = this.shiftAt(t);
    return { crew: s.crew.name, crewId: s.crew.id, slot: s.slot, dutyManager: s.dutyManager?.name ?? null, engineers: s.members.filter((m) => m.onCall && m.role !== "duty-manager").map((m) => m.name), endsAt: s.endsAt };
  }

  /** The console's view: now and next, the crews, the next 14 days, the pattern and the time zone. `phones`: unmasked. */
  view({ now = Date.now(), phones = false } = {}) {
    const rota = this.rota();
    const today = zoneDay(now);
    const showMember = (m) => ({ id: m.id, name: m.name, upn: m.upn ?? null, role: m.role, ...(m.phone ? { phone: phones ? m.phone : maskPhone(m.phone), hasPhone: true } : {}), onCall: Boolean(m.onCall) });
    const showShift = (s) => ({ ...s, members: s.members.map(showMember) });
    const schedule = Array.from({ length: SCHEDULE_DAYS }, (_, i) => {
      const date = addDays(today, i);
      const day = this.crewOn(date, "day");
      const night = this.crewOn(date, "night");
      return {
        date,
        label: dayLabel(date),
        day: day.crew.id,
        night: night.crew.id,
        dayName: day.crew.name,
        nightName: night.crew.name,
        ...(day.override || night.override ? { overridden: true, overrides: Object.fromEntries([day.override && ["day", { crewId: day.override.crewId, reason: day.override.reason, by: day.override.by ?? null }], night.override && ["night", { crewId: night.override.crewId, reason: night.override.reason, by: night.override.by ?? null }]].filter(Boolean)) } : {}),
      };
    });
    return {
      now: showShift(this.shiftAt(now)),
      next: showShift(this.nextShift(now)),
      crews: rota.crews.map((c) => ({ id: c.id, name: c.name, members: c.members.map(showMember) })),
      schedule,
      pattern: { ...rota.pattern },
      timeZone: timeZone(),
      roles: ROLES.map((id) => ({ id, label: ROLE_LABEL[id] })),
      overrides: this.#data.overrides.filter((o) => o.date >= addDays(today, -1)).map((o) => ({ ...o })),
      source: this.#data.rota ? "saved" : "default",
      updatedAt: this.#data.updatedAt,
      updatedBy: this.#data.updatedBy,
    };
  }

  /** A Global Administrator saves the crews and the pattern (the overrides of crews that remain are kept). */
  async setRota(input, identity = null, { now = Date.now() } = {}) {
    await this.load();
    const before = this.rota();
    const rota = checkRota(input, before);
    const ids = new Set(rota.crews.map((c) => c.id));
    this.#data.rota = rota;
    this.#data.overrides = this.#data.overrides.filter((o) => ids.has(o.crewId));
    this.#data.updatedAt = iso(now);
    this.#data.updatedBy = identity?.name ?? null;
    await this.#save();
    const people = rota.crews.reduce((n, c) => n + c.members.length, 0);
    auditLog.record({
      category: "admin",
      action: "Changed the NOC rota",
      actor: identity ?? undefined,
      target: "NOC › Shifts & on-call",
      detail: `${rota.crews.length} crews, ${people} people · day from ${rota.pattern.dayStart}, night from ${rota.pattern.nightStart} · rotation ${rota.pattern.rotation.join(", ")} from ${rota.pattern.anchorDate}`,
      source: "noc-shifts",
      data: { crews: rota.crews.map((c) => ({ id: c.id, people: c.members.length, onCall: c.members.filter((m) => m.onCall).length })) },
    });
    this.emit("change");
    return this.view({ now, phones: true });
  }

  /** A swap for one shift: another crew works a date's day or night (the rotation's own crew clears the swap). */
  async override(input, identity = null, { now = Date.now() } = {}) {
    await this.load();
    const b = input && typeof input === "object" ? input : {};
    const date = String(b.date ?? "");
    const slot = String(b.slot ?? "");
    const crewId = clip(b.crewId, 12);
    const reason = clip(b.reason, 200);
    const today = zoneDay(now);
    const errors = [];
    if (!DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) errors.push("Date: YYYY-MM-DD");
    else if (date < addDays(today, -1) || date > addDays(today, 90)) errors.push("Date: from yesterday to 90 days ahead");
    if (!SLOTS.includes(slot)) errors.push("Shift: day or night");
    const crew = this.crew(crewId);
    if (!crew) errors.push("Crew: one of the rota's crews");
    if (!reason) errors.push("Reason: why the crews swap");
    if (errors.length) throw fail(400, errors.join(" · "), errors);
    this.#data.overrides = this.#data.overrides.filter((o) => !(o.date === date && o.slot === slot) && o.date >= addDays(today, -30));
    const planned = this.crewOn(date, slot).crew;
    const back = planned.id === crew.id;
    if (!back) this.#data.overrides.push({ date, slot, crewId: crew.id, reason, by: identity?.name ?? null, at: iso(now) });
    this.#data.overrides.sort((a, b2) => a.date.localeCompare(b2.date) || a.slot.localeCompare(b2.slot));
    await this.#save();
    auditLog.record({
      category: "noc",
      action: back ? `Put the ${slot} shift of ${dayLabel(date)} back on the rota (${crew.name})` : `Swapped the ${slot} shift of ${dayLabel(date)} to ${crew.name}`,
      actor: identity ?? undefined,
      target: "NOC › Shifts & on-call",
      detail: reason,
      source: "noc-shifts",
      data: { date, slot, crewId: crew.id },
    });
    this.emit("change");
    return this.view({ now });
  }
}

export const shifts = new Shifts();
