// Shared pieces of the AI workforce's cards: who an agent is from a key or a specialist's ref, faces, organisations'
// marks, times in Doha, money in QAR, the missions' statuses and the playbooks the workforce can be handed.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Avatar, { agentLook, personLook } from "../../Avatar.jsx";
import { rosterAgent } from "../../team.js";
import { logoOfOrg, useBrands } from "../../../brandLogos.js";
import { useLive } from "../../../api.js";
import { playbooks as loadPlaybooks } from "./workforceApi.js";

// The Telecommunications edition's workforce, for when the live roster is not there yet: the seven agents by key and the
// specialists by ref, with their studio portraits.
export const TEAM = {
  concierge: { key: "concierge", name: "Layla", title: "Service Desk Agent" },
  frontoffice: { key: "frontoffice", name: "Reem", title: "Service Delivery Agent" },
  transport: { key: "transport", name: "Karim", title: "Field Dispatch Agent" },
  operations: { key: "operations", name: "Yousef", title: "NOC Incident Agent" },
  finance: { key: "finance", name: "Amira", title: "SLA & Regulatory Agent" },
  hr: { key: "hr", name: "Hana", title: "Workforce & On-call Agent" },
  it: { key: "it", name: "Sam", title: "Cyber & OSS Agent" },
  aya: { key: "aya", name: "Aya", title: "Network Twin & AIOps Agent", portrait: "/agents/aya.webp" },
  basel: { key: "basel", name: "Basel", title: "Permits & Third-Party Damage Agent", portrait: "/agents/basel.webp" },
  lina: { key: "lina", name: "Lina", title: "Wholesale & Events Sales Agent", portrait: "/agents/lina.webp" },
  ziad: { key: "ziad", name: "Ziad", title: "Supply Chain & Partner Agent", portrait: "/agents/ziad.webp" },
  rania: { key: "rania", name: "Rania", title: "Major Incident Communications Agent", portrait: "/agents/rania.webp" },
};
const BY_NAME = Object.fromEntries(Object.values(TEAM).map((a) => [a.name.toLowerCase(), a]));

/** An agent's role in a few words: "Service Delivery" for "Service Delivery Agent". */
export const roleOf = (agent) => String(agent?.role ?? agent?.title ?? "").replace(/\s+agent$/i, "").trim() || "AI agent";

/** An agent from a key, an edition specialist's ref, a name or a card from the server: { key, name, title, portrait }. */
export function resolveAgent(agent) {
  if (!agent) return null;
  if (typeof agent === "object") {
    const known = resolveAgent(agent.key ?? agent.name);
    return { ...known, ...Object.fromEntries(Object.entries(agent).filter(([, v]) => v !== null && v !== undefined && v !== "")) };
  }
  const ref = String(agent);
  const live = rosterAgent(ref) ?? rosterAgent(`x_${ref}`);
  const team = TEAM[ref] ?? BY_NAME[ref.toLowerCase()] ?? null;
  if (live) return { ...live, portrait: live.portrait ?? team?.portrait ?? null };
  return team ?? { key: ref, name: ref, title: "AI agent" };
}

/** An agent's face: the studio portrait (or the picture chosen in Admin, or its crest), sized; a ring while it works. */
export function Face({ agent, size = "md", live = false, title = null }) {
  const a = resolveAgent(agent);
  if (!a) return null;
  return (
    <span className={`wkf-face is-${size}${live ? " is-live" : ""}`} title={title ?? `${a.name} · ${roleOf(a)}`}>
      <Avatar look={agentLook(a)} />
    </span>
  );
}

/** A person's initials on their directory colour. */
export function PersonMark({ name, size = "sm" }) {
  return (
    <span className={`wkf-face is-${size} is-person`} aria-hidden="true">
      <Avatar look={personLook(name ?? "")} />
    </span>
  );
}

const initials = (text) =>
  String(text ?? "")
    .replace(/\([^)]*\)/g, " ")
    .split(/[\s·-]+/)
    .filter((w) => /^[A-Za-z]/.test(w) && !["of", "and", "the", "for"].includes(w.toLowerCase()))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || "?";

/** An organisation's mark: its logo when the registry has one, else its initials. `kind` partner or customer. */
export function OrgMark({ org, kind = "partner", size = "sm" }) {
  useBrands();
  const [, bump] = useState(0);
  const logo = org ? logoOfOrg(org) : null;
  // The registry can finish loading between this render and its subscription: look again once mounted.
  useEffect(() => {
    if (org && !logo && logoOfOrg(org)) bump((n) => n + 1);
  });
  return (
    <span className={`wkf-org is-${kind} is-${size}${logo ? " has-logo" : ""}`} aria-hidden="true">
      {logo ? <img src={logo} alt="" loading="lazy" decoding="async" /> : <b>{initials(org)}</b>}
    </span>
  );
}

const TZ = "Asia/Qatar";
/** "14:05" in Doha. */
export const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ }) : "");
/** "Tue 24 Nov" in Doha. */
export const dayText = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TZ }) : "");
/** "just now", "12 min ago", "3 h ago". */
export function since(iso, now = Date.now()) {
  if (!iso) return "";
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}
/** QAR 1.24M, QAR 250k, QAR 4,500. */
export const money = (n) => {
  const v = Math.round(Number(n) || 0);
  if (Math.abs(v) >= 1_000_000) return `QAR ${(v / 1_000_000).toFixed(Math.abs(v) >= 10_000_000 ? 1 : 2)}M`;
  if (Math.abs(v) >= 10_000) return `QAR ${Math.round(v / 1000)}k`;
  return `QAR ${v.toLocaleString("en-US")}`;
};
/** The money in a value: revenue protected and recovered, credits and costs avoided. */
export const valueQar = (v) => (v ? (v.revenueProtectedQar ?? 0) + (v.revenueRecoveredQar ?? 0) + (v.creditsAvoidedQar ?? 0) : 0);
/** A value's parts, biggest first: [{ key, label, text }]. */
export function valueParts(v) {
  if (!v) return [];
  const round1 = (n) => Math.round(n * 10) / 10;
  return [
    v.revenueProtectedQar ? { key: "protected", label: "revenue protected", text: money(v.revenueProtectedQar) } : null,
    v.revenueRecoveredQar ? { key: "recovered", label: "revenue recovered", text: money(v.revenueRecoveredQar) } : null,
    v.creditsAvoidedQar ? { key: "avoided", label: "credits and costs avoided", text: money(v.creditsAvoidedQar) } : null,
    v.daysSaved ? { key: "days", label: v.daysSaved === 1 ? "day saved" : "days saved", text: String(round1(v.daysSaved)) } : null,
    v.hoursReturned ? { key: "hours", label: v.hoursReturned === 1 ? "hour returned" : "hours returned", text: String(round1(v.hoursReturned)) } : null,
  ].filter(Boolean);
}

export const FINAL = new Set(["completed", "rejected", "cancelled"]);
/** A mission's status as the cards say it: { label, tone }. */
export function statusOf(m) {
  const wait = m.waiting?.find((w) => w.actions) ?? m.waiting?.[0] ?? null;
  switch (m.status) {
    case "completed":
      return { label: "Completed", tone: "ok" };
    case "cancelled":
      return { label: "Cancelled", tone: "muted" };
    case "rejected":
      return { label: "Declined", tone: "bad" };
    case "needs_attention":
    case "failed":
      return { label: "Needs a person", tone: "bad" };
    case "awaiting_approval":
      return { label: wait ? `Waiting for ${wait.who}` : "Waiting for a person", tone: "warn" };
    case "waiting_call":
      return { label: wait ? `Calling ${wait.who}` : "Call ready", tone: "info" };
    case "waiting_handoff":
      return { label: "Starting", tone: "info" };
    default:
      return wait && wait.kind === "partner" ? { label: `Waiting for ${wait.who}`, tone: "info" } : { label: "Working", tone: "ai" };
  }
}

// ---- the playbooks, read once and shared by every hand-over button ----
let book = { list: null, error: null };
let loading = null;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const snapshot = () => book;
function fetchBook(force = false) {
  if (loading && !force) return loading;
  loading = loadPlaybooks()
    .then((list) => {
      book = { list, error: null };
    })
    .catch((error) => {
      book = { list: book.list, error: error.message };
      loading = null;
    })
    .finally(emit);
  return loading;
}
/** The playbooks the workforce can be handed (null while they load). */
export function usePlaybooks() {
  const current = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    if (!book.list && !loading) fetchBook();
  }, []);
  return current;
}
/** One playbook's label, description and agents, once the list has loaded. */
export function usePlaybook(id) {
  const { list } = usePlaybooks();
  return list?.find((p) => p.id === id) ?? null;
}

/**
 * Calls `reload` when the workforce changes (a mission moves on, work is handed over), at most every `ms`; `match(event)`
 * says whether a mission's change concerns this card.
 */
export function useWorkforceLive(reload, match = () => true, ms = 600) {
  const timer = useRef(null);
  const latest = useRef(reload);
  latest.current = reload;
  const matcher = useRef(match);
  matcher.current = match;
  const schedule = useCallback(() => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      latest.current?.();
    }, ms);
  }, [ms]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onWorkflow = useCallback((event) => {
    if (matcher.current(event?.workflow ?? null)) schedule();
  }, [schedule]);
  useLive("workflow.updated", onWorkflow);
  useLive("noc.workforce.updated", schedule);
}

/** Re-renders every `ms` while `on` (live clocks). */
export function useTick(on, ms = 30_000) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [on, ms]);
}
