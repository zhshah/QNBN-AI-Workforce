import { Fragment, useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { CircleAlert, Inbox, RefreshCw } from "lucide-react";
import { money, useAiLive } from "./aiApi.js";

/**
 * Admin › AI control center: the kit its tabs share (styles in ai.css). Keep these exports stable: the figures' tabs
 * and the settings' tabs both use them.
 *
 * Data
 *   useAiQuery(load, deps, { live, pollMs }) → { data, error, loading, at, reload }  load() returns a promise (an aiApi
 *       call); read again when `deps` change, on "Read again" in the header (refreshAi), and with `live` when the AI
 *       figures change (useAiLive) or every `pollMs` while the page is shown. The last data stays while it reads again.
 *   refreshAi()                         every query on the page reads again
 *   useAiFreshness() → { live, at }     whether the open tab follows the figures live, and when they were last read
 *   useSize() → [ref, { width, height }]  an element's size (charts)
 * Formats (with aiApi.js's money, tokens, count, ms, pct, when, clock)
 *   inCurrency(usd, currency) → number   compact(n) → "1.2K"   moneyShort(usd, currency) → "QAR 1.2K"
 *   moneyFine(usd, currency) → money() with two significant digits under a hundredth (one call's cost)
 *   moneyIn(amount, code) → "USD 12.30"  qarToUsd(qar, currency)   duration(ms) → "850 ms", "2.4 s"
 *   minutes(n) → "12.5 min"   sentence(text) → the text ending in a full stop
 *   keyLabel(key) / keyLong(key): a series key (YYYY-MM-DD, YYYY-MM or an hour 0-23) in short and in full
 * Frames
 *   Card({ title, icon, sub, actions, children, className, id })        a titled card
 *   Kpi({ label, value, sub, icon, tone, spark, children, title })      a figure tile
 *   Guide({ tone: info|warn|bad|ok, icon, title, children, action })    a calm note
 *   Empty({ icon, title, children, action })   ErrorState({ error, onRetry, title })   Skeleton({ kpis, blocks })
 *   Facts({ items: [[term, value]] })          a definition list
 *   Prose({ text })                             plain text with paragraphs, lists and **bold** shown as such
 * Bits
 *   Chip({ tone: ok|warn|bad|info|muted|ai|live, icon, children, title })   LiveDot({ on })
 *   StatusChip({ status, reason })   an AI call's end      HealthChip({ state })   a service's state
 *   Segmented({ label, value, options: [{ value, label, icon?, title? }], onChange })   a radio group of buttons
 *   ShareBar({ value: 0..1, color })   TipLines({ title, lines: [[label, value, color?]] })
 * Charts (SVG)
 *   Ring({ value: 0..1, ghost: 0..1, tone, size, label, children })     a gauge ring (ghost: a lighter arc beyond)
 *   Meter({ value, max, tone, ghost, markers: [{ at: 0..1, label }], label })   a bar gauge
 *   Sparkline({ values, tone, height, label })
 *   Columns({ rows: [{ key, total, parts?, partial? }], series?: [{ id, label, color }], height, fill, axis, xLabel, tooltip, label })
 *   HBars({ rows: [{ key, label, value, text, note, color }], onPick, label })
 * Words
 *   STATUS, HEALTH, REASONS, FINISH, TAB_LABELS, GROUP_LABELS, groupColor(groupId)
 */

// ---------- data ----------

const bus = new EventTarget();
const freshness = { live: 0, at: null, snap: { live: false, at: null }, subs: new Set() };
function publish() {
  freshness.snap = { live: freshness.live > 0, at: freshness.live > 0 ? freshness.at : null };
  for (const f of freshness.subs) f();
}
const subscribe = (f) => {
  freshness.subs.add(f);
  return () => freshness.subs.delete(f);
};

/** Every query on the page reads again (the header's "Read again"). */
export const refreshAi = () => bus.dispatchEvent(new Event("refresh"));

/** Whether the open tab follows the figures live, and when they were last read (the header's live mark). */
export const useAiFreshness = () => useSyncExternalStore(subscribe, () => freshness.snap);

/** A call to the server with its state: see the kit's description above. */
export function useAiQuery(load, deps = [], { live = false, pollMs = 0 } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: true, at: null });
  const loader = useRef(load);
  loader.current = load;
  const following = useRef(live);
  following.current = live;
  const seq = useRef(0);
  const reload = useCallback(() => {
    const n = ++seq.current;
    setState((s) => (s.loading ? s : { ...s, loading: true }));
    return Promise.resolve()
      .then(() => loader.current())
      .then(
        (data) => {
          if (n !== seq.current) return;
          const at = Date.now();
          setState({ data, error: null, loading: false, at });
          if (following.current) {
            freshness.at = at;
            publish();
          }
        },
        (error) => {
          if (n === seq.current) setState((s) => ({ ...s, error, loading: false }));
        },
      );
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), deps);
  useAiLive(() => following.current && reload());
  useEffect(() => {
    const again = () => reload();
    bus.addEventListener("refresh", again);
    return () => bus.removeEventListener("refresh", again);
  }, [reload]);
  useEffect(() => {
    if (!live) return undefined;
    freshness.live += 1;
    publish();
    return () => {
      freshness.live -= 1;
      publish();
    };
  }, [live]);
  useEffect(() => {
    if (!pollMs) return undefined;
    const timer = setInterval(() => document.visibilityState === "visible" && reload(), pollMs);
    return () => clearInterval(timer);
  }, [pollMs, reload]);
  return { ...state, reload };
}

/** An element's size, followed as it changes. */
export function useSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observer = useRef(null);
  const ref = useCallback((el) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((s) => (Math.abs(s.width - width) < 0.5 && Math.abs(s.height - height) < 0.5 ? s : { width, height }));
    });
    ro.observe(el);
    observer.current = ro;
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [ref, size];
}

// ---------- formats ----------

const nf = (digits = 0) => new Intl.NumberFormat("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
const rate = (currency) => Number(currency?.qarPerUsd) || 3.64;

/** US dollars in the currency chosen in Budget (a number). */
export const inCurrency = (usd, currency) => (Number(usd) || 0) * (currency?.code === "USD" ? 1 : rate(currency));
/** Riyals (the value figures) back to US dollars, for money(). */
export const qarToUsd = (qar, currency) => (Number(qar) || 0) / rate(currency);

/** A number in short: 950, 12.5, 1.2K, 3.4M (axes and tight places). */
export function compact(n) {
  const v = Number(n) || 0;
  const a = Math.abs(v);
  if (a >= 1e9) return `${nf(1).format(v / 1e9)}B`;
  if (a >= 1e6) return `${nf(1).format(v / 1e6)}M`;
  if (a >= 1e3) return `${nf(a >= 1e4 ? 0 : 1).format(v / 1e3)}K`;
  if (a >= 10 || a === 0) return nf().format(v);
  return nf(a >= 1 ? 1 : 2).format(v);
}

/** Money in short in the chosen currency: "QAR 1.2K". */
export const moneyShort = (usd, currency) => `${currency?.code === "USD" ? "USD" : "QAR"} ${compact(inCurrency(usd, currency))}`;

/** One call's money: as money() does, but an amount under a hundredth keeps two significant digits ("QAR 0.00042"). */
export function moneyFine(usd, currency) {
  const v = inCurrency(usd, currency);
  if (!v || Math.abs(v) >= 0.01) return money(usd, currency);
  return `${currency?.code === "USD" ? "USD" : "QAR"} ${v.toLocaleString("en-US", { maximumSignificantDigits: 2 })}`;
}

/** An amount already in a currency (Azure's billing currency): "USD 1,234", "QAR 12.30". */
export function moneyIn(amount, code = "USD") {
  const v = Number(amount) || 0;
  const a = Math.abs(v);
  return `${code} ${nf(a >= 100 ? 0 : a >= 1 ? 2 : a > 0 ? 3 : 0).format(v)}`;
}

/** A time in short: "850 ms", "2.4 s", "1.5 min". */
export function duration(n) {
  if (n == null || !Number.isFinite(Number(n))) return "—";
  const v = Number(n);
  if (v < 1000) return `${nf().format(v)} ms`;
  if (v < 60_000) return `${nf(v < 10_000 ? 1 : 0).format(v / 1000)} s`;
  return `${nf(1).format(v / 60_000)} min`;
}

/** Voice minutes: "0.4 min", "12.5 min", "1,240 min". */
export function minutes(n) {
  const v = Number(n) || 0;
  return `${nf(v > 0 && v < 10 ? 1 : 0).format(v)} min`;
}

/** A message as a sentence (a full stop added when it has none), to put another one after it. */
export const sentence = (text) => {
  const t = String(text ?? "").trim();
  return !t || /[.!?…:]$/.test(t) ? t : `${t}.`;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const asDate = (key) => new Date(`${key}${MONTH.test(key) ? "-15" : ""}T12:00:00Z`);
const hour = (h) => `${String(Number(h)).padStart(2, "0")}:00`;

/** A series key in short: "21 Nov", "Nov 26", "14:00". */
export function keyLabel(key) {
  const k = String(key);
  if (DAY.test(k)) return asDate(k).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  if (MONTH.test(k)) return asDate(k).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
  return /^\d{1,2}$/.test(k) ? hour(k) : k;
}

/** A series key in full: "Sat 21 Nov 2026", "November 2026", "14:00 – 15:00". */
export function keyLong(key) {
  const k = String(key);
  if (DAY.test(k)) return asDate(k).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  if (MONTH.test(k)) return asDate(k).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return /^\d{1,2}$/.test(k) ? `${hour(k)} – ${hour((Number(k) + 1) % 24)}` : k;
}

// ---------- words ----------

/** An AI call's end: [tone, word]. */
export const STATUS = {
  ok: ["ok", "Completed"],
  error: ["bad", "Error"],
  timeout: ["bad", "Timed out"],
  throttled: ["warn", "Throttled"],
  filtered: ["warn", "Filtered"],
  blocked: ["muted", "Refused"],
};
/** Why a part may not use AI now. */
export const REASONS = { off: "Switched off", paused: "AI paused", budget: "Budget spent", "daily-cap": "Daily cap reached", "daily-total": "Platform's daily cap reached" };
/** How a model's answer ended. */
export const FINISH = { stop: "Finished", length: "Cut short at the output limit", tool_calls: "Asked for its tools", content_filter: "Stopped by content safety", function_call: "Asked for its tools" };
/** A service's state (as Monitoring & alerts words it): [tone, word]. */
export const HEALTH = { ok: ["ok", "Working"], degraded: ["warn", "Degraded"], down: ["bad", "Interrupted"], off: ["muted", "Off"], muted: ["muted", "Muted"], unknown: ["muted", "Not checked yet"] };
/** The tabs by their IDs (buttons that open another tab). */
export const TAB_LABELS = { overview: "Overview", usage: "Usage & cost", calls: "AI calls", workloads: "Workloads", models: "Models", budget: "Budget & alerts", prices: "Prices", voice: "Voice", playground: "Playground", advisor: "Advisor", governance: "Governance" };
/** The groups of parts of the app (server/ai-control.js WORKLOAD_GROUPS). */
export const GROUP_LABELS = { conversations: "Conversations", agents: "Agents & automation", insights: "Insights & reports", knowledge: "Knowledge", voice: "Voice (Voice Live)", platform: "Administration" };
/** A group's colour (CSS variables in ai.css, for the light and dark looks). */
export const groupColor = (id) => `var(--aic-g-${GROUP_LABELS[id] ? id : "other"})`;

// ---------- frames ----------

const safeId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, "");

/** A titled card. */
export function Card({ title, icon: Icon, sub, actions, children, className = "", id }) {
  const auto = useId();
  const head = `aic-h-${safeId(id ?? auto)}`;
  return (
    <section className={`aic-card ${className}`.trim()} id={id} aria-labelledby={title ? head : undefined}>
      {(title || actions) && (
        <header className="aic-card-head">
          {Icon && (
            <span className="aic-card-icon">
              <Icon size={15} aria-hidden="true" />
            </span>
          )}
          <div className="aic-card-title">
            {title && <h3 id={head}>{title}</h3>}
            {sub && <p>{sub}</p>}
          </div>
          {actions && <div className="aic-card-actions">{actions}</div>}
        </header>
      )}
      <div className="aic-card-body">{children}</div>
    </section>
  );
}

/** A figure tile: its label, the figure, a line under it, and what else it shows (chips, a sparkline). */
export function Kpi({ label, value, sub, icon: Icon, tone, spark, children, title }) {
  return (
    <div className={`aic-kpi${tone ? ` is-${tone}` : ""}`} role="group" aria-label={label} title={title}>
      <span className="aic-kpi-label">
        {Icon && <Icon size={14} aria-hidden="true" />}
        {label}
      </span>
      <strong className="aic-kpi-value">{value}</strong>
      {sub && <span className="aic-kpi-sub">{sub}</span>}
      {children}
      {spark && <div className="aic-kpi-spark">{spark}</div>}
    </div>
  );
}

/** A calm note: guidance, a warning or a refusal, with what to do. */
export function Guide({ tone = "info", icon: Icon = CircleAlert, title, children, action }) {
  return (
    <div className={`aic-guide is-${tone}`} role={tone === "bad" ? "alert" : "note"}>
      <Icon size={16} aria-hidden="true" />
      <div>
        {title && <strong>{title}</strong>}
        {children && <div className="aic-guide-text">{children}</div>}
      </div>
      {action && <div className="aic-guide-action">{action}</div>}
    </div>
  );
}

/** Nothing to show yet: what will be here and why it is empty. */
export function Empty({ icon: Icon = Inbox, title, children, action }) {
  return (
    <div className="aic-empty">
      <span className="aic-empty-icon">
        <Icon size={20} aria-hidden="true" />
      </span>
      {title && <strong>{title}</strong>}
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** The figures could not be read: why, and Try again. */
export function ErrorState({ error, onRetry, title = "The figures could not be read" }) {
  const message = typeof error === "string" ? error : (error?.message ?? "");
  return (
    <div className="aic-error" role="alert">
      <CircleAlert size={18} aria-hidden="true" />
      <div>
        <strong>{title}</strong>
        {message && <p>{message}</p>}
      </div>
      {onRetry && (
        <button type="button" className="btn-secondary" onClick={onRetry}>
          <RefreshCw size={14} aria-hidden="true" /> Try again
        </button>
      )}
    </div>
  );
}

/** Shapes standing in while the figures are read. */
export function Skeleton({ kpis = 0, blocks = 1 }) {
  return (
    <div className="aic-skel" aria-busy="true" aria-label="Reading the figures">
      {kpis > 0 && (
        <div className="aic-skel-row">
          {Array.from({ length: kpis }, (_, i) => (
            <span key={i} className="aic-skel-kpi" />
          ))}
        </div>
      )}
      {Array.from({ length: blocks }, (_, i) => (
        <span key={i} className="aic-skel-block" />
      ))}
    </div>
  );
}

/** A definition list of facts: [[term, value], …] (empty values left out). */
export function Facts({ items, className = "" }) {
  const shown = items.filter(([, v]) => v != null && v !== "" && v !== false);
  return (
    <dl className={`aic-facts ${className}`.trim()}>
      {shown.map(([term, value]) => (
        <div key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// Inline marks of an AI's text: **bold**, __bold__, `code`, *italic*, [text](link) (shown as its text).
const INLINE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\*[^*\s][^*\n]*\*|\[[^\]\n]+\]\([^)\n]*\))/g;
function mark(part, i) {
  if (part.startsWith("**") || part.startsWith("__")) return <strong key={i}>{part.slice(2, -2)}</strong>;
  if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
  if (part.startsWith("[")) return <Fragment key={i}>{part.slice(1, part.indexOf("]"))}</Fragment>;
  return <em key={i}>{part.slice(1, -1)}</em>;
}
// The split keeps each mark at an odd place; the text between them loses any stray marks.
const inline = (text) =>
  String(text)
    .split(INLINE)
    .map((part, i) => (i % 2 ? mark(part, i) : part.replace(/\*\*|__/g, "")));

/** Plain text from a model, shown as text: paragraphs, numbered and bulleted lists, headings, code; no raw marks. */
export function Prose({ text, className = "" }) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let list = null;
  let para = [];
  const endPara = () => {
    if (para.length) blocks.push({ type: "p", text: para.join(" ") });
    para = [];
  };
  const endList = () => {
    if (list) blocks.push(list);
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      endPara();
      endList();
      const code = [];
      for (i += 1; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      blocks.push({ type: "pre", text: code.join("\n") });
      continue;
    }
    const heading = /^\s*#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    const bullet = /^\s*[-*•+]\s+(.+)$/.exec(line);
    const numbered = /^\s*(\d{1,3})[.)]\s+(.+)$/.exec(line);
    if (!line.trim() || /^\s*([-*_]\s*){3,}$/.test(line)) {
      endPara();
      endList();
    } else if (heading) {
      endPara();
      endList();
      blocks.push({ type: "h", text: heading[1].replace(/\*\*/g, "") });
    } else if (bullet || numbered) {
      endPara();
      const type = bullet ? "ul" : "ol";
      if (!list || list.type !== type) {
        endList();
        list = { type, start: numbered ? Number(numbered[1]) : 1, items: [] };
      }
      list.items.push(bullet ? bullet[1] : numbered[2]);
    } else if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
    } else {
      endList();
      para.push(line.trim());
    }
  }
  endPara();
  endList();
  return (
    <div className={`aic-prose ${className}`.trim()}>
      {blocks.map((b, i) => {
        if (b.type === "h") return <h4 key={i}>{inline(b.text)}</h4>;
        if (b.type === "pre") return <pre key={i}>{b.text}</pre>;
        if (b.type === "ul")
          return (
            <ul key={i}>
              {b.items.map((item, n) => (
                <li key={n}>{inline(item)}</li>
              ))}
            </ul>
          );
        if (b.type === "ol")
          return (
            <ol key={i} start={b.start}>
              {b.items.map((item, n) => (
                <li key={n}>{inline(item)}</li>
              ))}
            </ol>
          );
        return <p key={i}>{inline(b.text)}</p>;
      })}
    </div>
  );
}

// ---------- bits ----------

/** A small label with a meaning (the word says it; the colour helps). */
export function Chip({ tone = "muted", icon: Icon, children, title }) {
  return (
    <span className={`aic-chip is-${tone}`} title={title}>
      {Icon && <Icon size={12} aria-hidden="true" />}
      {children}
    </span>
  );
}

/** A pulsing dot for what is live now. */
export const LiveDot = ({ on = true }) => <i className={`aic-live-dot${on ? " is-on" : ""}`} aria-hidden="true" />;

/** How an AI call ended; a refusal says why. */
export function StatusChip({ status, reason }) {
  const [tone, word] = STATUS[status] ?? ["muted", status ?? "—"];
  return (
    <Chip tone={tone} title={reason ? REASONS[reason] ?? reason : undefined}>
      {status === "blocked" && reason && REASONS[reason] ? `Refused: ${REASONS[reason].toLowerCase()}` : word}
    </Chip>
  );
}

/** A service's state as Monitoring & alerts last saw it. */
export function HealthChip({ state }) {
  const [tone, word] = HEALTH[state] ?? HEALTH.unknown;
  return <Chip tone={tone}>{word}</Chip>;
}

/** One choice of a few, as a row of buttons (a radio group: arrow keys move). */
export function Segmented({ label, value, options, onChange, className = "" }) {
  const refs = useRef([]);
  const current = options.findIndex((o) => o.value === value);
  const move = (event, i) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    let next = step ? (i + step + options.length) % options.length : null;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = options.length - 1;
    if (next == null) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onChange(options[next].value);
  };
  return (
    <div className={`aic-seg ${className}`.trim()} role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value || (current < 0 && i === 0) ? 0 : -1}
          title={o.title}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => move(e, i)}
        >
          {o.icon && <o.icon size={14} aria-hidden="true" />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A row's share of the whole as a thin bar (tables). */
export function ShareBar({ value, color }) {
  const v = Math.max(0, Math.min(1, Number(value) || 0));
  return (
    <span className="aic-share" aria-hidden="true">
      <span style={{ width: `${v * 100}%`, background: color }} />
    </span>
  );
}

/** A tooltip's content: a title and its lines (label, value, the series' colour). */
export function TipLines({ title, lines }) {
  return (
    <>
      <strong>{title}</strong>
      {lines.map(([label, value, color]) => (
        <span key={label} className="aic-tip-line">
          {color && <i style={{ background: color }} aria-hidden="true" />}
          <span>{label}</span>
          <b>{value}</b>
        </span>
      ))}
    </>
  );
}

// ---------- charts ----------

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
const f1 = (v) => Math.round(v * 10) / 10;

/** A smooth path through the points (monotone: it never overshoots between two points). */
function smoothPath(points) {
  const n = points.length;
  if (n < 2) return "";
  if (n === 2) return `M${f1(points[0][0])},${f1(points[0][1])}L${f1(points[1][0])},${f1(points[1][1])}`;
  const dx = [];
  const slope = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = points[i + 1][0] - points[i][0] || 1e-6;
    slope[i] = (points[i + 1][1] - points[i][1]) / dx[i];
  }
  const tangent = [slope[0]];
  for (let i = 1; i < n - 1; i++) tangent[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / slope[i - 1] + (dx[i] + 2 * dx[i - 1]) / slope[i]);
  tangent[n - 1] = slope[n - 2];
  let d = `M${f1(points[0][0])},${f1(points[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const third = dx[i] / 3;
    d += `C${f1(points[i][0] + third)},${f1(points[i][1] + tangent[i] * third)} ${f1(points[i + 1][0] - third)},${f1(points[i + 1][1] - tangent[i + 1] * third)} ${f1(points[i + 1][0])},${f1(points[i + 1][1])}`;
  }
  return d;
}

/** Round ticks from 0 to above the largest value. */
function ticksFor(max, count = 4) {
  if (!(max > 0)) return { top: 1, ticks: [0] };
  const raw = max / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let i = 0; i * step <= top + step * 1e-6; i++) ticks.push(i * step);
  return { top, ticks };
}

/** A gauge ring: `value` 0..1 (a full ring is 1), `ghost` a lighter arc up to it (a forecast). */
export function Ring({ value, ghost = null, tone = "accent", size = 120, stroke = 10, label, children }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = clamp01(value);
  const g = ghost == null ? null : clamp01(ghost);
  const arc = { cx: size / 2, cy: size / 2, r, fill: "none", strokeWidth: stroke, transform: `rotate(-90 ${size / 2} ${size / 2})` };
  return (
    <div className={`aic-ring is-${tone}`} style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
        <circle className="aic-ring-track" {...arc} />
        {g != null && g > v && <circle className="aic-ring-ghost" {...arc} strokeDasharray={`${g * c} ${c}`} strokeLinecap="round" />}
        {v > 0 && <circle className="aic-ring-value" {...arc} strokeDasharray={`${Math.max(v * c, 0.01)} ${c}`} strokeLinecap="round" />}
      </svg>
      <div className="aic-ring-center">{children}</div>
    </div>
  );
}

/** A bar gauge: `value` of `max`, a lighter `ghost` beyond it, `markers` (thresholds) along it. */
export function Meter({ value, max = 1, tone = "accent", ghost = null, markers = [], label }) {
  const p = max > 0 ? clamp01(value / max) : 0;
  const g = ghost != null && max > 0 ? clamp01(ghost / max) : null;
  return (
    <div className={`aic-meter is-${tone}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Number(value) || 0}>
      {g != null && g > p && <span className="aic-meter-ghost" style={{ width: `${g * 100}%` }} />}
      <span className="aic-meter-fill" style={{ width: `${p * 100}%` }} />
      {markers.map((m) => (
        <i key={m.at} style={{ left: `${clamp01(m.at) * 100}%` }} title={m.label} />
      ))}
    </div>
  );
}

/** A small trend line with its area. */
export function Sparkline({ values = [], tone = "accent", height = 34, label }) {
  const [ref, { width }] = useSize();
  const id = `aic-sp-${safeId(useId())}`;
  const n = values.length;
  const max = Math.max(0, ...values.map((v) => Number(v) || 0));
  const points = values.map((v, i) => [2 + (n > 1 ? (i / (n - 1)) * (width - 6) : 0), height - 3 - (max > 0 ? ((Number(v) || 0) / max) * (height - 9) : 0)]);
  const line = width > 10 && n > 1 && max > 0 ? smoothPath(points) : "";
  const last = points[n - 1];
  return (
    <div ref={ref} className={`aic-spark is-${tone}`} style={{ height }} role="img" aria-label={label}>
      {line && (
        <svg width={width} height={height} aria-hidden="true">
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="currentColor" stopOpacity="0.26" />
              <stop offset="1" stopColor="currentColor" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`${line}L${f1(last[0])},${height}L${f1(points[0][0])},${height}Z`} fill={`url(#${id})`} />
          <path d={line} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={last[0]} cy={last[1]} r="2.75" fill="currentColor" />
        </svg>
      )}
    </div>
  );
}

// A column's top segment: square at the bottom, rounded at the top.
function topRounded(x, y, w, h, r) {
  const k = Math.max(0, Math.min(r, w / 2, h));
  return `M${f1(x)},${f1(y + h)}V${f1(y + k)}Q${f1(x)},${f1(y)} ${f1(x + k)},${f1(y)}H${f1(x + w - k)}Q${f1(x + w)},${f1(y)} ${f1(x + w)},${f1(y + k)}V${f1(y + h)}Z`;
}

/**
 * Columns over time, stacked by `series` (each row's `parts[series.id]`) or one per row (`total`); a row with `partial`
 * (today, this month) is lighter. Hover or the arrow keys show a row's `tooltip(row)`; `axis(value)` writes the value
 * axis, `xLabel(row, i, n)` the time axis. Values are drawn as given: convert money to the shown currency first. With
 * `fill` the chart takes the height its parent (a flex column) gives it, `height` at least.
 */
export function Columns({ rows = [], series = null, height = 220, fill = false, axis = compact, xLabel = (r) => keyLabel(r.key), tooltip, label, onPick }) {
  const [ref, size] = useSize();
  const width = size.width;
  const H = fill ? Math.max(height, Math.floor(size.height) || 0) : height;
  const [active, setActive] = useState(null);
  const [keyboard, setKeyboard] = useState(false);
  const fillId = `aic-cf-${safeId(useId())}`;
  const n = rows.length;
  const m = { l: 46, r: 8, t: 10, b: 24 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, H - m.t - m.b);
  const { top, ticks } = ticksFor(Math.max(0, ...rows.map((r) => Number(r.total) || 0)));
  const slot = n ? w / n : 0;
  const bar = Math.max(2, Math.min(slot * 0.62, 44));
  const y = (v) => m.t + h - (v / top) * h;
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(w / 62))));
  const pick = (event) => {
    if (!n || !slot) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const i = Math.floor((event.clientX - rect.left - m.l) / slot);
    setKeyboard(false);
    setActive(i >= 0 && i < n ? i : null);
  };
  const keys = (event) => {
    const last = n - 1;
    const next = { ArrowRight: Math.min(last, (active ?? -1) + 1), ArrowLeft: Math.max(0, (active ?? n) - 1), Home: 0, End: last }[event.key];
    if (event.key === "Escape") return setActive(null);
    if (next == null || !n) return;
    event.preventDefault();
    setKeyboard(true);
    setActive(next);
  };
  const row = active != null ? rows[active] : null;
  const cx = (i) => m.l + slot * i + slot / 2;
  const right = row && cx(active) < width / 2;
  return (
    <div
      ref={ref}
      className={`aic-cols${fill ? " is-fill" : ""}`}
      style={fill ? { minHeight: height } : { height }}
      tabIndex={n ? 0 : undefined}
      role="group"
      aria-label={`${label}. Use the arrow keys to read each column.`}
      onKeyDown={keys}
      onBlur={() => setActive(null)}
    >
      {width > 0 && n > 0 && (
        <svg width={width} height={H} aria-hidden="true" onPointerMove={pick} onPointerLeave={() => !keyboard && setActive(null)} onClick={() => row && onPick?.(row)}>
          {!series && (
            <defs>
              <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" style={{ stopColor: "var(--aic-c1)" }} />
                <stop offset="1" style={{ stopColor: "var(--aic-c1)", stopOpacity: 0.62 }} />
              </linearGradient>
            </defs>
          )}
          {ticks.map((t) => (
            <g key={t}>
              <line className="aic-cols-grid" x1={m.l} x2={m.l + w} y1={f1(y(t))} y2={f1(y(t))} />
              <text className="aic-cols-axis" x={m.l - 8} y={y(t) + 3.5} textAnchor="end">
                {axis(t)}
              </text>
            </g>
          ))}
          {row && <rect className="aic-cols-band" x={m.l + slot * active} y={m.t} width={slot} height={h} rx="4" />}
          {rows.map((r, i) => {
            const x = cx(i) - bar / 2;
            const dim = `${row && active !== i ? " is-dim" : ""}${r.partial ? " is-partial" : ""}`;
            if (!series) {
              const v = Number(r.total) || 0;
              return v > 0 ? <path key={r.key} className={`aic-cols-bar${dim}`} d={topRounded(x, y(v), bar, m.t + h - y(v), 3)} fill={`url(#${fillId})`} /> : null;
            }
            let base = 0;
            const parts = series.map((s) => [s, Number(r.parts?.[s.id]) || 0]).filter(([, v]) => v > 0);
            return (
              <g key={r.key} className={`aic-cols-bar${dim}`}>
                {parts.map(([s, v], k) => {
                  const y0 = y(base);
                  base += v;
                  const y1 = y(base);
                  return k === parts.length - 1 ? <path key={s.id} d={topRounded(x, y1, bar, y0 - y1, 3)} style={{ fill: s.color }} /> : <rect key={s.id} x={x} y={y1} width={bar} height={Math.max(0, y0 - y1)} style={{ fill: s.color }} />;
                })}
              </g>
            );
          })}
          <line className="aic-cols-base" x1={m.l} x2={m.l + w} y1={m.t + h} y2={m.t + h} />
          {rows.map((r, i) => {
            if ((n - 1 - i) % every !== 0) return null;
            const text = xLabel(r, i, n);
            if (!text) return null;
            const edge = slot < 56 && (i === 0 || i === n - 1);
            return (
              <text key={r.key} className={`aic-cols-axis${active === i ? " is-on" : ""}`} x={edge && i === n - 1 ? m.l + w : edge ? m.l : cx(i)} y={H - 6} textAnchor={edge ? (i === 0 ? "start" : "end") : "middle"}>
                {text}
              </text>
            );
          })}
        </svg>
      )}
      {row && tooltip && (
        <div className={`aic-tip${right ? "" : " is-left"}`} style={right ? { left: cx(active) + slot / 2 + 6 } : { right: width - (cx(active) - slot / 2 - 6) }} role={keyboard ? "status" : undefined} aria-hidden={keyboard ? undefined : "true"}>
          {tooltip(row)}
        </div>
      )}
    </div>
  );
}

/** Horizontal bars, largest first: a label, its figure and a bar; `onPick(row)` makes each one a button. */
export function HBars({ rows = [], onPick, label, max = null }) {
  const top = max ?? Math.max(0, ...rows.map((r) => Number(r.value) || 0));
  return (
    <ul className="aic-hbars" aria-label={label}>
      {rows.map((r) => {
        const inner = (
          <>
            <span className="aic-hbar-head">
              <span className="aic-hbar-label">
                {r.color && <i style={{ background: r.color }} aria-hidden="true" />}
                <span>{r.label}</span>
              </span>
              <b>{r.text ?? compact(r.value)}</b>
            </span>
            <span className="aic-hbar-track" aria-hidden="true">
              <span style={{ width: `${top > 0 ? clamp01((Number(r.value) || 0) / top) * 100 : 0}%`, background: r.color }} />
            </span>
            {r.note && <small>{r.note}</small>}
          </>
        );
        return (
          <li key={r.key}>
            {onPick ? (
              <button type="button" className="aic-hbar" onClick={() => onPick(r)} title={r.title}>
                {inner}
              </button>
            ) : (
              <div className="aic-hbar">{inner}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
