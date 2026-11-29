import { BadgePercent, BedDouble, ChartColumn, ChartLine, ChartPie, Clock3, Cloud, Crown, Database, Gauge, ListTodo, MessageSquareText, PlaneLanding, ShieldCheck, Sparkles, Target, TrendingUp, Users, Workflow } from "lucide-react";

/**
 * Hotel today's sections, in their default order. Admin → Home page shows, hides and orders them; the server keeps the
 * same ids (server/branding.js). A band is full width; cards of one kind sit side by side in a row; the front office
 * board's panels share its height.
 */
export const HOME_PAGES = {
  overview: [
    { id: "hero", label: "The day in numbers", short: "Day in numbers", hint: "The hotel, the AI team and seven live KPIs", icon: Gauge, kind: "band" },
    { id: "cloud", label: "Microsoft Cloud, live", short: "Microsoft Cloud", hint: "A live tile per service the agents use", icon: Cloud, kind: "band" },
    { id: "forecast", label: "Occupancy & ADR · next 30 nights", short: "Occupancy & ADR", hint: "Chart · reservation ledger", icon: ChartLine, kind: "chart", weight: 1.22 },
    { id: "history", label: "Last 30 days", short: "Last 30 days", hint: "Chart · read from Microsoft Fabric", icon: ChartColumn, kind: "chart", weight: 1.22 },
    { id: "mix", label: "Guest mix", short: "Guest mix", hint: "Chart · booking channels and nationalities", icon: ChartPie, kind: "chart", weight: 1.2 },
    { id: "tokens", label: "AI at work · tokens by hour", short: "AI tokens", hint: "Chart · today's AI voice and chat", icon: Sparkles, kind: "chart", weight: 0.9 },
    { id: "vip", label: "VIP arrivals today", short: "VIP arrivals", hint: "Gold and Platinum guests arriving", icon: Crown, kind: "list" },
    { id: "missions", label: "Missions today", short: "Missions", hint: "By agent, each with its latest mission", icon: Workflow, kind: "list" },
    { id: "autonomy", label: "Autonomous operations", short: "Autonomous ops", hint: "Signals and what waits for approval", icon: ShieldCheck, kind: "list" },
    { id: "dynamics", label: "Dynamics 365 · live", short: "Dynamics 365", hint: "The latest records the agents wrote", icon: Database, kind: "list" },
    { id: "case", label: "The business case", short: "Business case", hint: "Who it serves, the pain, success and impact", icon: Target, kind: "band" },
    { id: "ask", label: "Ask the AI assistant", short: "AI assistant", hint: "Questions answered from every system, with sources", icon: MessageSquareText, kind: "band" },
  ],
  board: [
    { id: "kpis", label: "Key figures", short: "Key figures", hint: "Occupancy, arrivals, no-shows, revenue", icon: TrendingUp, kind: "band" },
    { id: "team", label: "AI agent team", short: "Agent team", hint: "The agents and their departments", icon: Users, kind: "band" },
    { id: "arrivals", label: "Arrivals & departures today", short: "Arrivals & departures", hint: "Featured guests with live status and missions", icon: PlaneLanding, kind: "panel" },
    { id: "rooms", label: "Rooms tonight", short: "Rooms tonight", hint: "By room type, and the next 7 nights", icon: BedDouble, kind: "panel" },
    { id: "waitlist", label: "Waitlist", short: "Waitlist", hint: "Guests waiting for a room to free up", icon: ListTodo, kind: "panel" },
    { id: "rates", label: "Rates tonight", short: "Rates tonight", hint: "Best available rate by room type, the AI agents' rate changes and those waiting for approval", icon: BadgePercent, kind: "panel" },
    { id: "clock", label: "Hotel clock & AI watch", short: "Clock & AI watch", hint: "Last in the list: a full-height right column", icon: Clock3, kind: "panel" },
  ],
};

/** One page's sections in the saved order with whether each shows; unknown ones are skipped, missing ones show where they sit by default. */
export function homeSections(homePage, page) {
  const saved = Array.isArray(homePage?.[page]) ? homePage[page] : [];
  const out = [];
  for (const entry of saved) {
    const section = HOME_PAGES[page].find((s) => s.id === entry?.id);
    if (section && !out.some((s) => s.id === section.id)) out.push({ ...section, visible: entry.visible !== false });
  }
  // A section added after the page was saved goes after the one before it by default (so the clock stays last).
  HOME_PAGES[page].forEach((section, index) => {
    if (out.some((s) => s.id === section.id)) return;
    const before = HOME_PAGES[page].slice(0, index).map((s) => s.id);
    out.splice(out.findLastIndex((s) => before.includes(s.id)) + 1, 0, { ...section, visible: true });
  });
  return out;
}

/** The sections each page shows; all of them if a setting would leave the home page empty. */
export function visibleHome(homePage) {
  const pick = (setting) => Object.fromEntries(Object.keys(HOME_PAGES).map((page) => [page, homeSections(setting, page).filter((s) => s.visible)]));
  const shown = pick(homePage);
  return Object.values(shown).some((list) => list.length) ? shown : pick(null);
}

/** The overview in rows: a band on its own, consecutive cards of one kind side by side, so hidden ones leave no gap. */
export function overviewRows(sections) {
  const rows = [];
  for (const section of sections) {
    const row = rows.at(-1);
    if (section.kind !== "band" && row?.kind === section.kind) row.items.push(section);
    else rows.push({ kind: section.kind, items: [section] });
  }
  return rows;
}

/** A card row's columns: a full row of four keeps its designed widths, fewer cards share the width equally. */
export const rowColumns = (row) => (row.items.length === 4 ? row.items.map((s) => `minmax(0, ${s.weight ?? 1}fr)`).join(" ") : `repeat(${row.items.length}, minmax(0, 1fr))`);

const STACKED = new Set(["rooms", "waitlist"]);
const PANEL_WIDTH = { arrivals: "minmax(0, 1.35fr)", rates: "minmax(0, 0.95fr)", clock: "clamp(290px, 24cqi, 390px)" };

/**
 * The front office board: bands across the top of their column, panels side by side in rows that share the height,
 * rooms and the waitlist stacked in one column, and the hotel clock as the full-height right-hand column when it
 * comes last (with another panel beside it).
 */
export function boardLayout(sections) {
  const last = sections.at(-1);
  const side = last?.id === "clock" && sections.filter((s) => s.kind === "panel").length > 1 ? last : null;
  const rows = [];
  for (const section of side ? sections.slice(0, -1) : sections) {
    const row = rows.at(-1);
    const column = row?.kind === "panel" ? row.columns.at(-1) : null;
    if (section.kind !== "panel") rows.push({ kind: "band", items: [section] });
    else if (!column) rows.push({ kind: "panel", columns: [[section]] });
    else if (column.length === 1 && STACKED.has(column[0].id) && STACKED.has(section.id)) column.push(section);
    else row.columns.push([section]);
  }
  return { side, rows };
}

/** A panel row's columns: the arrivals board widest, the clock its fixed width; one panel takes the whole row. */
export const panelColumns = (row) => (row.columns.length === 1 ? "minmax(0, 1fr)" : row.columns.map((column) => PANEL_WIDTH[column[0].id] ?? "minmax(0, 1fr)").join(" "));
