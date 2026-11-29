import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Ban, ChevronDown, EyeOff, FlaskConical, Hand, Power, ScrollText, ShieldCheck, Sparkles, Target, Trash2 } from "lucide-react";
import { api, apiRequest } from "../../api.js";
import { can, useAccess } from "../access/accessStore.js";
import { ago, Note, openThread, qar, timeOf, useAgentic } from "./agenticKit.jsx";
import DemoText from "../DemoText.jsx";
import { DEMO } from "../demoTexts.js";
import GuardrailLink from "./GuardrailLink.jsx";
import "./agentic.css";
import { agentLine } from "../agentIdentity.js";

const EFFECT = {
  ask: { icon: Hand, label: "Ask a person", tone: "is-warn" },
  deny: { icon: Ban, label: "Deny", tone: "is-bad" },
  redact: { icon: EyeOff, label: "Redact", tone: "is-ai" },
};
const MODE_TONE = { allow: "is-ok", ask: "is-warn", deny: "is-bad", redact: "is-ai" };
const MODE_TEXT = { allow: "Allowed", ask: "Asks a person", deny: "Denied", redact: "Redacted" };
// What a guardrail would do to a step, after the step's name.
const STEP_MODE = { ask: "a person decides", deny: "refused", redact: "screened" };
// The ledger entries where a guardrail stepped into an action (not its own changes or the autonomy switch).
const STEPPED = new Set(["gate", "plan", "screen"]);
// How many processes and missions an opened impact lists before "and N more".
const SHOWN = 6;

/** What a policy would impact (server/routes/guardrails-impact.js): a draft ({ policy }), one in force ({ id }), or several ({ ids }). */
const impactOf = (body) => apiRequest("/api/guardrails/impact", { method: "POST", body: JSON.stringify(body) });

/** What a policy covers, in chips: operations, agents, amount, hours and data. */
function Scope({ p, ops, agents }) {
  const opLabel = (k) => ops.find((o) => o.key === k)?.label ?? k;
  const agentName = (k) => agents.find((a) => a.key === k)?.name ?? k;
  return (
    <div className="ag-hero-meta" style={{ marginTop: 8 }}>
      {p.scope.ops.length ? p.scope.ops.map((k) => <span key={k} className="aur-badge is-info">{opLabel(k)}</span>) : <span className="aur-badge is-info">Any action</span>}
      {p.scope.agents.length ? p.scope.agents.map((k) => <span key={k} className="aur-badge">{agentName(k)}</span>) : <span className="aur-badge is-muted">Every agent</span>}
      {p.when.amountOver != null && <span className="aur-badge is-warn">Above {p.scope.ops.includes("rate.change") ? `${p.when.amountOver}%` : qar(p.when.amountOver)}</span>}
      {p.when.window && <span className="aur-badge is-warn">{p.when.window.from} to {p.when.window.to}</span>}
      {p.data?.map((k) => <span key={k} className="aur-badge is-ai">{k === "customers" ? "Other customers' names" : k === "ids" ? "Record IDs" : k === "money" ? "Amounts" : k === "phone" ? "Phone numbers" : "Emails"}</span>)}
    </div>
  );
}

function ImpactRow({ label, children }) {
  return (
    <div className="ag-impact-row">
      <span className="ag-label">{label}</span>
      <div className="ag-impact-items">{children}</div>
    </div>
  );
}

/** "This policy will impact: 3 agents · 5 operations · 2 processes …", opened to the names behind each count. */
function Impact({ impact, error = null, open, onToggle, onOpenWorkflow }) {
  if (error) return <p className="ag-impact is-error">{error}</p>;
  if (!impact) return <p className="ag-impact is-loading aur-muted">Working out what it would impact…</p>;
  const h = impact.history;
  const none = (text) => <span className="aur-muted">{text}</span>;
  const more = (n, one, many) => n > SHOWN && <li className="aur-muted">and {n - SHOWN} more {n - SHOWN === 1 ? one : many}</li>;
  const mission = (id) =>
    onOpenWorkflow ? (
      <button type="button" className="ag-impact-link" onClick={() => onOpenWorkflow(id)}>
        {id}
      </button>
    ) : (
      id
    );
  return (
    <div className={`ag-impact${open ? " is-open" : ""}`}>
      <button type="button" className="ag-impact-head" aria-expanded={open} onClick={onToggle}>
        <Target size={14} aria-hidden="true" />
        <span>{impact.summary}</span>
        <ChevronDown size={14} className="ag-impact-chev" aria-hidden="true" />
      </button>
      {open && (
        <div className="ag-impact-body">
          <ImpactRow label="Agents">
            {impact.agents.length
              ? impact.agents.map((a) => (
                  <span key={a.key} className="aur-badge">
                    {a.name}
                    {a.title ? ` · ${a.title}` : ""}
                  </span>
                ))
              : none("None")}
          </ImpactRow>
          <ImpactRow label="Operations">
            {impact.operations.length
              ? impact.operations.map((o) => (
                  <span key={o.key} className="aur-badge is-info">
                    {o.label}
                  </span>
                ))
              : none("None")}
          </ImpactRow>
          <ImpactRow label="Processes">
            {impact.processes.length ? (
              <ul className="ag-impact-list">
                {impact.processes.slice(0, SHOWN).map((p) => (
                  <li key={p.id}>
                    <b>{p.name}</b>: {p.steps.map((s) => `step ${s.n}, ${s.title} (${s.agentName}${s.amount != null ? `, ${qar(s.amount)}` : ""}): ${STEP_MODE[s.mode] ?? s.mode}`).join(" · ")}
                  </li>
                ))}
                {more(impact.processes.length, "process", "processes")}
              </ul>
            ) : (
              none("No designed process")
            )}
          </ImpactRow>
          <ImpactRow label="Running now">
            {impact.missions.length ? (
              <ul className="ag-impact-list">
                {impact.missions.slice(0, SHOWN).map((m) => (
                  <li key={m.id}>
                    {mission(m.id)} {m.title}
                    {m.leadName ? ` (${m.leadName})` : ""}: {m.steps.map((s) => s.title).join(", ")}
                  </li>
                ))}
                {more(impact.missions.length, "mission", "missions")}
              </ul>
            ) : (
              none("No mission running now")
            )}
          </ImpactRow>
          <ImpactRow label={`Last ${h.days} days`}>
            {h.examples.length ? (
              <ul className="ag-impact-list">
                {h.examples.map((e, i) => (
                  <li key={`${e.at}-${i}`}>
                    {ago(e.at)} · {[e.agentName, e.what ?? e.opLabel].filter(Boolean).join(": ")}
                    {e.missionId && <> · {mission(e.missionId)}</>}
                  </li>
                ))}
              </ul>
            ) : (
              none(h.basis === "ledger" ? "It has not stepped in" : "Nothing it would have stepped into")
            )}
          </ImpactRow>
          {impact.notes.map((n) => (
            <p key={n} className="ag-impact-note">
              {n}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function Policy({ p, ops, agents, onToggle, onDelete, busy, impact, open, onOpenImpact, focused, onOpenWorkflow }) {
  const E = EFFECT[p.effect] ?? EFFECT.ask;
  return (
    <div id={`guardrail-${p.id}`} className={`ag-policy${p.enabled ? "" : " is-off"}${focused ? " is-focus" : ""}`}>
      <span className={`ag-effect is-${p.effect}`} title={E.label}>
        <E.icon size={17} />
      </span>
      <div>
        <h4>
          {p.name} <span className="ag-policy-id">{p.id}</span>
        </h4>
        <p>{p.text}</p>
        <Scope p={p} ops={ops} agents={agents} />
        <div className="ag-lesson-meta">
          <span className={`aur-badge ${E.tone}`}>{E.label}</span>
          <span>{p.source === "pack" ? "Built in" : p.source === "ai" ? `Drafted with AI · ${p.createdBy}` : `By ${p.createdBy}`}</span>
          {p.suggested && !p.enabled && <span className="aur-badge is-muted">Suggested</span>}
          <span>· {p.hits ? `${p.hits} time${p.hits === 1 ? "" : "s"} applied, last ${ago(p.lastHitAt)}` : "not applied yet"}</span>
        </div>
        {impact && <Impact impact={impact} open={open} onToggle={onOpenImpact} onOpenWorkflow={onOpenWorkflow} />}
      </div>
      <div className="aur-actions">
        <button type="button" role="switch" aria-checked={p.enabled} aria-label={p.enabled ? "Switch off" : "Switch on"} className="ag-toggle" disabled={busy} onClick={() => onToggle(p)} />
        {p.source !== "pack" && (
          <button type="button" className="aur-btn is-ghost is-small" disabled={busy} onClick={() => onDelete(p)} aria-label="Delete">
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Agentic OS › Guardrails. `focus` ("policy:GR-…", or "policy:HALT" for the autonomy switch) opens the page on one policy,
 * from a link wherever a guardrail stopped something; `onFocusDone` is told once it has been shown.
 */
export default function Guardrails({ onOpenWorkflow, onNavigate, focus = null, onFocusDone = null }) {
  const load = useCallback(() => api.guardrails(), []);
  const { data, error, refresh } = useAgentic("guardrails", load, { every: 15_000 });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [reason, setReason] = useState("");
  const [text, setText] = useState("");
  const [draft, setDraft] = useState(null);
  const [drafting, setDrafting] = useState(false);
  const [trial, setTrial] = useState({ agent: "", op: "", amount: "" });
  const [verdict, setVerdict] = useState(null);
  const [impacts, setImpacts] = useState({});
  const [impactError, setImpactError] = useState(null);
  const [draftImpact, setDraftImpact] = useState(null);
  const [draftImpactError, setDraftImpactError] = useState(null);
  // The impact that is open (a policy's id, or "draft"), and the policy a link brought into view.
  const [opened, setOpened] = useState(null);
  const [focused, setFocused] = useState(null);
  const drafts = useRef(0);
  useAccess();
  const mayImpact = can("view.operations");

  // Each policy's impact, again when a policy changes or a guardrail steps in (its ledger moves).
  const signature = data ? data.policies.map((p) => `${p.id}:${p.enabled}:${p.updatedAt ?? ""}`).join(",") : "";
  const ledgerHead = data?.ledger?.[0]?.id ?? "";
  useEffect(() => {
    if (!signature || !mayImpact) return undefined;
    let live = true;
    impactOf({ ids: signature.split(",").map((x) => x.split(":")[0]) }).then(
      (r) => {
        if (!live) return;
        setImpacts(r.impacts ?? {});
        setImpactError(null);
      },
      (e) => live && setImpactError(e.message),
    );
    return () => {
      live = false;
    };
  }, [signature, ledgerHead, mayImpact]);

  useEffect(() => {
    const id = /^(?:policy:)?(GR-[\w-]+|HALT)$/.exec(focus ?? "")?.[1];
    if (!id) return;
    setFocused(id);
    if (id !== "HALT") setOpened(id);
    onFocusDone?.();
  }, [focus, onFocusDone]);
  const ready = Boolean(data);
  useEffect(() => {
    if (!focused || !ready) return undefined;
    document.getElementById(focused === "HALT" ? "guardrails-switch" : `guardrail-${focused}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    const timer = setTimeout(() => setFocused(null), 2600);
    return () => clearTimeout(timer);
  }, [focused, ready]);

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
  const ops = data?.operations ?? [];
  const agents = data?.agents ?? [];
  const policies = useMemo(() => [...(data?.policies ?? [])].sort((a, b) => Number(b.enabled) - Number(a.enabled) || (b.hits ?? 0) - (a.hits ?? 0)), [data]);

  if (error && !data) return <Note tone="bad">{error}</Note>;
  if (!data) return <div className="ag-thinking"><span className="aur-orb is-busy" /> Loading the guardrails…</div>;
  const halted = data.halted;

  /** Brings a policy into view on this page, its impact open (from the ledger, a verdict or a link). */
  const openPolicy = (id) => {
    setFocused(id);
    if (id !== "HALT") setOpened(id);
  };
  const showDraft = (next) => {
    const run = ++drafts.current;
    setDraft(next);
    setDraftImpact(null);
    setDraftImpactError(null);
    if (!next || !mayImpact) return;
    impactOf({ policy: next.policy }).then(
      (r) => run === drafts.current && setDraftImpact(r),
      (e) => run === drafts.current && setDraftImpactError(e.message),
    );
  };
  const doDraft = async () => {
    setDrafting(true);
    setProblem(null);
    try {
      showDraft(await api.draftGuardrail(text));
    } catch (e) {
      setProblem(e.message);
    } finally {
      setDrafting(false);
    }
  };
  const test = async () => {
    setProblem(null);
    try {
      setVerdict(await api.testGuardrail({ agent: trial.agent || agents[0]?.key, op: trial.op || ops[0]?.key, amount: trial.amount }));
    } catch (e) {
      setProblem(e.message);
    }
  };
  const chosenOp = ops.find((o) => o.key === (trial.op || ops[0]?.key));

  return (
    <div className="ag-page">
      <section className="aur-hero">
        <div>
          <div className="aur-eyebrow">
            <ShieldCheck size={14} /> Agentic OS · Guardrails
          </div>
          <h1>
            Rules people write, <span className="aur-gradient-text">enforced on every agent</span>
          </h1>
          <p>Your organisation's rules in plain words, enforced by the server wherever an agent acts.</p>
          <div className="ag-hero-meta">
            <span className="aur-badge is-ai">{data.stats.policies} guardrails on</span>
            <span className="aur-badge is-warn">{data.stats.asked} sent to a person today</span>
            <span className="aur-badge is-bad">{data.stats.denied} denied today</span>
            <span className="aur-badge">{data.stats.redacted} redactions today</span>
          </div>
        </div>
      </section>

      {problem && <Note tone="bad">{problem}</Note>}

      <section id="guardrails-switch" className={`ag-switch-card${halted ? " is-halted" : ""}${focused === "HALT" ? " is-focus" : ""}`} aria-live="polite">
        <span className="ag-power">
          <Power size={28} />
        </span>
        <div>
          <h2>{halted ? "Autonomy is paused" : "Autonomy is on"}</h2>
          <p>{halted ? `Paused by ${halted.by} at ${halted.clock}${halted.reason ? `: ${halted.reason}` : ""}. Every agent action waits for a person.` : "One switch makes every agent action wait for a person."}</p>
          {!halted && <input className="ag-input" style={{ marginTop: 10, maxWidth: 460 }} placeholder="Why (optional): e.g. Network change freeze for the national day" value={reason} onChange={(e) => setReason(e.target.value)} />}
          {!halted && <DemoText texts={DEMO.pauseReason} disabled={busy} onFill={setReason} />}
        </div>
        {halted ? (
          <button type="button" className="aur-btn" disabled={busy} onClick={() => act(() => api.resumeAutonomy())}>
            Resume autonomy
          </button>
        ) : (
          <button type="button" className="aur-btn is-danger" disabled={busy} onClick={() => act(() => api.haltAutonomy(reason))}>
            Pause every agent
          </button>
        )}
      </section>

      <div className="aur-grid">
        <section className="aur-card aur-span-7">
          <header className="aur-card-head">
            <ShieldCheck size={17} />
            <h2>Guardrails</h2>
            <span className="aur-card-sub">{policies.length} in this edition</span>
          </header>
          <div className="aur-card-body ag-policies">
            {impactError && <p className="ag-impact is-error">What the guardrails impact could not be read: {impactError}</p>}
            {policies.map((p) => (
              <Policy
                key={p.id}
                p={p}
                ops={ops}
                agents={agents}
                busy={busy}
                onToggle={(x) => act(() => api.updateGuardrail(x.id, { enabled: !x.enabled }))}
                onDelete={(x) => act(() => api.deleteGuardrail(x.id))}
                impact={impacts[p.id]}
                open={opened === p.id}
                onOpenImpact={() => setOpened(opened === p.id ? null : p.id)}
                focused={focused === p.id}
                onOpenWorkflow={onOpenWorkflow}
              />
            ))}
          </div>
        </section>

        <div className="aur-span-5 ag-stack" style={{ alignContent: "start" }}>
          <section className="aur-card">
            <header className="aur-card-head">
              <Sparkles size={17} />
              <h2>Write a guardrail in plain words</h2>
            </header>
            <div className="aur-card-body ag-form">
              <textarea className="ag-textarea" placeholder="e.g. Agents must ask the Head of Service Assurance before waiving more than QAR 25,000 for a government client" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} />
              <DemoText texts={DEMO.guardrail} disabled={drafting} onFill={setText} />
              <div className="aur-actions">
                <button type="button" className={`aur-btn${drafting ? " aur-scan" : ""}`} disabled={drafting || text.trim().length < 8} onClick={doDraft}>
                  <Sparkles size={15} /> {drafting ? "Drafting…" : "Draft with AI"}
                </button>
              </div>
              {draft && (
                <div className="ag-iv aur-glow-border">
                  <h4>{draft.policy.name}</h4>
                  <p>{draft.policy.text}</p>
                  <Scope p={draft.policy} ops={ops} agents={agents} />
                  {draft.explanation && <p className="aur-muted">{draft.explanation}</p>}
                  {draft.unsupported && <p style={{ color: "var(--warn)" }}>Not enforced by this guardrail: {draft.unsupported}</p>}
                  {mayImpact && <Impact impact={draftImpact} error={draftImpactError} open={opened === "draft"} onToggle={() => setOpened(opened === "draft" ? null : "draft")} onOpenWorkflow={onOpenWorkflow} />}
                  <div className="aur-actions">
                    <button type="button" className="aur-btn is-small" disabled={busy} onClick={() => act(async () => {
                      await api.addGuardrail({ ...draft.policy, source: "ai" });
                      showDraft(null);
                      setText("");
                    })}>
                      Save and enforce
                    </button>
                    <button type="button" className="aur-btn is-ghost is-small" onClick={() => showDraft(null)}>
                      Discard
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="aur-card">
            <header className="aur-card-head">
              <FlaskConical size={17} />
              <h2>Try a request</h2>
              <span className="aur-card-sub">What happens if an agent does this now?</span>
            </header>
            <div className="aur-card-body ag-form">
              <div className="ag-form-row">
                <label className="ag-field">
                  <span className="ag-label">Agent</span>
                  <select className="ag-select" value={trial.agent} onChange={(e) => setTrial({ ...trial, agent: e.target.value })}>
                    {agents.map((a) => (
                      <option key={a.key} value={a.key}>
                        {agentLine(a)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ag-field">
                  <span className="ag-label">Action</span>
                  <select className="ag-select" value={trial.op} onChange={(e) => setTrial({ ...trial, op: e.target.value })}>
                    {ops.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                {chosenOp?.limit && (
                  <label className="ag-field">
                    <span className="ag-label">Amount ({chosenOp.unit === "%" ? "%" : "QAR"})</span>
                    <input className="ag-input" inputMode="numeric" value={trial.amount} onChange={(e) => setTrial({ ...trial, amount: e.target.value.replace(/[^\d.]/g, "") })} placeholder="30000" />
                  </label>
                )}
              </div>
              <DemoText
                texts={DEMO.guardrailTrial}
                onFill={(amount, item) => {
                  // The walkthrough's request: Amira (finance) approving a purchase order of QAR 150,000.
                  const known = agents.some((a) => a.key === item.agent) && ops.some((o) => o.key === item.op);
                  setTrial(known ? { agent: item.agent, op: item.op, amount } : { ...trial, amount });
                  setVerdict(null);
                }}
              />
              <div className="aur-actions">
                <button type="button" className="aur-btn is-ghost" onClick={test}>
                  <FlaskConical size={15} /> Test it
                </button>
              </div>
              {verdict && (
                <div className="ag-stack">
                  <div className="ag-verdict-line">
                    <span className="ag-label">Agent's own permission</span>
                    <span className={`aur-badge ${MODE_TONE[verdict.base.mode]}`}>{MODE_TEXT[verdict.base.mode]}</span>
                    {verdict.base.reason && <span className="aur-muted">{verdict.base.reason}</span>}
                  </div>
                  <div className="ag-verdict-line">
                    <span className="ag-label">Final verdict</span>
                    <span className={`aur-badge ${MODE_TONE[verdict.final.mode]}`}>{MODE_TEXT[verdict.final.mode]}</span>
                    <span>{verdict.final.reason ?? "No guardrail applies"}</span>
                    {verdict.final.guardrail && (
                      <GuardrailLink guardrail={verdict.final.guardrail} onOpen={openPolicy}>
                        Open {verdict.final.guardrail.id === "HALT" ? "the switch" : verdict.final.guardrail.id}
                      </GuardrailLink>
                    )}
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="aur-card">
            <header className="aur-card-head">
              <ScrollText size={17} />
              <h2>The ledger</h2>
              <span className="aur-card-sub">Every time a guardrail applied</span>
            </header>
            <div className="aur-card-body aur-scroll" style={{ maxHeight: 420 }}>
              {data.ledger.length ? (
                <ul className="aur-timeline">
                  {data.ledger.slice(0, 40).map((e) => (
                    <li key={e.id} className={e.mode === "deny" ? "is-bad" : e.mode === "ask" ? "is-warn" : e.mode === "redact" ? "is-ai" : "is-ok"}>
                      <div className="ag-row">
                        {STEPPED.has(e.kind) && e.policy?.id ? <GuardrailLink guardrail={{ ...e.policy, effect: e.mode }} onOpen={openPolicy} /> : <b style={{ fontSize: 12.5 }}>{e.policy?.name ?? "Guardrail"}</b>}
                        <span className="aur-muted" style={{ marginLeft: "auto", fontSize: 11 }}>{timeOf(e.at)}</span>
                      </div>
                      <div className="aur-muted" style={{ fontSize: 12 }}>
                        {[e.kind === "plan" ? "Plan check" : e.kind === "screen" ? "Message to a partner" : e.kind === "halt" ? "Switch" : e.kind === "resume" ? "Switch" : e.kind === "policy" ? "Policy change" : "Mission step", e.agentName, e.what, e.reason, e.by && `by ${e.by}`].filter(Boolean).join(" · ")}
                      </div>
                      {(e.missionId || e.threadId) && (
                        <div className="ag-row" style={{ marginTop: 4 }}>
                          {e.missionId && onOpenWorkflow && (
                            <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenWorkflow(e.missionId)}>
                              Open mission {e.missionId}
                            </button>
                          )}
                          {e.threadId && onNavigate && (
                            <button type="button" className="aur-btn is-ghost is-small" onClick={() => openThread(e.threadId, onNavigate)}>
                              Open the plan
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="aur-empty">Nothing yet: guardrails are recorded here the moment they change what an agent does.</div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
