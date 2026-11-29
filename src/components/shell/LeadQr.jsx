import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, MousePointerClick, QrCode, Sparkles, X } from "lucide-react";
import { api, useLive } from "../../api.js";
import "./lead-qr.css";

/**
 * The big screen's invitation (press Q, or Scan to connect): a QR code a booth visitor scans to leave their details on
 * their phone (/lead). The screen only counts the visitors who asked today, never who they are.
 */
export default function LeadQr({ onClose }) {
  const [qr, setQr] = useState(null);
  const [error, setError] = useState(null);
  const [stats, setStats] = useState(null);
  const [fresh, setFresh] = useState(false);
  const timer = useRef(0);
  const closeRef = useRef(null);
  useEffect(() => {
    api.leadQr().then(
      (q) => {
        setQr(q);
        setStats(q.stats);
      },
      (e) => setError(e.message),
    );
    closeRef.current?.focus();
    return () => clearTimeout(timer.current);
  }, []);
  useLive(
    "leads.updated",
    useCallback((event) => {
      setStats((before) => {
        if (before && event.stats.today > before.today) {
          setFresh(true);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setFresh(false), 4000);
        }
        return event.stats;
      });
    }, []),
  );
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const today = stats?.today ?? 0;
  return (
    <div className="lqr" role="dialog" aria-modal="true" aria-labelledby="lqr-title" onClick={onClose}>
      <div className="lqr-card" onClick={(e) => e.stopPropagation()}>
        <button ref={closeRef} type="button" className="lqr-close" onClick={onClose} aria-label="Close (Esc)">
          <X size={18} aria-hidden="true" />
        </button>
        <div className="lqr-text">
          <span className="lqr-eyebrow">
            <Sparkles size={15} aria-hidden="true" /> MWC Doha · Microsoft
          </span>
          <h2 id="lqr-title">
            Want this working for <span>your business?</span>
          </h2>
          <p className="lqr-lead">Scan the code and leave your details. We will set up a demo built around your organisation, your systems and your people.</p>
          <ol className="lqr-steps">
            <li>
              <Camera size={18} aria-hidden="true" /> Open your phone's camera
            </li>
            <li>
              <QrCode size={18} aria-hidden="true" /> Point it at the code
            </li>
            <li>
              <MousePointerClick size={18} aria-hidden="true" /> Five quick fields, 30 seconds
            </li>
          </ol>
          <p className={`lqr-count${fresh ? " is-fresh" : ""}`} aria-live="polite">
            {fresh ? (
              <>
                <b>New request just in</b> · {today} today
              </>
            ) : today ? (
              <>
                <b>{today}</b> {today === 1 ? "visitor has" : "visitors have"} asked for a demo today
              </>
            ) : (
              <>Be the first to ask for a demo today</>
            )}
          </p>
        </div>
        <figure className="lqr-code">
          {/* The server draws the code from this app's own address: no visitor data in it. */}
          {qr ? <div className="lqr-svg" dangerouslySetInnerHTML={{ __html: qr.svg }} /> : <div className="lqr-svg is-waiting">{error ?? "Loading…"}</div>}
          <figcaption>{qr?.display}</figcaption>
        </figure>
      </div>
    </div>
  );
}
