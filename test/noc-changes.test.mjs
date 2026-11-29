// The NOC's change calendar (server/noc/changes.js): each conflict rule on fixtures (both paths of a critical circuit, two
// works on one ring the same night, a change freeze, short notice, a window outside 00:00-05:00), the proposed windows
// being free of conflicts, the change requests' determinism, and the live calendar's actions (move, send the notices) on
// fakes. Nothing here touches the real data folder, QNBN's records, email or the AI model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "noc-changes-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_FILE = path.join(DIR, "qnbn.json");
process.env.NOC_DATA_DIR = DIR;
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const DATA = path.join(import.meta.dirname, "..", "data");
const LIVE_FILES = ["noc-changes.json", "network-twin.json", "emails.json", "qnbn.json"].map((f) => path.join(DATA, f));
const mtimes = () => LIVE_FILES.map((f) => (fs.existsSync(f) ? fs.statSync(f).mtimeMs : null));
const liveBefore = mtimes();

const { NETWORK } = await import("../server/network-twin.js");
const C = await import("../server/noc/changes.js");
const { nocFile } = await import("../server/noc/files.js");
const { dohaMidnight } = await import("../server/qnbn-data.js");

const H = 3_600_000;
const DAY = 24 * H;
// Monday 23 November 2026, 10:00 in Doha.
const NOW = Date.parse("2026-11-23T10:00:00+03:00");
const at = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+03:00`);
const iso = (ms) => new Date(ms).toISOString();
const SEGMENT = Object.fromEntries(NETWORK.segments.map((s) => [s.id, s]));
const pathOnly = (c) => c.path.filter((s) => !c.protection.includes(s));
const protectionOnly = (c) => c.protection.filter((s) => !c.path.includes(s));
// A critical circuit with a working path and a protection path of its own (the demo's UGN-MOI-P01 when it is there).
const CRITICAL = NETWORK.circuits.find((c) => c.id === "UGN-MOI-P01" && pathOnly(c).length && protectionOnly(c).length) ?? NETWORK.circuits.find((c) => c.criticality === "critical" && c.protection?.length && pathOnly(c).length && protectionOnly(c).length);

/** A working-day count before `start`: the moment `wd` working days ahead of it, at 10:00. */
function noticeAt(start, wd) {
  for (let n = 1; n < 60; n++) {
    const t = dohaMidnight(new Date(start + 3 * H).toISOString().slice(0, 10)) - n * DAY + 10 * H;
    if (C.noticeDays(t, start) >= wd) return t;
  }
  throw new Error("no such day");
}

/** A calendar item as worksItem makes it from a QNBN planned works record, with `extra` fields (a CR's, an urgency). */
const RECORDS = new Map();
function item({ id, segment = null, site = null, day, from = "01:00", to = "04:00", notified = 15, status = "Notified", emergency = false, clients = [] }, extra = {}) {
  const start = at(day, from);
  const end = at(day, to) <= start ? at(day, to) + DAY : at(day, to);
  const rec = { id, segment, site, windowStartAt: iso(start), windowEndAt: iso(end), status, type: extra.type ?? "Splice closure re-entry", title: `${id} test works`, crew: "QNBN field team 1 (Doha)", notifiedAt: notified == null ? null : iso(noticeAt(start, notified)), emergency, servicesAffected: 4, servicesDown: 1, expectedOutageMin: 15, clients };
  RECORDS.set(id, { rec, extra });
  return { ...C.worksItem(rec), ...extra };
}
/** The same item moved to a proposed window (notified again now, as proposeWindow assumes). */
function moved(id, p, now = NOW) {
  const { rec, extra } = RECORDS.get(id);
  return { ...C.worksItem({ ...rec, windowStartAt: p.start, windowEndAt: p.end, notifiedAt: iso(now) }), ...extra };
}
const PENDING_CR = { source: "cab", kind: "change", cab: { ref: "CAB-26-48", status: "Awaiting CAB" }, raisedAt: NOW - 2 * DAY };
const mine = (conflicts, id) => conflicts.filter((c) => c.items.includes(id));
const hourOf = (ms) => ((ms + 3 * H) % DAY) / H;

test("both paths of a critical circuit worked at once is the critical conflict, with its circuits and a plain reason", () => {
  assert.ok(CRITICAL, "the network has a critical circuit with its own protection path");
  const a = item({ id: "CR-T-0001", segment: pathOnly(CRITICAL)[0], day: "2026-12-21", from: "00:30", to: "04:30" }, PENDING_CR);
  const b = item({ id: "PW-T-0002", segment: protectionOnly(CRITICAL)[0], day: "2026-12-21", from: "01:00", to: "05:00" });
  const conflicts = C.detectConflicts([a, b], { freezes: [], now: NOW });
  const both = conflicts.filter((c) => c.rule === "protection-path");
  assert.equal(both.length, 1);
  const [c] = both;
  assert.equal(c.severity, "critical");
  assert.equal(C.RULES[c.rule].severity, "critical");
  assert.deepEqual([...c.items].sort(), ["CR-T-0001", "PW-T-0002"]);
  assert.ok(c.circuits.includes(CRITICAL.id));
  assert.match(c.reason, new RegExp(CRITICAL.id));
  assert.match(c.reason, /CR-T-0001/);
  assert.match(c.reason, /PW-T-0002/);
  assert.match(c.reason, /at the same time/);
  // The most dangerous conflict comes first; the pair does not also count as "two works on one ring".
  assert.equal(conflicts[0].rule, "protection-path");
  assert.equal(conflicts.filter((x) => x.rule === "same-ring" && x.items.length === 2 && x.items.includes(a.id) && x.items.includes(b.id)).length, 0);
  // The pending change request moves; the notified planned works stay.
  assert.deepEqual(C.moversOf(c, { [a.id]: a, [b.id]: b }).map((x) => x.id), ["CR-T-0001"]);

  // Not at the same time: no clash of the two paths (whatever else the night has).
  const early = item({ id: "CR-T-0003", segment: pathOnly(CRITICAL)[0], day: "2026-12-21", from: "00:00", to: "01:00" }, PENDING_CR);
  const late = item({ id: "PW-T-0004", segment: protectionOnly(CRITICAL)[0], day: "2026-12-21", from: "02:00", to: "04:00" });
  assert.equal(C.detectConflicts([early, late], { freezes: [], now: NOW }).filter((x) => x.rule === "protection-path").length, 0);
});

test("two or more works on one ring the same night are one conflict for the ring, listing them all", () => {
  const ring = C.RING_ORDER.find((r) => NETWORK.segments.filter((s) => s.ring === r).length >= 3);
  const segs = NETWORK.segments.filter((s) => s.ring === ring).slice(0, 3).map((s) => s.id);
  // Windows that do not overlap, so no circuit has both paths open at once.
  const list = [
    item({ id: "PW-R-0001", segment: segs[0], day: "2026-12-22", from: "00:00", to: "01:00", notified: 20 }),
    item({ id: "PW-R-0002", segment: segs[1], day: "2026-12-22", from: "01:15", to: "02:15", notified: 15 }),
    item({ id: "PW-R-0003", segment: segs[2], day: "2026-12-22", from: "02:30", to: "03:30", notified: 12 }),
  ];
  const conflicts = C.detectConflicts(list, { freezes: [], now: NOW });
  const rings = conflicts.filter((c) => c.rule === "same-ring" && c.ring === ring);
  assert.equal(rings.length, 1);
  const [c] = rings;
  assert.equal(c.severity, "high");
  assert.equal(c.items.length, 3);
  // Works from 00:00 on the 22nd are the night of the 21st (by its evening).
  assert.equal(list[0].night, "2026-12-21");
  assert.equal(c.id, `same-ring:2026-12-21:${ring.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`);
  assert.match(c.title, /Three works on the /);
  assert.match(c.reason, /PW-R-0001/);
  assert.match(c.reason, /Keep one and move the others/);
  // The one notified first stays; the other two move.
  const byId = Object.fromEntries(list.map((x) => [x.id, x]));
  assert.deepEqual(C.moversOf(c, byId).map((x) => x.id).sort(), ["PW-R-0002", "PW-R-0003"]);

  // On different nights, or on different rings, there is nothing to say.
  const apart = [item({ id: "PW-R-0004", segment: segs[0], day: "2026-12-22" }), item({ id: "PW-R-0005", segment: segs[1], day: "2026-12-23" })];
  assert.equal(C.detectConflicts(apart, { freezes: [], now: NOW }).filter((x) => x.rule === "same-ring").length, 0);
  const other = NETWORK.segments.find((s) => s.ring && s.ring !== ring && C.RING_ORDER.includes(s.ring));
  const split = [item({ id: "PW-R-0006", segment: segs[0], day: "2026-12-22" }), item({ id: "PW-R-0007", segment: other.id, day: "2026-12-22" })];
  assert.equal(C.detectConflicts(split, { freezes: [], now: NOW }).filter((x) => x.rule === "same-ring").length, 0);
});

test("works in a change freeze: the national one stops everything but emergency repairs, an event's only its routes and sites", () => {
  const national = C.freezesBetween(at("2026-12-14", "00:00"), at("2026-12-22", "00:00")).find((f) => f.id === "FZ-QND-2026");
  assert.ok(national, "Qatar National Day 2026 is a national freeze");
  assert.equal(national.scope, "national");
  assert.equal(national.start, at("2026-12-16", "00:00"));
  assert.equal(national.end, at("2026-12-20", "06:00"));
  const anyRoute = NETWORK.segments.find((s) => s.tier === "access") ?? NETWORK.segments[0];
  const during = item({ id: "PW-F-0001", segment: anyRoute.id, day: "2026-12-17", notified: 20 });
  const repair = item({ id: "PW-F-0002", segment: anyRoute.id, day: "2026-12-17", emergency: true, notified: null });
  const conflicts = C.detectConflicts([during, repair], { freezes: [national], now: NOW });
  const frozen = conflicts.filter((c) => c.rule === "freeze");
  assert.deepEqual(frozen.map((c) => c.items[0]), ["PW-F-0001"]);
  assert.equal(frozen[0].severity, "high");
  assert.equal(frozen[0].freeze, "FZ-QND-2026");
  assert.match(frozen[0].reason, /national change freeze/);
  assert.equal(C.freezeApplies(national, repair), false);

  // The Doha Forum: MoFA's circuit routes and the West Bay CO; not the other central offices' own works.
  const forum = C.freezesBetween(at("2026-12-01", "00:00"), at("2026-12-10", "00:00")).find((f) => f.id === "FZ-DF-2026");
  assert.ok(forum && forum.segments.length && forum.sites.includes("CO-WB"));
  const onRoute = item({ id: "PW-F-0003", segment: forum.segments[0], day: "2026-12-05", notified: 20 });
  const offRoute = item({ id: "PW-F-0004", segment: NETWORK.segments.find((s) => !forum.segments.includes(s.id)).id, day: "2026-12-05", notified: 20 });
  const atWestBay = item({ id: "PW-F-0005", site: "CO-WB", day: "2026-12-05", notified: 20 });
  const otherCo = NETWORK.sites.find((s) => s.kind === "co" && s.id !== "CO-WB" && NETWORK.segments.some((x) => (x.from === s.id || x.to === s.id) && forum.segments.includes(x.id)));
  const atOther = item({ id: "PW-F-0006", site: otherCo.id, day: "2026-12-05", notified: 20 });
  assert.equal(atOther.level, "site");
  const hits = C.detectConflicts([onRoute, offRoute, atWestBay, atOther], { freezes: [forum], now: NOW }).filter((c) => c.rule === "freeze");
  assert.deepEqual(hits.map((c) => c.items[0]).sort(), ["PW-F-0003", "PW-F-0005"]);
  assert.ok(hits.every((c) => /Doha Forum 2026/.test(c.reason)));
  // Outside the freeze's dates the same works are fine.
  const after = item({ id: "PW-F-0007", segment: forum.segments[0], day: "2026-12-10", notified: 20 });
  assert.equal(C.detectConflicts([after], { freezes: [forum], now: NOW }).filter((c) => c.rule === "freeze").length, 0);
});

test("the freezes of the calendar: Formula 1 at Lusail, the Doha Forum, MOEHE's exams, National Day and match days", () => {
  const list = C.freezesBetween(at("2026-11-23", "00:00"), at("2026-12-31", "00:00"));
  const ids = list.map((f) => f.id);
  for (const id of ["FZ-F1-2026", "FZ-DF-2026", "FZ-MOEHE-S1-2026", "FZ-QND-2026"]) assert.ok(ids.includes(id), id);
  const f1 = list.find((f) => f.id === "FZ-F1-2026");
  assert.ok(f1.segments.includes("LUS-WB-02") && f1.segments.includes("LUS-RY-01"));
  const matches = list.filter((f) => f.kind === "match");
  assert.ok(matches.length >= 5, "one or two match days a week");
  for (const m of matches) {
    const weekday = new Date(m.start + 3 * H).getUTCDay();
    assert.ok([4, 5, 6].includes(weekday), `${m.id} is on a Thursday, Friday or Saturday`);
    assert.equal(m.segments.length, 1);
    assert.equal(m.end - m.start, DAY + 3 * H);
  }
  // Deterministic: the same dates give the same freezes.
  assert.deepEqual(C.freezesBetween(at("2026-11-23", "00:00"), at("2026-12-31", "00:00")).map((f) => f.id), ids);
});

test("short notice: under the tariff's 2 business days is high, under QNBN's 10 working days medium; urgent needs 48 hours", () => {
  const seg = NETWORK.segments[0].id;
  const day = "2026-12-21";
  const mk = (id, notified, extra) => item({ id, segment: seg, day, notified }, extra);
  const cases = [mk("PW-N-0001", 1), mk("PW-N-0002", 5), mk("PW-N-0003", 12)];
  const notice = (list, now = NOW) => C.detectConflicts(list, { freezes: [], now }).filter((c) => c.rule === "notice");
  const found = Object.fromEntries(notice(cases).map((c) => [c.items[0], c]));
  assert.equal(found["PW-N-0001"].severity, "high");
  assert.match(found["PW-N-0001"].reason, /tariff's minimum of 2 Business Days/);
  assert.equal(found["PW-N-0002"].severity, "medium");
  assert.match(found["PW-N-0002"].reason, /QNBN's own standard is 10/);
  assert.equal(found["PW-N-0003"], undefined);

  // Not told yet: what is left before the window counts.
  const soon = item({ id: "PW-N-0004", segment: seg, day: "2026-11-24", notified: null, status: "Planned" });
  const week = item({ id: "PW-N-0005", segment: seg, day: "2026-12-01", notified: null, status: "Planned" });
  const far = item({ id: "PW-N-0006", segment: seg, day: "2027-01-12", notified: null, status: "Planned" });
  const open = Object.fromEntries(notice([soon, week, far]).map((c) => [c.items[0], c]));
  assert.equal(open["PW-N-0004"].severity, "high");
  assert.equal(open["PW-N-0005"].severity, "medium");
  assert.match(open["PW-N-0005"].title, /clients not told yet/);
  assert.equal(open["PW-N-0006"], undefined);

  // An urgent change needs 48 hours; an emergency repair none.
  const urgent = item({ id: "CR-N-0007", segment: seg, day: "2026-11-24", from: "02:00", to: "03:00", notified: null }, { ...PENDING_CR, urgency: "urgent" });
  const urgentOk = item({ id: "CR-N-0008", segment: seg, day: "2026-11-27", from: "02:00", to: "03:00", notified: null }, { ...PENDING_CR, urgency: "urgent" });
  const emergency = item({ id: "PW-N-0009", segment: seg, day: "2026-11-23", from: "23:00", to: "02:00", notified: null, emergency: true });
  const u = notice([urgent, urgentOk, emergency]);
  assert.deepEqual(u.map((c) => c.items[0]), ["CR-N-0007"]);
  assert.match(u[0].reason, /48 hours/);
});

test("a window outside 00:00-05:00: over 30 minutes outside is medium, a little over low; emergency repairs are exempt", () => {
  const seg = NETWORK.segments[1].id;
  const evening = item({ id: "PW-W-0001", segment: seg, day: "2026-12-21", from: "23:00", to: "01:00" });
  const morning = item({ id: "PW-W-0002", segment: seg, day: "2026-12-22", from: "04:30", to: "05:20" });
  const inside = item({ id: "PW-W-0003", segment: seg, day: "2026-12-23", from: "01:00", to: "05:00" });
  const repair = item({ id: "PW-W-0004", segment: seg, day: "2026-12-24", from: "21:00", to: "02:00", emergency: true, notified: null });
  const w = Object.fromEntries(C.detectConflicts([evening, morning, inside, repair], { freezes: [], now: NOW }).filter((c) => c.rule === "window").map((c) => [c.items[0], c]));
  assert.deepEqual(Object.keys(w).sort(), ["PW-W-0001", "PW-W-0002"]);
  assert.equal(w["PW-W-0001"].severity, "medium");
  assert.match(w["PW-W-0001"].reason, /60 minutes outside/);
  assert.equal(w["PW-W-0002"].severity, "low");
  assert.match(w["PW-W-0002"].reason, /20 minutes outside/);
  // The night of a 23:00 start is that evening's.
  assert.equal(evening.night, "2026-12-21");
  assert.equal(C.nightOf(evening.start), "2026-12-21");
});

test("the proposed window: a later night in the maintenance window, the notice a moved works needs, and no conflict", () => {
  const freezes = C.freezesBetween(NOW - 2 * DAY, NOW + 140 * DAY);
  // Both paths of the critical circuit, a week out (the change request was raised late).
  const a = item({ id: "CR-P-0001", segment: pathOnly(CRITICAL)[0], day: "2026-11-30", from: "00:30", to: "04:30", notified: 10 }, PENDING_CR);
  const b = item({ id: "PW-P-0002", segment: protectionOnly(CRITICAL)[0], day: "2026-11-30", from: "01:00", to: "05:00", notified: 10 });
  const conflict = C.detectConflicts([a, b], { freezes, now: NOW }).find((c) => c.rule === "protection-path");
  assert.ok(conflict);
  const p = C.proposeWindow(a, [a, b], { freezes, now: NOW });
  assert.ok(p, "a night is found");
  assert.ok(p.night > a.night);
  assert.ok(Date.parse(p.start) > NOW);
  assert.ok(hourOf(Date.parse(p.start)) >= C.MAINTENANCE_WINDOW.startHour && hourOf(Date.parse(p.end)) <= C.MAINTENANCE_WINDOW.endHour);
  assert.equal(Date.parse(p.end) - Date.parse(p.start), a.end - a.start, "the works keep their length");
  assert.equal(hourOf(Date.parse(p.start)), hourOf(a.start), "and their hours, as they fit the window");
  assert.ok(p.notice >= C.NOTICE.qnbnWorkingDays);
  const after = C.detectConflicts([moved(a.id, p), b], { freezes, now: NOW });
  assert.deepEqual(mine(after, a.id), [], "the proposed window has no conflict");
  // An emergency repair is never moved.
  assert.equal(C.proposeWindow(item({ id: "PW-P-0003", segment: protectionOnly(CRITICAL)[0], day: "2026-11-30", emergency: true, notified: null }), [], { freezes, now: NOW }), null);
});

test("the calendar's proposals together: moving every works item to its proposal leaves none of them in conflict", () => {
  const freezes = C.freezesBetween(NOW - 2 * DAY, NOW + 140 * DAY);
  const ring = NETWORK.segments.filter((s) => s.ring === "Doha core ring").map((s) => s.id);
  const works = [
    item({ id: "CR-Q-0001", segment: pathOnly(CRITICAL)[0], day: "2026-11-25", from: "00:30", to: "04:30", notified: 10 }, PENDING_CR),
    item({ id: "PW-Q-0002", segment: protectionOnly(CRITICAL)[0], day: "2026-11-25", from: "01:00", to: "05:00", notified: 10 }),
    item({ id: "PW-Q-0003", segment: ring[0], day: "2026-11-26", from: "01:00", to: "03:00", notified: 12 }),
    item({ id: "PW-Q-0004", segment: ring[1] ?? ring[0], day: "2026-11-26", from: "03:15", to: "04:45", notified: 4 }),
    item({ id: "PW-Q-0005", segment: NETWORK.segments[2].id, day: "2026-11-27", from: "23:30", to: "02:00", notified: 11 }),
    item({ id: "PW-Q-0006", segment: NETWORK.segments[3].id, day: "2026-11-28", notified: null, status: "Planned" }),
  ];
  const input = structuredClone(works);
  const cal = C.buildCalendar({ now: NOW, days: 14, first: "2026-11-23", works, changes: [], index: null });
  assert.deepEqual(works, input, "the calendar does not change what it is given");
  assert.ok(cal.conflicts.length >= 4);
  assert.equal(cal.days, 14);
  assert.equal(cal.nights.length, 14);
  assert.equal(cal.nights[0].date, "2026-11-23");
  assert.ok(cal.nights[0].tonight);
  assert.ok(cal.conflicts.every((c) => c.advice && Array.isArray(c.moves)));
  const proposals = new Map(cal.conflicts.flatMap((c) => c.moves).filter((m) => m.proposal).map((m) => [m.id, m.proposal]));
  assert.ok(proposals.size >= 3);
  // Each item has one proposal, whichever conflict asks for it.
  for (const c of cal.conflicts) for (const m of c.moves) if (m.proposal) assert.deepEqual(m.proposal, proposals.get(m.id));
  const after = C.detectConflicts(
    works.map((w) => (proposals.has(w.id) ? moved(w.id, proposals.get(w.id)) : w)),
    { freezes, now: NOW },
  );
  for (const id of proposals.keys()) assert.deepEqual(mine(after, id), [], `${id} is free of conflicts at ${proposals.get(id).window}`);
  // The items carry what the console shows.
  const first = cal.items.find((x) => x.id === "CR-Q-0001");
  assert.equal(first.worst, "critical");
  assert.ok(first.move && first.move.start === proposals.get("CR-Q-0001").start);
  assert.ok(first.clients.length > 0 && first.criticalCircuits > 0);
  assert.ok(cal.rows.some((r) => r.id === "Doha core ring"));
  assert.equal(cal.summary.bySeverity.critical, cal.conflicts.filter((c) => c.severity === "critical").length);
});

test("the change requests are the same every time for the same nights, and appear only once raised", () => {
  const night = "2026-11-25";
  assert.deepEqual(C.nightChanges(night), C.nightChanges(night));
  const a = C.changeRequests({ first: "2026-11-23", nights: 14, now: NOW });
  const b = C.changeRequests({ first: "2026-11-23", nights: 14, now: NOW });
  assert.deepEqual(a, b);
  assert.ok(a.length >= 8);
  for (const c of a) {
    assert.match(c.id, /^CR-26-\d{4}$/);
    assert.ok(C.CHANGE_TYPES[c.code], c.code);
    assert.ok(c.end > c.start);
    assert.ok(c.raisedAt <= NOW);
    assert.equal(c.source, "cab");
    assert.ok(c.cab?.status);
  }
  const nights = ["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28"];
  const sig = (seed) => nights.map((n) => JSON.stringify(C.nightChanges(n, seed).map((c) => [c.code, c.start, c.segment, c.site])));
  assert.notDeepEqual(sig("another-seed"), sig(undefined), "the seed decides the change requests");
  // A change request raised later is not on the calendar before that.
  let d = null;
  for (let k = 0; !d && k < 30; k++) d = C.nightChanges(C.addDays("2026-12-10", k))[0] ?? null;
  assert.ok(d);
  const nightOfD = C.nightOf(d.start);
  assert.equal(C.changeRequests({ first: nightOfD, nights: 1, now: d.raisedAt - 1 }).some((c) => c.id === d.id), false);
  assert.equal(C.changeRequests({ first: nightOfD, nights: 1, now: d.raisedAt + 1 }).some((c) => c.id === d.id), true);
  // One the NOC moved comes with the nights it went to, even far from where it was raised.
  const far = d.start + 40 * DAY;
  const withMove = C.changeRequests({ first: C.addDays(nightOfD, 40), nights: 2, now: d.raisedAt + 1, overrides: { [d.id]: { start: far, end: far + 2 * H, notifiedAt: null } } });
  const moved40 = withMove.find((c) => c.id === d.id);
  assert.ok(moved40);
  assert.equal(moved40.start, far);
  assert.equal(moved40.status, "Rescheduled");
});

test("the demo night (Wednesday 25 November 2026): two splice re-entries open both paths of critical circuits", () => {
  const now = Date.parse("2026-11-25T10:00:00+03:00");
  const crs = C.changeRequests({ first: "2026-11-25", nights: 1, now }).filter((c) => c.night === "2026-11-25");
  const ids = crs.map((c) => c.id);
  assert.ok(ids.includes("CR-26-1987") && ids.includes("CR-26-1989"), ids.join(", "));
  const clash = C.detectConflicts(crs, { freezes: [], now }).find((c) => c.rule === "protection-path" && c.items.includes("CR-26-1987") && c.items.includes("CR-26-1989"));
  assert.ok(clash);
  assert.equal(clash.severity, "critical");
  assert.ok(clash.circuits.length >= 3);
  assert.ok(C.tonightOf(now) === "2026-11-25");
  assert.equal(C.tonightOf(Date.parse("2026-11-26T03:00:00+03:00")), "2026-11-25", "before 06:00 tonight is still the night under way");
});

test("the live calendar moves works and sends the notices through fakes, keeping its state in the test folder", async () => {
  const day = "2026-12-01";
  const west = NETWORK.segments.filter((s) => s.ring === "West long-haul").map((s) => s.id);
  const segs = west.length >= 2 ? west : NETWORK.segments.slice(10, 12).map((s) => s.id);
  const recs = [
    { id: "PW-L-0001", segment: segs[0], windowStartAt: iso(at(day, "01:00")), windowEndAt: iso(at(day, "03:00")), status: "Planned", type: "Splice closure re-entry", title: "PW-L-0001 test works", crew: "QNBN field team 4 (west)", notifiedAt: null, servicesAffected: 3, servicesDown: 1, clients: [] },
    { id: "PW-L-0002", segment: segs[1], windowStartAt: iso(at(day, "03:15")), windowEndAt: iso(at(day, "04:45")), status: "Notified", type: "Duct repair", title: "PW-L-0002 test works", crew: "QNBN field team 4 (west)", notifiedAt: iso(noticeAt(at(day, "03:15"), 6)), servicesAffected: 2, servicesDown: 0, clients: [] },
  ];
  const calls = [];
  const records = { works: () => ({ items: recs }), services: () => ({ items: [] }), rescheduleWork: async (id, opts) => (calls.push({ id, ...opts }), { ok: true }) };
  let changes = 0;
  C.changeCalendar.on("change", () => changes++);

  const cal = C.changeCalendar.view({ days: 14, now: NOW, records });
  assert.equal(cal.from, "2026-11-23");
  assert.ok(cal.items.some((x) => x.id === "PW-L-0001") && cal.items.some((x) => x.source === "cab"));
  const detail = C.changeCalendar.detail("PW-L-0001", { now: NOW, records });
  assert.equal(detail.item.id, "PW-L-0001");
  assert.throws(() => C.changeCalendar.detail("PW-NOPE-1", { now: NOW, records }), (e) => e.status === 404);

  // Planned works move with QNBN's own reschedule (here a fake), by whole nights.
  const r = await C.changeCalendar.reschedule("PW-L-0001", { days: 2, reason: "Test move", by: "Test duty manager" }, { records, now: NOW });
  assert.equal(r.ok, true);
  assert.deepEqual(calls, [{ id: "PW-L-0001", days: 2, reason: "Test move", by: "Test duty manager" }]);
  // Not into the past.
  await assert.rejects(C.changeCalendar.reschedule("PW-L-0002", { night: "2026-11-21" }, { records, now: NOW }), (e) => e.status === 400);
  assert.equal(calls.length, 1);

  // A change request with a conflict moves to its proposal, kept in the calendar's own state.
  const mover = cal.conflicts.flatMap((c) => c.moves).find((m) => m.id.startsWith("CR-") && m.proposal && Date.parse(cal.items.find((x) => x.id === m.id)?.start) > NOW);
  assert.ok(mover, "a change request with a proposed window");
  const moveCr = await C.changeCalendar.reschedule(mover.id, {}, { records, now: NOW });
  assert.equal(moveCr.to, mover.proposal.window);
  assert.deepEqual(moveCr.conflicts, [], "no conflict left where it went");
  const later = C.changeCalendar.detail(mover.id, { now: NOW, records });
  assert.equal(later.item.status, "Rescheduled");
  assert.equal(later.item.start, mover.proposal.start);
  assert.ok(later.item.moved?.from?.start);

  // "Send the notices": Rania writes to every affected client (12 at most), through the fake mailer.
  const sent = [];
  const send = async (email) => (sent.push(email), { status: "sent", id: `EM-${sent.length}`, deliveredTo: email.to.email ?? "ops@example.invalid" });
  const n = await C.changeCalendar.notify(mover.id, { by: "Test duty manager" }, { records, now: NOW, send, contacts: () => null });
  assert.equal(n.ok, true);
  assert.ok(n.sent >= 1 && n.sent <= 12 && n.sent === sent.length);
  for (const e of sent) {
    assert.ok(e.to?.name);
    assert.match(e.subject, new RegExp(`Planned works notice ${mover.id}`));
    assert.equal(e.heading, "Planned works notice");
  }
  const noticed = C.changeCalendar.detail(mover.id, { now: NOW, records });
  assert.equal(noticed.notices.sent, n.sent);
  assert.equal(noticed.item.notice.sent, true);

  // Its state is in the test folder, with the log of what the NOC did.
  const file = nocFile("changes");
  assert.ok(file.startsWith(DIR));
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.ok(saved.changes[mover.id]?.start && saved.notices[mover.id] && saved.works["PW-L-0001"]);
  assert.deepEqual(saved.log.map((l) => l.action).sort(), ["notify", "reschedule", "reschedule"]);
  assert.ok(changes >= 3, "the consoles are told");
  await C.changeCalendar.reset();
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).changes, {});
});

test("nothing touched the live data", () => {
  assert.deepEqual(mtimes(), liveBefore);
});
