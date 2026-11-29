import { Bot, ChartColumn, Handshake, HardHat, Headset, Megaphone, Pickaxe, Radar, Scale, ShieldCheck, Siren, Truck, Users, Wallet, Wrench } from "lucide-react";
import { agentPhoto } from "../branding.jsx";

/**
 * How an AI agent is named and pictured on screen. The seven agents (and any agent given a picture in Admin) are
 * personas: a face, their name, then their title. An agent without a face (an edition's specialist, an Agent Studio
 * agent, a just-in-time agent) is known by what it does: a sign of its role on its crest, its role as its name, and its
 * persona's name (the one it gives on calls) after it.
 */

// AI-generated studio portraits of the seven agents (public/agents/<role>.webp), keyed by role so a Designer rename keeps them.
export const PORTRAITS = new Set(["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it"]);

/** Whether the agent shows a face: its studio portrait (the seven's, or an edition specialist's), or a picture chosen in Admin. */
export const hasFace = (agent) => Boolean(agent?.key && (PORTRAITS.has(agent.key) || agentPhoto(agent.key) || agent.portrait));

// The sign of a role, from the words of the agent's title and department: the first that fits.
const SIGNS = [
  [/communicat|\bcomms\b|announce|press/i, Megaphone],
  [/twin|aiops|intelligence|monitor|telemetry|predict/i, Radar],
  [/permit|wayleave|third.party|damage|civil|excavat|\bdig/i, Pickaxe],
  [/wholesale|sales|\bevents?\b|commercial|\bquot|\bdeal|pipeline/i, Handshake],
  [/supply|partner|procure|spares|logistic|vendor|purchas/i, Truck],
  [/\bnoc\b|incident|outage/i, Siren],
  [/field|dispatch|crew|technician/i, HardHat],
  [/\bsla\b|regulat|complian|audit/i, Scale],
  [/cyber|security|\boss\b|threat/i, ShieldCheck],
  [/workforce|on.call|roster|people|staff|\bhr\b/i, Users],
  [/financ|billing|invoice|revenue|collect|credit|account/i, Wallet],
  [/service desk|support|customer|client|guest|concierge|front/i, Headset],
  [/maint|engineer|facilit|plant|asset/i, Wrench],
  [/data|analytic|insight|report/i, ChartColumn],
];

/** The icon of an agent's role (a robot when its words say nothing more). */
export function roleSign(agent) {
  const words = [agent?.title, agent?.department].filter(Boolean).join(" ");
  return SIGNS.find(([pattern]) => pattern.test(words))?.[1] ?? Bot;
}

/** The role in a few words: the title without its trailing "Agent" ("Network Twin & AIOps"). */
export const roleOf = (agent) => String(agent?.title ?? "").replace(/\s+agent$/i, "").trim() || agent?.department || agent?.name || "AI agent";

const kindOf = (agent) => (agent?.origin === "orchestrator" || agent?.expiresAt ? "just-in-time agent" : agent?.industry || agent?.origin === "pack" ? "AI specialist" : "AI agent");

/**
 * An agent's name and second line on screen: { name: "Layla", title: "Service Desk Agent" } for a persona,
 * { name: "Network Twin & AIOps", title: "Aya · AI specialist", roleFirst: true } for an agent known by its role.
 */
export function agentDisplay(agent) {
  if (!agent) return { name: "", title: "", roleFirst: false };
  if (hasFace(agent)) return { name: agent.name ?? "", title: agent.title ?? "", roleFirst: false };
  return { name: roleOf(agent), title: agent.name ? `${agent.name} · ${kindOf(agent)}` : kindOf(agent), roleFirst: true };
}

/** An agent on one line (options, tooltips, search): "Layla · Service Desk Agent", "Network Twin & AIOps (Aya)". */
export function agentLine(agent) {
  const d = agentDisplay(agent);
  if (d.roleFirst) return agent?.name ? `${d.name} (${agent.name})` : d.name;
  return d.title ? `${d.name} · ${d.title}` : d.name;
}

/** Just the name an agent goes by on screen. */
export const agentName = (agent) => agentDisplay(agent).name;
