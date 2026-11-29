import { useState } from "react";
import { BadgeCheck, Check, LoaderCircle, Paperclip, ShieldCheck } from "lucide-react";
import { casesApi } from "./casesApi.js";
import { ENDED, stamp } from "./casesKit.jsx";

function Check1({ check, settled, busy, onSet }) {
  const [editing, setEditing] = useState(false);
  const [evidence, setEvidence] = useState("");
  const working = busy === `verify-${check.id}`;
  const toggle = () => {
    if (check.done) return onSet(false);
    setEditing((v) => !v);
  };
  return (
    <li className={`cas-check${check.done ? " is-done" : ""}`}>
      <button type="button" role="checkbox" aria-checked={check.done} className="cas-check-box" data-perm="missions.manage" onClick={toggle} disabled={settled || working} title={check.done ? "Mark as not done" : "Mark as done, with its evidence"}>
        {working ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Check size={13} strokeWidth={2.6} aria-hidden="true" />}
        <span className="cas-sr">{check.label}</span>
      </button>
      <div className="cas-check-body">
        <b>{check.label}</b>
        {check.done && (check.by || check.at) ? (
          <small>
            {check.by ?? "Checked"}
            {check.at ? ` · ${stamp(check.at)}` : ""}
          </small>
        ) : null}
        {check.evidence && (
          <p className="cas-evidence">
            <Paperclip size={12} aria-hidden="true" /> {check.evidence}
          </p>
        )}
        {editing && !check.done && (
          <form
            className="cas-evidence-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await onSet(true, evidence.trim() || undefined);
              if (ok) {
                setEditing(false);
                setEvidence("");
              }
            }}
          >
            <label className="cas-sr" htmlFor={`cas-ev-${check.id}`}>
              Evidence
            </label>
            <input id={`cas-ev-${check.id}`} value={evidence} onChange={(e) => setEvidence(e.target.value)} maxLength={500} placeholder="Evidence: a test report, a reference, who confirmed" autoFocus />
            <span className="cas-evidence-actions">
              <button type="button" className="cas-btn-quiet" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary cas-btn-sm" disabled={working} data-perm="missions.manage">
                Mark done
              </button>
            </span>
          </form>
        )}
      </div>
    </li>
  );
}

/** The outcome checked before the case closes: each check with who did it, when and the evidence. */
export default function CaseVerify({ kase, act, busy }) {
  const v = kase.verification ?? { required: false, checks: [] };
  const checks = v.checks ?? [];
  const done = checks.filter((c) => c.done).length;
  const all = checks.length > 0 && done === checks.length;
  const settled = ENDED.has(kase.status);
  const set = (check, value, evidence) => act(`verify-${check.id}`, () => casesApi.verify(kase.id, { checkId: check.id, done: value, evidence }), { ok: value ? `Checked “${check.label}”` : `Unchecked “${check.label}”`, fail: "The check was not saved" });
  return (
    <section className={`cas-panel-card cas-verify${all ? " is-all" : ""}`} aria-labelledby="cas-verify-h">
      <header className="cas-card-head">
        <span className={`cas-head-icon${all ? " is-ok" : ""}`}>
          <ShieldCheck size={15} aria-hidden="true" />
        </span>
        <div className="cas-card-title">
          <h3 id="cas-verify-h">Verification</h3>
          <p>{checks.length ? `${done} of ${checks.length} checked` : v.required === false ? "Not needed for this case" : "No checks for this kind of case"}</p>
        </div>
      </header>
      {checks.length > 0 && (
        <>
          <span className={`cas-meter${all ? " is-ok" : ""}`} aria-hidden="true">
            <i style={{ width: `${(done / checks.length) * 100}%` }} />
          </span>
          <ul className="cas-checks">
            {checks.map((c) => (
              <Check1 key={c.id} check={c} settled={settled} busy={busy} onSet={(value, evidence) => set(c, value, evidence)} />
            ))}
          </ul>
        </>
      )}
      {all ? (
        <p className="cas-verify-ok">
          <BadgeCheck size={15} aria-hidden="true" />
          <span>
            Verified{v.verifiedBy ? ` by ${v.verifiedBy}` : ""}
            {v.verifiedAt ? ` · ${stamp(v.verifiedAt)}` : ""}
            {settled ? "" : ". Ready to close."}
          </span>
        </p>
      ) : checks.length > 0 && !settled ? (
        <p className="cas-quiet">The case closes once every check is done, or with a reason to close without them.</p>
      ) : null}
    </section>
  );
}
