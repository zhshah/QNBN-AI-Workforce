import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowUpRight, Ban, CircleCheckBig, Clock3, FileText, Inbox, Link2, LoaderCircle, Mail, MessageCircle, MessageSquareText, Pencil, PhoneCall, RefreshCw, RotateCcw, Siren, Sparkles, Timer, TriangleAlert, UserRound, Waypoints, Workflow } from "lucide-react";
import { casesApi } from "./casesApi.js";
import { ago, dueIn, Empty, ENDED, endedAt, Field, fromInput, KIND, Modal, Note, OrgMark, ownerOptions, OwnerSelect, PartyMark, partyOrg, PersonMark, plural, PRIORITY, PriorityTag, SETTLED, shortOrg, slaOf, span, stamp, StatusPill, tally, toast, toInput, useAction, useLiveReload, useNow, zoneLabel } from "./casesKit.jsx";
import CaseParties from "./CaseParties.jsx";
import CaseTimeline from "./CaseTimeline.jsx";
import CaseVerify from "./CaseVerify.jsx";

const ORIGIN_ICON = { orchestrator: Sparkles, mission: Workflow, email: Mail, whatsapp: MessageCircle, sms: MessageSquareText, call: PhoneCall, alert: Siren, order: Inbox, a2a: Waypoints, manual: UserRound };
const OUTCOMES = [
  { id: "delivered", label: "Delivered as asked" },
  { id: "resolved-otherwise", label: "Resolved another way" },
  { id: "withdrawn", label: "Withdrawn by the customer" },
  { id: "not-delivered", label: "Could not be delivered" },
];
const SYSTEM = { d365: "Dynamics 365", qnbn: "Network records" };

/** "5 h 20 min" with its units smaller than its numbers. */
function Figure({ text }) {
  const parts = [...String(text).matchAll(/(\d+(?:\.\d+)?)\s*(min|h|d)\b/g)];
  if (!parts.length) return <>{text}</>;
  return parts.map(([, n, unit], i) => (
    <span key={i} className="cas-fig">
      {n}
      <small>{unit}</small>
    </span>
  ));
}

function Hero({ kase, team, me, now, onEdit, onClose, onReopen, busy }) {
  const sla = slaOf(kase, now);
  const settled = SETTLED.has(kase.status);
  const ended = ENDED.has(kase.status);
  const t = tally(kase);
  const checks = kase.verification?.checks ?? [];
  const checked = checks.filter((c) => c.done).length;
  const K = KIND[kase.kind] ?? KIND.other;
  const KindIcon = K.icon;
  const Origin = ORIGIN_ICON[kase.origin?.kind] ?? Inbox;
  const start = Date.parse(kase.createdAt);
  const due = Date.parse(kase.sla?.dueAt ?? kase.dueAt ?? "");
  const end = settled ? Date.parse(endedAt(kase)) : now;
  const used = Number.isFinite(due) && due > start ? Math.min(1, Math.max(0, (end - start) / (due - start))) : null;
  const owner = kase.owner ?? {};
  const parties = new Map((kase.parties ?? []).map((p) => [p.id, p]));
  const waits = [...(kase.waitingOn ?? [])].sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  return (
    <header className={`cas-hero is-${kase.status}`}>
      <div className="cas-hero-main">
        <p className="cas-eyebrow">
          <KindIcon size={13} aria-hidden="true" /> {K.label} <span aria-hidden="true">·</span> <span className="cas-mono">{kase.id}</span>
        </p>
        <h2 className="cas-hero-title">{kase.title}</h2>
        <div className="cas-hero-meta">
          <StatusPill status={kase.status} />
          <PriorityTag priority={kase.priority} />
          {kase.customer?.name && (
            <span className="cas-meta-who" title="Customer">
              <OrgMark name={kase.customer.name} size={22} />
              <span>{kase.customer.name}</span>
            </span>
          )}
          <span className="cas-meta-who" title={`Owner${owner.kind === "agent" ? " (AI agent)" : ""}`}>
            <PersonMark who={owner} team={team} size={22} />
            <span>
              {owner.name ?? "No owner"}
              {me?.id && owner.id === me.id ? " (you)" : ""}
            </span>
            <small>owner</small>
          </span>
          {kase.origin?.label && (
            <span className="cas-meta-origin">
              <Origin size={13} aria-hidden="true" /> {kase.origin.label}
            </span>
          )}
        </div>
        {!settled && waits.length > 0 && (
          <div className="cas-hero-wait">
            <span className="cas-hero-wait-label">Waiting on</span>
            {waits.slice(0, 3).map((w, i) => {
              const due = dueIn(w.dueAt, now, Boolean(w.overdue));
              const party = parties.get(w.partyId);
              return (
                <span key={`${w.partyId}-${i}`} className={`cas-wait-chip is-${due.tone}`} title={w.what}>
                  {party && <PartyMark party={party} team={team} size={18} />}
                  <b>{shortOrg(w.name || partyOrg(party))}</b>
                  <span>{due.text}</span>
                </span>
              );
            })}
            {waits.length > 3 && <span className="cas-muted">and {waits.length - 3} more</span>}
          </div>
        )}
        {ended && kase.closure && (
          <p className={`cas-hero-closure${kase.closure.override ? " is-warn" : ""}`}>
            <CircleCheckBig size={14} aria-hidden="true" />
            <span>
              {kase.status === "cancelled" ? "Cancelled" : "Closed"}
              {kase.closure.by?.name ? ` by ${kase.closure.by.name}` : ""}
              {kase.closure.at ? ` · ${stamp(kase.closure.at)}` : ""}
              {kase.status !== "cancelled" && kase.closure.outcome ? ` · ${kase.closure.outcome}` : ""}
              {kase.closure.note ? `. ${kase.closure.note.replace(/\.$/, "")}` : ""}.
              {kase.closure.override ? (
                <>
                  {" "}
                  <b>Closed without every check:</b> {kase.closure.override}
                </>
              ) : null}
            </span>
          </p>
        )}
        <div className="cas-hero-actions">
          {ended ? (
            <button type="button" className="btn-secondary" data-perm="missions.manage" onClick={onReopen} disabled={busy === "reopen"}>
              {busy === "reopen" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />} Reopen
            </button>
          ) : (
            <>
              <button type="button" className="btn-primary" data-perm="missions.manage" onClick={onClose}>
                <CircleCheckBig size={15} aria-hidden="true" /> Close the case
              </button>
              <button type="button" className="btn-secondary" data-perm="missions.manage" onClick={onEdit}>
                <Pencil size={14} aria-hidden="true" /> Owner, priority, due
              </button>
            </>
          )}
        </div>
      </div>
      <div className={`cas-hero-sla is-${sla.tone}`} role="group" aria-label="Time against the due time">
        <span className="cas-hero-sla-label">
          <Timer size={14} aria-hidden="true" /> {settled ? (sla.none ? "Finished" : sla.late ? "Finished late" : "Finished on time") : sla.none ? "No due time" : sla.late ? "Over the due time" : "Time left"}
        </span>
        <strong className="cas-hero-sla-value">{sla.none ? "–" : settled ? <Figure text={sla.long.replace(/^Finished /, "").replace(/ (late|early)$/, "")} /> : <Figure text={span(sla.minutes)} />}</strong>
        <small>{kase.dueAt || kase.sla?.dueAt ? `${settled ? (sla.late ? "after the due time · " : "before the due time · ") : "Due "}${stamp(kase.sla?.dueAt ?? kase.dueAt)}` : "Set a due time to track it"}</small>
        {used != null && (
          <span className="cas-meter" title={`${Math.round(used * 100)}% of the time used`}>
            <i style={{ width: `${Math.max(2, used * 100)}%` }} />
          </span>
        )}
        <dl className="cas-hero-facts">
          <div>
            <dt>Commitments</dt>
            <dd>
              {t.done}
              <small>/{t.total}</small>
            </dd>
          </div>
          <div>
            <dt>Checks</dt>
            <dd>
              {checked}
              <small>/{checks.length}</small>
            </dd>
          </div>
        </dl>
      </div>
    </header>
  );
}

function Summary({ kase, busy, onRefresh, now }) {
  const when = kase.summaryAt ? `${kase.summaryBy === "facts" ? "Written from the facts (the AI was not available)" : "Written by AI"} ${ago(kase.summaryAt, now)}` : "For leaders: written by AI from the timeline";
  return (
    <section className={`cas-panel-card cas-summary${busy ? " is-busy" : ""}`} aria-labelledby="cas-summary-h">
      <header className="cas-card-head">
        <span className="cas-head-icon is-ai">
          <Sparkles size={15} aria-hidden="true" />
        </span>
        <div className="cas-card-title">
          <h3 id="cas-summary-h">AI summary</h3>
          <p>{when}</p>
        </div>
        <button type="button" className="cas-btn-quiet" onClick={onRefresh} disabled={busy} data-perm="view.operations">
          <RefreshCw size={14} className={busy ? "spin" : undefined} aria-hidden="true" /> {busy ? "Writing…" : kase.summary ? "Refresh" : "Write it"}
        </button>
      </header>
      {busy && !kase.summary ? (
        <div className="cas-summary-wait" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      ) : kase.summary ? (
        <p className="cas-summary-text">{kase.summary}</p>
      ) : (
        <p className="cas-summary-empty">No summary yet. Write it and the AI reads the whole timeline: who owes what, what is late and what was agreed.</p>
      )}
    </section>
  );
}

function openThread(id, onNavigate) {
  sessionStorage.setItem("orc.thread", id);
  onNavigate?.("orchestrator");
}

/** Where the case came from and the work it is tied to: the AI Orchestrator, missions, alerts and records. */
function Links({ kase, now, onNavigate, onOpenWorkflow }) {
  const l = kase.links ?? {};
  const Origin = ORIGIN_ICON[kase.origin?.kind] ?? Inbox;
  const items = [
    ...(l.threads ?? []).map((id) => ({ key: id, icon: Sparkles, title: "AI Orchestrator conversation", sub: id, go: () => openThread(id, onNavigate) })),
    ...(l.missions ?? []).map((id) => ({ key: id, icon: Workflow, title: "Mission", sub: id, go: () => onOpenWorkflow?.(id) })),
    ...(l.alerts ?? []).map((id) => ({ key: id, icon: Siren, title: "NOC alert", sub: id, go: () => onNavigate?.("noc", "alerts") })),
    ...(l.records ?? []).map((r) => ({ key: `${r.system}-${r.id}`, record: r, title: r.label || r.id, sub: `${SYSTEM[r.system] ?? r.system} · ${r.kind} · ${r.id}` })),
  ];
  return (
    <section className="cas-panel-card cas-links" aria-labelledby="cas-links-h">
      <header className="cas-card-head">
        <span className="cas-head-icon">
          <Link2 size={15} aria-hidden="true" />
        </span>
        <div className="cas-card-title">
          <h3 id="cas-links-h">Origin & linked work</h3>
        </div>
      </header>
      <dl className="cas-facts">
        <div>
          <dt>From</dt>
          <dd>
            <Origin size={13} aria-hidden="true" /> {kase.origin?.label ?? "Opened by hand"}
            {kase.origin?.ref && !items.some((i) => i.sub === kase.origin.ref) ? <span className="cas-mono"> · {kase.origin.ref}</span> : null}
          </dd>
        </div>
        <div>
          <dt>Opened</dt>
          <dd>
            {stamp(kase.createdAt)} <span className="cas-muted">· {ago(kase.createdAt, now)}</span>
          </dd>
        </div>
        <div>
          <dt>Updated</dt>
          <dd>{ago(kase.updatedAt, now)}</dd>
        </div>
        {kase.closedAt && (
          <div>
            <dt>{kase.status === "cancelled" ? "Cancelled" : "Closed"}</dt>
            <dd>{stamp(kase.closedAt)}</dd>
          </div>
        )}
      </dl>
      {items.length > 0 ? (
        <ul className="cas-link-list">
          {items.map(({ key, icon: Icon, title, sub, go, record }) => (
            <li key={key}>
              {go ? (
                <button type="button" onClick={go}>
                  <span className="cas-link-icon">
                    <Icon size={14} aria-hidden="true" />
                  </span>
                  <span className="cas-link-text">
                    <b>{title}</b>
                    <small className="cas-mono">{sub}</small>
                  </span>
                  <ArrowUpRight size={14} aria-hidden="true" className="cas-link-go" />
                </button>
              ) : (
                <div className="cas-link-record">
                  <span className="cas-link-icon is-product">{record.system === "d365" ? <img src="/ms-icons/d365.svg" alt="" /> : <FileText size={14} aria-hidden="true" />}</span>
                  <span className="cas-link-text">
                    <b>{title}</b>
                    <small>{sub}</small>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="cas-quiet">No conversation, mission, alert or record is linked yet.</p>
      )}
    </section>
  );
}

function EditCase({ kase, team, me, organisation, onClose, onSaved }) {
  const owners = useMemo(() => ownerOptions(team, me, organisation), [team, me, organisation]);
  const current = kase.owner ? `${kase.owner.kind}:${kase.owner.id}` : "";
  const [title, setTitle] = useState(kase.title);
  const [owner, setOwner] = useState(current);
  const [priority, setPriority] = useState(kase.priority);
  const [due, setDue] = useState(toInput(kase.dueAt));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const patch = {};
  if (title.trim() && title.trim() !== kase.title) patch.title = title.trim();
  if (owner !== current) patch.owner = owners.find((o) => o.value === owner)?.owner;
  if (priority !== kase.priority) patch.priority = priority;
  if (due !== toInput(kase.dueAt)) patch.dueAt = due ? fromInput(due) : null;
  const changed = Object.keys(patch).length > 0;
  const save = async (body = patch) => {
    setBusy(true);
    setError(null);
    try {
      const result = await casesApi.update(kase.id, body);
      onSaved(result, body.status === "cancelled" ? "Cancelled the case" : "Saved");
    } catch (e) {
      if (!e.denied) setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Owner, priority and due time"
      sub={`${kase.id} · ${kase.title}`}
      icon={Pencil}
      onClose={onClose}
      busy={busy}
      onSubmit={() => changed && save()}
      footer={
        <>
          <button type="button" className="cas-btn-quiet is-danger cas-foot-start" data-perm="missions.manage" onClick={() => save({ status: "cancelled" })} disabled={busy}>
            <Ban size={14} aria-hidden="true" /> Cancel the case
          </button>
          {error && (
            <p className="cas-form-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Back
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !changed} data-perm="missions.manage">
            {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : null} Save
          </button>
        </>
      }
    >
      <div className="cas-form">
        <Field label="Title" wide>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
        </Field>
        <Field label="Owner" wide>
          <OwnerSelect options={owners} value={owner} onChange={setOwner} />
        </Field>
        <div className="cas-field">
          <span id="cas-edit-prio">Priority</span>
          <div className="cas-seg is-fill" role="radiogroup" aria-labelledby="cas-edit-prio">
            {Object.entries(PRIORITY).map(([key, p]) => (
              <button key={key} type="button" role="radio" aria-checked={priority === key} className={`is-${key}`} onClick={() => setPriority(key)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <Field label="Due" optional hint={zoneLabel()}>
          <span className="cas-input-row">
            <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
            {due && (
              <button type="button" className="cas-btn-quiet" onClick={() => setDue("")}>
                Clear
              </button>
            )}
          </span>
        </Field>
      </div>
    </Modal>
  );
}

function CloseCase({ kase, onClose, onClosed }) {
  const open = (kase.verification?.checks ?? []).filter((c) => !c.done);
  const [outcome, setOutcome] = useState(OUTCOMES[0].id);
  const [note, setNote] = useState("");
  const [override, setOverride] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const needsReason = open.length > 0 && kase.verification?.required !== false;
  const ready = !needsReason || override.trim().length >= 5;
  const submit = async () => {
    if (!ready) return setError("Say why it closes without every check.");
    setBusy(true);
    setError(null);
    try {
      const label = OUTCOMES.find((o) => o.id === outcome)?.label ?? outcome;
      const result = await casesApi.close(kase.id, { outcome: label, note: note.trim() || undefined, override: needsReason ? override.trim() : undefined });
      onClosed(result);
    } catch (e) {
      if (!e.denied) setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Close the case"
      sub={`${kase.id} · ${kase.title}`}
      icon={CircleCheckBig}
      onClose={onClose}
      busy={busy}
      onSubmit={submit}
      footer={
        <>
          {error && (
            <p className="cas-form-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Keep it open
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !ready} data-perm="missions.manage">
            {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <CircleCheckBig size={15} aria-hidden="true" />} {needsReason ? "Close without every check" : "Close the case"}
          </button>
        </>
      }
    >
      <div className="cas-form">
        {needsReason ? (
          <div className="is-wide">
            <Note tone="warn" icon={TriangleAlert}>
              <b>{plural(open.length, "check")} not done:</b> {open.map((c) => c.label).join(", ")}. The outcome is verified before a case closes; to close it anyway, give the reason. It is kept with the case.
            </Note>
          </div>
        ) : (
          <div className="is-wide">
            <Note tone="ok" icon={CircleCheckBig}>
              Every check is done{kase.verification?.verifiedBy ? `, verified by ${kase.verification.verifiedBy}` : ""}.
            </Note>
          </div>
        )}
        <fieldset className="cas-choice is-wide">
          <legend>Outcome</legend>
          {OUTCOMES.map((o) => (
            <label key={o.id} className={outcome === o.id ? "is-on" : undefined}>
              <input type="radio" name="cas-outcome" value={o.id} checked={outcome === o.id} onChange={() => setOutcome(o.id)} />
              <span>{o.label}</span>
            </label>
          ))}
        </fieldset>
        {needsReason && (
          <Field label="Why it closes without every check" wide>
            <textarea value={override} onChange={(e) => setOverride(e.target.value)} rows={2} maxLength={500} placeholder="The customer confirmed by phone; the acceptance report follows next week." />
          </Field>
        )}
        <Field label="Note for the record" optional wide>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} />
        </Field>
      </div>
    </Modal>
  );
}

function RoomSkeleton({ onBack, backLabel }) {
  return (
    <div className="cas-room is-loading" aria-busy="true">
      <nav className="cas-crumbs" aria-label="Breadcrumb">
        <button type="button" className="cas-back" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" /> {backLabel}
        </button>
      </nav>
      <div className="cas-hero is-ghost" />
      <div className="cas-room-grid">
        <div className="cas-room-main">
          <div className="cas-panel-card is-ghost" />
          <div className="cas-panel-card is-ghost is-tall" />
        </div>
        <div className="cas-room-side">
          <div className="cas-panel-card is-ghost" />
        </div>
      </div>
    </div>
  );
}

/** One case, end to end: where it stands, who owes what by when, everything that happened, and the checks before it closes. */
export default function CaseRoom({ id, team, me, organisation, onNavigate, onOpenWorkflow, onBack, backLabel, onChanged }) {
  const now = useNow();
  const [kase, setKase] = useState(null);
  const [error, setError] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [run, busy] = useAction();
  const load = useCallback(async () => {
    try {
      const result = await casesApi.get(id);
      setKase(result.case);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);
  useLiveReload(load, 45_000);
  const apply = useCallback(
    (result) => {
      if (result?.case) {
        setKase(result.case);
        onChanged?.();
      }
      return result;
    },
    [onChanged],
  );
  const act = useCallback((key, fn, options) => run(key, async () => apply(await fn()), options), [run, apply]);

  if (!kase) {
    if (error)
      return (
        <div className="cas-room">
          <nav className="cas-crumbs" aria-label="Breadcrumb">
            <button type="button" className="cas-back" onClick={onBack}>
              <ArrowLeft size={15} aria-hidden="true" /> {backLabel}
            </button>
          </nav>
          <Empty
            icon={Clock3}
            title={error.status === 404 ? `There is no case ${id}` : `Case ${id} could not be read`}
            action={
              <button type="button" className="btn-secondary" onClick={error.status === 404 ? onBack : load}>
                {error.status === 404 ? "Back to the cases" : "Try again"}
              </button>
            }
          >
            {error.status === 404 ? "It may have been removed, or the link is wrong." : error.message}
          </Empty>
        </div>
      );
    return <RoomSkeleton onBack={onBack} backLabel={backLabel} />;
  }

  return (
    <div className="cas-room">
      <nav className="cas-crumbs" aria-label="Breadcrumb">
        <button type="button" className="cas-back" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" /> {backLabel}
        </button>
        <span aria-hidden="true">/</span>
        <span aria-current="page" className="cas-mono">
          {kase.id}
        </span>
        {error && <span className="cas-crumbs-note">Not up to date: {error.message}</span>}
      </nav>
      <Hero kase={kase} team={team} me={me} now={now} busy={busy} onEdit={() => setDialog("edit")} onClose={() => setDialog("close")} onReopen={() => act("reopen", () => casesApi.update(kase.id, { status: "open" }), { ok: `Reopened ${kase.id}` })} />
      <div className="cas-room-grid">
        <div className="cas-room-main">
          <Summary kase={kase} now={now} busy={busy === "summary"} onRefresh={() => act("summary", () => casesApi.summary(kase.id), { ok: "The AI summary is up to date", fail: "The summary could not be written" })} />
          <CaseParties kase={kase} team={team} now={now} act={act} busy={busy} onOpenWorkflow={onOpenWorkflow} />
          <CaseTimeline kase={kase} team={team} now={now} act={act} busy={busy} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />
        </div>
        <aside className="cas-room-side" aria-label="Verification and linked work">
          <CaseVerify kase={kase} act={act} busy={busy} />
          <Links kase={kase} now={now} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />
        </aside>
      </div>
      {dialog === "edit" && (
        <EditCase
          kase={kase}
          team={team}
          me={me}
          organisation={organisation}
          onClose={() => setDialog(null)}
          onSaved={(result, word) => {
            apply(result);
            setDialog(null);
            toast(word);
          }}
        />
      )}
      {dialog === "close" && (
        <CloseCase
          kase={kase}
          onClose={() => setDialog(null)}
          onClosed={(result) => {
            apply(result);
            setDialog(null);
            toast(`Closed ${kase.id}`);
          }}
        />
      )}
    </div>
  );
}
