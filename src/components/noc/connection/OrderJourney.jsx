import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertOctagon, CalendarClock, CheckCircle2, Circle, CircleDot, ExternalLink, FileText, Inbox, Loader2, MessageSquareShare, Play, RefreshCw, RotateCcw, Search, SkipForward, SlidersHorizontal, Sparkles, StepForward, Timer, Workflow, X } from "lucide-react";
import { apiRequest, liveBus } from "../../../api.js";
import { can, useAccess } from "../../access/accessStore.js";
import { nocApi } from "../nocApi.js";
import { dateTime, num, pct, qar } from "../../qnbn/qnbnKit.jsx";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { HandToWorkforce } from "../workforce/HandToWorkforce.jsx";
import { useWorkforce } from "../workforce/useWorkforce.js";
import { FINAL } from "../workforce/workforceKit.jsx";
import { AgentTag, useAgentWork } from "../planning/agentWork.jsx";
import { lateSupplyText, pctText, useCalendar, useSla, useStageNames, weekText } from "../planning/processRules.js";
import { ClockMeter, dayDate, Drawer, Party, RiskBadge, useNocData, wdText } from "./connectionKit.jsx";
import "./connection.css";

const EVENTS = ["noc.orders.updated", "noc.connection.updated", "qnbn.updated", "settings.updated"];
const RISKS = [
  { id: "all", label: "All" },
  { id: "late", label: "Late" },
  { id: "at_risk", label: "At risk" },
  { id: "on_track", label: "On track" },
];
const GATE_ICON = { done: CheckCircle2, current: CircleDot, blocked: AlertOctagon, next: Circle, pending: Circle, skipped: SkipForward };
const GATE_TEXT = { done: "Done", current: "In progress", blocked: "Blocked", next: "Next", pending: "To come", skipped: "Not needed" };
const CHANNEL_TEXT = { a2a: "over A2A", email: "by email", log: "logged" };
const slackText = (r) => (r.lateDays > 0 ? `${wdText(r.lateDays)} late` : r.slackDays >= 0 ? `${r.slackDays} wd to spare` : `${Math.abs(r.slackDays)} wd behind`);

// ---------- the order intake (Admin › Processes › New orders): how new orders come in ----------
const INTAKE_EVENTS = ["intake.updated", "settings.updated", "resync"];
const WAY_TONE = { watching: "is-ok", open: "is-ok", paused: "is-warn", problem: "is-bad", off: "is-muted" };
const WAY_LABEL = { watching: "Watching", open: "Taking orders", paused: "Paused", problem: "Needs attention", off: "Off" };
const ORDER_TONE = { new: "is-muted", picked_up: "is-muted", started: "is-ai", waiting_approval: "is-warn", approved: "is-ok", rejected: "is-bad", completed: "is-ok", attention: "is-warn", cancelled: "is-muted", retrying: "is-warn", failed: "is-bad", skipped: "is-muted" };
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : "–");

/** Where the order intake stands (GET /api/order-intake), kept current; null until it is read. */
function useIntake() {
  const [data, setData] = useState(null);
  const reload = useCallback(() => apiRequest("/api/order-intake").then(setData, () => null), []);
  useEffect(() => {
    reload();
    let timer = null;
    const onEvent = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 600);
    };
    for (const t of INTAKE_EVENTS) liveBus.addEventListener(t, onEvent);
    const every = setInterval(() => document.visibilityState !== "hidden" && reload(), 60_000);
    return () => {
      for (const t of INTAKE_EVENTS) liveBus.removeEventListener(t, onEvent);
      clearTimeout(timer);
      clearInterval(every);
    };
  }, [reload]);
  return { data, setData, reload };
}

/** One way new orders come in: Dynamics 365 or the operators' BSS, and where it stands. */
function IntakeWay({ c }) {
  const watching = c.key === "d365" && c.state === "watching";
  return (
    <div className={`oj-way ${WAY_TONE[c.state] ?? ""}`}>
      <div className="oj-way-head">
        <i className="oj-way-dot" aria-hidden="true" />
        <strong>{c.label}</strong>
        <span className={`aur-badge ${WAY_TONE[c.state] ?? "is-muted"}`}>{WAY_LABEL[c.state] ?? c.state}</span>
      </div>
      <p className="oj-small">{watching ? `Reads ${c.text}` : c.text}</p>
      {watching && (
        <p className="oj-small aur-muted">
          Every {c.every} minutes · last look {clock(c.lastAt)} · next {clock(c.nextAt)}
          {c.lastMatched != null ? ` · ${c.lastMatched} matching now` : " · first look noting what is there"}
        </p>
      )}
      {c.key === "d365" && c.error && <p className="oj-small oj-late">Last look: {c.error}</p>}
      {c.key === "tmf" && c.lastAt && <p className="oj-small aur-muted">Last order taken {dateTime(c.lastAt)}</p>}
    </div>
  );
}

/**
 * Network planning › Orders › Order intake: how new orders come in (Dynamics 365, where QNBN's people place them, and the
 * operators' BSS through TMF622), the process each one runs once, today's orders and the ones that could not start.
 */
function IntakeStrip({ onNavigate, onOpenWorkflow, onOpenOrder }) {
  const { me } = useAccess();
  const { data, setData } = useIntake();
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  if (!data?.on) return null;
  const [d365, tmf] = data.channels;
  const canStart = can("missions.start");
  const t = data.today;
  const act = async (id, path, done) => {
    setBusy(id);
    setNote(null);
    try {
      const out = await apiRequest(path, { method: "POST" });
      if (out?.intake) setData(out.intake);
      setNote(done(out));
    } catch (e) {
      setNote({ tone: "is-bad", text: e.message });
    } finally {
      setBusy(null);
    }
  };
  const look = () =>
    act("look", "/api/order-intake/look", (out) => {
      if (out.paused) return { tone: "is-warn", text: out.paused };
      if (out.busy) return { tone: "is-warn", text: "Already looking: try again in a moment." };
      if (out.error) return { tone: "is-bad", text: `Dynamics 365 could not be read, so nothing started: ${out.error}` };
      if (out.baseline) return { tone: "is-ok", text: `First look: ${out.matched} orders already there were noted. Orders placed from now on start by themselves.` };
      const started = out.started.filter((s) => s.missionId).length;
      const failed = out.started.filter((s) => s.error).length;
      if (failed) return { tone: "is-warn", text: `${started} started · ${failed} could not start yet (below).` };
      return { tone: "is-ok", text: started ? `${started} new ${started === 1 ? "order" : "orders"} started.` : `Nothing new (${out.matched} matching).` };
    });
  const startWaiting = () => act("waiting", "/api/order-intake/waiting/start", (out) => ({ tone: "is-ok", text: `${out.started.filter((s) => s.missionId).length} started${out.left ? ` · ${out.left} still waiting: start them again` : ""}.` }));
  const retry = (key) => act(`retry:${key}`, `/api/order-intake/orders/${encodeURIComponent(key)}/retry`, (out) => ({ tone: out.missionId ? "is-ok" : "is-warn", text: out.missionId ? `${out.orderId ?? out.key} started (${out.missionId}).` : `${out.key}: ${out.stateText}${out.reason ? `: ${out.reason}` : ""}` }));

  return (
    <section className="aur-card oj-intake" aria-label="Order intake">
      <header className="aur-card-head oj-intake-head">
        <Inbox size={16} aria-hidden="true" />
        <div className="cd-head-text">
          <h2>Order intake</h2>
          <span className="aur-card-sub">{data.process ? `Each new order runs “${data.process.name}” once` : "New orders and the process each one runs"} · nothing is ordered by the platform itself</span>
        </div>
        <div className="aur-actions">
          {canStart && d365.state === "watching" && (
            <button type="button" className="aur-btn is-ghost is-small" disabled={Boolean(busy)} onClick={look}>
              {busy === "look" ? <Loader2 size={13} className="cd-spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />} Look now
            </button>
          )}
          {data.process && can("designer.processes") && (
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("designer", `scenarios:${data.process.id}`)} title="Open the process in the Designer">
              <Workflow size={13} aria-hidden="true" /> The process
            </button>
          )}
          {me?.all && (
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("admin", "area:processes")} title="Admin › Processes › New orders">
              <SlidersHorizontal size={13} aria-hidden="true" /> New orders settings
            </button>
          )}
        </div>
      </header>
      <div className="aur-card-body oj-intake-body">
        <div className="oj-ways">
          <IntakeWay c={d365} />
          <IntakeWay c={tmf} />
        </div>
        {data.problem && <p className="oj-note is-warn">{data.problem}</p>}
        <ul className="oj-intake-today" aria-label="Today">
          <li>
            <b>{t.pickedUp}</b> picked up today
          </li>
          <li>
            <b>{t.started}</b> started
          </li>
          <li className={t.waitingApproval ? "is-warn" : ""}>
            <b>{t.waitingApproval}</b> waited for approval
          </li>
          <li className={t.completed ? "is-ok" : ""}>
            <b>{t.completed}</b> completed
          </li>
          <li className={t.rejected ? "is-bad" : ""}>
            <b>{t.rejected}</b> rejected
          </li>
          <li className={t.failed ? "is-bad" : ""}>
            <b>{t.failed}</b> could not start
          </li>
        </ul>
        {d365.waiting > 0 && (
          <p className="oj-intake-waiting">
            {d365.waiting} {d365.waiting === 1 ? "order was" : "orders were"} already in Dynamics 365 when it began watching: they start only when someone asks.
            {canStart && (
              <button type="button" className="aur-btn is-small" disabled={Boolean(busy)} onClick={startWaiting}>
                {busy === "waiting" ? <Loader2 size={13} className="cd-spin" aria-hidden="true" /> : <Play size={13} aria-hidden="true" />} Start them
              </button>
            )}
          </p>
        )}
        {data.failures.length > 0 && (
          <div className="oj-intake-list">
            <h3>Could not start</h3>
            <ul>
              {data.failures.map((f) => (
                <li key={f.key} className={f.state === "failed" ? "is-bad" : "is-warn"}>
                  <span className="aur-mono">{f.key}</span>
                  <span className="oj-intake-what">
                    <strong>{f.clientName ?? f.title ?? "New order"}</strong>
                    <small>
                      {f.reason} · from {f.from} · {f.tries} {f.tries === 1 ? "try" : "tries"}
                      {f.state === "retrying" && f.retryAt ? ` · next try ${clock(f.retryAt)}` : f.state === "failed" ? " · left for a person" : ""}
                    </small>
                  </span>
                  <span className="oj-intake-acts">
                    {f.link && (
                      <a className="aur-btn is-ghost is-small" href={f.link} target="_blank" rel="noreferrer">
                        <ExternalLink size={13} aria-hidden="true" /> Dynamics 365
                      </a>
                    )}
                    {canStart && (
                      <button type="button" className="aur-btn is-small" disabled={Boolean(busy)} onClick={() => retry(f.key)}>
                        {busy === `retry:${f.key}` ? <Loader2 size={13} className="cd-spin" aria-hidden="true" /> : <RotateCcw size={13} aria-hidden="true" />} Try again
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.recent.length > 0 && (
          <div className="oj-intake-list">
            <h3>Latest new orders</h3>
            <ul>
              {data.recent.map((o) => (
                <li key={o.key}>
                  <span className="aur-mono">{o.orderId ?? o.key}</span>
                  <span className="oj-intake-what">
                    <strong>{o.clientName ?? "New order"}</strong>
                    <small>
                      {o.title ? `${o.title} · ` : ""}from {o.from} · {dateTime(o.at)}
                      {o.writeBack?.ok === false && o.writeBack.error ? ` · Dynamics 365 not updated: ${o.writeBack.error}` : ""}
                    </small>
                  </span>
                  <span className={`aur-badge ${ORDER_TONE[o.state] ?? "is-muted"}`}>{o.stateText}</span>
                  <span className="oj-intake-acts">
                    {o.orderId && (
                      <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenOrder?.(o.orderId)}>
                        Journey
                      </button>
                    )}
                    {o.missionId && (
                      <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenWorkflow?.(o.missionId)}>
                        <Sparkles size={13} aria-hidden="true" /> Mission
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="oj-small aur-muted">{data.writeBack.text}</p>
        {note && (
          <p className={`oj-note ${note.tone}`} role="status">
            {note.text}
          </p>
        )}
      </div>
    </section>
  );
}

function Kpi({ label, value, note, tone = "" }) {
  return (
    <div className={`aur-kpi ${tone}`}>
      <span className="aur-kpi-label">{label}</span>
      <span className="aur-kpi-value">{value}</span>
      {note && <span className="aur-kpi-note">{note}</span>}
    </div>
  );
}

function Pipeline({ gates, orders, gate, onGate, onOpen }) {
  return (
    <div className="oj-pipeline" role="list" aria-label="Open orders by gate">
      {gates.map((g) => {
        const mine = orders.filter((o) => o.gate === g.key);
        const late = mine.filter((o) => o.risk === "late").length;
        const risk = mine.filter((o) => o.risk === "at_risk").length;
        return (
          <div key={g.key} role="listitem" className={`oj-col${gate === g.key ? " is-on" : ""}${mine.length ? "" : " is-empty"}`}>
            <button type="button" className="oj-col-head" aria-pressed={gate === g.key} onClick={() => onGate(gate === g.key ? null : g.key)} title={`Show the orders at ${g.label}`}>
              <span>{g.label}</span>
              <b>{mine.length}</b>
            </button>
            {(late > 0 || risk > 0) && (
              <span className="oj-col-risk">
                {late > 0 && <i className="is-bad">{late} late</i>}
                {risk > 0 && <i className="is-warn">{risk} at risk</i>}
              </span>
            )}
            <ul className="oj-cards">
              {mine.slice(0, 4).map((o) => (
                <li key={o.id}>
                  <button type="button" className={`oj-card is-${o.risk}`} onClick={() => onOpen(o.id)} aria-label={`${o.id} ${o.title}: ${o.riskText}`}>
                    <span className="oj-card-top">
                      <span className="aur-mono">{o.id}</span>
                      <span className="oj-dot" aria-hidden="true" />
                    </span>
                    <strong>{o.clientShort}</strong>
                    <small>{o.title}</small>
                  </button>
                </li>
              ))}
              {mine.length > 4 && (
                <li>
                  <button type="button" className="oj-more" onClick={() => onGate(g.key)}>
                    +{mine.length - 4} more
                  </button>
                </li>
              )}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function OrdersTable({ rows, onOpen, openId, work = null }) {
  const stageName = useStageNames();
  if (!rows.length) return <div className="aur-empty">No open order matches.</div>;
  return (
    <div className="oj-table-wrap">
      <table className="aur-table oj-table">
        <thead>
          <tr>
            <th scope="col">Order</th>
            <th scope="col">Gate</th>
            <th scope="col">Supply clock</th>
            <th scope="col">Committed</th>
            <th scope="col">Predicted</th>
            <th scope="col">Risk</th>
            <th scope="col">Blocker</th>
            <th scope="col">Next move</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={r.id === openId ? "is-selected" : ""}>
              <td>
                <button type="button" className="oj-link" onClick={() => onOpen(r.id)}>
                  <span className="aur-mono">{r.id}</span>
                  <strong>{r.clientShort}</strong>
                </button>
                <small className="oj-sub" title={r.title}>
                  {r.title}
                </small>
                {r.intake ? (
                  <small className="oj-sub oj-intake-tag" title={`Came in from ${r.intake.from}`}>
                    <Inbox size={11} aria-hidden="true" /> {r.intake.from} · {r.intake.stateText}
                  </small>
                ) : null}
                {work?.get(r.id) ? (
                  <span className="oj-ai-tag">
                    <AgentTag mission={work.get(r.id)} />
                  </span>
                ) : null}
              </td>
              <td>
                <span className="oj-stage">{stageName(r.stage)}</span>
                <small className="oj-sub">{r.rfsBuilding ? "Ready-for-service building" : "With civil works"}</small>
              </td>
              <td className="oj-clock-cell">
                <ClockMeter clock={r.clock} compact risk={r.risk} />
                <small className="oj-sub">{r.clock.label}</small>
              </td>
              <td className="oj-date">{dayDate(r.committedAt)}</td>
              <td className="oj-date">
                {dayDate(r.predictedAt)}
                <small className={`oj-sub${r.lateDays > 0 ? " oj-late" : ""}`}>{slackText(r)}</small>
              </td>
              <td>
                <RiskBadge risk={r.risk} text={r.riskText} />
                {r.freeDaysOwed > 0 && <small className="oj-sub oj-late">{r.freeDaysOwed} free days · {qar(r.freeDaysValueQar, true)}</small>}
              </td>
              <td>
                {r.blockers.length ? (
                  <>
                    <span className="oj-blocker">{r.blockers[0].title}</span>
                    <small className="oj-sub">
                      {r.blockers[0].party}
                      {r.blockers[0].chased ? " · chased" : ""}
                      {r.blockers.length > 1 ? ` · +${r.blockers.length - 1}` : ""}
                    </small>
                  </>
                ) : (
                  <span className="aur-muted">–</span>
                )}
              </td>
              <td>
                <Party who={r.nextOwner} compact />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Gates({ j, renderAcceptance }) {
  return (
    <ol className="oj-gates">
      {j.gates.map((g) => {
        const Icon = GATE_ICON[g.status] ?? Circle;
        const showTest = g.key === "otdr" && renderAcceptance && ["current", "blocked"].includes(g.status);
        return (
          <li key={g.key} className={`oj-gate is-${g.status}`}>
            <div className="oj-gate-head">
              <Icon size={16} aria-hidden="true" />
              <strong>{g.label}</strong>
              <span className="oj-gate-status">{GATE_TEXT[g.status] ?? g.status}</span>
              <span className="oj-gate-date">{g.status === "done" ? (g.startedAt ? `from ${dayDate(g.startedAt)}` : "") : g.predictedAt ? `predicted ${dayDate(g.predictedAt)}` : g.plannedAt ? `planned ${dayDate(g.plannedAt)}` : ""}</span>
            </div>
            {g.status !== "skipped" && (
              <>
                <p className="oj-gate-owner">
                  <Party who={g.owner} compact />
                </p>
                <ul className="oj-checks">
                  {g.checklist.map((c) => (
                    <li key={c.label} className={c.done ? "is-done" : ""}>
                      {c.done ? <CheckCircle2 size={12} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />} {c.label}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {showTest && <div className="oj-acceptance">{renderAcceptance(j)}</div>}
          </li>
        );
      })}
    </ol>
  );
}

function Blockers({ j, busy, onChase }) {
  if (!j.blockers.length) return <p className="aur-muted oj-small">Nothing blocks this order now: {j.nextOwner.why}.</p>;
  return (
    <ul className="oj-blockers">
      {j.blockers.map((b) => (
        <li key={b.key}>
          <div className="oj-blocker-head">
            <AlertOctagon size={15} aria-hidden="true" />
            <strong>{b.title}</strong>
            {b.delayDays > 0 ? <span className="aur-badge is-warn">+{wdText(b.delayDays)}</span> : <span className="aur-badge is-muted">inside the usual time</span>}
          </div>
          <p className="oj-small">{b.detail}</p>
          <p className="oj-small aur-muted">
            Since {dayDate(b.since)} · {b.chaser.name} ({b.chaser.role}) chases {b.party.name} {CHANNEL_TEXT[b.channel] ?? ""}
          </p>
          {b.chased && (
            <p className={`oj-chased is-${b.chased.status}`}>
              <MessageSquareShare size={13} aria-hidden="true" /> Chased {dateTime(b.chased.at)}
              {b.chased.by ? ` by ${b.chased.by}` : ""}: {b.chased.status}
              {b.chased.reply ? <q>{b.chased.reply}</q> : b.chased.detail ? ` · ${b.chased.detail}` : ""}
            </p>
          )}
          <button type="button" className="aur-btn is-small" disabled={Boolean(busy)} onClick={() => onChase(b.key)}>
            {busy === `chase:${b.key}` ? <Loader2 size={13} className="cd-spin" aria-hidden="true" /> : <MessageSquareShare size={13} aria-hidden="true" />}
            {b.chased ? "Chase again" : `Chase ${b.party.name}`}
          </button>
        </li>
      ))}
    </ul>
  );
}

function OrderAgents({ j, onOpenWorkflow }) {
  const { missions, reload } = useWorkforce({ kind: "order", id: j.id, limit: 4 });
  const open = j.status === "open";
  const needs = open && (j.risk !== "on_track" || j.blockers.length > 0);
  if (!needs && !missions.length) return null;
  const latest = missions[0] ?? null;
  const running = (m) => !FINAL.has(m.status) && m.status !== "needs_attention";
  const delivering = missions.some((m) => m.context?.playbook === "planning.deliver" && running(m));
  // Reem's delivery mission from the connection designer runs, but the order slips: the agents can take on its blockers too.
  const more = needs && latest && running(latest) && !delivering;
  return (
    <section className="oj-section oj-ai" aria-label="The AI workforce on this order">
      <WorkforcePanel
        compact
        title={needs ? "Let the agents deliver it" : "The AI workforce on this order"}
        context={{ kind: "order", id: j.id, label: `Delivery of ${j.id} (${j.clientShort ?? j.clientName})` }}
        playbook={needs ? { id: "planning.deliver", args: { order: j.id }, label: "Let the agents deliver it" } : null}
        onOpenWorkflow={onOpenWorkflow}
      />
      {more ? (
        <div className="oj-ai-more">
          <p className="oj-small aur-muted">
            Reem's delivery mission is running and the order is {j.risk === "late" ? "late" : "at risk"}: hand its blockers, the SLA risk and the client's update to the agents as well.
          </p>
          <HandToWorkforce compact playbook="planning.deliver" args={{ order: j.id }} label="Let the agents deliver it" onStarted={reload} onOpenWorkflow={onOpenWorkflow} />
        </div>
      ) : null}
    </section>
  );
}

function JourneyDrawer({ id, onClose, renderAcceptance, onNavigate, onOpenWorkflow }) {
  const { data: j, error, setData } = useNocData(`orders/${encodeURIComponent(id)}/journey`, { events: EVENTS, throttleMs: 4000 });
  const stageName = useStageNames();
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);

  const chase = async (blocker) => {
    setBusy(`chase:${blocker}`);
    setNote(null);
    try {
      const out = await nocApi.post(`orders/${encodeURIComponent(id)}/chase`, { blocker });
      setData(out.journey);
      const c = out.chase;
      setNote({ tone: c.status === "answered" || c.status === "sent" ? "is-ok" : "is-warn", text: `${c.agent} → ${c.to} (${CHANNEL_TEXT[c.channel] ?? c.channel}): ${c.status}. ${c.reply ?? c.detail ?? ""}` });
    } catch (e) {
      setNote({ tone: "is-bad", text: e.message });
    } finally {
      setBusy(null);
    }
  };
  const advance = async () => {
    setBusy("advance");
    setNote(null);
    try {
      const out = await nocApi.post(`orders/${encodeURIComponent(id)}/advance`, {});
      setData(out);
      setNote({ tone: "is-ok", text: out.status === "completed" ? `${out.id} is ready for service.` : `${out.id} moved to ${stageName(out.stage)}.` });
    } catch (e) {
      setNote({ tone: "is-bad", text: e.message });
    } finally {
      setBusy(null);
    }
  };
  const next = j && j.status === "open" ? (j.flow[j.stageIndex + 1] ?? "ready for service") : null;

  return (
    <Drawer label={`Order ${id}`} onClose={onClose} className="oj-journey">
      <header className="oj-drawer-head">
        <div>
          <span className="aur-eyebrow">
            <Workflow size={13} aria-hidden="true" /> Order journey · {id}
          </span>
          <h2>{j?.title ?? id}</h2>
          {j && (
            <p className="aur-muted oj-small">
              {j.clientName} · {j.connections} × {j.productName} · {j.aEndName} → {j.bEndName}
            </p>
          )}
        </div>
        <button type="button" className="aur-btn is-ghost is-small oj-close" onClick={onClose} aria-label="Close the order">
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      {!j && !error && <div className="aur-empty aur-scan">Reading the order's records…</div>}
      {error && !j && <div className="aur-empty">The order could not be read: {error}</div>}
      {j && (
        <div className="oj-drawer-body">
          <div className={`oj-verdict is-${j.risk}`}>
            <RiskBadge risk={j.risk} text={j.riskText} />
            <strong>{j.riskText}</strong>
            <ClockMeter clock={j.clock} risk={j.risk} />
          </div>
          <dl className="oj-facts">
            <div>
              <dt>Stage</dt>
              <dd>{stageName(j.stage)}</dd>
            </div>
            <div>
              <dt>{j.clock.label}</dt>
              <dd>{dayDate(j.committedAt)}</dd>
            </div>
            <div>
              <dt>Predicted ready</dt>
              <dd>{dayDate(j.predictedAt)}</dd>
            </div>
            <div>
              <dt>Free days owed</dt>
              <dd className={j.freeDaysOwed ? "oj-late" : ""}>{j.freeDaysOwed ? `${j.freeDaysOwed} days · ${qar(j.freeDaysValueQar)}` : "None"}</dd>
            </div>
            <div>
              <dt>Monthly</dt>
              <dd>{qar(j.mrc)}</dd>
            </div>
            <div>
              <dt>Next move</dt>
              <dd>
                <Party who={j.nextOwner} />
              </dd>
            </div>
          </dl>
          <div className="oj-actions">
            {next && (
              <button type="button" className="aur-btn" disabled={Boolean(busy)} onClick={advance}>
                {busy === "advance" ? <Loader2 size={15} className="cd-spin" aria-hidden="true" /> : <StepForward size={15} aria-hidden="true" />} Advance to {stageName(next)}
              </button>
            )}
            {j.design && (
              <a className="aur-btn is-ghost" href={nocApi.href(`connection/${j.design.id}/quote`)} target="_blank" rel="noreferrer">
                <FileText size={15} aria-hidden="true" /> Proposal {j.design.id}
              </a>
            )}
            {j.design?.missionId && (
              <button type="button" className="aur-btn is-ghost" onClick={() => onOpenWorkflow?.(j.design.missionId)}>
                <Sparkles size={15} aria-hidden="true" /> Delivery mission
              </button>
            )}
            {j.route?.length > 0 && (
              <button type="button" className="aur-btn is-ghost" onClick={() => onNavigate?.("network", `segment:${j.route[0]}`)}>
                <Workflow size={15} aria-hidden="true" /> Route in Live Operations
              </button>
            )}
          </div>
          {note && (
            <p className={`oj-note ${note.tone}`} role="status">
              {note.text}
            </p>
          )}
          {j.intake && (
            <p className={`oj-intake-line ${ORDER_TONE[j.intake.state] ?? ""}`}>
              <Inbox size={14} aria-hidden="true" />
              <span>
                Came in from {j.intake.from}
                {j.intake.reference ? ` as ${j.intake.reference}` : ""} · {j.intake.process ? `${j.intake.process}: ` : ""}
                <b>{j.intake.stateText}</b>
                {j.intake.reason ? ` (${j.intake.reason})` : ""}
              </span>
              {j.intake.missionId && (
                <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenWorkflow?.(j.intake.missionId)}>
                  <Sparkles size={13} aria-hidden="true" /> Its mission
                </button>
              )}
              {j.intake.link && (
                <a className="aur-btn is-ghost is-small" href={j.intake.link} target="_blank" rel="noreferrer">
                  <ExternalLink size={13} aria-hidden="true" /> In Dynamics 365
                </a>
              )}
            </p>
          )}
          <OrderAgents j={j} onOpenWorkflow={onOpenWorkflow} />
          <section className="oj-section" aria-label="Blockers">
            <h3>
              <AlertOctagon size={14} aria-hidden="true" /> What blocks it
            </h3>
            <Blockers j={j} busy={busy} onChase={chase} />
            {j.risks?.length > 0 && (
              <ul className="oj-works">
                {j.risks.map((w) => (
                  <li key={w.id}>
                    Third-party works {w.id}: {w.holder} on {w.segment} at {w.km} km (risk {pct(w.risk, 0)})
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="oj-section" aria-label="Gates">
            <h3>
              <CheckCircle2 size={14} aria-hidden="true" /> Gates
            </h3>
            <Gates j={j} renderAcceptance={renderAcceptance} />
          </section>
          <section className="oj-section" aria-label="Timeline">
            <h3>
              <CalendarClock size={14} aria-hidden="true" /> Timeline
            </h3>
            <ul className="aur-timeline oj-timeline">
              {j.timeline.map((t, i) => (
                <li key={`${t.at}-${i}`} className={`is-${t.tone}`}>
                  <span className="oj-tl-at">{dateTime(t.at)}</span>
                  <strong>{t.label}</strong>
                  {t.detail && <small>{t.detail}</small>}
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </Drawer>
  );
}

/**
 * Network planning › Order journey: how new orders come in (the order intake), then every open order against R5 — a
 * pipeline by gate and a table with the supply clock (QNBN's working days), the predicted date, the risk and free days
 * owed, the blocker and the next move; a drawer per order with where it came from, its gates, blockers to chase, the
 * acceptance test at the OTDR gate and its timeline. The rules it quotes are Admin › Processes'.
 */
export default function OrderJourney({ onNavigate, onOpenWorkflow, renderAcceptance }) {
  const { data, error } = useNocData("orders/journey", { events: EVENTS, throttleMs: 5000, every: 60_000 });
  const work = useAgentWork("order");
  const sla = useSla();
  const calendar = useCalendar();
  const stageName = useStageNames();
  const [risk, setRisk] = useState("all");
  const [gate, setGate] = useState(null);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState(null);

  const rows = useMemo(() => {
    if (!data) return [];
    const t = q.trim().toLowerCase();
    return data.orders.filter((o) => (risk === "all" || o.risk === risk) && (!gate || o.gate === gate) && (!t || `${o.id} ${o.title} ${o.clientShort} ${o.clientName} ${o.product} ${o.stage} ${stageName(o.stage)}`.toLowerCase().includes(t)));
  }, [data, risk, gate, q, stageName]);

  if (error && !data) return <div className="aur-empty">The order journey could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Reading every open order against R5…</div>;
  const k = data.kpis;
  const gateLabel = data.gates.find((g) => g.key === gate)?.label;

  return (
    <div className="aur-page oj-root">
      <header className="aur-hero oj-hero">
        <div>
          <div className="aur-eyebrow">
            <Timer size={14} aria-hidden="true" /> Network planning · Order journey · R5
          </div>
          <h1>
            Every open order <span className="aur-gradient-text">against R5</span>
          </h1>
          <p>
            {k.open} orders in flight: {k.late} late, {k.atRisk} at risk, {k.onTrack} on track · {k.blocked} waiting on someone · {k.freeDaysOwed ? `${num(k.freeDaysOwed)} free days owed (about ${qar(k.freeDaysValueQar, true)})` : "no free days owed"}. R5: {pctText(sla.r5Target)} of connections to a ready-for-service building within {sla.r5Days} working days ({weekText(calendar.workingDays)}); late supply earns the client {lateSupplyText(sla)} free days.
          </p>
        </div>
        <div className="aur-actions">
          <button type="button" className="aur-btn is-ghost" onClick={() => onNavigate?.("planning", "design")}>
            <Workflow size={15} aria-hidden="true" /> Connection designer
          </button>
          <button type="button" className="aur-btn" onClick={() => onNavigate?.("orchestrator")}>
            <Sparkles size={15} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
        </div>
      </header>

      <IntakeStrip onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} onOpenOrder={setOpenId} />

      <section className="aur-kpis" aria-label="Orders at a glance">
        <Kpi label="Open orders" value={num(k.open)} note={`${k.blocked} blocked · ${k.byGate.feasibility} in feasibility`} />
        <Kpi label="On track" value={num(k.onTrack)} note="predicted before the committed date" tone="is-ok" />
        <Kpi label="At risk" value={num(k.atRisk)} note="a blocker, or under half a day to spare" tone={k.atRisk ? "is-warn" : ""} />
        <Kpi label="Late" value={num(k.late)} note={`${num(k.freeDaysOwed)} free days · ${qar(k.freeDaysValueQar, true)}`} tone={k.late ? "is-bad" : "is-ok"} />
        <Kpi label="R5 projected" value={pct(k.r5.projected)} note={`${k.r5.onTime} of ${k.r5.orders} ready-for-service orders on time · target ${pct(k.r5.target, 0)}`} tone={k.r5.projected === null ? "" : k.r5.projected >= k.r5.target ? "is-ok" : "is-bad"} />
        {k.qos && <Kpi label="R5 this quarter" value={pct(k.qos.value)} note={`${k.qos.orders} supplied · ${k.qos.late} late`} tone={k.qos.value === null ? "" : k.qos.value >= k.qos.target ? "is-ok" : "is-bad"} />}
      </section>

      <section className="aur-card oj-board" aria-label="Pipeline by gate">
        <header className="aur-card-head">
          <Workflow size={16} aria-hidden="true" />
          <div className="cd-head-text">
            <h2>Pipeline by gate</h2>
            <span className="aur-card-sub">Feasibility to billing · the records' stages · click a gate to filter</span>
          </div>
        </header>
        <div className="aur-card-body">
          <Pipeline gates={data.gates} orders={data.orders} gate={gate} onGate={setGate} onOpen={setOpenId} />
        </div>
      </section>

      <section className="aur-card oj-list" aria-label="Orders">
        <header className="aur-card-head oj-list-head">
          <Timer size={16} aria-hidden="true" />
          <div className="cd-head-text">
            <h2>Orders and their clocks</h2>
            <span className="aur-card-sub">
              {rows.length} of {data.orders.length}
              {gateLabel ? ` · at ${gateLabel}` : ""} · the most urgent first
            </span>
          </div>
          <div className="aur-actions oj-filters">
            <div className="aur-tabs" role="tablist" aria-label="Risk">
              {RISKS.map((r) => (
                <button key={r.id} type="button" role="tab" aria-selected={risk === r.id} onClick={() => setRisk(r.id)}>
                  {r.label}
                </button>
              ))}
            </div>
            {gate && (
              <button type="button" className="aur-btn is-ghost is-small" onClick={() => setGate(null)} aria-label={`Clear the gate filter (${gateLabel})`}>
                {gateLabel} <X size={13} aria-hidden="true" />
              </button>
            )}
            <label className="oj-search">
              <Search size={14} aria-hidden="true" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Order, client, site…" aria-label="Search the orders" />
            </label>
          </div>
        </header>
        <div className="aur-card-body">
          <OrdersTable rows={rows} onOpen={setOpenId} openId={openId} work={work} />
        </div>
      </section>

      {openId && <JourneyDrawer key={openId} id={openId} onClose={() => setOpenId(null)} renderAcceptance={renderAcceptance} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
    </div>
  );
}
