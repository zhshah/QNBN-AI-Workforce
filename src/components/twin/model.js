// The live hotel's 3D layer reads the same data as every other screen (guests and bookings, the hotel snapshot, missions,
// calls and messages) and turns it into what the scene draws. It keeps no data of its own.
import { FINAL } from "../team.js";

export const FLOORS = Array.from({ length: 25 }, (_, i) => i + 4);
// Rooms per floor (room numbers FF01 to FF12): six windows on the front face, six on the side face.
export const SLOTS = 12;
export const FACE = 6;
export const TOWER = { x: -3.4, z: -4.8, w: 6.4, d: 4.4, podiumH: 1.4, floorH: 0.3 };
export const TOWER_TOP = TOWER.podiumH + FLOORS.length * TOWER.floorH;

export const ROOM_STATUS = {
  issue: { label: "Issue being fixed", color: "#ff3b5c", tone: "bad" },
  overdue: { label: "Check-out overdue", color: "#ff6b3d", tone: "bad" },
  departing: { label: "Checks out today", color: "#ffa53d", tone: "warn" },
  late: { label: "Late check-out agreed", color: "#b48cff", tone: "info" },
  inhouse: { label: "Featured guest in house", color: "#ffc21f", tone: "ok" },
  departed: { label: "Departed · to clean", color: "#56d0e0", tone: "info" },
  occupied: { label: "Occupied", color: "#ece0c4", tone: "muted" },
  vacant: { label: "Vacant · ready to sell", color: "#58779f", tone: "muted" },
};

// The same floors as the server's layout (server/seed-data.js FLOORS_BY_TYPE): the top floor of each room type.
const FLOOR_TYPES = [
  [12, "Deluxe City View King"],
  [19, "Deluxe Sea View King"],
  [23, "Executive Club Room"],
  [25, "Family Suite"],
  [27, "Junior Suite"],
  [28, "Royal Suite"],
];
const typeOfFloor = (floor) => FLOOR_TYPES.find(([top]) => floor <= top)?.[1] ?? "Deluxe City View King";
const pad = (n) => String(n).padStart(2, "0");

export function slotOf(roomNumber) {
  const digits = String(roomNumber ?? "").replace(/\D/g, "").padStart(4, "0");
  const floor = Number(digits.slice(0, -2));
  const index = Number(digits.slice(-2));
  if (!FLOORS.includes(floor) || !index) return null;
  return { floor, slot: (index - 1) % SLOTS };
}

/** Where a room's window sits on the tower, and which way it faces. */
export function windowPlace(floor, slot) {
  const y = TOWER.podiumH + (floor - FLOORS[0]) * TOWER.floorH + TOWER.floorH / 2;
  if (slot < FACE) return { position: [TOWER.x - TOWER.w / 2 + (slot + 0.5) * (TOWER.w / FACE), y, TOWER.z + TOWER.d / 2 + 0.03], face: "front", width: (TOWER.w / FACE) * 0.8 };
  return { position: [TOWER.x + TOWER.w / 2 + 0.03, y, TOWER.z + TOWER.d / 2 - (slot - FACE + 0.5) * (TOWER.d / FACE)], face: "side", width: (TOWER.d / FACE) * 0.8 };
}

const ISSUE_TYPES = new Set(["maintenance", "it_incident"]);

/** Every room in the model: the demo guests' rooms from their bookings, the rooms the reservation ledger has tonight, the rest vacant. */
export function buildRooms({ guests, hotel, workflows }) {
  const today = hotel?.date;
  const departures = new Map((hotel?.departures ?? []).map((d) => [d.guestId, d]));
  const byKey = new Map();
  for (const g of guests) {
    const b = g.booking;
    const at = b.roomNumber ? slotOf(b.roomNumber) : null;
    if (!at) continue;
    let base = null;
    if (b.status === "CheckedOut" && b.checkOut === today) base = "departed";
    else if (b.status === "CheckedIn") {
      const d = departures.get(g.id);
      base = !d ? "inhouse" : d.status === "overdue" ? "overdue" : d.status === "late_checkout" ? "late" : "departing";
    }
    if (!base) continue;
    const mission = workflows.find((w) => w.guestId === g.id && ISSUE_TYPES.has(w.type) && !FINAL.has(w.status)) ?? null;
    const key = `${at.floor}-${at.slot}`;
    byKey.set(key, { key, ...at, number: b.roomNumber, roomType: b.roomType, status: mission ? "issue" : base, base, guestId: g.id, missionId: mission?.id ?? null });
  }
  const occupied = new Set(hotel?.occupiedRooms ?? []);
  const rooms = [...byKey.values()];
  for (const floor of FLOORS) {
    for (let slot = 0; slot < SLOTS; slot++) {
      const key = `${floor}-${slot}`;
      if (byKey.has(key)) continue;
      const number = `${pad(floor)}${pad(slot + 1)}`;
      rooms.push({ key, floor, slot, number, roomType: typeOfFloor(floor), status: occupied.has(number) ? "occupied" : "vacant", base: null, guestId: null, missionId: null });
    }
  }
  return rooms;
}

/** Where each AI agent works on the campus, and the building it works in. */
export const STATIONS = {
  concierge: { x: -7.1, z: 1.2, building: "lobby", place: "Lobby · avatar concierge" },
  frontoffice: { x: 0.5, z: 1.2, building: "lobby", place: "Lobby · front office" },
  operations: { x: 6.2, z: -5.4, building: "engineering", place: "Engineering & housekeeping" },
  it: { x: 10.4, z: -0.2, building: "it", place: "IT & network room" },
  finance: { x: 7.8, z: 5.6, building: "finance", place: "Finance & purchasing" },
  hr: { x: -11.2, z: -3.4, building: "hr", place: "People & HR" },
  transport: { x: -10.6, z: 4.4, building: "garage", place: "Transport · limousine bay" },
};

// Agents made in the Agent Studio work at desks on the forecourt, in front of the lobby.
const STUDIO_DESKS = [
  { x: -1.6, z: 6.8 },
  { x: -0.6, z: 10.2 },
  { x: -5.0, z: 9.4 },
  { x: 3.0, z: 12.0 },
];

/** Where every agent of the team works: the built-in posts, and a lobby desk for each agent from the Agent Studio. */
export function stationsOf(team) {
  const out = { ...STATIONS };
  team.agents.filter((a) => !STATIONS[a.key]).forEach((a, i) => (out[a.key] = { ...STUDIO_DESKS[i % STUDIO_DESKS.length], building: "lobby", place: "Lobby · Agent Studio desk" }));
  return out;
}

export const BUILDINGS = [
  { key: "engineering", label: "Engineering & Housekeeping", x: 6.2, z: -7.4, w: 4.2, d: 2.6, h: 1.5, agent: "operations" },
  { key: "it", label: "IT & Network", x: 12.6, z: -1.4, w: 2.6, d: 2.4, h: 1.3, agent: "it" },
  { key: "finance", label: "Finance & Purchasing", x: 9.8, z: 4.2, w: 3.2, d: 2.4, h: 1.6, agent: "finance" },
  { key: "hr", label: "People & HR", x: -13, z: -4.6, w: 3, d: 2.4, h: 1.4, agent: "hr" },
  { key: "garage", label: "Limousine bay", x: -13, z: 4.2, w: 3.4, d: 3, h: 1.2, agent: "transport" },
];

const ACTIVE_STATUS = new Set(["running", "waiting"]);

/** What each agent is doing right now: on a call, working on a mission step, or idle. */
export function agentStates(team, workflows, calls) {
  const states = Object.fromEntries(team.agents.map((a) => [a.key, { state: "idle", task: null, missionId: null, missions: 0, call: null }]));
  for (const w of workflows) {
    if (FINAL.has(w.status)) continue;
    if (states[w.lead]) states[w.lead].missions += 1;
    const step = w.steps.find((s) => ACTIVE_STATUS.has(s.status));
    const actor = step ? (step.actor === "booking" ? w.lead : step.actor) : w.lead;
    const s = states[actor];
    if (s && s.state === "idle") Object.assign(s, { state: "working", task: step?.title ?? w.statusText, missionId: w.id });
  }
  for (const c of calls) {
    const s = states[c.agentKey];
    if (s && c.status !== "ended") Object.assign(s, { state: "call", call: c, task: `On a call with ${c.counterpart ?? c.guestName ?? "a caller"}`, missionId: c.workflowId ?? s.missionId });
  }
  return states;
}

/** A mission's relay between agents (in the order they worked), for the arcs drawn between their posts. */
export function relayOf(w, agentKeys) {
  const chain = [];
  for (const step of w.steps) {
    if (!["done", "running", "waiting"].includes(step.status)) continue;
    const actor = step.actor === "booking" ? w.lead : step.actor;
    if (agentKeys.has(actor) && chain.at(-1) !== actor) chain.push(actor);
  }
  if (!chain.length && agentKeys.has(w.lead)) chain.push(w.lead);
  return chain;
}

/** Progress of a mission, 0 to 1. */
export function progressOf(w) {
  if (FINAL.has(w.status)) return 1;
  const steps = w.steps.filter((s) => s.status !== "skipped");
  return steps.length ? steps.filter((s) => s.status === "done").length / steps.length : 0;
}

/** Guests travelling to the hotel now (due within three hours, due or late), placed along the airport road by how soon they are due. */
export function arrivalsOnRoad(hotel, minutesNow) {
  return (hotel?.arrivals ?? [])
    .filter((a) => ["expected", "due", "overdue", "late_hold"].includes(a.status))
    .map((a) => {
      const [h, m] = (a.eta ?? "").split(":").map(Number);
      const eta = Number.isFinite(h) ? h * 60 + m : null;
      const left = eta == null ? null : Math.round(eta - minutesNow);
      // Three hours out at the airport end; due now at the hotel's entrance.
      const t = a.status === "overdue" || a.status === "late_hold" ? 0.06 : left == null ? 0.1 : Math.min(0.9, Math.max(0.08, 0.9 - (left / 180) * 0.82));
      return { ...a, t, minutesLeft: left };
    })
    .filter((a) => a.status !== "expected" || a.minutesLeft == null || a.minutesLeft <= 180);
}

/** The guest's stay as a journey: the steps a tracking view shows, with where the guest is now. */
export function journeyOf(guest, { hotel, workflows, conversations }) {
  const b = guest.booking;
  const today = hotel?.date;
  const arrival = (hotel?.arrivals ?? []).find((a) => a.guestId === guest.id);
  const departure = (hotel?.departures ?? []).find((d) => d.guestId === guest.id);
  const talks = conversations.filter((c) => c.guestId === guest.id);
  const missions = workflows.filter((w) => w.guestId === guest.id);
  const preArrival = talks.find((c) => c.purpose === "pre_arrival" || /pre-arrival/i.test(c.purposeLabel ?? ""));
  const steps = [
    { key: "booked", label: "Booked", detail: b.confirmation },
    { key: "confirmed", label: "Pre-arrival", detail: preArrival ? "Call done" : b.checkInConfirmed || b.arrival?.confirmed ? "Confirmed" : "Pending" },
    { key: "travel", label: "Travelling", detail: b.arrival?.flight ? `${b.arrival.flight}${b.arrival.eta ? ` · ETA ${b.arrival.eta}` : ""}` : (b.arrival?.eta ?? "—") },
    { key: "inhouse", label: "In house", detail: b.roomNumber ? `Room ${b.roomNumber}` : "Room on arrival" },
    { key: "services", label: "AI services", detail: `${talks.length} talk${talks.length === 1 ? "" : "s"} · ${missions.length} mission${missions.length === 1 ? "" : "s"}` },
    { key: "checkout", label: "Check-out", detail: departure?.until ? `Late · ${departure.until}` : b.checkOut === today ? "Today" : b.checkOut },
  ];
  let current = 0;
  if (b.status === "CheckedOut") current = 6;
  else if (b.status === "NoShow" || b.status === "Cancelled") current = 2;
  else if (b.status === "CheckedIn") current = departure ? 5 : missions.length || talks.length ? 4 : 3;
  else if (arrival && ["due", "overdue", "late_hold"].includes(arrival.status)) current = 2;
  else if (b.checkIn === today) current = 2;
  else current = preArrival || b.checkInConfirmed ? 2 : 1;
  return { steps, current, status: b.status, arrival, departure, missions, talks };
}
