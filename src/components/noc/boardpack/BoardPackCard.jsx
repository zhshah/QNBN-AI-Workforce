import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Download, Loader2, Mail, Presentation, Printer, Sparkles } from "lucide-react";
import { useLive } from "../../../api.js";
import { nocApi } from "../nocApi.js";
import { dateTime } from "../../qnbn/qnbnKit.jsx";
import "./boardpack.css";

// While a pack is built here its steps move on at a readable pace: the server's step, at most one every STEP_MS.
const STEP_MS = 650;
const TONE = { ok: "is-ok", warn: "is-warn", bad: "is-bad", info: "is-info", ai: "is-ai" };
const SENT_TONE = { sent: "is-ok", queued: "is-info", preview: "is-warn", simulated: "is-warn", failed: "is-bad", not_sent: "is-bad" };
const SENT_LABEL = { sent: "Emailed", queued: "In the outbox", preview: "Email kept as a preview", simulated: "Email recorded", failed: "Email not sent", not_sent: "Email not sent" };
const sizeOf = (bytes) => (!bytes ? "" : bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const pptxHref = (id) => nocApi.href(`boardpack/${encodeURIComponent(id)}/pptx`);
const htmlHref = (id) => nocApi.href(`boardpack/${encodeURIComponent(id)}/html`);

/** A slide in miniature: the pack's layout for its kind, with QNBN's ribbon along the foot. */
function Thumb({ kind, n }) {
  return (
    <div className={`bp-thumb is-${kind}`} aria-hidden="true">
      {kind === "title" ? (
        <>
          <i className="bp-t-logo" />
          <i className="bp-t-big" />
          <i className="bp-t-line" />
          <i className="bp-t-line is-short" />
        </>
      ) : (
        <>
          <i className="bp-t-eyebrow" />
          <i className="bp-t-title" />
          <div className="bp-t-body">
            {kind === "kpis" && Array.from({ length: 8 }, (_, i) => <i key={i} className="bp-t-tile" />)}
            {kind === "chart" && (
              <div className="bp-t-chart">
                {[46, 70, 58, 88, 64, 80].map((h, i) => (
                  <i key={i} style={{ height: `${h}%` }} />
                ))}
              </div>
            )}
            {(kind === "table" || kind === "list") && Array.from({ length: kind === "table" ? 5 : 6 }, (_, i) => <i key={i} className={`bp-t-row${kind === "list" ? " is-list" : ""}`} />)}
            {kind === "two" && (
              <>
                <div className="bp-t-col">
                  {[0, 1, 2].map((i) => (
                    <i key={i} className="bp-t-row" />
                  ))}
                </div>
                <div className="bp-t-col is-accent">
                  {[0, 1, 2].map((i) => (
                    <i key={i} className="bp-t-row" />
                  ))}
                </div>
              </>
            )}
          </div>
        </>
      )}
      <span className="bp-t-ribbon" />
      <span className="bp-t-n">{n}</span>
    </div>
  );
}

function Slides({ slides }) {
  return (
    <ol className="bp-slides">
      {slides.map((s) => (
        <li key={s.n} title={s.note ?? s.title}>
          <Thumb kind={s.kind} n={s.n} />
          <strong>{s.title}</strong>
          {s.note ? <small>{s.note}</small> : null}
        </li>
      ))}
    </ol>
  );
}

/** The pack being built: its steps, done, under way and to come. */
function Progress({ steps, step, by }) {
  return (
    <div className="bp-progress" role="status" aria-live="polite">
      <div className="bp-progress-head">
        <Loader2 size={16} aria-hidden="true" className="bp-spin" />
        <strong>Preparing the monthly board pack</strong>
        {by ? <span className="bp-muted">asked for by {by}</span> : null}
        <span className="bp-muted bp-progress-count">
          {Math.min(step, steps.length)} of {steps.length} steps
        </span>
      </div>
      <div className="bp-bar" aria-hidden="true">
        <span style={{ width: `${(Math.min(step, steps.length) / steps.length) * 100}%` }} />
      </div>
      <ol className="bp-steps">
        {steps.map((label, i) => {
          const state = i < step ? "done" : i === step ? "active" : "waiting";
          return (
            <li key={label} className={`is-${state}`}>
              {state === "done" ? <CheckCircle2 size={15} aria-hidden="true" /> : state === "active" ? <Loader2 size={15} aria-hidden="true" className="bp-spin" /> : <span className="bp-step-dot" aria-hidden="true" />}
              <span>{label}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * The CEO's monthly board pack (Network today → CEO): "Prepare the monthly board pack" builds a QNBN-branded 16:9
 * PowerPoint and its print version from the month's records, with an AI-written narrative; the card shows the steps while
 * it builds, then the slides, the downloads and "Email to the CEO's office", and the packs kept.
 */
export default function BoardPackCard({ onNavigate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [run, setRun] = useState(null);
  const [notice, setNotice] = useState(null);
  const [sending, setSending] = useState(false);

  const refresh = useCallback(
    () =>
      nocApi.get("boardpack").then(
        (d) => {
          setData(d);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    refresh();
  }, [refresh]);
  useLive("noc.boardpack.updated", refresh);

  const stepCount = data?.steps?.length ?? 5;
  const serverStep = data?.building?.step ?? 0;
  const goal = run ? (run.done ? stepCount : Math.max(run.target, serverStep)) : 0;
  useEffect(() => {
    if (!run) return undefined;
    if (run.step < goal) {
      const t = setTimeout(() => setRun((r) => (r ? { ...r, step: r.step + 1 } : r)), STEP_MS);
      return () => clearTimeout(t);
    }
    if (run.done) {
      const t = setTimeout(() => setRun(null), 500);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [run, goal]);

  const prepare = async () => {
    setNotice(null);
    setRun({ step: 0, target: 0, done: false });
    // The steps also arrive live; reading them on a timer keeps the card moving if the live channel is down.
    const poll = setInterval(refresh, 700);
    try {
      const pack = await nocApi.post("boardpack");
      await refresh();
      setRun((r) => (r ? { ...r, done: true } : r));
      setNotice({ tone: "is-ok", text: `${pack.id} is ready: ${pack.slides.length} slides, the narrative ${pack.narrative?.source === "ai" ? "written by the AI workforce" : "written from the facts by rules"}.` });
    } catch (e) {
      setRun(null);
      setNotice({ tone: "is-bad", text: e.message });
    } finally {
      clearInterval(poll);
    }
  };

  const send = async (id) => {
    setSending(true);
    setNotice(null);
    try {
      const r = await nocApi.post(`boardpack/${encodeURIComponent(id)}/send`);
      await refresh();
      setNotice({ tone: SENT_TONE[r.status] ?? "is-info", text: `${r.message}.`, mail: true });
    } catch (e) {
      setNotice({ tone: "is-bad", text: e.message });
    } finally {
      setSending(false);
    }
  };

  const head = (
    <header className="aur-card-head bp-head">
      <Presentation size={16} aria-hidden="true" />
      <div>
        <h3>The monthly board pack</h3>
        <span className="aur-card-sub">
          {data ? `${data.slides.length} slides, QNBN-branded, as PowerPoint and a print version · ` : ""}
          {data?.ai ? "the narrative written by the AI workforce" : "the narrative written from the facts"} · From QNBN's own records and the live network
        </span>
      </div>
      <div className="aur-actions">
        <button type="button" className="aur-btn" disabled={!data || Boolean(run) || Boolean(data?.building)} onClick={prepare}>
          <Sparkles size={15} aria-hidden="true" /> Prepare the monthly board pack
        </button>
      </div>
    </header>
  );

  if (error && !data)
    return (
      <section className="aur-card bp-card" aria-label="The monthly board pack">
        {head}
        <div className="aur-empty">The board packs could not be read: {error}</div>
      </section>
    );
  if (!data)
    return (
      <section className="aur-card bp-card" aria-label="The monthly board pack">
        {head}
        <div className="aur-empty aur-scan">Reading the board packs…</div>
      </section>
    );

  const pack = data.latest;
  const building = run ? { step: run.step, by: null } : data.building ? { step: data.building.step, by: data.building.by } : null;
  const older = data.packs.filter((p) => p.id !== pack?.id);
  const sent = pack?.sent?.[0] ?? null;

  return (
    <section className="aur-card bp-card" aria-label="The monthly board pack">
      {head}
      <div className="aur-card-body bp-body">
        {building ? (
          <Progress steps={data.steps} step={building.step} by={building.by} />
        ) : pack ? (
          <>
            <div className="bp-pack-head">
              <div className="bp-pack-text">
                <div className="bp-meta">
                  <span className="bp-id">{pack.id}</span>
                  <span>{pack.label}</span>
                  <span>
                    prepared {dateTime(pack.createdAt)}
                    {pack.by ? ` by ${pack.by}` : ""}
                  </span>
                  <span className={`aur-badge ${pack.narrative?.source === "ai" ? "is-ai" : "is-muted"}`}>{pack.narrative?.source === "ai" ? "AI narrative" : "Rules narrative"}</span>
                  {sent ? <span className={`aur-badge ${SENT_TONE[sent.status] ?? "is-info"}`}>{SENT_LABEL[sent.status] ?? sent.status}</span> : null}
                </div>
                <h4 className="bp-headline">{pack.headline}</h4>
                <p className="bp-summary">{pack.summary}</p>
              </div>
              <div className="bp-actions">
                <a className="aur-btn" href={pptxHref(pack.id)} download>
                  <Download size={15} aria-hidden="true" /> Download PowerPoint{pack.files?.pptx?.bytes ? ` (${sizeOf(pack.files.pptx.bytes)})` : ""}
                </a>
                <a className="aur-btn is-ghost" href={htmlHref(pack.id)} target="_blank" rel="noreferrer">
                  <Printer size={15} aria-hidden="true" /> Open the print version
                </a>
                <button type="button" className="aur-btn is-ghost" disabled={sending} onClick={() => send(pack.id)}>
                  <Mail size={15} aria-hidden="true" /> {sending ? "Sending…" : "Email to the CEO's office"}
                </button>
              </div>
            </div>
            {notice && (
              <p className={`bp-notice ${notice.tone}`} role="status">
                {notice.text}
                {notice.mail ? (
                  <button type="button" className="bp-link" onClick={() => onNavigate?.("mail")}>
                    Open Mail
                  </button>
                ) : null}
              </p>
            )}
            <div className="bp-kpis">
              {pack.kpis.map((k) => (
                <div key={k.label} className={`bp-kpi ${TONE[k.tone] ?? ""}`}>
                  <span>{k.label}</span>
                  <strong>{k.value}</strong>
                  {k.note ? <small>{k.note}</small> : null}
                </div>
              ))}
            </div>
            <div className="bp-split">
              <Slides slides={pack.slides} />
              <aside className="bp-board" aria-label="For the board">
                <h4>For the board's decision</h4>
                <ol>
                  {pack.decisions.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ol>
                {pack.concerns?.length ? (
                  <>
                    <h4>Watch</h4>
                    <ul>
                      {pack.concerns.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </aside>
            </div>
          </>
        ) : (
          <div className="bp-empty">
            <p>
              No pack yet this month. <strong>Prepare the monthly board pack</strong> and the AI workforce reads the month's revenue, network performance against the CRA's targets, major incidents and their reasons for outage, client health, revenue assurance and GBI's international network, writes the narrative and builds the slides:
            </p>
            <Slides slides={data.slides} />
          </div>
        )}
        {notice && !pack && !building ? (
          <p className={`bp-notice ${notice.tone}`} role="status">
            {notice.text}
          </p>
        ) : null}
        {older.length > 0 && (
          <div className="bp-older">
            <h4>Earlier packs</h4>
            <ul>
              {older.slice(0, 6).map((p) => (
                <li key={p.id}>
                  <span className="bp-id">{p.id}</span>
                  <span className="bp-older-text">
                    {p.label} · {dateTime(p.createdAt)}
                    {p.by ? ` · ${p.by}` : ""} · {p.narrative?.source === "ai" ? "AI narrative" : "rules narrative"}
                    {p.sent ? ` · ${(SENT_LABEL[p.sent.status] ?? p.sent.status).toLowerCase()}` : ""}
                  </span>
                  <a className="bp-link" href={pptxHref(p.id)} download>
                    PowerPoint{p.bytes ? ` (${sizeOf(p.bytes)})` : ""}
                  </a>
                  <a className="bp-link" href={htmlHref(p.id)} target="_blank" rel="noreferrer">
                    Print version
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
