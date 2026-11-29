import { Activity, AlarmClock, BadgePercent, BedDouble, Bot, CalendarClock, Calculator, CarFront, ConciergeBell, Database, DoorOpen, GitBranch, HandPlatter, Hotel, PlaneTakeoff, Sailboat, Stethoscope, UserCheck, Users, Wifi, Wrench } from "lucide-react";

/** Presentation of the hotel's AI agent team (the roster itself comes from /api/team). */
export const AGENT_ICON = { concierge: ConciergeBell, frontoffice: Hotel, transport: CarFront, operations: Wrench, finance: Calculator, hr: Users, it: Wifi };

export const TYPE_ICON = { airport_transfer: CarFront, maintenance: Wrench, it_incident: Wifi, staff_cover: CalendarClock, late_arrival: AlarmClock, waitlist_offer: BedDouble, late_checkout: DoorOpen, guest_request: HandPlatter, facility_maintenance: Activity, rate_change: BadgePercent, custom: GitBranch, frontier_medical: Stethoscope, frontier_group: PlaneTakeoff, frontier_occasion: Sailboat };

export const agentOf = (team, key) => team?.agents.find((a) => a.key === key) ?? null;

// The roster for parts of the console that are not handed it (an agent's picture wherever only its key is known); App
// keeps it current.
let roster = null;
export const setRoster = (team) => void (roster = team);
export const rosterAgent = (key) => (key ? (roster?.agents.find((a) => a.key === key) ?? null) : null);

/** Display name of a call's counterpart: a contact key, or "guest:<id>" / "waitlist:<id>" for the mission's guest. */
export const contactName = (team, workflow, key) => (key.startsWith("guest:") || key.startsWith("waitlist:") ? workflow.guestName : (team.contacts.find((c) => c.key === key)?.name ?? key));

/** Who answers a mission call: the guest's real phone when they reached the hotel themselves, else the contact's fixed setting ("phone" or "ai") if they have one, else the console's. */
export const answerMode = (team, call, fallback) => {
  if (call.realGuest) return "phone";
  const fixed = team?.contacts.find((c) => c.key === call.contact)?.answer;
  return fixed === "phone" || fixed === "ai" ? fixed : fallback;
};

/** Who performs each workflow step: an AI agent, a system, or a person ("human:<contact>"). */
export function actorsFor(team) {
  const actors = Object.fromEntries(team.agents.map((a) => [a.key, { name: a.name, role: `${a.title} · AI`, icon: AGENT_ICON[a.key] ?? Bot, tone: a.tone, agent: a }]));
  actors.booking = { name: "Dynamics 365", role: "Bookings · CRM", icon: Database, tone: "slate" };
  for (const c of team.contacts) actors[`human:${c.key}`] = { name: c.name, role: `${c.role} · person`, icon: UserCheck, tone: "amber", person: c };
  return actors;
}

export const FINAL = new Set(["completed", "rejected", "cancelled"]);

export const STATUS = {
  waiting_handoff: ["Starts after the conversation", "info"],
  working: ["Working", "live"],
  waiting_call: ["Call ready", "info"],
  vendor_confirmed: ["Partner confirmed", "info"],
  vendor_declined: ["Partner declined", "bad"],
  awaiting_approval: ["Awaiting approval", "warn"],
  approved: ["Approved", "ok"],
  needs_attention: ["Needs attention", "warn"],
  failed: ["Failed", "bad"],
  completed: ["Completed", "ok"],
  rejected: ["Rejected", "bad"],
  cancelled: ["Cancelled", "muted"],
};
