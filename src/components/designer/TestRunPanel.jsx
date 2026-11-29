// The Designer's safe test run and a process's results (server/designer-v6-routes.js). The test run walks the process as a
// simulation, branches, waits, time limits and sub-processes included: step by step, who acts, what would be sent or
// written, where it goes next, and the problems to fix first. Nothing is sent, nobody is called, nothing is written.
// The results show the process's runs over the last 30 days: completion, average time, the slowest steps, the hours
// returned and the value. A server without these routes yet gets a calm "not available yet".
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Bot, BrainCircuit, Building2, ChartColumn, ChevronDown, ChevronRight, CircleAlert, CircleCheck, ClipboardCheck, ClipboardList, Clock3, CloudOff, Database, DatabaseZap, FilePenLine, Flag, FlaskConical, Handshake, Info, LifeBuoy, ListChecks, LoaderCircle, Mail, MessageCircle, MessageSquareText, PhoneCall, RefreshCw, Repeat, Send, ShieldCheck, Sparkles, Split, TableProperties, TriangleAlert, UserCheck, UserRound, Variable, Waypoints, Zap } from "lucide-react";
import { designerApi } from "./designerApi.js";
import { RecordPicker } from "./DataSteps.jsx";
import { FLOW_TYPES } from "./flowSteps.jsx";
import { RunParts, testRunOf } from "./MissionRun.jsx";
import "./designerV6.css";

const KIND = {
  agent: { label: "AI agent", icon: Bot },
  person: { label: "Person", icon: UserRound },
  partner: { label: "Partner", icon: Handshake },
  customer: { label: "Customer", icon: Building2 },
  system: { label: "System", icon: Database },
};
const CHANNEL = { call: "Call", email: "Email", sms: "SMS", whatsapp: "WhatsApp", a2a: "A2A message", agent: "To the agent" };
const SEVERITY = { error: { icon: CircleAlert, label: "Fix" }, warn: { icon: TriangleAlert, label: "Check" }, info: { icon: Info, label: "Note" } };
const severity = (s) => (SEVERITY[s] ? s : s === "warning" ? "warn" : "info");
export const STEP_ICON = {
  call: PhoneCall,
  email: Mail,
  whatsapp: MessageCircle,
  sms: MessageSquareText,
  approval: ShieldCheck,
  task: ListChecks,
  d365: ClipboardCheck,
  partner: Waypoints,
  human: UserCheck,
  data: DatabaseZap,
  crm: TableProperties,
  each: Repeat,
  vendor: Building2,
  decide: BrainCircuit,
  condition: Split,
  record: ClipboardList,
  end: Flag,
  sla: Clock3,
  action: Zap,
  agent: Bot,
  set: Variable,
  ...Object.fromEntries(Object.entries(FLOW_TYPES).map(([type, t]) => [type, t.icon])),
};
const qar = (n) => `QAR ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;

/** "45 s", "12 min", "3.5 h", "2 days". */
export function span(minutes) {
  const m = Number(minutes);
  if (!Number.isFinite(m)) return "–";
  if (m < 1) return `${Math.max(1, Math.round(m * 60))} s`;
  if (m < 90) return `${Math.round(m * 10) / 10} min`;
  if (m < 48 * 60) return `${Math.round((m / 60) * 10) / 10} h`;
  return `${Math.round((m / 1440) * 10) / 10} days`;
}

/** A calm note for a part the server does not offer yet, or a request that failed. */
function Unavailable({ error, title }) {
  if (error?.missing)
    return (
      <div className="dv-calm" role="status">
        <CloudOff size={18} aria-hidden="true" />
        <span>
          <strong>{title}</strong>
          It arrives with the next update of the app; everything else in the Designer works as usual.
        </span>
      </div>
    );
  return <div className="dz-problem is-error">{error?.message ?? String(error)}</div>;
}

/** The test run's answer, read defensively (older or newer shapes of the same contract). */
function normalise(r) {
  const steps = r?.steps ?? r?.timeline ?? r?.trace ?? [];
  return {
    ok: r?.ok !== false,
    steps: steps.map((s, i) => ({ ...s, key: `${s.id ?? i}-${s.seq ?? i}`, sends: s.sends ?? [], writes: s.writes ?? [], with: s.with ?? [], captures: s.captures ?? {} })),
    problems: (r?.problems ?? r?.issues ?? []).map((p) => (typeof p === "string" ? { severity: "warn", message: p, step: null, n: null } : { ...p, severity: severity(p.severity) })),
    summary: r?.summary ?? {},
    cast: r?.cast ?? null,
    end: r?.end ?? null,
    minutes: r?.minutes ?? r?.summary?.minutes ?? null,
    startClock: r?.startClock ?? null,
    endClock: r?.endClock ?? null,
    ai: Boolean(r?.ai),
  };
}

function Actor({ party }) {
  if (!party?.name) return null;
  const k = KIND[party.kind] ?? KIND.system;
  const Icon = k.icon;
  return (
    <span className={`dv-tr-tag is-${party.kind}`} title={`${k.label}${party.org ? ` · ${party.org}` : ""}${party.title ? ` · ${party.title}` : ""}`}>
      <Icon size={11} aria-hidden="true" /> {party.name}
    </span>
  );
}

/** What a step does if it fails, as the test run reports it (it assumes every step succeeds). */
function ifFailsText(ifFails) {
  const times = Number(ifFails?.retry?.times) || 0;
  const delay = Number(ifFails?.retry?.delayMinutes) || 0;
  const to = ifFails?.to;
  const tries = times ? `tries again ${times === 1 ? "once" : `${times} times`}${delay ? `, ${delay} min apart` : ""}` : "";
  const then = to ? (to.id === "join" ? "joins the other branches" : `goes to ${to.n ? `step ${to.n}: ` : ""}${to.title}`) : "";
  return [tries, then].filter(Boolean).join(", then ");
}

function TimelineItem({ item, open, onToggle, startMin = null, steps = [] }) {
  const Icon = STEP_ICON[item.type] ?? (item.sends.length ? Send : item.writes.length ? FilePenLine : ListChecks);
  const depth = Math.min(2, item.depth ?? 0);
  const others = item.with.filter((w) => w.name && w.name !== item.actor?.name);
  // A platform action, an AI agent job or set values: what it would run, with what, and what would come back.
  const run = testRunOf(item, depth ? null : steps.find((s) => s.id === item.id));
  const ran = Boolean(run && (run.action || run.inputs.length || run.result || run.trace.length || run.outputs.length || run.values.length));
  const fails = ifFailsText(item.ifFails);
  const detail = Boolean(item.does || item.sends.length || item.writes.length || Object.keys(item.captures).length || item.routedTo || item.note || ran || fails);
  // The simulated clock, with the day when the process runs past midnight (a week's wait, a two-day permit).
  const day = startMin != null && Number.isFinite(item.at) ? Math.floor((startMin + item.at) / 1440) : 0;
  return (
    <li className={`dv-tr-item is-${item.status ?? "ok"}${item.type === "sla" ? " is-sla" : ""}${depth ? ` is-sub${depth > 1 ? " is-sub2" : ""}` : ""}`}>
      <button type="button" className="dv-tr-row" onClick={onToggle} aria-expanded={open} disabled={!detail}>
        <span className="dv-tr-clock">
          {day > 0 && <b className="dv-tr-day" title={`Day ${day + 1} of the run`}>+{day}d</b>}
          {item.clock ?? `+${span(item.at)}`}
        </span>
        <span className="dp-trace-n">{item.type === "sla" ? "!" : (item.n ?? "·")}</span>
        <Icon size={14} aria-hidden="true" />
        <span className="dv-tr-text" data-raw>
          <strong>
            {item.title}
            {item.assumed && <em className="dp-assumed">assumed</em>}
          </strong>
          <small>{item.outcome ?? item.does}</small>
        </span>
        <span className="dv-tr-tags" data-raw>
          {item.branch && <span className="dv-tr-tag is-branch">{item.branch}</span>}
          <Actor party={item.actor} />
          {others.slice(0, 2).map((w) => (
            <Actor key={`${w.kind}-${w.name}`} party={w} />
          ))}
          {item.writes.length > 0 && (
            <span className="dv-tr-tag is-write">
              <FilePenLine size={11} aria-hidden="true" /> {item.writes.length === 1 ? "1 write" : `${item.writes.length} writes`}
            </span>
          )}
          {run?.trace.length > 0 && (
            <span className="dv-tr-tag">
              <Bot size={11} aria-hidden="true" /> {run.trace.length === 1 ? "1 tool" : `${run.trace.length} tools`}
            </span>
          )}
        </span>
        {detail ? open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" /> : <span />}
      </button>
      {open && (
        <div className="dv-tr-detail" data-raw>
          {item.does && <p>{item.does}</p>}
          {ran && <RunParts run={run} test />}
          {item.sends.map((s, i) => (
            <div key={`s${i}`} className="dv-tr-out">
              <header>
                <Send size={12} aria-hidden="true" /> Would send: {CHANNEL[s.channel] ?? s.channel} to {s.to}
                {s.org && <small>{s.org}</small>}
              </header>
              {s.subject && (
                <p>
                  <b>{s.subject}</b>
                </p>
              )}
              {s.text && <p>{s.text}</p>}
            </div>
          ))}
          {item.writes.map((w, i) => (
            <div key={`w${i}`} className="dv-tr-out">
              <header>
                <FilePenLine size={12} aria-hidden="true" /> Would {w.op === "update" ? "update" : w.op === "create" ? "create" : "write"} in {w.system ?? "Dynamics 365"}: {w.table}
                {w.match && (
                  <small>
                    where {w.match.field} is “{w.match.value}”
                  </small>
                )}
              </header>
              {w.summary && <p>{w.summary}</p>}
              {w.fields && Object.keys(w.fields).length > 0 && (
                <dl className="dv-tr-fields">
                  {Object.entries(w.fields).map(([k, v]) => (
                    <div key={k} style={{ display: "contents" }}>
                      <dt>{k}</dt>
                      <dd>{typeof v === "object" ? JSON.stringify(v) : String(v)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          ))}
          {Object.keys(item.captures).length > 0 && (
            <dl className="dv-tr-fields">
              {Object.entries(item.captures).map(([k, v]) => (
                <div key={k} style={{ display: "contents" }}>
                  <dt>{`{${k}}`}</dt>
                  <dd>{String(v)}</dd>
                </div>
              ))}
            </dl>
          )}
          {item.note && <p className="dv-tr-note">{item.note}</p>}
          {item.routedTo && (
            <p className="dv-tr-route">
              <ArrowRight size={12} aria-hidden="true" /> {item.routedTo.n ? `Step ${item.routedTo.n}: ` : ""}
              {item.routedTo.title}
              {item.routedTo.why ? ` (${item.routedTo.why})` : ""}
            </p>
          )}
          {fails && (
            <p className="dv-tr-route dw-tr-fails">
              <LifeBuoy size={12} aria-hidden="true" /> If it fails, it {fails}.
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function CastBoard({ cast }) {
  const groups = [
    ["agents", "AI agents", Bot],
    ["people", "People", UserRound],
    ["partners", "Partners", Handshake],
    ["customers", "Customers", Building2],
  ].filter(([k]) => cast?.[k]?.length);
  if (!groups.length) return null;
  return (
    <div className="dv-tr-cast" aria-label="Who takes part">
      {groups.map(([k, label, Icon]) => (
        <div key={k}>
          <h4>
            <Icon size={12} aria-hidden="true" /> {label}
          </h4>
          <div className="dv-cast" data-raw>
            {cast[k].map((p) => (
              <span key={p.name} className={`dv-cast-chip is-${k === "agents" ? "agent" : k === "people" ? "person" : k === "partners" ? "partner" : "customer"}`} title={[p.title ?? p.role, p.org].filter(Boolean).join(" · ")}>
                {p.name}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** "Test run": the simulated timeline, step by step, and the problems found. */
export function TestRun({ draft, guests = [], onShowStep = null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [run, setRun] = useState(null);
  const [open, setOpen] = useState(() => new Set());
  const [recordId, setRecordId] = useState(null);
  const [guestId, setGuestId] = useState("");
  const recordSource = draft.subject?.type === "record" ? draft.subject.source : draft.trigger?.type === "record" ? draft.trigger.record?.source : null;
  async function start() {
    setBusy(true);
    setError(null);
    try {
      const out = normalise(await designerApi.testRun(draft, { recordId, guestId: guestId || null }));
      setRun(out);
      setOpen(new Set(out.steps.filter((s) => s.status === "problem").map((s) => s.key)));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  const toggle = (key) => setOpen((o) => (o.has(key) ? new Set([...o].filter((k) => k !== key)) : new Set([...o, key])));
  const s = run?.summary ?? {};
  const counts = { error: 0, warn: 0, info: 0 };
  for (const p of run?.problems ?? []) counts[p.severity] = (counts[p.severity] ?? 0) + 1;
  const clockMin = /^(\d{1,2}):(\d{2})$/.exec(run?.startClock ?? "");
  const startMin = clockMin ? Number(clockMin[1]) * 60 + Number(clockMin[2]) : null;
  const days = startMin != null && Number(run?.minutes) > 0 ? Math.floor((startMin + Number(run.minutes)) / 1440) : 0;
  return (
    <div className="dv-testrun" data-raw>
      <div className="dp-actions">
        {recordSource && <RecordPicker source={recordSource} value={recordId} onChange={setRecordId} emptyLabel="The first record that matches" aria-label="Record to test with" />}
        {draft.subject?.type === "guest" && (
          <select value={guestId} onChange={(e) => setGuestId(e.target.value)} aria-label="Customer to test with">
            <option value="">A customer staying today</option>
            {guests.map((g) => (
              <option key={g.id} value={g.id}>
                {g.booking?.roomNumber ? `Room ${g.booking.roomNumber}` : "Arriving"} · {g.fullName}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn-primary" disabled={busy || !draft.steps?.length} onClick={start}>
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <FlaskConical size={14} aria-hidden="true" />} {busy ? "Testing…" : run ? "Test again" : "Run a test"}
        </button>
        <small>A safe simulation: nothing is sent, nobody is called and nothing is written. The unsaved changes are tested too.</small>
      </div>
      {error && <Unavailable error={error} title="The test run is not available on this server yet. Rehearse on live data meanwhile." />}
      {run && !run.ok && (
        <div className="dv-calm" role="status">
          <CircleAlert size={18} aria-hidden="true" />
          <span>
            <strong>The process can't run yet.</strong>
            Fix {run.problems.length === 1 ? "this" : `these ${run.problems.length} problems`} first, then test again.
          </span>
        </div>
      )}
      {run && run.ok && (
        <>
          <div className="dv-tr-head">
            <span>
              Simulated from <strong>{run.startClock ?? "now"}</strong> to <strong>{run.endClock ?? "the end"}</strong>
              {days > 0 ? ` ${days === 1 ? "the next day" : `${days} days later`}` : ""}
            </span>
            {run.end && (
              <span className={`dv-tr-end${run.end.status === "needs_attention" ? " is-attention" : ""}`} data-raw>
                <CircleCheck size={13} aria-hidden="true" /> {run.end.status === "needs_attention" ? "Hands over to a person" : "Completes"}
                {run.end.summary ? `: ${run.end.summary}` : ""}
              </span>
            )}
            {run.ai && (
              <span>
                <Sparkles size={12} aria-hidden="true" /> Replies and answers made up by the AI
              </span>
            )}
          </div>
          <div className="dp-kpis">
            <div className="dp-kpi">
              <span>End to end</span>
              <b>{span(run.minutes)}</b>
              <small>
                {s.steps ?? run.steps.length} steps{s.branches ? ` · ${s.branches} side by side` : ""}
              </small>
            </div>
            <div className="dp-kpi">
              <span>Would reach</span>
              <b>{(s.messages ?? 0) + (s.calls ?? 0)}</b>
              <small>
                {s.calls ?? 0} {s.calls === 1 ? "call" : "calls"} · {s.messages ?? 0} {s.messages === 1 ? "message" : "messages"}
              </small>
            </div>
            <div className="dp-kpi">
              <span>Would write</span>
              <b>{s.writes ?? 0}</b>
              <small>Dynamics 365 records</small>
            </div>
            <div className="dp-kpi">
              <span>People decide</span>
              <b>{s.approvals ?? 0}</b>
              <small>
                {s.waits ?? 0} {s.waits === 1 ? "wait" : "waits"} · {s.escalations ?? 0} {s.escalations === 1 ? "escalation" : "escalations"}
              </small>
            </div>
            <div className={`dp-kpi${counts.error ? " is-warn" : " is-good"}`}>
              <span>Problems</span>
              <b>{counts.error + counts.warn}</b>
              <small>
                {counts.error} to fix · {counts.warn} to check{counts.info ? ` · ${counts.info} notes` : ""}
              </small>
            </div>
          </div>
          <CastBoard cast={run.cast} />
        </>
      )}
      {run && run.problems.length > 0 && (
        <ul className="dv-tr-problems" aria-label="Problems found">
          {run.problems.map((p, i) => {
            const sev = SEVERITY[p.severity] ?? SEVERITY.info;
            const Icon = sev.icon;
            return (
              <li key={`${p.message}-${i}`} className={`dv-tr-problem is-${p.severity}`}>
                <Icon size={14} aria-hidden="true" />
                <span data-raw>{p.message}</span>
                {p.step && onShowStep && (
                  <button type="button" className="link-button" onClick={() => onShowStep(p.step)}>
                    Go to step {p.n ?? ""}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {run && run.ok && (
        <ol className="dv-tr-timeline" aria-label="Timeline">
          {run.steps.map((item) => (
            <TimelineItem key={item.key} item={item} open={open.has(item.key)} onToggle={() => toggle(item.key)} startMin={startMin} steps={draft.steps ?? []} />
          ))}
        </ol>
      )}
    </div>
  );
}

function Trend({ days }) {
  if (!days?.length) return null;
  const max = Math.max(1, ...days.map((d) => d.runs ?? 0));
  return (
    <>
      <div className="dv-trend" role="img" aria-label={`Runs a day over the last ${days.length} days`}>
        {days.map((d) => (
          <i key={d.day} className={d.runs ? "has-runs" : undefined} style={{ height: `${Math.max(3, ((d.runs ?? 0) / max) * 100)}%` }} title={`${d.day}: ${d.runs} ${d.runs === 1 ? "run" : "runs"}, ${d.completed} completed`} />
        ))}
      </div>
      <div className="dv-trend-axis">
        <span>{days[0].day}</span>
        <span>today</span>
      </div>
    </>
  );
}

const STATUS_WORD = { completed: "Completed", needs_attention: "Needs a person", rejected: "Declined", cancelled: "Cancelled", running: "Running" };

/** "Results": a saved process's runs over the last 30 days, with every process's figures beside it. */
export function Results({ draft }) {
  const [detail, setDetail] = useState(null);
  const [all, setAll] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [none, setNone] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNone(false);
    const [one, every] = await Promise.allSettled([draft.id ? designerApi.analytics(draft.id) : Promise.resolve(null), designerApi.analytics()]);
    // A server without the analytics yet: one calm note, nothing else.
    const missing = [one, every].find((x) => x.status === "rejected" && x.reason?.missing);
    if (missing) {
      setDetail(null);
      setAll(null);
      setError(missing.reason);
      setBusy(false);
      return;
    }
    if (one.status === "fulfilled") setDetail(one.value);
    else {
      setDetail(null);
      if (one.reason?.notFound) setNone(true);
      else setError(one.reason);
    }
    if (every.status === "fulfilled") setAll(every.value);
    else setError((e) => e ?? every.reason);
    setBusy(false);
  }, [draft.id]);
  useEffect(() => {
    load();
  }, [load]);
  const d = detail;
  const slowMax = Math.max(1, ...(d?.slowest ?? []).map((x) => x.avgMinutes ?? 0));
  const others = (all?.processes ?? []).filter((p) => p.runs > 0 || p.id === draft.id).slice(0, 8);
  return (
    <div className="dv-results" data-raw>
      <div className="dp-actions">
        <button type="button" className="btn-secondary" disabled={busy} onClick={load}>
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />} Refresh
        </button>
        <small>{draft.id ? "This process's missions over the last 30 days." : "Save the process to follow its own results; every process's figures are below."}</small>
      </div>
      {error && <Unavailable error={error} title="Results are not available on this server yet." />}
      {none && (
        <div className="dv-calm" role="status">
          <ChartColumn size={18} aria-hidden="true" />
          <span>
            <strong>No runs yet.</strong>
            Its results appear here once it has run: start it from the editor, or let its trigger start it.
          </span>
        </div>
      )}
      {d && (
        <>
          <div className="dp-kpis">
            <div className="dp-kpi">
              <span>Runs</span>
              <b>{d.runs}</b>
              <small>
                {d.completed} completed · {d.needsAttention} need a person{d.running ? ` · ${d.running} running` : ""}
              </small>
            </div>
            <div className={`dp-kpi${d.completionPct != null && d.completionPct < 70 ? " is-warn" : " is-good"}`}>
              <span>Completion</span>
              <b>{d.completionPct == null ? "–" : `${d.completionPct}%`}</b>
              <small>of the runs that ended</small>
            </div>
            <div className="dp-kpi">
              <span>Average time</span>
              <b>{d.avgMinutes == null ? "–" : span(d.avgMinutes)}</b>
              <small>{d.waiting?.peopleMinutes ? `${span(d.waiting.peopleMinutes)} waiting for people` : "start to finish"}</small>
            </div>
            <div className="dp-kpi is-good" title={d.basis}>
              <span>Hours returned</span>
              <b>{Math.round((d.hoursReturned ?? 0) * 10) / 10} h</b>
              <small>to your teams</small>
            </div>
            <div className="dp-kpi is-good" title={d.basis}>
              <span>Value</span>
              <b>{qar(d.valueQar)}</b>
              <small>{d.escalations ? `${d.escalations} time limits missed` : "staff time and outcomes"}</small>
            </div>
          </div>
          <div className="dv-res-grid">
            <div className="dv-res-card">
              <h4>
                <Clock3 size={12} aria-hidden="true" /> Slowest steps
              </h4>
              {d.slowest?.length ? (
                <ol className="dv-slow" data-raw>
                  {d.slowest.map((x) => (
                    <li key={x.stepId}>
                      <span title={x.title}>{x.title}</span>
                      <b>{span(x.avgMinutes)}</b>
                      <span className="dv-bar" aria-hidden="true">
                        <i style={{ width: `${(x.avgMinutes / slowMax) * 100}%` }} />
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="dz-muted">Each step's time shows once runs have finished.</p>
              )}
            </div>
            <div className="dv-res-card">
              <h4>
                <ChartColumn size={12} aria-hidden="true" /> Runs a day
              </h4>
              <Trend days={d.trend} />
              {d.recent?.length > 0 && (
                <ul className="dv-recent" aria-label="Recent runs">
                  {d.recent.slice(0, 5).map((r) => (
                    <li key={r.runId}>
                      <span className={`dv-status is-${r.status}`}>
                        {STATUS_WORD[r.status] ?? r.status}
                        {r.practice ? " · practice" : ""}
                      </span>
                      <time dateTime={r.startedAt}>{new Date(r.startedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</time>
                      <b>{r.minutes == null ? "running" : span(r.minutes)}</b>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
      {others.length > 0 && (
        <div className="dv-res-card">
          <h4>
            <ChartColumn size={12} aria-hidden="true" /> Every process, last {all.days ?? 30} days
          </h4>
          <div className="dv-res-scroll">
            <table className="dv-res-table">
              <thead>
                <tr>
                  <th scope="col">Process</th>
                  <th scope="col">Runs</th>
                  <th scope="col">Completion</th>
                  <th scope="col">Average</th>
                  <th scope="col">Hours</th>
                  <th scope="col">Value</th>
                </tr>
              </thead>
              <tbody data-raw>
                {others.map((p) => (
                  <tr key={p.id} className={p.id === draft.id ? "is-current" : undefined}>
                    <td title={p.name}>{p.name}</td>
                    <td>{p.runs}</td>
                    <td>{p.completionPct == null ? "–" : `${p.completionPct}%`}</td>
                    <td>{p.avgMinutes == null ? "–" : span(p.avgMinutes)}</td>
                    <td>{Math.round((p.hoursReturned ?? 0) * 10) / 10}</td>
                    <td>{qar(p.valueQar)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {(d?.basis ?? all?.basis) && <p className="dv-basis">{d?.basis ?? all?.basis}</p>}
    </div>
  );
}
