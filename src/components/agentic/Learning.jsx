import { useCallback, useMemo, useState } from "react";
import { BookOpenCheck, Brain, Check, GraduationCap, History, Pencil, Sparkles, X } from "lucide-react";
import { api } from "../../api.js";
import { ago, AgentOrb, Lead, Note, plural, useAgentic } from "./agenticKit.jsx";
import KnowledgeSources from "./KnowledgeSources.jsx";
import "./agentic.css";

/**
 * Agent Knowledge, the AI workforce's third page: after each mission the AI writes a retrospective and proposes lessons;
 * people approve, edit or reject them; the approved ones reach the AI Orchestrator's plans and the Decision Room's
 * evidence. Beside them, the knowledge sources the agents read (administrators manage them in Admin).
 */

const SOURCE = { seed: "Built in", mission: "Learned from a mission", person: "Taught by a person" };
const TABS = [
  ["review", "To review"],
  ["active", "In use"],
  ["retired", "Retired"],
];

function Lesson({ l, busy, onReview }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(l.text);
  return (
    <article className={`ag-lesson is-${l.status}`}>
      <span className="ag-lesson-icon">{l.status === "proposed" ? <Sparkles size={16} /> : <BookOpenCheck size={16} />}</span>
      <div>
        {editing ? <textarea className="ag-textarea" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} /> : <p>{l.text}</p>}
        <div className="ag-lesson-meta">
          <span className={`aur-badge ${l.status === "proposed" ? "is-ai" : l.status === "active" ? "is-ok" : "is-muted"}`}>{l.status === "proposed" ? "Proposed by the AI" : l.status === "active" ? "In use" : "Retired"}</span>
          <span>{SOURCE[l.source] ?? l.source}</span>
          {l.evidence && <span>· {l.evidence}</span>}
          {l.confidence != null && l.status === "proposed" && <span>· {Math.round(l.confidence * 100)}% confident</span>}
          {l.status === "active" && <span>· used in {l.uses ?? 0} plan{l.uses === 1 ? "" : "s"}{l.lastUsedAt ? `, last ${ago(l.lastUsedAt)}` : ""}</span>}
          {l.seen > 1 && <span className="aur-badge is-info">seen {l.seen} times</span>}
          {(l.topics ?? []).slice(0, 5).map((t) => (
            <span key={t} className="aur-badge is-muted">
              {t}
            </span>
          ))}
        </div>
      </div>
      <div className="aur-actions" style={{ flexDirection: "column", alignItems: "stretch" }}>
        {l.status === "proposed" && !editing && (
          <>
            <button type="button" className="aur-btn is-small" disabled={busy} onClick={() => onReview(l.id, "approve")}>
              <Check size={13} /> Approve
            </button>
            <button type="button" className="aur-btn is-ghost is-small" disabled={busy} onClick={() => setEditing(true)}>
              <Pencil size={13} /> Edit
            </button>
            <button type="button" className="aur-btn is-ghost is-small" disabled={busy} onClick={() => onReview(l.id, "reject")}>
              <X size={13} /> Reject
            </button>
          </>
        )}
        {editing && (
          <>
            <button type="button" className="aur-btn is-small" disabled={busy} onClick={() => onReview(l.id, "approve", text).then(() => setEditing(false))}>
              <Check size={13} /> Approve as edited
            </button>
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </>
        )}
        {l.status === "active" && (
          <button type="button" className="aur-btn is-ghost is-small" disabled={busy} onClick={() => onReview(l.id, "retire")}>
            Retire
          </button>
        )}
      </div>
    </article>
  );
}

export default function Learning({ onOpenWorkflow, onNavigate = null }) {
  const load = useCallback(() => api.learning(), []);
  const { data, error, refresh } = useAgentic("learning", load, { every: 20_000 });
  const [tab, setTab] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [text, setText] = useState("");

  const review = async (id, decision, edited = null) => {
    setBusy(true);
    setProblem(null);
    try {
      await api.reviewLesson(id, decision, edited);
      await refresh();
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };
  const lessons = data?.lessons ?? [];
  const current = tab ?? (lessons.some((l) => l.status === "proposed") ? "review" : "active");
  const shown = useMemo(() => lessons.filter((l) => (current === "review" ? l.status === "proposed" : current === "active" ? l.status === "active" : l.status === "retired")).sort((a, b) => (b.uses ?? 0) - (a.uses ?? 0) || Date.parse(b.createdAt) - Date.parse(a.createdAt)), [lessons, current]);

  if (error && !data) return <Note tone="bad">{error}</Note>;
  if (!data) return <div className="ag-thinking"><span className="aur-orb is-busy" /> Loading what the workforce learned…</div>;

  const teach = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await api.teachLesson(text);
      setText("");
      await refresh();
      setTab("active");
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ag-page ag-embed">
      <Lead icon={GraduationCap} title="Agent Knowledge" use="Lessons the AI proposes after each mission, and the sources the agents read; approved lessons guide the AI Orchestrator and the Decision Room.">
        <span className="aur-badge is-ai">{data.stats.proposed} waiting for review</span>
        <span className="aur-badge is-ok">{data.stats.active} lessons in use</span>
        <span className="aur-badge is-info">used in {data.stats.uses} plans</span>
        <span className="aur-badge">{plural(data.stats.retros, "mission")} looked back on</span>
        <span className="aur-badge">{data.stats.learnedFromMissions} learned from missions</span>
      </Lead>

      {problem && <Note tone="bad">{problem}</Note>}

      <div className="aur-grid">
        <section className="aur-card aur-span-8">
          <header className="aur-card-head">
            <Brain size={17} />
            <h2>Lessons</h2>
            <div className="aur-actions">
              <div className="aur-tabs" role="tablist">
                {TABS.map(([key, label]) => (
                  <button key={key} type="button" role="tab" aria-selected={current === key} onClick={() => setTab(key)}>
                    {label}
                    {key === "review" && data.stats.proposed ? ` (${data.stats.proposed})` : ""}
                  </button>
                ))}
              </div>
            </div>
          </header>
          <div className="aur-card-body ag-lessons">
            {shown.length ? shown.map((l) => <Lesson key={l.id} l={l} busy={busy} onReview={review} />) : <div className="aur-empty">{current === "review" ? "Nothing to review: new lessons appear here after missions end." : "No lessons here."}</div>}
          </div>
        </section>

        <div className="aur-span-4 ag-stack" style={{ alignContent: "start" }}>
          <KnowledgeSources variant="compact" onManage={onNavigate ? () => onNavigate("admin", "knowledge") : null} />
          <section className="aur-card">
            <header className="aur-card-head">
              <Pencil size={17} />
              <h2>Teach the agents</h2>
            </header>
            <div className="aur-card-body ag-form">
              <textarea className="ag-textarea" placeholder="When a hospital's link is down in clinic hours, call its IT duty manager before emailing." value={text} onChange={(e) => setText(e.target.value)} maxLength={300} />
              <div className="aur-actions">
                <button type="button" className="aur-btn" disabled={busy || text.trim().length < 20} onClick={teach}>
                  Add the lesson
                </button>
              </div>
            </div>
          </section>
          <section className="aur-card">
            <header className="aur-card-head">
              <History size={17} />
              <h2>Looking back</h2>
              <span className="aur-card-sub">The AI's retrospectives</span>
            </header>
            <div className="aur-card-body aur-scroll ag-stack" style={{ maxHeight: 620 }}>
              {data.retros.length ? (
                data.retros.slice(0, 15).map((r) => (
                  <article key={r.id} className="ag-iv">
                    <div className="ag-row">
                      <AgentOrb agentKey={r.lead} name={r.lead} size={24} />
                      <h4 className="grow">{r.title}</h4>
                      <span className={`aur-badge ${r.outcome === "completed" ? "is-ok" : "is-warn"}`}>{r.outcome === "completed" ? "Done" : r.outcome.replace(/_/g, " ")}</span>
                    </div>
                    {r.summary && <p>{r.summary}</p>}
                    {r.wentWell?.length > 0 && <p style={{ color: "var(--ok)" }}>Worked: {r.wentWell.join("; ")}</p>}
                    {r.slowedDown?.length > 0 && <p style={{ color: "var(--warn)" }}>Slowed it: {r.slowedDown.join("; ")}</p>}
                    <div className="aur-actions">
                      <span className="aur-muted" style={{ fontSize: 11.5 }}>
                        {r.minutes} min · {r.lessonIds.length} lesson{r.lessonIds.length === 1 ? "" : "s"} · {ago(r.at)}
                      </span>
                      <button type="button" className="aur-btn is-ghost is-small" style={{ marginLeft: "auto" }} onClick={() => onOpenWorkflow?.(r.missionId)}>
                        Open the mission
                      </button>
                    </div>
                  </article>
                ))
              ) : (
                <div className="aur-empty">The first retrospective appears when a mission ends.</div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
