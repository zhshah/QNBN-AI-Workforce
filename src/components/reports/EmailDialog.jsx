import { useState } from "react";
import { CircleCheck, CircleX, LoaderCircle, Send } from "lucide-react";
import { Notice } from "../audit/auditKit.jsx";
import { Dialog } from "./reportKit.jsx";
import RecipientPicker from "./RecipientPicker.jsx";
import { PERIOD_WORDS, reportsApi } from "./reportsApi.js";

/** What became of each recipient: sent, or why not. */
function Sent({ sent }) {
  const ok = sent.filter((s) => s.ok).length;
  return (
    <div className="rep-sent" role="status">
      <p className={`rep-sent-head is-${ok === sent.length ? "ok" : ok ? "warn" : "bad"}`}>
        {ok === sent.length ? `Sent to ${sent.length === 1 ? "the recipient" : `all ${sent.length} recipients`}.` : `Sent to ${ok} of ${sent.length}.`}
      </p>
      <ul>
        {sent.map((s, i) => (
          <li key={`${s.to}-${i}`} className={s.ok ? "is-ok" : "is-bad"}>
            {s.ok ? <CircleCheck size={14} aria-hidden="true" /> : <CircleX size={14} aria-hidden="true" />}
            <span>
              <strong>{typeof s.to === "string" ? s.to : (s.to?.name ?? s.to?.email ?? "Recipient")}</strong>
              {s.detail && <small>{s.detail}</small>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Email a report (Global Administrators): a summary of the period shown (its figures, findings and top rows) with a
 * link to the report, to people from the directory and to email addresses; each recipient's result is shown.
 */
export default function EmailDialog({ report, query, periodLabel, onClose }) {
  const [recipients, setRecipients] = useState([]);
  const [state, setState] = useState({ busy: false, error: null, sent: null });
  const send = async (event) => {
    event.preventDefault();
    if (!recipients.length) {
      setState({ busy: false, error: new Error("Add at least one recipient."), sent: null });
      return;
    }
    setState({ busy: true, error: null, sent: null });
    try {
      const result = await reportsApi.send(report.id, { ...query, recipients });
      setState({ busy: false, error: null, sent: result.sent ?? [] });
    } catch (error) {
      setState({ busy: false, error, sent: null });
    }
  };
  const done = state.sent?.length > 0 && state.sent.every((s) => s.ok);
  const words = periodLabel || PERIOD_WORDS[query.period] || "the period shown";
  return (
    <Dialog
      title="Email this report"
      sub={`${report.title} · ${words}`}
      onClose={onClose}
      busy={state.busy}
      footer={
        <>
          <button type="button" className="btn-secondary rep-btn" onClick={onClose} disabled={state.busy}>
            {state.sent ? "Close" : "Cancel"}
          </button>
          {!done && (
            <button type="submit" form="rep-email-form" className="btn-primary rep-btn" disabled={state.busy || !recipients.length}>
              {state.busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
              {state.busy ? "Sending…" : recipients.length ? `Send to ${recipients.length}` : "Send"}
            </button>
          )}
        </>
      }
    >
      <form id="rep-email-form" className="rep-form" onSubmit={send}>
        <p className="rep-dialog-lead">The email has the report's key figures, its findings and the top rows of its first table, with a link that opens the full report here. Only people who may read reports can open the link.</p>
        <RecipientPicker value={recipients} onChange={setRecipients} disabled={state.busy} />
        {state.error && <Notice tone="bad">{state.error.message}</Notice>}
        {state.sent && <Sent sent={state.sent} />}
      </form>
    </Dialog>
  );
}
