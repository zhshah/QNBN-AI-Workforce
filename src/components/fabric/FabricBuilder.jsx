import { useEffect, useState, useSyncExternalStore } from "react";
import { CircleCheck, FolderOpen, Pencil, Save, Send, Sparkles, Trash2, TriangleAlert, WandSparkles } from "lucide-react";
import { api } from "../../api.js";
import { Cmd, ErrorNote, Loading, PageTitle, Seg, useFab, when } from "./fabKit.jsx";
import { PERIOD_OPTIONS, ReportView } from "./FabricReports.jsx";
import DemoText from "../DemoText.jsx";
import { DEMO } from "../demoTexts.js";

// Examples the Eventhouse answers in each edition (the telecom one reads the AI workforce's own tables).
const SUGGESTIONS = {
  hospitality: [
    "Spa and restaurant revenue by outlet, the share the AI agents booked, and the busiest days of the week",
    "Which nationalities give us the lowest NPS, and what do unhappy guests complain about?",
    "Weekly energy use per occupied room against the outside temperature, for the chief engineer",
    "How quickly do we turn rooms around after check-out, by floor and room type, and does the AI's priority help?",
  ],
  telecom: [
    "Missions per day by agent over the last 30 days, the value the AI agents created, and what the AI cost to run",
    "Missions week by week by what started them: a signal, a client, an email or a person",
    "Which agents led the most missions this month, how many finished, and the staff time they returned",
  ],
};
const PLACEHOLDER = {
  hospitality: ["e.g. Housekeeping turnaround by floor and the rooms the AI put first, for the executive housekeeper", "Change it: add a visual, split by room type, show it weekly, drop the table…"],
  telecom: ["e.g. Missions by agent and the value they created, for the NOC manager", "Change it: add a visual, split by agent, show it weekly, drop the table…"],
};
const STEPS = ["Reading the Eventhouse's live schema", "Planning the tiles and visuals", "Writing read-only KQL for each visual", "Running every query on the Eventhouse", "Checking the results, correcting any query that fails", "Writing the summary from the results"];

// The builder's work survives a switch of tabs: a request keeps running and its report is here when you come back.
let store = { prompt: "", days: 30, building: false, startedAt: 0, error: null, result: null, savedId: null, savedTitle: null };
const listeners = new Set();
const setStore = (patch) => {
  store = { ...store, ...(typeof patch === "function" ? patch(store) : patch) };
  for (const l of listeners) l();
};
const useStore = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => store,
  );

/** Opens a saved report in the builder to refine it with AI. */
export function refineSaved(report) {
  setStore({ result: { spec: report.spec, report, narrative: null, history: report.history ?? [], repairs: [], dropped: [], checked: null }, days: report.period?.days ?? 30, savedId: report.id, savedTitle: report.title, error: null, prompt: "" });
}

/** What was checked before the report was shown: every query ran, the ones the AI corrected and what it left out. */
function CheckNote({ result }) {
  const { checked, repairs = [], dropped = [] } = result;
  if (!checked) return null;
  const n = checked.queries;
  const Icon = dropped.length ? TriangleAlert : CircleCheck;
  return (
    <div className={`fab-note fab-check${dropped.length ? "" : " is-ok"}`} role="status">
      <p>
        <Icon size={14} aria-hidden="true" />
        <span>
          Every query ({n}) ran on the Eventhouse before the report was shown.
          {repairs.length > 0 && ` The AI corrected ${repairs.length === 1 ? "one" : repairs.length} that did not work at first.`}
          {dropped.length > 0 && ` ${dropped.length === 1 ? "One part" : `${dropped.length} parts`} could not be built and ${dropped.length === 1 ? "is" : "are"} left out.`}
        </span>
      </p>
      {(repairs.length > 0 || dropped.length > 0) && (
        <ul>
          {repairs.map((r) => (
            <li key={`fixed-${r.id}`} title={r.error}>
              Corrected · {r.title}: {r.reason} at first; the corrected query ran.
            </li>
          ))}
          {dropped.map((d) => (
            <li key={`out-${d.id}`} title={d.error}>
              Left out · {d.title}: {d.reason}.
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

async function build(prompt) {
  const { result, days } = store;
  setStore({ building: true, startedAt: Date.now(), error: null });
  try {
    const next = await api.fabricBuild({ prompt, days: result?.report?.period?.days ?? days, spec: result?.spec ?? null, history: result?.history ?? [] });
    setStore({ building: false, result: next, prompt: "" });
  } catch (error) {
    setStore({ building: false, error: error.message });
  }
}

function Progress({ startedAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, (now - startedAt) / 1000);
  // A rough guide to where the work is (the server does it in one request).
  const step = s < 3 ? 0 : s < 14 ? 1 : s < 24 ? 2 : s < 30 ? 3 : s < 45 ? 4 : 5;
  return (
    <ol className="fab-steps" aria-live="polite">
      {STEPS.map((text, i) => (
        <li key={text} className={i < step ? "is-done" : i === step ? "is-now" : undefined}>
          {text}
          {i === step && <small> · {Math.round(s)} s</small>}
        </li>
      ))}
    </ol>
  );
}

/** Build a report with AI: describe it, the AI plans and writes KQL, the Eventhouse answers, then refine and save. */
export function Builder({ onSaved, onOpenSaved, edition = "hospitality" }) {
  const st = useStore();
  const [text, setText] = useState(st.prompt);
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(null);
  const result = st.result;
  const refining = Boolean(result);
  const examples = SUGGESTIONS[edition] ?? SUGGESTIONS.hospitality;
  const [askHint, refineHint] = PLACEHOLDER[edition] ?? PLACEHOLDER.hospitality;
  useEffect(() => setTitle(st.savedTitle ?? result?.spec?.title ?? ""), [result, st.savedTitle]);
  const submit = (e) => {
    e?.preventDefault();
    const prompt = text.trim();
    if (prompt.length < 4 || st.building) return;
    setStore({ prompt });
    setText("");
    build(prompt);
  };
  const save = async (asNew) => {
    setSaving({ busy: true });
    try {
      const body = { spec: result.spec, days: result.report.period.days, history: result.history, title: title.trim() || result.spec.title };
      const saved = st.savedId && !asNew ? await api.fabricUpdateSaved(st.savedId, body) : await api.fabricSave(body);
      setStore({ savedId: saved.id, savedTitle: saved.title });
      setSaving({ done: `Saved to My reports as “${saved.title}”`, id: saved.id });
      onSaved?.();
    } catch (error) {
      setSaving({ error: error.message });
    }
  };
  const reset = () => {
    setStore({ result: null, error: null, savedId: null, savedTitle: null, prompt: "" });
    setSaving(null);
  };
  return (
    <div className="fab-page fab-builder">
      <PageTitle
        title={refining ? "Refine the report with AI" : "Build a report with AI"}
        icon={WandSparkles}
        sub="Describe the report you need. The AI plans the tiles and visuals from the Eventhouse's live schema and writes read-only KQL for each one; every query runs on the Eventhouse before you see anything (one that does not work is corrected, or left out and said so), and the summary is written from the results only."
      >
        {refining && (
          <Cmd icon={Sparkles} onClick={reset} title="Start a new report">
            New report
          </Cmd>
        )}
      </PageTitle>
      <form className="fab-ask fab-noprint" onSubmit={submit}>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit(e);
          }}
          rows={refining ? 2 : 3}
          placeholder={refining ? refineHint : askHint}
          aria-label={refining ? "How to change the report" : "The report you need"}
          disabled={st.building}
        />
        {!refining && <DemoText texts={DEMO.fabricReport} disabled={st.building} onFill={setText} />}
        <div className="fab-ask-bar">
          {!refining && <Seg value={st.days} options={PERIOD_OPTIONS} onChange={(days) => setStore({ days })} label="Period" size="sm" />}
          <span className="fab-muted">{refining ? `Request ${result.history.length + 1} · the AI keeps what still fits` : "Ctrl+Enter to build"}</span>
          <button type="submit" className="fab-cmd is-primary" disabled={st.building || text.trim().length < 4}>
            <Send size={15} aria-hidden="true" />
            {refining ? "Refine" : "Build the report"}
          </button>
        </div>
        {!refining && !st.building && (
          <div className="fab-chips" role="group" aria-label="Examples">
            {examples.map((s) => (
              <button key={s} type="button" className="fab-chip" onClick={() => setText(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
      </form>
      {st.building && <Progress startedAt={st.startedAt} />}
      {st.error && <ErrorNote text={st.error} onRetry={() => build(st.prompt)} />}
      {result && (
        <>
          <ol className="fab-thread" aria-label="Your requests">
            {result.history.map((h, i) => (
              <li key={`${i}-${h}`}>
                <span>{i + 1}</span>
                {h}
              </li>
            ))}
          </ol>
          <CheckNote result={result} />
          <ReportView
            state={{ data: result.report, loading: st.building }}
            days={result.report.period.days}
            narrative={result.narrative}
            periodFixed
            actions={
              <span className="fab-save">
                <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Report name" maxLength={90} />
                <Cmd icon={Save} onClick={() => save(false)} busy={saving?.busy} primary title={st.savedId ? "Update the saved report" : "Save it to My reports: it runs again on fresh data whenever you open it"}>
                  {st.savedId ? "Update in My reports" : "Save to My reports"}
                </Cmd>
                {st.savedId && (
                  <Cmd icon={Save} onClick={() => save(true)} title="Save a copy as a new report">
                    Save as new
                  </Cmd>
                )}
              </span>
            }
          />
          {saving?.done && (
            <p className="fab-note is-ok">
              {saving.done} ·{" "}
              <button type="button" className="fab-link" onClick={() => onOpenSaved(saving.id)}>
                Open it
              </button>
            </p>
          )}
          {saving?.error && <ErrorNote text={saving.error} />}
        </>
      )}
    </div>
  );
}

/** My reports: the reports built with AI and saved; each runs again on fresh data. */
export function MyReports({ list, onOpen, onRefine, onBuild }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const run = async (key, action) => {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const remove = (id) => {
    if (!window.confirm("Delete this report from My reports?")) return;
    run(`delete:${id}`, async () => {
      await api.fabricDeleteSaved(id);
      list.reload();
    });
  };
  const items = list.data ?? [];
  return (
    <div className="fab-page">
      <PageTitle title="My reports" icon={FolderOpen} sub="Reports built with AI and saved here. Each one keeps its KQL and runs it again on fresh data, for any period, whenever you open it.">
        <Cmd icon={WandSparkles} onClick={onBuild} primary>
          Build a report with AI
        </Cmd>
      </PageTitle>
      {list.error && <ErrorNote text={list.error} onRetry={list.reload} />}
      {error && <ErrorNote text={error} />}
      {!list.data && !list.error && <Loading text="Reading My reports…" />}
      {list.data && !items.length && <p className="fab-empty">No saved reports yet. Build one with AI and press “Save to My reports”.</p>}
      <div className="fab-cards">
        {items.map((r) => (
          <article key={r.id} className="fab-report-card is-static">
            <span className="fab-report-card-icon">
              <Sparkles size={18} aria-hidden="true" />
            </span>
            <span className="fab-report-card-body">
              <strong>{r.title}</strong>
              <span className="fab-report-card-text">{r.description}</span>
              <span className="fab-report-card-foot">
                {r.tiles} tiles · {r.visuals} visuals · {r.days} days · saved {when(r.updatedAt)}
              </span>
              <span className="fab-card-actions">
                <Cmd icon={FolderOpen} onClick={() => onOpen(r.id)}>
                  Open
                </Cmd>
                <Cmd icon={Pencil} onClick={() => run(`refine:${r.id}`, () => onRefine(r.id))} busy={busy === `refine:${r.id}`}>
                  Refine with AI
                </Cmd>
                <Cmd icon={Trash2} onClick={() => remove(r.id)} busy={busy === `delete:${r.id}`}>
                  Delete
                </Cmd>
              </span>
            </span>
          </article>
        ))}
      </div>
    </div>
  );
}

/** A saved report, run on fresh data for the chosen period. */
export function SavedReport({ id, days, onDays, onBack, onRefine }) {
  const state = useFab(`saved:${id}:${days}`, (fresh) => api.fabricReport(id, days, fresh), { keep: true });
  return (
    <ReportView
      state={state}
      days={days}
      onDays={onDays}
      onBack={onBack}
      backLabel="My reports"
      summarize={(fresh) => api.fabricSummary(id, days, fresh)}
      actions={
        state.data && (
          <Cmd icon={Pencil} onClick={() => onRefine(state.data)} title="Change this report with AI">
            Refine with AI
          </Cmd>
        )
      }
    />
  );
}
