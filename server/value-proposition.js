// "We already have Microsoft 365 Copilot and Copilot Studio: why this?" The answer as the Business case shows it: three
// layers that work together (people's assistant, makers' studio, the operations workforce this platform is), and what
// an operations layer does, each with live proof from this deployment and a link to see it. Nothing is claimed that the
// app does not show; Copilot and Copilot Studio reach this platform through MCP and A2A.
import { agentAccess } from "./agent-access.js";
import { access } from "./access.js";
import { autonomy } from "./autonomy.js";
import { crm, hotelToday } from "./crm.js";
import { fleet } from "./fleet.js";
import { industry } from "./industry.js";
import { integrationHub } from "./integration-hub.js";
import { orchestrator } from "./orchestrator.js";
import { AGENTS } from "./personas.js";
import { workflows } from "./workflows.js";

// The day an ISO time falls on in Doha (the business's own day).
const dohaDay = (iso) => (iso ? new Date(Date.parse(iso) + 3 * 3_600_000).toISOString().slice(0, 10) : null);
const CHANNEL = { inbound: "calls in", phone: "calls out", agent: "agents' calls to people", whatsapp: "WhatsApp", sms: "SMS", email: "email", concierge: "avatar" };

export function valueProposition() {
  const today = hotelToday();
  const telecom = industry.active().id === "telecom";
  const hub = integrationHub();
  const conversations = crm.listConversations().filter((c) => dohaDay(c.startedAt) === today);
  const byChannel = {};
  for (const c of conversations) byChannel[CHANNEL[c.channel] ?? c.channel] = (byChannel[CHANNEL[c.channel] ?? c.channel] ?? 0) + 1;
  const missions = workflows.list().filter((w) => dohaDay(w.createdAt) === today);
  const decided = agentAccess.requests().filter((r) => r.status !== "pending" && dohaDay(r.decidedAt ?? r.at) === today);
  const waiting = agentAccess.requests().filter((r) => r.status === "pending").length;
  const o = orchestrator.stats();
  const policy = autonomy.policy;
  let predictions = 0;
  try {
    predictions = fleet.insights().length;
  } catch {
    predictions = 0;
  }
  const a = access.view();
  const levels = agentAccess.view().agents ?? [];
  const governed = levels.filter((x) => x.level && x.level !== "autonomous").length;
  const mcp = hub.standards.mcp;
  const a2a = hub.standards.a2a;
  return {
    edition: industry.active().id,
    headline: "Not instead of Copilot: what Copilot calls when the work has to get done.",
    layers: [
      { id: "m365", title: "Microsoft 365 Copilot", role: "Your people's assistant", line: "Helps each person with their email, files and meetings, and asks this platform through MCP for the live picture and to start work.", proof: `${mcp.tools} MCP tools · ${mcp.callsToday} calls today`, go: ["m365"] },
      { id: "studio", title: "Copilot Studio", role: "Your makers' studio", line: "Builds agents and flows with low code. Adds this platform as an MCP tool or an A2A agent; Agent 365 governs both.", proof: `MCP and A2A endpoints live · ${a2a.partners} partner agents`, go: ["integrations", "copilot"] },
      { id: "workforce", title: telecom ? "QNBN AI Workforce" : "This AI workforce", role: "Your operations workforce", line: "Runs the work itself: answers clients on every channel, plans and completes it with your people and partners, on your systems of record and under your rules.", proof: `${Object.keys(AGENTS).length} agents · ${missions.length} missions today`, go: ["operations", null] },
    ],
    proofs: [
      { id: "channels", title: "One desk on every channel", line: "Calls (people join the same line), WhatsApp, SMS and email, answered as the business's own desk and identified from the CRM.", figure: conversations.length, label: "conversations today", detail: Object.entries(byChannel).map(([k, n]) => `${n} ${k}`).join(" · ") || "calls, WhatsApp, SMS, email", go: ["mail", null] },
      { id: "plans", title: "Any request becomes a plan", line: "The AI Orchestrator reads the records, plans the agents, people and partners, checks every step against the rules and runs it.", figure: o.ran, label: "plans run", detail: `${o.planned} planned · ${o.fromDesks} from clients' emails, calls and chats`, go: ["orchestrator", null] },
      { id: "people", title: "People decide, agents do the rest", line: "Approvals go to the designated person in Microsoft Teams; people get tasks; nothing above a limit happens without them.", figure: decided.length, label: "decisions by people today", detail: `${waiting} waiting now · ${a.roles.length} roles with approval limits`, go: ["access", null] },
      { id: "records", title: "On your systems of record", line: "Dynamics 365, Microsoft Fabric, Azure AI Search, Azure SQL, Communication Services and Microsoft Graph, read and written live.", figure: hub.totals.callsToday, label: "integration calls today", detail: `${hub.totals.live} of ${hub.totals.systems} systems active in the last 15 minutes`, go: ["integrations", "overview"] },
      { id: "ahead", title: "Sees ahead, acts within policy", line: telecom ? "Foresight, the 3D Digital Twin and the plant's trend models find what will fail; the autonomy policy decides who acts." : "Foresight, the digital twin and the trend models find what will fail; the autonomy policy decides who acts.", figure: predictions, label: "failures predicted days ahead", detail: policy.enabled ? `Autonomy on · up to QAR ${policy.spendLimitQar.toLocaleString("en-US")} without a person` : "Autonomy off · a person starts each job", go: ["twin", null] },
      { id: "open", title: "Open to Copilot and partners' agents", line: "The same agents, rules and approvals in Microsoft 365 Copilot, Copilot Studio and Agent 365 through MCP, and with partners' agents through A2A.", figure: mcp.tools + a2a.partners, label: "tools and partner agents", detail: `${mcp.tools} MCP tools · ${a2a.partners} A2A partners · ${a2a.exchangesToday} exchanges today`, go: ["integrations", "overview"] },
    ],
    governance: { roles: a.roles.length, supervisedAgents: governed, guardrails: true },
  };
}
