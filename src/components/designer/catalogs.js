// The catalogues a process is built from: the platform's actions, the kinds of event, the skills, and (for someone who
// may see them) the tools each agent works with and the AI agents' permissions. Each is read at most once a minute and
// shared by every form that shows it; a server without the route answers `missing`, and the forms say so calmly.
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { can, useAccess } from "../access/accessStore.js";
import { designerApi } from "./designerApi.js";

const FRESH_MS = 60_000;
const EMPTY = Object.freeze({ data: null, error: null, loading: true });
const OFF = Object.freeze({ data: null, error: null, loading: false });
const store = new Map();
const listeners = new Set();
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function load(key, fetcher) {
  const entry = store.get(key);
  if (entry && (entry.loading || Date.now() - entry.at < FRESH_MS)) return;
  store.set(key, { ...(entry ?? EMPTY), loading: true });
  fetcher().then(
    (data) => {
      store.set(key, { at: Date.now(), data, error: null, loading: false });
      for (const l of listeners) l();
    },
    (error) => {
      store.set(key, { at: Date.now(), data: entry?.data ?? null, error, loading: false });
      for (const l of listeners) l();
    },
  );
}

function useCatalog(key, fetcher, enabled = true) {
  const entry = useSyncExternalStore(subscribe, () => store.get(key) ?? EMPTY);
  useEffect(() => {
    if (enabled) load(key, fetcher);
  }, [key, fetcher, enabled]);
  return enabled ? entry : OFF;
}

const listOf = (data, ...keys) => (Array.isArray(data) ? data : (keys.map((k) => data?.[k]).find(Array.isArray) ?? []));

// ---------- actions ----------
const normaliseAction = (a) => ({ ...a, module: a.module || String(a.id).split(".")[0], inputs: Array.isArray(a.inputs) ? a.inputs : [], outputs: Array.isArray(a.outputs) ? a.outputs : [] });
const actionsOf = (data) => listOf(data, "actions", "items").filter((a) => a?.id).map(normaliseAction);

/** "crm.create-case" → "Create case": a name for an action the catalogue does not describe. */
export const actionName = (id) => {
  const last = String(id ?? "").split(".").pop().replace(/[-_]+/g, " ").trim();
  return last ? last.charAt(0).toUpperCase() + last.slice(1) : "An action";
};

/** The platform's actions: { list, byId, error, missing, loading }. */
export function useActions() {
  const entry = useCatalog("actions", designerApi.platformActions);
  return useMemo(() => {
    const list = entry.data ? actionsOf(entry.data) : null;
    return { list, byId: new Map((list ?? []).map((a) => [a.id, a])), error: entry.error, missing: Boolean(entry.error?.missing), loading: entry.loading };
  }, [entry]);
}

/** The actions as last read (null before), for the checks that run outside React. */
export const actionsNow = () => {
  const data = store.get("actions")?.data;
  return data ? actionsOf(data) : null;
};

/** An action's title, from the catalogue when it has been read. */
export const actionTitle = (id) => (id ? (actionsNow()?.find((a) => a.id === id)?.title ?? actionName(id)) : "");

// ---------- events ----------
const eventsOf = (data) => listOf(data, "events", "types", "catalog").filter((e) => e?.type).map((e) => ({ ...e, module: e.module || e.type.split(".")[0], fields: Array.isArray(e.fields) ? e.fields : [] }));

/** The kinds of event a process can start on: { list, byType, error, missing, loading }. */
export function useEventCatalog(enabled = true) {
  const entry = useCatalog("events", designerApi.eventCatalog, enabled);
  return useMemo(() => {
    const list = entry.data ? eventsOf(entry.data) : null;
    return { list, byType: new Map((list ?? []).map((e) => [e.type, e])), error: entry.error, missing: Boolean(entry.error?.missing), loading: entry.loading };
  }, [entry]);
}

export const eventsNow = () => {
  const data = store.get("events")?.data;
  return data ? eventsOf(data) : null;
};

/** Reads the kinds of event ahead of a form that shows them (a process handed over by Integration Hub › Events). */
export const preloadEventCatalog = () => load("events", designerApi.eventCatalog);

// ---------- skills ----------
/** The skills an agent can be given, with the actions each gives (`live`), else today's list from the Designer. */
export function useSkills(fallback = []) {
  const entry = useCatalog("skills", designerApi.skills);
  return useMemo(() => {
    const list = entry.data ? listOf(entry.data, "skills").filter((s) => s?.key) : null;
    return list?.length ? { list: list.map((s) => ({ ...s, actions: Array.isArray(s.actions) ? s.actions : [] })), live: true } : { list: (fallback ?? []).map((s) => ({ ...s, actions: s.actions ?? [] })), live: false };
  }, [entry, fallback]);
}

/** The tools a skill grants, by title: as this edition offers them when the server says (`tools`), else its actions. */
export const toolTitles = (skill, byId = null) => (Array.isArray(skill?.tools) ? skill.tools.map((t) => t.title || actionName(t.id)) : (skill?.actions ?? []).map((id) => byId?.get(id)?.title ?? actionName(id)));

// ---------- one agent's tools ----------
/**
 * The tools an agent works with when its job names none (its skills' actions and the platform's open reads, as the
 * person asking may see them): { list, skills, loading }; list is null where they can't be read (it takes View operations).
 */
export function useAgentTools(agentKey) {
  useAccess();
  const allowed = Boolean(agentKey) && can("view.operations");
  const fetcher = useCallback(() => designerApi.agentTools(agentKey), [agentKey]);
  const entry = useCatalog(`tools:${agentKey}`, fetcher, allowed);
  return useMemo(() => ({ list: Array.isArray(entry.data?.tools) ? entry.data.tools : null, skills: entry.data?.skills ?? null, loading: entry.loading }), [entry]);
}

// ---------- the AI agents' permissions ----------
// What each agent operation is called (Access management › AI agents), for when its list is not readable here.
const OP_LABEL = {
  "guest.read": "Read guest profiles and bookings",
  "booking.change": "Change bookings",
  "charge.post": "Post charges to the bill",
  "fee.waive": "Waive fees",
  "rate.change": "Change rates",
  "email.send": "Send email",
  "whatsapp.send": "Send WhatsApp",
  "sms.send": "Send SMS",
  "call.outbound": "Place outbound calls",
  "partner.request": "Work with partners' AI agents (A2A)",
  "crm.write": "Create and update CRM cases",
  "handoff.start": "Hand work to colleagues",
  "po.request": "Raise purchase orders",
  "po.approve": "Approve purchase orders on its own",
  "finance.read": "See finance data",
  "hr.data": "Use HR data",
  "bms.control": "Control building and network systems",
  "teams.send": "Send Microsoft Teams messages",
  "connection.call": "Call connected systems' APIs",
};
const humanOp = (op) => {
  const text = String(op ?? "").replace(/[._-]+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
};

/**
 * The AI agents' permissions when this person may see Access management: { opLabel(op), mode(agent, op) } where mode is
 * allow, ask, deny or null (unknown). Without them: the labels only, and mode() is always null.
 */
export function useAgentPermissions() {
  useAccess();
  const allowed = ["view.access", "access.manage", "access.agents"].some((p) => can(p));
  const entry = useCatalog("agent-access", designerApi.agentPermissions, allowed);
  const view = entry.data?.agents ?? null;
  const labels = new Map((view?.operations ?? []).map((o) => [o.key, o.label]));
  const agents = new Map((view?.agents ?? []).map((a) => [a.key, a]));
  return {
    known: Boolean(view),
    opLabel: (op) => labels.get(op) ?? OP_LABEL[op] ?? humanOp(op),
    mode: (agent, op) => (view && agent && op ? (agents.get(agent)?.ops?.[op]?.mode ?? null) : null),
  };
}
