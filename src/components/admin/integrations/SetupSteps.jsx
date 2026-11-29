import { useEffect, useState } from "react";
import { CircleAlert, CircleCheck, CircleDashed, CircleMinus, CircleX, Copy, Hammer, ListChecks, LoaderCircle, Mail, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import { setupApi } from "./setupApi.js";

const ICON = { ok: CircleCheck, done: CircleCheck, missing: CircleX, failed: CircleX, partial: CircleAlert, building: LoaderCircle, running: LoaderCircle, blocked: ShieldAlert, warning: TriangleAlert, unknown: CircleDashed, waiting: CircleDashed, skipped: CircleMinus };
export const when = (iso) => (iso ? new Date(iso).toLocaleString() : "");
const SPIN = new Set(["building", "running"]);
const LIST_MAX = 12;

/** One step of the guided setup: its number, title and state; open at first while it is the one to do. */
export function Step({ n, title, status, tone = "muted", open = false, children }) {
  const [initiallyOpen] = useState(open);
  return (
    <details className="ints-step" open={initiallyOpen}>
      <summary>
        <span className="ints-step-n" aria-hidden="true">
          {n}
        </span>
        <strong>{title}</strong>
        {status && <span className={`chip chip-${tone}`}>{status}</span>}
      </summary>
      <div className="ints-step-body">{children}</div>
    </details>
  );
}

/** The environment or database steps 3 and 4 work on, when there is more than one. */
export function TargetPicker({ targets, value, onChange }) {
  if (targets.length < 2) return null;
  return (
    <div className="ints-targets" role="radiogroup" aria-label="Which one">
      {targets.map((t) => (
        <button key={t.id} type="button" role="radio" aria-checked={t.id === value} className={`btn-small${t.id === value ? " is-on" : ""}`} onClick={() => onChange(t.id)}>
          {t.label} · {t.database ?? t.host}
        </button>
      ))}
    </div>
  );
}

export function StatusIcon({ status }) {
  const Icon = ICON[status] ?? CircleDashed;
  return <Icon size={14} className={SPIN.has(status) ? "spin" : undefined} aria-label={status} />;
}

// ---------- 1. ask your administrator ----------
/** The request for the customer's administrator, to copy or email (generated from what the app uses). */
export function RequestStep({ kind, identity, onNotice }) {
  const [mail, setMail] = useState(null);
  const [error, setError] = useState(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    setupApi.request(kind).then(setMail, (e) => setError(e.message));
  }, [kind]);
  const copy = (text, notice) =>
    navigator.clipboard?.writeText(text).then(
      () => onNotice(notice),
      () => onNotice("The browser did not allow copying: select the text below and copy it"),
    );
  return (
    <div className="ints-request">
      <p>
        {kind === "dynamics"
          ? "The app works in a Dynamics 365 environment of its own, never in production: your Power Platform administrator creates a sandbox (or a copy without customer data) in your tenant and region, and adds the app as an application user. The request also lists the modules switched on in step 3, and each module there has its own request with the details."
          : "The app streams its operational data to a KQL database in a Fabric Eventhouse and queries it: your Fabric administrator creates it and gives the app its roles there."}
      </p>
      <dl className="ints-identity">
        <dt>App (client) ID</dt>
        <dd>{identity.clientId ? <code>{identity.clientId}</code> : <span className="aur-muted">shown once the app runs in Azure (it runs as {identity.kind} here)</span>}</dd>
        <dt>Tenant</dt>
        <dd>{identity.tenantId ? <code>{identity.tenantId}</code> : <span className="aur-muted">not set</span>}</dd>
      </dl>
      {error && <div className="banner-error">{error}</div>}
      {mail && (
        <>
          <div className="ints-actions">
            <button type="button" className="btn-secondary" onClick={() => copy(`${mail.subject}\n\n${mail.text}`, "The request is copied: paste it into an email or a ticket")}>
              <Copy size={14} aria-hidden="true" /> Copy the request
            </button>
            <a className="btn-secondary" href={mail.mailto} onClick={() => !mail.complete && copy(mail.text, "The email has the start of the request: the full text is copied, paste it in")}>
              <Mail size={14} aria-hidden="true" /> Email it
            </a>
            <button type="button" className="adm-link" onClick={() => setShown((s) => !s)}>
              {shown ? "Hide the request" : "Read the request"}
            </button>
          </div>
          {shown && (
            <pre className="ints-text" aria-label={mail.subject}>
              {`${mail.subject}\n\n${mail.text}`}
            </pre>
          )}
        </>
      )}
    </div>
  );
}

// ---------- 3. readiness ----------
function ReadinessGroup({ group, items }) {
  const [all, setAll] = useState(false);
  const ok = items.filter((i) => i.status === "ok").length;
  const shown = all ? items : items.filter((i) => i.status !== "ok");
  return (
    <div className="ints-group">
      <h4>
        {group} <small>{ok === items.length ? `all ${items.length} in place` : `${ok} of ${items.length} in place`}</small>
      </h4>
      {shown.length > 0 && (
        <ul className="ints-items">
          {shown.map((i) => (
            <li key={i.id} className={`ints-item is-${i.status}`}>
              <StatusIcon status={i.status} />
              <span>
                <strong>{i.label}</strong>
                {i.detail && <small> · {i.detail}</small>}
                {i.missing?.length > 0 && i.status !== "missing" && (
                  <small className="ints-missing">
                    Missing: {i.missing.slice(0, LIST_MAX).join(", ")}
                    {i.missing.length > LIST_MAX ? ` and ${i.missing.length - LIST_MAX} more` : ""}
                  </small>
                )}
                {i.fix === "admin" && i.status !== "ok" && <em className="ints-who">For your administrator</em>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {ok > 0 && ok < items.length && (
        <button type="button" className="adm-link" onClick={() => setAll((a) => !a)}>
          {all ? "Hide what is in place" : `Show the ${ok} in place`}
        </button>
      )}
    </div>
  );
}

/** What the last check found: a summary line, then each group with what is missing first. `prepareStep`: Prepare's number. */
export function Readiness({ check, kind, onNotice, prepareStep = 4 }) {
  if (!check.ok) {
    return (
      <div className="banner-error ints-advice" role="alert">
        <strong>{check.error}</strong>
        {check.advice && <p>{check.advice}</p>}
      </div>
    );
  }
  const s = check.summary;
  const groups = [...new Set(check.items.map((i) => i.group))].map((g) => [g, check.items.filter((i) => i.group === g)]);
  const parts = [s.toPrepare && `${s.toPrepare} the app can add (step ${prepareStep})`, s.blocked && `${s.blocked} for your administrator`, s.building && `${s.building} building`].filter(Boolean);
  return (
    <div className="ints-ready">
      <p className={`ints-summary ${s.ready ? "is-ok" : "is-todo"}`}>
        <StatusIcon status={s.ready ? "ok" : s.blocked ? "blocked" : "partial"} /> {s.ready ? "Ready: everything the app needs is there" : `${s.ok} of ${s.total} in place`}
        {parts.length > 0 && ` · ${parts.join(" · ")}`}
      </p>
      {check.flavour === "dataverse" && <p className="aur-muted">This environment has no Dynamics 365 apps (Dataverse only): QNBN's own tables stand in for cases, opportunities, products and entitlements.</p>}
      {check.errors?.length > 0 && <p className="aur-muted">Could not be read: {check.errors.join(" · ")}</p>}
      {groups.map(([group, items]) => (
        <ReadinessGroup key={group} group={group} items={items} />
      ))}
      {kind === "fabric" && check.commands && (
        <details className="ints-commands">
          <summary>The commands, for your Fabric administrator (if the app has no admin role there)</summary>
          <div className="ints-actions">
            <button type="button" className="btn-small" onClick={() => navigator.clipboard?.writeText(check.commands).then(() => onNotice("The commands are copied"), () => {})}>
              <Copy size={13} aria-hidden="true" /> Copy them
            </button>
          </div>
          <pre className="ints-text">{check.commands}</pre>
        </details>
      )}
    </div>
  );
}

/** Step 3 (4 for Dynamics 365): reads what the environment or database has of what the app needs. */
export function ReadinessStep({ kind, target, editable, onChanged, onNotice, steps = { prepare: 4 } }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!target) return <p className="aur-muted">Save {kind === "dynamics" ? "an environment's URL" : "the Eventhouse's query URI and a KQL database"} in step 2 first: the app checks what is saved there.</p>;
  const check = target.check;
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await setupApi.check(kind, target.id);
      await onChanged();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ints-readiness">
      <div className="ints-actions">
        <button type="button" className="btn-secondary" disabled={busy || !editable} onClick={run} data-perm="integrations.manage">
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <ListChecks size={14} aria-hidden="true" />} {check ? "Check again" : "Check now"}
        </button>
        <small className="aur-muted">
          {kind === "dynamics" ? `${target.host} (${target.label})` : `${target.database} at ${target.host}`}
          {check ? ` · checked ${when(check.checkedAt)}` : " · not checked yet"}
        </small>
      </div>
      {error && <div className="banner-error">{error}</div>}
      {check && <Readiness check={check} kind={kind} onNotice={onNotice} prepareStep={steps.prepare} />}
    </div>
  );
}

// ---------- 4. prepare ----------
function NonProduction({ kind, target, editable, onChanged, onError }) {
  const [busy, setBusy] = useState(false);
  const what = kind === "dynamics" ? target.host : `${target.database} (${target.host})`;
  const act = async (request) => {
    setBusy(true);
    try {
      await request();
      await onChanged();
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };
  if (target.nonProduction) {
    return (
      <p className="ints-guard is-ok">
        <ShieldCheck size={15} aria-hidden="true" />
        <span>
          {target.nonProduction.by ?? "An administrator"} confirmed {when(target.nonProduction.at)} that {what} is not production.{" "}
          <button type="button" className="adm-link" disabled={busy || !editable} onClick={() => act(() => setupApi.withdrawNonProduction(kind, target.id))}>
            Withdraw
          </button>
        </span>
      </p>
    );
  }
  return (
    <label className="ints-guard is-warn">
      <input type="checkbox" checked={false} disabled={busy || !editable} onChange={() => act(() => setupApi.confirmNonProduction(kind, target.id))} />
      <span>
        I confirm that {what} is not a production {kind === "dynamics" ? "environment" : "database"}: it holds no real customer data. {kind === "dynamics" ? "Dataverse does not say what kind of environment it is." : "Fabric can't say what a database is used for."}
      </span>
    </label>
  );
}

function Job({ job }) {
  const title = job.status === "running" ? `Preparing ${job.label}…` : job.status === "done" ? `${job.label} is prepared` : `${job.label}: some steps did not succeed`;
  return (
    <div className={`ints-job is-${job.status}`} aria-live="polite">
      <p>
        <StatusIcon status={job.status === "done" ? "done" : job.status === "running" ? "running" : "failed"} /> <strong>{title}</strong>{" "}
        <small className="aur-muted">
          {job.by ? `${job.by} · ` : ""}
          {when(job.startedAt)}
          {job.summary ? ` · ${job.summary}` : ""}
        </small>
      </p>
      {job.steps.length > 0 && (
        <ol className="ints-items">
          {job.steps.map((s) => (
            <li key={s.id} className={`ints-item is-${s.status}`}>
              <StatusIcon status={s.status} />
              <span>
                {s.label}
                {s.note && <small> · {s.note}</small>}
                {s.ms != null && <small className="aur-muted"> ({(s.ms / 1000).toFixed(1)} s)</small>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * Step 4 (5 for Dynamics 365): the app adds what readiness found missing. Never in production: Dataverse's environment type
 * decides where it can be read; else (and for every Fabric database) an administrator confirms first, and it is kept
 * with the connection. `steps.check`: the readiness step's number.
 */
export function PrepareStep({ kind, target, job, editable, onChanged, steps = { check: 3 } }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const running = job?.status === "running";
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(onChanged, 2500);
    return () => clearInterval(timer);
  }, [running, onChanged]);
  if (!target) return <p className="aur-muted">Save {kind === "dynamics" ? "an environment" : "a KQL database"} in step 2, then check it in step {steps.check}.</p>;
  const check = target.check?.ok ? target.check : null;
  const env = check?.items.find((i) => i.id === "environment") ?? null;
  const production = env?.status === "blocked";
  const needsWord = kind === "fabric" || !env || env.status !== "ok";
  const allowed = !production && (!needsWord || Boolean(target.nonProduction));
  const label = kind === "dynamics" ? target.host : target.database;
  const prepare = async () => {
    const count = check?.summary.toPrepare ?? 0;
    if (!window.confirm(`Prepare ${label}? The app adds the ${count} ${count === 1 ? "part" : "parts"} step ${steps.check} found missing (${kind === "dynamics" ? "tables, columns, keys, queues and its role" : "tables, columns, functions and streaming ingestion"}). Nothing that is there is changed or deleted.`)) return;
    setBusy(true);
    setError(null);
    try {
      await setupApi.prepare(kind, target.id);
      await onChanged();
    } catch (e) {
      setError(e.message);
      await onChanged();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ints-prepare">
      {production && (
        <p className="ints-guard is-bad" role="alert">
          <ShieldAlert size={15} aria-hidden="true" />
          <span>
            {env.detail}. Ask your administrator for a sandbox or a copy without customer data (step 1) and connect that in step 2.
          </span>
        </p>
      )}
      {!production && kind === "dynamics" && env?.status === "ok" && (
        <p className="ints-guard is-ok">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>Dataverse says this is a {env.detail.split(" · ")[0]} environment: not production.</span>
        </p>
      )}
      {!production && needsWord && <NonProduction kind={kind} target={target} editable={editable} onChanged={onChanged} onError={setError} />}
      <div className="ints-actions">
        <button type="button" className="btn-primary" disabled={busy || running || !editable || !allowed || !check || check.summary.toPrepare === 0} onClick={prepare} data-perm="integrations.manage">
          {busy || running ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Hammer size={14} aria-hidden="true" />} Prepare {label}
        </button>
        <small className="aur-muted">{!check ? `Check readiness first (step ${steps.check})` : check.summary.toPrepare > 0 ? `${check.summary.toPrepare} to add` : check.summary.ready ? "Nothing to prepare: it is ready" : "Nothing the app can add: what is missing is for your administrator"}</small>
      </div>
      {error && (
        <div className="banner-error" role="alert">
          {error}
        </div>
      )}
      {job && job.target === target.id && <Job job={job} />}
    </div>
  );
}
