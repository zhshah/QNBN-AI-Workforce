import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Bot,
  Clock3,
  Cpu,
  Database,
  GitBranch,
  Info,
  ListChecks,
  Mic,
  MousePointerClick,
  Printer,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  UserCheck,
  Workflow,
  Zap,
} from "lucide-react";
import { AGENT_ICON, TYPE_ICON, agentOf } from "../team.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import MsLogo from "../MsLogo.jsx";
import { agentRoles, missions } from "./guide.js";
import { guideFor } from "./guides.js";
import { FOOTER_CREDIT, headerWordmark, smallEmblem, useBranding } from "../../branding.jsx";
import { agentDisplay, agentLine } from "../agentIdentity.js";

const TAB_LABEL = { dashboard: "Hotel today", cloud: "Microsoft Cloud", studio: "Live studio", operations: "Operations center", designer: "Designer", mail: "Messages", conversations: "Conversations", guests: "CRM" };

/** **bold** and `code` in guide text, rendered as elements (never as HTML). */
function Rich({ text }) {
  return String(text ?? "")
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .map((part, i) =>
      /^\*\*[^*]+\*\*$/.test(part) ? <strong key={i}>{part.slice(2, -2)}</strong> : /^`[^`]+`$/.test(part) ? <code key={i}>{part.slice(1, -1)}</code> : part,
    );
}

const List = ({ items, ordered }) => {
  const Tag = ordered ? "ol" : "ul";
  return (
    <Tag>
      {items.map((item) => (
        <li key={item}>
          <Rich text={item} />
        </li>
      ))}
    </Tag>
  );
};

function Cards({ section: s }) {
  const side = [
    s.story && { kind: "story", icon: Mic, title: "Tell the story", body: <List items={s.story} /> },
    s.tryIt && { kind: "try", icon: MousePointerClick, title: s.tryTitle ?? "Try it", body: <List items={s.tryIt} ordered /> },
    s.value && { kind: "value", icon: TrendingUp, title: s.valueTitle ?? "Real-world value", body: <List items={s.value} /> },
    s.tech && { kind: "tech", icon: Cpu, title: s.techTitle ?? "Under the hood", body: <List items={s.tech} /> },
  ].filter(Boolean);
  return (
    <>
      {s.what && (
        <div className="about-card about-what">
          <Info size={18} aria-hidden="true" />
          <p>
            <Rich text={s.what} />
          </p>
        </div>
      )}
      {(s.inside || side.length > 0) && (
        <div className={`about-grid${s.inside && side.length ? "" : " is-single"}`}>
          {s.inside && (
            <div className="about-card about-inside">
              <h3>
                <ListChecks size={15} aria-hidden="true" /> {s.insideTitle ?? "What's inside"}
              </h3>
              <dl>
                {s.inside.map(([term, text]) => (
                  <div key={term}>
                    <dt>{term}</dt>
                    <dd>
                      <Rich text={text} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {side.length > 0 && (
            <div className="about-side">
              {side.map(({ kind, icon: Icon, title, body }) => (
                <div key={kind} className={`about-card about-${kind}`}>
                  <h3>
                    <Icon size={15} aria-hidden="true" /> {title}
                  </h3>
                  {body}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function Storyline({ section: s, onView }) {
  return (
    <>
      <ol className="about-acts">
        {s.acts.map((act, i) => (
          <li key={act.title} className="about-act">
            <span className="about-act-no">{i + 1}</span>
            <div className="about-act-body">
              <header>
                <h3>{act.title}</h3>
                <span className="chip chip-muted">
                  <Clock3 size={12} aria-hidden="true" /> {act.minutes} min
                </span>
                <button type="button" className="btn-small" onClick={() => onView(act.tab)}>
                  Open {TAB_LABEL[act.tab.split(":")[0]]} <ArrowRight size={12} aria-hidden="true" />
                </button>
              </header>
              <div className="about-act-grid">
                <div>
                  <h4>Click</h4>
                  <List items={act.click} ordered />
                </div>
                <div>
                  <h4>Say</h4>
                  <p className="about-say">{act.say}</p>
                  <p className="about-wow">
                    <Sparkles size={14} aria-hidden="true" /> {act.wow}
                  </p>
                </div>
              </div>
            </div>
          </li>
        ))}
      </ol>
      <div className="about-grid">
        <div className="about-card about-try">
          <h3>
            <MousePointerClick size={15} aria-hidden="true" /> Presenter tips
          </h3>
          <List items={s.tips} />
        </div>
        <div className="about-card about-story">
          <h3>
            <Mic size={15} aria-hidden="true" /> Closing line
          </h3>
          <p className="about-say">{s.closing}</p>
        </div>
      </div>
    </>
  );
}

function Team({ section: s, team, config, n }) {
  // The guide's own roles (QNBN's agents), else the hotel's; a role leads missions by their type or by name.
  const roles = s.roles ?? agentRoles(n);
  return (
    <>
      <div className="about-agents">
        {team.agents.map((a) => {
          const role = roles[a.key];
          return (
            <article key={a.key} className={`about-agent tone-${a.tone}`}>
              <header>
                <span className="about-agent-icon">
                  <Avatar look={agentLook(a)} />
                </span>
                <div>
                  <strong>{agentDisplay(a).name}</strong>
                  <small>
                    {agentDisplay(a).title} · {a.department}
                  </small>
                </div>
              </header>
              <p>{a.summary}</p>
              {role?.does?.length > 0 && <List items={role.does} />}
              <div className="about-agent-meta">
                {role?.leads?.length > 0 && (
                  <span>
                    <b>Leads:</b> {role.leads.map((type) => config.playbooks?.[type]?.label ?? type).join(" · ")}
                  </span>
                )}
                {role?.works && (
                  <span>
                    <b>Works with:</b> {role.works}
                  </span>
                )}
                <span className="about-voice" title="Azure AI Voice Live voice">
                  Voice: {a.voice}
                </span>
              </div>
            </article>
          );
        })}
      </div>

      {s.contactsNote ? (
        <p className="about-note">
          <Rich text={s.contactsNote} />
        </p>
      ) : (
        <>
          <h3 className="about-sub">People and partners the agents call or email</h3>
          <table className="about-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Organisation</th>
                <th>In rehearsals</th>
              </tr>
            </thead>
            <tbody>
              {team.contacts.map((c) => (
                <tr key={c.key}>
                  <td>{c.name}</td>
                  <td>{c.role}</td>
                  <td>{[c.department, c.organisation].filter(Boolean).join(" · ")}</td>
                  <td>{c.standInVoice ? <span className="about-voice">AI stand-in · {c.standInVoice}</span> : <span className="muted">Email only</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {team.staff?.length > 0 && (
            <>
              <h3 className="about-sub">Standby staff (shift cover)</h3>
              <table className="about-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Role</th>
                    <th>Weekly hours</th>
                    <th>Overtime this month</th>
                    <th>Rostered tomorrow</th>
                  </tr>
                </thead>
                <tbody>
                  {team.staff.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td>
                        {p.role} · {p.department}
                      </td>
                      <td>{p.weeklyHours} h</td>
                      <td>{p.overtimeHours} h</td>
                      <td>{p.onShiftTomorrow ? "Yes" : "No"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
      {s.note && <p className="about-note">{s.note}</p>}
    </>
  );
}

function Actor({ actor, team }) {
  if (actor === "person")
    return (
      <span className="about-actor tone-amber">
        <UserCheck size={12} aria-hidden="true" /> A person
      </span>
    );
  if (actor === "booking")
    return (
      <span className="about-actor tone-slate">
        <Database size={12} aria-hidden="true" /> Booking system
      </span>
    );
  if (actor === "any")
    return (
      <span className="about-actor tone-slate">
        <GitBranch size={12} aria-hidden="true" /> Designed steps
      </span>
    );
  const agent = agentOf(team, actor);
  const Icon = AGENT_ICON[actor] ?? Bot;
  return (
    <span className={`about-actor tone-${agent?.tone ?? "slate"}`}>
      <Icon size={12} aria-hidden="true" /> {agent?.name ?? actor}
    </span>
  );
}

function Missions({ team, config, n, onJump }) {
  const list = missions(n);
  return (
    <>
      <div className="about-mission-index">
        {list.map((m) => {
          const Icon = TYPE_ICON[m.type] ?? Workflow;
          return (
            <button key={m.type} type="button" className={`tone-${agentOf(team, m.lead)?.tone ?? "slate"}`} onClick={() => onJump(`about-mission-${m.type}`)}>
              <Icon size={14} aria-hidden="true" /> {config.playbooks?.[m.type]?.label ?? m.type}
            </button>
          );
        })}
      </div>
      <div className="about-missions">
        {list.map((m) => {
          const Icon = TYPE_ICON[m.type] ?? Workflow;
          const lead = agentOf(team, m.lead);
          return (
            <article key={m.type} id={`about-mission-${m.type}`} className={`about-mission tone-${lead?.tone ?? "slate"}`}>
              <header>
                <span className="about-mission-icon">
                  <Icon size={19} aria-hidden="true" />
                </span>
                <div>
                  <h3>{config.playbooks?.[m.type]?.label ?? m.type}</h3>
                  <small>{m.type === "custom" ? "Led by the scenario's lead agent" : `Led by ${agentLine(lead)}`}</small>
                </div>
              </header>
              <p className="about-trigger">
                <Zap size={15} aria-hidden="true" />
                <span>
                  <strong>Starts when:</strong> {m.trigger}
                </span>
              </p>
              <ol className="about-relay">
                {m.relay.map(([actor, text], i) => (
                  <li key={text}>
                    <span className="about-relay-no">{i + 1}</span>
                    <Actor actor={actor} team={team} />
                    <span className="about-relay-text">{text}</span>
                  </li>
                ))}
              </ol>
              {m.branch && (
                <p className="about-branch">
                  <GitBranch size={15} aria-hidden="true" />
                  <span>{m.branch}</span>
                </p>
              )}
              <div className="about-mission-grid">
                <div>
                  <h4>Documents and messages</h4>
                  <List items={m.outputs} />
                </div>
                <div>
                  <h4>Business rules</h4>
                  <List items={m.rules} />
                </div>
                <div>
                  <h4>How it ends</h4>
                  <List items={m.outcomes} />
                </div>
                <div>
                  <h4>In the demo</h4>
                  <p>{m.demo}</p>
                </div>
              </div>
              <div className="about-mission-foot">
                <div>
                  <h4>Tell the story</h4>
                  <p className="about-say">{m.story}</p>
                </div>
                <div className="about-mission-value">
                  <h4>Real-world value</h4>
                  <List items={m.value} />
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

function Architecture({ section: s }) {
  return (
    <>
      <div className="about-arch" style={{ "--lanes": s.lanes.length }}>
        {s.lanes.map((lane, i) => (
          <div key={lane.title} className="about-arch-step">
            {i > 0 && <ArrowRight className="about-arch-arrow" size={18} aria-hidden="true" />}
            <div className={`about-lane tone-${lane.tone}`}>
              <strong>
                <lane.icon size={15} aria-hidden="true" /> {lane.title}
              </strong>
              {lane.items.map(([name, text]) => (
                <div key={name} className="about-lane-item">
                  <b>{name}</b>
                  <span>
                    <Rich text={text} />
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="about-entra">
        <ShieldCheck size={16} aria-hidden="true" /> Microsoft Entra ID secures every connection: keyless, identity-based access to every service.
      </p>
      <table className="about-table">
        <thead>
          <tr>
            <th>Service</th>
            <th>What it does here</th>
            <th>How it connects</th>
          </tr>
        </thead>
        <tbody>
          {s.services.map(([service, use, auth]) => (
            <tr key={service}>
              <td>{service}</td>
              <td>
                <Rich text={use} />
              </td>
              <td>
                <Rich text={auth} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3 className="about-sub">How a request flows</h3>
      <ol className="about-flows">
        {s.flows.map(([title, text]) => (
          <li key={title}>
            <strong>{title}</strong>
            <span>
              <Rich text={text} />
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}

function ValueMap({ section: s }) {
  const [capability, gets, measure] = s.cols ?? ["Capability", "What the hotel gets", "How to measure it"];
  return (
    <>
      <table className="about-table">
        <thead>
          <tr>
            <th>{capability}</th>
            <th>{gets}</th>
            <th>{measure}</th>
          </tr>
        </thead>
        <tbody>
          {s.rows.map(([name, what, how]) => (
            <tr key={name}>
              <td>
                <Rich text={name} />
              </td>
              <td>
                <Rich text={what} />
              </td>
              <td>
                <Rich text={how} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {s.beyond?.length > 0 && (
        <>
          <h3 className="about-sub">{s.beyondTitle ?? "The same pattern beyond hotels"}</h3>
          <div className="about-beyond">
            {s.beyond.map(([industry, text]) => (
              <div key={industry}>
                <strong>{industry}</strong>
                <span>{text}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** A guide's own table: its cells may use **bold** and `code`. */
function DataTable({ table }) {
  return (
    <table className="about-table">
      <thead>
        <tr>
          {table.cols.map((col) => (
            <th key={col}>{col}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, i) => (
          <tr key={i}>
            {row.map((cell, j) => (
              <td key={j}>
                <Rich text={cell} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Buttons to the pages a section talks about, [view, section, label]; only those the reader may open. */
function GoLinks({ items, onOpen, canOpen }) {
  const shown = items.filter(([view]) => canOpen(view));
  if (!shown.length) return null;
  return (
    <div className="about-go">
      {shown.map(([view, section, label]) => (
        <button key={`${view}:${section ?? ""}:${label}`} type="button" className="btn-small" onClick={() => onOpen(view, section)}>
          {label} <ArrowRight size={12} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

function Glossary({ section: s }) {
  return (
    <dl className="about-glossary">
      {s.terms.map(([term, text]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>
            <Rich text={text} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The solution guide for the edition running: every page, how the organisation sets the platform up in the app, how it
 * works and the value behind it (and, in the hotel's reference edition, the presenter's storyline and every mission).
 * "Open …" buttons reach the page, tab or Admin area a section is about, for readers who may open it.
 */
export default function About({ config, team, onView, onNavigate, canOpen = () => true }) {
  const branding = useBranding();
  const { identity } = branding;
  // The hero is always dark: the wordmark made for dark backgrounds, else the name in type.
  const wordmark = headerWordmark({ ...branding, theme: { ...branding.theme, chrome: "dark" } });
  const guide = useMemo(() => guideFor(config, team), [config, team]);
  const { n, sections, groups } = guide;
  const [active, setActive] = useState(sections[0].id);
  const content = useRef(null);
  const open = useCallback((view, section = null) => (onNavigate ? onNavigate(view, section ?? null) : onView(view)), [onNavigate, onView]);

  const jump = useCallback((id) => {
    const box = content.current;
    const target = box?.querySelector(`#${id}`);
    if (box && target) box.scrollTo({ top: target.offsetTop - 8, behavior: "smooth" });
  }, []);

  // The section at the top of the reading area is the one highlighted in the contents.
  const onScroll = useCallback(() => {
    const box = content.current;
    if (!box) return;
    const nodes = [...box.querySelectorAll("[data-section]")];
    let current = nodes[0]?.dataset.section;
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 4) current = nodes.at(-1)?.dataset.section;
    else for (const node of nodes) if (node.offsetTop <= box.scrollTop + 96) current = node.dataset.section;
    if (current) setActive(current);
  }, []);

  useEffect(() => {
    onScroll();
  }, [onScroll, sections]);

  const groupLabel = Object.fromEntries(groups.map((g) => [g.id, g.label]));
  const architecture = sections.find((s) => s.render === "architecture");
  const stats = (
    guide.telecom
      ? [
          [team.agents.length, "AI agents"],
          [sections.filter((s) => s.tab && !["start", "setup", "how", "why"].includes(s.group)).length, "pages explained"],
          [sections.find((s) => s.id === "p-admin")?.table?.rows.length ?? 0, "Admin areas"],
          [architecture?.services?.length ?? 0, "cloud services"],
        ]
      : [
          [team.agents.length, "AI agents"],
          [4, "channels"],
          [Object.keys(config.playbooks ?? {}).length, "mission types"],
          [architecture?.services?.length ?? 0, "Azure services"],
        ]
  ).filter(([value]) => value > 0);

  return (
    <div className="about">
      <nav className="panel about-nav" aria-label="About this solution" data-raw={guide.telecom || undefined}>
        <div className="about-nav-head">
          <BookOpen size={20} aria-hidden="true" />
          <div>
            <strong>Solution guide</strong>
            <small>{n.org}</small>
          </div>
          <button type="button" className="icon-link about-print" onClick={() => window.print()} title="Print or save as PDF" aria-label="Print or save as PDF">
            <Printer size={15} aria-hidden="true" />
          </button>
        </div>
        {groups.map((g) => (
          <div key={g.id} className="about-nav-group">
            <span>{g.label}</span>
            {sections
              .filter((s) => s.group === g.id)
              .map((s) => (
                <button key={s.id} type="button" className={active === s.id ? "is-active" : undefined} aria-current={active === s.id ? "true" : undefined} onClick={() => jump(`about-${s.id}`)} data-raw={s.raw || undefined}>
                  <s.icon size={14} aria-hidden="true" /> {s.title}
                </button>
              ))}
          </div>
        ))}
      </nav>

      <div ref={content} className="about-content" onScroll={onScroll}>
        <header className="about-hero" data-raw={guide.telecom || undefined}>
          <div className="about-hero-brand" aria-hidden="true">
            {smallEmblem(branding) && <img src={smallEmblem(branding)} alt="" width="205" height="160" />}
            {wordmark ? <img src={wordmark} alt="" width="474" height="64" /> : <strong className="about-hero-name">{identity.shortName}</strong>}
            {identity.tagline && <span>{identity.tagline}</span>}
          </div>
          <div className="about-credit">
            <span className="about-credit-label">Solution developed by</span>
            <span className="about-credit-name">Zahir Hussain Shah</span>
            <span className="about-credit-role">Sr. Solution Engineer, Cloud &amp; AI - Infra</span>
            <span className="about-credit-org">
              <MsLogo /> Microsoft Qatar
            </span>
          </div>
          <small>Solution guide</small>
          <h1>{identity.productName}</h1>
          <p>
            <Rich text={guide.intro} />
          </p>
          <div className="about-hero-stats">
            {stats.map(([value, label]) => (
              <span key={label}>
                <strong>{value}</strong>
                {label}
              </span>
            ))}
          </div>
          <div className="about-hero-links">
            {guide.links.map(([label, id], i) => (
              <button key={id} type="button" className="btn-secondary-dark" onClick={() => jump(`about-${id}`)}>
                {label} {i === 0 && <ArrowRight size={14} aria-hidden="true" />}
              </button>
            ))}
          </div>
        </header>

        {sections.map((s) => (
          <section key={s.id} id={`about-${s.id}`} data-section={s.id} className="panel about-section" data-raw={s.raw || undefined}>
            <header className="about-head">
              <span className="about-icon">
                <s.icon size={20} aria-hidden="true" />
              </span>
              <div>
                <span className="about-kicker">{groupLabel[s.group]}</span>
                <h2>{s.title}</h2>
              </div>
              {s.tab && canOpen(s.tab[0]) && (
                <button type="button" className="btn-secondary about-open" onClick={() => open(s.tab[0], s.tab[2])}>
                  Open {s.tab[1]} <ArrowRight size={14} aria-hidden="true" />
                </button>
              )}
            </header>
            <p className="about-lead">
              <Rich text={s.lead} />
            </p>
            {s.facts && (
              <div className="about-facts">
                {s.facts.map((fact) => (
                  <span key={fact} className="chip chip-info">
                    {fact}
                  </span>
                ))}
              </div>
            )}
            {s.go?.length > 0 && <GoLinks items={s.go} onOpen={open} canOpen={canOpen} />}
            {s.render === "storyline" && <Storyline section={s} onView={onView} />}
            {s.render === "team" && <Team section={s} team={team} config={config} n={n} />}
            {s.render === "missions" && <Missions team={team} config={config} n={n} onJump={jump} />}
            {s.render === "architecture" && <Architecture section={s} />}
            {s.render === "value" && <ValueMap section={s} />}
            {s.render === "glossary" && <Glossary section={s} />}
            {s.render === "table" && s.table && <DataTable table={s.table} />}
            <Cards section={s} />
          </section>
        ))}
        <p className="about-end">
          {identity.productName} · {FOOTER_CREDIT}
        </p>
      </div>
    </div>
  );
}