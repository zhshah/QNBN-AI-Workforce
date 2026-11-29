import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Bot,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CirclePlus,
  ClipboardCheck,
  ClipboardList,
  Construction,
  ContactRound,
  Crown,
  DatabaseZap,
  ExternalLink,
  Gauge,
  Gem,
  GitFork,
  Handshake,
  Hourglass,
  KeyRound,
  ListChecks,
  ListTree,
  LoaderCircle,
  Mail,
  MessageCircle,
  MessageSquareText,
  MessageSquareWarning,
  MessagesSquare,
  Mic,
  Network,
  PanelRight,
  PhoneCall,
  Play,
  Receipt,
  Repeat2,
  Save,
  Scale,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Shovel,
  Siren,
  Sparkles,
  Square,
  Target,
  Trash2,
  UserPlus,
  UserRound,
  UserRoundCheck,
  Waypoints,
  Webhook,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { api, orchestratorSay, useLive } from "../../api.js";
import { useAgentic } from "../agentic/agenticKit.jsx";
import { agentOf, STATUS } from "../team.js";
import Avatar, { agentLook, crestLook, personLook } from "../Avatar.jsx";
import { useBranding } from "../../branding.jsx";
import { Citation, Rich, StepRow } from "../assistant/Assistant.jsx";
import { SourceMark } from "../assistant/SourceMark.jsx";
import { SOURCES } from "../assistant/sources.js";
import { AnswerBlocks } from "../visuals/VisualBlock.jsx";
import { focusLiveOps } from "../network/focus.js";
import "../assistant/assistant.css";
import "./orchestrator.css";
import { agentDisplay, roleOf } from "../agentIdentity.js";
import { Hub, liveSteps, OrchestratorMark, planHub, workforceHub } from "./Command.jsx";
import Collaboration from "./Collaboration.jsx";
import CaseLink from "../cases/CaseLink.jsx";
import { saveAsProcess } from "./orchestratorApi.js";
import DemoText from "../DemoText.jsx";
import { DEMO } from "../demoTexts.js";
import { can, pageShown, useAccess } from "../access/accessStore.js";
import { planPowers, roleLines } from "./youWords.js";

export { OrchestratorMark };

const TYPES = {
  agent: { label: "Agent", icon: Bot },
  person: { label: "Person", icon: UserRound },
  customer: { label: "Customer", icon: Gem },
  partner: { label: "Partner", icon: Handshake },
  entity: { label: "Entity", icon: Network },
  scenario: { label: "Process", icon: Workflow },
};
const STEP = {
  call: { label: "Call", icon: PhoneCall },
  email: { label: "Email", icon: Mail },
  whatsapp: { label: "WhatsApp", icon: MessageCircle },
  sms: { label: "SMS", icon: MessageSquareText },
  approval: { label: "Approval", icon: KeyRound },
  task: { label: "Task", icon: ListChecks },
  human: { label: "Person's task", icon: UserRoundCheck },
  data: { label: "Check the data", icon: DatabaseZap },
  partner: { label: "Partner agent (A2A)", icon: Waypoints },
  record: { label: "QNBN record", icon: ClipboardList },
  d365: { label: "Dynamics 365", icon: ClipboardCheck },
  d365record: { label: "Dynamics 365 record", icon: ClipboardCheck },
  contact: { label: "Contact", icon: ContactRound },
  create_agent: { label: "New agent", icon: UserPlus },
  run_scenario: { label: "Run process", icon: Workflow },
  run_playbook: { label: "AI workforce playbook", icon: Sparkles },
  action: { label: "Platform action", icon: Zap },
  agent_job: { label: "AI agent job", icon: Bot },
};
const VERDICT = {
  ok: { label: "Allowed", icon: ShieldCheck },
  approval: { label: "Needs a person", icon: ShieldAlert },
  blocked: { label: "Blocked for you", icon: ShieldX },
};
// The Dynamics 365 app each kind of record lives in (public/ms-icons).
const RECORD_ICON = { opportunity: "d365-sales", account: "d365-sales", case: "d365-customer-service", task: "d365", note: "d365", workorder: "d365" };
const PHASE = { reading: "Reading the request…", thinking: "Checking the systems and the team…", answering: "Writing back…" };
// Where work the desks took on came from (an email, or a client's call or chat to the service desk).
const ORIGIN_LABEL = { email: "Email", call: "Call", whatsapp: "WhatsApp", sms: "SMS", chat: "Chat", a2a: "Partner agent", mcp: "Copilot · MCP", signal: "Webhook" };
const ORIGIN_ICON = { email: Mail, call: PhoneCall, whatsapp: MessageCircle, sms: MessageSquareText, chat: MessagesSquare, a2a: Waypoints, mcp: Bot, signal: Webhook };
const THREAD_STATUS = { open: "New", gathering: "Gathering details", proposed: "Plan ready", running: "Running", done: "Done", attention: "Needs a person", cancelled: "Cancelled", failed: "Failed" };
const FLOW = [
  ["Ask", "any question or job, with @mentions"],
  ["Brief", "it asks only what matters"],
  ["Delegate", "workstreams to agents, people and partners"],
  ["Check", "your role ∩ each agent's permissions"],
  ["Confirm", "nothing runs before you do"],
  ["Close the loop", "live, checked in the systems, reported"],
];
const MAX_TEXT = 1500;
const MENTION = /@\[([^\]\n]{1,80})\]\((agent|person|partner|customer|entity|scenario):([^)\s]{1,80})\)/g;
// A short first line that opens in bold is the answer's headline: drawn as one bold line, its citations after it.
const isHeadline = (line) => line.startsWith("**") && line.length <= 340;
function headline(line) {
  const [, body, refs] = /^(.*?)((?:\s*\[\d{1,3}\])*)\s*$/s.exec(line);
  return `**${body.replace(/\*\*/g, "").trim()}**${refs.replace(/\s+/g, "")}`;
}
const ATTENTION_KIND = { decision: "Decision", incident: "Incident", permit: "Digging risk", complaint: "Complaint", billing: "Receivables", works: "Planned works", mission: "Mission", vip: "VIP arrival", plant: "Plant" };
const ATTENTION_ICON = { decision: Scale, incident: Siren, permit: Shovel, complaint: MessageSquareWarning, billing: Receipt, works: Construction, mission: Workflow, vip: Crown, plant: Gauge };
const Recognition = typeof window !== "undefined" ? (window.SpeechRecognition ?? window.webkitSpeechRecognition ?? null) : null;
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const fold = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "");
const dayOf = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "");
// A conversation's stamp in the list: the time today, the date before (both on hover).
const whenOf = (iso) => (iso && new Date(iso).toDateString() === new Date().toDateString() ? timeOf(iso) : dayOf(iso));
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LETTER = "ABCD";

/** The message as people read it: the composer's mention tokens become chips. */
function UserText({ text }) {
  const parts = [];
  let last = 0;
  for (const m of String(text).matchAll(MENTION)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const Icon = TYPES[m[2]]?.icon ?? Target;
    parts.push(
      <span key={m.index} className={`orc-chip is-${m[2]}`} title={`${TYPES[m[2]]?.label ?? m[2]}: ${m[1]}`}>
        <Icon size={12} aria-hidden="true" />
        {m[1]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <p className="orc-user-text">{parts}</p>;
}

function Who({ team, agentKey, plan }) {
  if (String(agentKey).startsWith("new:")) {
    const spec = plan.steps.find((s) => s.type === "create_agent" && s.newAgent?.ref === agentKey.slice(4))?.newAgent;
    return (
      <span className="orc-who is-new">
        <Avatar look={crestLook({ name: spec?.name ?? "New", title: spec?.title, department: spec?.department })} />
        <span>
          <b>{spec?.title ? roleOf(spec) : (spec?.name ?? "New agent")}</b>
          <small>{spec?.name ? `${spec.name} · new, just in time` : "new · just in time"}</small>
        </span>
      </span>
    );
  }
  const agent = agentOf(team, agentKey);
  if (!agent) return <span className="orc-who">{agentKey || "—"}</span>;
  return (
    <span className="orc-who">
      <Avatar look={agentLook(agent)} />
      <span>
        <b>{agentDisplay(agent).name}</b>
        <small>{agentDisplay(agent).title}</small>
      </span>
    </span>
  );
}

/** Someone a step reaches: a contact, the guest, or a person this plan's contact step adds (new:<ref>). */
function Person({ team, contactKey, guestName, plan }) {
  if (!contactKey) return null;
  const added = String(contactKey).startsWith("new:") ? plan?.steps.find((s) => s.type === "contact" && s.contact?.ref === contactKey.slice(4)) : null;
  const contact = added ? null : team?.contacts.find((c) => c.key === contactKey);
  const view = added ? (added.contactView ?? { name: added.contact?.name, organisation: added.contact?.organisation, update: Boolean(added.contact?.key) }) : null;
  const name = contactKey === "guest" ? (guestName ?? "the guest") : view ? view.name || "New contact" : (contact?.name ?? contactKey);
  const role = contactKey === "guest" ? "guest" : view ? view.organisation || (view.update ? "contact" : "new contact") : contact?.organisation || contact?.role;
  return (
    <span className="orc-person">
      <Avatar look={personLook(name)} />
      <span>
        <b>{name}</b>
        {role && <small>{role}</small>}
      </span>
    </span>
  );
}

/** A step title with its captured values ({Quote}) as chips: they are filled in during the work. */
function StepTitle({ text }) {
  const parts = String(text ?? "").split(/\{([^{}\n]{1,40})\}/);
  return (
    <b>
      {parts.map((part, i) =>
        i % 2 ? (
          <span key={i} className="orc-slot" title="Filled in during the work, from what an earlier step captures">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </b>
  );
}

/** A contact step: who is added to the contacts or changed, and what changes (numbers and addresses masked). */
function ContactCast({ step }) {
  const v = step.contactView ?? { name: step.contact?.name, organisation: step.contact?.organisation, update: Boolean(step.contact?.key), fields: [] };
  const other = v.update ? (v.fields ?? []).filter((f) => f !== "phone" && f !== "email") : [];
  return (
    <>
      <span className={`orc-person${v.update ? "" : " is-new"}`}>
        <Avatar look={personLook(v.name || "New contact")} />
        <span>
          <b>{v.name || "New contact"}</b>
          <small>{[v.update ? "in the contacts" : "new contact", v.organisation && v.organisation !== v.name ? v.organisation : null].filter(Boolean).join(" · ")}</small>
        </span>
      </span>
      {v.phone && (
        <span className="orc-chip is-person" title="The number the agents ring and text">
          <PhoneCall size={12} aria-hidden="true" /> {v.phone}
        </span>
      )}
      {v.email && (
        <span className="orc-chip is-person" title="Where the agents' emails go">
          <Mail size={12} aria-hidden="true" /> {v.email}
        </span>
      )}
      {other.length > 0 && <span className="orc-chip is-scenario">{other.join(", ")}</span>}
    </>
  );
}

/** The one person a plan names to approve a step: the card goes to them in Microsoft Teams and the app. */
function Approver({ person }) {
  return (
    <span className="orc-person is-approver" title={`Only ${person.name} decides, in Microsoft Teams or the app`}>
      <Avatar look={personLook(person.name)} />
      <span>
        <b>
          <UserRoundCheck size={12} aria-hidden="true" /> {person.name}
        </b>
        <small>approves</small>
      </span>
    </span>
  );
}

/** A person given a task: a colleague (Microsoft Entra ID) or a contact, with when it is needed. */
function Assignee({ s, team, plan }) {
  if (s.assigneePerson || s.assignee) {
    const name = s.assigneePerson?.name ?? s.assignee;
    return (
      <span className="orc-person is-approver" title={`${name} gets the task on their Microsoft Teams card and in the app; the work waits until it is done`}>
        <Avatar look={personLook(name)} />
        <span>
          <b>
            <UserRoundCheck size={12} aria-hidden="true" /> {name}
          </b>
          <small>their task{s.dueMinutes ? ` · within ${s.dueMinutes} min` : ""}</small>
        </span>
      </span>
    );
  }
  return (
    <>
      <Person team={team} contactKey={s.to} plan={plan} />
      <span className="orc-plus" title="The work waits until it is marked done">
        their task{s.dueMinutes ? ` · ${s.dueMinutes} min` : ""}
      </span>
    </>
  );
}

/** A Dynamics 365 record a step writes: the table, what it is, where it goes now, and whether a person approves it first. */
function RecordCast({ s }) {
  const v = s.recordView ?? { op: s.d365?.op, table: s.d365?.table, label: s.d365?.table ?? "Record", text: s.d365?.fields?.name ?? s.d365?.fields?.title ?? s.d365?.fields?.subject ?? "" };
  const where = { local: "kept in the app until Dynamics 365 is connected", pending: "waits to sync while Dynamics 365 reconnects" }[v.where];
  return (
    <>
      <span className="orc-chip is-record" title={[v.text, where].filter(Boolean).join(" · ")}>
        <img src={`/ms-icons/${RECORD_ICON[v.table] ?? "d365"}.svg`} alt="" aria-hidden="true" />
        <span>
          <b>
            {v.op === "update" ? "Updates" : "New"} {String(v.label).toLowerCase()}
          </b>
          {v.text && <small>{v.text}</small>}
        </span>
      </span>
      {s.gate && (
        <span className="orc-plus is-gate" title={s.gate.reason ?? "A person approves it before it is written"}>
          <KeyRound size={11} aria-hidden="true" /> a person approves it first
        </span>
      )}
    </>
  );
}

/** An AI workforce playbook a step hands work to: its name and the agents who run it. */
function PlaybookCast({ s, team }) {
  const v = s.playbookView;
  const args = Object.entries(s.args ?? {});
  return (
    <>
      <span className="orc-chip is-scenario" title={v?.describe ?? s.playbook}>
        <Sparkles size={12} aria-hidden="true" /> {v?.label ?? s.playbook}
      </span>
      {(v?.agents ?? []).slice(0, 4).map((a) => {
        const agent = agentOf(team, a.key);
        return (
          <span key={a.key ?? a.name} className="orc-who is-compact" title={`${a.name}${a.title ? `, ${a.title}` : ""}`}>
            <Avatar look={agent ? agentLook(agent) : crestLook({ name: a.name ?? "Agent", title: a.title })} />
            <span>
              <b>{String(a.name ?? "").split(" ")[0]}</b>
            </span>
          </span>
        );
      })}
      {args.length > 0 && (
        <span className="orc-plus" title="What the playbook works on">
          {args.map(([k, val]) => `${k}: ${val}`).join(" · ")}
        </span>
      )}
    </>
  );
}

// How a platform action's risk reads on its chip.
const RISK_WORD = { read: "reads", write: "changes records", send: "sends", money: "commits money" };

/** A platform action a step runs: what it is, what it risks and the inputs it is given. */
function ActionCast({ s }) {
  const v = s.actionView;
  const inputs = v?.inputs ?? Object.entries(s.inputs ?? {}).map(([key, value]) => ({ key, label: key, value: typeof value === "string" ? value : JSON.stringify(value) }));
  return (
    <>
      <span className={`orc-chip is-action is-risk-${v?.risk ?? "read"}`} title={v ? `${v.module} · ${v.riskLabel}` : s.action}>
        <Zap size={12} aria-hidden="true" />
        <span>
          <b>{v?.title ?? s.action}</b>
          <small>{v ? `${v.module} · ${RISK_WORD[v.risk] ?? v.risk}` : "platform action"}</small>
        </span>
      </span>
      {inputs.length > 0 && (
        <span className="orc-plus" title={inputs.map((i) => `${i.label}: ${i.value}`).join("\n")}>
          {inputs
            .slice(0, 3)
            .map((i) => `${i.label}: ${String(i.value).slice(0, 40)}`)
            .join(" · ")}
          {inputs.length > 3 ? ` · +${inputs.length - 3}` : ""}
        </span>
      )}
    </>
  );
}

/** An AI agent job a step gives: its goal, the tools it may use and the results it returns. */
function JobCast({ s }) {
  const v = s.jobView;
  const outputs = s.outputs ?? [];
  return (
    <>
      <span className="orc-chip is-job" title={s.goal}>
        <Bot size={12} aria-hidden="true" />
        <span>
          <b>works it out</b>
          <small>{v ? `${v.toolCount} tool${v.toolCount === 1 ? "" : "s"}${v.chosen ? " chosen" : " from its skills"}` : "with its skills' tools"}</small>
        </span>
      </span>
      {outputs.length > 0 && (
        <span className="orc-plus" title={outputs.map((o) => `${o.label} (${o.type})${o.description ? `: ${o.description}` : ""}`).join("\n")}>
          returns {outputs.map((o) => o.label).join(", ")}
        </span>
      )}
      {v?.asks?.length > 0 && (
        <span className="orc-plus is-gate" title={`Needs a person's approval, so reported rather than done: ${v.asks.join(", ")}`}>
          <KeyRound size={11} aria-hidden="true" /> reports what needs approval
        </span>
      )}
    </>
  );
}

/** One step of the plan: what it is, who does it, who it involves, and its verdict for the person. */
function PlanStep({ s, plan, team, guestName, onNavigate = null }) {
  const T = STEP[s.type] ?? STEP.task;
  const status = s.verdict?.status ?? "ok";
  const V = VERDICT[status];
  return (
    <li className={`orc-step is-${status}`}>
      <span className="orc-step-n">{s.n}</span>
      <span className="orc-step-type" title={T.label}>
        <T.icon size={15} aria-hidden="true" />
      </span>
      <div className="orc-step-main">
        <div className="orc-step-title">
          <StepTitle text={s.title} />
          {s.type === "approval" && s.amount != null && <em>{qar(s.amount)}</em>}
          {s.type === "approval" && s.amount == null && s.amountFrom && <em>amount from “{s.amountFrom}”</em>}
          {s.type === "d365record" && s.gate?.amount != null && <em>{qar(s.gate.amount)}</em>}
        </div>
        <div className="orc-step-cast">
          {s.type === "create_agent" ? (
            <span className="orc-who is-new">
              <Avatar look={crestLook({ name: s.newAgent?.name ?? "New", title: s.newAgent?.title, department: s.newAgent?.department })} />
              <span>
                <b>{s.newAgent?.title ? roleOf(s.newAgent) : s.newAgent?.name}</b>
                <small>
                  {s.newAgent?.name} · spawned for this job · {s.newAgent?.skills?.join(", ")}
                </small>
              </span>
            </span>
          ) : s.type === "run_scenario" ? (
            <span className="orc-chip is-scenario">
              <Workflow size={12} aria-hidden="true" /> {s.scenarioName ?? s.scenario}
            </span>
          ) : s.type === "run_playbook" ? (
            <PlaybookCast s={s} team={team} />
          ) : s.type === "contact" ? (
            <ContactCast step={s} />
          ) : (
            <>
              <Who team={team} agentKey={s.agent} plan={plan} />
              {s.type === "d365record" && <RecordCast s={s} />}
              {s.type === "action" && <ActionCast s={s} />}
              {s.type === "agent_job" && <JobCast s={s} />}
              {s.type === "human" && (
                <>
                  <span className="orc-arrow" aria-hidden="true">
                    →
                  </span>
                  <Assignee s={s} team={team} plan={plan} />
                </>
              )}
              {s.type === "data" && (
                <span className="orc-chip is-data" title={`${s.question ?? ""}${s.capture ? ` → {${s.capture}}` : ""}`}>
                  <DatabaseZap size={12} aria-hidden="true" /> asks the systems{s.capture ? ` → {${s.capture}}` : ""}
                </span>
              )}
              {s.to && s.type !== "human" && (
                <>
                  <span className="orc-arrow" aria-hidden="true">
                    →
                  </span>
                  <Person team={team} contactKey={s.to} guestName={guestName} plan={plan} />
                </>
              )}
              {s.partner && (
                <>
                  <span className="orc-plus" title="Joins the same call">
                    + joins the call
                  </span>
                  <Person team={team} contactKey={s.partner} plan={plan} />
                </>
              )}
              {s.type === "approval" && s.approverPerson && (
                <>
                  <span className="orc-arrow" aria-hidden="true">
                    →
                  </span>
                  <Approver person={s.approverPerson} />
                </>
              )}
            </>
          )}
        </div>
        {(s.type === "data" ? s.question : s.type === "agent_job" ? s.goal : s.why) && <p className="orc-step-why">{s.type === "data" ? `“${s.question}”` : s.type === "agent_job" ? `“${s.goal}”` : s.why}</p>}
      </div>
      <span className={`orc-step-verdict is-${status}`} title={(s.verdict?.reasons ?? []).join("\n") || V.label}>
        <V.icon size={14} aria-hidden="true" />
        <span>
          <b>{V.label}</b>
          {s.verdict?.reasons?.[0] && <small>{s.verdict.reasons[0]}</small>}
        </span>
      </span>
    </li>
  );
}

/** The plan's workstreams (or its one line of work): who leads each, when it starts, and its steps. */
function PlanSteps({ plan, team, guestName, onNavigate = null }) {
  if (!plan.streams?.length) {
    return (
      <ol className="orc-steps">
        {plan.steps.map((s) => (
          <PlanStep key={s.n} s={s} plan={plan} team={team} guestName={guestName} onNavigate={onNavigate} />
        ))}
      </ol>
    );
  }
  // Contacts saved and agents spawned when the person confirms: before any workstream starts.
  const inStreams = new Set(plan.streams.flatMap((st) => st.steps));
  const before = plan.steps.filter((s) => !inStreams.has(s.n));
  return (
    <div className="cmd-streams">
      {before.length > 0 && (
        <section className="cmd-stream is-before" aria-label="Before the work starts">
          <header className="cmd-stream-head">
            <span className="cmd-stream-tag">
              <Sparkles size={12} aria-hidden="true" />
            </span>
            <b>Before the work starts</b>
            <small>done when you confirm</small>
          </header>
          <ol className="orc-steps">
            {before.map((s) => (
              <PlanStep key={s.n} s={s} plan={plan} team={team} guestName={guestName} onNavigate={onNavigate} />
            ))}
          </ol>
        </section>
      )}
      {plan.streams.map((st, i) => {
        const lead = agentOf(team, st.lead);
        return (
          <section key={st.label} className={`cmd-stream is-l${i}`} aria-label={`Workstream ${st.label}`}>
            <header className="cmd-stream-head">
              <span className="cmd-stream-tag">{LETTER[i] ?? i + 1}</span>
              <b>{st.label}</b>
              <small>led by {lead ? agentDisplay(lead).name : String(st.lead ?? "").startsWith("new:") ? "a new agent" : "the team"}</small>
              <span className="cmd-when">{st.after ? `starts when step ${st.after} is done` : "starts at once"}</span>
            </header>
            <ol className="orc-steps">
              {st.steps.map((n) => {
                const s = plan.steps.find((x) => x.n === n);
                return s ? <PlanStep key={n} s={s} plan={plan} team={team} guestName={guestName} onNavigate={onNavigate} /> : null;
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}

/** The plan on the table: the delegation hub, each step with who does it and who it involves, and its verdict for the person. */
function PlanCard({ plan, thread, team, people, partners, latest, busy, onConfirm, onChange, onDiscard, onNavigate = null }) {
  const v = plan.verdict;
  const running = Boolean(thread.execution) && thread.execution.version === plan.version;
  const guestName = thread.mentions?.find((m) => m.type === "customer" && m.id === `guest:${plan.customer}`)?.label ?? null;
  const tone = !v.ok ? "blocked" : v.approvals ? "approval" : "ok";
  const VIcon = VERDICT[tone].icon;
  const graph = useMemo(() => planHub(plan, { team, people, partners, guestName }), [plan, team, people, partners, guestName]);
  const humans = plan.steps.filter((s) => s.type === "human").length;
  const lanes = plan.streams?.length ?? 1;
  return (
    <section className={`orc-plan is-${tone}${latest ? "" : " is-old"}`} aria-label={`Plan: ${plan.title}`}>
      <header className="orc-plan-head">
        <span className="orc-kicker">
          <ListTree size={14} aria-hidden="true" /> Plan v{plan.version}
          {plan.etaMinutes ? ` · about ${plan.etaMinutes >= 120 ? `${Math.round(plan.etaMinutes / 60)} hours` : `${plan.etaMinutes} min`}` : ""} · {plan.steps.length} steps
          {lanes > 1 ? ` · ${lanes} workstreams in parallel` : ""}
          {humans ? ` · ${humans} for people` : ""}
        </span>
        <h3>{plan.title}</h3>
        {plan.summary && <p>{plan.summary}</p>}
      </header>
      <div className={`orc-verdict is-${tone}`}>
        <VIcon size={18} aria-hidden="true" />
        <span>
          <b>{!v.ok ? `${v.blocked} step${v.blocked === 1 ? " is" : "s are"} blocked for ${v.checkedFor?.name ?? "you"}` : v.approvals ? `Within your permissions · ${v.approvals} step${v.approvals === 1 ? " asks" : "s ask"} a person during the work` : "Everything is within your permissions"}</b>
          <small>
            Checked for {v.checkedFor?.name ?? "you"}: your roles ∩ each agent's permissions and job rules{v.general?.length ? ` · ${v.general.join(" · ")}` : ""}
          </small>
        </span>
      </div>
      {graph.inner.length > 0 && <Hub center={{ label: "AI Orchestrator", sub: lanes > 1 ? `delegates ${lanes} workstreams` : "delegates · checks · closes the loop" }} {...graph} label={`Who does what: ${plan.title}`} />}
      <PlanSteps plan={plan} team={team} guestName={guestName} onNavigate={onNavigate} />
      {plan.deliverables?.length > 0 && (
        <p className="orc-deliverables">
          <Target size={14} aria-hidden="true" /> You get: {plan.deliverables.join(" · ")}
        </p>
      )}
      {latest && !running && !plan.discarded && (
        <footer className="orc-actions">
          <button type="button" className="btn-primary orc-confirm" disabled={!v.ok || busy} onClick={onConfirm} title={v.ok ? "Start the work now" : "Some steps are blocked for you: change the plan or ask someone with the right role"}>
            {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />} Confirm and run
          </button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={onChange}>
            Change something
          </button>
          <button type="button" className="orc-link" disabled={busy} onClick={onDiscard}>
            Set aside
          </button>
        </footer>
      )}
      {plan.discarded && <p className="orc-note">Set aside.</p>}
    </section>
  );
}

const TRACE_ICON = { done: CircleCheck, preview: CircleCheck, skipped: CircleDashed, failed: CircleAlert, running: LoaderCircle, waiting: Hourglass, queued: Hourglass };
const LOOP_ICON = { ok: CircleCheck, open: CircleAlert, pending: CircleDashed };
const DONE_STEP = new Set(["done", "preview", "skipped"]);
const ON_CALL = new Set(["claimed", "live"]);
// Steps that hand a piece of work to a process or an AI workforce playbook, run as its own mission.
const JOB_STEP = new Set(["run_scenario", "run_playbook"]);
// Steps the Orchestrator runs itself: a platform action, an AI agent job.
const RUN_STEP = new Set(["action", "agent_job"]);
const RUN_STATE = { needs_approval: ["Needs a person", "warn"], blocked: ["Blocked", "bad"], failed: ["Failed", "bad"], stopped: ["Stopped", "warn"], skipped: ["Not run", "muted"] };
const TOOL_STATE = { done: CircleCheck, needs_approval: ShieldAlert, blocked: ShieldX, forbidden: ShieldX };
const safeHref = (link) => (typeof link === "string" && (/^https:\/\//i.test(link) || /^\/(?!\/)/.test(link)) ? link : null);
// A tool's summary in a trace; why it waits for a person without the platform's words before it (its icon says so).
const toolSummary = (e) => (e.status === "needs_approval" ? String(e.summary ?? "").replace(/^Needs a person's approval:\s*/i, "") : e.summary);

/** What a platform action or an agent job did: its results, what needs a person, and (an agent job) each tool it used. */
function RunDetail({ s, run }) {
  const outputs = Object.entries(run.outputs ?? {});
  const href = safeHref(run.link);
  const trace = (run.trace ?? []).filter((e) => e.kind !== "finish");
  return (
    <div className="cmd-run">
      {RUN_STATE[run.status] && <span className={`orc-pill is-${RUN_STATE[run.status][1]}`}>{RUN_STATE[run.status][0]}</span>}
      {outputs.length > 0 && (
        <dl className="cmd-run-outputs">
          {outputs.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value == null ? <em>not found</em> : Array.isArray(value) ? value.join(", ") : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {(run.needsApproval ?? []).length > 0 && (
        <ul className="cmd-run-asks" aria-label="What needs a person">
          {run.needsApproval.map((n, i) => (
            <li key={`${n.action}-${i}`}>
              <ShieldAlert size={12} aria-hidden="true" /> <b>{n.title}</b> {n.reason}
            </li>
          ))}
        </ul>
      )}
      {s.type === "agent_job" && trace.length > 0 && (
        <details className="cmd-run-trace">
          <summary>
            {trace.filter((e) => e.kind === "tool").length} tool{trace.filter((e) => e.kind === "tool").length === 1 ? "" : "s"} used
          </summary>
          <ol>
            {trace.map((e, i) => {
              const Icon = e.ok ? CircleCheck : (TOOL_STATE[e.status] ?? (e.ok === false ? CircleAlert : CircleDashed));
              return (
                <li key={`${e.at}-${i}`} className={`is-${e.ok ? "ok" : e.ok === false ? "bad" : "info"}`}>
                  <Icon size={12} aria-hidden="true" />
                  <span>
                    <b>{e.title}</b> {toolSummary(e)}
                  </span>
                </li>
              );
            })}
          </ol>
        </details>
      )}
      {href && (
        <a className="cmd-chip is-link" href={href} target={href.startsWith("/") ? undefined : "_blank"} rel="noreferrer">
          Open the result <ExternalLink size={10} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

// The walkthrough's notes for a person's task, the one written for this person first.
const notesFor = (assignee) => [...DEMO.taskNote].sort((a, b) => Number(Boolean(b.who?.test(assignee ?? ""))) - Number(Boolean(a.who?.test(assignee ?? ""))));

/** A person's task or an approval waiting on this step: decided right here, under the same rules as everywhere else. */
function StepAsk({ pending, compact = false }) {
  const [note, setNote] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(null);
  const task = Boolean(pending.task);
  const decide = async (approve) => {
    setWorking(true);
    setError(null);
    try {
      await api.decideAgentRequest(pending.id, approve, note.trim() || null);
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  };
  return (
    <div className={`cmd-ask${compact ? " is-compact" : ""}`}>
      {!compact && <span>{task ? `${pending.assignee ?? "A person"} has it${pending.due ? ` · needed by ${pending.due}` : ""}: mark it done when it is (on their behalf, or they do it on their Teams card)` : `Waiting for ${pending.nominee ?? "a person"}'s approval${pending.amount != null ? ` · ${qar(pending.amount)}` : ""}`}</span>}
      {task && !compact && <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should the team know? (optional)" maxLength={300} aria-label="Note for the team" />}
      {task && !compact && <DemoText inline texts={notesFor(pending.assignee)} disabled={working} onFill={(text) => setNote(text)} />}
      <button type="button" className="btn-primary" disabled={working} onClick={() => decide(true)} data-perm={task ? "missions.start" : "missions.approve"}>
        {task ? <CircleCheck size={13} aria-hidden="true" /> : <ShieldCheck size={13} aria-hidden="true" />} {task ? "Mark done" : "Approve"}
      </button>
      <button type="button" className="btn-secondary" disabled={working} onClick={() => decide(false)} data-perm={task ? "missions.start" : "missions.approve"}>
        {task ? "Can't do it" : "Decline"}
      </button>
      {error && <span className="cmd-ask-error">{error}</span>}
    </div>
  );
}

/** One step as it ran: who did it, when, what it found (captured values, sources, records) and where to see it. */
function TraceStep({ s, live, team, onOpenWorkflow }) {
  const st = live?.status ?? "pending";
  const w = live?.mission ?? null;
  const ms = live?.step ?? null;
  const T = STEP[s.type] ?? STEP.task;
  const Icon = TRACE_ICON[st] ?? CircleDashed;
  const key = live?.key ?? null;
  const pending = key ? (w?.access?.pending ?? []).find((p) => p.step === key) : live?.run?.status === "waiting" && live.run.requestId ? { id: live.run.requestId } : null;
  const log = key ? (w?.data?.log ?? []).filter((e) => e.visit === key) : [];
  // What a call or a record step captured (a data check's answer and a person's note are its detail already).
  const answers = ["call", "record", "d365record"].includes(s.type) ? Object.fromEntries(Object.entries(Object.assign({}, ...log.filter((e) => e.answers).map((e) => e.answers))).filter(([k]) => !/ link$/.test(k))) : {};
  const outcome = log.find((e) => e.type === "call" && e.label)?.label ?? null;
  const call = key ? w?.calls?.find((c) => c.step === key) : null;
  const agent = agentOf(team, ms?.actor ?? s.agent);
  const who = s.type === "run_scenario" ? "process" : s.type === "run_playbook" ? `AI workforce${s.playbookView?.agents?.length ? ` · ${s.playbookView.agents.map((a) => String(a.name ?? "").split(" ")[0]).filter(Boolean).slice(0, 3).join(", ")}` : ""}` : agent ? agentDisplay(agent).name : String(s.agent ?? "").startsWith("new:") ? "new agent" : "the team";
  return (
    <li className={`cmd-tr is-${st}`}>
      <span className="cmd-tr-icon">
        <Icon size={14} className={st === "running" ? "spin" : undefined} aria-hidden="true" />
      </span>
      <div className="cmd-tr-body">
        <div className="cmd-tr-top">
          <T.icon size={13} aria-hidden="true" />
          <b title={ms?.title ?? s.title}>{ms?.title ?? s.title}</b>
          {ms?.clock && st !== "pending" && <time>{ms.clock}</time>}
        </div>
        <div className="cmd-tr-who">
          <span>
            #{s.n} · {who}
          </span>
          {ms?.assignee && (
            <span>
              → {ms.assignee}
              {ms.due ? ` · needed by ${ms.due}` : ""}
            </span>
          )}
          {call && ON_CALL.has(call.status) && <span className="orc-pill is-live">on the call</span>}
        </div>
        {ms?.detail && st !== "pending" && <p className="cmd-tr-detail">{ms.detail}</p>}
        {(outcome || Object.keys(answers).length > 0 || ms?.sources?.length > 0 || ms?.d365Url || ms?.sync || ms?.a2a || call?.conversationId || (JOB_STEP.has(s.type) && w)) && (
          <div className="cmd-chips">
            {outcome && <span className="cmd-chip">Outcome: {outcome}</span>}
            {Object.entries(answers).map(([k, v]) => (
              <span key={k} className="cmd-chip">
                {k}: {String(v).slice(0, 90)}
              </span>
            ))}
            {(ms?.sources ?? []).map((src) => (
              <span key={src} className="cmd-chip is-system">
                <DatabaseZap size={10} aria-hidden="true" /> {src}
              </span>
            ))}
            {ms?.a2a && (
              <span className="cmd-chip is-system">
                <Waypoints size={10} aria-hidden="true" /> A2A {ms.a2a}
              </span>
            )}
            {ms?.d365Url && (
              <a className="cmd-chip is-link" href={ms.d365Url} target="_blank" rel="noreferrer">
                Dynamics 365{ms.d365Id ? ` · ${ms.d365Id}` : ""} <ExternalLink size={10} aria-hidden="true" />
              </a>
            )}
            {ms?.sync === "waiting" && (
              <span className="cmd-chip is-system" title="Dynamics 365 is reconnecting: it is written as soon as it answers">
                <Hourglass size={10} aria-hidden="true" /> waits to sync
              </span>
            )}
            {call?.conversationId && w && (
              <button type="button" className="cmd-chip is-link" onClick={() => onOpenWorkflow?.(w.id)}>
                <PhoneCall size={10} aria-hidden="true" /> The call
              </button>
            )}
            {JOB_STEP.has(s.type) && w && (
              <button type="button" className="cmd-chip is-link" onClick={() => onOpenWorkflow?.(w.id)}>
                {s.type === "run_playbook" ? <Sparkles size={10} aria-hidden="true" /> : null} {w.id} <ExternalLink size={10} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        {RUN_STEP.has(s.type) && live?.run && <RunDetail s={s} run={live.run} />}
        {pending && <StepAsk pending={pending} />}
      </div>
    </li>
  );
}

/** One workstream as its mission runs it: its lead, its state and every step's trace. */
function Lane({ lane, i, plan, live, team, workflows, onOpenWorkflow }) {
  const w = lane.mission ? workflows?.find((x) => x.id === lane.mission) : null;
  const steps = lane.steps.map((n) => plan.steps.find((s) => s.n === n)).filter((s) => s && s.type !== "contact" && s.type !== "create_agent");
  const finished = steps.filter((s) => DONE_STEP.has(live.get(s.n)?.status)).length;
  const processesOnly = steps.length > 0 && steps.every((s) => JOB_STEP.has(s.type) || RUN_STEP.has(s.type));
  const [label, tone] = w ? (STATUS[w.status] ?? [w.status, "info"]) : processesOnly ? [steps.every((s) => RUN_STEP.has(s.type)) ? "Run by the Orchestrator" : "Runs processes", "info"] : lane.mission === null && lane.after ? ["Waits its turn", "muted"] : ["Not started", "muted"];
  const handed = w?.data?.log?.find((e) => e.type === "handoff");
  return (
    <article className={`cmd-lane is-l${i}${w || processesOnly ? "" : " is-queued"}`} aria-label={`Workstream ${lane.label}`}>
      <header className="cmd-lane-head">
        <span className="cmd-stream-tag">{LETTER[i] ?? i + 1}</span>
        <b>{lane.label === "Main" ? "The work" : lane.label}</b>
        <span className={`orc-pill is-${tone}`}>{label}</span>
        {w && <span className="orc-mono">{w.id}</span>}
        {w && (
          <button type="button" className="orc-link" onClick={() => onOpenWorkflow?.(w.id)}>
            Open <ExternalLink size={12} aria-hidden="true" />
          </button>
        )}
      </header>
      {lane.lead && (
        <div className="cmd-tr-who">
          <Who team={team} agentKey={lane.lead} plan={plan} />
          <span>leads it{w?.statusText && !["completed"].includes(w.status) ? ` · ${w.statusText}` : ""}</span>
        </div>
      )}
      <div className="orc-progress" role="progressbar" aria-label="Steps done" aria-valuemin={0} aria-valuemax={steps.length || 1} aria-valuenow={finished}>
        <span style={{ width: `${steps.length ? Math.round((finished / steps.length) * 100) : 0}%` }} />
      </div>
      {!w && lane.after && (
        <p className="cmd-lane-wait">
          <Hourglass size={12} aria-hidden="true" /> Starts when step {lane.after} is done, with what the team captured by then.
        </p>
      )}
      {handed && (
        <div className="cmd-chips">
          <span className="cmd-chip is-system">
            <Repeat2 size={10} aria-hidden="true" /> Handed over:{" "}
            {Object.entries(handed.answers)
              .map(([k, v]) => `${k}: ${String(v).slice(0, 40)}`)
              .join(" · ")}
          </span>
        </div>
      )}
      <ol className="cmd-trace">
        {steps.map((s) => (
          <TraceStep key={s.n} s={s} live={live.get(s.n)} team={team} onOpenWorkflow={onOpenWorkflow} />
        ))}
      </ol>
    </article>
  );
}

/** Whether the loop is closing, while the work runs: each check from the steps that prove it. */
function loopLive(plan, live, people) {
  const group = (key, label, steps) => {
    if (!steps.length) return null;
    const st = steps.map((s) => live.get(s.n)?.status ?? "pending");
    const done = st.filter((x) => DONE_STEP.has(x)).length;
    return { key, label, state: done === st.length ? "ok" : st.includes("failed") ? "open" : "pending", evidence: `${done} of ${st.length} step${st.length === 1 ? "" : "s"} done` };
  };
  const told = plan.steps.filter((s) => ["email", "whatsapp", "sms", "call"].includes(s.type));
  const forClient = told.filter((s) => s.to === "guest" || people?.get(s.to)?.type === "customer");
  const acting = (...risks) => plan.steps.filter((s) => s.type === "action" && risks.includes(s.actionView?.risk));
  return [
    group("informed", forClient.length ? "The client hears the outcome" : "The people involved are told", [...(forClient.length ? forClient : told.filter((s) => s.type !== "call")), ...acting("send")]),
    group("delivered", "The work is delivered (agents, people and partners)", plan.steps.filter((s) => ["call", "human", "partner", "task", "run_scenario", "run_playbook", "agent_job"].includes(s.type))),
    group("records", "The records are updated", [...plan.steps.filter((s) => ["d365", "record", "d365record"].includes(s.type)), ...acting("write", "money")]),
    group("approvals", "Approvals are given", plan.steps.filter((s) => s.type === "approval" || (s.type === "d365record" && s.gate))),
    group("checked", "The result is checked in the systems", plan.steps.filter((s) => s.type === "data")),
  ].filter(Boolean);
}

/** Closing the loop: live from the steps while the work runs, then the Orchestrator's own check of what the missions did. */
function LoopCard({ ex, plan, live, people }) {
  const server = ex.loop ?? null;
  const items = server ? server.items.filter((it) => it.state !== "na") : plan ? loopLive(plan, live, people) : [];
  if (!items.length) return null;
  const running = !ex.finishedAt;
  const tone = server ? (server.closed ? "closed" : "open") : "running";
  return (
    <section className={`cmd-loop is-${tone}`} aria-label="Closing the loop">
      <header>
        {server?.closed ? <CircleCheck size={18} aria-hidden="true" /> : running ? <LoaderCircle size={18} className="spin" aria-hidden="true" /> : <CircleAlert size={18} aria-hidden="true" />}
        <b>{server?.closed ? "Loop closed" : running || !server ? "Closing the loop" : "The loop is still open"}</b>
        <small>{server ? `checked at ${timeOf(server.at)} from what the missions really did` : "each check turns green as the work proves it"}</small>
      </header>
      <ul>
        {items.map((it) => {
          const I = LOOP_ICON[it.state] ?? CircleDashed;
          return (
            <li key={it.key} className={`is-${it.state}`}>
              <I size={15} aria-hidden="true" />
              <span>
                <b>{it.label}</b>
                {it.evidence && <small>{it.evidence}</small>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The work the plan started, as the Orchestrator commands it: who it delegated to (the hub, live), each workstream's
 * mission with every step's trace, the people's tasks and approvals to decide right here, and whether the loop closed.
 */
function Execution({ thread, team, people, partners, workflows, onOpenWorkflow, onCancel, onSaved, onNavigate, busy, canSave }) {
  const ex = thread.execution;
  const done = Boolean(ex.finishedAt);
  const plan = thread.plan?.version === ex.version ? thread.plan : null;
  const live = useMemo(() => liveSteps(plan, ex, workflows), [plan, ex, workflows]);
  const graph = useMemo(() => (plan ? planHub(plan, { team, people, partners, live }) : null), [plan, team, people, partners, live]);
  const lanes = plan ? (ex.streams?.length ? ex.streams : [{ label: "Main", lead: plan.lead ?? plan.steps.find((s) => s.agent)?.agent ?? null, steps: plan.steps.map((s) => s.n), mission: ex.missions.find((m) => m.kind === "plan")?.id ?? null, after: null }]) : [];
  const counted = plan ? plan.steps.filter((s) => s.type !== "contact" && s.type !== "create_agent") : [];
  const finished = counted.filter((s) => DONE_STEP.has(live.get(s.n)?.status)).length;
  const kinds = (k) => graph?.outer.filter((o) => k.includes(o.kind)).length ?? 0;
  return (
    <section className={`orc-exec cmd-live${done ? " is-done" : ""}`} aria-label="The work in progress">
      <header className="cmd-head">
        <span className="orc-kicker">
          {done ? <CircleCheck size={14} aria-hidden="true" /> : <LoaderCircle size={14} className="spin" aria-hidden="true" />} {done ? "Finished" : "Running live"} · confirmed {timeOf(ex.startedAt)} by {ex.by?.name}
        </span>
        <CaseLink thread={thread.id} onNavigate={onNavigate} />
        {plan && <h3>{plan.title}</h3>}
        <ul className="cmd-facts">
          {lanes.length > 1 && (
            <li>
              <GitFork size={12} aria-hidden="true" /> <b>{lanes.length}</b> workstreams in parallel
            </li>
          )}
          {graph && (
            <li>
              <Bot size={12} aria-hidden="true" /> {plural(graph.inner.filter((a) => a.kind === "agent").length, "agent")} · {plural(kinds(["person", "colleague", "customer", "approver"]), "person", "people")} · {plural(kinds(["partner"]), "partner")} · {plural(kinds(["d365", "records", "data"]), "system")}
            </li>
          )}
          {ex.agentsCreated?.length > 0 && (
            <li className="is-warn">
              <UserPlus size={12} aria-hidden="true" /> <b>{ex.agentsCreated.length}</b> sub-agent{ex.agentsCreated.length === 1 ? "" : "s"} spawned
            </li>
          )}
          {plan && (
            <li>
              <ListChecks size={12} aria-hidden="true" /> <b>{finished}</b> of {counted.length} steps done
            </li>
          )}
          {ex.loop && (
            <li className={ex.loop.closed ? "is-ok" : "is-warn"}>
              {ex.loop.closed ? <CircleCheck size={12} aria-hidden="true" /> : <CircleAlert size={12} aria-hidden="true" />} {ex.loop.closed ? "Loop closed" : "Loop open"}
            </li>
          )}
        </ul>
      </header>
      {graph && graph.inner.length > 0 && <Hub live={!done} center={{ label: "AI Orchestrator", sub: done ? (ex.loop?.closed ? "loop closed" : "work finished") : `${finished} of ${counted.length} steps done` }} {...graph} label="The work, live" />}
      {plan && <Collaboration plan={plan} execution={ex} workflows={workflows} live={live} team={team} people={people} partners={partners} onOpenWorkflow={onOpenWorkflow} renderAsk={(pending) => <StepAsk pending={pending} compact />} />}
      {ex.agentsCreated?.length > 0 && (
        <div className="orc-new-agents">
          {ex.agentsCreated.map((a) => (
            <span key={a.key} className="orc-who is-new">
              <Avatar look={crestLook(a)} />
              <span>
                <b>{roleOf(a)}</b>
                <small>
                  {a.name} · {a.expiresAt ? `spawned just in time, until ${dayOf(a.expiresAt)} ${timeOf(a.expiresAt)}` : "kept"}
                </small>
              </span>
            </span>
          ))}
        </div>
      )}
      {ex.contactsSaved?.length > 0 && (
        <div className="orc-new-agents is-contacts" aria-label="Contacts saved for this work">
          {ex.contactsSaved.map((c) => (
            <span key={c.key} className="orc-person">
              <Avatar look={personLook(c.name)} />
              <span>
                <b>{c.name}</b>
                <small>{c.updated ? (c.fields?.length ? `updated: ${c.fields.join(", ")}` : "in the contacts") : `added to the contacts${c.organisation && c.organisation !== c.name ? ` · ${c.organisation}` : ""}`}</small>
              </span>
            </span>
          ))}
        </div>
      )}
      {plan ? (
        <div className="cmd-lanes" style={{ "--cols": Math.min(3, lanes.length) }}>
          {lanes.map((lane, i) => (
            <Lane key={lane.label} lane={lane} i={i} plan={plan} live={live} team={team} workflows={workflows} onOpenWorkflow={onOpenWorkflow} />
          ))}
        </div>
      ) : (
        <ul className="orc-waiting" aria-label="Missions">
          {ex.missions.map((m) => (
            <li key={m.id}>
              <Workflow size={13} aria-hidden="true" />
              <span>
                <b>{m.id}</b> {m.title} · {m.statusText ?? m.status}{" "}
                <button type="button" className="orc-link" onClick={() => onOpenWorkflow?.(m.id)}>
                  Open
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <LoopCard ex={ex} plan={plan} live={live} people={people} />
      {(ex.pending?.some((p) => p.kind !== "stream") || ex.notes?.length > 0) && (
        <ul className="orc-waiting" aria-label="Waiting and not started">
          {(ex.pending ?? [])
            .filter((p) => p.kind !== "stream")
            .map((p) => (
              <li key={`${p.mission}-${p.after}-${p.scenario}`}>
                <CircleDashed size={13} aria-hidden="true" />
                <span>
                  “{p.title}” starts when step {p.afterN ?? p.after?.slice(1)} is done
                  {p.held ? " · that mission needs a person first" : ""}
                </span>
              </li>
            ))}
          {(ex.notes ?? []).map((note, i) => (
            <li key={`note-${i}`} className="is-note">
              <CircleAlert size={13} aria-hidden="true" />
              <span>{note}</span>
            </li>
          ))}
        </ul>
      )}
      {plan && (thread.saved?.length > 0 || canSave) && <SavedProcesses thread={thread} canSave={canSave} busy={busy} onSaved={onSaved} onNavigate={onNavigate} />}
      {!done && (
        <footer className="orc-actions">
          <button type="button" className="btn-secondary" disabled={busy} onClick={onCancel}>
            <Square size={13} aria-hidden="true" /> Cancel the work
          </button>
        </footer>
      )}
    </section>
  );
}

const savedAt = (iso) => (iso ? `${dayOf(iso)} ${timeOf(iso)}` : "");

/**
 * Save as a process: the run's plan as a reusable designed process (the Designer and the runbooks), named, checked by
 * the Designer, and versioned: a second save is the same process's next version, unless it is saved as a new one.
 */
function SavedProcesses({ thread, canSave, busy, onSaved, onNavigate }) {
  const saved = thread.saved ?? [];
  const last = saved.at(-1) ?? null;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [asNew, setAsNew] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(null);
  const start = () => {
    setName(last?.name ?? thread.plan?.title ?? "");
    setAsNew(false);
    setError(null);
    setOpen(true);
  };
  const submit = async (e) => {
    e.preventDefault();
    setWorking(true);
    setError(null);
    try {
      const result = await saveAsProcess(thread.id, { name: name.trim(), asNew });
      if (result?.thread) onSaved?.(result.thread);
      setOpen(false);
    } catch (err) {
      setError(err.errors?.length ? err.errors.slice(0, 3).join(" · ") : err.message);
    } finally {
      setWorking(false);
    }
  };
  const next = last && !asNew ? `version ${(last.version ?? saved.length) + 1} of “${last.name}”` : "a new process, version 1";
  return (
    <section className={`orc-saved${open ? " is-open" : ""}`} aria-label="Saved as a process">
      <header className="orc-saved-head">
        <span className="orc-saved-mark" aria-hidden="true">
          <Workflow size={16} />
        </span>
        <span>
          <b>{saved.length ? "Saved as a reusable process" : "Make it a reusable process"}</b>
          <small>{saved.length ? "Runs again any time from the Designer or the runbooks, with every workstream, approval and hand-off" : "Save this plan in the Designer: its workstreams, approvals and Dynamics 365 records, ready to run again"}</small>
        </span>
        {canSave && !open && (
          <button type="button" className="btn-secondary" disabled={busy || working} onClick={start} title="Save this plan as a designed process in the Designer, to run again any time">
            <Save size={14} aria-hidden="true" /> {saved.length ? "Save a new version" : "Save as a process"}
          </button>
        )}
      </header>
      {saved.length > 0 && (
        <ol className="orc-versions" aria-label="Versions saved">
          {[...saved].reverse().map((v, i) => (
            <li key={`${v.scenarioId}-${v.version}-${v.at}`} className={i === 0 ? "is-latest" : undefined}>
              <span className="orc-version-tag">v{v.version}</span>
              <span className="orc-version-main">
                <b>{v.name}</b>
                <small>
                  saved by {v.by?.name ?? "someone"} · {savedAt(v.at)} · {v.steps} steps{v.streams > 1 ? ` · ${v.streams} workstreams ${v.parallel ? "side by side" : "in turn"}` : ""}
                </small>
              </span>
              <span className="orc-mono">{v.scenarioId}</span>
              {i === 0 && onNavigate && (
                <button type="button" className="orc-link" onClick={() => onNavigate("designer", "scenarios")}>
                  Open in the Designer <ExternalLink size={12} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {open && (
        <form className="orc-save-form" onSubmit={submit}>
          <label>
            <span>Process name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required autoFocus aria-label="Process name" />
          </label>
          {last && (
            <label className="orc-save-new">
              <input type="checkbox" checked={asNew} onChange={(e) => setAsNew(e.target.checked)} /> Save as a new process instead of a new version
            </label>
          )}
          <p className="orc-save-what">
            <CircleCheck size={13} aria-hidden="true" /> Saves {next}, checked by the Designer, with who saved it and when.
          </p>
          {error && (
            <p className="orc-save-error" role="alert">
              <CircleAlert size={13} aria-hidden="true" /> {error}
            </p>
          )}
          <div className="orc-save-actions">
            <button type="submit" className="btn-primary" disabled={working || !name.trim()} data-perm="designer.processes">
              {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save
            </button>
            <button type="button" className="btn-secondary" disabled={working} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/** A piece of the answer's text; its first line, when all bold, reads as the headline. */
function AnswerText({ text, lead, citations, onCite }) {
  const [first, ...rest] = String(text ?? "").split("\n");
  if (lead && isHeadline(first.trim())) {
    return (
      <>
        <div className="orc-headline">
          <Rich text={headline(first.trim())} citations={citations} onCite={onCite} />
        </div>
        {rest.join("\n").trim() && <Rich text={rest.join("\n")} citations={citations} onCite={onCite} />}
      </>
    );
  }
  return <Rich text={text} citations={citations} onCite={onCite} />;
}

/** What the answer rests on: the systems it read, its sources and the trail of steps, folded until asked for. */
function Evidence({ m, open, setOpen }) {
  const [sources, setSources] = useState(false);
  const [trace, setTrace] = useState(false);
  const steps = m.steps ?? [];
  const kinds = [...new Set(steps.map((s) => s.kind).filter((k) => k && k !== "plan"))];
  const showSources = sources || open != null;
  if (!m.citations?.length && !steps.length) return null;
  return (
    <div className="orc-evidence">
      <div className="orc-evidence-bar">
        {kinds.length > 0 && (
          <span className="orc-systems" aria-label={`Read ${kinds.map((k) => SOURCES[k]?.name ?? k).join(", ")}`}>
            {kinds.map((k) => (
              <span key={k} title={SOURCES[k]?.name ?? k}>
                <SourceMark kind={k} size={20} />
              </span>
            ))}
          </span>
        )}
        <span className="orc-evidence-text">
          {kinds.length ? `Read ${plural(kinds.length, "system")}` : "Checked"} · {plural(steps.length, "step")}
          {m.ms ? ` · ${(m.ms / 1000).toFixed(1)} s` : ""}
        </span>
        {m.citations?.length > 0 && (
          <button
            type="button"
            className="orc-link"
            aria-expanded={showSources}
            onClick={() => {
              if (showSources) setOpen(null);
              setSources(!showSources);
            }}
          >
            <BookOpen size={13} aria-hidden="true" /> {showSources ? "Hide" : "Show"} {plural(m.citations.length, "source")}
          </button>
        )}
        {steps.length > 0 && (
          <button type="button" className="orc-link" aria-expanded={trace} onClick={() => setTrace((v) => !v)}>
            <ListTree size={13} aria-hidden="true" /> {trace ? "Hide" : "Show"} how it worked it out
          </button>
        )}
      </div>
      {showSources && m.citations?.length > 0 && (
        <ul className="asst-source-list">
          {m.citations.map((c) => (
            <Citation key={c.id} c={c} open={open === c.id} onToggle={() => setOpen((v) => (v === c.id ? null : c.id))} onOpenApp={() => {}} id={`orc-${m.id}-${c.id}`} />
          ))}
        </ul>
      )}
      {trace && (
        <ul className="asst-steps">
          {steps.map((s) => (
            <StepRow key={s.index} step={s} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** What to do next: jobs the AI could plan (solid) and the questions people usually ask next (outlined). */
function NextSteps({ m, onSend, disabled }) {
  if (!m.actions?.length && !m.followups?.length) return null;
  return (
    <div className="orc-next" aria-label="Next steps">
      {m.actions?.map((a) => (
        <button key={`a-${a}`} type="button" className="orc-next-act" disabled={disabled} onClick={() => onSend(a)} title="The AI Orchestrator plans it; nothing runs until you confirm">
          <Zap size={13} aria-hidden="true" /> {a}
        </button>
      ))}
      {m.followups?.map((q) => (
        <button key={`q-${q}`} type="button" className="orc-next-ask" disabled={disabled} onClick={() => onSend(q)}>
          {q} <ArrowRight size={13} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

function OrchestratorMessage({ m, thread, team, people, partners, workflows, busy, fresh, latest, isLastProgress, onSend, onOpenMap, onConfirm, onChange, onDiscard, onOpenWorkflow, onCancel, onSaved, onNavigate, canSave }) {
  const [open, setOpen] = useState(null);
  const plan = m.planVersion && thread.plan?.version === m.planVersion ? thread.plan : null;
  const citations = m.citations ?? [];
  const cite = (n) => setOpen((v) => (v === n ? null : n));
  const lead = m.blocks?.findIndex((b) => b.type === "text") ?? 0;
  return (
    <div id={`orc-msg-${m.id}`} className={`orc-msg is-ai is-${m.kind ?? "answer"}${fresh ? " is-fresh" : ""}`}>
      <OrchestratorMark size={34} />
      <div className="orc-msg-body">
        <div className="orc-msg-meta">
          <b>AI Orchestrator</b>
          <span>{timeOf(m.at)}</span>
          {m.kind === "report" && <span className="orc-tag is-ok">Report</span>}
          {m.kind === "progress" && <span className="orc-tag">Update</span>}
          {m.kind === "error" && <span className="orc-tag is-bad">Problem</span>}
        </div>
        {m.blocks?.length ? (
          <AnswerBlocks blocks={m.blocks} animate={fresh} onOpenMap={onOpenMap} renderText={(text, i) => <AnswerText text={text} lead={i === lead} citations={citations} onCite={cite} />} />
        ) : (
          m.text && <AnswerText text={m.text} lead={m.kind !== "progress" && m.kind !== "error"} citations={citations} onCite={cite} />
        )}
        {plan && <PlanCard plan={plan} thread={thread} team={team} people={people} partners={partners} latest={thread.status !== "running" && !(thread.execution && thread.execution.version === plan.version)} busy={busy} onConfirm={onConfirm} onChange={onChange} onDiscard={onDiscard} onNavigate={onNavigate} />}
        {isLastProgress && thread.execution && <Execution thread={thread} team={team} people={people} partners={partners} workflows={workflows} onOpenWorkflow={onOpenWorkflow} onCancel={onCancel} onSaved={onSaved} onNavigate={onNavigate} busy={busy} canSave={canSave} />}
        {latest && <NextSteps m={m} onSend={onSend} disabled={busy} />}
        <Evidence m={m} open={open} setOpen={setOpen} />
      </div>
    </div>
  );
}

/** While the AI works: the systems it reaches, lighting up as each is read, and what it is doing now. */
function Reasoning({ turn }) {
  const nodes = [];
  for (const s of turn.steps) {
    const kind = s.kind ?? "ops";
    let node = nodes.find((x) => x.kind === kind);
    if (!node) nodes.push((node = { kind, steps: [] }));
    node.steps.push(s);
  }
  const running = turn.steps.filter((s) => s.status === "running").at(-1);
  return (
    <div className="orc-reason">
      <div className="orc-reason-track">
        <span className="orc-reason-core">
          <OrchestratorMark size={36} />
        </span>
        {nodes.map((n) => {
          // The plan check is not a read, and this panel only shows while the turn runs: a draft it sent back is being
          // fixed right now (the model gets the problems and proposes again), so it reads as work in progress, never as
          // a failure. A system counts as read when any of its reads worked.
          const isPlan = n.kind === "plan";
          const latest = n.steps.at(-1);
          const fixing = isPlan && latest.status === "error";
          const sentBack = isPlan ? n.steps.filter((s) => s.status === "error").length : 0;
          const live = fixing || n.steps.some((s) => s.status === "running");
          const failed = !live && !isPlan && n.steps.every((s) => s.status === "error");
          const rows = n.steps.reduce((sum, s) => sum + (s.rows ?? 0), 0);
          const note = fixing ? "fixing the draft…" : live ? (isPlan ? "checking…" : "reading…") : isPlan ? (latest.rows ? `${latest.rows} steps checked` : "checked") : failed ? "could not read" : rows ? `${rows.toLocaleString("en-US")} rows` : "checked";
          const title = fixing && latest.error ? `The plan check sent the draft back to fix: ${latest.error}` : isPlan && sentBack ? `The plan check sent ${sentBack === 1 ? "a draft" : `${sentBack} drafts`} back to fix before this one passed` : undefined;
          return (
            <Fragment key={n.kind}>
              <i className={`orc-beam${live ? " is-live" : ""}`} aria-hidden="true" />
              <span className={`orc-reason-node ${live ? "is-running" : failed ? "is-error" : "is-done"}`} style={{ "--c": SOURCES[n.kind]?.color ?? "var(--accent)" }} title={title}>
                <SourceMark kind={n.kind} size={24} />
                <span>
                  <b>{SOURCES[n.kind]?.short ?? n.kind}</b>
                  <small>{note}</small>
                </span>
                {live ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : failed ? <CircleAlert size={13} aria-hidden="true" /> : <CircleCheck size={13} aria-hidden="true" />}
              </span>
            </Fragment>
          );
        })}
        {!nodes.length && (
          <>
            <i className="orc-beam is-live" aria-hidden="true" />
            <span className="orc-reason-node is-pending">
              <Sparkles size={16} aria-hidden="true" />
              <span>
                <b>Understanding</b>
                <small>choosing where to look</small>
              </span>
            </span>
          </>
        )}
      </div>
      <p className="orc-reason-now">
        <span className="orc-shimmer">{running ? `${running.label}${running.args ? ` · ${running.args}` : ""}` : (PHASE[turn.phase] ?? "Working…")}</span>
      </p>
    </div>
  );
}

/** Speaking instead of typing: the browser's speech recognition, where it has one (Edge, Chrome). */
function useDictation(onText, onStart) {
  const [listening, setListening] = useState(false);
  const rec = useRef(null);
  const handlers = useRef({ onText, onStart });
  handlers.current = { onText, onStart };
  useEffect(() => () => rec.current?.abort?.(), []);
  const start = () => {
    if (!Recognition || rec.current) return;
    const r = new Recognition();
    r.lang = "en-US";
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e) => handlers.current.onText([...e.results].map((x) => x[0].transcript).join(""));
    const end = () => {
      rec.current = null;
      setListening(false);
    };
    r.onend = end;
    r.onerror = end;
    handlers.current.onStart?.();
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      rec.current = null;
    }
  };
  return { supported: Boolean(Recognition), listening, start, stop: () => rec.current?.stop() };
}

/** The composer: @ opens the picker of agents, people, customers, partners, entities and processes. */
function Composer({ items, disabled, running, onSend, onStop, draft, setDraft, picked, setPicked, inputRef }) {
  const [picker, setPicker] = useState(null);
  const [active, setActive] = useState(0);
  const spoken = useRef("");
  const dictation = useDictation(
    (text) => setDraft(`${spoken.current}${text}`.slice(0, MAX_TEXT)),
    () => {
      spoken.current = draft.trim() ? `${draft.trim()} ` : "";
    },
  );
  const matches = useMemo(() => {
    if (!picker) return [];
    const q = fold(picker.query.trim());
    // Names that start with what was typed come first, then names that contain it, then roles and groups.
    const score = (i) => {
      const label = fold(i.label);
      if (!q) return 3;
      if (label.startsWith(q) || label.split(/\s+/).some((w) => w.startsWith(q))) return 0;
      if (label.includes(q)) return 1;
      return fold(`${i.detail ?? ""} ${i.group ?? ""}`).includes(q) ? 2 : 9;
    };
    const ranked = (items ?? [])
      .filter((i) => !i.hidden || q.length >= 2)
      .map((i) => ({ i, s: score(i) }))
      .filter((x) => x.s < 9);
    const best = Math.min(...ranked.map((x) => x.s), 3);
    const list = ranked.filter((x) => x.s <= Math.max(best, 1)).sort((a, b) => a.s - b.s).map((x) => x.i);
    const groups = new Map();
    for (const i of list) {
      const g = groups.get(i.group) ?? [];
      if (g.length < (q ? 6 : 3)) g.push(i);
      groups.set(i.group, g);
    }
    return [...groups.values()].flat().slice(0, 36);
  }, [picker, items]);

  const update = (value, caret) => {
    setDraft(value.slice(0, MAX_TEXT));
    const before = value.slice(0, caret);
    const at = before.lastIndexOf("@");
    if (at >= 0 && (at === 0 || /[\s(]/.test(before[at - 1])) && !/\n/.test(before.slice(at)) && before.length - at <= 32) {
      setPicker({ at, query: before.slice(at + 1) });
      setActive(0);
    } else setPicker(null);
  };

  const pick = (item) => {
    if (!item || !picker) return;
    const input = inputRef.current;
    const caret = input?.selectionStart ?? draft.length;
    const next = `${draft.slice(0, picker.at)}@${item.label} ${draft.slice(caret)}`;
    setDraft(next.slice(0, MAX_TEXT));
    setPicked((list) => [...list.filter((p) => !(p.type === item.type && p.id === item.id)), item]);
    const pos = picker.at + item.label.length + 2;
    setPicker(null);
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(pos, pos);
    });
  };

  // Mentions still in the text become tokens the server reads (@[Label](type:id)); longest labels first.
  const send = () => {
    let text = draft.trim();
    if (text.length < 2 || disabled) return;
    for (const p of [...picked].sort((a, b) => b.label.length - a.label.length)) text = text.replace(new RegExp(`@${escapeRe(p.label)}(?![^\\[]*\\]\\()`, "g"), `@[${p.label}](${p.type}:${p.id})`);
    onSend(text);
    setPicked([]);
  };
  const live = picked.filter((p) => draft.includes(`@${p.label}`));
  // The box grows with what is typed (up to its cap), so a long request stays readable without a resize grip.
  useLayoutEffect(() => {
    const box = inputRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight + 2, 180)}px`;
  }, [draft, inputRef]);

  return (
    <div className="orc-composer">
      {picker && matches.length > 0 && (
        <div className="orc-picker" role="listbox" aria-label="Mention">
          {matches.map((item, i) => {
            const T = TYPES[item.type] ?? TYPES.entity;
            const first = i === 0 || matches[i - 1].group !== item.group;
            return (
              <div key={`${item.type}:${item.id}`}>
                {first && <span className="orc-picker-group">{item.group}</span>}
                <button type="button" role="option" aria-selected={i === active} className={`orc-picker-item is-${item.type}${i === active ? " is-active" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(item)} onMouseEnter={() => setActive(i)}>
                  <T.icon size={14} aria-hidden="true" />
                  <b>{item.label}</b>
                  {item.detail && <small>{item.detail}</small>}
                  {item.status && item.status !== "ok" && <em className="orc-picker-status">{item.status.replace("_", " ")}</em>}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {live.length > 0 && (
        <div className="orc-picked" aria-label="Mentioned">
          {live.map((p) => {
            const T = TYPES[p.type] ?? TYPES.entity;
            return (
              <span key={`${p.type}:${p.id}`} className={`orc-chip is-${p.type}`}>
                <T.icon size={12} aria-hidden="true" /> {p.label}
              </span>
            );
          })}
        </div>
      )}
      <div className="orc-input">
        <textarea
          ref={inputRef}
          value={draft}
          rows={2}
          maxLength={MAX_TEXT}
          placeholder="Ask the AI Orchestrator anything, or give it a job. Type @ to bring in an agent, a person, a customer, a partner, an entity or a process."
          disabled={disabled && !running}
          onChange={(e) => update(e.target.value, e.target.selectionStart)}
          onKeyDown={(e) => {
            if (picker && matches.length) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => (i + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                pick(matches[active]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setPicker(null);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          aria-label="Message to the AI Orchestrator"
        />
        {running ? (
          <button type="button" className="orc-send is-stop" onClick={onStop} aria-label="Stop">
            <Square size={15} aria-hidden="true" />
          </button>
        ) : (
          <>
            {dictation.supported && (
              <button type="button" className={`orc-mic${dictation.listening ? " is-on" : ""}`} onClick={dictation.listening ? dictation.stop : dictation.start} disabled={disabled} aria-pressed={dictation.listening} aria-label={dictation.listening ? "Stop dictating" : "Speak your request"} title={dictation.listening ? "Listening… click to stop" : "Speak your request"}>
                <Mic size={16} aria-hidden="true" />
              </button>
            )}
            <button type="button" className="orc-send" onClick={send} disabled={disabled || draft.trim().length < 2} aria-label="Send">
              <ArrowUp size={17} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      <div className="orc-foot">
        <DemoText
          inline
          texts={DEMO.orchestrator}
          disabled={disabled && !running}
          onFill={(text) => {
            setDraft(text.slice(0, MAX_TEXT));
            setPicked([]);
            setPicker(null);
            requestAnimationFrame(() => {
              inputRef.current?.focus();
              inputRef.current?.setSelectionRange(text.length, text.length);
            });
          }}
        />
        <p className="orc-hint">
          <kbd>@</kbd> mention · <kbd>Enter</kbd> send · <kbd>Shift</kbd>+<kbd>Enter</kbd> new line · nothing runs until you confirm a plan
        </p>
      </div>
    </div>
  );
}

/** A photo once it has loaded (its address), else null: while it loads, or when there is none. */
function useLoadedPhoto(src) {
  const [loaded, setLoaded] = useState(null);
  useEffect(() => {
    setLoaded(null);
    if (!src) return undefined;
    let live = true;
    const img = new Image();
    img.onload = () => live && setLoaded(src);
    img.onerror = () => live && setLoaded(null);
    img.src = src;
    return () => {
      live = false;
    };
  }, [src]);
  return loaded;
}

/**
 * Whose name and picture go with a message: in the demo, the console's own account shows the presenter's profile (the
 * photo and name in the top bar); signed in, the person's own messages show their Microsoft Entra ID photo once it has
 * loaded; anyone else their initials.
 */
function useYou(status) {
  const presenter = useBranding()?.presenter;
  const { me } = useAccess();
  const account = me?.account?.kind === "person" && !me.viewAs ? me.account : null;
  const photo = useLoadedPhoto(account?.photo);
  const mine = (by) => Boolean(by?.presenter || by?.kind === "presenter" || (status?.me?.presenter && by?.name === status.me.name));
  const self = (by) => Boolean(account && by && (by.upn && account.upn ? by.upn.toLowerCase() === account.upn.toLowerCase() : by.name === account.name));
  const nameOf = (by) => (mine(by) && presenter?.name ? presenter.name : (by?.name ?? "You"));
  const lookOf = (by) => (mine(by) && presenter?.photo ? { src: presenter.photo } : photo && self(by) ? { src: photo } : personLook(nameOf(by)));
  return { nameOf, lookOf };
}

/** The signed-in person's Microsoft Entra ID photo, over their initials (shown while it loads, or when there is none). */
function MePhoto({ src, name }) {
  const loaded = useLoadedPhoto(src);
  const look = personLook(name);
  return (
    <span className="orc-me-photo" style={{ "--me-bg": look.color }} aria-hidden="true">
      {loaded ? <img src={loaded} alt="" width="44" height="44" draggable="false" /> : look.initials}
    </span>
  );
}

/**
 * Who the AI Orchestrator's plans act as, signed in with Microsoft Entra ID: the person (photo, name and job title), their
 * roles in words, what plans may do on their behalf and where to see or ask for more. While someone previews a colleague
 * (View as), the colleague's.
 */
function PersonYouCard({ me, onNavigate }) {
  const preview = Boolean(me.viewAs);
  const person = preview ? { name: me.identity.name, title: me.identity.jobTitle, upn: me.identity.upn, photo: null } : { name: me.account.name, title: me.account.title, upn: me.account.upn, photo: me.account.photo };
  const powers = planPowers(me);
  const roles = roleLines(me.roles);
  const openAccess = Boolean(onNavigate) && pageShown("access") && ["view.access", "access.manage", "access.agents"].some((p) => can(p));
  return (
    <section className="orc-card orc-me" aria-labelledby="orc-me-title">
      <h4 id="orc-me-title">
        <ShieldCheck size={15} aria-hidden="true" /> {preview ? "Acting as" : "Acting as you"}
        <span className={`orc-pill is-${preview ? "warn" : "ok"}`}>{preview ? "Preview" : "Signed in"}</span>
      </h4>
      <div className="orc-me-who">
        <MePhoto src={person.photo} name={person.name} />
        <span>
          <b>{person.name}</b>
          {person.title && <small>{person.title}</small>}
          {person.upn && <small className="orc-me-upn">{person.upn}</small>}
        </span>
      </div>
      <p className="orc-me-why">{preview ? `A preview (View as): the plans you confirm now run with ${person.name}'s roles, and the audit log says it was a preview.` : "Every plan you confirm runs as you: with your roles, in your name in the audit log."}</p>
      <div className="orc-me-block">
        <small className="orc-me-label">{preview ? "Their roles" : "Your roles"}</small>
        {roles.length ? (
          <ul className="orc-me-roles">
            {roles.map((r) => (
              <li key={r.id}>
                <i className={`orc-me-dot is-${r.colour ?? "slate"}`} aria-hidden="true" />
                {r.text}
              </li>
            ))}
          </ul>
        ) : (
          <p className="orc-fine">No role yet.</p>
        )}
      </div>
      <div className="orc-me-block">
        <small className="orc-me-label" id="orc-me-can">
          Plans can, on {preview ? "their" : "your"} behalf
        </small>
        <ul className="orc-me-can" aria-labelledby="orc-me-can">
          {powers.map((x) => (
            <li key={x.key} className={x.on ? "is-on" : "is-off"}>
              {x.on ? <CircleCheck size={13} aria-hidden="true" /> : <X size={13} aria-hidden="true" />}
              <span>{x.label}</span>
              <em>{x.on ? "Yes" : "No"}</em>
            </li>
          ))}
        </ul>
      </div>
      <p className="orc-fine">Plans never go beyond these, each agent's own permissions or the guardrails.</p>
      {openAccess ? (
        <button type="button" className="orc-link" onClick={() => onNavigate("access", "users")}>
          Your access <ArrowRight size={12} aria-hidden="true" />
        </button>
      ) : (
        <p className="orc-fine">To be able to do more, ask a Global Administrator: they give roles in Access management.</p>
      )}
    </section>
  );
}

/** Who plans act as: the signed-in person's own card; in the demo (sign-in off), the presenter's profile and permissions. */
function YouCard({ status, onNavigate }) {
  const { me } = useAccess();
  if (me && !me.demoMode && (me.account?.kind === "person" || me.viewAs)) return <PersonYouCard me={me} onNavigate={onNavigate} />;
  return <DemoYouCard status={status} />;
}

/** The demo's card (sign-in off): the presenter's profile and what plans may do, as it always was. */
function DemoYouCard({ status }) {
  const me = status?.me;
  const you = useYou(status);
  if (!me) return null;
  const has = (p) => me.all || me.permissions.includes(p);
  const rows = [
    ["missions.start", "Start work"],
    ["calls.place", "Calls"],
    ["messages.send", "Messages"],
    ["missions.approve", me.approvalLimit == null ? "Approve (no limit)" : `Approve up to ${qar(me.approvalLimit)}`],
    ["designer.agents", "Create agents"],
    ["designer.processes", "Save processes"],
  ];
  return (
    <section className="orc-card">
      <h4>
        <ShieldCheck size={15} aria-hidden="true" /> Acting as
      </h4>
      <div className="orc-you">
        <Avatar look={you.lookOf(me)} />
        <span>
          <b>{you.nameOf(me)}</b>
          <small>{me.roles.join(", ") || "No role"}</small>
        </span>
      </div>
      <ul className="orc-perms">
        {rows.map(([p, label]) => (
          <li key={p} className={has(p) ? "is-on" : "is-off"}>
            {has(p) ? <CircleCheck size={13} aria-hidden="true" /> : <X size={13} aria-hidden="true" />} {label}
          </li>
        ))}
      </ul>
      <p className="orc-fine">Plans stay within these and each agent's own permissions.</p>
    </section>
  );
}

function BriefCard({ brief }) {
  if (!brief) return null;
  const rows = [
    ["Scope", brief.scope],
    ["Who", brief.stakeholders],
    ["Constraints", brief.constraints],
    ["You get", brief.deliverables],
  ].filter(([, list]) => list?.length);
  return (
    <section className={`orc-card orc-brief${brief.ready ? " is-ready" : ""}`}>
      <h4>
        <Target size={15} aria-hidden="true" /> The brief <span className={`orc-pill is-${brief.ready ? "ok" : "warn"}`}>{brief.ready ? "Complete" : `${brief.openQuestions.length} open`}</span>
      </h4>
      <p className="orc-objective">{brief.objective}</p>
      {rows.map(([label, list]) => (
        <div key={label} className="orc-brief-row">
          <small>{label}</small>
          <ul>
            {list.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      ))}
      {brief.openQuestions?.length > 0 && (
        <div className="orc-brief-row is-open">
          <small>Still open</small>
          <ul>
            {brief.openQuestions.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function MentionsCard({ thread }) {
  if (!thread?.mentions?.length) return null;
  return (
    <section className="orc-card">
      <h4>
        <Sparkles size={15} aria-hidden="true" /> In this conversation
      </h4>
      <div className="orc-chips">
        {thread.mentions.map((m) => {
          const T = TYPES[m.type] ?? TYPES.entity;
          return (
            <span key={`${m.type}:${m.id}`} className={`orc-chip is-${m.type}`} title={`${T.label}: ${m.label}`}>
              <T.icon size={12} aria-hidden="true" /> {m.label}
            </span>
          );
        })}
      </div>
    </section>
  );
}

const GUARD_EFFECT = { ask: "Asks a person", deny: "Denies", redact: "Redacts" };
const loadGuardrails = () => api.guardrails();

/** The organisation's guardrails in force while the AI Orchestrator plans (live; Agentic OS › Guardrails edits them). */
function Guardrails({ onNavigate }) {
  const { data } = useAgentic("guardrails", loadGuardrails, { every: 30_000 });
  const on = (data?.policies ?? []).filter((p) => p.enabled);
  return (
    <section className="orc-card orc-guard">
      <h4>
        <ShieldCheck size={15} aria-hidden="true" /> Guardrails <span className={`orc-pill is-${data?.halted ? "warn" : "ok"}`}>{data ? (data.halted ? "Autonomy paused" : `${on.length} on`) : "…"}</span>
      </h4>
      {on.length > 0 && (
        <ul className="orc-guard-list">
          {on.slice(0, 5).map((p) => (
            <li key={p.id} title={p.text}>
              <span>{p.name}</span>
              <small className={`is-${p.effect}`}>{GUARD_EFFECT[p.effect] ?? p.effect}</small>
            </li>
          ))}
        </ul>
      )}
      {data?.stats && (
        <p className="orc-fine">
          Today: {data.stats.asked} sent to a person · {data.stats.denied} denied · {data.stats.redacted} redacted
        </p>
      )}
      {onNavigate && (
        <button type="button" className="orc-link" onClick={() => onNavigate("guardrails")}>
          Open Guardrails <ArrowRight size={12} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

/**
 * A new conversation opens on the situation: the live picture (KPI tiles, the network on a map or the nights ahead), the
 * few things that need the person now (each asks its own question; a decision the Decision Room prepared opens there), and
 * the usual starters.
 */
function Briefing({ status, team, disabled, onAsk, onOpenMap, onNavigate }) {
  const [brief, setBrief] = useState(null);
  const [error, setError] = useState(null);
  const edition = status?.edition?.id;
  const hub = status?.hub ?? null;
  const graph = useMemo(() => (hub ? workforceHub(hub, team, { telecom: edition === "telecom" }) : null), [hub, team, edition]);
  useEffect(() => {
    let live = true;
    setError(null);
    api.orchestratorBriefing().then(
      (b) => live && setBrief(b),
      (e) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [edition]);
  const attention = brief?.attention ?? [];
  const starters = status?.starters ?? [];
  return (
    <div className="orc-hero">
      <section className="orc-stage" aria-label="Live situation brief">
        <header className="orc-hello">
          <span className="orc-kicker">
            <i className="vz-live-dot" aria-hidden="true" /> Live situation brief{brief?.clock ? ` · ${brief.clock}` : ""}
          </span>
          <h2>{brief?.headline ?? (error ? "Ask anything. Then get it done." : "Reading the business…")}</h2>
          <p>Give me any job: I delegate it to the agents, people and partners around me, run it when you confirm, and close the loop.</p>
        </header>
        {graph && <Hub tall live={hub.missions > 0} center={{ label: "AI Orchestrator", sub: hub.missions ? `${hub.missions} mission${hub.missions === 1 ? "" : "s"} running now` : "ready for any job" }} {...graph} label="The command hub: the AI Orchestrator and everyone it works through" />}
      </section>
      {attention.length > 0 && (
        <section className="orc-sec orc-attention" aria-labelledby="orc-attn-h">
          <h3 id="orc-attn-h" className="orc-sec-h">
            Needs your attention <span>{attention.length}</span>
          </h3>
          <ul className="orc-attn-list">
            {attention.map((a, i) => {
              const Icon = ATTENTION_ICON[a.kind] ?? CircleAlert;
              const opens = Boolean(a.open && onNavigate);
              return (
                <li key={`${a.kind}-${a.title}`} style={{ "--i": i }}>
                  <button type="button" className={`orc-attn is-${a.tone}`} disabled={disabled && !opens} onClick={() => (opens ? onNavigate(a.open.view, a.open.section) : onAsk(a.ask))}>
                    <span className="orc-attn-icon" aria-hidden="true">
                      <Icon size={17} strokeWidth={1.75} />
                    </span>
                    <span className="orc-attn-text">
                      <b>{a.title}</b>
                      <small>
                        <em>{ATTENTION_KIND[a.kind] ?? a.kind}</em>
                        {a.detail ? ` · ${a.detail}` : ""}
                      </small>
                    </span>
                    <span className="orc-attn-go">
                      <span>{opens ? "Open in the Decision Room" : "Ask about it"}</span> <ArrowRight size={13} aria-hidden="true" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {brief?.visuals?.length > 0 && <AnswerBlocks blocks={brief.visuals.map((visual, i) => ({ type: "visual", id: `B${i}`, visual }))} animate onOpenMap={onOpenMap} renderText={() => null} />}
      {starters.length > 0 && (
        <section className="orc-sec orc-try" aria-labelledby="orc-try-h">
          <h3 id="orc-try-h" className="orc-sec-h">
            Give it a job
          </h3>
          <ul className="orc-starters" style={{ "--rows": Math.ceil(starters.length / 2) }}>
            {starters.map((s) => (
              <li key={s.label}>
                <button type="button" onClick={() => onAsk(s.text)} disabled={disabled} title={s.text}>
                  <b>{s.label}</b>
                  <span>{s.text}</span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="orc-sec orc-how" aria-labelledby="orc-how-h">
        <h3 id="orc-how-h" className="orc-sec-h">
          How a job runs
        </h3>
        <ol className="orc-flow">
          {FLOW.map(([title, text], i) => (
            <li key={title}>
              <span>{i + 1}</span>
              <b>{title}</b>
              <small>{text}</small>
            </li>
          ))}
        </ol>
      </section>
      {status && !status.ready && <p className="orc-note">The AI model is not configured here (CHAT_DEPLOYMENT).</p>}
    </div>
  );
}

/** The AI Orchestrator, the AI chief of staff: ask, plan with the person, then run the work with agents, people and partners. */
export default function Orchestrator({ team, workflows, onOpenWorkflow, onNavigate }) {
  const [status, setStatus] = useState(null);
  const you = useYou(status);
  const [items, setItems] = useState([]);
  const [threadId, setThreadId] = useState(() => sessionStorage.getItem("orc.thread") || null);
  const [thread, setThread] = useState(null);
  const [draft, setDraft] = useState("");
  const [picked, setPicked] = useState([]);
  const [turn, setTurn] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Answers that arrived while the page was open: they draw themselves in (tiles count up, maps fly in).
  const [fresh, setFresh] = useState(() => new Set());
  // On narrower screens the conversations ("side") or the context ("context") open over the chat.
  const [panel, setPanel] = useState(null);
  const controller = useRef(null);
  const inputRef = useRef(null);
  const endRef = useRef(null);
  const turnRef = useRef(null);
  turnRef.current = turn;
  // A map in an answer opens Live Operations on what it shows.
  const openMap = useCallback((target) => focusLiveOps(target, onNavigate), [onNavigate]);

  const loadStatus = useCallback(() => api.orchestrator().then(setStatus, (e) => setError(e.message)), []);
  useEffect(() => {
    loadStatus();
    api.orchestratorMentions().then((r) => setItems(r.items), () => {});
  }, [loadStatus]);
  // Another page handed something over ("Ask the AI Orchestrator" on Live Operations): a new request about it, ready to send.
  useEffect(() => {
    const raw = sessionStorage.getItem("orc.prefill");
    if (!raw) return;
    sessionStorage.removeItem("orc.prefill");
    try {
      const prefill = JSON.parse(raw);
      setThreadId(null);
      setDraft(String(prefill.text ?? "").slice(0, MAX_TEXT));
      if (prefill.mention?.id) setPicked([prefill.mention]);
      requestAnimationFrame(() => inputRef.current?.focus());
    } catch {
      // nothing usable
    }
  }, []);
  useEffect(() => {
    if (threadId) sessionStorage.setItem("orc.thread", threadId);
    else sessionStorage.removeItem("orc.thread");
    if (!threadId) return void setThread(null);
    api.orchestratorThread(threadId).then(setThread, () => setThreadId(null));
  }, [threadId]);
  useEffect(() => {
    // A new answer is read from its headline (its visuals draw in below); anything else keeps the feed at its end.
    const last = thread?.messages?.at(-1);
    if (!turnRef.current && last?.role === "assistant" && fresh.has(last.id)) {
      document.getElementById(`orc-msg-${last.id}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
      return;
    }
    endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread?.messages?.length, turn?.steps?.length]);

  // Another console (or the work itself) changed a conversation: refresh it, and the list.
  const onLive = useCallback(
    (event) => {
      loadStatus();
      if (event.thread?.id && event.thread.id === threadId && !turnRef.current) api.orchestratorThread(threadId).then(setThread, () => {});
    },
    [threadId, loadStatus],
  );
  useLive("orchestrator.updated", onLive);

  // Escape closes a panel opened over the chat.
  useEffect(() => {
    if (!panel) return undefined;
    const onKey = (e) => e.key === "Escape" && setPanel(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel]);
  const togglePanel = (name) => setPanel((p) => (p === name ? null : name));
  const openThread = (id) => {
    setThreadId(id);
    setPanel(null);
  };

  const send = async (text) => {
    setError(null);
    let t = thread;
    try {
      if (!t) {
        t = await api.orchestratorNew();
        setThreadId(t.id);
      }
    } catch (e) {
      return setError(e.message);
    }
    const mine = new AbortController();
    controller.current = mine;
    const known = new Set(t.messages.map((m) => m.id));
    setDraft("");
    setThread({ ...t, messages: [...t.messages, { id: `local-${Date.now()}`, role: "user", text, at: new Date().toISOString(), by: { name: status?.me?.name } }] });
    setTurn({ phase: "reading", steps: [], brief: null });
    try {
      const result = await orchestratorSay(t.id, text, {
        signal: mine.signal,
        onEvent: (event) => {
          if (event.type === "phase") setTurn((x) => x && { ...x, phase: event.phase });
          if (event.type === "step") setTurn((x) => x && { ...x, steps: [...x.steps.filter((s) => s.index !== event.step.index), event.step] });
          if (event.type === "brief") setTurn((x) => x && { ...x, brief: event.brief });
        },
      });
      setFresh(new Set(result.messages.filter((m) => m.role === "assistant" && !known.has(m.id)).map((m) => m.id)));
      setThread(result);
    } catch (e) {
      if (!mine.signal.aborted) setError(e.message);
      api.orchestratorThread(t.id).then(setThread, () => {});
    } finally {
      setTurn(null);
      controller.current = null;
      loadStatus();
    }
  };

  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      const result = await fn();
      if (result?.messages) setThread(result);
      else if (result?.thread) setThread(result.thread);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      loadStatus();
    }
  };

  const newThread = () => {
    controller.current?.abort();
    setThreadId(null);
    setThread(null);
    setDraft("");
    setError(null);
    setPanel(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api.orchestratorDelete(thread.id);
      newThread();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      loadStatus();
    }
  };

  const canSave = Boolean(status?.me && (status.me.all || status.me.permissions.includes("designer.processes")));
  const brief = turn?.brief ?? thread?.brief ?? null;
  const messages = thread?.messages ?? [];
  const lastProgress = messages.findLast((m) => m.kind === "progress")?.id ?? null;
  const lastId = !turn && messages.at(-1)?.role === "assistant" ? messages.at(-1).id : null;
  // Who a plan's contacts are (a person of ours, a customer, a partner), from the mention list; the partners' agents.
  const people = useMemo(() => new Map(items.filter((i) => i.id?.startsWith("contact:")).map((i) => [i.id.slice(8), { type: i.type, label: i.label, detail: i.detail }])), [items]);
  const partners = status?.hub?.partners ?? null;
  const threads = status?.threads ?? [];
  const missions = status?.hub?.missions ?? 0;

  return (
    // Names, roles and the AI's own words: the edition's vocabulary engine leaves them as written (data-raw).
    <div className={`orc${panel ? ` is-panel-${panel}` : ""}`} data-raw="">
      <aside className="orc-side" id="orc-side" aria-label="Conversations">
        <div className="orc-side-head">
          <div className="orc-id">
            <OrchestratorMark size={38} />
            <span>
              <b>AI Orchestrator</b>
              <small>{status ? `${plural(status.agents, "agent")} · ${missions ? `${missions} running` : status.ready ? "ready" : "AI model not set"}` : "…"}</small>
            </span>
          </div>
          <button type="button" className="btn-primary orc-new" onClick={newThread}>
            <CirclePlus size={15} aria-hidden="true" /> New request
          </button>
        </div>
        <h3 className="orc-side-label">
          Conversations {threads.length > 0 && <span>{threads.length}</span>}
        </h3>
        <ul className="orc-threads">
          {threads.map((t) => {
            const Origin = ORIGIN_ICON[t.origin?.kind];
            return (
              <li key={t.id}>
                <button type="button" className={t.id === threadId ? "is-active" : undefined} aria-current={t.id === threadId ? "true" : undefined} title={t.title} onClick={() => openThread(t.id)}>
                  <b>{t.title}</b>
                  <small>
                    <span className={`orc-dot is-${t.status}`} aria-hidden="true" />
                    <span className={`orc-thread-status is-${t.status}`}>{THREAD_STATUS[t.status] ?? t.status}</span>
                    {Origin && (
                      <span className="orc-origin" title={`From ${ORIGIN_LABEL[t.origin.kind]}`}>
                        <Origin size={12} aria-hidden="true" />
                        <span className="orc-sr">from {ORIGIN_LABEL[t.origin.kind]}</span>
                      </span>
                    )}
                    <time dateTime={t.updatedAt} title={`${dayOf(t.updatedAt)} ${timeOf(t.updatedAt)}`}>
                      {whenOf(t.updatedAt)}
                    </time>
                  </small>
                </button>
              </li>
            );
          })}
          {status && !threads.length && <li className="orc-empty-list">Your conversations with the AI Orchestrator appear here.</li>}
        </ul>
      </aside>

      <main className="orc-main">
        <div className="orc-bar">
          <button type="button" className="orc-bar-btn is-side" aria-controls="orc-side" aria-expanded={panel === "side"} onClick={() => togglePanel("side")}>
            <MessagesSquare size={15} aria-hidden="true" /> Conversations
          </button>
          <span className="orc-bar-title">
            {thread ? <span className={`orc-dot is-${thread.status}`} aria-hidden="true" /> : null}
            <b>{thread?.title ?? "New conversation"}</b>
          </span>
          <button type="button" className="orc-bar-btn is-new" onClick={newThread} aria-label="New request" title="New request">
            <CirclePlus size={15} aria-hidden="true" />
          </button>
          <button type="button" className="orc-bar-btn is-context" aria-controls="orc-context" aria-expanded={panel === "context"} onClick={() => togglePanel("context")}>
            <PanelRight size={15} aria-hidden="true" /> Context
          </button>
        </div>
        <div className="orc-feed" aria-live="polite" data-raw="">
          {!messages.length && <Briefing status={status} team={team} disabled={Boolean(turn) || !status?.ready} onAsk={send} onOpenMap={openMap} onNavigate={onNavigate} />}
          {messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="orc-msg is-user">
                <div className="orc-msg-body">
                  <div className="orc-msg-meta">
                    <b>{you.nameOf(m.by ?? status?.me)}</b>
                    <span>{timeOf(m.at)}</span>
                  </div>
                  <UserText text={m.text} />
                </div>
                <Avatar look={you.lookOf(m.by ?? status?.me)} />
              </div>
            ) : (
              <OrchestratorMessage
                key={m.id}
                m={m}
                thread={thread}
                team={team}
                people={people}
                partners={partners}
                workflows={workflows}
                busy={busy || Boolean(turn)}
                canSave={canSave}
                fresh={fresh.has(m.id)}
                latest={m.id === lastId}
                isLastProgress={m.id === lastProgress}
                onSend={send}
                onOpenMap={openMap}
                onConfirm={() => act(() => api.orchestratorConfirm(thread.id, thread.plan.version))}
                onChange={() => {
                  setDraft("Change the plan: ");
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
                onDiscard={() => act(() => api.orchestratorCancel(thread.id))}
                onCancel={() => act(() => api.orchestratorCancel(thread.id))}
                onSaved={(saved) => {
                  setThread(saved);
                  loadStatus();
                }}
                onNavigate={onNavigate}
                onOpenWorkflow={onOpenWorkflow}
              />
            ),
          )}
          {turn && (
            <div className="orc-msg is-ai is-working">
              <OrchestratorMark size={34} />
              <div className="orc-msg-body">
                <div className="orc-msg-meta">
                  <b>AI Orchestrator</b>
                  <span>
                    <LoaderCircle size={12} className="spin" aria-hidden="true" /> {PHASE[turn.phase] ?? "Working…"}
                  </span>
                </div>
                <Reasoning turn={turn} />
              </div>
            </div>
          )}
          {error && (
            <p className="orc-error" role="alert">
              <CircleAlert size={15} aria-hidden="true" /> {error}
            </p>
          )}
          <div ref={endRef} />
        </div>
        <Composer items={items} disabled={Boolean(turn) || busy || !status?.ready} running={Boolean(turn)} onSend={send} onStop={() => controller.current?.abort()} draft={draft} setDraft={setDraft} picked={picked} setPicked={setPicked} inputRef={inputRef} />
      </main>

      <aside className="orc-context" id="orc-context" aria-label="Context">
        <YouCard status={status} onNavigate={onNavigate} />
        <BriefCard brief={brief} />
        <MentionsCard thread={thread} />
        <Guardrails onNavigate={onNavigate} />
        {thread && (
          <button type="button" className="orc-link orc-delete" onClick={remove} disabled={busy || Boolean(thread.execution && !thread.execution.finishedAt)}>
            <Trash2 size={13} aria-hidden="true" /> Delete this conversation
          </button>
        )}
      </aside>
      {panel && <button type="button" className="orc-scrim" aria-label="Close the panel" onClick={() => setPanel(null)} />}
    </div>
  );
}
