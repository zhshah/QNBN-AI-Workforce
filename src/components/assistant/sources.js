import { BedDouble, Box, Cable, Cpu, ListChecks, Network, Telescope, Waypoints, Workflow } from "lucide-react";

/**
 * The systems Ask {brand} reads, as the panel shows them: the product's own logo where there is one (public/ms-icons),
 * else an icon; and the questions that show what each one answers. Kinds match the server's (server/assistant.js).
 */
export const SOURCES = {
  search: { name: "Azure AI Search", short: "AI Search", logo: "/ms-icons/ai-search.svg", color: "#1550a5", what: "Documents, guest profiles" },
  fabric: { name: "Microsoft Fabric", short: "Fabric", logo: "/ms-icons/fabric.svg", color: "#0b6b63", what: "90 days of history, KQL" },
  d365: { name: "Dynamics 365", short: "Dynamics 365", logo: "/ms-icons/d365-customer-service.svg", color: "#4b3fa0", what: "Cases, customers, sales" },
  ops: { name: "AI operations", short: "AI operations", icon: Workflow, color: "var(--accent)", what: "Missions, agents, value" },
  ledger: { name: "Reservation ledger", short: "Reservations", icon: BedDouble, color: "var(--gold-ink)", what: "Arrivals, rooms, rates" },
  sql: { name: "Azure SQL", short: "Azure SQL", logo: "/ms-icons/sql.svg", color: "#0f4a95", what: "Processes, agents, contacts" },
  iot: { name: "Building sensors", short: "IoT sensors", icon: Cpu, color: "#11735a", what: "Equipment and energy" },
  // The Telecommunications edition's own records (QNBN's clients, services, tickets, orders and QoS).
  qnbn: { name: "QNBN operations", short: "QNBN records", icon: Cable, color: "#0e7490", what: "Clients, tickets, complaints, billing, QoS" },
  // The orchestrator's own: the network twin (Telecommunications) and its plan check.
  twin: { name: "Live Operations", short: "Live Operations", icon: Network, color: "#0e7490", what: "Fibre, circuits, live sensors" },
  plan: { name: "Plan check", short: "Plan", icon: ListChecks, color: "var(--accent)", what: "Steps and permissions" },
  // Partner organisations' AI agents, asked over A2A (the Agent Mesh).
  mesh: { name: "Agent Mesh (A2A)", short: "Partner agent", icon: Waypoints, color: "#7c3aed", what: "Partners' AI agents" },
  // Foresight and the 3D Digital Twin's what-if sandbox (server/assistant-foresight.js), with the icons of their pages.
  foresight: { name: "Foresight", short: "Foresight", icon: Telescope, color: "#6d28d9", what: "Predictions, forecasts, client health" },
  btwin: { name: "3D Digital Twin", short: "Digital Twin", icon: Box, color: "#0f766e", what: "What-if rehearsals in a sandbox" },
};

export const ORDER = ["search", "fabric", "d365", "ops", "ledger", "sql", "iot"];
export const TELECOM_ORDER = ["qnbn", "fabric", "d365", "search", "ops", "sql", "iot"];

/** The featured guest the "customer 360" starter asks about: a Platinum guest in house if there is one (name without title). */
export function starterGuest(guests = []) {
  const g = guests.find((x) => x.loyalty?.tier === "Platinum" && x.booking?.status === "CheckedIn") ?? guests.find((x) => x.booking?.status === "CheckedIn") ?? guests[0];
  return g ? `${g.firstName} ${g.lastName}` : null;
}

/** Starter questions by source (each was checked against the tools); `guest` is a featured guest's name. */
export function starters(guest, edition = "hospitality") {
  if (edition === "telecom")
    return [
      { kind: "qnbn", questions: ["How many service complaints were registered in the last 7 days?", "Which open trouble tickets are closest to breaching their SLA?", "Which clients have overdue invoices, and how much is overdue?", "Which framework agreements need a renewal decision?", "Quote three 12 km point-to-point links for Hamad Medical"] },
      { kind: "fabric", questions: ["Fault repair time under 24 hours, month by month over the last 90 days", "Which cables showed the biggest loss increase this week?"] },
      { kind: "d365", questions: ["Active P1 cases in Dynamics 365", "Client 360 for Ooredoo from Dynamics 365"] },
      { kind: "search", questions: ["What service credits apply when a repair is late?"] },
      { kind: "ops", questions: ["What did the AI agents do today, and what value did they create?"] },
      { kind: "iot", questions: ["Is any equipment at risk in the headquarters building?"] },
      { kind: "sql", questions: ["Which processes are designed for the network team, and who leads them?"] },
      { kind: "cross", questions: ["Which clients with open complaints also have overdue invoices or open billing disputes?", "Which clients hit by this quarter's major incidents have orders at risk?", "Compare this quarter's R6 compliance with the credits paid in Fabric"] },
    ];
  return [
    { kind: "fabric", questions: ["Occupancy and RevPAR over the last 30 days", "Which booking channels brought the most room revenue in the last 30 days?"] },
    { kind: "d365", questions: [`Customer 360 for ${guest ?? "Kenji Tanaka"}`, "What is the open sales pipeline in Dynamics 365?"] },
    { kind: "search", questions: ["What does the spa offer and when is it open?", "What is the late check-out policy?"] },
    { kind: "ops", questions: ["Which agent created the most value this week?", "What is waiting for approval?"] },
    { kind: "ledger", questions: ["Arrivals tomorrow with VIP status", "Occupancy and ADR for the next 7 nights"] },
    { kind: "iot", questions: ["Is any equipment at risk right now?"] },
    { kind: "sql", questions: ["Which processes are designed in the Designer, and who leads them?"] },
    { kind: "cross", questions: ["Which VIP arriving tomorrow has an open case in Dynamics 365?", "Compare this week's no-shows in Fabric with today's reservation ledger"] },
  ];
}
