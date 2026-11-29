import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calculator, X } from "lucide-react";
import ValueBreakdown from "./ValueBreakdown.jsx";
import { useValueLedger } from "./valueLedger.js";
import "./value.css";

function ValueDrawer({ onClose }) {
  const { data, error } = useValueLedger();
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="vb-layer">
      <button type="button" className="vb-scrim" aria-label="Close" tabIndex={-1} onClick={onClose} />
      <aside className="vb-drawer" role="dialog" aria-modal="true" aria-label="How the value is calculated">
        <header className="vb-drawer-head">
          <span className="vb-drawer-icon">
            <Calculator size={17} aria-hidden="true" />
          </span>
          <span className="vb-drawer-title">
            <small>The value of the AI agents</small>
            <h2>How we calculated it</h2>
          </span>
          <button ref={closeRef} type="button" className="vb-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <X size={17} />
          </button>
        </header>
        <div className="vb-drawer-body">{data ? <ValueBreakdown ledger={data} kicker={false} /> : <p className="vb-loading">{error ? `Could not read the value ledger: ${error}` : "Reading the value ledger…"}</p>}</div>
      </aside>
    </div>,
    document.body,
  );
}

/** A small "How calculated" link that opens the value breakdown over any page. */
export default function HowCalculated({ label = "How calculated", iconOnly = false, tone = "", className = "" }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        type="button"
        className={`vb-link${iconOnly ? " is-icon" : ""}${tone ? ` is-${tone}` : ""}${className ? ` ${className}` : ""}`}
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
        title="How this value is calculated, line by line"
        aria-label={iconOnly ? "How this value is calculated" : undefined}
        aria-haspopup="dialog"
      >
        <Calculator size={12} aria-hidden="true" />
        {!iconOnly && <span>{label}</span>}
      </button>
      {open && <ValueDrawer onClose={close} />}
    </>
  );
}
