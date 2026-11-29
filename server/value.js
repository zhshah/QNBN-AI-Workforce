import { EventEmitter } from "node:events";
import { config } from "./config.js";
import { crm, hotelToday } from "./crm.js";
import { workflows } from "./workflows.js";
import { telemetry } from "./telemetry.js";
import { fabric } from "./fabric.js";
import { historyRows } from "./fabric-history.js";
import { HOTEL_UTC_OFFSET_H } from "./fabric-schema.js";
import { TOTAL_ROOMS } from "./inventory.js";
import { ASSUMPTIONS, CATEGORIES, energyUnit, goodwillUnit, MISSION_WORK, missionValue, odds, oddsOf, onValueModelChange, RATES, STAFF_MINUTES, valueInputs, valueModel, warningUnit } from "./mission-value.js";

export { ASSUMPTIONS, CATEGORIES, missionValue, RATES, STAFF_MINUTES };

/**
 * The value ledger: what the agents' work is worth, in QAR, over the last 90 complete hotel days (the hotel's record in
 * Microsoft Fabric, else the same record's model) and today so far (live from the app), by one set of rules on the
 * expected basis. Every 90-day line is a count from the record times a stated value each, rounded to the riyal;
 * subtotals, the day and the year are sums and products of the lines as shown, so anyone can check them with a
 * calculator. A projection shows the same hotel at full scale, with every guest contact going through the agents. Every
 * rate, time, cost and assumption is the value model's (Admin › AI value & ROI, server/mission-value.js), read when a
 * figure is worked out, so a saved change shows on the next read.
 */

const DAYS = 90;
const DONE = new Set(["completed"]);
const ACTED = new Set(["resolved", "scheduled"]);
const CHAT = new Set(["whatsapp", "sms", "email"]);
const sum = (list) => list.reduce((s, x) => s + x, 0);
const DAY_FORMAT = new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone });
const dayOf = (at) => (at ? DAY_FORMAT.format(new Date(at)) : null);
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const int = (n) => Math.round(n).toLocaleString("en-US");
const qar = (n) => `QAR ${int(n)}`;
const plural = (n, word) => `${int(n)} ${word}${n === 1 ? "" : "s"}`;
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
// A share before "of the …": "1 in 3 of the extras", "25% of the extras", "all of the extras".
const shareOf = (chance) => (chance >= 1 ? "all" : odds(chance));

/** Today so far, live from the app's own records, by the same rules (with the actual prices and fees). */
export function todayLedger() {
  const { rates, assumptions } = valueModel();
  const staffQar = (minutes) => (minutes / 60) * rates.staffRatePerHour;
  const today = hotelToday();
  const items = [];
  for (const w of workflows.list()) if (dayOf(w.updatedAt) === today) items.push(...missionValue(w));
  for (const g of crm.list()) {
    // Extras the AI booked (a treatment, a table): the share the hotel would not have sold without it.
    for (const r of g.reservations ?? []) {
      if (r.source === "AI agent" && r.status !== "cancelled" && r.price && dayOf(r.createdAt) === today) items.push({ category: "revenue", label: `${r.treatment ?? r.venue ?? r.service ?? "Extra"} · ${g.fullName}`, amount: r.price * assumptions.extrasShare, basis: `${shareOf(assumptions.extrasShare)} of the ${qar(r.price)} the AI booked: a sale made because it offered and answered at once`, guestId: g.id, agent: "concierge", at: r.createdAt });
    }
    for (const m of g.booking.modifications ?? []) {
      if (m.source === "AI agent" && m.extraTotal && dayOf(m.createdAt) === today) items.push({ category: "revenue", label: `${m.type} · ${g.fullName}`, amount: m.extraTotal, basis: "sold by the AI at its booked price", guestId: g.id, agent: "concierge", at: m.createdAt });
    }
  }
  const talks = crm.listConversations().filter((c) => c.connectedAt && dayOf(c.startedAt) === today);
  // The agents' calls inside missions are covered by the missions' own minutes.
  const guestTalks = talks.filter((c) => c.channel !== "agent").length;
  if (guestTalks) items.push({ category: "staff", label: `${plural(guestTalks, "AI conversation")} with guests: staff time returned`, amount: staffQar(guestTalks * rates.minutesPerConversation), basis: `${rates.minutesPerConversation} min each at QAR ${rates.staffRatePerHour} an hour` });
  const selfCheckIns = crm.list().filter((g) => dayOf(g.booking.selfCheckIn?.at) === today).length;
  if (selfCheckIns) items.push({ category: "staff", label: plural(selfCheckIns, "passport self check-in"), amount: staffQar(selfCheckIns * rates.minutesPerSelfCheckIn), basis: `${rates.minutesPerSelfCheckIn} min each at QAR ${rates.staffRatePerHour} an hour` });
  // The AI's own cost: call minutes and the GPT tokens the app measured today.
  const callMinutes = sum(talks.filter((c) => !CHAT.has(c.channel)).map((c) => (c.durationSec ?? 0) / 60));
  items.push({ category: "aicost", label: `${int(callMinutes)} AI call minutes`, amount: -(callMinutes * rates.aiCostPerCallMinute), basis: `QAR ${rates.aiCostPerCallMinute.toFixed(2)} a minute` });
  const t = telemetry.today().services;
  const chat = t.openai ?? {};
  const emb = t.embeddings ?? {};
  const modelCost = ((chat.tokensIn ?? 0) / 1e6) * rates.chatInPerMillion + ((chat.tokensOut ?? 0) / 1e6) * rates.chatOutPerMillion + (((emb.tokensIn ?? 0) + (emb.tokensOut ?? 0)) / 1e6) * rates.embeddingsPerMillion;
  items.push({ category: "aicost", label: `${int(((chat.tokensIn ?? 0) + (chat.tokensOut ?? 0)) / 1000)}K AI model tokens`, amount: -modelCost, basis: `measured by the app, QAR ${rates.chatInPerMillion} / ${rates.chatOutPerMillion} per million in / out` });
  // Each item rounded to the riyal first, so the items add up to the categories and the total exactly.
  const rounded = items.map((i) => ({ ...i, amount: Math.round(i.amount) })).filter((i) => i.amount).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
  const byCategory = Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, sum(rounded.filter((i) => i.category === k).map((i) => i.amount))]));
  return { date: today, total: sum(rounded.map((i) => i.amount)), byCategory, items: rounded, staffMinutes: Math.round((byCategory.staff / rates.staffRatePerHour) * 60), callMinutes: Math.round(callMinutes), aiCost: -byCategory.aicost };
}

// ---- the record's counts per hotel day: "mission|type|status|tier" (v = the missions' steps: their hand-offs),
// "warning|category|id" (v = the AI's estimate), "talk|channel" (v = seconds), "extra|category" (n = postings, v = QAR:
// what the agents booked to guests' bills) and "kpi|selfCheckIns" / "kpi|roomsSold" / "kpi|roomRevenue" ----

// The extras the agents book to the guest's bill: outlets and the partner's airport cars (rooms, no-shows and late
// check-outs are valued by their missions).
const EXTRAS = { "Food & beverage": "Dining and in-room dining", Spa: "Spa treatments", "Minibar & laundry": "Laundry and pressing" };
const TRANSFER = "Transfer";

const bump = (counts, key, n = 1, v = 0) => {
  const x = (counts[key] ??= { n: 0, v: 0 });
  x.n += Number(n) || 0;
  x.v += Number(v) || 0;
};
const countsOf = (byDay, date) => byDay.get(date) ?? byDay.set(date, {}).get(date);

/** The record from the same generator that filled the Eventhouse (when Fabric can't be read). */
function modelCounts(anchor) {
  const byDay = new Map();
  for (const [table, row] of historyRows({ anchorDay: anchor, days: DAYS, stepMin: 1440, raw: true, tables: new Set(["Missions", "Detections", "Conversations", "DailyKpis", "FolioPostings"]) })) {
    if (table === "Missions") bump(countsOf(byDay, dayOf(row.Timestamp)), `mission|${row.Type}|${row.Status}|${row.GuestTier ?? ""}`, 1, row.Steps);
    else if (table === "Detections" && ACTED.has(row.State)) bump(countsOf(byDay, dayOf(row.Timestamp)), `warning|${row.Category}|${row.DetectionId}`, 1, row.ValueQar);
    else if (table === "Conversations") bump(countsOf(byDay, dayOf(row.Timestamp)), `talk|${row.Channel}`, 1, row.DurationSec);
    else if (table === "FolioPostings" && row.PostedBy === "AI agent" && row.Kind === "charge" && (EXTRAS[row.Category] || row.Category === TRANSFER)) bump(countsOf(byDay, dayOf(row.Timestamp)), `extra|${row.Category}`, row.Postings, row.AmountQar);
    else if (table === "DailyKpis") {
      const c = countsOf(byDay, String(row.Date).slice(0, 10));
      bump(c, "kpi|selfCheckIns", row.SelfCheckIns);
      bump(c, "kpi|roomsSold", row.RoomsSold);
      bump(c, "kpi|roomRevenue", row.RoomRevenueQar);
    }
  }
  return byDay;
}

/** The same counts from the Eventhouse for the hotel days [from, to): one fixed, read-only query. */
export function countsQuery(from, to) {
  const day = `format_datetime(Timestamp + ${HOTEL_UTC_OFFSET_H}h, "yyyy-MM-dd")`;
  const window = "Timestamp >= start and Timestamp < end";
  return [
    `let start = datetime(${from}) - ${HOTEL_UTC_OFFSET_H}h;`,
    `let end = datetime(${to}) - ${HOTEL_UTC_OFFSET_H}h;`,
    `let k = HotelKpis() | where Date >= datetime(${from}) and Date < datetime(${to}) | extend Day = format_datetime(Date, "yyyy-MM-dd");`,
    "union",
    `  (HotelMissions() | where ${window} | summarize N = toreal(count()), V = toreal(sum(Steps)) by Day = ${day}, Key = strcat("mission|", Type, "|", Status, "|", GuestTier)),`,
    `  (HotelDetections() | where ${window} and State in ("resolved", "scheduled") | summarize N = toreal(count()), V = toreal(sum(ValueQar)) by Day = ${day}, Key = strcat("warning|", Category, "|", DetectionId)),`,
    `  (HotelConversations() | where ${window} | summarize N = toreal(count()), V = toreal(sum(DurationSec)) by Day = ${day}, Key = strcat("talk|", Channel)),`,
    `  (HotelPostings() | where ${window} and PostedBy == "AI agent" and Kind == "charge" and Category in (${[...Object.keys(EXTRAS), TRANSFER].map((c) => JSON.stringify(c)).join(", ")}) | summarize N = toreal(sum(Postings)), V = toreal(sum(AmountQar)) by Day = ${day}, Key = strcat("extra|", Category)),`,
    '  (k | project Day, Key = "kpi|selfCheckIns", N = toreal(SelfCheckIns), V = 0.0),',
    '  (k | project Day, Key = "kpi|roomsSold", N = toreal(RoomsSold), V = 0.0),',
    '  (k | project Day, Key = "kpi|roomRevenue", N = toreal(RoomRevenueQar), V = 0.0)',
  ].join("\n");
}

/** The complete hotel days in [from, to) and their counts summed, with the hotel's own rooms, room revenue and rate. */
function recordOf(byDay, from, to, source, note) {
  const dates = [...byDay.keys()].filter((d) => d >= from && d < to).sort();
  const counts = {};
  for (const d of dates) for (const [key, x] of Object.entries(byDay.get(d))) bump(counts, key, x.n, x.v);
  const roomsSold = counts["kpi|roomsSold"]?.n ?? 0;
  const roomRevenue = Math.round(counts["kpi|roomRevenue"]?.n ?? 0);
  return { source, note, from: dates[0] ?? from, to: dates.at(-1) ?? addDays(to, -1), days: dates.length, byDay: dates.map((date) => ({ date, counts: byDay.get(date) })), counts, basis: { rooms: TOTAL_ROOMS, roomsSold, roomRevenue, adr: roomsSold ? Math.round(roomRevenue / roomsSold) : 0 } };
}

// ---- the rules: counts → value lines ----

const entries = (counts, kind) => Object.entries(counts).filter(([key]) => key.startsWith(`${kind}|`)).map(([key, x]) => [key.split("|").slice(1), x]);
const fraction = (chance) => (chance >= 1 ? "1" : odds(chance).replace(/^1 in (\d+)$/, "1/$1"));
// "1 in 5 times", "25% of the time", "every time".
const timesOf = (chance) => {
  const text = odds(chance);
  return text === "every" ? "every time" : text.endsWith("%") ? `${text} of the time` : `${text} times`;
};
// A share as the simplest fraction ("2/3"), else a percentage.
const share = (x) => {
  for (let d = 2; d <= 12; d++) if (Math.abs(Math.round(x * d) / d - x) < 1e-9) return `${Math.round(x * d)}/${d}`;
  return `${Math.round(x * 100)}%`;
};
const humanize = (id) => cap(String(id).replace(/[-_]/g, " "));
const byTotal = (a, b) => Math.abs(b.count * b.unit) - Math.abs(a.count * a.unit);

/**
 * The record's counts as value lines, category by category: what the agents did, how many times, the value each (with
 * the arithmetic and why) and the line total = count × value each, rounded to the riyal. `chance` is the share of the
 * AI's equipment warnings counted as breakdowns avoided; `days` is how many hotel days the counts cover (the platform's
 * daily cost is counted once for each).
 */
export function valueLines(counts, { adr, chance, days = 1 }) {
  const m = valueModel();
  const { rates, assumptions: a } = m;
  chance ??= a.breakdownChance;
  const reference = (key) => !m.inputs.changed.includes(key);
  const missions = entries(counts, "mission");
  const done = (type, keep = () => true) => sum(missions.filter(([[t, status, tier]]) => t === type && status === "completed" && keep(tier ?? "")).map(([, x]) => x.n));
  const lines = Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, []]));
  const add = (category, line) => {
    if (!line.count) return;
    const total = Math.round(line.count * line.unit);
    lines[category].push({ countUnit: "", ...line, total: category === "aicost" ? -total : total });
  };
  const perMinute = rates.staffRatePerHour / 60;
  const fee = a.lateCheckoutFee;
  const noShow = a.noShowChance;
  const until18 = a.lateUntil18Share;
  const rateShare = a.lateUntil18RateShare;
  const lateFee = Math.round((1 - until18) * fee + until18 * rateShare * adr);
  const late18 = Math.round(rateShare * adr);
  const late18Words = rateShare === 0.5 ? "half the nightly rate" : `${Math.round(rateShare * 100)}% of the nightly rate`;

  add("revenue", { key: "waitlist", what: "Rooms resold to the waitlist", count: done("waitlist_offer"), unit: adr, formula: "first night, average rate", why: "The first night only, at the hotel's average room rate. Each was a room released on the day by a no-show or a late cancellation that would otherwise have stayed empty." });
  const extras = entries(counts, "extra").filter(([[category]]) => EXTRAS[category]);
  for (const [[category], x] of extras.sort((p, q) => q[1].v - p[1].v)) {
    const average = x.n ? x.v / x.n : 0;
    add("revenue", { key: `extra:${category}`, what: `${EXTRAS[category]} the agents booked`, count: x.n, unit: average * a.extrasShare, formula: `${fraction(a.extrasShare)} × ${int(average)} average`, why: `${int(x.n)} bookings the agents made on guests' bills, ${qar(x.v)} at their posted prices (HotelPostings). ${a.extrasShare >= 1 ? "Every one" : cap(odds(a.extrasShare))} is counted as a sale the hotel would not have made without them: an offer at the right moment, a request answered at 2 a.m.` });
  }
  const rides = counts[`extra|${TRANSFER}`];
  if (rides?.n) add("revenue", { key: "transfers", what: "Airport cars the agents booked: the hotel's margin", count: rides.n, unit: (rides.v / rides.n) * a.partnerMargin, formula: `${Math.round(a.partnerMargin * 100)}% × ${int(rides.v / rides.n)} average`, why: `${int(rides.n)} rides with the hotel's car partner, ${qar(rides.v)} at the partner's price: the hotel resells them with the same ${Math.round(a.partnerMargin * 100)}% margin as every partner service.` });
  add("revenue", { key: "late_checkout", what: "Late check-out fees charged", count: done("late_checkout", (tier) => tier === "Member"), unit: lateFee, formula: `${share(1 - until18)} × ${int(fee)} + ${share(until18)} × ${int(late18)}`, why: `The policy: ${qar(fee)} to stay until 14:00, ${late18Words} (${qar(late18)}) until 18:00, taken by ${shareOf(until18)}. Counted only for guests without a loyalty benefit: Silver, Gold and Platinum members stay later for free.` });
  add("protected", { key: "no_show", what: "Overdue arrivals called (a no-show pays the first night)", count: done("late_arrival", (tier) => tier !== "Platinum"), unit: Math.round(adr * noShow), formula: `${fraction(noShow)} × ${int(adr)}`, why: `${noShow >= 1 ? "Every one" : cap(odds(noShow))} turned out to be a no-show, charged the first night (${qar(adr)}) under the guarantee policy. Platinum members are never charged and are left out.` });
  for (const [type, often] of Object.entries(a.goodwillChance).sort((p, q) => done(q[0]) * goodwillUnit(q[0]) - done(p[0]) * goodwillUnit(p[0]))) {
    add("protected", { key: `goodwill:${type}`, what: `${MISSION_WORK[type] ?? humanize(type)}: goodwill kept`, count: done(type), unit: goodwillUnit(type), formula: `${fraction(often)} × ${int(a.goodwillCost)}`, why: `Fixed in minutes rather than left to the usual chase, which ends in a goodwill gesture (a dining credit, a room move or part of a night, ${qar(a.goodwillCost)} on average) ${timesOf(often)}.` });
  }

  const warnings = new Map();
  for (const [[category, id], x] of entries(counts, "warning")) {
    const w = warnings.get(id) ?? { category, n: 0, v: 0 };
    w.n += x.n;
    w.v += x.v;
    warnings.set(id, w);
  }
  let comfort = 0;
  const avoided = [];
  const energy = [];
  for (const [id, x] of warnings) {
    const e = m.energy[id] ?? (x.category === "Energy" ? { label: humanize(id), monthly: x.v / x.n } : null);
    if (e) {
      energy.push({ key: `energy:${id}`, what: e.label, count: x.n, unit: energyUnit(e), formula: `${int(e.monthly)} a month ÷ 30`, why: `One day of the ${qar(e.monthly)} a month the change saves: a single day is counted each time.` });
      continue;
    }
    // A kind the rules do not know is valued at the AI's estimate in the record, with no planned cost known.
    const w = m.warnings[id] ?? (x.v > 0 ? { label: humanize(id), failure: Math.round(x.v / x.n), fix: 0, failureWhy: "the AI's estimate in the record", fixWhy: "no planned cost recorded" } : null);
    if (!w) {
      comfort += x.n;
      continue;
    }
    const breakdown = chance >= 1 ? `Counted as a breakdown costing ${qar(w.failure)}` : `${cap(oddsOf(chance))} such warnings would have become a breakdown costing ${qar(w.failure)}`;
    avoided.push({ key: `warning:${id}`, what: `${w.label}, caught early`, count: x.n, unit: warningUnit(w, chance), failure: w.failure, fix: w.fix, formula: `${fraction(chance)} × ${int(w.failure)}${w.fix ? ` − ${int(w.fix)}` : ""}`, why: `${breakdown} (${w.failureWhy}); the planned fix cost ${w.fix ? qar(w.fix) : "nothing extra"} (${w.fixWhy}), subtracted in full.` });
  }
  for (const line of avoided.sort(byTotal)) add("avoided", line);
  add("avoided", { key: "staff_cover", what: "Shifts covered by the hotel's own standby staff", count: done("staff_cover"), unit: a.agencyShiftPremium, formula: "agency premium", why: `An agency worker would have cost ${qar(a.agencyShiftPremium)} more for the shift.` });
  for (const line of energy.sort(byTotal)) add("energy", line);

  const talks = entries(counts, "talk");
  const guestTalks = sum(talks.filter(([[channel]]) => channel !== "agent").map(([, x]) => x.n));
  const minutesText = (minutes) => `${minutes} min × QAR ${Number(perMinute.toFixed(2))}`;
  add("staff", { key: "talks", what: "Guest conversations handled by the AI", count: guestTalks, unit: rates.minutesPerConversation * perMinute, formula: minutesText(rates.minutesPerConversation), why: `${rates.minutesPerConversation} minutes of a colleague's time each, at QAR ${rates.staffRatePerHour} an hour: phone, WhatsApp, SMS and the lobby avatar. The agents' calls inside missions are not counted here: the missions' minutes below cover them.` });
  add("staff", { key: "self_checkin", what: "Passport self check-ins at the lobby", count: counts["kpi|selfCheckIns"]?.n ?? 0, unit: rates.minutesPerSelfCheckIn * perMinute, formula: minutesText(rates.minutesPerSelfCheckIn), why: `${rates.minutesPerSelfCheckIn} minutes of front-desk time each, at QAR ${rates.staffRatePerHour} an hour.` });
  const work = Object.entries(m.staffMinutes).map(([type, minutes]) => ({ key: `mission:${type}`, what: MISSION_WORK[type] ?? humanize(type), count: done(type), unit: minutes * perMinute, formula: minutesText(minutes), why: `${minutes} minutes of calls, bookings and follow-ups a person would spend, at QAR ${rates.staffRatePerHour} an hour.` }));
  for (const line of work.sort(byTotal)) add("staff", line);

  const callMinutes = Math.round(sum(talks.filter(([[channel]]) => !CHAT.has(channel)).map(([, x]) => x.v)) / 60);
  const allTalks = sum(talks.map(([, x]) => x.n));
  const allMissions = sum(missions.map(([, x]) => x.n));
  const tokens = a.tokensPerTask;
  add("aicost", { key: "call_minutes", what: "AI voice and phone-line minutes", count: callMinutes, countUnit: "min", unit: rates.aiCostPerCallMinute, formula: `QAR ${rates.aiCostPerCallMinute.toFixed(2)} a minute`, why: "Voice Live, the AI voices and the phone line on every call, including the agents' calls to staff, partners and guests inside missions." });
  add("aicost", { key: "model", what: "AI model work: chats, notes, emails, decisions", count: allTalks + allMissions, unit: m.modelCostPerTask, formula: `QAR ${m.modelCostPerTask.toFixed(2)} each`, why: `Every conversation (${int(allTalks)}) and mission (${int(allMissions)}, finished or not), at about ${int(tokens.input)} input and ${int(tokens.output)} output tokens each (QAR ${rates.chatInPerMillion.toFixed(2)} and ${rates.chatOutPerMillion.toFixed(2)} per million), rounded up.` });
  add("aicost", { key: "platform", what: "The Azure platform the hotel runs on", count: days, countUnit: days === 1 ? "day" : "days", unit: m.platformQarPerDay, formula: `$${int(m.platformUsdPerYear)} a year ÷ 365`, why: `Paid every day, whatever the agents do, ${reference("platform") ? "at list prices" : "by the organisation's own figures"}: ${m.platform.map((p) => `${p.label} $${int(p.usd)}`).join(", ")} a year (QAR ${m.qarPerUsd} to the dollar).` });

  const categories = Object.entries(CATEGORIES).map(([key, label]) => ({ key, label, lines: lines[key], subtotal: sum(lines[key].map((l) => l.total)) }));
  const created = sum(categories.filter((c) => c.key !== "aicost").map((c) => c.subtotal));
  const cost = -categories.find((c) => c.key === "aicost").subtotal;
  const staffMinutes = sum(lines.staff.map((l) => l.total)) / perMinute;
  const finished = missions.filter(([[, status]]) => status === "completed");
  return { chance, categories, created, cost, total: created - cost, counts: { guestTalks, missions: sum(finished.map(([, x]) => x.n)), handoffs: Math.round(sum(finished.map(([, x]) => x.v))), warnings: sum([...warnings.values()].map((w) => w.n)), comfort, callMinutes, staffMinutes: Math.round(staffMinutes), extras: sum(extras.map(([, x]) => x.n)), rides: rides?.n ?? 0 } };
}

const yearText = (n) => (Math.abs(n) >= 1e6 ? `QAR ${(n / 1e6).toFixed(2)} million` : qar(n));
const GOODWILL_NOUN = { maintenance: "room faults", it_incident: "Wi-Fi problems", guest_request: "guest requests" };

/** Is it plausible: the yearly value against the hotel's own room revenue, per room and night, and against its AI cost. */
function sanityOf(v, perDay, perYear, record) {
  const { rooms, roomsSold, adr } = record.basis;
  const occupancyPct = rooms && record.days ? Math.round((roomsSold / (rooms * record.days)) * 1000) / 10 : 0;
  // From the factors as shown, so the multiplication can be checked.
  const roomRevenueYear = Math.round(rooms * (occupancyPct / 100) * adr * 365);
  return {
    rooms,
    occupancyPct,
    adr,
    roomRevenueYear,
    pctOfRoomRevenue: roomRevenueYear ? Math.round((perYear / roomRevenueYear) * 1000) / 10 : null,
    perRoomNight: rooms ? Math.round((perDay / rooms) * 100) / 100 : null,
    valuePerQarOfCost: v.cost ? Math.round((v.created / v.cost) * 10) / 10 : null,
    costShare: v.created ? Math.round((v.cost / v.created) * 1000) / 10 : null,
  };
}

/** The paragraph a general manager can read aloud. */
function summaryOf(v, perDay, perYear, s, record) {
  const c = v.counts;
  const { rates, assumptions: a } = valueModel();
  const how = v.chance >= 1 ? "Counting every warning as a breakdown avoided (the top of the range)" : `Counted on the expected basis (the first night of each room resold, ${oddsOf(v.chance)} warnings as a real breakdown, ${shareOf(a.extrasShare)} of the extras the agents booked, staff time at QAR ${rates.staffRatePerHour} an hour)`;
  return `In the last ${record.days} days the agents handled ${int(c.guestTalks)} guest conversations, completed ${int(c.missions)} missions from start to finish with ${int(c.handoffs)} hand-offs between agents and people, booked ${int(c.extras)} extras and acted on ${int(c.warnings)} alerts from the building's sensors. ${how} and after ${qar(v.cost)} of AI and Azure running cost, that is ${qar(v.total)} of value: about ${qar(perDay)} a day. At that pace, about ${yearText(perYear)} a year — that is ${s.pctOfRoomRevenue.toFixed(1)}% of the hotel's room revenue, or QAR ${s.perRoomNight.toFixed(2)} per room per night.`;
}

function scenario(record, chance) {
  const v = valueLines(record.counts, { adr: record.basis.adr, chance, days: record.days });
  const perDay = record.days ? Math.round(v.total / record.days) : 0;
  const perYear = perDay * 365;
  const sanity = sanityOf(v, perDay, perYear, record);
  return { ...v, perDay, perYear, sanity, summary: summaryOf(v, perDay, perYear, sanity, record), assumptions: assumptionsOf(record, chance), notCounted: notCountedOf(v, record) };
}

function assumptionsOf(record, chance) {
  const { adr, roomRevenue, roomsSold } = record.basis;
  const m = valueModel();
  const { rates, assumptions: a } = m;
  const reference = (key) => !m.inputs.changed.includes(key);
  const minutes = [rates.minutesPerConversation, rates.minutesPerSelfCheckIn, ...Object.values(m.staffMinutes)];
  const goodwill = Object.entries(a.goodwillChance).map(([type, c]) => `${oddsOf(c)} ${GOODWILL_NOUN[type] ?? humanize(type).toLowerCase()}`);
  const rateShare = a.lateUntil18RateShare;
  const callCost = reference("aiCostPerCallMinute")
    ? `Voice Live, the AI voices and the phone line, blended ($${(rates.aiCostPerCallMinute / m.qarPerUsd).toFixed(2)}): Azure Communication Services charges $0.30 a minute to Qatar mobiles and $0.23 to landlines, Voice Live about $0.10, and calls coming in less.`
    : `Voice Live, the AI voices and the phone line ($${(rates.aiCostPerCallMinute / m.qarPerUsd).toFixed(2)} a minute): the organisation's own figure.`;
  return [
    { key: "breakdownChance", label: "Chance an equipment warning would have become a breakdown", value: chance >= 1 ? "Every warning (100%)" : odds(chance).endsWith("%") ? odds(chance) : `${odds(chance)} (${Math.round(chance * 100)}%)`, note: chance >= 1 ? "The top of the range: every warning counted as a breakdown avoided, less its planned fix." : "Applied to every warning from the building's sensors, and the planned fix is subtracted in full." },
    { key: "noShowChance", label: "Overdue arrivals who turned out to be no-shows", value: odds(a.noShowChance), note: "Charged the first night under the guarantee policy; Platinum members are left out." },
    { key: "staffRate", label: "Staff cost", value: `QAR ${rates.staffRatePerHour} an hour`, note: `${reference("staffRatePerHour") ? "A five-star colleague's loaded cost" : "A colleague's loaded cost, the organisation's own figure"}: pay, housing, transport and benefits (QAR ${(rates.staffRatePerHour / 60).toFixed(2)} a minute).` },
    { key: "minutes", label: "Minutes people would spend", value: `${Math.min(...minutes)} to ${Math.max(...minutes)} min`, note: [`A guest conversation: ${rates.minutesPerConversation}`, `a passport check-in: ${rates.minutesPerSelfCheckIn}`, ...Object.entries(m.staffMinutes).map(([type, n]) => `${MISSION_WORK[type] ?? humanize(type)}: ${n}`), ...(reference("otherMissionMinutes") ? [] : [`any other mission: ${m.otherMissionMinutes}`])].join(" · ") },
    { key: "extrasShare", label: "Extras the hotel would not have sold without the agents", value: odds(a.extrasShare), note: "Of the dining, spa and laundry the agents booked to guests' bills, at their posted prices." },
    { key: "goodwill", label: "A guest problem left to the usual chase", value: `${qar(a.goodwillCost)} goodwill gesture`, note: `A dining credit, a room move or part of a night, for ${goodwill.join(", ")}.` },
    { key: "partnerMargin", label: "The hotel's margin on partner services", value: `${Math.round(a.partnerMargin * 100)}%`, note: "Airport cars, dhows, florists and photographers the hotel resells to its guests." },
    { key: "adr", label: "Average room rate", value: qar(adr), note: `The record's own: ${qar(roomRevenue)} of room revenue ÷ ${int(roomsSold)} rooms sold in these ${record.days} days.` },
    { key: "lateCheckoutFee", label: "Late check-out fee", value: `${qar(a.lateCheckoutFee)} or ${rateShare === 0.5 ? "half the rate" : `${Math.round(rateShare * 100)}% of the rate`}`, note: `The policy: ${qar(a.lateCheckoutFee)} until 14:00, ${rateShare === 0.5 ? "half the nightly rate" : `${Math.round(rateShare * 100)}% of the nightly rate`} until 18:00 (taken by ${shareOf(a.lateUntil18Share)}).` },
    { key: "agency", label: "An agency worker for one shift", value: `${qar(a.agencyShiftPremium)} extra`, note: "On top of the hotel's own standby colleague." },
    { key: "aiCost", label: "AI and Azure running cost", value: `QAR ${rates.aiCostPerCallMinute.toFixed(2)} a call minute`, note: `${callCost} QAR ${m.modelCostPerTask.toFixed(2)} of AI model tokens per conversation or mission, rounded up; and the Azure platform, $${int(m.platformUsdPerYear)} a year ${reference("platform") ? "at list prices" : "by the organisation's own figures"}.` },
  ];
}

function notCountedOf(v, record) {
  const a = valueModel().assumptions;
  return [
    v.chance >= 1 ? "Anything a breakdown would have cost beyond its estimate." : `Equipment warnings beyond the ${odds(v.chance)} counted as breakdowns avoided (“All warnings” shows the top of the range), and anything a breakdown would have cost beyond its estimate.`,
    "Every night after the first on a resold room.",
    `Late check-out fees from loyalty members, and no-show charges beyond ${oddsOf(a.noShowChance)} overdue arrivals.`,
    `The other ${Math.round((1 - a.extrasShare) * 100)}% of the extras the agents booked, which guests might have bought anyway.`,
    "Meetings, events and group sales the agents prepared but people closed.",
    `${v.counts.comfort ? `${int(v.counts.comfort)} comfort fixes with no money attached, ` : ""}reviews and repeat stays beyond the goodwill counted.`,
  ];
}

/**
 * At full scale: the same hotel with every guest contact going through the agents, day and night, on every channel (a
 * projection on the same rules, from the same record). The work that comes from guests talking to the hotel grows to
 * `conversationsPerOccupiedRoom` AI conversations per occupied room a day: the conversations, the requests, room repairs,
 * Wi-Fi problems, airport cars and designed processes they start, and the goodwill those keep. The building's warnings
 * and energy, the bookings' no-shows, late check-outs and waitlist, staffing, passport check-ins and the extras (already
 * a share of every outlet's sales) stay as measured. The AI's usage grows with the conversations; the platform stays one
 * hotel's. Its Azure bill is the AI's usage plus the platform.
 */
export const FULL_SCALE = Object.freeze({
  get conversationsPerOccupiedRoom() {
    return valueModel().conversationsPerOccupiedRoom;
  },
});
const GROWS = new Set(["talks", "mission:guest_request", "mission:maintenance", "mission:airport_transfer", "mission:it_incident", "mission:custom"]);
const grows = (key) => GROWS.has(key) || key.startsWith("goodwill:");

function fullScaleOf(record, v) {
  const m = valueModel();
  const { rates } = m;
  const perRoom = m.conversationsPerOccupiedRoom;
  const days = record.days || 1;
  const occupiedRooms = record.basis.roomsSold / days;
  const measured = v.counts.guestTalks / days;
  const conversationsPerDay = perRoom * occupiedRooms;
  const factor = measured ? Math.max(1, conversationsPerDay / measured) : 1;
  const perMinute = rates.staffRatePerHour / 60;
  const year = (x) => Math.round((x / days) * 365);
  let created = 0;
  let usage = 0;
  let platform = 0;
  let staffMinutes = 0;
  let missions = 0;
  // The AI's usage by kind (voice and the phone line; the models), for the Azure bill's breakdown.
  const usageBy = {};
  const countBy = {};
  // What the value is made of, and where the staff minutes come from, so every headline can be taken apart.
  const createdBy = {};
  const staffBy = { conversations: 0, missions: 0, checkIns: 0 };
  for (const c of v.categories) {
    for (const line of c.lines) {
      if (c.key === "aicost") {
        if (line.key === "platform") platform -= line.total;
        else {
          usage -= line.total * factor;
          usageBy[line.key] = (usageBy[line.key] ?? 0) - line.total * factor;
          countBy[line.key] = (countBy[line.key] ?? 0) + line.count * factor;
        }
        continue;
      }
      const k = grows(line.key) ? factor : 1;
      created += line.total * k;
      createdBy[c.key] = (createdBy[c.key] ?? 0) + line.total * k;
      if (c.key === "staff") {
        const minutes = (line.total * k) / perMinute;
        staffMinutes += minutes;
        if (line.key.startsWith("mission:")) {
          missions += line.count * k;
          staffBy.missions += minutes;
        } else staffBy[line.key === "talks" ? "conversations" : "checkIns"] += minutes;
      }
    }
  }
  const cost = usage + platform;
  const handoffsPerMission = v.counts.missions ? v.counts.handoffs / v.counts.missions : 0;
  const s = sanityOf({ created, cost }, Math.round((created - cost) / days), year(created - cost), record);
  const usd = (qarPerYear) => Math.round(qarPerYear / m.qarPerUsd);
  const azureUsd = usd(year(cost));
  const conversationsPerYear = Math.round(conversationsPerDay * 365);
  const occupiedNights = occupiedRooms * 365;
  return {
    conversationsPerOccupiedRoom: perRoom,
    occupiedRooms: Math.round(occupiedRooms),
    measuredConversationsPerDay: Math.round(measured * 10) / 10,
    factor: Math.round(factor * 10) / 10,
    perDay: { conversations: Math.round(conversationsPerDay), missions: Math.round(missions / days), staffHours: Math.round(staffMinutes / 60 / days), callMinutes: Math.round((v.counts.callMinutes * factor) / days) },
    perYear: { conversations: conversationsPerYear, missions: year(missions), handoffs: year(missions * handoffsPerMission), staffHours: year(staffMinutes / 60), callMinutes: year(v.counts.callMinutes * factor), modelTasks: year(countBy.model ?? 0), created: year(created), aiUsage: year(usage), platform: year(platform), cost: year(cost), total: year(created - cost) },
    handoffsPerMission: Math.round(handoffsPerMission * 10) / 10,
    // Value created ÷ the AI and Azure cost (perYear.created ÷ perYear.cost); perYear.total is created − cost.
    valuePerQarOfCost: s.valuePerQarOfCost,
    pctOfRoomRevenue: s.pctOfRoomRevenue,
    // The value created, category by category (before the AI and Azure cost), and the staff hours by where they come from.
    byCategory: v.categories.filter((c) => c.key !== "aicost").map((c) => ({ key: c.key, label: c.label, perYear: year(createdBy[c.key] ?? 0) })),
    staffHoursBy: { conversations: year(staffBy.conversations / 60), missions: year(staffBy.missions / 60), checkIns: year(staffBy.checkIns / 60) },
    minutesPerConversation: rates.minutesPerConversation,
    minutesPerMission: missions ? Math.round(staffBy.missions / missions) : null,
    fullTimeRoles: Math.round(year(staffMinutes / 60) / rates.hoursPerFullTimeRole),
    hoursPerFullTimeRole: rates.hoursPerFullTimeRole,
    // The same year per occupied room-night (QAR), the unit an owner can check against the room rate.
    perOccupiedRoomNight: occupiedNights ? { created: Math.round((year(created) / occupiedNights) * 100) / 100, cost: Math.round((year(cost) / occupiedNights) * 100) / 100, net: Math.round((year(created - cost) / occupiedNights) * 100) / 100 } : null,
    // The hotel's Azure bill: the AI's usage plus the platform, and what it comes to per occupied room-night, per
    // conversation and against the room revenue (so it can be checked against what the hotel earns).
    azure: {
      usdPerYear: azureUsd,
      aiUsageUsd: usd(year(usage)),
      voiceUsd: usd(year(usageBy.call_minutes ?? 0)),
      modelsUsd: usd(year(usageBy.model ?? 0)),
      platformUsd: m.platformUsdPerYear,
      platform: m.platform,
      perOccupiedRoomNightUsd: occupiedNights ? Math.round((azureUsd / occupiedNights) * 100) / 100 : null,
      perConversationUsd: conversationsPerYear ? Math.round((azureUsd / conversationsPerYear) * 100) / 100 : null,
      pctOfRoomRevenue: s.roomRevenueYear ? Math.round((year(cost) / s.roomRevenueYear) * 1000) / 10 : null,
      perCallMinuteUsd: Math.round((rates.aiCostPerCallMinute / m.qarPerUsd) * 100) / 100,
    },
    basis: `Every guest contact through the agents, 24/7: ${perRoom} AI conversations per occupied room a day, ${m.inputs.changed.includes("conversationsPerOccupiedRoom") ? "the organisation's own figure" : "the bottom of the 2 to 5 guest contacts a luxury hotel handles"} (${Math.round(conversationsPerDay)} a day; ${Math.round(measured)} a day in the record, ×${(Math.round(factor * 10) / 10).toFixed(1)}). The requests, repairs, Wi-Fi problems, airport cars and processes guests start grow with them, and so does the AI's usage; the building, the bookings, staffing, check-ins and extras stay as measured.`,
  };
}

/** A record's value by the rules as they stand: on the expected basis, with every warning as a breakdown, and at full scale. */
export function valueOfRecord(record) {
  const expected = scenario(record, valueModel().assumptions.breakdownChance);
  return { expected, allWarnings: scenario(record, 1), fullScale: fullScaleOf(record, expected) };
}

class ValueLedger extends EventEmitter {
  #record = null;
  #loading = null;

  constructor() {
    super();
    // The value lines are worked out on every read; a record built from the model (whose generator uses the value model
    // too) is built again, while the Eventhouse's counts do not depend on it. Every console is told.
    onValueModelChange(() => {
      if (this.#record?.source !== "fabric") this.#record = null;
      this.emit("change");
    });
  }

  /** The last 90 complete hotel days (cached for the hotel day): from Microsoft Fabric when it answers, else the model. */
  async history() {
    const anchor = hotelToday();
    if (this.#record?.anchor === anchor && (this.#record.source === "fabric" || Date.now() - this.#record.at < 10 * 60_000)) return this.#record;
    this.#loading ??= this.#load(anchor).finally(() => (this.#loading = null));
    return this.#loading;
  }

  async #load(anchor) {
    const from = addDays(anchor, -DAYS);
    let note = `Microsoft Fabric is not connected here: the ${DAYS} days come from the same record the Eventhouse was filled from.`;
    if (fabric.enabled) {
      try {
        const byDay = new Map();
        for (const r of await fabric.query(countsQuery(from, anchor), { timeoutMs: 25_000 })) bump(countsOf(byDay, r.Day), r.Key, r.N, r.V);
        const kpiDays = [...byDay.values()].filter((c) => c["kpi|roomsSold"]).length;
        if (kpiDays >= (DAYS * 2) / 3) return (this.#record = { anchor, at: Date.now(), ...recordOf(byDay, from, anchor, "fabric", `Microsoft Fabric · ${fabric.database}: HotelMissions(), HotelDetections(), HotelConversations() and HotelKpis()`) });
        note = `Microsoft Fabric has ${kpiDays} of the last ${DAYS} days: the ${DAYS} days come from the same record the Eventhouse was filled from.`;
      } catch (error) {
        note = `Microsoft Fabric could not be read (${String(error.message).slice(0, 80)}): the ${DAYS} days come from the same record the Eventhouse was filled from.`;
      }
    }
    return (this.#record = { anchor, at: Date.now(), ...recordOf(modelCounts(anchor), from, anchor, "model", note) });
  }

  /**
   * Everything the value screens show: the last 90 complete days line by line (on the expected basis, and with every
   * warning as a breakdown for the range), the day and the year, the assumptions, what is left out, the sanity check,
   * today, the same hotel at full scale, and whose figures they are all worked out from.
   */
  async ledger() {
    const record = await this.history();
    const m = valueModel();
    const { expected, allWarnings, fullScale } = valueOfRecord(record);
    return {
      at: new Date().toISOString(),
      period: { from: record.from, to: record.to, days: record.days, source: record.source, note: record.note },
      last90: expected,
      scenarios: { expected, allWarnings },
      today: todayLedger(),
      days: record.byDay.map(({ date, counts }) => ({ date, total: valueLines(counts, { adr: record.basis.adr }).total })),
      basis: record.basis,
      categories: CATEGORIES,
      rates: { ...m.rates },
      missionMinutes: { ...m.staffMinutes },
      fullScale,
      // The headline, as every screen shows it.
      total90: expected.total,
      runRate: { perDay: expected.perDay, perYear: expected.perYear },
      inputs: m.inputs,
    };
  }

  /** The last `days` complete hotel days of the same record by the same rules (the reports' periods; 90 = the ledger). */
  async period(days) {
    const record = await this.history();
    const to = record.anchor;
    const sub = recordOf(new Map(record.byDay.map((d) => [d.date, d.counts])), addDays(to, -days), to, record.source, record.note);
    const v = scenario(sub, valueModel().assumptions.breakdownChance);
    const daily = sub.byDay.map(({ date, counts }) => {
      const d = valueLines(counts, { adr: sub.basis.adr });
      return { date, created: d.created, cost: d.cost, total: d.total };
    });
    return { period: { from: sub.from, to: sub.to, days: sub.days, source: sub.source, note: sub.note }, basis: sub.basis, ...v, daily, inputs: valueInputs() };
  }
}

export const valueLedger = new ValueLedger();

/** Streams each completed mission's value to Fabric (ValueEvents) once, and the day's AI cost every hour. */
export function streamValue() {
  const written = new Set(workflows.list().filter((w) => DONE.has(w.status)).map((w) => w.id));
  workflows.on("workflow", (w) => {
    if (!DONE.has(w.status) || written.has(w.id)) return;
    written.add(w.id);
    const rows = missionValue(w).map((item, i) => ({ Timestamp: item.at, EventId: `${w.id}-${i + 1}`, Category: item.category, Kind: item.category === "aicost" ? "cost" : "value", Label: item.label, AmountQar: Math.round(item.amount), MissionId: w.id, Agent: item.agent ?? "", GuestId: item.guestId ?? "" }));
    if (rows.length) fabric.write("ValueEvents", rows);
    valueLedger.emit("change");
  });
  workflows.on("reset", () => written.clear());
  let lastCost = 0;
  setInterval(() => {
    const cost = todayLedger().byCategory.aicost;
    if (cost !== lastCost) {
      fabric.write("ValueEvents", { Timestamp: new Date().toISOString(), EventId: `AICOST-${hotelToday()}-${new Date().getUTCHours()}`, Category: "aicost", Kind: "cost", Label: "AI and telephony cost so far today", AmountQar: cost, MissionId: "", Agent: "", GuestId: "" });
      lastCost = cost;
    }
  }, 60 * 60_000).unref();
}
