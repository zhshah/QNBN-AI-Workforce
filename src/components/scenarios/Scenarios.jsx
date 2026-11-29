import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  BedDouble,
  Bot,
  Car,
  CircleAlert,
  Clapperboard,
  ConciergeBell,
  Crown,
  Handshake,
  HeartHandshake,
  Headset,
  ListFilter,
  PencilRuler,
  PhoneIncoming,
  PhoneOutgoing,
  Play,
  Receipt,
  Rocket,
  RotateCcw,
  ScanFace,
  Search,
  Smartphone,
  Sparkles,
  TrendingUp,
  Users,
  UtensilsCrossed,
  Wifi,
  Workflow,
  Wrench,
  X,
} from "lucide-react";
import { api } from "../../api.js";
import { formatPhone } from "../../format.js";
import Avatar, { agentLook, personLook } from "../Avatar.jsx";
import { agentOf } from "../team.js";
import { EDITION_ICONS } from "../industry/IndustrySwitch.jsx";
import FrontierCard from "./FrontierCard.jsx";
import SubjectChip from "./SubjectChip.jsx";
import ScenarioScript from "./ScenarioScript.jsx";
import { agentLine } from "../agentIdentity.js";

const AREA_LOOK = {
  frontier: { icon: Rocket, tone: "frontier" },
  showcase: { icon: Handshake, tone: "frontier" },
  front_office: { icon: ConciergeBell, tone: "blue" },
  housekeeping: { icon: BedDouble, tone: "teal" },
  engineering: { icon: Wrench, tone: "orange" },
  tech: { icon: Wifi, tone: "cyan" },
  transport: { icon: Car, tone: "violet" },
  dining: { icon: UtensilsCrossed, tone: "amber" },
  vip: { icon: Crown, tone: "pink" },
  revenue: { icon: TrendingUp, tone: "green" },
  billing: { icon: Receipt, tone: "slate" },
  recovery: { icon: HeartHandshake, tone: "pink" },
  people: { icon: Users, tone: "teal" },
  designed: { icon: PencilRuler, tone: "violet" },
};
// An industry edition's process groups (areas "edition-…"): its icon, each group in its own colour.
const EDITION_TONES = ["frontier", "orange", "blue", "teal", "amber", "pink", "green", "cyan", "violet"];
function lookOf(key, data) {
  if (AREA_LOOK[key]) return AREA_LOOK[key];
  if (!key.startsWith("edition-") || !data) return AREA_LOOK.designed;
  const index = Object.keys(data.areas).filter((k) => k.startsWith("edition-")).indexOf(key);
  return { icon: EDITION_ICONS[data.areaIcon] ?? PencilRuler, tone: EDITION_TONES[Math.max(0, index) % EDITION_TONES.length] };
}

const startsOf = (agentName) => [
  { id: "inbound", icon: PhoneIncoming, label: "Guest calls in" },
  { id: "outbound", icon: PhoneOutgoing, label: `${agentName} calls out` },
  { id: "avatar", icon: ScanFace, label: "Lobby avatar" },
  { id: "mission", icon: Workflow, label: "Back office" },
  { id: "desk", icon: Headset, label: "Client on any channel" },
  { id: "orchestrator", icon: Sparkles, label: "Employee asks the AI Orchestrator" },
];

// Search also ignores punctuation and spacing, so "wifi" finds "Wi-Fi".
const squash = (text) => text.replace(/[^\p{L}\p{N}]+/gu, "");

/** How a scenario runs in the chosen mode, or why it cannot run now. */
function runPlan(s, { mode, config, guest, agentName }) {
  if (!s.ready) return { blocked: s.reason };
  // QNBN's showcase: a client's message to the service desk, or an employee's request to the AI Orchestrator.
  if (s.entry === "desk") return { label: "Run it", icon: Play, perm: "missions.start", note: `${s.subject?.name ?? "The client"} texts the service desk (simulated); everything after it is live: the records, the people and the approvals` };
  if (s.entry === "orchestrator") return { label: "Open in the AI Orchestrator", icon: Sparkles, perm: null, note: "The request is written for you: send it, review the plan and confirm it" };
  const first = guest?.firstName ?? "the guest";
  if (s.entry === "mission") {
    return { label: "Start mission", icon: Workflow, note: mode === "ai" ? "AI stand-ins answer the agents' calls, unless the Designer fixes a contact to a real phone" : "The agents ring real phones, unless the Designer fixes a contact to an AI stand-in" };
  }
  if (mode === "ai") {
    if (s.entry === "outbound") return { label: "Play", icon: Play, note: `${agentName} calls ${first}; an AI voice answers as the guest` };
    return { label: "Play", icon: Play, note: s.entry === "avatar" ? `An AI voice plays ${first}, calling in (the avatar needs a person in front of it)` : `An AI voice plays ${first} and calls the hotel` };
  }
  if (s.entry === "inbound") {
    if (!config.inbound?.enabled) return { blocked: "The hotel's phone line is not connected on this server: use AI rehearsal" };
    return { label: "Call the hotel", icon: PhoneIncoming, note: `You call ${formatPhone(config.inbound.number)} and play ${first}` };
  }
  if (s.entry === "outbound") {
    if (!s.phoneReady) return { blocked: `${guest?.fullName ?? "This guest"} has a sample number: give them your number in Designer → Customers` };
    return { label: `Call ${first}`, icon: PhoneOutgoing, note: `${agentName} rings ${formatPhone(guest.phone)}; you answer as ${first}` };
  }
  return { label: "Open the avatar", icon: ScanFace, note: `You talk to ${agentName} at the lobby screen as ${first}` };
}

function guestLine(guest) {
  if (!guest) return null;
  const b = guest.booking;
  const stay = b.status === "CheckedIn" ? `room ${b.roomNumber}` : b.status === "Reserved" ? `arrives ${b.checkIn.slice(5).split("-").reverse().join("/")}` : "checked out";
  return `${guest.loyalty?.tier ?? "Member"} · ${stay}${guest.language === "ar" ? " · Arabic" : ""}`;
}

function ScenarioCard({ s, areas, data, team, guest, plan, starts, busy, onRun }) {
  const look = lookOf(s.area, data);
  const AreaIcon = look.icon;
  const start = starts.find((x) => x.id === s.entry);
  const StartIcon = start?.icon ?? Workflow;
  const agents = s.agents.map((key) => agentOf(team, key)).filter(Boolean);
  const RunIcon = plan.icon ?? Play;
  return (
    <article className={`scn-card tone-${look.tone}${plan.blocked ? " is-blocked" : ""}`}>
      <header className="scn-card-head">
        <span className="scn-area">
          <AreaIcon size={14} aria-hidden="true" /> {areas[s.area] ?? s.area}
        </span>
        <span className={`scn-start start-${s.entry}`}>
          <StartIcon size={13} aria-hidden="true" /> {start?.label}
        </span>
      </header>
      <h3>{s.title}</h3>
      <p className="scn-summary">{s.summary}</p>
      <div className="scn-flow" aria-label="Who takes part">
        {guest ? (
          <span className="scn-guest" title={`${guest.fullName} · ${guestLine(guest)}`}>
            <Avatar look={personLook(guest.fullName)} />
            <span>
              <strong>{guest.fullName}</strong>
              <small>{guestLine(guest)}</small>
            </span>
          </span>
        ) : (
          <SubjectChip subject={s.subject} />
        )}
        <span className="scn-agents">
          {agents.map((a, i) => (
            <span key={a.key} className={`scn-agent tone-${a.tone}`} title={agentLine(a)}>
              {(i > 0 || guest || s.subject) && <ArrowRight size={12} aria-hidden="true" />}
              <Avatar look={agentLook(a)} />
              <small>{a.name}</small>
            </span>
          ))}
        </span>
      </div>
      {s.tags.length > 0 && (
        <div className="scn-tags">
          {s.tags.map((t) => (
            <span key={t} className="chip chip-muted">
              {t}
            </span>
          ))}
        </div>
      )}
      <footer className="scn-card-foot">
        {plan.blocked ? (
          <span className="scn-blocked">
            <CircleAlert size={14} aria-hidden="true" /> {plan.blocked}
          </span>
        ) : (
          <span className="scn-note">{plan.note}</span>
        )}
        <button type="button" className="btn-primary scn-run" disabled={Boolean(plan.blocked) || busy} title={busy ? "A conversation is live: end it first" : undefined} onClick={() => onRun(s)} data-perm={plan.perm !== undefined ? (plan.perm ?? undefined) : s.entry === "mission" ? "missions.start" : "calls.place"}>
          <RunIcon size={15} aria-hidden="true" /> {plan.label ?? "Run"}
        </button>
      </footer>
    </article>
  );
}

/**
 * The demo scenario library: everyday hotel situations, filtered by area, how they start, the agents involved and tags,
 * and played with AI voices (rehearsal) or live (the presenter plays the guest, real phones ring).
 */
export default function Scenarios({ config, team, guests, busy, mode, onMode, autoHandoff, onAutoHandoff, waiting, onCancelWaiting, onRun, revision }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  // The library opens on Frontier (the stories that show the most) until the presenter picks an area.
  const [pickedArea, setArea] = useState(null);
  const [start, setStart] = useState("all");
  const [agentKeys, setAgentKeys] = useState(() => new Set());
  const [tags, setTags] = useState(() => new Set());
  const [query, setQuery] = useState("");
  const [readyOnly, setReadyOnly] = useState(false);

  // Readiness follows the bookings: reload when a guest changes (a check-in, a reset) or a scenario is designed.
  useEffect(() => {
    let current = true;
    api.scenarios().then(
      (next) => current && (setData(next), setError(null)),
      (e) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [guests, revision]);

  const agentName = config.agentName;
  const scenarios = data?.scenarios ?? [];
  // Only the ways this library's stories start (QNBN's start with a client or an employee, not a hotel guest).
  const starts = useMemo(() => startsOf(agentName).filter((x) => scenarios.some((s) => s.entry === x.id)), [agentName, scenarios]);
  const guestById = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests]);
  const area = pickedArea ?? data?.defaultArea ?? (scenarios.some((s) => s.area === "frontier") ? "frontier" : "all");
  const allTags = useMemo(() => [...new Set(scenarios.flatMap((s) => s.tags))].sort(), [scenarios]);

  const toggle = (set, setter, value) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    setter(next);
  };
  const text = query.trim().toLowerCase();
  const loose = squash(text);
  // Everything but the area narrows the list; the area rail counts what the other filters leave.
  const narrowed = scenarios.filter((s) => {
    if (start !== "all" && s.entry !== start) return false;
    if (readyOnly && !s.ready) return false;
    if ([...agentKeys].some((k) => !s.agents.includes(k))) return false;
    if ([...tags].some((t) => !s.tags.includes(t))) return false;
    if (!text) return true;
    const guest = guestById.get(s.guestId);
    const haystack = [s.title, s.summary, s.tags.join(" "), guest?.fullName ?? "", s.subject ? `${s.subject.name} ${s.subject.organisation ?? ""}` : "", data.areas[s.area] ?? ""].join(" ").toLowerCase();
    return haystack.includes(text) || (loose.length > 1 && squash(haystack).includes(loose));
  });
  const shown = narrowed.filter((s) => area === "all" || s.area === area);
  const filtered = start !== "all" || readyOnly || agentKeys.size > 0 || tags.size > 0 || text || area !== "all";
  const clear = () => {
    setArea("all");
    setStart("all");
    setAgentKeys(new Set());
    setTags(new Set());
    setQuery("");
    setReadyOnly(false);
  };
  const areaKeys = data ? Object.keys(data.areas).filter((key) => scenarios.some((s) => s.area === key)) : [];
  const waitingGuest = waiting ? guestById.get(waiting.guestId) : null;

  return (
    <div className="scn">
      <aside className="panel scn-rail" aria-label="Filters">
        <header className="panel-head">
          <Clapperboard size={16} aria-hidden="true" /> Scenario library
          <span className="panel-sub">{scenarios.length} scenarios</span>
        </header>
        <label className="scn-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search situations, guests, tags" aria-label="Search scenarios" />
        </label>
        <div className="scn-rail-body">
          <nav className="scn-areas" aria-label="Hotel areas">
            <button type="button" className={area === "all" ? "is-active" : ""} aria-pressed={area === "all"} onClick={() => setArea("all")}>
              <ListFilter size={15} aria-hidden="true" /> All areas <em>{narrowed.length}</em>
            </button>
            {areaKeys.map((key) => {
              const look = lookOf(key, data);
              const Icon = look.icon;
              const count = narrowed.filter((s) => s.area === key).length;
              return (
                <button key={key} type="button" className={`tone-${look.tone}${area === key ? " is-active" : ""}`} aria-pressed={area === key} onClick={() => setArea(key)} disabled={!count && area !== key}>
                  <Icon size={15} aria-hidden="true" /> {data.areas[key]} <em>{count}</em>
                </button>
              );
            })}
          </nav>
          <div className="scn-rail-title">Agents involved</div>
          <div className="scn-agent-filter">
            {team.agents.map((a) => (
              <button key={a.key} type="button" className={`tone-${a.tone}`} aria-pressed={agentKeys.has(a.key)} title={agentLine(a)} onClick={() => toggle(agentKeys, setAgentKeys, a.key)}>
                <Avatar look={agentLook(a)} />
                <small>{a.name}</small>
              </button>
            ))}
          </div>
          <div className="scn-rail-title">Tags</div>
          <div className="scn-tag-filter">
            {allTags.map((t) => (
              <button key={t} type="button" className="scn-tag" aria-pressed={tags.has(t)} onClick={() => toggle(tags, setTags, t)}>
                {t}
              </button>
            ))}
          </div>
        </div>
      </aside>

      <section className="scn-main" aria-label="Scenarios">
        <div className="scn-bar">
          <div className="seg seg-light scn-mode" role="group" aria-label="How to play">
            <button type="button" aria-pressed={mode === "ai"} onClick={() => onMode("ai")} title="AI voices play the guest and the staff: nothing rings">
              <Bot size={18} aria-hidden="true" />
              <span>
                <strong>AI rehearsal</strong>
                <small>AI voices play the guest and the staff</small>
              </span>
            </button>
            <button type="button" aria-pressed={mode === "phone"} disabled={!config.hosted} onClick={() => onMode("phone")} title={config.hosted ? "You play the guest on your phone or at the avatar; the agents ring real phones" : "Real phone calls need the app's public address and Communication Services (Admin › Communications)"}>
              <Smartphone size={18} aria-hidden="true" />
              <span>
                <strong>Live</strong>
                <small>You play the guest; real phones ring</small>
              </span>
            </button>
          </div>
          <div className="scn-starts" role="group" aria-label="How it starts">
            <button type="button" aria-pressed={start === "all"} onClick={() => setStart("all")}>
              Any start
            </button>
            {starts.map(({ id, icon: Icon, label }) => (
              <button key={id} type="button" aria-pressed={start === id} onClick={() => setStart(id)}>
                <Icon size={14} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
        </div>

        <div className="scn-status" role="status">
          <span>
            Showing <strong>{shown.length}</strong> of {scenarios.length}
            {area !== "all" && data ? ` · ${data.areas[area]}` : ""}
          </span>
          {filtered && (
            <button type="button" className="link-button" onClick={clear}>
              <RotateCcw size={13} aria-hidden="true" /> Clear filters
            </button>
          )}
          {error && <span className="scn-error">Could not load the scenarios: {error}</span>}
          <span className="scn-switches">
            <label className="scn-switch" title="After each conversation the app places the next agent's call by itself (6-second countdown), with or without a console open">
              <input type="checkbox" checked={autoHandoff} onChange={(e) => onAutoHandoff(e.target.checked)} /> Hand-offs run by themselves
            </label>
            <label className="scn-switch">
              <input type="checkbox" checked={readyOnly} onChange={(e) => setReadyOnly(e.target.checked)} /> Ready now only
            </label>
          </span>
        </div>

        <div className="scn-grid">
          {shown.map((s) => {
            const guest = guestById.get(s.guestId) ?? null;
            const plan = runPlan(s, { mode, config, guest, agentName });
            if (s.frontier) return <FrontierCard key={s.id} s={s} areas={data.areas} team={team} guest={guest} guestText={guestLine(guest)} plan={plan} busy={busy} onRun={onRun} channels={data.channels ?? []} agentName={agentName} />;
            return <ScenarioCard key={s.id} s={s} areas={data.areas} data={data} team={team} guest={guest} plan={plan} starts={starts} busy={busy} onRun={onRun} />;
          })}
          {data && !shown.length && (
            <div className="scn-empty">
              <ListFilter size={22} aria-hidden="true" />
              <strong>No scenario matches these filters</strong>
              <button type="button" className="btn-secondary" onClick={clear}>
                Clear filters
              </button>
            </div>
          )}
        </div>
      </section>

      {waiting && (
        <div className="scn-waiting" role="dialog" aria-modal="true" aria-label="Waiting for your call">
          <div className="scn-waiting-card">
            <div className="scn-waiting-head">
              <span className="scn-waiting-ring" aria-hidden="true">
                <PhoneIncoming size={22} />
              </span>
              <div>
                <div className="scn-waiting-kicker">Waiting for your call</div>
                <h2>Call {formatPhone(config.inbound.number)}</h2>
                <p>
                  {agentName} answers on this console{waitingGuest ? ` and identifies ${waitingGuest.firstName} from what you say` : ""}.
                </p>
              </div>
              <button type="button" className="icon-link" onClick={onCancelWaiting} aria-label="Cancel">
                <X size={16} />
              </button>
            </div>
            <ScenarioScript cue={waiting} />
          </div>
        </div>
      )}
    </div>
  );
}
