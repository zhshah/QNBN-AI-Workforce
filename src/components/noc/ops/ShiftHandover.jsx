import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowRight, ArrowUpRight, BellRing, Bot, CalendarClock, CheckCircle2, ClipboardCheck, Clock3, ExternalLink, HardHat, History, ListChecks, Mail, MessageSquare, NotebookPen, Printer, RefreshCw, Send, ShieldAlert, Sparkles, Users } from "lucide-react";
import { useLive } from "../../../api.js";
import { nocApi } from "../nocApi.js";
import { WaitingCard } from "../workforce/MissionView.jsx";
import { money, OrgMark, PersonMark, statusOf, useWorkforceLive } from "../workforce/workforceKit.jsx";
import { countdown, dohaDate, dohaTime, dohaWhen, initials, plural, SEVERITY_TONE } from "./opsKit.js";
import "./handover.css";

const DELIVERY_TONE = { sent: "is-ok", queued: "is-info", preview: "is-warn", "not-configured": "is-muted", "not-reachable": "is-warn", unavailable: "is-muted", failed: "is-bad", "not-sent": "is-bad" };
const DELIVERY_TEXT = { sent: "Sent", queued: "In the outbox", preview: "Preview (no sending mailbox in Admin › Communications)", "not-configured": "Teams not set up (Admin › Microsoft Teams)", "not-reachable": "No Teams account", unavailable: "Not available", failed: "Failed", "not-sent": "Not sent" };
const STATUS_TONE = { late: "is-bad", "likely to miss": "is-warn", "on track": "is-ok" };
const TRIGGER_TEXT = { schedule: "Written on schedule", "catch-up": "Written after a restart", "on demand": "Written on demand" };

function Person({ shift, role, ack = null }) {
  return (
    <div className={`ho-person${ack ? " is-acked" : ""}`}>
      <span className="ho-avatar" aria-hidden="true">
        {initials(shift.manager.name)}
      </span>
      <span className="ho-person-text">
        <span className="ho-person-role">
          {role} · {shift.label} · crew {shift.crew}
        </span>
        <strong>{shift.manager.name}</strong>
        <small>{shift.window}</small>
      </span>
      {ack && (
        <span className="aur-badge is-ok ho-ack-badge">
          <CheckCircle2 size={13} aria-hidden="true" /> Acknowledged {dohaTime(ack.at)}
        </span>
      )}
    </div>
  );
}

function Card({ icon: Icon, title, sub, span = 6, children, action = null }) {
  return (
    <article className={`aur-card aur-span-${span} ho-card`}>
      <header className="aur-card-head">
        <Icon size={17} aria-hidden="true" />
        <div>
          <h2>{title}</h2>
          {sub && <div className="aur-card-sub">{sub}</div>}
        </div>
        {action && <div className="aur-actions">{action}</div>}
      </header>
      <div className="aur-card-body">{children}</div>
    </article>
  );
}

/**
 * "What the AI workforce did this shift": the handover's record of the missions in the outgoing shift (their outcomes,
 * the hours returned, the value, who was in the loop) and, on the latest handover, what still waits for the incoming
 * duty NOC manager, read live and decided right here.
 */
function WorkforceShift({ h, latest, onOpenWorkflow }) {
  const w = h.workforce;
  const from = w?.from ?? h.outgoing?.start ?? null;
  const [live, setLive] = useState(null);
  const load = useCallback(async () => {
    if (!latest || !from) return;
    try {
      setLive(await nocApi.get("handover/workforce/shift", { from }));
    } catch {
      setLive(null);
    }
  }, [latest, from]);
  useEffect(() => {
    setLive(null);
    load();
  }, [load]);
  useWorkforceLive(load, () => latest, 1200);
  const shown = w ?? live;
  if (!shown) return <p className="aur-empty">{latest ? "Reading what the AI workforce did this shift…" : "This handover was written before the AI workforce's section."}</p>;
  const v = shown.value ?? {};
  const waiting = latest && live ? live.waiting : (shown.waiting ?? []);
  const loop = [...(shown.cast?.people ?? []).map((name) => ["person", name]), ...(shown.cast?.partners ?? []).map((name) => ["partner", name]), ...(shown.cast?.customers ?? []).map((name) => ["customer", name])];
  if (!shown.counts?.missions) return <p className="aur-empty">The AI workforce ran no mission in this shift: the agents watched the network, the alarms and the calendar.</p>;
  return (
    <div className="ho-wf">
      <p className="ho-wf-sentence">{shown.sentence}</p>
      <div className="ho-wf-figures">
        <div>
          <span>Missions</span>
          <b>{shown.counts.missions}</b>
          <small>
            {shown.counts.completed} completed · {shown.counts.running} under way{shown.counts.attention ? ` · ${shown.counts.attention} need a person` : ""}
          </small>
        </div>
        <div className="is-ok">
          <span>Hours returned</span>
          <b>{shown.hoursReturned ?? 0}</b>
          <small>staff time the agents did</small>
        </div>
        <div className={v.creditsAvoidedQar || v.revenueProtectedQar ? "is-ok" : ""}>
          <span>Credits avoided</span>
          <b>{v.creditsAvoidedQar ? money(v.creditsAvoidedQar) : "–"}</b>
          <small>{v.revenueProtectedQar ? `${money(v.revenueProtectedQar)} a month protected` : "SLA annex"}</small>
        </div>
        <div className={waiting.length ? "is-warn" : "is-ok"}>
          <span>Waiting for you</span>
          <b>{waiting.length}</b>
          <small>{latest && live ? "live: decide here" : "approvals and tasks"}</small>
        </div>
      </div>
      <div className="ho-wf-cols">
        <ul className="ho-wf-missions" aria-label="The shift's missions">
          {shown.missions.slice(0, 8).map((m) => {
            const s = statusOf(m);
            return (
              <li key={m.id}>
                <span className={`wkf-status is-${s.tone}`}>{s.label}</span>
                <span className="ho-grow">
                  <strong>{m.title}</strong>
                  <small>
                    {m.lead ? `${m.lead} · ` : ""}
                    {m.outcome ?? m.statusText ?? ""}
                  </small>
                </span>
                {onOpenWorkflow && (
                  <button type="button" className="wkf-link" onClick={() => onOpenWorkflow(m.id)} aria-label={`Open mission ${m.id}`}>
                    {m.id} <ArrowUpRight size={12} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <div className="ho-wf-side">
          {loop.length > 0 && (
            <div className="ho-wf-loop">
              <span className="ho-wf-label">In the loop</span>
              <ul>
                {loop.slice(0, 12).map(([kind, name]) => (
                  <li key={`${kind}|${name}`} className={`is-${kind}`} title={`${kind === "customer" ? "Client" : kind === "partner" ? "Partner" : "Person"}: ${name}`}>
                    {kind === "person" ? <PersonMark name={name} size="xs" /> : <OrgMark org={name} kind={kind} size="xs" />}
                    <span>{name}</span>
                  </li>
                ))}
                {loop.length > 12 && <li className="ho-wf-more">+{loop.length - 12}</li>}
              </ul>
            </div>
          )}
          {waiting.length > 0 && (
            <div className="ho-wf-waits">
              <span className="ho-wf-label">Waiting for {h.incoming.manager.name.split(" ")[0]}</span>
              {waiting.slice(0, 4).map((x, i) =>
                latest && live && x.actions ? (
                  <WaitingCard key={`${x.missionId}:${x.requestId ?? i}`} mission={{ id: x.missionId, title: x.mission }} wait={x} onDecided={load} />
                ) : (
                  <p key={`${x.missionId}:${i}`} className="ho-wf-wait">
                    <strong>{x.title}</strong>
                    <small>
                      {x.who ? `${x.who} · ` : ""}
                      {x.mission}
                    </small>
                  </p>
                ),
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The shift handover (NOC › Shift handover): the handover the AI wrote for the incoming duty NOC manager at 07:00 or
 * 19:00 (or on demand), structured as the manager reads it, with acknowledge, "Generate now", "Send to Teams and email",
 * the print view and the history of the last 30.
 */
export default function ShiftHandover({ onNavigate, onOpenWorkflow }) {
  const [view, setView] = useState(null);
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [note, setNote] = useState("");
  const [now, setNow] = useState(Date.now());
  const [rev, setRev] = useState(0);

  const load = useCallback(async () => {
    try {
      setView(await nocApi.get("handover"));
      setRev((r) => r + 1);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useLive("noc.handover.updated", load);
  useEffect(() => {
    load();
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!selected || selected === view?.latest?.id) {
      setDetail(null);
      return undefined;
    }
    let live = true;
    nocApi.get(`handover/${encodeURIComponent(selected)}`).then(
      (h) => live && setDetail(h),
      (e) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [selected, view?.latest?.id, rev]);

  const act = async (what, run, done) => {
    setBusy(what);
    setError(null);
    setMessage(null);
    try {
      const out = await run();
      setMessage(done(out));
      await load();
      return out;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(null);
    }
  };

  if (!view) return <div className={error ? "aur-empty" : "aur-empty aur-scan"}>{error ? `The shift handover could not be read: ${error}` : "Reading the shift handovers…"}</div>;
  const h = (selected && selected !== view.latest?.id ? detail : null) ?? view.latest;
  const next = view.schedule.next[0];
  const up = view.schedule.upcoming;
  const generate = () =>
    act(
      "generate",
      () => nocApi.post("handover", { send: false }),
      (out) => {
        setSelected(out.id);
        return `${out.id} written: ${out.headline}`;
      },
    );
  const send = () => act("send", () => nocApi.post(`handover/${encodeURIComponent(h.id)}/send`), (out) => `Email: ${DELIVERY_TEXT[out.delivery?.email?.status] ?? out.delivery?.email?.status ?? "–"} · Teams: ${DELIVERY_TEXT[out.delivery?.teams?.status] ?? out.delivery?.teams?.status ?? "–"}`);
  const acknowledge = () => act("ack", () => nocApi.post(`handover/${encodeURIComponent(h.id)}/ack`, { note: note.trim() || null }), (out) => `Acknowledged by ${out.ack?.by} at ${dohaTime(out.ack?.at)}`);

  const banner = (
    <>
      {error && (
        <div className="ho-banner is-bad" role="alert">
          <AlertTriangle size={15} aria-hidden="true" /> {error}
        </div>
      )}
      {message && (
        <div className="ho-banner is-ok" role="status">
          <CheckCircle2 size={15} aria-hidden="true" /> {message}
        </div>
      )}
    </>
  );

  if (!h) {
    return (
      <div className="aur-page ho-page">
        <section className="aur-hero ho-hero">
          <div className="ho-hero-text">
            <div className="aur-eyebrow">
              <ClipboardCheck size={14} aria-hidden="true" /> Shift handover · 07:00 and 19:00 Doha
            </div>
            <h1>No handover written yet</h1>
            <p>
              The AI writes the handover from the live records at every shift change ({view.schedule.slots.join(" and ")}, Doha) and sends it to the incoming duty NOC manager. The next one is at {next.label} for {next.incoming}.
            </p>
          </div>
          <div className="aur-actions">
            <button type="button" className="aur-btn" onClick={generate} disabled={Boolean(busy)}>
              <Sparkles size={15} aria-hidden="true" /> {busy === "generate" ? "Writing…" : `Write the ${dohaTime(up.at)} handover now`}
            </button>
          </div>
        </section>
        {banner}
      </div>
    );
  }

  const conflicts = h.works.conflicts;
  const critical = conflicts.filter((c) => c.severity === "critical").length;
  const late = h.deadlines.filter((d) => d.late).length;
  const latest = h.id === view.latest?.id;
  return (
    <div className="aur-page ho-page">
      <section className="aur-hero ho-hero">
        <div className="ho-hero-text">
          <div className="aur-eyebrow">
            <ClipboardCheck size={14} aria-hidden="true" /> Shift handover · {h.slot.label}
            {!latest && <span className="aur-badge is-muted">earlier handover</span>}
          </div>
          <h1>{h.headline}</h1>
          <p>{h.summary}</p>
          <div className="ho-badges">
            <span className={`aur-badge ${h.ai?.source === "ai" ? "is-ai" : "is-info"}`}>
              <Sparkles size={12} aria-hidden="true" /> {h.ai?.source === "ai" ? "Written by AI · Yousef, NOC Incident Agent" : "Written from the live records · Yousef, NOC Incident Agent"}
            </span>
            <span className="aur-badge is-muted">
              {TRIGGER_TEXT[h.trigger] ?? h.trigger}
              {h.by ? ` · ${h.by}` : ""} · {dohaWhen(h.createdAt)}
            </span>
            {h.delivery?.email && (
              <span className={`aur-badge ${DELIVERY_TONE[h.delivery.email.status] ?? "is-muted"}`} title={h.delivery.email.detail ?? ""}>
                <Mail size={12} aria-hidden="true" /> Email · {DELIVERY_TEXT[h.delivery.email.status] ?? h.delivery.email.status}
              </span>
            )}
            {h.delivery?.teams && (
              <span className={`aur-badge ${DELIVERY_TONE[h.delivery.teams.status] ?? "is-muted"}`} title={h.delivery.teams.detail ?? ""}>
                <MessageSquare size={12} aria-hidden="true" /> Teams · {DELIVERY_TEXT[h.delivery.teams.status] ?? h.delivery.teams.status}
              </span>
            )}
          </div>
        </div>
        <div className="ho-hero-actions">
          {!h.ack ? (
            <div className="ho-ack">
              <label className="ho-ack-note">
                <span>Note for the record (optional)</span>
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. Took over the LUS-WB-02 splice" />
              </label>
              <button type="button" className="aur-btn" onClick={acknowledge} disabled={Boolean(busy)}>
                <CheckCircle2 size={15} aria-hidden="true" /> {busy === "ack" ? "Acknowledging…" : `Acknowledge as ${h.incoming.manager.name.split(" ").slice(0, 2).join(" ")}`}
              </button>
            </div>
          ) : (
            <div className="ho-acked" role="status">
              <CheckCircle2 size={18} aria-hidden="true" />
              <span>
                <strong>Acknowledged by {h.ack.by}</strong>
                <small>
                  {dohaWhen(h.ack.at)}
                  {h.ack.note ? ` · “${h.ack.note}”` : ""}
                </small>
              </span>
            </div>
          )}
          <div className="aur-actions">
            <button type="button" className="aur-btn is-ghost" onClick={send} disabled={Boolean(busy)} title={`Email and Teams to ${h.incoming.manager.name}`}>
              <Send size={14} aria-hidden="true" /> {busy === "send" ? "Sending…" : "Send to Teams and email"}
            </button>
            <button type="button" className="aur-btn is-ghost" onClick={generate} disabled={Boolean(busy)} title={`From the shift under way to the next (${dohaTime(up.at)}), from the records as they are now`}>
              <RefreshCw size={14} aria-hidden="true" /> {busy === "generate" ? "Writing…" : "Generate now"}
            </button>
            <a className="aur-btn is-ghost" href={nocApi.href(`handover/${encodeURIComponent(h.id)}/print`)} target="_blank" rel="noreferrer">
              <Printer size={14} aria-hidden="true" /> Print view
            </a>
          </div>
        </div>
      </section>
      {banner}

      <section className="ho-shift" aria-label="Who hands over to whom">
        <Person shift={h.outgoing} role="Outgoing" />
        <span className="ho-arrow" aria-hidden="true">
          <ArrowRight size={22} />
          <small>{dohaTime(h.slot.at)}</small>
        </span>
        <Person shift={h.incoming} role="Incoming" ack={h.ack} />
        <div className="ho-next">
          <Clock3 size={15} aria-hidden="true" />
          <span>
            Next on schedule <strong>{next.label}</strong> ({countdown(next.at, now).text}): {next.outgoing} → {next.incoming}
          </span>
        </div>
      </section>

      <div className="aur-kpis ho-kpis">
        <div className={`aur-kpi ${h.incidents.some((i) => i.severity === "critical") ? "is-bad" : h.incidents.length ? "is-warn" : "is-ok"}`}>
          <span className="aur-kpi-label">Open incidents</span>
          <span className="aur-kpi-value">{h.incidents.length}</span>
          <span className="aur-kpi-note">{h.incidents.filter((i) => i.source === "twin").length} on the network twin</span>
        </div>
        <div className={`aur-kpi ${late ? "is-bad" : h.deadlines.length ? "is-warn" : "is-ok"}`}>
          <span className="aur-kpi-label">Repair deadlines</span>
          <span className="aur-kpi-value">{h.deadlines.length}</span>
          <span className="aur-kpi-note">{late ? `${late} late` : "in the incoming shift"}</span>
        </div>
        <div className={`aur-kpi ${critical ? "is-bad" : conflicts.length ? "is-warn" : "is-ok"}`}>
          <span className="aur-kpi-label">Works and changes</span>
          <span className="aur-kpi-value">{h.works.items.length}</span>
          <span className="aur-kpi-note">{conflicts.length ? `${plural(conflicts.length, "conflict")}${critical ? `, ${critical} critical` : ""}` : "no conflict"}</span>
        </div>
        <div className={`aur-kpi ${h.kpis.byPriority.P1 ? "is-bad" : ""}`}>
          <span className="aur-kpi-label">Open tickets</span>
          <span className="aur-kpi-value">{h.kpis.openTickets}</span>
          <span className="aur-kpi-note">
            P1 {h.kpis.byPriority.P1 ?? 0} · P2 {h.kpis.byPriority.P2 ?? 0} · P3 {h.kpis.byPriority.P3 ?? 0}
          </span>
        </div>
        <div className={`aur-kpi ${h.approvals.length ? "is-warn" : "is-ok"}`}>
          <span className="aur-kpi-label">Waiting for a person</span>
          <span className="aur-kpi-value">{h.approvals.length}</span>
          <span className="aur-kpi-note">approvals and tasks</span>
        </div>
        <div className={`aur-kpi ${h.kpis.r6 != null && h.kpis.r6 < (h.kpis.r6Target ?? 0.9) ? "is-bad" : "is-ok"}`}>
          <span className="aur-kpi-label">R6 this quarter</span>
          <span className="aur-kpi-value">{h.kpis.r6 == null ? "–" : `${(h.kpis.r6 * 100).toFixed(1)}%`}</span>
          <span className="aur-kpi-note">target {Math.round((h.kpis.r6Target ?? 0.9) * 100)}% in 24 working hours</span>
        </div>
      </div>

      <div className="aur-grid">
        <Card icon={ListChecks} title="First things for your shift" sub={`For ${h.incoming.manager.name}, from ${h.outgoing.manager.name}`} span={7}>
          {h.priorities.length ? (
            <ol className="ho-priorities">
              {h.priorities.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ol>
          ) : (
            <p className="aur-empty">Nothing pressing at handover.</p>
          )}
        </Card>

        <Card icon={Clock3} title="Repair deadlines in the shift" sub="The client's SLA or R6 (24 working hours), whichever comes first" span={5}>
          {h.deadlines.length ? (
            <ul className="ho-list">
              {h.deadlines.map((d) => {
                const left = countdown(d.dueAt, now);
                return (
                  <li key={d.id}>
                    <span className={`aur-badge ${d.priority === "P1" ? "is-bad" : "is-warn"}`}>{d.priority}</span>
                    <span className="ho-grow">
                      <strong className="aur-mono">{d.id}</strong> · {d.client}
                      <small>
                        {d.profile} SLA {dohaTime(d.slaDueAt)} · R6 {dohaWhen(d.r6DueAt)}
                        {d.crew ? ` · ${d.crew}` : ""}
                      </small>
                    </span>
                    <span className="ho-due">
                      <strong className={left.late ? "ho-late" : ""}>{left.text}</strong>
                      <span className={`aur-badge ${STATUS_TONE[d.status] ?? "is-muted"}`}>{d.status}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="aur-empty">No ticket falls due for repair in the shift.</p>
          )}
        </Card>

        <Card icon={Bot} title="What the AI workforce did this shift" sub={`${h.outgoing.label} · the agents with ${h.outgoing.manager.name}'s crew, partners and clients`} span={12} action={<button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("noc", "workforce")}>AI workforce <ExternalLink size={12} aria-hidden="true" /></button>}>
          <WorkforceShift h={h} latest={latest} onOpenWorkflow={onOpenWorkflow} />
        </Card>

        <Card icon={BellRing} title="Open incidents and the next action" sub="The network twin's faults and the P1/P2 faults in the queue" span={7} action={<button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("noc", "incidents")}>War room <ExternalLink size={12} aria-hidden="true" /></button>}>
          {h.incidents.length ? (
            <ul className="ho-incidents">
              {h.incidents.map((i) => (
                <li key={i.id} className={`is-${i.severity}`}>
                  <div className="ho-incident-head">
                    <span className={`aur-badge ${SEVERITY_TONE[i.severity] ?? "is-info"}`}>{i.label}</span>
                    <strong className="aur-mono">{i.ref}</strong>
                    <span className="ho-grow">{i.title}</span>
                    {i.missionId && onOpenWorkflow && (
                      <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenWorkflow(i.missionId)}>
                        Mission {i.missionId}
                      </button>
                    )}
                  </div>
                  {i.impact && <p className="ho-impact">{i.impact}</p>}
                  <p className="ho-next-action">
                    <ArrowRight size={13} aria-hidden="true" /> {i.next}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="aur-empty">No incident open at handover.</p>
          )}
        </Card>

        <Card icon={ShieldAlert} title="Risks" sub="Degrading fibres, digging near the trunks, closures and the central offices' plant" span={5}>
          {h.risks.length ? (
            <ul className="ho-list ho-risks">
              {h.risks.map((r, i) => (
                <li key={`${r.title}-${i}`}>
                  <span className={`aur-badge ${SEVERITY_TONE[r.severity] ?? "is-info"}`}>{r.kind}</span>
                  <span className="ho-grow">
                    <strong>{r.title}</strong>
                    <small>{r.detail}</small>
                    {r.action && <small className="ho-action">→ {r.action}</small>}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="aur-empty">No fibre, digging or plant risk above normal.</p>
          )}
        </Card>

        <Card icon={CalendarClock} title="Works and changes in the shift" sub={h.incoming.window} span={7} action={<button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("noc", "changes")}>Change calendar <ExternalLink size={12} aria-hidden="true" /></button>}>
          {h.works.freezes.map((f) => (
            <div key={f.id} className="ho-callout is-ai">
              <strong>Change freeze · {f.title}</strong>
              <span>
                {f.window}: {f.detail}
              </span>
            </div>
          ))}
          {h.works.items.length ? (
            <table className="aur-table ho-table">
              <thead>
                <tr>
                  <th>Works</th>
                  <th>Where</th>
                  <th>Window</th>
                  <th>Notice</th>
                </tr>
              </thead>
              <tbody>
                {h.works.items.map((w) => (
                  <tr key={w.id}>
                    <td>
                      <strong className="aur-mono">{w.id}</strong> {w.worst && <span className={`aur-badge ${SEVERITY_TONE[w.worst]}`}>{w.worst}</span>}
                      <small>{w.type}</small>
                    </td>
                    <td>{w.where}</td>
                    <td className="aur-mono">{w.window}</td>
                    <td>{w.notice}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="aur-empty">No planned works or changes in the shift.</p>
          )}
          {conflicts.map((c) => (
            <div key={c.id} className={`ho-callout ${c.severity === "critical" || c.severity === "high" ? "is-bad" : "is-warn"}`}>
              <strong>
                {c.rule} · {c.title}
              </strong>
              <span>{c.reason}</span>
              {c.advice && <em>{c.advice}</em>}
            </div>
          ))}
        </Card>

        <Card icon={HardHat} title="Crews on duty and standby" sub={`${h.incoming.label} roster and the crews in the field`} span={5}>
          <ul className="ho-list ho-roster">
            {h.crews.roster.map((r) => (
              <li key={r.key}>
                <span className="ho-avatar is-small" aria-hidden="true">
                  {initials(r.name)}
                </span>
                <span className="ho-grow">
                  <strong>{r.name}</strong>
                  <small>
                    {r.duty}
                    {r.organisation && !/Qatar National Broadband/.test(r.organisation) ? ` · ${r.organisation}` : ""}
                  </small>
                </span>
                <span className={`aur-badge ${/duty|site/i.test(r.status) ? "is-ok" : "is-info"}`}>{r.status}</span>
              </li>
            ))}
          </ul>
          {h.crews.field.length > 0 && (
            <>
              <h3 className="ho-subhead">In the field now</h3>
              <ul className="ho-list">
                {h.crews.field.map((j) => (
                  <li key={j.id}>
                    <span className={`aur-badge ${j.state === "on site" ? "is-ok" : "is-info"}`}>{j.state}</span>
                    <span className="ho-grow">
                      <strong>{j.crew}</strong>
                      <small>
                        {j.type}
                        {j.ticket ? ` · ${j.ticket}` : ""}
                        {j.segment ? ` · ${j.segment}` : ""} · since {dohaTime(j.since)}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>

        <Card icon={Users} title="Waiting for a person" sub="Approvals and tasks the agents asked for" span={6} action={h.approvals.length ? <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("humanloop")}>Open <ExternalLink size={12} aria-hidden="true" /></button> : null}>
          {h.approvals.length ? (
            <ul className="ho-list">
              {h.approvals.map((a) => (
                <li key={a.id}>
                  <span className="aur-badge is-warn">{a.kind}</span>
                  <span className="ho-grow">
                    <strong>{a.what}</strong>
                    <small>
                      {a.who ? `${a.who} · ` : ""}since {dohaWhen(a.since)}
                    </small>
                  </span>
                  {a.missionId && onOpenWorkflow && (
                    <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenWorkflow(a.missionId)}>
                      {a.missionId}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="aur-empty">Nothing is waiting for a person.</p>
          )}
        </Card>

        <Card icon={NotebookPen} title="Notes" span={6}>
          {h.notes.length ? (
            <ul className="ho-notes">
              {h.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          ) : (
            <p className="aur-empty">No notes.</p>
          )}
          {h.delivery && (
            <div className="ho-delivery">
              <span>
                <Mail size={13} aria-hidden="true" /> {h.delivery.email?.detail ?? DELIVERY_TEXT[h.delivery.email?.status]}
              </span>
              <span>
                <MessageSquare size={13} aria-hidden="true" /> {h.delivery.teams?.detail ?? DELIVERY_TEXT[h.delivery.teams?.status]}
              </span>
            </div>
          )}
        </Card>

        <Card icon={History} title="History" sub="The last 30 handovers" span={8}>
          <table className="aur-table ho-table ho-history">
            <thead>
              <tr>
                <th>Handover</th>
                <th>From → to</th>
                <th>Headline</th>
                <th>Acknowledged</th>
              </tr>
            </thead>
            <tbody>
              {view.history.map((x) => (
                <tr key={x.id} className={x.id === h.id ? "is-selected" : ""}>
                  <td>
                    <button type="button" className="ho-link" onClick={() => setSelected(x.id)} aria-pressed={x.id === h.id}>
                      <strong className="aur-mono">{x.id}</strong>
                    </button>
                    <small>{x.slot.label}</small>
                  </td>
                  <td>
                    {x.outgoing} → {x.incoming}
                  </td>
                  <td>
                    <span className="ho-headline-cell">{x.headline}</span>
                  </td>
                  <td>{x.ack ? <span className="aur-badge is-ok">{dohaTime(x.ack.at)} · {x.ack.by.split(" ")[0]}</span> : <span className="aur-badge is-warn">waiting</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        <Card icon={Users} title="Duty rota" sub={view.rota.pattern} span={4}>
          <ul className="ho-list ho-rota">
            {view.rota.days.map((d) => (
              <li key={d.date}>
                <span className="ho-rota-day">{d.label}</span>
                <span className="ho-grow">
                  <small>Day 07:00 · crew {d.dayCrew}</small>
                  <strong>{d.day}</strong>
                </span>
                <span className="ho-grow">
                  <small>Night 19:00 · crew {d.nightCrew}</small>
                  <strong>{d.night}</strong>
                </span>
              </li>
            ))}
          </ul>
          <p className="ho-schedule">
            Written automatically at {view.schedule.slots.join(" and ")} ({view.schedule.timeZone}), emailed{view.channels.teams ? " and sent in Teams" : ""} to the incoming duty manager. {view.channels.ai ? "The narrative is written by the AI." : "The narrative is written from the records (no AI model is set up in Admin › AI control center)."}
          </p>
        </Card>
      </div>
    </div>
  );
}
