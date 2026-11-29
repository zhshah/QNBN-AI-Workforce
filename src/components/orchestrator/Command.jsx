import { useMemo } from "react";
import { Bot, Building2, ClipboardCheck, Database, Gem, Handshake, KeyRound, MessagesSquare, Network, Radio, ShieldCheck, Sparkles, UserRound, UserRoundCheck, Users, Waypoints, Workflow } from "lucide-react";
import Avatar, { agentLook, crestLook, personLook } from "../Avatar.jsx";
import { logoOfOrg, useBrands } from "../../brandLogos.js";
import TeamsMark from "../teams/TeamsMark.jsx";
import { agentOf } from "../team.js";
import { agentDisplay, roleOf } from "../agentIdentity.js";
import { liveSteps, stateOf } from "./collabModel.js";
import "./command.css";

/** The AI Orchestrator's mark: a guiding star on the brand's colour. */
export function OrchestratorMark({ size = 40 }) {
  return (
    <span className="orc-mark" style={{ "--s": `${size}px` }} aria-hidden="true">
      <svg viewBox="0 0 64 64">
        <circle cx="32" cy="32" r="21" className="orc-mark-glow" />
        <path d="M32 6 36 28 58 32 36 36 32 58 28 36 6 32 28 28Z" className="orc-mark-ray" />
        <path d="M32 16 34 30 48 32 34 34 32 48 30 34 16 32 30 30Z" className="orc-mark-core" />
      </svg>
    </span>
  );
}

// ---------------- the hub: the Orchestrator at the centre, the agents around it, the people, partners and systems they reach ----------------

const RING = { inner: { rx: 25, ry: 29 }, outer: { rx: 41.5, ry: 40 } };
const WIDE = { inner: { rx: 28.5, ry: 34 }, outer: { rx: 42, ry: 40 } };
const rad = (deg) => (deg * Math.PI) / 180;
const at = (ring, deg, rings = RING) => ({ x: 50 + rings[ring].rx * Math.cos(rad(deg)), y: 50 + rings[ring].ry * Math.sin(rad(deg)), deg });

/**
 * Positions (percent of the hub): the agents evenly on the inner ring, never straight above or below the Orchestrator
 * when they are few; the people, partners and systems on two side arcs of the outer ring (left and right, top to bottom),
 * each on the side of the agents it works with, so nothing sits on top of an agent.
 */
export function layoutHub(inner, outer, links, rings = RING) {
  const pos = new Map();
  const n = inner.length;
  const start = n === 1 ? 180 : n % 2 ? 0 : -90 + 180 / n;
  inner.forEach((node, i) => pos.set(node.id, at("inner", start + (360 / Math.max(1, n)) * i, rings)));
  const placed = outer.map((o, i) => {
    const angles = links.filter((l) => l.to === o.id && pos.has(l.from)).map((l) => pos.get(l.from).deg);
    const x = angles.reduce((sum, a) => sum + Math.cos(rad(a)), 0);
    const y = angles.reduce((sum, a) => sum + Math.sin(rad(a)), 0);
    // Nobody it works with yet (the whole workforce): alternate the sides, in order.
    return angles.length ? { o, right: x >= 0, lean: Math.abs(x) / angles.length, y: y / angles.length } : { o, right: i % 2 === 0, lean: 0, y: i };
  });
  // Balance the sides: the nodes with the weakest pull move across first.
  const half = Math.ceil(placed.length / 2);
  for (const side of [true, false]) {
    const mine = placed.filter((p) => p.right === side).sort((a, b) => a.lean - b.lean);
    while (mine.length > half) mine.shift().right = !side;
  }
  for (const side of [true, false]) {
    const mine = placed.filter((p) => p.right === side).sort((a, b) => a.y - b.y);
    const step = mine.length > 1 ? Math.min(27, 74 / (mine.length - 1)) : 0;
    mine.forEach((p, k) => {
      const y = 50 + (k - (mine.length - 1) / 2) * step;
      // A gentle curve along the edge: the ends lean in a little, like an orbit, never onto the agents' ring.
      const dx = rings.outer.rx - 4 * ((y - 50) / 36) ** 2;
      pos.set(p.o.id, { x: side ? 50 + dx : 50 - dx, y, deg: side ? 0 : 180 });
    });
  }
  return pos;
}

/** A gentle curve between two points (percent), bowed to one side. */
function curve(a, b, bow = 0.12) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return `M${a.x.toFixed(2)},${a.y.toFixed(2)} Q${(mx - dy * bow).toFixed(2)},${(my + dx * bow).toFixed(2)} ${b.x.toFixed(2)},${b.y.toFixed(2)}`;
}

const KIND_ICON = { person: UserRound, colleague: UserRoundCheck, customer: Gem, partner: Handshake, agent: Waypoints, approver: KeyRound, system: Database, d365: ClipboardCheck, records: ClipboardCheck, data: Database, twin: Network, teams: MessagesSquare, acs: Radio, fabric: Database, search: Sparkles, process: Workflow, group: Users, clients: Building2 };
const STATE_WORD = { active: "working", waiting: "waiting for a person", done: "done", failed: "needs a person", pending: "next", queued: "waits its turn", blocked: "blocked", planned: "", idle: "ready" };

function HubNode({ node, p, ring }) {
  useBrands();
  if (!p) return null;
  const Icon = node.icon ?? KIND_ICON[node.kind] ?? Bot;
  const left = p.x;
  const below = p.y > 50;
  // An organisation's logo (Admin › Organisation logos), or the Microsoft product's own icon.
  const logo = node.org ? logoOfOrg(node.org) : node.ms ? `/ms-icons/${node.ms}.svg` : null;
  return (
    <div className={`hub-node is-${ring} is-${node.kind ?? "agent"} is-${node.state ?? "idle"}${node.isNew ? " is-new" : ""}${below ? " is-below" : ""}`} style={{ left: `${left}%`, top: `${p.y}%` }} title={[node.label, node.sub, node.note].filter(Boolean).join(" · ")}>
      <span className={`hub-dot${logo ? " has-logo" : ""}`}>
        {node.look ? <Avatar look={node.look} /> : logo ? <img src={logo} alt="" aria-hidden="true" /> : <Icon size={ring === "inner" ? 18 : 15} aria-hidden="true" />}
        {node.count != null && <em className="hub-count">{node.count}</em>}
      </span>
      <span className="hub-label">
        <b>{node.label}</b>
        {node.sub && <small>{node.sub}</small>}
        {node.steps?.length > 0 && <i className="hub-steps">{node.steps.map((n) => `#${n}`).join(" ")}</i>}
      </span>
    </div>
  );
}

/**
 * The command hub: the AI Orchestrator in the middle, the agents it delegates to around it, and around them the people,
 * customers, partners' agents and systems they work with. Live, the lines carry the work: moving while a step runs,
 * amber while it waits for a person, green when done.
 */
export function Hub({ center, inner, outer, links, core = [], live = false, tall = false, label = "Command hub" }) {
  const rings = inner.length > 6 ? WIDE : RING;
  const big = tall || inner.length > 6 || outer.length > 6;
  const pos = useMemo(() => layoutHub(inner, outer, links, rings), [inner, outer, links, rings]);
  const centre = { x: 50, y: 50 };
  return (
    <figure className={`hub${live ? " is-live" : ""}${big ? " is-tall" : ""}${inner.length > 8 ? " is-crowded" : ""}`} aria-label={label}>
      <svg className="hub-edges" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <ellipse cx="50" cy="50" rx={rings.inner.rx} ry={rings.inner.ry} className="hub-orbit" />
        <ellipse cx="50" cy="50" rx={rings.outer.rx} ry={rings.outer.ry} className="hub-orbit is-outer" />
        {inner.map((a) => pos.get(a.id) && <path key={`core-${a.id}`} d={curve(centre, pos.get(a.id), 0.06)} className={`hub-edge is-core is-${a.state ?? "idle"}`} />)}
        {core.map((id) => pos.get(id) && <path key={`direct-${id}`} d={curve(centre, pos.get(id), -0.05)} className="hub-edge is-direct" />)}
        {links.map((l) => {
          const a = pos.get(l.from);
          const b = pos.get(l.to);
          return a && b ? <path key={`${l.from}>${l.to}`} d={curve(a, b, 0.16)} className={`hub-edge is-${l.state ?? "idle"}`} /> : null;
        })}
      </svg>
      <div className="hub-core">
        <OrchestratorMark size={58} />
        <span className="hub-core-name">
          <b>{center.label}</b>
          {center.sub && <small>{center.sub}</small>}
        </span>
      </div>
      {inner.map((a) => (
        <HubNode key={a.id} node={a} p={pos.get(a.id)} ring="inner" />
      ))}
      {outer.map((o) => (
        <HubNode key={o.id} node={o} p={pos.get(o.id)} ring="outer" />
      ))}
      {live && (
        <figcaption className="hub-legend">
          <span className="is-active">working</span>
          <span className="is-waiting">with a person</span>
          <span className="is-done">done</span>
          <span className="is-failed">needs a person</span>
        </figcaption>
      )}
    </figure>
  );
}

// ---------------- what a plan's steps did, live ----------------

export { liveSteps };

const SYSTEM = {
  d365: { label: "Dynamics 365", sub: "case and tasks", kind: "d365", ms: "d365" },
  record: { label: "QNBN records", sub: "tickets · orders · complaints", kind: "records" },
  data: { label: "Connected systems", sub: "Fabric · D365 · twin", kind: "data" },
};
// The systems the workforce view draws with their official Microsoft icons (public/ms-icons).
const SYSTEM_ICON = { d365: "d365", fabric: "fabric", search: "ai-search", acs: "acs" };

/**
 * The plan as a hub: who the Orchestrator delegates to (agents, just-in-time agents, processes) and who or what each of
 * them works with (people, customers, partners' agents, approvers, systems), with the steps on each line. Live, every
 * node and line takes the state of its steps. `people`: contact key → { type, label, detail } (the mention list);
 * `partners`: the Agent Mesh ({ id, name, organisation }).
 */
export function planHub(plan, { team, people, partners, live = null, guestName = null }) {
  const inner = new Map();
  const outer = new Map();
  const links = new Map();
  const status = (n) => live?.get(n)?.status ?? null;
  const blocked = (s) => s.verdict?.status === "blocked";
  const addInner = (id, node, s) => {
    const x = inner.get(id) ?? { id, ...node, steps: [], statuses: [] };
    x.steps.push(s.n);
    if (status(s.n)) x.statuses.push(status(s.n));
    if (blocked(s)) x.blocked = true;
    inner.set(id, x);
    return id;
  };
  const addOuter = (id, node, s, from) => {
    const x = outer.get(id) ?? { id, ...node, steps: [], statuses: [] };
    if (!x.steps.includes(s.n)) x.steps.push(s.n);
    if (status(s.n)) x.statuses.push(status(s.n));
    outer.set(id, x);
    const key = `${from}>${id}`;
    const l = links.get(key) ?? { from, to: id, statuses: [] };
    if (status(s.n)) l.statuses.push(status(s.n));
    if (blocked(s)) l.blocked = true;
    links.set(key, l);
  };
  const agentNode = (key) => {
    if (String(key).startsWith("new:")) {
      const spec = plan.steps.find((x) => x.type === "create_agent" && x.newAgent?.ref === key.slice(4))?.newAgent;
      return { kind: "agent", label: spec?.title ? roleOf(spec) : (spec?.name ?? "New agent"), sub: spec?.name ? `${spec.name} · spawned for this job` : "spawned for this job", look: crestLook({ name: spec?.name ?? "New", title: spec?.title, department: spec?.department }), isNew: true };
    }
    const a = agentOf(team, key);
    const d = agentDisplay(a);
    return a ? { kind: "agent", label: d.name, sub: d.title, look: agentLook(a) } : { kind: "agent", label: key || "Agent", sub: "" };
  };
  const contactNode = (key) => {
    if (key === "guest") return { kind: "customer", label: guestName ?? "The guest", sub: "guest" };
    if (String(key).startsWith("new:")) {
      const c = plan.steps.find((x) => x.type === "contact" && x.contact?.ref === key.slice(4));
      return { kind: "person", label: c?.contactView?.name ?? c?.contact?.name ?? "New contact", sub: c?.contactView?.organisation ?? "added for this job", isNew: true, look: personLook(c?.contact?.name ?? "New") };
    }
    const m = people?.get(key);
    const c = team?.contacts.find((x) => x.key === key);
    const name = m?.label ?? c?.name ?? key;
    return { kind: m?.type === "customer" ? "customer" : m?.type === "partner" ? "partner" : "person", label: name, sub: m?.detail ?? c?.role ?? "", look: personLook(name) };
  };
  for (const s of plan.steps) {
    if (s.type === "contact") continue;
    if (s.type === "create_agent") {
      const ref = `new:${s.newAgent?.ref}`;
      addInner(ref, agentNode(ref), s);
      continue;
    }
    if (s.type === "run_scenario") {
      addInner(`process:${s.scenario}`, { kind: "process", label: s.scenarioName ?? s.title, sub: "runs as designed" }, s);
      continue;
    }
    if (s.type === "run_playbook") {
      const agents = s.playbookView?.agents ?? [];
      addInner(`playbook:${s.playbook}`, { kind: "process", label: s.playbookView?.label ?? s.title, sub: agents.length ? `AI workforce · ${agents.map((a) => String(a.name ?? "").split(" ")[0]).filter(Boolean).slice(0, 3).join(", ")}` : "AI workforce playbook" }, s);
      continue;
    }
    const from = addInner(s.agent || "agent", agentNode(s.agent), s);
    if (["call", "email", "whatsapp", "sms"].includes(s.type) && s.to) addOuter(`c:${s.to}`, contactNode(s.to), s, from);
    if (s.type === "call" && s.partner) addOuter(`c:${s.partner}`, contactNode(s.partner), s, from);
    if (s.type === "human") {
      if (s.assigneePerson || s.assignee) {
        const name = s.assigneePerson?.name ?? s.assignee;
        addOuter(`u:${s.assigneePerson?.upn ?? name}`, { kind: "colleague", label: name, sub: "colleague · their task", look: personLook(name) }, s, from);
      } else if (s.to) addOuter(`c:${s.to}`, { ...contactNode(s.to), sub: `${contactNode(s.to).sub ? `${contactNode(s.to).sub} · ` : ""}their task` }, s, from);
    }
    if (s.type === "approval") {
      const name = s.approverPerson?.name ?? "Designated approver";
      addOuter(`a:${name}`, { kind: "approver", label: name, sub: s.approverPerson ? "approves" : "Access management", look: s.approverPerson ? personLook(name) : null }, s, from);
    }
    if (s.type === "partner") {
      const p = partners?.find((x) => x.id === s.partnerAgent);
      addOuter(`p:${s.partnerAgent}`, { kind: "partner", icon: Waypoints, org: p?.organisation ?? null, label: p?.organisation?.split(" (")[0] ?? s.partnerAgent, sub: p ? `${p.name} · A2A` : "partner agent · A2A" }, s, from);
    }
    if (s.type === "d365record" && s.gate) addOuter("a:Designated approver", { kind: "approver", label: "Designated approver", sub: "approves large records" }, s, from);
    // A platform action reaches its module; an agent job, the platform's actions it works with.
    if (s.type === "action") addOuter(`act:${s.actionView?.module ?? s.action}`, { kind: "data", label: s.actionView?.module ?? "Platform actions", sub: "platform actions" }, s, from);
    if (s.type === "agent_job") addOuter("act:tools", { kind: "data", label: "Platform actions", sub: "the agents' tools" }, s, from);
    // Every Dynamics 365 step reaches the one Dynamics 365.
    const sys = s.type === "d365record" ? "d365" : s.type;
    if (SYSTEM[sys]) addOuter(`sys:${sys}`, { ...SYSTEM[sys], ...(s.type === "d365record" ? { sub: "opportunities · work orders · cases" } : {}) }, s, from);
  }
  const finish = (x) => ({ ...x, state: x.blocked ? "blocked" : live ? stateOf(x.statuses) : "planned" });
  return {
    inner: [...inner.values()].map(finish),
    outer: [...outer.values()].map(finish),
    links: [...links.values()].map(finish),
  };
}

/**
 * The whole workforce around the Orchestrator (a new conversation): every agent with what it is doing now, and the
 * people, customers, partners' agents and systems the Orchestrator works through.
 */
export function workforceHub(hub, team, { telecom = false } = {}) {
  const inner = (hub?.agents ?? []).map((h) => {
    const a = agentOf(team, h.key) ?? h;
    const d = agentDisplay(a);
    return { id: h.key, kind: "agent", label: d.name, sub: h.busy ? h.busy.what : d.title, look: agentLook(a), state: h.busy ? (h.busy.state === "waiting" ? "waiting" : "active") : "idle", isNew: h.origin === "orchestrator" };
  });
  const people = hub?.people ?? {};
  const outer = [
    { id: "g:staff", kind: "group", icon: Users, label: "Colleagues", count: people.staff ?? 0 },
    { id: "g:customers", kind: "clients", icon: telecom ? Building2 : Gem, label: telecom ? "Clients" : "Guests", count: people.customers ?? 0 },
    { id: "g:partners", kind: "partner", icon: Handshake, label: "Partners & suppliers", count: people.partners ?? 0 },
    { id: "g:a2a", kind: "partner", icon: Waypoints, label: "AI partners (A2A)", count: hub?.partners?.length ?? 0 },
    ...(hub?.systems ?? []).map((s) => ({ id: `sys:${s.key}`, kind: s.key, icon: s.key === "teams" ? TeamsMark : s.key === "acs" ? Radio : s.key === "twin" ? Network : s.key === "records" || s.key === "d365" ? ClipboardCheck : s.key === "search" ? ShieldCheck : Database, ms: SYSTEM_ICON[s.key] ?? null, label: s.label })),
  ].map((o) => ({ ...o, state: "idle" }));
  return { inner, outer, links: [], core: [] };
}

export { STATE_WORD };
