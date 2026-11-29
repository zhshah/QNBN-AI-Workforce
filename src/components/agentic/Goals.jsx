import { useCallback, useMemo, useState } from "react";
import { ArrowLeftRight, Bot, Crosshair, Flag, Pause, Play, Plus, Rocket, Sparkles, Trash2, X } from "lucide-react";
import { api } from "../../api.js";
import { AgentOrb, ago, fmtValue, Lead, Note, openThread, plural, Ring, Spark, useAgentic } from "./agenticKit.jsx";
import "./agentic.css";

const STATUS = { on_track: ["On track", "is-ok"], at_risk: ["At risk", "is-warn"], off_track: ["Off track", "is-bad"] };
const IV_STATUS = { proposed: ["Proposed", "is-info"], launched: ["Running", "is-ai"], planning: ["With the Orchestrator", "is-info"], done: ["Done", "is-ok"], failed: ["Needs a person", "is-bad"], dismissed: ["Dismissed", "is-muted"] };
const STEP_WORD = { task: "Task", partner: "Partner agent", d365: "Dynamics 365", email: "Email", whatsapp: "WhatsApp", call: "Call", approval: "Approval", sms: "SMS" };
// What a goal is about, in each edition's words (any other edition: its own measures).
const GOAL_EXAMPLES = { telecom: "repair deadlines, orders at risk, service credits", hospitality: "occupancy tonight, equipment warnings, missions waiting for a person" };

function Goal({ g, busy, onAct }) {
  const [label, tone] = !g.enabled ? ["Paused", "is-muted"] : (STATUS[g.state?.status] ?? ["Measuring…", "is-muted"]);
  const [confirming, setConfirming] = useState(false);
  const values = g.history.map((h) => h.value);
  const share = g.unit === "share" || g.unit === "pct";
  const ringValue = g.unit === "share" ? g.state?.value ?? 0 : g.unit === "pct" ? (g.state?.value ?? 0) / 100 : null;
  return (
    <article className={`aur-card ag-goal is-${g.state?.status ?? "none"}${g.enabled ? "" : " is-paused"}${g.enabled && g.autonomy === "act" && g.state?.status !== "on_track" ? " aur-glow-border" : ""}`}>
      <div className="ag-goal-head">
        <AgentOrb agentKey={g.owner} name={g.ownerName} size={34} busy={g.autonomy === "act"} title={`Owner: ${g.ownerName}`} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3>{g.title}</h3>
          <p>
            {g.metricLabel} · {g.ownerName} · {g.horizon === "quarter" ? "this quarter" : g.horizon === "week" ? "this week" : g.horizon === "month" ? "this month" : "today"}
          </p>
        </div>
        <span className={`aur-badge ${tone}`}>{label}</span>
      </div>
      <div className="ag-goal-figure">
        <div>
          <div className="ag-goal-value">{fmtValue(g.unit, g.state?.value)}</div>
          <div className="aur-muted" style={{ fontSize: 12, marginTop: 4 }}>
            Target {g.direction === "min" ? "at least" : "at most"} {fmtValue(g.unit, g.target)}
          </div>
          {g.state?.forecast != null && <div className="aur-muted" style={{ fontSize: 12, marginTop: 4 }}>Heading to {fmtValue(g.unit, g.state.forecast)} in an hour</div>}
        </div>
        {share && ringValue != null ? <Ring value={ringValue} size={70} stroke={7} tone={g.state?.status === "on_track" ? "ok" : g.state?.status === "at_risk" ? "warn" : "bad"} label={fmtValue(g.unit, g.state?.value)} /> : <Spark values={values} target={g.target} width={150} height={44} tone={g.state?.status === "on_track" ? "ok" : g.state?.status === "at_risk" ? "warn" : "bad"} />}
      </div>
      {share && values.length > 1 && <Spark values={values} target={g.unit === "share" ? g.target : g.target} width={300} height={36} tone="ai" />}
      {g.state?.drivers?.length > 0 && (
        <div className="ag-stack" style={{ gap: 6 }}>
          <span className="ag-label">What drives it now</span>
          <ul className="ag-drivers">
            {g.state.drivers.slice(0, 3).map((d) => (
              <li key={d.id}>
                <b>{d.title}</b>
                <span>{d.detail}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="ag-goal-foot">
        <button type="button" className={`aur-badge ag-autonomy ${g.autonomy === "act" ? "is-ai" : ""}`} disabled={busy} onClick={() => onAct(() => api.updateGoal(g.id, { autonomy: g.autonomy === "act" ? "propose" : "act" }))} title={g.autonomy === "act" ? "Click: ask me before acting" : "Click: let the owner act on its own"}>
          {g.autonomy === "act" ? <Bot size={12} /> : <Sparkles size={12} />} {g.autonomy === "act" ? `${g.ownerName} acts on its own` : "Proposes · a person launches"}
          <ArrowLeftRight size={11} />
        </button>
        <span style={{ flex: 1 }} />
        {confirming ? (
          <span className="ag-confirm" role="group" aria-label="Delete this goal?">
            <span>Delete this goal?</span>
            <button type="button" className="aur-btn is-small is-danger" disabled={busy} onClick={() => onAct(() => api.deleteGoal(g.id))}>
              Delete
            </button>
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => setConfirming(false)}>
              Keep
            </button>
          </span>
        ) : (
          <>
            <button
              type="button"
              className="aur-btn is-ghost is-small"
              disabled={busy}
              onClick={() => onAct(() => api.updateGoal(g.id, { enabled: !g.enabled }))}
              title={g.enabled ? "Stop watching this goal: the agents no longer measure it or act to defend it, until you resume" : "Watch this goal again: measured every minute, defended by its owner"}
            >
              {g.enabled ? <Pause size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />} {g.enabled ? "Pause" : "Resume"}
            </button>
            <button type="button" className="aur-btn is-ghost is-small" disabled={busy} onClick={() => setConfirming(true)} title="Delete the goal and its history">
              <Trash2 size={13} aria-hidden="true" /> Delete
            </button>
          </>
        )}
      </div>
    </article>
  );
}

function Intervention({ i, busy, onAct, onNavigate, onOpenWorkflow }) {
  const [label, tone] = IV_STATUS[i.status] ?? [i.status, "is-muted"];
  return (
    <article className={`ag-iv is-${i.status}`}>
      <div className="ag-row">
        <AgentOrb agentKey={i.owner} name={i.ownerName} size={26} busy={i.status === "launched"} />
        <h4 className="grow">{i.title}</h4>
        <span className={`aur-badge ${tone}`}>{label}</span>
      </div>
      <p>{i.why}</p>
      {i.steps?.length > 0 && (
        <div className="ag-flow">
          {i.steps.map((s, k) => (
            <span key={k} className={s.type === "partner" ? "is-partner" : ""} title={s.title}>
              {STEP_WORD[s.type] ?? s.type}
              {s.partner ? ` · ${s.partner}` : ""}
            </span>
          ))}
        </div>
      )}
      <div className="aur-actions">
        <span className="aur-muted" style={{ fontSize: 11.5 }}>
          For “{i.goal}” · {ago(i.createdAt)}
          {i.by ? ` · ${i.by}` : ""}
          {i.result ? ` · ${i.result}` : ""}
        </span>
        <span style={{ flex: 1 }} />
        {i.status === "proposed" && i.runnable && (
          <button type="button" className="aur-btn is-small" disabled={busy} onClick={() => onAct(() => api.interventionAction(i.id, "launch"))}>
            <Rocket size={13} /> Launch
          </button>
        )}
        {i.status === "proposed" && (
          <button type="button" className="aur-btn is-ghost is-small" disabled={busy} onClick={() => onAct(async () => openThread((await api.interventionAction(i.id, "plan")).threadId, onNavigate))}>
            <Sparkles size={13} /> Plan with the Orchestrator
          </button>
        )}
        {i.status === "proposed" && (
          <button type="button" className="aur-btn is-ghost is-small" disabled={busy} onClick={() => onAct(() => api.interventionAction(i.id, "dismiss"))} aria-label="Dismiss">
            <X size={13} />
          </button>
        )}
        {i.missionId && (
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenWorkflow?.(i.missionId)}>
            Open the mission
          </button>
        )}
        {i.threadId && (
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => openThread(i.threadId, onNavigate)}>
            Open the plan
          </button>
        )}
      </div>
    </article>
  );
}

export default function Goals({ onNavigate, onOpenWorkflow }) {
  const load = useCallback(() => api.goals(), []);
  const { data, error, refresh } = useAgentic("goals", load, { every: 15_000 });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ metric: "", title: "", target: "", autonomy: "propose" });
  const [filter, setFilter] = useState("open");

  const act = async (work) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      await refresh();
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };
  const interventions = useMemo(() => (data?.interventions ?? []).filter((i) => (filter === "open" ? ["proposed", "launched", "planning", "failed"].includes(i.status) : true)), [data, filter]);

  if (error && !data) return <Note tone="bad">{error}</Note>;
  if (!data) return <div className="ag-thinking"><span className="aur-orb is-busy" /> Loading the goals…</div>;
  const metric = data.metrics.find((m) => m.key === (form.metric || data.metrics[0]?.key));
  const examples = GOAL_EXAMPLES[data.edition] ?? data.metrics.slice(0, 3).map((m) => m.label.toLowerCase()).join(", ");

  return (
    <div className="ag-page ag-embed">
      <Lead
        icon={Crosshair}
        title="Goals"
        use={`Targets on business measures (${examples}), watched every minute and defended before they are missed.`}
        actions={
          <button type="button" className="aur-btn is-small" onClick={() => setAdding((x) => !x)}>
            <Plus size={14} /> Set a goal
          </button>
        }
      >
        <span className="aur-badge is-ok">{data.stats.onTrack} on track</span>
        <span className="aur-badge is-warn">{data.stats.atRisk} at risk</span>
        <span className="aur-badge is-bad">{data.stats.offTrack} off track</span>
        <span className="aur-badge is-ai">
          {plural(data.stats.launched, "intervention")} launched · {data.stats.autonomous} on the agents' own
        </span>
        {data.halted && <span className="aur-badge is-bad">Autonomy paused: nothing is launched on its own</span>}
      </Lead>

      {problem && <Note tone="bad">{problem}</Note>}

      {adding && (
        <section className="aur-card">
          <header className="aur-card-head">
            <Flag size={17} />
            <h2>A new goal</h2>
          </header>
          <div className="aur-card-body ag-form">
            <div className="ag-form-row">
              <label className="ag-field" style={{ gridColumn: "span 2" }}>
                <span className="ag-label">Measure</span>
                <select className="ag-select" value={form.metric || metric?.key} onChange={(e) => setForm({ ...form, metric: e.target.value, target: "" })}>
                  {data.metrics.map((m) => (
                    <option key={m.key} value={m.key}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ag-field">
                <span className="ag-label">Target ({metric?.direction === "min" ? "at least" : "at most"})</span>
                <input className="ag-input" value={form.target} placeholder={String(metric?.target ?? "")} onChange={(e) => setForm({ ...form, target: e.target.value.replace(/[^\d.]/g, "") })} />
              </label>
              <label className="ag-field">
                <span className="ag-label">Autonomy</span>
                <select className="ag-select" value={form.autonomy} onChange={(e) => setForm({ ...form, autonomy: e.target.value })}>
                  <option value="propose">Propose, a person launches</option>
                  <option value="act">The owner acts on its own</option>
                </select>
              </label>
            </div>
            <input className="ag-input" placeholder={`Goal in your words (e.g. ${metric?.label})`} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={90} />
            <div className="aur-actions">
              <button type="button" className="aur-btn" disabled={busy} onClick={() => act(async () => {
                await api.addGoal({ metric: form.metric || metric.key, title: form.title, target: form.target === "" ? metric.target : Number(form.target), autonomy: form.autonomy });
                setAdding(false);
                setForm({ metric: "", title: "", target: "", autonomy: "propose" });
              })}>
                Set the goal
              </button>
              <button type="button" className="aur-btn is-ghost" onClick={() => setAdding(false)}>
                Cancel
              </button>
            </div>
          </div>
        </section>
      )}

      <div className="ag-goals">
        {data.goals.map((g) => (
          <Goal key={g.id} g={g} busy={busy} onAct={act} />
        ))}
      </div>

      <section className="aur-card">
        <header className="aur-card-head">
          <Rocket size={17} />
          <h2>Interventions</h2>
          <span className="aur-card-sub">What the owners propose or did to protect their goals</span>
          <div className="aur-actions">
            <div className="aur-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={filter === "open"} onClick={() => setFilter("open")}>
                Open
              </button>
              <button type="button" role="tab" aria-selected={filter === "all"} onClick={() => setFilter("all")}>
                All
              </button>
            </div>
          </div>
        </header>
        <div className="aur-card-body ag-stack">
          {interventions.length ? interventions.map((i) => <Intervention key={i.id} i={i} busy={busy} onAct={act} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />) : <div className="aur-empty">Nothing needs doing: every goal is on track.</div>}
        </div>
      </section>
    </div>
  );
}
