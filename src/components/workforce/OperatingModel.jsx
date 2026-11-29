// The operating model: how AI agents and people work together today, from the signals that come in to the value created,
// read live from the missions, approvals and calls. Built to be understood in half a minute: the flow, real examples, who
// does what in every process (RACI) and the roster of agents with the people each works with.
import { useMemo } from "react";
import { ArrowRight, ArrowRightLeft, Ban, Bot, BriefcaseBusiness, ChevronRight, Database, Gavel, Handshake, Hourglass, LoaderCircle, LockKeyhole, PhoneCall, Radar, ShieldCheck, Siren, Sparkles, UserCheck, Users } from "lucide-react";
import { api } from "../../api.js";
import { useBranding } from "../../branding.jsx";
import Avatar, { agentLook } from "../Avatar.jsx";
import { agentOf } from "../team.js";
import { PersonMark, RoleChip } from "../access/accessKit.jsx";
import HowCalculated from "../value/HowCalculated.jsx";
import { qarYear, useValueLedger } from "../value/valueLedger.js";
import ValueSource from "../value/ValueSource.jsx";
import { durationText, minutesText, RACI, SourceList, useLiveData } from "./workforceKit.jsx";
import { agentDisplay, agentLine } from "../agentIdentity.js";

const STORY = {
  approval: { label: "Approval", icon: Gavel },
  authority: { label: "Within its authority", icon: ShieldCheck },
  handoff: { label: "Agent to agent", icon: ArrowRightLeft },
  consulted: { label: "Person consulted", icon: PhoneCall },
  escalation: { label: "Escalation", icon: Siren },
  blocked: { label: "Stopped by policy", icon: Ban },
  rule: { label: "Job rules", icon: BriefcaseBusiness },
};
const AUTONOMY = { autonomous: "Autonomous", supervised: "Supervised", advisory: "Advisory" };

const plural = (n, word, many = `${word}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? word : many}`;

/** One stage of the day's flow: what came in, what the agents did, what people decided, what was recorded, the value. */
function Stage({ n, icon: Icon, title, value, unit, tone = "", children, foot = null }) {
  return (
    <li className={`wk-stage${tone ? ` is-${tone}` : ""}`}>
      <span className="wk-stage-head">
        <span className="wk-stage-icon">
          <Icon size={16} aria-hidden="true" />
        </span>
        <span className="wk-stage-step">{n}</span>
        <span className="wk-stage-title">{title}</span>
      </span>
      <span className="wk-stage-value">
        <strong>{value}</strong>
        <small>{unit}</small>
      </span>
      <span className="wk-stage-lines">{children}</span>
      {foot && <span className="wk-stage-foot">{foot}</span>}
    </li>
  );
}

function Flow({ flow, onNavigate }) {
  const { data: ledger } = useValueLedger();
  const s = flow.signals;
  const a = flow.agents;
  const p = flow.people;
  const sys = flow.systems;
  const staff = ledger?.today.staffMinutes ?? flow.value.staffMinutes;
  const link = (label, view, section) => (
    <button type="button" className="wk-stage-link" onClick={() => onNavigate(view, section)}>
      {label} <ChevronRight size={12} aria-hidden="true" />
    </button>
  );
  return (
    <ol className="wk-flow" aria-label="Today's flow of work">
      <Stage n={1} icon={Radar} title="Signals & requests" value={s.total.toLocaleString("en-US")} unit="came in today" foot={link("Autopilot signals", "command")}>
        <SourceList
          rows={[
            ["Hotel signals and the AI watch", s.bySource.signals],
            ["Guest conversations", s.conversations],
            ["Emails to the hotel", s.emails],
            ["Jobs assigned by people", s.bySource.operators],
            ["Bookings in Dynamics 365", s.bySource.crm],
          ]}
        />
      </Stage>
      <Stage n={2} icon={Bot} title="Agents act" value={a.actions.toLocaleString("en-US")} unit="actions by the agents" foot={link("Agent operations", "operations", "agents")}>
        <span>
          <b>{a.missions}</b> missions · {a.completed} completed{a.running ? ` · ${a.running} running` : ""}
        </span>
        <span>
          {plural(a.calls, "call")} · {plural(a.messages, "message")} · {plural(a.steps, "step")}
        </span>
        <span>
          {a.agents} agents · {a.workflows} workflows · {plural(a.memories, "memory", "memories")}
        </span>
      </Stage>
      <Stage n={3} icon={UserCheck} title="People decide" value={p.decisions.toLocaleString("en-US")} unit={p.decisions === 1 ? "decision by a person" : "decisions by people"} tone="human" foot={link("Mission ledger", "operations", "ledger")}>
        <span>
          {p.decisions ? (
            <>
              <b>{p.approved}</b> approved · {p.declined} declined{p.medianSec != null ? ` · typically in ${durationText(p.medianSec)}` : ""}
            </>
          ) : (
            "No approval needed yet today"
          )}
        </span>
        <span>{plural(p.consulted, "person", "people")} consulted on the phone</span>
        <span className={p.waiting.total ? "is-warn" : undefined}>
          {p.waiting.total ? (
            <>
              <Hourglass size={11} aria-hidden="true" /> {p.waiting.total} waiting for a person now
            </>
          ) : (
            "Nothing waiting for a person"
          )}
        </span>
      </Stage>
      <Stage n={4} icon={Database} title="Systems of record" value={(sys.crm.enabled ? sys.crm.written : sys.crm.planned).toLocaleString("en-US")} unit={sys.crm.enabled ? "writes to Dynamics 365" : "records prepared for Dynamics 365"} foot={link("CRM", "guests", "overview")}>
        <span>{sys.crm.enabled ? `Cases, tasks and bookings in Dataverse · ${plural(sys.crm.recorded, "mission record")} done` : "Dynamics 365 is not connected in this environment"}</span>
        <span>{sys.fabric.enabled ? `${sys.fabric.rows.toLocaleString("en-US")} rows streamed to Microsoft Fabric` : "Microsoft Fabric is not connected in this environment"}</span>
      </Stage>
      <Stage
        n={5}
        icon={Sparkles}
        title="Value"
        value={ledger ? qarYear(ledger.runRate.perYear) : "…"}
        unit="a year at today's pace"
        tone="value"
        foot={<HowCalculated className="wk-stage-link" />}
      >
        <span>
          <b>{flow.value.completed}</b> missions closed end to end
        </span>
        <span>{minutesText(staff)} of staff time returned today</span>
        <ValueSource inputs={ledger?.inputs} />
      </Stage>
    </ol>
  );
}

function Story({ story, team, presenter, onOpenAgent, onOpenWorkflow }) {
  const kind = STORY[story.kind] ?? STORY.consulted;
  const Icon = kind.icon;
  const agent = agentOf(team, story.agent) ?? { key: story.agent, name: story.agentName };
  return (
    <li className={`wk-story is-${story.tone}`}>
      <time>{story.clock}</time>
      <span className="wk-story-faces">
        <button type="button" className="wk-face" onClick={() => onOpenAgent(story.agent)} title={`${agent.name}: Agent 360`}>
          <Avatar look={agentLook(agent)} />
        </button>
        {story.person && (
          <>
            <ArrowRight size={12} className="wk-story-arrow" aria-hidden="true" />
            <PersonMark name={story.person} presenter={story.person === presenter} size={28} />
          </>
        )}
      </span>
      <span className="wk-story-text">
        <span className="wk-story-kind">
          <Icon size={11} aria-hidden="true" /> {kind.label}
          {story.practice && <em className="wk-practice">practice</em>}
        </span>
        <strong>{story.text}</strong>
        <small className={`wk-outcome is-${story.tone}`}>{story.outcome}</small>
      </span>
      {story.missionId && (
        <button type="button" className="link-button wk-story-open" onClick={() => onOpenWorkflow(story.missionId)} title="Open the mission">
          {story.missionId}
        </button>
      )}
    </li>
  );
}

function PeopleNames({ list, max = 3 }) {
  if (!list.length) return <span className="wk-none">—</span>;
  const shown = list.slice(0, max);
  return (
    <span className="wk-names">
      {shown.map((p) => (
        <span key={p.key} className={`wk-name is-${p.kind}`} title={`${p.name}${p.role ? ` · ${p.role}` : ""}: ${p.does}`}>
          {p.name}
        </span>
      ))}
      {list.length > max && <span className="wk-more">+{list.length - max}</span>}
    </span>
  );
}

function Assigners({ row }) {
  const narrowed = !row.assigners.anyone;
  const allSources = row.sources.length === 5;
  return (
    <span className="wk-assign">
      {narrowed ? (
        <span className="wk-assign-roles" title="Only these roles may assign the lead agent work by hand (its job rules)">
          <LockKeyhole size={11} aria-hidden="true" />
          {row.assigners.roles.map((r) => (
            <RoleChip key={r.id} role={r} small />
          ))}
        </span>
      ) : (
        <span className="wk-muted">Anyone who may start missions</span>
      )}
      {(!allSources || row.hours) && (
        <small className="wk-assign-rules">
          {!allSources && `Takes work from: ${row.sources.join(", ")}`}
          {!allSources && row.hours && " · "}
          {row.hours && `${row.hours.from}–${row.hours.to}`}
        </small>
      )}
    </span>
  );
}

/** Who does what in every process: the AI agents responsible, the person accountable, people consulted and informed. */
function RaciTable({ rows, team, onOpenAgent, onOpenDesigner }) {
  const groups = [
    ["Built-in processes", rows.filter((r) => r.kind === "builtin")],
    ["Designed processes", rows.filter((r) => r.kind === "designed")],
  ].filter(([, list]) => list.length);
  return (
    <div className="wk-raci-scroll">
      <table className="wk-raci">
        <thead>
          <tr>
            <th scope="col">Process</th>
            <th scope="col">
              <RACI letter="R" /> AI agents do the work
            </th>
            <th scope="col">
              <RACI letter="A" /> Accountable person
            </th>
            <th scope="col">
              <RACI letter="C" /> Consulted
            </th>
            <th scope="col">
              <RACI letter="I" /> Informed
            </th>
            <th scope="col">Who may assign it</th>
            <th scope="col" className="wk-num">
              Today
            </th>
          </tr>
        </thead>
        {groups.map(([title, list]) => (
          <tbody key={title}>
            <tr className="wk-raci-group">
              <th scope="rowgroup" colSpan={7}>
                {title} <span>{list.length}</span>
              </th>
            </tr>
            {list.map((row) => {
              const lead = agentOf(team, row.lead) ?? { key: row.lead, name: row.lead };
              const helpers = row.agents.filter((k) => k !== row.lead).map((k) => agentOf(team, k)).filter(Boolean);
              return (
                <tr key={row.id}>
                  <th scope="row">
                    <button type="button" className="wk-process" onClick={() => onOpenDesigner({ tab: "scenarios", key: row.id.startsWith("designed:") ? row.id.slice(9) : row.id })} title="Open it in the Designer">
                      <strong>{row.label}</strong>
                      <small>{row.trigger}</small>
                    </button>
                  </th>
                  <td>
                    <span className="wk-agents">
                      <button type="button" className="wk-lead" onClick={() => onOpenAgent(row.lead)} title={`${agentLine(lead)} leads it: Agent 360`}>
                        <Avatar look={agentLook(lead)} />
                        <b>{agentDisplay(lead).name}</b>
                      </button>
                      {helpers.map((a) => (
                        <button key={a.key} type="button" className="wk-helper" onClick={() => onOpenAgent(a.key)} title={`${agentLine(a)} works in it: Agent 360`}>
                          <Avatar look={agentLook(a)} />
                        </button>
                      ))}
                    </span>
                  </td>
                  <td>
                    {row.accountable.length ? (
                      <span className="wk-accountable">
                        {row.accountable.map((p) => (
                          <span key={p.key} title={p.does}>
                            <b>{p.name}</b>
                            <small>{p.role}</small>
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="wk-accountable" title={row.approvers.map((r) => r.name).join(", ")}>
                        <span>
                          <b>An approver in the app</b>
                          <small>{row.approvers.length} roles may approve</small>
                        </span>
                      </span>
                    )}
                  </td>
                  <td>
                    <PeopleNames list={row.consulted} />
                  </td>
                  <td>
                    <PeopleNames list={row.informed} />
                  </td>
                  <td>
                    <Assigners row={row} />
                  </td>
                  <td className="wk-num">
                    <b>{row.today.started}</b>
                    {row.today.started > 0 && (
                      <small>
                        {row.today.completed} done{row.today.waiting ? ` · ${row.today.waiting} waiting` : ""}
                      </small>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function RosterCard({ a, team, onOpenAgent }) {
  const agent = agentOf(team, a.key) ?? a;
  const shown = agentDisplay(agent);
  return (
    <li>
      <button type="button" className="wk-member" onClick={() => onOpenAgent(a.key)} title={`${agentLine(agent)}: Agent 360`}>
        <span className={`wk-member-head${shown.roleFirst ? " is-role" : ""}`}>
          <Avatar look={agentLook(agent)} className="wk-member-face" />
          <span className={`wk-member-who${shown.roleFirst ? " is-role" : ""}`}>
            <strong>
              {shown.name}
              {a.custom && (
                <em className="wk-studio" title="Created in the Agent Studio">
                  Custom
                </em>
              )}
            </strong>
            <small>{shown.title}</small>
          </span>
          <span className={`wk-level is-${a.autonomy}`}>{AUTONOMY[a.autonomy] ?? a.autonomy}</span>
        </span>
        <span className="wk-member-today">
          {a.today ? (
            <>
              <b>{a.today.led}</b> led · {a.today.missions - a.today.led} assisted · {plural(a.today.operations, "action")} today
            </>
          ) : (
            "No work yet today"
          )}
        </span>
        <span className="wk-member-people">
          {a.partners.length ? (
            a.partners.map((p) => (
              <span key={p.key} className="wk-partner" title={`${p.name} · ${p.role}`}>
                <PersonMark name={p.name} size={24} />
                <i className={`wk-raci-dot is-${p.raci[0]}`}>{p.raci[0]}</i>
              </span>
            ))
          ) : (
            <span className="wk-muted">{a.processes ? "Works with the guests" : "No process yet: give it a designed workflow"}</span>
          )}
        </span>
        <span className="wk-member-foot">
          {a.assigners.anyone ? (
            <span className="wk-muted">Assigned by anyone who may start missions</span>
          ) : (
            <span className="wk-member-lock">
              <LockKeyhole size={11} aria-hidden="true" /> Assigned by {a.assigners.roles.map((r) => r.name).join(" or ")}
            </span>
          )}
          <span className="wk-member-open">
            Agent 360 <ChevronRight size={12} aria-hidden="true" />
          </span>
        </span>
      </button>
    </li>
  );
}

/** The operating model page. */
export default function OperatingModel({ team, config, liveKey, revision, onOpenAgent, onOpenWorkflow, onOpenDesigner, onNavigate }) {
  const { data, error } = useLiveData(() => api.workforce(), `${liveKey}|${revision}|${team.agents.length}`);
  const branding = useBranding();
  const presenter = branding?.presenter?.name ?? null;
  const ratio = useMemo(() => {
    if (!data) return null;
    const r = data.ratio;
    return { per: r.decisions ? Math.max(1, Math.round(r.agentActions / r.decisions)) : null, ...r };
  }, [data]);
  if (!data) {
    return (
      <div className="wk-loading">
        {error ? (
          `Could not load the operating model: ${error}`
        ) : (
          <>
            <LoaderCircle size={16} className="spin" aria-hidden="true" /> Reading today's work…
          </>
        )}
      </div>
    );
  }
  const f = data.flow;
  const waiting = f.people.waiting;
  return (
    <div className="wk-model">
      <header className="wk-hero">
        <div className="wk-hero-text">
          <span className="wk-kicker">
            <Handshake size={14} aria-hidden="true" /> AI agents + people · {config.hotelName}
          </span>
          <h2>The agents do the work. People decide.</h2>
          <p>Agents run the work through their workflows; people approve at defined points.</p>
        </div>
        <div className="wk-ratio" aria-label="Agents and people today">
          <span className="wk-ratio-big">
            <strong>{ratio.per != null ? ratio.per : ratio.agentActions}</strong>
            <span>{ratio.per != null ? "agent actions for every decision a person made today" : "agent actions today, and no decision needed from a person yet"}</span>
          </span>
          <span className="wk-ratio-facts">
            <span>
              <Bot size={12} aria-hidden="true" /> {plural(ratio.agentActions, "action")} by {plural(f.agents.agents, "agent")}
            </span>
            <span>
              <UserCheck size={12} aria-hidden="true" /> {plural(ratio.decisions, "decision")} by people{f.people.practice ? ` (${f.people.practice} on practice runs)` : ""}
            </span>
            <span>
              <Users size={12} aria-hidden="true" /> {plural(ratio.handoffsToPeople, "hand-off")} to a person
            </span>
          </span>
        </div>
      </header>

      <Flow flow={f} onNavigate={onNavigate} />

      <div className="wk-cols">
        <section className="wk-card wk-stories" aria-label="Today, for real">
          <h3>
            <Sparkles size={15} aria-hidden="true" /> Today, for real
            <small>Approvals, hand-offs and calls to people, as they happened</small>
          </h3>
          {data.stories.length ? (
            <ol>
              {data.stories.map((s) => (
                <Story key={s.id} story={s} team={team} presenter={presenter} onOpenAgent={onOpenAgent} onOpenWorkflow={onOpenWorkflow} />
              ))}
            </ol>
          ) : (
            <p className="wk-empty">As the agents work, every approval they ask for, every hand-off and every call to a person appears here.</p>
          )}
        </section>
        <section className="wk-card wk-loop" aria-label="People in the loop">
          <h3>
            <UserCheck size={15} aria-hidden="true" /> People in the loop
          </h3>
          <div className={`wk-waiting${waiting.total ? " is-on" : ""}`}>
            <Hourglass size={16} aria-hidden="true" />
            <span>
              <strong>{waiting.total ? `${waiting.total} waiting for a person` : "Nothing waiting for a person"}</strong>
              <small>{waiting.total ? `${waiting.approvals} approval${waiting.approvals === 1 ? "" : "s"} · ${waiting.attention} needing attention${waiting.practice ? ` · ${waiting.practice} practice` : ""}` : "Approvals and escalations land here and in the bell"}</small>
            </span>
            {waiting.total > 0 && (
              <button type="button" className="btn-small" onClick={() => onNavigate("operations", "ledger")}>
                Open
              </button>
            )}
          </div>
          <h4>Who approves</h4>
          <ul className="wk-approvers">
            {data.approvers.map((r) => (
              <li key={r.id}>
                <RoleChip role={r} small />
                <span className="wk-approver-limit">{r.limit == null ? "any amount" : `up to QAR ${r.limit.toLocaleString("en-US")}`}</span>
                <small className="wk-approver-people">{r.holders.length ? r.holders.map((h) => h.name).join(", ") : "nobody holds it"}</small>
              </li>
            ))}
          </ul>
          <p className="wk-legend">
            <RACI letter="R" /> the AI agents do the work · <RACI letter="A" /> a person approves or owns the outcome · <RACI letter="C" /> phoned for an answer at a defined step · <RACI letter="I" /> told by email or message
          </p>
        </section>
      </div>

      <section className="wk-card wk-raci-card" aria-label="Who does what">
        <h3>
          <Users size={15} aria-hidden="true" /> Who does what, in every process
          <small>Click an agent for its Agent 360, a process to open it in the Designer</small>
        </h3>
        <RaciTable rows={data.raci} team={team} onOpenAgent={onOpenAgent} onOpenDesigner={onOpenDesigner} />
      </section>

      <section className="wk-card wk-roster" aria-label="The AI workforce">
        <h3>
          <Bot size={15} aria-hidden="true" /> The AI workforce and its people
          <small>{data.roster.length} agents · new agents from the Agent Studio join here on their own</small>
        </h3>
        <ul>
          {data.roster.map((a) => (
            <RosterCard key={a.key} a={a} team={team} onOpenAgent={onOpenAgent} />
          ))}
        </ul>
      </section>
    </div>
  );
}
