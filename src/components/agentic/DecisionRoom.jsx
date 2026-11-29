import { useCallback, useEffect, useMemo, useState } from "react";
import { Gavel, Lightbulb, MessagesSquare, Scale, ScrollText, Sparkles, Users } from "lucide-react";
import { api, useLive } from "../../api.js";
import { AgentOrb, ago, Note, openThread, qar, Ring, useAgentic } from "./agenticKit.jsx";
import DemoText from "../DemoText.jsx";
import { DEMO } from "../demoTexts.js";
import "./agentic.css";

const STAGES = [
  ["evidence", "Evidence"],
  ["options", "Options"],
  ["debate", "Debate"],
  ["ready", "Recommendation"],
  ["decided", "Decision"],
];
const EXAMPLES = {
  telecom: ["Cable LUS-WB-02 is cut at Lusail Expressway: how do we restore service, and in what order?", "Ooredoo wants 12 new 5G tower links before the National Day change freeze: accept the dates or negotiate?", "A dig permit runs 3 m from the MoI's protected route for two weeks: patrol, divert or ask Ashghal to stop?"],
  hospitality: ["Chiller 2 is degrading before a 400-guest gala tonight: repair now, run on standby or replace?", "A Platinum group wants 40 rooms at short notice during a sold-out week: walk guests, upgrade or decline?", "Kitchen cold room 3 is warming during breakfast: move the stock or call the contractor?"],
};

function stageIndex(s) {
  if (s.decision) return 4;
  if (s.status === "ready") return 3;
  return Math.max(0, STAGES.findIndex(([k]) => k === s.stage));
}

function Option({ o, recommended, chosen, onChoose, tally, total }) {
  const m = o.metrics;
  return (
    <button type="button" className={`ag-option${recommended ? " is-recommended aur-glow-border" : ""}`} aria-pressed={chosen} onClick={onChoose}>
      <div className="ag-option-head">
        <span className="ag-option-letter">{o.id}</span>
        <h4>{o.title}</h4>
      </div>
      {recommended && <span className="aur-badge is-ai" style={{ justifySelf: "start" }}>The panel recommends</span>}
      <p>{o.summary}</p>
      <div className="ag-metrics">
        <div className="ag-metric">
          <span>Back in</span>
          <b>{m.restoreHours} h</b>
        </div>
        <div className="ag-metric">
          <span>Direct cost</span>
          <b>{qar(m.costQar)}</b>
        </div>
        {m.creditsQar != null && (
          <div className="ag-metric">
            <span>Service credits</span>
            <b style={{ color: m.creditsQar ? "var(--warn)" : "var(--ok)" }}>{qar(m.creditsQar)}</b>
          </div>
        )}
        {m.slaBreaches != null && (
          <div className="ag-metric">
            <span>SLA breaches</span>
            <b style={{ color: m.slaBreaches ? "var(--bad)" : "var(--ok)" }}>{m.slaBreaches}</b>
          </div>
        )}
        <div className="ag-metric">
          <span>Risk</span>
          <div className={`aur-meter ${m.risk > 0.4 ? "is-bad" : m.risk > 0.2 ? "is-warn" : "is-ok"}`}>
            <span style={{ width: `${Math.round(m.risk * 100)}%` }} />
          </div>
        </div>
        <div className="ag-metric">
          <span>Panel weight</span>
          <div className="aur-meter">
            <span style={{ width: `${total ? Math.round(((tally ?? 0) / total) * 100) : 0}%` }} />
          </div>
        </div>
      </div>
      {o.actions?.length > 0 && (
        <ul className="ag-actions-list">
          {o.actions.slice(0, 5).map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
      {o.customerImpact && <span className="aur-muted" style={{ fontSize: 12 }}>{o.customerImpact}</span>}
    </button>
  );
}

function Session({ id, onNavigate }) {
  const [s, setS] = useState(null);
  const [error, setError] = useState(null);
  const [choice, setChoice] = useState(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [hours, setHours] = useState(null);
  const [whatIf, setWhatIf] = useState(null);
  const load = useCallback(() => api.decision(id).then(setS, (e) => setError(e.message)), [id]);
  useEffect(() => {
    setS(null);
    setChoice(null);
    setWhatIf(null);
    load();
  }, [id, load]);
  const live = s && ["convening", "deliberating"].includes(s.status);
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(load, 2500);
    return () => clearInterval(t);
  }, [live, load]);
  useLive("agentic.updated", useCallback((e) => e?.part === "decisions" && load(), [load]));
  const total = useMemo(() => Object.values(s?.tally ?? {}).reduce((a, b) => a + b, 0), [s]);

  if (error) return <Note tone="bad">{error}</Note>;
  if (!s) return <div className="ag-thinking"><span className="aur-orb is-busy" /> Opening the decision…</div>;
  const at = stageIndex(s);
  const picked = choice ?? s.decision?.option ?? s.recommendation?.option ?? null;
  const pickedOption = s.options.find((o) => o.id === picked);

  const decide = async () => {
    setBusy(true);
    setError(null);
    try {
      setS(await api.decide(s.id, picked, note));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const tryHours = async (h) => {
    setHours(h);
    try {
      setWhatIf(await api.whatIf(s.id, picked, h));
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="ag-stack">
      <section className="aur-card">
        <div className="aur-card-body ag-stack" style={{ paddingTop: 16 }}>
          <div className="ag-row">
            <Scale size={18} style={{ color: "var(--aur-cyan)" }} />
            <h2 className="grow" style={{ margin: 0, font: "600 16px/1.3 var(--display)" }}>{s.question}</h2>
            {s.auto && <span className="aur-badge is-ai">Convened by the AI</span>}
            <span className="aur-muted" style={{ fontSize: 12 }}>{s.id} · {ago(s.createdAt)}</span>
          </div>
          <div className="ag-stages">
            {STAGES.map(([key, label], i) => (
              <span key={key} className={`ag-stage${i < at || (i === at && !live && s.status !== "failed") ? " is-done" : i === at ? " is-now" : ""}`}>
                {i === at && live && <span className="aur-pulse" style={{ "--pulse": "var(--aur-violet)" }} />}
                {label}
              </span>
            ))}
          </div>
          {s.status === "failed" && <Note tone="bad">{s.error}</Note>}
        </div>
      </section>

      <div className="ag-room">
        <div className="ag-stack" style={{ alignContent: "start" }}>
          <section className="aur-card">
            <header className="aur-card-head">
              <ScrollText size={17} />
              <h3>Evidence</h3>
              <span className="aur-card-sub">Read from the live systems</span>
            </header>
            <div className="aur-card-body">
              {s.evidence.length ? (
                <ul className="ag-evidence">
                  {s.evidence.map((e, i) => (
                    <li key={e.id} className={e.source.startsWith("Learning") ? "is-lesson" : ""} style={{ animationDelay: `${i * 80}ms` }}>
                      <small>{e.source}</small>
                      {e.title}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="ag-thinking aur-scan"><span className="aur-orb is-busy" style={{ "--orb": "22px" }} /> <span className="aur-shimmer">Gathering evidence…</span></div>
              )}
            </div>
          </section>
          <section className="aur-card">
            <header className="aur-card-head">
              <Sparkles size={17} />
              <h3>How the decision was made</h3>
            </header>
            <div className="aur-card-body">
              <ul className="aur-timeline">
                {s.timeline.map((t, i) => (
                  <li key={i} className={i === s.timeline.length - 1 && live ? "is-ai" : "is-ok"}>
                    <span style={{ fontSize: 12.5 }}>{t.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>

        <div className="ag-stack" style={{ alignContent: "start" }}>
          <section className="aur-card">
            <header className="aur-card-head">
              <Lightbulb size={17} />
              <h3>Options</h3>
              <span className="aur-card-sub">{s.edition === "telecom" ? "Credits and SLA breaches computed from QNBN's SLA rules" : "Costed by the AI analyst"}</span>
            </header>
            <div className="aur-card-body">
              {s.options.length ? (
                <div className="ag-options">
                  {s.options.map((o) => (
                    <Option key={o.id} o={o} recommended={s.recommendation?.option === o.id} chosen={picked === o.id} onChoose={() => !s.decision && setChoice(o.id)} tally={s.tally?.[o.id]} total={total} />
                  ))}
                </div>
              ) : (
                <div className="ag-thinking aur-scan"><span className="aur-orb is-busy" style={{ "--orb": "22px" }} /> <span className="aur-shimmer">The analyst is laying out the options…</span></div>
              )}
            </div>
          </section>

          <section className="aur-card">
            <header className="aur-card-head">
              <MessagesSquare size={17} />
              <h3>The panel debates</h3>
              <span className="aur-card-sub">Each agent argues from its own lens</span>
            </header>
            <div className="aur-card-body ag-debate">
              {s.stances.length ? (
                <>
                  {s.stances.map((st, i) => (
                    <div key={st.agent} className="ag-stance" style={{ animationDelay: `${i * 120}ms` }}>
                      <AgentOrb agentKey={st.agent} name={st.name} size={34} />
                      <div className="ag-bubble">
                        <header>
                          <b>{st.name}</b>
                          <span className="aur-badge">{st.lens}</span>
                          <span className="ag-vote">{st.vote}</span>
                          <span className="aur-muted" style={{ fontSize: 11.5 }}>{Math.round(st.confidence * 100)}% sure</span>
                        </header>
                        <span>{st.argument}</span>
                        {st.concern && <span className="concern">Concern: {st.concern}</span>}
                      </div>
                    </div>
                  ))}
                  {s.rebuttals.map((r, i) => (
                    <div key={i} className="ag-rebuttal" style={{ animationDelay: `${(s.stances.length + i) * 120}ms` }}>
                      <b>{r.name}</b>
                      {r.toName ? ` answers ${r.toName}` : ""}: {r.text}
                    </div>
                  ))}
                </>
              ) : (
                <div className="ag-thinking aur-scan"><Users size={18} /> <span className="aur-shimmer">{s.options.length ? "The agents are debating…" : "The panel convenes once the options are costed"}</span></div>
              )}
            </div>
          </section>

          {s.recommendation && (
            <section className="aur-card ag-verdict">
              <Ring value={s.recommendation.confidence} label={`${Math.round(s.recommendation.confidence * 100)}%`} sub="confident" tone="ai" />
              <div>
                <h3>
                  Recommendation: option {s.recommendation.option} · {s.options.find((o) => o.id === s.recommendation.option)?.title}
                </h3>
                <p>{s.recommendation.rationale}</p>
                {s.recommendation.wouldChangeIf && <p className="aur-muted" style={{ fontSize: 12.5 }}>Would change if: {s.recommendation.wouldChangeIf}</p>}
              </div>
            </section>
          )}

          {s.status === "ready" && pickedOption && (
            <section className="aur-card">
              <header className="aur-card-head">
                <Gavel size={17} />
                <h3>Decide</h3>
                <span className="aur-card-sub">A person with the authority decides; the AI Orchestrator then plans it with you</span>
              </header>
              <div className="aur-card-body ag-form">
                {s.edition === "telecom" && pickedOption.metrics.creditsQar != null && (
                  <div className="ag-field">
                    <span className="ag-label">What if option {pickedOption.id} takes {hours ?? pickedOption.metrics.restoreHours} hours?</span>
                    <input type="range" min="1" max="36" step="1" value={hours ?? pickedOption.metrics.restoreHours} onChange={(e) => tryHours(Number(e.target.value))} />
                    {whatIf && whatIf.option === pickedOption.id && (
                      <span className="aur-muted" style={{ fontSize: 12.5 }}>
                        Credits {qar(whatIf.before.creditsQar)} → <b style={{ color: "var(--warn)" }}>{qar(whatIf.after.creditsQar)}</b> · SLA breaches {whatIf.before.slaBreaches} → <b style={{ color: "var(--bad)" }}>{whatIf.after.slaBreaches}</b>
                      </span>
                    )}
                  </div>
                )}
                <input className="ag-input" placeholder="A note for the team (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
                <DemoText texts={DEMO.decisionNote} disabled={busy} onFill={setNote} />
                <div className="aur-actions">
                  <button type="button" className="aur-btn" disabled={busy} onClick={decide}>
                    <Gavel size={15} /> Decide: option {pickedOption.id}
                  </button>
                  {picked !== s.recommendation?.option && <span className="aur-badge is-warn">Against the panel's recommendation</span>}
                </div>
              </div>
            </section>
          )}

          {s.decision && (
            <section className="aur-card ag-verdict" style={{ gridTemplateColumns: "auto minmax(0,1fr) auto" }}>
              <AgentOrb name={s.decision.by.name} size={40} />
              <div>
                <h3>
                  Decided: option {s.decision.option} · {s.decision.title}
                </h3>
                <p>
                  By {s.decision.by.name} at {s.decision.clock}
                  {s.decision.followedRecommendation ? ", as the panel recommended" : ", against the panel's recommendation"}.{s.decision.note ? ` “${s.decision.note}”` : ""}
                </p>
              </div>
              {s.decision.threadId && (
                <button type="button" className="aur-btn" onClick={() => openThread(s.decision.threadId, onNavigate)}>
                  Open the plan
                </button>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export default function DecisionRoom({ focus = null, onFocusDone, onNavigate }) {
  const load = useCallback(() => api.decisions(), []);
  const { data, error, refresh } = useAgentic("decisions", load, { every: 15_000 });
  const [selected, setSelected] = useState(focus);
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);

  // A link (the AI Orchestrator's brief, Live Operations) opens the room on its decision, once.
  useEffect(() => {
    if (!focus) return;
    setSelected(focus);
    onFocusDone?.();
  }, [focus, onFocusDone]);
  // The newest decision when none is chosen, or when the chosen one is gone (a demo reset) or another edition's.
  const count = data?.sessions?.length ?? null;
  useEffect(() => {
    if (count == null) return;
    setSelected((current) => (current && data.sessions.some((s) => s.id === current) ? current : (data.sessions[0]?.id ?? null)));
    // Runs when the list's size or the edition changes, not on every refresh (a decision just convened stays chosen).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, data?.edition]);

  if (error && !data) return <Note tone="bad">{error}</Note>;
  if (!data) return <div className="ag-thinking"><span className="aur-orb is-busy" /> Loading the Decision Room…</div>;
  const examples = EXAMPLES[data.edition] ?? EXAMPLES.hospitality;

  const convene = async (text) => {
    setBusy(true);
    setProblem(null);
    try {
      const s = await api.convene(text);
      setSelected(s.id);
      setTopic("");
      refresh();
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ag-page">
      <section className="aur-hero">
        <div style={{ flex: 1 }}>
          <div className="aur-eyebrow">
            <Scale size={14} /> Agentic OS · Decision Room
          </div>
          <h1>
            Decisions argued by agents, <span className="aur-gradient-text">taken by people</span>
          </h1>
          <p>{data.edition === "telecom" ? "The agents cost and argue each option for a major decision, such as restoring a fibre cut; a person with the authority decides." : "The agents cost and argue each option for a major decision, such as a failing chiller before a gala; a person with the authority decides."}</p>
          <div className="ag-form" style={{ marginTop: 14, maxWidth: 900 }}>
            <div className="ag-row">
              <input className="ag-input grow" placeholder="What has to be decided?" value={topic} onChange={(e) => setTopic(e.target.value)} onKeyDown={(e) => e.key === "Enter" && topic.trim().length > 8 && convene(topic)} maxLength={400} />
              <button type="button" className={`aur-btn${busy ? " aur-scan" : ""}`} disabled={busy || topic.trim().length < 8 || !data.ready} onClick={() => convene(topic)}>
                <Users size={15} /> Convene the panel
              </button>
            </div>
            <DemoText texts={DEMO.decisionTopic} disabled={busy} onFill={setTopic} />
            <div className="ag-hero-meta" style={{ marginTop: 0 }}>
              {examples.map((x) => (
                <button key={x} type="button" className="aur-badge is-info" style={{ cursor: "pointer" }} disabled={busy} onClick={() => convene(x)}>
                  {x.length > 70 ? `${x.slice(0, 69)}…` : x}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {problem && <Note tone="bad">{problem}</Note>}

      {data.sessions.length > 0 && (
        <div className="ag-sessions" role="tablist" aria-label="Decisions">
          {data.sessions.map((s) => (
            <button key={s.id} type="button" className="ag-session" aria-pressed={selected === s.id} onClick={() => setSelected(s.id)}>
              <b>{s.title}</b>
              <small>
                {s.decision ? `Decided: option ${s.decision.option} by ${s.decision.by}` : s.status === "ready" ? `Recommends option ${s.recommendation}` : s.status === "failed" ? "Stopped" : "Deliberating…"} · {ago(s.createdAt)}
              </small>
            </button>
          ))}
        </div>
      )}

      {selected ? <Session key={selected} id={selected} onNavigate={onNavigate} /> : <Note>No decision yet: convene the panel above. In the Telecommunications edition, a major fibre cut convenes it on its own.</Note>}
    </div>
  );
}
