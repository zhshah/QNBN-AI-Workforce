import { EventEmitter } from "node:events";
import { hhmm, hotelClock, parseTime } from "./clock.js";
import { crm, hotelToday, isAutopilot } from "./crm.js";
import { designer } from "./designer.js";
import { industry } from "./industry.js";
import { forecast, nightOccupancy, occupiesNight, TOTAL_ROOMS, waitlist } from "./inventory.js";
import { AGENTS } from "./personas.js";
import { reservations } from "./reservations.js";
import { assignRoom } from "./checkin.js";
import { ARRIVAL_GRACE_MINUTES } from "./playbooks/lateArrival.js";
import { CHECKOUT_GRACE_MINUTES, CHECKOUT_MINUTES } from "./playbooks/lateCheckout.js";
import { dayOf, workflows } from "./workflows.js";
import { agentAccess, AUTONOMY_LEVELS } from "./agent-access.js";
import { agentJobs } from "./agent-jobs.js";
import { rates } from "./rates.js";

const missionFor = (list, type, guestId) => list.find((w) => w.type === type && w.guestId === guestId && w.status !== "cancelled") ?? null;
// The watch starts each mission once per demo day: one an operator cancelled is not started again (the dashboard can).
const startedToday = (list, type, guestId) => list.some((w) => w.type === type && w.guestId === guestId);
const brief = (w) => (w ? { id: w.id, status: w.status, statusText: w.statusText } : null);
// Timed processes from the Designer (switched on, at a time of day) on today's upcoming list: the schedule starts them
// (server/designer-schedule.js).
const timedScenarios = (list) => designer.editionScenarios().filter((s) => s.trigger.type === "clock" && s.trigger.armed && s.trigger.at && !list.some((w) => w.type === "custom" && w.data.scenarioId === s.id && w.status !== "cancelled"));

/** Rooms kept tonight for guests arriving without one yet: the room check-in would give each, none given twice. */
function keptRooms(guests, today) {
  let list = guests;
  const kept = [];
  for (const g of guests) {
    const b = g.booking;
    if (!b || b.roomNumber || b.status !== "Reserved" || !occupiesNight(b, today)) continue;
    const room = assignRoom(g, list);
    if (!room) continue;
    kept.push(room);
    list = [...list, { ...g, id: `${g.id}|kept`, booking: { ...b, roomNumber: room } }];
  }
  return kept;
}

function arrivals(guests, today, now, list) {
  return guests
    .filter((g) => g.booking.checkIn === today)
    .map((g) => {
      const b = g.booking;
      const eta = parseTime(b.arrival?.eta);
      const mission = missionFor(list, "late_arrival", g.id);
      let status;
      if (b.status === "NoShow") status = "no_show";
      else if (b.status === "CheckedIn" || b.status === "CheckedOut") status = "arrived";
      else if (b.lateArrival) status = "late_hold";
      else if (eta == null || now < eta) status = "expected";
      else if (now < eta + ARRIVAL_GRACE_MINUTES) status = "due";
      else status = "overdue";
      return {
        guestId: g.id,
        name: g.fullName,
        tier: g.loyalty.tier,
        roomType: b.roomType,
        roomNumber: b.roomNumber,
        nights: Math.round((new Date(b.checkOut) - new Date(b.checkIn)) / 86_400_000),
        eta: eta == null ? null : hhmm(eta),
        flight: b.arrival?.flight ?? null,
        status,
        minutesLate: eta != null && now > eta && ["due", "overdue"].includes(status) ? now - eta : null,
        watchAt: eta == null ? null : hhmm(eta + ARRIVAL_GRACE_MINUTES),
        mission: brief(mission),
      };
    })
    .sort((a, b) => (a.eta ?? "99").localeCompare(b.eta ?? "99"));
}

function departures(guests, today, now, list) {
  return guests
    .filter((g) => g.booking.checkOut === today && ["CheckedIn", "CheckedOut"].includes(g.booking.status))
    .map((g) => {
      const b = g.booking;
      const mission = missionFor(list, "late_checkout", g.id);
      let status;
      if (b.status === "CheckedOut") status = "departed";
      else if (b.lateCheckout?.status === "confirmed") status = "late_checkout";
      else if (now < CHECKOUT_MINUTES) status = "due";
      else if (now < CHECKOUT_MINUTES + CHECKOUT_GRACE_MINUTES) status = "check_out_time";
      else status = "overdue";
      return { guestId: g.id, name: g.fullName, tier: g.loyalty.tier, roomType: b.roomType, roomNumber: b.roomNumber, status, until: b.lateCheckout?.time ?? null, watchAt: hhmm(CHECKOUT_MINUTES + CHECKOUT_GRACE_MINUTES), mission: brief(mission) };
    });
}

/** Rate changes the AI agents were asked for that wait for their designated approver. */
export function pendingRateChanges() {
  return workflows
    .list()
    .filter((w) => w.type === "rate_change" && w.status === "awaiting_approval")
    .map((w) => ({ missionId: w.id, kind: w.data.change.kind, roomType: w.data.change.roomType, nights: w.data.change.nights, nightsText: w.data.change.nightsText, guestName: w.data.change.guestName ?? null, ref: w.data.change.ref ?? null, current: w.data.policy.current, rate: w.data.change.rate, changePct: w.data.policy.changePct, approver: w.data.approver?.name ?? null, requester: w.data.requester?.name ?? null, agent: w.lead, agentName: AGENTS[w.lead]?.name ?? w.lead, clock: w.clock }));
}

/** Everything the "Hotel today" dashboard shows, computed from the booking system, the missions and the hotel clock. */
export function hotelSnapshot() {
  const today = hotelToday();
  const guests = crm.list();
  const now = hotelClock.minutes();
  // Missions keep their history across days: the dashboard and the watch look at today's.
  const list = workflows.list().filter((w) => dayOf(w.createdAt) === today);
  const tonight = nightOccupancy(guests, today);
  // The autopilot's guests and waitlist callers have their own missions: the board and the AI watch follow the featured ones.
  const featured = guests.filter((g) => !isAutopilot(g));
  const arrivalRows = arrivals(featured, today, now, list);
  const departureRows = departures(featured, today, now, list);
  const waitlistRows = waitlist()
    .filter((entry) => !entry.autopilot)
    .map((entry) => {
      const offer = list.find((w) => w.type === "waitlist_offer" && w.data.entry.id === entry.id && w.status !== "cancelled");
      const free = tonight.byType.find((t) => t.roomType === entry.roomType)?.available ?? 0;
      const status = offer ? (offer.data.booking ? "booked" : offer.status === "completed" ? "declined" : "offering") : free > 0 ? "match" : "waiting";
      return { id: entry.id, name: `${entry.title} ${entry.firstName} ${entry.lastName}`, roomType: entry.roomType, nights: entry.nights, maxRate: entry.maxRate, notes: entry.notes, free, status, mission: brief(offer) };
    });
  const lateArrivals = list.filter((w) => w.type === "late_arrival");
  const revenue = [
    ...lateArrivals.filter((w) => w.data.noShow && !w.data.noShow.waived).map((w) => ({ label: `No-show charge · ${w.guestName}`, amount: w.data.noShow.fee })),
    ...list.filter((w) => w.type === "waitlist_offer" && w.data.booking).map((w) => ({ label: `Waitlist resale · ${w.data.entry.name}`, amount: w.data.booking.total })),
    ...list.filter((w) => w.type === "late_checkout" && w.data.plan?.fee).map((w) => ({ label: `Late check-out · ${w.guestName}`, amount: w.data.plan.fee })),
    ...list.filter((w) => w.type === "frontier_group" && w.data.groupBooking).map((w) => ({ label: `Stranded group · ${w.data.request.company}`, amount: w.data.groupBooking.total })),
    ...list.filter((w) => w.type === "frontier_occasion" && w.data.charge?.revenue).map((w) => ({ label: `Special occasion · ${w.guestName}`, amount: w.data.charge.revenue.total })),
  ];
  const scenarios = [
    ...departureRows.filter((d) => ["due", "check_out_time"].includes(d.status) && !d.mission).map((d) => ({ kind: "late_checkout", at: d.watchAt, minutes: CHECKOUT_MINUTES + CHECKOUT_GRACE_MINUTES + 1, label: "Overdue check-out", guest: d.name, agent: AGENTS.operations.name })),
    ...arrivalRows.filter((a) => ["expected", "due"].includes(a.status) && a.eta && !a.mission).map((a) => ({ kind: "late_arrival", at: a.watchAt, minutes: parseTime(a.eta) + ARRIVAL_GRACE_MINUTES + 1, label: "Late arrival", guest: a.name, agent: AGENTS.frontoffice.name })),
    ...timedScenarios(list).map((s) => ({ kind: "designed", at: s.trigger.at, minutes: parseTime(s.trigger.at), label: s.name, guest: s.subject.guestId ? (crm.get(s.subject.guestId)?.fullName ?? null) : null, agent: AGENTS[s.leadAgent]?.name })),
  ]
    .filter((s) => s.minutes > now && s.minutes < 24 * 60 && !hotelClock.watchHeld)
    .sort((a, b) => a.minutes - b.minutes);

  return {
    date: today,
    clock: hotelClock.view(),
    rules: { arrivalGraceMinutes: ARRIVAL_GRACE_MINUTES, checkout: hhmm(CHECKOUT_MINUTES), checkoutGraceMinutes: CHECKOUT_GRACE_MINUTES },
    rooms: TOTAL_ROOMS,
    tonight,
    // The rooms taken tonight (the live hotel lights their windows): the reservation ledger's, and the rooms kept for
    // guests arriving without one yet. Then the ledger's day in numbers.
    occupiedRooms: [...new Set([...reservations.occupancyByType(today).numbers, ...keptRooms(guests, today)])].sort(),
    ledger: reservations.stats(today, now),
    forecast: forecast(guests, today, 7).map(({ night, sold, rooms, occupancy }) => ({ night, sold, rooms, occupancy })),
    arrivals: arrivalRows,
    departures: departureRows,
    waitlist: waitlistRows,
    rates: rates.board(pendingRateChanges()),
    scenarios,
    kpis: {
      arrivalsExpected: arrivalRows.filter((a) => !["arrived", "no_show"].includes(a.status)).length,
      arrived: arrivalRows.filter((a) => a.status === "arrived").length,
      late: arrivalRows.filter((a) => ["due", "overdue", "late_hold"].includes(a.status)).length,
      noShows: arrivalRows.filter((a) => a.status === "no_show").length,
      roomNightsReleased: lateArrivals.reduce((sum, w) => sum + (w.data.noShow?.nights ?? 0), 0),
      departuresDue: departureRows.filter((d) => d.status !== "departed").length,
      revenueProtected: revenue.reduce((sum, r) => sum + r.amount, 0),
      revenue,
      autopilotMissions: list.filter((w) => w.trigger === "watch").length,
    },
    watch: list.filter((w) => w.trigger === "watch").map((w) => ({ id: w.id, type: w.type, lead: w.lead, title: w.title, clock: w.clock, status: w.status, statusText: w.statusText })),
  };
}

/**
 * The AI watch: Reem (front office) and Yousef (operations) check the hotel clock and start missions when an arrival
 * is two hours overdue or a room is still occupied 30 minutes after check-out. Emits "change" so consoles refresh.
 */
class HotelWatch extends EventEmitter {
  #queue = Promise.resolve();
  #held = new Set();

  start() {
    const check = () => {
      this.#queue = this.#queue.then(() => this.#check()).catch((error) => console.error("[watch]", error.message));
    };
    setInterval(check, 5000);
    hotelClock.on("change", check);
    check();
  }

  async #check() {
    // A showcase day: the autopilot runs the day and the watch starts nothing (its missions would ring real phones).
    if (!hotelClock.autopilot || hotelClock.watchHeld) return;
    const snapshot = hotelSnapshot();
    const list = workflows.list().filter((w) => dayOf(w.createdAt) === snapshot.date);
    // An edition whose customers have no stays (an industry pack with bookingWatch: false, such as Telecommunications)
    // runs only its own timed processes: no overdue check-outs or late arrivals from the hotel's bookings.
    const bookings = industry.active().bookingWatch !== false;
    for (const row of bookings ? snapshot.departures.filter((d) => d.status === "overdue" && !startedToday(list, "late_checkout", d.guestId)) : []) {
      if (!this.#mayStart("operations", `room ${row.roomNumber} not vacated after check-out`)) continue;
      const guest = crm.get(row.guestId);
      const w = await workflows.start("late_checkout", { guest, trigger: "watch" });
      console.log(`[watch] ${hotelClock.hhmm()} room ${row.roomNumber} not vacated -> ${w.id}`);
    }
    for (const row of bookings ? snapshot.arrivals.filter((a) => a.status === "overdue" && !startedToday(list, "late_arrival", a.guestId)) : []) {
      if (!this.#mayStart("frontoffice", `${row.name} ${row.minutesLate} min late`)) continue;
      const guest = crm.get(row.guestId);
      const w = await workflows.start("late_arrival", { guest, trigger: "watch" });
      console.log(`[watch] ${hotelClock.hhmm()} ${row.name} ${row.minutesLate} min late -> ${w.id}`);
    }
  }

  // A Supervised or Advisory lead agent, or one whose job rules keep the AI watch away (or it is outside its hours), does
  // not start work by itself: noted once a day, left to a person.
  #mayStart(agent, what) {
    const job = agentJobs.accepts(agent, "watch");
    const { level } = agentAccess.autonomy(agent);
    if (job.ok && level === "autonomous") return true;
    const key = `${hotelToday()}|${agent}|${what}`;
    if (!this.#held.has(key)) {
      this.#held.add(key);
      if (!job.ok) agentJobs.log({ agent, trigger: "watch", outcome: "held", what: `start work on ${what}`, reason: job.reason });
      else agentAccess.log({ agent, op: "autonomy", outcome: "held", what: `start work on ${what} (set to ${AUTONOMY_LEVELS[level].label}: left to a person)` });
    }
    return false;
  }
}

export const hotelWatch = new HotelWatch();
