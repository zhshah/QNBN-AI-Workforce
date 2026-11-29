import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, Bot, CircleAlert, CircleCheck, CircleDashed, ClipboardCheck, Clock3, ExternalLink, Gem, Handshake, Hourglass, KeyRound, LoaderCircle, MessageSquareReply, PhoneCall, Repeat2, Sparkles, UserRound, UserRoundCheck, Waypoints, Workflow } from "lucide-react";
import Avatar, { agentLook, crestLook, personLook } from "../Avatar.jsx";
import { logoOfOrg, useBrands } from "../../brandLogos.js";
import { agentOf } from "../team.js";
import { agentDisplay, roleOf } from "../agentIdentity.js";
import { collaboration, midSentence } from "./collabModel.js";
import "./collaboration.css";

// Who or what an agent works with, and the colour it is drawn in.
const KIND = {
  colleague: { label: "colleague", icon: UserRoundCheck, tone: "person" },
  approver: { label: "approver", icon: KeyRound, tone: "person" },
  person: { label: "person", icon: UserRound, tone: "person" },
  customer: { label: "customer", icon: Gem, tone: "customer" },
  partner: { label: "partner", icon: Handshake, tone: "partner" },
  a2a: { label: "partner's agent · A2A", icon: Waypoints, tone: "partner" },
  system: { label: "system", icon: ClipboardCheck, tone: "system" },
  workforce: { label: "AI workforce", icon: Sparkles, tone: "workforce" },
  process: { label: "process", icon: Workflow, tone: "workforce" },
  workstream: { label: "workstream", icon: Repeat2, tone: "stream" },
  live: { label: "on the call", icon: PhoneCall, tone: "live" },
};
const STATE_ICON = { done: CircleCheck, failed: CircleAlert, running: LoaderCircle, waiting: Hourglass, pending: CircleDashed, queued: CircleDashed, skipped: CircleDashed };
const LANE_WORD = { done: "Delivered", failed: "Needs a person", waiting: "Waiting on someone", active: "Working", queued: "Waits its turn", skipped: "Not run", pending: "Next", planned: "Planned" };
const SYSTEM_ICON = { d365: "/ms-icons/d365.svg", data: "/ms-icons/fabric.svg" };
const first = (name) => String(name ?? "").split(/\s+/)[0] || String(name ?? "");
/** Who a step waits on, short: a person by their first name ("Fatima"), an organisation or a role as it is. */
const partyShort = (p) => (!p ? "them" : p.kind === "a2a" ? "their agent" : p.kind === "workforce" || p.kind === "process" ? "the AI workforce" : ["colleague", "person", "approver"].includes(p.kind) && !/^(an?|the)\s/i.test(p.name) ? first(p.name) : midSentence(p.name));
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;

/** How long something has waited, the way people say it. */
function waited(minutes) {
  if (minutes == null) return null;
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  return h >= 48 ? `${Math.floor(h / 24)} days` : `${h} h ${String(minutes % 60).padStart(2, "0")}`;
}
const heatOf = (minutes) => (minutes == null ? "none" : minutes >= 60 ? "hot" : minutes >= 15 ? "warm" : "fresh");

/** Text with its {Captured} values as chips: they are filled in during the work. */
function Slots({ text }) {
  const parts = String(text ?? "").split(/\{([^{}\n]{1,40})\}/);
  return parts.map((part, i) =>
    i % 2 ? (
      <span key={i} className="clb-slot" title="Filled in during the work, from what an earlier step captures">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/** The time, refreshed every half minute: how long each hand-off has waited moves on by itself. */
function useNow(every = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

/** An agent's name and face: one of the team, or a just-in-time agent the plan spawns (new:<ref>); `short` reads in a sentence. */
function agentView(team, plan, key) {
  if (String(key ?? "").startsWith("new:")) {
    const spec = plan.steps.find((s) => s.type === "create_agent" && s.newAgent?.ref === key.slice(4))?.newAgent;
    return { name: spec?.name ?? "New agent", short: first(spec?.name ?? "The new agent"), title: spec?.title ? roleOf(spec) : "just in time", look: crestLook({ name: spec?.name ?? "New", title: spec?.title, department: spec?.department }) };
  }
  const a = agentOf(team, key);
  if (!a) return { name: key || "The team", short: key || "The team", title: "", look: null };
  const d = agentDisplay(a);
  // An agent known by its role ("Network Twin & AIOps", Aya · AI specialist) is Aya in a sentence.
  return { name: d.name, short: d.roleFirst ? (a.name ?? d.name) : first(d.name), title: d.title, look: agentLook(a) };
}

function Face({ look, icon: Icon = Bot, className = "" }) {
  return <span className={`clb-face ${className}`}>{look ? <Avatar look={look} /> : <Icon size={14} aria-hidden="true" />}</span>;
}

/** The other side of a hand-off: a person's directory face, an organisation's logo, a Microsoft product, or its sign. */
function PartyFace({ party, team, plan }) {
  useBrands();
  if (!party) return <Face icon={Bot} className="is-self" />;
  const K = KIND[party.kind] ?? KIND.person;
  if (party.kind === "workstream") return <Face look={party.agent ? agentView(team, plan, party.agent).look : null} icon={Repeat2} className="is-stream" />;
  if (party.kind === "system") {
    const src = SYSTEM_ICON[party.system];
    return <span className="clb-face is-system">{src ? <img src={src} alt="" aria-hidden="true" /> : <ClipboardCheck size={14} aria-hidden="true" />}</span>;
  }
  if (["a2a", "partner", "customer"].includes(party.kind)) {
    const logo = logoOfOrg(party.org ?? party.name);
    if (logo)
      return (
        <span className={`clb-face is-logo is-${K.tone}`}>
          <img src={logo} alt="" aria-hidden="true" />
        </span>
      );
    if (party.kind === "a2a") return <Face icon={Waypoints} className="is-partner" />;
  }
  if (party.kind === "workforce" || party.kind === "process") return <Face icon={K.icon} className="is-workforce" />;
  return <Face look={personLook(party.name)} className={`is-${K.tone}`} />;
}

/** One hand-off waiting now: who waits, on whom, for what, how long, and the decision when it can be made here. */
function WaitCard({ w, team, plan, renderAsk, onOpenWorkflow }) {
  const agent = agentView(team, plan, w.agent);
  const K = KIND[w.kind] ?? KIND.person;
  const party = w.party ?? { kind: "person", name: "a person" };
  const partyName = midSentence(party.name);
  const amount = w.amount != null ? ` · ${qar(w.amount)}` : "";
  const sentence =
    w.kind === "live" ? (
      <>
        <b>{agent.short}</b> is on the call with <b>{partyName}</b>
      </>
    ) : w.kind === "workstream" ? (
      <>
        <b>{w.laneLabel}</b> waits on <b>{party.name}</b>
        {party.letter ? ` (${party.letter})` : ""}
      </>
    ) : w.kind === "workforce" || w.kind === "process" ? (
      <>
        <b>{agent.short}</b> handed it to the <b>AI workforce</b>
      </>
    ) : (
      <>
        <b>{agent.short}</b> waits on <b>{partyName}</b>
        {w.kind === "a2a" ? "'s agent" : ""}
      </>
    );
  const what = w.kind === "workstream" ? party.sub : w.kind === "workforce" || w.kind === "process" ? `“${party.name}”${w.mission ? ` runs as ${w.mission}` : ""}` : w.pending?.task ? `Their task: ${w.title}` : w.pending ? `Approval: ${w.title}${amount}` : w.kind === "a2a" ? `Over A2A: ${w.title}` : w.title;
  const heat = w.kind === "live" ? "live" : heatOf(w.minutes);
  return (
    <li className={`clb-wait is-${K.tone} is-${heat}`}>
      <div className="clb-wait-top">
        <div className={`clb-pair ${w.kind === "live" ? "is-both" : "is-them"}`} aria-hidden="true">
          <Face look={agent.look} className="is-agent" />
          <span className="clb-wire">
            <i className="clb-ball" />
          </span>
          <PartyFace party={party} team={team} plan={plan} />
        </div>
        {w.minutes != null && (
          <span className={`clb-timer is-${heat}`} title={w.since ? `Since ${new Date(w.since).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : undefined}>
            {w.kind === "live" ? <PhoneCall size={11} aria-hidden="true" /> : <Clock3 size={11} aria-hidden="true" />} {waited(w.minutes)}
          </span>
        )}
      </div>
      <span className="clb-wait-kind">
        <K.icon size={11} aria-hidden="true" /> {K.label}
      </span>
      <p className="clb-wait-line" title={`${agent.name}${agent.title ? `, ${agent.title}` : ""} · ${party.name}${party.sub ? `, ${party.sub}` : ""}`}>
        {sentence}
      </p>
      <small className="clb-wait-what">
        <Slots text={what} />
      </small>
      {w.detail && w.kind === "workstream" && <small className="clb-wait-what">{w.detail}</small>}
      <span className="clb-wait-meta">
        <span className={`clb-tag is-l${w.lane}`}>{plan.streams?.length ? (w.letter ?? "") : "•"}</span>
        <span>{w.kind === "workstream" ? `starts after step ${w.n}` : `${w.laneLabel} · step ${w.n}`}</span>
        {(w.kind === "workforce" || w.kind === "process") && w.mission && onOpenWorkflow && (
          <button type="button" className="clb-open" onClick={() => onOpenWorkflow(w.mission)}>
            {w.mission} <ExternalLink size={10} aria-hidden="true" />
          </button>
        )}
      </span>
      {w.pending && renderAsk ? renderAsk(w.pending) : null}
    </li>
  );
}

/** One step as a hand-off between its agent and who or what it works with, and whose court the work is in. */
function Exchange({ it, team, plan }) {
  const agent = agentView(team, plan, it.agent);
  const K = it.party ? (KIND[it.party.kind] ?? KIND.person) : null;
  const Icon = STATE_ICON[it.state] ?? CircleDashed;
  const with_ = it.party ? (it.party.kind === "a2a" ? `${it.party.name}'s agent` : midSentence(it.party.name)) : "its own work";
  const word =
    it.holder === "them"
      ? `waiting on ${partyShort(it.party)}${it.minutes != null ? ` · ${waited(it.minutes)}` : ""}`
      : it.holder === "both"
        ? "on the call now"
        : it.holder === "agent"
          ? "working on it"
          : { done: "done", failed: "needs a person", skipped: "not run", queued: "waits its turn", pending: "next" }[it.state];
  return (
    <li className={`clb-x is-${it.state} holder-${it.holder ?? "none"}${K ? ` tone-${K.tone}` : " tone-self"}`}>
      <span className={`clb-pair${it.holder ? ` is-${it.holder}` : ""}`} aria-hidden="true">
        <Face look={agent.look} className="is-agent" />
        <span className="clb-wire">
          <i className="clb-ball" />
        </span>
        <PartyFace party={it.party} team={team} plan={plan} />
      </span>
      <span className="clb-x-text">
        <b title={it.title}>
          <Slots text={it.title} />
        </b>
        <small>
          {agent.short} → {with_}
          {word ? ` · ${word}` : ""}
        </small>
        {it.replies.slice(-2).map((r, i) => (
          <span key={`${r.at}-${i}`} className={`clb-reply is-${r.kind}${r.ok ? "" : " is-no"}`} title={r.text || r.title}>
            <MessageSquareReply size={11} aria-hidden="true" />
            <span>
              <b>{r.name}</b> {r.text || r.title}
            </span>
          </span>
        ))}
        {it.handsTo.map((h) => (
          <span key={h.lane} className={`clb-handsto is-l${h.lane} is-${h.state}`}>
            <Repeat2 size={11} aria-hidden="true" /> hands over to {h.letter} · {h.label}
          </span>
        ))}
      </span>
      <span className="clb-x-state" title={it.state}>
        <Icon size={14} className={it.state === "running" ? "spin" : undefined} aria-hidden="true" />
      </span>
    </li>
  );
}

/** One workstream as a swimlane: its lead, its state, the hand-off it starts from, and every hand-off in it. */
function Swimlane({ lane, many, team, plan }) {
  const lead = agentView(team, plan, lane.lead);
  return (
    <section className={`clb-lane is-l${lane.index} is-${lane.state}`} aria-label={`Workstream ${lane.label}`}>
      <header className="clb-lane-head">
        {many && <span className={`clb-tag is-l${lane.index}`}>{lane.letter}</span>}
        <span className="clb-lane-name">
          <b>{lane.label}</b>
          <small>
            <Face look={lead.look} className="is-lead" /> {lead.name}
          </small>
        </span>
        <span className={`clb-state is-${lane.state}`}>{LANE_WORD[lane.state] ?? lane.state}</span>
      </header>
      {lane.handoff && (
        <p className={`clb-relay is-${lane.handoff.state}`}>
          <Repeat2 size={12} aria-hidden="true" />
          <span>
            {lane.handoff.state === "done" ? "Took over" : lane.handoff.state === "stopped" ? "Was to take over" : "Takes over"} from <b>{lane.handoff.from != null ? `workstream ${String.fromCharCode(65 + lane.handoff.from)}` : "the work"}</b> after step {lane.handoff.n}
            {lane.handoff.answers ? `: ${Object.keys(lane.handoff.answers).slice(0, 3).join(", ")} handed over` : ""}
          </span>
        </p>
      )}
      <ol className="clb-track">
        {lane.items.map((it) => (
          <Exchange key={it.n} it={it} team={team} plan={plan} />
        ))}
      </ol>
    </section>
  );
}

function Tally({ icon: Icon, n, label, tone }) {
  return (
    <li className={`clb-tally-item is-${tone}${n ? "" : " is-zero"}`}>
      <span className="clb-tally-icon">
        <Icon size={13} aria-hidden="true" />
      </span>
      <b>{n}</b>
      <span>{label}</span>
    </li>
  );
}

/**
 * Collaboration: who is waiting on whom while the work runs. The hand-offs that hold the work now (a person's task or
 * approval, a partner's agent over A2A, a customer, another workstream, the AI workforce), longest first and decided
 * right here; then each workstream as a swimlane of hand-offs between its agents and the people, partners, customers
 * and systems they work with, with the replies that came back.
 */
export default function Collaboration({ plan, execution, workflows, live, team, people, partners, onOpenWorkflow, renderAsk }) {
  const now = useNow();
  const contactName = useMemo(() => (key) => team?.contacts?.find((c) => c.key === key)?.name ?? null, [team]);
  const model = useMemo(() => collaboration(plan, execution, workflows, { live, people, partners, contactName, now }), [plan, execution, workflows, live, people, partners, contactName, now]);
  if (!model || !model.lanes.some((l) => l.items.length)) return null;
  const { counts, lanes, finished } = model;
  const open = model.waits;
  const many = lanes.length > 1;
  // While it runs: who the work waits on now; once delivered: who took part.
  const n = finished ? model.involved : counts;
  return (
    <section className={`clb${finished ? " is-finished" : ""}`} aria-label="Who is waiting on whom" data-raw="">
      <header className="clb-head">
        <span className="clb-kicker">
          <ArrowRightLeft size={13} aria-hidden="true" /> Collaboration · who is waiting on whom
        </span>
        <p className="clb-headline">{model.headline}</p>
        <ul className="clb-tally" aria-label={finished ? "Who took part" : "Waiting now"}>
          <li className="clb-tally-label">{finished ? "Took part" : "Waiting on"}</li>
          <Tally icon={UserRoundCheck} n={n.people} label={n.people === 1 ? "person" : "people"} tone="person" />
          <Tally icon={Waypoints} n={n.partners} label={n.partners === 1 ? "partner" : "partners"} tone="partner" />
          <Tally icon={Gem} n={n.customers} label={n.customers === 1 ? "customer" : "customers"} tone="customer" />
          {(many || n.workstreams > 0) && <Tally icon={Repeat2} n={n.workstreams} label={finished ? (n.workstreams === 1 ? "relay" : "relays") : n.workstreams === 1 ? "workstream" : "workstreams"} tone="stream" />}
          {n.workforce > 0 && <Tally icon={Sparkles} n={n.workforce} label="AI workforce" tone="workforce" />}
          <li className="clb-tally-done">
            <CircleCheck size={13} aria-hidden="true" /> <b>{counts.handoffsDone}</b> of {counts.handoffs} hand-offs done
            {counts.replies ? ` · ${counts.replies} ${counts.replies === 1 ? "reply" : "replies"} back` : ""}
          </li>
        </ul>
      </header>
      {open.length > 0 ? (
        <div className="clb-now">
          <h5 className="clb-sub">
            <Hourglass size={13} aria-hidden="true" /> Waiting now <span>{open.length}</span>
          </h5>
          <ol className="clb-waits">
            {open.map((w) => (
              <WaitCard key={`${w.kind}-${w.lane}-${w.n}`} w={w} team={team} plan={plan} renderAsk={renderAsk} onOpenWorkflow={onOpenWorkflow} />
            ))}
          </ol>
        </div>
      ) : (
        !finished && (
          <p className="clb-calm">
            <CircleCheck size={14} aria-hidden="true" /> Nobody is waiting on anyone: the agents are moving the work on.
          </p>
        )
      )}
      <div className={`clb-lanes${many ? "" : " is-one"}`} style={{ "--lanes": Math.min(3, lanes.length) }}>
        {lanes.map((lane) => (
          <Swimlane key={lane.index} lane={lane} many={many} team={team} plan={plan} />
        ))}
      </div>
      <footer className="clb-legend" aria-hidden="true">
        <span className="is-agent">the agent works</span>
        <span className="is-them">waiting on them</span>
        <span className="is-both">together, live</span>
        <span className="is-done">done</span>
      </footer>
    </section>
  );
}
