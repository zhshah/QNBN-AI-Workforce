import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  AtSign,
  BellOff,
  BellRing,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsUp,
  CircleCheck,
  CircleX,
  Clock3,
  Cog,
  Ellipsis,
  Fingerprint,
  Link2,
  ListTree,
  MessageSquareText,
  Phone,
  Repeat,
  RotateCcw,
  Send,
  ShieldUser,
  Siren,
  Sparkles,
  TimerOff,
  UserPlus,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { useLive } from "../../../api.js";
import { alertsApi } from "./alertsApi.js";
import { AssignPicker, ResolveForm, SuppressForm } from "./alertForms.jsx";
import {
  age,
  agentName,
  AgentAvatar,
  Btn,
  CHANNEL,
  dohaTime,
  dohaWhen,
  ErrorNote,
  mins,
  Note,
  num,
  PersonAvatar,
  plural,
  relative,
  resolutionLabel,
  SevChip,
  shortWhen,
  Skeleton,
  slaOf,
  SourceMark,
  StatusChip,
  useCoalesced,
  useDialogKeys,
  useGate,
  useNow,
  useRead,
  Who,
} from "./alertsKit.jsx";

const EVENT = {
  raised: [BellRing, "Raised"],
  repeated: [Repeat, "Repeated"],
  acknowledged: [Check, "Acknowledged"],
  assigned: [UserPlus, "Assigned"],
  escalated: [ChevronsUp, "Escalated"],
  notified: [Send, "Notified"],
  comment: [MessageSquareText, "Comment"],
  agent: [Sparkles, "AI agent"],
  resolved: [CircleCheck, "Resolved"],
  reopened: [RotateCcw, "Reopened"],
  suppressed: [BellOff, "Suppressed"],
  linked: [Link2, "Linked"],
};
const TARGET_ICON = { oncall: UserRound, "duty-manager": ShieldUser, role: Users, person: UserRound, group: Users, email: AtSign, phone: Phone, agent: Bot };
const deliveryTone = (text) => (/\b(failed|no answer|bounced|rejected|not delivered|unavailable)\b/i.test(text) ? "bad" : /\b(delivered|sent|answered|read)\b/i.test(text) ? "ok" : "info");
const sentenceStart = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

/** The AI's recommendation, when its summary carries one ("… Recommendation: …"). */
function splitRecommendation(text) {
  const m = String(text ?? "").match(/^(.*?)(?:\s*Recommendation:\s*)(.+)$/is);
  return m ? [m[1].trim(), m[2].trim()] : [String(text ?? "").trim(), null];
}

/**
 * One alert, in full: what and where, its SLA, the AI agent's triage, the escalation ladder with every notification,
 * the related alerts and incident, the whole timeline and the comments; with every action a NOC engineer takes on it.
 * `ids` are the queue's alerts, for previous and next.
 */
export default function AlertDrawer({ id, ids = [], onOpen, onClose, onChanged, candidates, escalation, onNavigate, onOpenWorkflow }) {
  const ref = useRef(null);
  const bodyRef = useRef(null);
  const titleId = useId();
  const gate = useGate();
  const now = useNow(10_000);
  const detail = useRead(() => alertsApi.get(id), [id]);
  const reloadDetail = useCoalesced(detail.reload, 300);
  useLive("noc.alerts.updated", reloadDetail);
  useDialogKeys(ref, onClose);
  const [panel, setPanel] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    setPanel(null);
    setError(null);
    setMenu(false);
    bodyRef.current?.scrollTo({ top: 0 });
  }, [id]);
  useEffect(() => {
    if (!menu) return undefined;
    const away = (e) => !e.target.closest?.(".nal-menu-wrap") && setMenu(false);
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [menu]);
  const index = ids.indexOf(id);
  const prev = index > 0 ? ids[index - 1] : null;
  const next = index >= 0 && index < ids.length - 1 ? ids[index + 1] : null;
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.("input, textarea, select, [contenteditable]") || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "j" && next) onOpen(next);
      if (e.key === "k" && prev) onOpen(prev);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, onOpen]);

  const a = detail.data?.alert ?? null;
  const manage = gate("missions.manage");
  const start = gate("missions.start");
  const run = async (name, call) => {
    setBusy(name);
    setError(null);
    try {
      const r = await call();
      if (r?.alert) detail.setData((d) => ({ ...d, alert: r.alert }));
      setPanel(null);
      setMenu(false);
      onChanged?.();
      reloadDetail();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const policy = useMemo(() => (a?.escalation ? (escalation?.policies ?? []).find((p) => p.id === a.escalation.policyId) ?? null : null), [a, escalation]);
  const resolved = a && (a.status === "resolved" || a.status === "closed");
  const acked = Boolean(a?.acknowledgedAt);
  const level = a?.escalation?.level ?? 0;
  const nextLevel = policy?.levels?.[level] ?? null;
  const triaging = a?.agent?.triage === "running" || a?.agent?.triage === "pending";
  const agentKey = a?.agent?.by ?? "operations";
  const toggle = (name) => {
    setPanel((p) => (p === name ? null : name));
    setMenu(false);
    setError(null);
    bodyRef.current?.scrollTo({ top: 0 });
  };

  return createPortal(
    <div className="nal-layer is-drawer" role="presentation" data-raw onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside ref={ref} className="nal-drawer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="nal-drawer-head">
          <div className="nal-drawer-bar">
            <div className="nal-drawer-nav">
              <button type="button" className="nal-icon-btn" onClick={() => prev && onOpen(prev)} disabled={!prev} aria-label="Previous alert (K)" title="Previous alert (K)">
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <button type="button" className="nal-icon-btn" onClick={() => next && onOpen(next)} disabled={!next} aria-label="Next alert (J)" title="Next alert (J)">
                <ChevronRight size={16} aria-hidden="true" />
              </button>
              {index >= 0 && (
                <small>
                  {num(index + 1)} of {num(ids.length)} in the queue
                </small>
              )}
            </div>
            <span className="nal-mono nal-drawer-id">{a?.id ?? id}</span>
            <button type="button" className="nal-icon-btn" onClick={onClose} aria-label="Close">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          {a ? (
            <>
              <div className="nal-drawer-tags">
                <SevChip severity={a.severity} />
                <StatusChip status={a.status} until={a.suppressedUntil} />
                {level > 0 && !resolved && (
                  <span className={`nal-level is-wide${level < 2 ? " is-first" : ""}`} title={a.escalation.policyName}>
                    Level {level} · {a.escalation.levelName}
                  </span>
                )}
                {a.count > 1 && <span className="nal-count is-chip">×{num(a.count)}</span>}
                <SourceMark source={a.source} size={20} withName />
              </div>
              <h2 id={titleId} className="nal-drawer-title">
                {a.title}
              </h2>
              <p className="nal-drawer-where">
                {a.resource?.name && <span className="nal-mono">{a.resource.name}</span>}
                {a.resource?.type && <span>{a.resource.type.toUpperCase() === a.resource.type ? a.resource.type : a.resource.type === "olt" ? "OLT" : a.resource.type}</span>}
                {a.resource?.site && <span>{a.resource.site}</span>}
                {a.resource?.segment && a.resource.segment !== a.resource.name && <span>Segment {a.resource.segment}</span>}
                {a.service && <span>{a.service}</span>}
                {(a.tags ?? []).map((t) => (
                  <span key={t} className="nal-tag">
                    {t}
                  </span>
                ))}
              </p>
              <div className="nal-drawer-actions">
                {resolved ? (
                  <Btn tone="primary" icon={RotateCcw} gate={manage} onClick={() => toggle("reopen")} aria-expanded={panel === "reopen"}>
                    Reopen
                  </Btn>
                ) : (
                  <>
                    {!acked && (
                      <Btn tone="primary" icon={Check} gate={manage} busy={busy === "acknowledge"} onClick={() => run("acknowledge", () => alertsApi.acknowledge(a.id))}>
                        Acknowledge
                      </Btn>
                    )}
                    <Btn icon={UserPlus} gate={manage} onClick={() => toggle("assign")} aria-expanded={panel === "assign"} className={panel === "assign" ? "is-on" : ""}>
                      {a.assignee ? "Reassign" : "Assign"}
                    </Btn>
                    <Btn icon={ChevronsUp} gate={manage} onClick={() => toggle("escalate")} aria-expanded={panel === "escalate"} className={panel === "escalate" ? "is-on" : ""} disabled={policy && !nextLevel} title={policy && !nextLevel ? "Already at the top of the ladder" : undefined}>
                      Escalate now
                    </Btn>
                    <Btn tone={acked ? "ok" : "ghost"} icon={CircleCheck} gate={manage} onClick={() => toggle("resolve")} aria-expanded={panel === "resolve"} className={panel === "resolve" ? "is-on" : ""}>
                      Resolve
                    </Btn>
                    <Btn tone="ai" icon={Sparkles} gate={start} busy={busy === "triage"} disabled={triaging} title={triaging ? `${agentName(agentKey)} is on it` : `Let ${agentName("operations")} check the impact, related alerts and the runbook`} onClick={() => run("triage", () => alertsApi.triage(a.id))}>
                      {a.agent?.triage === "done" ? "Triage again" : `Let ${agentName("operations")} triage`}
                    </Btn>
                  </>
                )}
                <div className="nal-menu-wrap">
                  <button type="button" className="nal-btn is-ghost is-md nal-more-btn" aria-haspopup="menu" aria-expanded={menu} aria-label="More actions" title="More actions" onClick={() => setMenu((m) => !m)}>
                    <Ellipsis size={16} aria-hidden="true" />
                  </button>
                  {menu && (
                    <div className="nal-menu" role="menu" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setMenu(false))}>
                      {!resolved && (
                        <button type="button" role="menuitem" className={!manage.ok ? "is-denied" : ""} aria-disabled={!manage.ok || undefined} title={manage.why ?? undefined} onClick={() => manage.ok && toggle("suppress")}>
                          <BellOff size={14} aria-hidden="true" /> Suppress for…
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenu(false);
                          onClose();
                          onNavigate?.("noc", "incidents");
                        }}
                      >
                        <Siren size={14} aria-hidden="true" /> {a.links?.incidentId ? `Open the war room for ${a.links.incidentId}` : "Open a war room"}
                      </button>
                      {a.links?.missionId && onOpenWorkflow && (
                        <button type="button" role="menuitem" onClick={() => (setMenu(false), onOpenWorkflow(a.links.missionId))}>
                          <ArrowUpRight size={14} aria-hidden="true" /> Open mission {a.links.missionId}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <h2 id={titleId} className="nal-drawer-title is-loading">
              {detail.error ? "Alert not available" : "Loading the alert…"}
            </h2>
          )}
        </header>

        <div className="nal-drawer-body" ref={bodyRef}>
          {a && panel && (
            <div className="nal-panel" role="region" aria-label={{ assign: "Assign", resolve: "Resolve", suppress: "Suppress", escalate: "Escalate", reopen: "Reopen" }[panel]}>
              <header className="nal-panel-head">
                <strong>{{ assign: a.assignee ? "Reassign the alert" : "Assign the alert", resolve: "Resolve the alert", suppress: "Suppress for planned works", escalate: "Escalate now", reopen: "Reopen the alert" }[panel]}</strong>
                <button type="button" className="nal-icon-btn" onClick={() => setPanel(null)} aria-label="Close this panel">
                  <X size={14} aria-hidden="true" />
                </button>
              </header>
              {panel === "assign" && <AssignPicker candidates={candidates} current={a.assignee} busy={busy === "assign"} onPick={(who) => run("assign", () => alertsApi.assign(a.id, { kind: who.kind, id: who.id }))} />}
              {panel === "resolve" && <ResolveForm busy={busy === "resolve"} onCancel={() => setPanel(null)} onSubmit={(code, note) => run("resolve", () => alertsApi.resolve(a.id, code, note))} />}
              {panel === "suppress" && <SuppressForm busy={busy === "suppress"} onCancel={() => setPanel(null)} onSubmit={(m, reason) => run("suppress", () => alertsApi.suppress(a.id, m, reason))} />}
              {panel === "escalate" && <EscalateForm alert={a} nextLevel={nextLevel} busy={busy === "escalate"} onCancel={() => setPanel(null)} onSubmit={(note) => run("escalate", () => alertsApi.escalate(a.id, note))} />}
              {panel === "reopen" && <NoteForm label="Why reopen it? (optional)" placeholder="e.g. It came back after the splice" submit="Reopen" busy={busy === "reopen"} onCancel={() => setPanel(null)} onSubmit={(note) => run("reopen", () => alertsApi.reopen(a.id, note))} />}
            </div>
          )}
          {error && (
            <Note tone="bad" icon={CircleX}>
              {error}
            </Note>
          )}
          {detail.error && !a ? (
            <ErrorNote error={detail.error} onRetry={detail.reload} title={detail.error.status === 404 ? "This alert is no longer here" : "The alert could not be read"} />
          ) : !a ? (
            <Skeleton rows={9} />
          ) : (
            <>
              {a.description && <p className="nal-drawer-desc">{a.description}</p>}
              <Sla a={a} now={now} />
              <Triage a={a} start={start} busy={busy === "triage"} onTriage={() => run("triage", () => alertsApi.triage(a.id))} onOpenWorkflow={onOpenWorkflow} />
              <Ladder a={a} policy={policy} now={now} channels={escalation?.channels ?? []} />
              <Related detail={detail.data} now={now} onOpen={onOpen} onNavigate={onNavigate} onClose={onClose} />
              <Facts a={a} now={now} onOpenWorkflow={onOpenWorkflow} />
              <Timeline a={a} now={now} />
            </>
          )}
        </div>
        {a && <Comment id={a.id} gate={gate("view.operations")} onSent={(alert) => (detail.setData((d) => ({ ...d, alert })), onChanged?.())} />}
      </aside>
    </div>,
    document.body,
  );
}

function EscalateForm({ alert, nextLevel, busy, onSubmit, onCancel }) {
  const [note, setNote] = useState("");
  const level = (alert.escalation?.level ?? 0) + 1;
  return (
    <form
      className="nal-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(note.trim());
      }}
    >
      <p className="nal-panel-lead">
        {nextLevel ? (
          <>
            Moves the alert to <strong>level {level} · {nextLevel.name}</strong> now and notifies {nextLevel.notify.map((t) => t.label || t.ref).join(", ")} by {nextLevel.channels.map((c) => CHANNEL[c]?.label ?? c).join(", ")}.
          </>
        ) : (
          <>Moves the alert to the next level of its escalation ladder now and notifies the people on it.</>
        )}
      </p>
      <label className="nal-field">
        <span className="nal-field-label">Note for them (optional)</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. Needs a decision on the outage notice" data-autofocus />
      </label>
      <div className="nal-form-actions">
        <button type="button" className="nal-btn is-ghost" onClick={onCancel}>
          Cancel
        </button>
        <Btn type="submit" tone="danger" icon={ChevronsUp} busy={busy}>
          Escalate now
        </Btn>
      </div>
    </form>
  );
}

function NoteForm({ label, placeholder, submit, busy, onSubmit, onCancel }) {
  const [note, setNote] = useState("");
  return (
    <form
      className="nal-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(note.trim());
      }}
    >
      <label className="nal-field">
        <span className="nal-field-label">{label}</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={placeholder} data-autofocus />
      </label>
      <div className="nal-form-actions">
        <button type="button" className="nal-btn is-ghost" onClick={onCancel}>
          Cancel
        </button>
        <Btn type="submit" tone="primary" busy={busy}>
          {submit}
        </Btn>
      </div>
    </form>
  );
}

/** The two SLA clocks: acknowledge by, resolve by; met, running or over. */
function Sla({ a, now }) {
  const clock = (kind) => {
    const due = kind === "ack" ? a.sla?.ackDueAt : a.sla?.resolveDueAt;
    const from = kind === "ack" ? a.firstSeenAt : (a.acknowledgedAt ?? a.firstSeenAt);
    const doneAt = kind === "ack" ? a.acknowledgedAt : a.resolvedAt;
    const breached = kind === "ack" ? a.sla?.ackBreached : a.sla?.resolveBreached;
    if (!due) return null;
    const span = Math.max(1, Date.parse(due) - Date.parse(a.firstSeenAt));
    const end = doneAt ? Date.parse(doneAt) : now;
    const used = Math.max(0, Math.min(1.2, (end - Date.parse(a.firstSeenAt)) / span));
    const late = doneAt ? breached || Date.parse(doneAt) > Date.parse(due) : breached || now > Date.parse(due);
    const live = slaOf(a, now);
    const late1 = (m) => mins(m >= 1 ? Math.round(m) : m);
    const state = doneAt ? (late ? `Late by ${late1((Date.parse(doneAt) - Date.parse(due)) / 60_000)}` : `Met at ${dohaTime(doneAt)}`) : a.status === "suppressed" ? "Paused while suppressed" : late ? `${late1((now - Date.parse(due)) / 60_000)} over` : `Due ${relative(due, now)}`;
    const tone = doneAt ? (late ? "bad" : "ok") : a.status === "suppressed" ? "muted" : late ? "bad" : live.kind === kind && live.tone === "warn" ? "warn" : "info";
    return { label: kind === "ack" ? "Acknowledge by" : "Resolve by", due, state, tone, used, from };
  };
  const rows = [clock("ack"), clock("resolve")].filter(Boolean);
  if (!rows.length) return null;
  return (
    <section className="nal-section nal-sla-block" aria-label="SLA">
      {rows.map((r) => (
        <div key={r.label} className={`nal-sla-clock is-${r.tone}`}>
          <span className="nal-sla-label">
            <Clock3 size={13} aria-hidden="true" /> {r.label} <b>{dohaTime(r.due)}</b>
          </span>
          <span className="nal-sla-meter" aria-hidden="true">
            <span style={{ width: `${Math.min(100, r.used * 100)}%` }} />
          </span>
          <span className="nal-sla-state">{r.state}</span>
        </div>
      ))}
    </section>
  );
}

function Facts({ a, now, onOpenWorkflow }) {
  const links = Object.entries(a.links ?? {}).filter(([, v]) => v);
  const LINK = { incidentId: "Incident", missionId: "Mission", caseId: "Case", changeId: "Change", ticketId: "Ticket" };
  return (
    <section className="nal-section" aria-label="Details">
      <dl className="nal-facts">
        <div>
          <dt>Owner</dt>
          <dd>
            <Who who={a.assignee} size={22} />
          </dd>
        </div>
        <div>
          <dt>First seen</dt>
          <dd title={dohaWhen(a.firstSeenAt)}>
            {shortWhen(a.firstSeenAt, now)} <span className="nal-muted">· {age(a.firstSeenAt, now)} ago</span>
          </dd>
        </div>
        <div>
          <dt>Last seen</dt>
          <dd title={dohaWhen(a.lastSeenAt)}>
            {shortWhen(a.lastSeenAt, now)}
            {a.count > 1 && <span className="nal-muted"> · {num(a.count)} times</span>}
          </dd>
        </div>
        <div>
          <dt>{a.acknowledgedAt ? "Acknowledged" : "Shift"}</dt>
          <dd>{a.acknowledgedAt ? `${dohaTime(a.acknowledgedAt)} by ${a.acknowledgedBy?.kind === "agent" ? agentName(a.acknowledgedBy.name) : (a.acknowledgedBy?.name ?? "–")}` : a.shift ? `${a.shift.crew}${a.shift.dutyManager ? ` · ${a.shift.dutyManager}` : ""}` : "–"}</dd>
        </div>
        {a.resolvedAt && (
          <div className="is-wide">
            <dt>Resolved</dt>
            <dd>
              {dohaWhen(a.resolvedAt)} by {a.resolvedBy?.name ?? "–"} · <strong>{resolutionLabel(a.resolution?.code)}</strong>
              {a.resolution?.note ? ` · “${a.resolution.note}”` : ""}
            </dd>
          </div>
        )}
        {links.length > 0 && (
          <div className="is-wide">
            <dt>Linked</dt>
            <dd className="nal-links">
              {links.map(([k, v]) =>
                k === "missionId" && onOpenWorkflow ? (
                  <button key={k} type="button" className="nal-linkchip" onClick={() => onOpenWorkflow(v)}>
                    {LINK[k]} <span className="nal-mono">{v}</span> <ArrowUpRight size={12} aria-hidden="true" />
                  </button>
                ) : (
                  <span key={k} className="nal-linkchip is-static">
                    {LINK[k] ?? k} <span className="nal-mono">{v}</span>
                  </span>
                ),
              )}
            </dd>
          </div>
        )}
        <div className="is-wide">
          <dt>
            <Fingerprint size={12} aria-hidden="true" /> Fingerprint
          </dt>
          <dd className="nal-mono nal-small" title="Repeats with the same fingerprint add to this alert's count">
            {a.fingerprint}
          </dd>
        </div>
      </dl>
    </section>
  );
}

/** The AI agent's triage: what it found, what it recommends, and its mission. */
function Triage({ a, start, busy, onTriage, onOpenWorkflow }) {
  const t = a.agent;
  const key = t?.by ?? "operations";
  const name = agentName(key);
  const [said, inSummary] = splitRecommendation(t?.summary);
  const recommendation = t?.recommendation || inSummary;
  const found = said;
  const missionId = t?.missionId ?? null;
  const impact = t?.impact && typeof t.impact === "object" ? t.impact : null;
  const facts = [
    impact && (impact.circuits || impact.clients) ? `${plural(impact.circuits ?? 0, "circuit")} · ${plural(impact.clients ?? 0, "client")}${impact.critical ? ` · ${num(impact.critical)} critical` : ""}${impact.unprotected ? ` · ${num(impact.unprotected)} unprotected` : ""}` : null,
    t?.likelyCause && !/^not clear/i.test(t.likelyCause) ? `Likely cause: ${t.likelyCause}` : null,
    t?.runbook ? `Runbook: ${t.runbook}` : null,
    t?.related ? `${plural(t.related, "related alert")} open` : null,
  ].filter(Boolean);
  if (!t?.triage) {
    return (
      <section className="nal-section nal-ai is-idle" aria-label="AI triage">
        <AgentAvatar agent="operations" size={38} />
        <div className="nal-ai-text">
          <strong>No AI triage yet</strong>
          <p>
            {agentName("operations")} checks the impact on clients and circuits from the network twin, the related alerts and the matching runbook, and recommends what to do.
          </p>
        </div>
        <Btn tone="ai" size="sm" icon={Sparkles} gate={start} busy={busy} onClick={onTriage}>
          Let {agentName("operations")} triage
        </Btn>
      </section>
    );
  }
  const running = t.triage === "running" || t.triage === "pending";
  return (
    <section className={`nal-section nal-ai is-${t.triage}`} aria-label="AI triage" aria-busy={running || undefined}>
      <header className="nal-ai-head">
        <AgentAvatar agent={key} size={38} live={running} />
        <div>
          <strong>
            {name} <span className="nal-muted">· AI triage</span>
          </strong>
          <small>{t.triage === "pending" ? "Waiting to start" : t.triage === "running" ? "Working on it now" : t.triage === "failed" ? "Did not finish" : "Done"}</small>
        </div>
        {missionId && onOpenWorkflow && (
          <button type="button" className="nal-linkchip" onClick={() => onOpenWorkflow(missionId)} title="Open the mission: every step the agent took">
            Mission <span className="nal-mono">{missionId}</span> <ArrowUpRight size={12} aria-hidden="true" />
          </button>
        )}
      </header>
      {running ? (
        <div className="nal-ai-working" aria-live="polite">
          <span className="nal-shimmer">Reading the network twin, the related alerts and the runbook…</span>
          <i />
          <i />
        </div>
      ) : t.triage === "failed" ? (
        <div className="nal-ai-body">
          <p className="nal-ai-found">{t.summary || "The triage did not finish."}</p>
          <Btn tone="ai" size="sm" icon={Sparkles} gate={start} busy={busy} onClick={onTriage}>
            Try again
          </Btn>
        </div>
      ) : (
        <div className="nal-ai-body">
          {found && <p className="nal-ai-found">{found}</p>}
          {facts.length > 0 && (
            <ul className="nal-ai-facts" aria-label="What the agent checked">
              {facts.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
          {recommendation && (
            <div className="nal-ai-rec">
              <span>Recommendation</span>
              <p>{recommendation}</p>
            </div>
          )}
          {!found && !recommendation && t.triage === "done" && <p className="nal-muted">The agent left no summary.</p>}
        </div>
      )}
    </section>
  );
}

/** The escalation ladder: each level, who it notifies on which channels, what was delivered, and what comes next. */
function Ladder({ a, policy, now, channels }) {
  const esc = a.escalation;
  if (!esc) return null;
  const levels = policy?.levels?.length ? policy.levels : Array.from({ length: Math.max(1, Number(esc.levels) || esc.level || 1) }, (_, i) => ({ name: i + 1 === esc.level ? (esc.levelName ?? `Level ${i + 1}`) : `Level ${i + 1}`, afterMinutes: null, notify: [], channels: [], repeatMinutes: 0 }));
  const current = esc.level ?? 1;
  const resolved = a.status === "resolved" || a.status === "closed";
  const notes = (a.timeline ?? []).filter((e) => e.kind === "notified" || e.kind === "escalated");
  const levelOf = (e) => (Number.isFinite(e.level) ? e.level : Number(String(e.text ?? "").match(/\blevel (\d+)\b/i)?.[1]) || null);
  const byLevel = (i) => notes.filter((e) => levelOf(e) === i);
  const loose = notes.filter((e) => levelOf(e) == null);
  const toneOf = (e) => (e.ok === true ? "ok" : e.ok === false ? "bad" : e.kind === "escalated" ? "warn" : deliveryTone(e.text));
  const unavailable = Object.fromEntries(channels.filter((c) => !c.available).map((c) => [c.id, c.why ?? "Not available"]));
  const state = resolved ? "Closed with the alert" : esc.stopped ? (a.status === "suppressed" ? "Paused: the alert is suppressed" : `Stopped: acknowledged${a.acknowledgedAt ? ` at ${dohaTime(a.acknowledgedAt)}` : ""}`) : esc.nextAt ? `Next level ${relative(esc.nextAt, now)} (${dohaTime(esc.nextAt)})` : current >= levels.length ? "At the top of the ladder" : "Running";
  return (
    <section className="nal-section" aria-label="Escalation">
      <header className="nal-section-head">
        <ListTree size={15} aria-hidden="true" />
        <h3>Escalation</h3>
        <span className="nal-muted">{esc.policyName ?? policy?.name ?? "Default policy"}</span>
        <span className={`nal-pill ${esc.stopped || resolved ? "is-muted" : esc.nextAt ? "is-warn" : "is-info"}`}>{state}</span>
      </header>
      <ol className="nal-ladder">
        {levels.map((l, i) => {
          const n = i + 1;
          const st = resolved ? (n <= current ? "done" : "skipped") : n < current ? "done" : n === current ? (esc.stopped ? "done" : "current") : n === current + 1 && !esc.stopped ? "next" : "later";
          const at = l.afterMinutes == null ? null : Date.parse(a.firstSeenAt) + l.afterMinutes * 60_000;
          const sent = byLevel(n);
          return (
            <li key={n} className={`is-${st}`}>
              <span className="nal-ladder-mark" aria-hidden="true">
                {st === "done" ? <Check size={12} /> : n}
              </span>
              <div className="nal-ladder-body">
                <div className="nal-ladder-title">
                  <strong>
                    Level {n} · {l.name}
                  </strong>
                  <small>
                    {l.afterMinutes == null ? "" : l.afterMinutes ? `after ${mins(l.afterMinutes)}` : "when raised"}
                    {st === "next" && esc.nextAt ? ` · ${relative(esc.nextAt, now)}` : (st === "later" || st === "next") && at ? ` · ${dohaTime(at)}` : ""}
                    {l.repeatMinutes ? ` · repeats every ${mins(l.repeatMinutes)}` : ""}
                  </small>
                </div>
                {(l.notify?.length > 0 || l.channels?.length > 0) && (
                  <div className="nal-ladder-who">
                    {(l.notify ?? []).map((t, k) => {
                      const Icon = TARGET_ICON[t.kind] ?? UserRound;
                      return (
                        <span key={k} className="nal-target">
                          {t.kind === "agent" ? <AgentAvatar agent={t.ref} size={18} /> : t.kind === "person" ? <PersonAvatar id={t.ref} name={t.label} size={18} /> : <Icon size={13} aria-hidden="true" />}
                          {t.kind === "agent" ? agentName(t.ref) : t.label || t.ref}
                        </span>
                      );
                    })}
                    <span className="nal-channels">
                      {(l.channels ?? []).map((c) => {
                        const C = CHANNEL[c]?.icon ?? Send;
                        return (
                          <span key={c} className={`nal-channel${unavailable[c] ? " is-off" : ""}`} title={unavailable[c] ? `${CHANNEL[c]?.label ?? c}: ${unavailable[c]}` : (CHANNEL[c]?.label ?? c)}>
                            <C size={12} aria-hidden="true" />
                            <span className="nal-sr">{CHANNEL[c]?.label ?? c}</span>
                          </span>
                        );
                      })}
                    </span>
                  </div>
                )}
                {sent.length > 0 && (
                  <ul className="nal-deliveries">
                    {sent.map((e, k) => (
                      <li key={k} className={`is-${toneOf(e)}`}>
                        <span>{sentenceStart(e.text.replace(/^level \d+\s*[·:-]\s*/i, ""))}</span>
                        <time dateTime={e.at}>{dohaTime(e.at)}</time>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {loose.length > 0 && (
        <ul className="nal-deliveries is-loose">
          {loose.map((e, k) => (
            <li key={k} className={`is-${toneOf(e)}`}>
              <span>{e.text}</span>
              <time dateTime={e.at}>{dohaTime(e.at)}</time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Related({ detail, now, onOpen, onNavigate, onClose }) {
  const incident = detail?.incident ?? null;
  const related = detail?.related ?? [];
  if (!incident && !related.length) return null;
  return (
    <section className="nal-section" aria-label="Related">
      <header className="nal-section-head">
        <Link2 size={15} aria-hidden="true" />
        <h3>Related</h3>
        <span className="nal-muted">{related.length ? `${num(related.length)} alert${related.length === 1 ? "" : "s"} on the same resource or segment` : ""}</span>
      </header>
      {incident && (
        <div className="nal-incident">
          <Siren size={16} aria-hidden="true" />
          <span>
            <strong>
              <span className="nal-mono">{incident.id}</span> · {incident.title}
            </strong>
            <small>Incident · {incident.status}</small>
          </span>
          {onNavigate && (
            <button
              type="button"
              className="nal-btn is-danger is-sm"
              onClick={() => {
                onClose();
                onNavigate("noc", "incidents");
              }}
            >
              <Siren size={13} aria-hidden="true" /> Open the war room
            </button>
          )}
        </div>
      )}
      {related.length > 0 && (
        <ul className="nal-related">
          {related.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => onOpen(r.id)}>
                <SevChip severity={r.severity} bare />
                <span className="nal-related-title">
                  <strong>{r.title}</strong>
                  <small>
                    <span className="nal-mono">{r.id}</span> · {r.resource?.name ?? "–"} · {age(r.firstSeenAt, now)} ago
                  </small>
                </span>
                <StatusChip status={r.status} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Everything that happened, newest first: people, AI agents, the monitoring tool and the system each in their own style. */
function Timeline({ a, now }) {
  const [all, setAll] = useState(false);
  const items = [...(a.timeline ?? [])].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  const shown = all ? items : items.slice(0, 12);
  return (
    <section className="nal-section" aria-label="Timeline">
      <header className="nal-section-head">
        <Clock3 size={15} aria-hidden="true" />
        <h3>Timeline</h3>
        <span className="nal-muted">{num(items.length)} entries · newest first</span>
      </header>
      <ol className="nal-timeline">
        {shown.map((e, i) => {
          const slaMiss = e.kind === "comment" && e.sla;
          const [Icon, label] = slaMiss ? [TimerOff, "SLA missed"] : (EVENT[e.kind] ?? [Cog, e.kind]);
          const kind = e.byKind ?? "system";
          const said = e.kind === "comment" && (kind === "person" || kind === "agent");
          return (
            <li key={`${e.at}-${i}`} className={`is-${kind} is-${slaMiss ? "sla" : e.kind}`}>
              <span className="nal-tl-who" aria-hidden="true">
                {kind === "person" ? <PersonAvatar name={e.by ?? "?"} size={26} /> : kind === "agent" ? <AgentAvatar agent={e.by ?? "operations"} size={26} /> : kind === "source" ? <SourceMark source={a.source} size={26} /> : <span className="nal-tl-system"><Cog size={13} /></span>}
              </span>
              <div className="nal-tl-body">
                <div className="nal-tl-top">
                  <span className="nal-tl-kind">
                    <Icon size={12} aria-hidden="true" /> {label}
                  </span>
                  {e.by && <strong>{kind === "agent" ? agentName(e.by) : e.by}</strong>}
                  <span className="nal-tl-tag">{kind === "agent" ? "AI agent" : kind === "source" ? "Monitoring" : kind === "system" ? "System" : "Person"}</span>
                  <time dateTime={e.at} title={dohaWhen(e.at)}>
                    {shortWhen(e.at, now)}
                  </time>
                </div>
                {e.text && <p className={said ? "is-comment" : undefined}>{e.text}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      {items.length > 12 && (
        <button type="button" className="nal-link" onClick={() => setAll((v) => !v)}>
          {all ? "Show the latest 12" : `Show all ${num(items.length)}`}
        </button>
      )}
    </section>
  );
}

function Comment({ id, gate, onSent }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const send = async () => {
    if (!text.trim() || !gate.ok) return;
    setBusy(true);
    setError(null);
    try {
      const r = await alertsApi.comment(id, text.trim());
      setText("");
      if (r?.alert) onSent(r.alert);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <footer className="nal-drawer-foot">
      <label className="nal-sr" htmlFor={`nal-comment-${id}`}>
        Comment
      </label>
      <textarea
        id={`nal-comment-${id}`}
        rows={1}
        value={text}
        maxLength={2000}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            send();
          }
        }}
        placeholder={gate.ok ? "Add a comment for the crew and the handover (Ctrl+Enter)" : gate.why}
        disabled={!gate.ok}
      />
      <Btn tone="primary" icon={Send} gate={gate} busy={busy} disabled={!text.trim()} onClick={send}>
        Comment
      </Btn>
      {error && <p className="nal-foot-error">{error}</p>}
    </footer>
  );
}
