// The AI's view of the planning work the AI workforce is doing (query_network's `planning_work`), so Ask and the AI
// Orchestrator answer the planning manager: which cable upgrades the agents are preparing, which diverse routes they
// have offered or are building, which areas' demand they are turning into orders, which programmes they run in waves,
// which late or blocked orders they are delivering and which GBI capacity they are selling; with whom, where each
// stands, the decisions waiting on a person and the value. The missions are the workforce foundation's
// (server/noc/workforce.js); nothing is written.
import { kpiTiles } from "../visuals.js";
import { workLine } from "./planning-playbooks.js";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);
const lower = (v) => String(v ?? "").toLowerCase().trim();
const FINAL = new Set(["completed", "cancelled", "failed", "rejected"]);
const KIND = { capacity: "Cable upgrade", "resilience-offer": "Diverse route offered", "resilience-build": "Diverse route built", rollout: "Demand into orders", programme: "Batch programme", order: "Order delivery", "gbi-capacity": "GBI capacity offer" };
const valueQar = (v) => (v ? Math.round((v.revenueProtectedQar ?? 0) + (v.revenueRecoveredQar ?? 0) + (v.creditsAvoidedQar ?? 0)) : 0);

/**
 * The planning missions as Ask reads them, filtered by `id` (the cable, circuit, order, programme, municipality or GBI
 * segment the work is about), `search` (words in the work) and `status` (running, waiting, completed, attention).
 * Pure over the mission cards, for the tests.
 */
export function planningWork(cards, { id = "", search = "", status = "" } = {}) {
  const key = lower(id);
  const words = lower(search);
  const want = lower(status);
  const list = cards.filter((c) => {
    if (key && lower(c.context?.id) !== key) return false;
    if (words && !lower(`${c.title} ${c.context?.label ?? ""} ${c.statusText ?? ""} ${c.cast?.customers?.map((x) => x.org ?? x.name).join(" ") ?? ""}`).includes(words)) return false;
    if (want === "running" && (FINAL.has(c.status) || c.status === "needs_attention")) return false;
    if (want === "waiting" && !c.waiting?.length) return false;
    if (want === "completed" && c.status !== "completed") return false;
    if (["attention", "needs_attention"].includes(want) && !["needs_attention", "failed"].includes(c.status)) return false;
    return true;
  });
  const waits = list.flatMap((c) => (c.waiting ?? []).map((w) => ({ mission: c.id, work: c.context?.label ?? c.title, kind: w.kind, who: w.who, what: w.title, decide: Boolean(w.actions) })));
  // A person's approval or task is a decision waiting; a partner's or a client's answer is only awaited.
  const decisions = waits.filter((w) => w.decide).map(({ decide: _decide, ...w }) => w);
  const done = list.filter((c) => c.status === "completed");
  return {
    totals: {
      missions: list.length,
      running: list.filter((c) => !FINAL.has(c.status) && c.status !== "needs_attention").length,
      completed: done.length,
      needsAttention: list.filter((c) => ["needs_attention", "failed"].includes(c.status)).length,
      decisionsWaiting: decisions.length,
      awaitingPartnersOrClients: waits.length - decisions.length,
      valueDeliveredQar: done.reduce((s, c) => s + valueQar(c.value), 0),
      valueInFlightQar: list.filter((c) => !FINAL.has(c.status)).reduce((s, c) => s + valueQar(c.value), 0),
    },
    byKind: Object.entries(KIND)
      .map(([k, label]) => ({ kind: k, label, missions: list.filter((c) => c.context?.kind === k).length }))
      .filter((x) => x.missions),
    missions: list.map(workLine),
    decisions,
  };
}

async function planningWorkView(args, ctx) {
  let cards;
  try {
    const { missionsFor } = await import("./workforce.js");
    cards = missionsFor("area", "planning", { limit: 50 });
  } catch (error) {
    return { error: `The AI workforce's missions could not be read: ${error.message}` };
  }
  const id = String(args.id ?? args.cable ?? "").trim();
  const out = planningWork(cards, { id, search: args.search ?? "", status: args.status ?? "" });
  const t = out.totals;
  const what = id ? ` on ${id.toUpperCase()}` : "";
  const ref = ctx.cite({
    label: "QNBN network planning · the AI workforce's planning work",
    title: t.missions ? `${t.missions} planning mission${t.missions === 1 ? "" : "s"}${what}: ${t.running} running, ${t.completed} completed, ${t.decisionsWaiting} decision${t.decisionsWaiting === 1 ? "" : "s"} waiting on a person` : `No planning work handed to the AI workforce${what} yet`,
    detail: out.byKind.map((k) => `${k.label}: ${k.missions}`).join(" · ") || "Hand a cable upgrade, a diverse route, an area's demand, a programme, an order or GBI capacity to the workforce from Network planning",
  });
  return {
    output: { ref, ...out, missions: out.missions.slice(0, 20) },
    rows: out.missions.length,
    visuals: [
      kpiTiles(`The AI workforce on network planning${what}`, [
        { label: "Running", value: t.running, tone: t.running ? "ai" : "info" },
        { label: "Completed", value: t.completed, tone: t.completed ? "ok" : "info" },
        { label: "Waiting on a person", value: t.decisionsWaiting, tone: t.decisionsWaiting ? "warn" : "ok" },
        { label: "Value delivered", value: t.valueDeliveredQar, format: "qar", tone: "ok", hint: t.valueInFlightQar ? `QAR ${t.valueInFlightQar.toLocaleString("en-US")} more in flight` : null },
      ]),
      table(
        "Planning missions",
        out.missions.slice(0, 20).map((m) => ({ Work: m.work, Status: m.statusText || m.status, Lead: m.lead ?? "", With: [...m.people, ...m.partners, ...m.customers].slice(0, 4).join(", "), Waiting: m.waitingFor.map((w) => `${w.who}: ${w.what}`).join("; "), Started: m.startedAt })),
      ),
      table(
        "Decisions waiting on a person",
        out.decisions.slice(0, 12).map((d) => ({ Work: d.work, Who: d.who, Decision: d.what, Kind: d.kind })),
      ),
    ].filter(Boolean),
    args: id ? id.toUpperCase() : "all planning work",
  };
}

export const views = {
  planning_work: {
    describe:
      "planning_work: what the AI workforce is doing for network planning: cable upgrades it prepares (business case, the CTO's approval, the purchase order and Gulf FiberWorks), diverse routes it offers clients or builds (Ashghal permits, contractor, OTDR acceptance), an area's demand it turns into orders, batch programmes it runs in waves, late or blocked orders it delivers, GBI spare capacity it sells; each mission's agents, people, partners and clients, where it stands, the decisions waiting on a person and the value; id = the cable, circuit, order, programme, municipality or GBI segment the work is about; status = running, waiting, completed or attention",
    run: planningWorkView,
  },
};
