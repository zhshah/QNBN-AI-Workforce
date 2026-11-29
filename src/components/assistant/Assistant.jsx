import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, Check, ChevronDown, CircleAlert, CircleCheck, Copy, ExternalLink, ListTree, LoaderCircle, RotateCcw, ShieldAlert, ShieldCheck, Sparkles, Square, SquarePen, X } from "lucide-react";
import { useBranding } from "../../branding.jsx";
import { noEmoji } from "../../format.js";
import { Chart } from "../fabric/charts.jsx";
import { fmt, when } from "../fabric/fabKit.jsx";
import { assistant, useAssistant, useAssistantStatus } from "./assistantStore.js";
import { ORDER, SOURCES, starters, TELECOM_ORDER } from "./sources.js";
import { SourceMark } from "./SourceMark.jsx";
import { VisualBlock } from "../visuals/VisualBlock.jsx";
import "./assistant.css";

export { SourceMark };

export const ASK_SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘J" : "Ctrl J";

const PHASE = { planning: "Choosing where to look…", thinking: "Reading what came back…", answering: "Writing the answer…" };
const QUERY_LABEL = { fabric: "KQL", search: "search", d365: "Dataverse query", sql: "query", ops: "query", ledger: "query", iot: "query" };
const OPEN_IN = { d365: "Open in Dynamics 365", fabric: "Open in Microsoft Fabric" };
const APP_LINK = { mission: "Open the mission", guest: "Open the guest", conversation: "Open the conversation" };
const NUMERIC = new Set(["int", "long", "real", "decimal", "double"]);
const secs = (ms) => (ms == null ? "" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const plural = (n, word, many = `${word}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? word : many}`;


/** The systems the assistant reads, each with whether it is connected here. */
function SourceStrip({ status, compact = false }) {
  const byKind = new Map((status?.sources ?? []).map((s) => [s.kind, s]));
  const order = status?.edition === "telecom" ? TELECOM_ORDER : ORDER;
  return (
    <ul className={`asst-sources${compact ? " is-compact" : ""}`} aria-label="Sources the assistant reads">
      {order.filter((kind) => !status || byKind.has(kind)).map((kind) => {
        const s = byKind.get(kind);
        const off = status && s && !s.connected;
        return (
          <li key={kind} className={off ? "is-off" : undefined} title={`${SOURCES[kind].name}: ${s?.detail ?? SOURCES[kind].what}${off ? " (not connected)" : ""}`}>
            <SourceMark kind={kind} size={compact ? 22 : 24} />
            {!compact && (
              <span>
                <b>{SOURCES[kind].short}</b>
                <small>{off ? "not connected" : SOURCES[kind].what}</small>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Questions to start with, by source; the ones for a system that isn't connected here are left out. */
function Starters({ status, guest, onAsk, layout = "list", disabled }) {
  const off = new Set((status?.sources ?? []).filter((s) => !s.connected).map((s) => s.kind));
  const groups = starters(guest, status?.edition).filter((g) => !off.has(g.kind));
  if (layout === "pills") {
    return (
      <div className="asst-pills">
        {groups.flatMap((g) =>
          g.questions.map((q) => (
            <button key={q} type="button" className="asst-pill" disabled={disabled} onClick={() => onAsk(q)} title={g.kind === "cross" ? "Across systems" : SOURCES[g.kind].name}>
              <SourceMark kind={g.kind} size={18} />
              {q}
            </button>
          )),
        )}
      </div>
    );
  }
  return (
    <div className="asst-starters">
      {groups.map((g) => (
        <div key={g.kind} className="asst-starter-group">
          <span className="asst-starter-head">
            <SourceMark kind={g.kind} size={18} />
            {g.kind === "cross" ? "Across systems" : SOURCES[g.kind].name}
          </span>
          <button type="button" className="asst-starter" disabled={disabled} onClick={() => onAsk(g.questions[0])}>
            {g.questions[0]}
          </button>
        </div>
      ))}
    </div>
  );
}

/** The answer: paragraphs and bullet lines, **bold** figures and [n] markers that open their source. */
export function Rich({ text, citations, onCite }) {
  const inline = (part, key) =>
    part.split(/(\*\*[^*\n]+\*\*|\[\d{1,3}\])/g).map((bit, i) => {
      if (/^\*\*[^*\n]+\*\*$/.test(bit)) return <strong key={`${key}-${i}`}>{inline(bit.slice(2, -2), `${key}-${i}`)}</strong>;
      const ref = /^\[(\d{1,3})\]$/.exec(bit);
      if (!ref) return bit;
      const n = Number(ref[1]);
      const c = citations[n - 1];
      if (!c) return null;
      return (
        <button key={`${key}-${i}`} type="button" className="asst-cite" style={{ "--c": SOURCES[c.kind]?.color }} onClick={() => onCite(n)} title={`${c.source}: ${c.title}`} aria-label={`Source ${n}: ${c.system}, ${c.title}`}>
          {n}
        </button>
      );
    });
  const blocks = [];
  for (const raw of noEmoji(text).split("\n")) {
    const line = raw.trim();
    if (!line) {
      blocks.push(null);
      continue;
    }
    const item = /^(?:[-•*]|(\d+)[.)])\s+(.*)$/.exec(line);
    const last = blocks.at(-1);
    if (item) {
      const ordered = Boolean(item[1]);
      if (last?.list && last.ordered === ordered) last.items.push(item[2]);
      else blocks.push({ list: true, ordered, items: [item[2]] });
    } else blocks.push({ text: line });
  }
  return (
    <div className="asst-answer">
      {blocks.filter(Boolean).map((b, i) => {
        if (!b.list) return <p key={i}>{inline(b.text, i)}</p>;
        const List = b.ordered ? "ol" : "ul";
        return (
          <List key={i}>
            {b.items.map((item, k) => (
              <li key={k}>{inline(item, `${i}-${k}`)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}

function cellText(value, column, formats) {
  if (value == null || value === "") return "–";
  if (NUMERIC.has(column.type)) return fmt(Number(value), formats?.[column.name] ?? null);
  if (column.type === "datetime") return when(value);
  return String(value);
}

const label = (name) => name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/ (\w)/g, (_, c) => ` ${c.toLowerCase()}`);

/** A table too wide for the panel, as rows: the first text column as the line, the other columns beneath it. */
function RowList({ v }) {
  const [all, setAll] = useState(false);
  const main = v.columns.find((c) => !NUMERIC.has(c.type) && c.type !== "datetime") ?? v.columns[0];
  const rest = v.columns.filter((c) => c !== main);
  // A count says what it counts ("Nights 3"); money and shares speak for themselves.
  const meta = (row, c) => {
    const text = cellText(row[c.name], c, v.formats);
    if (text === "–") return null;
    return NUMERIC.has(c.type) && !["qar", "pct"].includes(v.formats?.[c.name]) ? `${label(c.name)} ${text}` : text;
  };
  const shown = all ? v.rows : v.rows.slice(0, 8);
  return (
    <>
      <ol className="asst-rows">
        {shown.map((row, i) => (
          <li key={i}>
            <strong>{cellText(row[main.name], main, v.formats)}</strong>
            <small>{rest.map((c) => meta(row, c)).filter(Boolean).join(" · ")}</small>
          </li>
        ))}
      </ol>
      {v.rows.length > 8 && (
        <button type="button" className="asst-link asst-more" onClick={() => setAll((x) => !x)}>
          {all ? "Show fewer" : `Show all ${v.rows.length}`}
        </button>
      )}
    </>
  );
}

/** The data behind the answer: a figure, a few facts, or the chart or table the tool chose (the Fabric tab's charts). */
function Visual({ v }) {
  if (!v || (!v.rows?.length && v.type !== "number")) return null;
  const source = SOURCES[v.kind];
  const head = (
    <header className="asst-visual-head">
      {v.kind && <SourceMark kind={v.kind} size={18} />}
      <strong>{v.title}</strong>
      <small>{v.type === "number" ? source?.name : `${plural(v.rows.length, "row")}${source ? ` · ${source.name}` : ""}`}</small>
    </header>
  );
  if (v.type === "number") {
    return (
      <figure className="asst-visual">
        {head}
        <p className="asst-figure">
          <b>{fmt(Number(v.value), v.format)}</b>
          {v.label && <small>{v.label}</small>}
        </p>
      </figure>
    );
  }
  if (v.type === "table" && v.rows.length === 1 && v.columns.length <= 8) {
    return (
      <figure className="asst-visual">
        {head}
        <dl className="asst-facts">
          {v.columns.map((c) => (
            <div key={c.name}>
              <dt>{c.name.replace(/([a-z])([A-Z])/g, "$1 $2")}</dt>
              <dd>{cellText(v.rows[0][c.name], c, v.formats)}</dd>
            </div>
          ))}
        </dl>
      </figure>
    );
  }
  return (
    <figure className="asst-visual">
      {head}
      {v.type === "table" && v.columns.length > 4 ? (
        <RowList v={v} />
      ) : (
        <div className="fab asst-chart">
          <Chart v={v} />
        </div>
      )}
    </figure>
  );
}

/** One source of the answer: what it is and where it lives; opened, the query that read it and links into the system. */
export function Citation({ c, open, onToggle, onOpenApp, id }) {
  const s = SOURCES[c.kind];
  return (
    <li id={id} data-cite={c.id} className={`asst-source${open ? " is-open" : ""}${c.cited ? "" : " is-checked"}`}>
      <button type="button" className="asst-source-head" aria-expanded={open} onClick={onToggle}>
        <span className="asst-source-n" style={{ "--c": s?.color }}>
          {c.id}
        </span>
        <SourceMark kind={c.kind} size={20} />
        <span className="asst-source-text">
          <small>{c.source}</small>
          <strong>{c.title}</strong>
        </span>
        <ChevronDown className="asst-caret" size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className="asst-source-body">
          {c.detail && <p>{c.detail}</p>}
          {c.query && (
            <div className="asst-query">
              <span>{c.kind === "fabric" ? "KQL run on the Eventhouse" : c.kind === "search" ? "Search request" : "Query"}</span>
              <pre className="asst-code">
                <code>{c.query}</code>
              </pre>
            </div>
          )}
          {(c.location || c.score != null) && (
            <p className="asst-source-meta">
              {c.location && <>Document {c.location}</>}
              {c.score != null && <> · relevance {c.score}</>}
            </p>
          )}
          {(c.link || c.app) && (
            <div className="asst-source-actions">
              {c.app && APP_LINK[c.app.kind] && (
                <button type="button" className="asst-btn" onClick={() => onOpenApp(c.app)}>
                  {APP_LINK[c.app.kind]} <span className="asst-mono">{c.app.id}</span>
                </button>
              )}
              {c.link && (
                <a className="asst-btn" href={c.link} target="_blank" rel="noreferrer">
                  {OPEN_IN[c.kind] ?? "Open the source"} <ExternalLink size={13} aria-hidden="true" />
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function StepRow({ step }) {
  const [open, setOpen] = useState(false);
  const Icon = step.status === "running" ? LoaderCircle : step.status === "error" ? CircleAlert : CircleCheck;
  return (
    <li className={`asst-step is-${step.status}`}>
      <SourceMark kind={step.kind} size={20} />
      <div className="asst-step-main">
        <span className="asst-step-label">
          <b>{step.label}</b>
          <small>{step.system}</small>
        </span>
        {step.args && <span className="asst-step-args">{step.args}</span>}
        {step.error && <span className="asst-step-error">{step.error}</span>}
        {step.query && (
          <button type="button" className="asst-link" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Hide" : "Show"} the {QUERY_LABEL[step.kind] ?? "query"}
          </button>
        )}
        {open && step.query && (
          <pre className="asst-code">
            <code>{step.query}</code>
          </pre>
        )}
      </div>
      <span className="asst-step-meta">
        {step.status === "done" && step.rows != null && <small>{plural(step.rows, "row")}</small>}
        {step.status !== "running" && <small>{secs(step.ms)}</small>}
        <Icon size={15} className={step.status === "running" ? "spin" : undefined} aria-label={step.status === "running" ? "running" : step.status === "error" ? "failed" : "done"} />
      </span>
    </li>
  );
}

/** The figures in the answer checked against the data the tools returned, and text in the records that read like an order. */
function Checks({ result }) {
  const g = result.grounding;
  return (
    <div className="asst-checks">
      {g.total > 0 &&
        (g.matched === g.total ? (
          <span className="asst-check is-ok">
            <ShieldCheck size={14} aria-hidden="true" /> {g.total === 1 ? "The figure in this answer matches" : `All ${g.total} figures in this answer match`} the source data
          </span>
        ) : (
          <span className="asst-check is-warn" title={g.unmatched.length ? `Not found in the data: ${g.unmatched.join(", ")}` : undefined}>
            <CircleAlert size={14} aria-hidden="true" /> {g.matched} of {g.total} figures traced to the source data{g.unmatched.length ? ` · not found: ${g.unmatched.join(", ")}` : ""}
          </span>
        ))}
      {result.flagged > 0 && (
        <span className="asst-check is-shield">
          <ShieldAlert size={14} aria-hidden="true" /> {result.flagged === 1 ? "1 passage" : `${result.flagged} passages`} in the records read like instructions: treated as data, not followed
        </span>
      )}
    </div>
  );
}

function copyText(result) {
  const sources = result.citations.map((c) => `[${c.id}] ${c.source} — ${c.title}`).join("\n");
  return `${result.answer.replace(/\*\*/g, "")}${sources ? `\n\nSources:\n${sources}` : ""}`;
}

function Turn({ turn, onOpenApp, last }) {
  const [openCite, setOpenCite] = useState(null);
  const [copied, setCopied] = useState(false);
  const [trace, setTrace] = useState(false);
  const box = useRef(null);
  const r = turn.result;
  const showCite = (n) => {
    setOpenCite(n);
    requestAnimationFrame(() => {
      const item = box.current?.querySelector(`[data-cite="${n}"]`);
      item?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      item?.classList.remove("is-flash");
      void item?.offsetWidth;
      item?.classList.add("is-flash");
    });
  };
  const copy = () =>
    navigator.clipboard?.writeText(copyText(r)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }, () => {});
  const cited = r?.citations.filter((c) => c.cited) ?? [];
  const reading = turn.steps.filter((s) => s.status === "running").length;
  return (
    <article className="asst-turn" ref={box} aria-label={turn.question}>
      <p className="asst-q">{turn.question}</p>
      <div className="asst-a">
        {turn.status === "running" && (
          <div className="asst-progress" role="status">
            <span className="asst-phase">
              <Sparkles size={14} aria-hidden="true" className="asst-pulse" />
              {reading ? `Reading ${reading === 1 ? "a source" : `${reading} sources at once`}…` : (PHASE[turn.phase] ?? "Working…")}
            </span>
            {turn.steps.length > 0 && (
              <ol className="asst-steps">
                {turn.steps.map((s) => (
                  <StepRow key={s.index} step={s} />
                ))}
              </ol>
            )}
          </div>
        )}
        {turn.status === "error" && (
          <div className="asst-problem" role="alert">
            <CircleAlert size={15} aria-hidden="true" />
            <span>{turn.error}</span>
            {last && (
              <button type="button" className="asst-btn" onClick={() => assistant.ask(turn.question)}>
                <RotateCcw size={13} aria-hidden="true" /> Ask again
              </button>
            )}
          </div>
        )}
        {turn.status === "stopped" && (
          <div className="asst-problem is-muted">
            <Square size={13} aria-hidden="true" />
            <span>Stopped before the answer.</span>
            {last && (
              <button type="button" className="asst-btn" onClick={() => assistant.ask(turn.question)}>
                <RotateCcw size={13} aria-hidden="true" /> Ask again
              </button>
            )}
          </div>
        )}
        {r && (
          <>
            <Rich text={r.answer} citations={r.citations} onCite={showCite} />
            {r.visuals?.length ? (
        <div className="asst-visuals">
          {/* Tables and single figures keep the panel's own layouts (a wide table as rows, one row as facts). */}
          {r.visuals.map((v, i) => (["table", "number"].includes(v.type) ? <Visual key={`${v.type}-${i}`} v={v} /> : <VisualBlock key={`${v.type}-${i}`} v={v} animate={last} onOpenMap={(target) => onOpenApp?.({ kind: "network", id: target })} />))}
        </div>
      ) : (
        <Visual v={r.visual} />
      )}
            <Checks result={r} />
            {r.citations.length > 0 && (
              <section className="asst-sources-list" aria-label="Sources">
                <h4>{cited.length ? `Sources · ${cited.length}` : "Sources checked"}</h4>
                <ol>
                  {r.citations.map((c) => (
                    <Citation key={c.id} c={c} id={`asst-src-${turn.id}-${c.id}`} open={openCite === c.id} onToggle={() => setOpenCite((n) => (n === c.id ? null : c.id))} onOpenApp={onOpenApp} />
                  ))}
                </ol>
              </section>
            )}
            <section className="asst-trace">
              <button type="button" className="asst-trace-head" aria-expanded={trace} onClick={() => setTrace((v) => !v)}>
                <ListTree size={14} aria-hidden="true" />
                How I found this
                <small>
                  {plural(r.steps.length, "step")} · {secs(r.ms)}
                </small>
                <ChevronDown className="asst-caret" size={14} aria-hidden="true" />
              </button>
              {trace && (
                <ol className="asst-steps">
                  {r.steps.map((s) => (
                    <StepRow key={s.index} step={s} />
                  ))}
                </ol>
              )}
            </section>
            <footer className="asst-foot">
              <span title="The model that chose the sources and wrote the answer">Azure OpenAI · {r.model}</span>
              <button type="button" className="asst-icon-btn" onClick={copy} title="Copy the answer with its sources" aria-label="Copy the answer with its sources">
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              </button>
            </footer>
          </>
        )}
      </div>
    </article>
  );
}

/** The question box: Enter asks, Shift+Enter starts a new line; while an answer is on its way, Stop. */
function Composer({ inputRef, placeholder, running, disabled }) {
  const [text, setText] = useState("");
  const grow = (el) => {
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  };
  const send = () => {
    if (running || text.trim().length < 2) return;
    assistant.ask(text);
    setText("");
    requestAnimationFrame(() => inputRef.current && grow(inputRef.current));
  };
  return (
    <form
      className="asst-compose"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <textarea
        ref={inputRef}
        rows={1}
        value={text}
        maxLength={500}
        placeholder={placeholder}
        aria-label="Your question"
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          grow(e.target);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
      />
      {running ? (
        <button type="button" className="asst-send is-stop" onClick={() => assistant.stop()} title="Stop" aria-label="Stop the answer">
          <Square size={13} fill="currentColor" aria-hidden="true" />
        </button>
      ) : (
        <button type="submit" className="asst-send" disabled={disabled || text.trim().length < 2} title="Ask (Enter)" aria-label="Ask">
          <ArrowUp size={17} aria-hidden="true" />
        </button>
      )}
    </form>
  );
}

/**
 * Ask {brand}: a side panel beside the page (not over a dialog), from the top bar, Ctrl+J or the command palette. Each
 * answer names its sources: numbered markers open the source with the query that read it and a link into the system.
 */
export function AssistantPanel({ guest, onOpenApp }) {
  const { open, turns, focus } = useAssistant();
  const status = useAssistantStatus();
  const branding = useBranding();
  const short = branding?.identity.shortName ?? "";
  const inputRef = useRef(null);
  const bodyRef = useRef(null);
  const returnTo = useRef(null);
  const stick = useRef(true);
  const running = turns.some((t) => t.status === "running");
  const ready = status?.ready !== false;

  useEffect(() => {
    if (!open) return;
    if (!returnTo.current) returnTo.current = document.activeElement;
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open, focus]);

  // New and growing answers stay in view, unless the reader scrolled up to an earlier one; the welcome stays at the top.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (el && stick.current && turns.length) el.scrollTop = el.scrollHeight;
  }, [turns, open]);
  const lastId = turns.at(-1)?.id;
  useEffect(() => {
    stick.current = true;
  }, [lastId]);

  const close = () => {
    assistant.close();
    const back = returnTo.current;
    returnTo.current = null;
    if (back?.isConnected && !back.closest?.(".asst-panel")) back.focus?.();
  };
  const openApp = (link) => {
    assistant.close();
    returnTo.current = null;
    onOpenApp?.(link);
  };

  if (!open) return null;
  return (
    <aside
      className="asst-panel"
      aria-label={`Ask ${short}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
    >
      <header className="asst-head">
        <span className="asst-head-mark" aria-hidden="true">
          <Sparkles size={17} />
        </span>
        <span className="asst-head-text">
          <strong>Ask {short}</strong>
          <small>One question, every system · every answer names its sources</small>
        </span>
        <button type="button" className="asst-icon-btn" onClick={() => assistant.clear()} disabled={!turns.length} title="New conversation" aria-label="New conversation">
          <SquarePen size={16} aria-hidden="true" />
        </button>
        <button type="button" className="asst-icon-btn" onClick={close} title="Close (Esc)" aria-label="Close the assistant">
          <X size={17} aria-hidden="true" />
        </button>
      </header>
      <SourceStrip status={status} compact />
      <div
        className="asst-body"
        ref={bodyRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {turns.length ? (
          turns.map((t) => <Turn key={t.id} turn={t} last={t.id === lastId} onOpenApp={openApp} />)
        ) : (
          <div className="asst-welcome">
            <h3>What would you like to know?</h3>
            <p>Ask about guests, bookings, revenue, cases, missions or the building. I read the systems above and say where every figure comes from. I only read: nothing is changed.</p>
            <Starters status={status} guest={guest} onAsk={(q) => assistant.ask(q)} disabled={!ready} />
          </div>
        )}
      </div>
      <Composer inputRef={inputRef} running={running} disabled={!ready} placeholder={ready ? `Ask ${short} anything…` : "The AI model is not set up (Admin › AI control center)"} />
      <p className="asst-note">
        Read-only · {ASK_SHORTCUT} opens and closes · answers can be wrong: check the sources
      </p>
    </aside>
  );
}

/** Hotel today's section: the question box, the systems it reads and questions to start with; answers open in the panel. `questions`: an edition's own questions to start with (they read its records). */
export function AssistantSection({ guest, placeholder = null, questions = null }) {
  const status = useAssistantStatus();
  const { turns } = useAssistant();
  const branding = useBranding();
  const short = branding?.identity.shortName ?? "";
  const [text, setText] = useState("");
  const running = turns.some((t) => t.status === "running");
  const ready = status?.ready !== false;
  const last = turns.filter((t) => t.status === "done").at(-1);
  const ask = (q) => {
    if (running || q.trim().length < 2) return;
    assistant.open(q);
    setText("");
  };
  return (
    <section className="asst-band" aria-label={`Ask ${short}`}>
      <div className="asst-band-top">
        <span className="asst-head-mark is-large" aria-hidden="true">
          <Sparkles size={22} />
        </span>
        <div className="asst-band-intro">
          <h3>
            Ask {short}
            <span className="asst-band-tag">AI assistant</span>
          </h3>
          <p>One question, every system: the AI reads Azure AI Search, Microsoft Fabric, Dynamics 365, Azure SQL and the live operations, and names the source of every figure.</p>
        </div>
        <form
          className="asst-band-form"
          onSubmit={(e) => {
            e.preventDefault();
            ask(text);
          }}
        >
          <Sparkles size={16} aria-hidden="true" />
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder={ready ? (placeholder ?? "Ask about guests, bookings, revenue, cases, missions or the building…") : "The AI model is not set up (Admin › AI control center)"} aria-label={`Question for Ask ${short}`} disabled={!ready} />
          <kbd className="asst-kbd">{ASK_SHORTCUT}</kbd>
          <button type="submit" className="btn-primary" disabled={!ready || running || text.trim().length < 2}>
            {running ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <ArrowUp size={15} aria-hidden="true" />} Ask
          </button>
        </form>
      </div>
      <SourceStrip status={status} />
      {questions?.length ? (
        <div className="asst-pills">
          {questions.map((q) => (
            <button key={q} type="button" className="asst-pill" disabled={!ready || running} onClick={() => ask(q)} title="Reads the records in Dynamics 365">
              <SourceMark kind="d365" size={18} />
              {q}
            </button>
          ))}
        </div>
      ) : (
        <Starters status={status} guest={guest} onAsk={ask} layout="pills" disabled={!ready || running} />
      )}
      {last && (
        <button type="button" className="asst-band-last" onClick={() => assistant.open()}>
          <span>Last answer</span>
          <strong>{last.question}</strong>
          <small>Open the conversation</small>
        </button>
      )}
    </section>
  );
}
