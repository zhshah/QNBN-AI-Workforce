import { useEffect, useId, useRef } from "react";
import { Activity, Bot, BrainCircuit, Cable, CheckCheck, CircleDollarSign, ClipboardCheck, Coins, Cpu, Database, FileChartColumn, FileDown, Gauge, HeartPulse, KeyRound, LogIn, Mail, MessagesSquare, Network, Plug, Receipt, Scale, ScrollText, Server, ServerCog, Settings2, ShieldAlert, ShieldCheck, ShieldUser, Siren, UserCheck, UserCog, UserRoundSearch, Users, Wallet, Workflow, X } from "lucide-react";

/**
 * Reports: the small parts its views share (styles in reports.css, prefix rep-). The rest is borrowed from Audit & logs
 * (auditKit.jsx: actor marks, outcome and severity chips, notices, the period switch).
 */

/** The icons a report may name (the catalog gives a lucide name); an unknown one falls back to its category's. */
const ICONS = { Activity, Bot, BrainCircuit, Cable, CheckCheck, CircleDollarSign, ClipboardCheck, Coins, Cpu, Database, FileChartColumn, FileDown, Gauge, HeartPulse, KeyRound, LogIn, Mail, MessagesSquare, Network, Plug, Receipt, Scale, ScrollText, Server, ServerCog, Settings2, ShieldAlert, ShieldCheck, ShieldUser, Siren, UserCheck, UserCog, UserRoundSearch, Users, Wallet, Workflow };
const CATEGORY_ICONS = { security: ShieldCheck, ai: BrainCircuit, operations: Activity, compliance: ClipboardCheck };
export const reportIcon = (name, category) => ICONS[name] ?? CATEGORY_ICONS[category] ?? FileChartColumn;

/** A finding's level: what needs doing first. */
export const LEVELS = {
  high: { label: "High", tone: "bad", rank: 0 },
  medium: { label: "Medium", tone: "warn", rank: 1 },
  low: { label: "Low", tone: "muted", rank: 2 },
  info: { label: "Info", tone: "info", rank: 3 },
};

export function LevelChip({ level }) {
  const l = LEVELS[level] ?? LEVELS.info;
  return (
    <span className={`rep-level is-${l.tone}`}>
      <i aria-hidden="true" />
      {l.label}
      <span className="rep-sr"> priority</span>
    </span>
  );
}

const TONE_WORDS = { ok: "OK", warn: "Needs a look", bad: "Problem", neutral: "—", muted: "—", info: "Info" };

/** A state as a small pill with a dot: OK, a warning, a problem. */
export function StatePill({ tone = "neutral", children }) {
  return (
    <span className={`rep-state is-${tone}`}>
      <i aria-hidden="true" />
      {children ?? TONE_WORDS[tone] ?? tone}
    </span>
  );
}

/**
 * A modal dialog (the platform's <dialog>: the page behind is inert, Escape closes it). Focus starts on the element
 * marked data-autofocus, else the first field, and goes back where it was when the dialog closes.
 */
export function Dialog({ title, sub = null, onClose, children, footer = null, wide = false, tone = null, busy = false }) {
  const ref = useRef(null);
  const id = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const dialog = ref.current;
    const before = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    const first = dialog?.querySelector("[data-autofocus]") ?? dialog?.querySelector(".rep-dialog-body :is(input, select, textarea, button):not([disabled])");
    first?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      if (before instanceof HTMLElement && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`rep-dialog${wide ? " is-wide" : ""}${tone ? ` is-${tone}` : ""}`}
      aria-labelledby={`${id}-title`}
      aria-busy={busy || undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) closeRef.current();
      }}
    >
      <header className="rep-dialog-head">
        <div>
          <h2 id={`${id}-title`}>{title}</h2>
          {sub && <p>{sub}</p>}
        </div>
        <button type="button" className="rep-icon-btn is-ghost" onClick={() => closeRef.current()} disabled={busy} aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="rep-dialog-body">{children}</div>
      {footer && <footer className="rep-dialog-foot">{footer}</footer>}
    </dialog>
  );
}

/** Blocks standing in while a report runs for the first time, in the shape of what comes. */
export function ReportSkeleton() {
  return (
    <div className="rep-skeleton" aria-hidden="true">
      <span className="rep-skel is-line" />
      <div className="rep-kpis" style={{ "--cols": 4, "--cols-md": 4 }}>
        {Array.from({ length: 4 }, (_, i) => (
          <span key={i} className="rep-skel is-kpi" />
        ))}
      </div>
      <div className="rep-charts">
        <span className="rep-skel is-chart is-wide" />
        <span className="rep-skel is-chart" />
        <span className="rep-skel is-chart" />
      </div>
      <span className="rep-skel is-table" />
    </div>
  );
}
