import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, BellRing, Check, CheckCheck, CircleCheck, CloudOff, Gauge, Hourglass, Inbox, ListFilter, Moon, OctagonAlert, Plus, Radio, Search, ShieldCheck, Siren, Sparkles, Sun, Timer, TimerOff, UserPlus, Users, X } from "lucide-react";
import { useLive } from "../../../api.js";
import { alertsApi } from "./alertsApi.js";
import AlertDrawer from "./AlertDrawer.jsx";
import { AssignPicker, NewAlertDialog, onCallOf, ResolveForm, roleLabel, useCandidates } from "./alertForms.jsx";
import {
  ACTIVE,
  age,
  BarList,
  Btn,
  Card,
  CrewTag,
  dohaTime,
  Empty,
  ErrorNote,
  Kpi,
  mins,
  Modal,
  Note,
  num,
  pct,
  PersonAvatar,
  relative,
  SEVERITIES,
  SEVERITY,
  SevChip,
  sevRank,
  shortWhen,
  Skeleton,
  slaOf,
  SourceMark,
  SplitBar,
  StatusChip,
  TrendChart,
  TriageMark,
  useCoalesced,
  useGate,
  useNow,
  useRead,
  Who,
} from "./alertsKit.jsx";

const TABS = [
  { id: "active", label: "Active", status: ACTIVE },
  { id: "mine", label: "Mine", status: ACTIVE, assignee: "me" },
  { id: "escalated", label: "Escalated", status: ["escalated"] },
  { id: "breached", label: "Breached", status: ACTIVE },
  { id: "resolved", label: "Resolved", status: ["resolved", "closed"] },
];
const SORTS = [
  ["severity", "Severity first"],
  ["sla", "SLA due first"],
  ["newest", "Newest first"],
  ["oldest", "Oldest first"],
];
const EMPTY = {
  active: ["The NOC is quiet", "No alert is open. Every monitoring tool is reporting in; new alerts appear here the moment they are raised.", CircleCheck],
  mine: ["Nothing assigned to you", "Alerts you take or are given appear here.", Inbox],
  escalated: ["No escalated alert", "Alerts that pass their acknowledgement time move up their escalation ladder and appear here.", ShieldCheck],
  breached: ["Every alert is within its SLA", "Alerts past their acknowledgement or resolution time appear here.", Timer],
  resolved: ["Nothing resolved in the last day", "Resolved alerts stay here with their reason.", Inbox],
};
const breached = (a) => Boolean(a.sla?.ackBreached || a.sla?.resolveBreached);
const STATE_ORDER = { escalated: 0, open: 1, acknowledged: 2, suppressed: 4 };

function sortAlerts(list, sort, tab) {
  const out = [...list];
  const t = (v) => (v ? Date.parse(v) : 0);
  const due = (a) => (a.status === "suppressed" ? Infinity : t(a.acknowledgedAt ? a.sla?.resolveDueAt : a.sla?.ackDueAt) || Infinity);
  if (tab === "resolved") return out.sort((a, b) => t(b.resolvedAt) - t(a.resolvedAt));
  if (sort === "newest") return out.sort((a, b) => t(b.firstSeenAt) - t(a.firstSeenAt));
  if (sort === "oldest") return out.sort((a, b) => t(a.firstSeenAt) - t(b.firstSeenAt));
  if (sort === "sla") return out.sort((a, b) => due(a) - due(b));
  return out.sort((a, b) => (a.status === "suppressed") - (b.status === "suppressed") || sevRank(a.severity) - sevRank(b.severity) || breached(b) - breached(a) || (STATE_ORDER[a.status] ?? 3) - (STATE_ORDER[b.status] ?? 3) || due(a) - due(b) || t(b.lastSeenAt) - t(a.lastSeenAt));
}

/**
 * The NOC's Alert centre: a live dashboard and work queue for every alert from every monitoring tool, the network twin
 * and the runbook alarms. The figures that matter now, who is on duty, the last 24 hours, and the queue: filter it,
 * take alerts in bulk, and open one to acknowledge, assign, escalate, hand to the AI agent, suppress or resolve.
 */
export default function AlertCentre({ onNavigate, onOpenWorkflow }) {
  const gate = useGate();
  const now = useNow(15_000);
  const [tab, setTab] = useState("active");
  const [sevs, setSevs] = useState([]);
  const [source, setSource] = useState("");
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("severity");
  const [selected, setSelected] = useState(() => new Set());
  // A notification's link opens its alert: /?view=noc&section=alerts&alert=AL-…
  const [openId, setOpenId] = useState(() => {
    const id = new URLSearchParams(window.location.search).get("alert");
    return id && /^[A-Za-z0-9-]{3,40}$/.test(id) ? id : null;
  });
  const closeDrawer = useCallback(() => {
    setOpenId(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has("alert")) {
      url.searchParams.delete("alert");
      window.history.replaceState(window.history.state, "", url);
    }
  }, []);
  const [dialog, setDialog] = useState(null);
  const [flash, setFlash] = useState(null);
  const def = TABS.find((x) => x.id === tab);

  useEffect(() => {
    const timer = setTimeout(() => setQ(query.trim()), 280);
    return () => clearTimeout(timer);
  }, [query]);

  const params = useMemo(() => ({ status: def.status, severity: sevs, source, q, assignee: def.assignee, limit: 200 }), [def, sevs, source, q]);
  const list = useRead(() => alertsApi.list(params), [JSON.stringify(params)], { pollMs: 60_000 });
  const summary = useRead(() => alertsApi.summary(), [], { pollMs: 60_000 });
  const shifts = useRead(() => alertsApi.shifts(), [], { pollMs: 300_000 });
  const escalation = useRead(() => alertsApi.escalation(), []);
  const reload = useCoalesced(() => {
    list.reload();
    summary.reload();
  }, 400);
  useLive("noc.alerts.updated", reload);
  useLive("noc.shifts.updated", shifts.reload);

  // What arrived since the last read lights up once (nothing on the first read).
  const seen = useRef(null);
  const fresh = useMemo(() => {
    const ids = new Set((list.data?.alerts ?? []).map((a) => `${a.id}:${a.count}`));
    const out = seen.current ? new Set([...ids].filter((k) => !seen.current.has(k)).map((k) => k.split(":")[0])) : new Set();
    seen.current = ids;
    return out;
  }, [list.data]);

  const alerts = useMemo(() => {
    const raw = list.data?.alerts ?? [];
    return sortAlerts(tab === "breached" ? raw.filter((a) => a.status !== "suppressed" && breached(a)) : raw, sort, tab);
  }, [list.data, tab, sort]);
  const counts = summary.data?.counts ?? list.data?.counts ?? null;
  const ids = alerts.map((a) => a.id);
  const chosen = ids.filter((id) => selected.has(id));
  useEffect(() => {
    // Drop choices that left the list.
    setSelected((s) => {
      const keep = new Set([...s].filter((id) => ids.includes(id)));
      return keep.size === s.size ? s : keep;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join("|")]);
  const candidates = useCandidates(shifts.data, escalation.data?.agents);
  const filtered = sevs.length > 0 || Boolean(source) || Boolean(q);
  const clearFilters = () => {
    setSevs([]);
    setSource("");
    setQuery("");
    setQ("");
  };
  const toggleSev = (s) => setSevs((list2) => (list2.includes(s) ? list2.filter((x) => x !== s) : [...list2, s]));
  const pick = (id, on) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const all = chosen.length > 0 && chosen.length === ids.length;
  const some = chosen.length > 0 && !all;

  const manage = gate("missions.manage");
  const start = gate("missions.start");
  const runBulk = async (action, extra = {}, who = null) => {
    setDialog((d) => ({ ...d, busy: true, error: null }));
    try {
      const r = await alertsApi.bulk(chosen, action, extra);
      const n = r.alerts?.length ?? chosen.length;
      setSelected(new Set());
      setDialog(null);
      setFlash({ tone: "ok", text: action === "acknowledge" ? `Acknowledged ${plural(n)}.` : action === "resolve" ? `Resolved ${plural(n)}.` : `Assigned ${plural(n)} to ${who ?? "them"}.` });
      reload();
    } catch (e) {
      if (action === "acknowledge") {
        setDialog(null);
        setFlash({ tone: "bad", text: e.message });
      } else setDialog((d) => ({ ...d, busy: false, error: e.message }));
    }
  };
  useEffect(() => {
    if (!flash) return undefined;
    const timer = setTimeout(() => setFlash(null), 5000);
    return () => clearTimeout(timer);
  }, [flash]);
  const ackable = alerts.filter((a) => chosen.includes(a.id) && ["open", "escalated"].includes(a.status)).length;

  const s = summary.data;
  const today = s?.today ?? null;
  const tabCount = { active: counts ? (counts.active ?? counts.open + counts.acknowledged + counts.escalated + (counts.suppressed ?? 0)) : null, mine: counts?.mine, escalated: counts?.escalated, breached: counts?.breached, resolved: counts?.resolved24h };
  const sevOpen = Object.fromEntries((s?.bySeverity ?? []).map((x) => [x.severity, x.open]));
  const down = list.error && summary.error && !list.data && !summary.data;

  return (
    <div className="nal nal-centre">
      {down && <ErrorNote error={list.error} onRetry={() => (list.reload(), summary.reload())} title="The Alert centre could not be read" />}

      <section className="nal-kpis" aria-label="The NOC now">
        <Kpi icon={BellRing} label="Open" value={counts ? num(counts.open) : "–"} note={counts ? (counts.open ? "awaiting ack" : "all acknowledged") : " "} tone={counts?.open ? "warn" : ""} onClick={() => (setTab("active"), setSort("sla"))} title="Raised and not acknowledged yet: sorted by SLA" />
        <Kpi icon={OctagonAlert} label="Critical" value={counts ? num(counts.critical) : "–"} note={counts ? (counts.critical ? "active now" : "none active") : " "} tone={!counts ? "" : counts.critical ? "bad" : "ok"} onClick={() => (setTab("active"), setSevs(["critical"]))} active={sevs.length === 1 && sevs[0] === "critical"} title="Show the critical alerts" />
        <Kpi icon={Siren} label="Escalated" value={counts ? num(counts.escalated) : "–"} note="up the ladder" tone={counts?.escalated ? "bad" : ""} onClick={() => setTab("escalated")} active={tab === "escalated"} />
        <Kpi icon={TimerOff} label="Breached SLA" value={counts ? num(counts.breached) : "–"} note="ack or fix late" tone={!counts ? "" : counts.breached ? "bad" : "ok"} onClick={() => setTab("breached")} active={tab === "breached"} />
        <Kpi icon={Check} label="Acknowledged" value={counts ? num(counts.acknowledged) : "–"} note="being worked" />
        <Kpi icon={CheckCheck} label="Resolved 24 h" value={counts ? num(counts.resolved24h) : "–"} note={today ? `${num(today.resolved)} today` : " "} tone={counts ? "ok" : ""} onClick={() => setTab("resolved")} active={tab === "resolved"} />
        <Kpi icon={Hourglass} label="MTTA today" value={today ? mins(today.mttaMin) : "–"} note={today?.ackSlaPct != null ? `${pct(today.ackSlaPct)} in SLA` : "to acknowledge"} tone={today?.ackSlaPct != null && today.ackSlaPct < 90 ? "warn" : ""} title={today?.ackSlaPct != null ? `Mean time to acknowledge today; ${pct(today.ackSlaPct)} acknowledged within their SLA` : "Mean time to acknowledge today"} />
        <Kpi icon={Gauge} label="MTTR today" value={today ? mins(today.mttrMin) : "–"} note="to resolve" title="Mean time to resolve today" />
        <Kpi icon={Sparkles} label="AI-triaged" value={today ? num(today.agentTriaged) : "–"} note={today?.raised ? `${pct((today.agentTriaged / today.raised) * 100, 0)} of today's` : "by AI agents"} tone={today ? "ai" : ""} title={today?.raised ? `${num(today.agentTriaged)} of the ${num(today.raised)} alerts raised today were triaged by an AI agent` : undefined} />
      </section>

      <div className="nal-centre-grid">
        <section className="nal-card nal-queue" aria-label="Alert queue">
          <header className="nal-queue-head">
            <div className="nal-tabs" role="tablist" aria-label="Alerts">
              {TABS.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? "is-on" : undefined} onClick={() => (setTab(t.id), setSelected(new Set()))}>
                  {t.label}
                  {tabCount[t.id] != null && <b className={(t.id === "breached" || t.id === "escalated") && tabCount[t.id] > 0 ? "is-alert" : undefined}>{num(tabCount[t.id])}</b>}
                </button>
              ))}
            </div>
            <div className="nal-queue-tools">
              <span className="nal-live" title={list.data?.generatedAt ? `Updated ${dohaTime(list.data.generatedAt)}` : undefined}>
                <i className={list.error ? "is-off" : ""} aria-hidden="true" />
                {list.error ? "Offline" : "Live"}
              </span>
              <Btn tone="primary" icon={Plus} gate={start} onClick={() => setDialog({ kind: "new" })}>
                New alert
              </Btn>
            </div>
          </header>

          <div className="nal-filters">
            <div className="nal-chips" role="group" aria-label="Severity">
              {SEVERITIES.map((sv) => {
                const Icon = SEVERITY[sv].icon;
                return (
                  <button key={sv} type="button" className={`nal-chip is-sev is-${sv}`} aria-pressed={sevs.includes(sv)} onClick={() => toggleSev(sv)}>
                    <Icon size={13} aria-hidden="true" />
                    {SEVERITY[sv].label}
                    {tab !== "resolved" && sevOpen[sv] != null && <b>{num(sevOpen[sv])}</b>}
                  </button>
                );
              })}
            </div>
            <select className="nal-select" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source">
              <option value="">All sources</option>
              {(s?.bySource ?? []).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} ({num(x.open)})
                </option>
              ))}
            </select>
            <label className="nal-search">
              <Search size={14} aria-hidden="true" />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Title, resource, site, service, ID" aria-label="Search the alerts" />
            </label>
            <label className="nal-sort">
              <ListFilter size={14} aria-hidden="true" />
              <select className="nal-select is-bare" value={tab === "resolved" ? "resolved" : sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort" disabled={tab === "resolved"}>
                {tab === "resolved" ? (
                  <option value="resolved">Latest resolved first</option>
                ) : (
                  SORTS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))
                )}
              </select>
            </label>
            {filtered && (
              <button type="button" className="nal-link" onClick={clearFilters}>
                <X size={13} aria-hidden="true" /> Clear filters
              </button>
            )}
          </div>

          {chosen.length > 0 ? (
            <div className="nal-bulk" role="region" aria-label="Selected alerts">
              <strong>{num(chosen.length)} selected</strong>
              <Btn tone="primary" size="sm" icon={Check} gate={manage} disabled={!ackable} title={!ackable ? "None of these is waiting for an acknowledgement" : undefined} onClick={() => runBulk("acknowledge")}>
                Acknowledge{ackable && ackable !== chosen.length ? ` ${ackable}` : ""}
              </Btn>
              <Btn size="sm" icon={UserPlus} gate={manage} onClick={() => setDialog({ kind: "assign" })}>
                Assign…
              </Btn>
              <Btn size="sm" icon={CircleCheck} gate={manage} onClick={() => setDialog({ kind: "resolve" })}>
                Resolve…
              </Btn>
              <button type="button" className="nal-link" onClick={() => setSelected(new Set())}>
                Clear
              </button>
            </div>
          ) : flash ? (
            <div className={`nal-flash is-${flash.tone}`} role="status">
              {flash.tone === "ok" ? <CircleCheck size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />} {flash.text}
            </div>
          ) : null}

          <div className="nal-table-wrap">
            {list.error && !list.data ? (
              down ? (
                <Empty icon={CloudOff} title="No alerts to show yet">
                  The queue fills in as soon as the NOC alert service answers.
                </Empty>
              ) : (
                <ErrorNote error={list.error} onRetry={list.reload} title="The queue could not be read" compact />
              )
            ) : !list.data ? (
              <Skeleton rows={8} />
            ) : alerts.length ? (
              <table className="nal-table">
                <caption className="nal-sr">{`${TABS.find((x) => x.id === tab).label} alerts, ${alerts.length}`}</caption>
                <thead>
                  <tr>
                    <th className="nal-col-check">
                      <input
                        type="checkbox"
                        aria-label={all ? "Clear the selection" : "Select every alert shown"}
                        checked={all}
                        ref={(el) => el && (el.indeterminate = some)}
                        onChange={() => setSelected(all ? new Set() : new Set(ids))}
                      />
                    </th>
                    <th className="nal-col-sev">
                      <span className="nal-sr">Severity</span>
                    </th>
                    <th>Alert</th>
                    <th className="nal-col-src">
                      <span className="nal-sr">Source</span>
                    </th>
                    <th className="nal-col-state">State</th>
                    <th className="nal-col-age">Age</th>
                    <th className="nal-col-sla">{tab === "resolved" ? "Resolved" : "SLA"}</th>
                    <th className="nal-col-owner">Owner</th>
                    <th className="nal-col-ai" title="AI triage">
                      AI
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {alerts.map((a) => (
                    <Row key={a.id} a={a} now={now} checked={selected.has(a.id)} onCheck={(on) => pick(a.id, on)} open={openId === a.id} fresh={fresh.has(a.id)} onOpen={() => setOpenId(a.id)} />
                  ))}
                </tbody>
              </table>
            ) : filtered ? (
              <Empty icon={ListFilter} title="No alert matches these filters" action={<button type="button" className="nal-btn is-ghost is-sm" onClick={clearFilters}>Clear filters</button>}>
                Try another severity, source or search.
              </Empty>
            ) : (
              <Empty icon={EMPTY[tab][2]} title={EMPTY[tab][0]}>
                {EMPTY[tab][1]}
              </Empty>
            )}
          </div>
          {list.data && alerts.length >= 200 && <p className="nal-more">The 200 most recent are shown: narrow the filters to see the rest.</p>}
        </section>

        <aside className="nal-side" aria-label="Situation">
          <OnDuty shifts={shifts} summary={s} now={now} onNavigate={onNavigate} quiet={down} />
          <Card icon={Radio} title="Last 24 hours" sub={s ? `${num(s.trend?.reduce((n, p) => n + (p.raised || 0), 0))} raised · ${num(s.trend?.reduce((n, p) => n + (p.resolved || 0), 0))} resolved` : "Raised and resolved, by hour"} className="nal-side-card">
            {s?.trend?.length ? (
              <>
                <TrendChart points={s.trend} height={104} axis={false} label="Alerts raised and resolved in the last 24 hours" timeLabel={(at, i) => (i % 6 === 0 ? dohaTime(at) : "")} tip={(p) => `${dohaTime(p.at)} · ${num(p.raised)} raised · ${num(p.resolved)} resolved`} />
                <ul className="nal-legend">
                  <li>
                    <i className="is-raised" aria-hidden="true" /> Raised
                  </li>
                  <li>
                    <i className="is-resolved" aria-hidden="true" /> Resolved
                  </li>
                </ul>
              </>
            ) : summary.error ? (
              down ? <p className="nal-muted nal-small">Not available yet.</p> : <ErrorNote error={summary.error} compact title="Not available" />
            ) : (
              <Skeleton rows={3} />
            )}
          </Card>
          <Card icon={OctagonAlert} title="Open by severity and source" className="nal-side-card">
            {s ? (
              <>
                <SplitBar label="Open alerts by severity" parts={(s.bySeverity ?? []).map((x) => ({ key: x.severity, label: SEVERITY[x.severity]?.label ?? x.severity, value: x.open, tone: x.severity }))} />
                <BarList
                  label="Open alerts by source"
                  rows={[...(s.bySource ?? [])]
                    .sort((a, b) => b.open - a.open || b.last24h - a.last24h)
                    .slice(0, 6)
                    .map((x) => ({ key: x.id, label: x.name, value: x.open, text: `${num(x.open)}`, note: `${num(x.last24h)} in 24 h`, lead: <SourceMark source={x} size={20} />, tone: source === x.id ? "iris" : "accent" }))}
                  onPick={(r) => setSource((cur) => (cur === r.key ? "" : r.key))}
                  empty="No source has raised an alert yet."
                />
              </>
            ) : summary.error ? (
              down ? <p className="nal-muted nal-small">Not available yet.</p> : <ErrorNote error={summary.error} compact title="Not available" />
            ) : (
              <Skeleton rows={4} />
            )}
          </Card>
        </aside>
      </div>

      {openId && (
        <AlertDrawer
          id={openId}
          ids={ids}
          onOpen={setOpenId}
          onClose={closeDrawer}
          onChanged={reload}
          candidates={candidates}
          escalation={escalation.data}
          onNavigate={onNavigate}
          onOpenWorkflow={onOpenWorkflow}
        />
      )}
      {dialog?.kind === "new" && (
        <NewAlertDialog
          onClose={() => setDialog(null)}
          onCreated={(a) => {
            setDialog(null);
            reload();
            if (a?.id) setOpenId(a.id);
          }}
        />
      )}
      {dialog?.kind === "assign" && (
        <Modal title={`Assign ${plural(chosen.length)}`} sub="To a person on the crews, anyone in Microsoft Entra ID, or an AI agent." icon={UserPlus} onClose={() => setDialog(null)} width={520}>
          <AssignPicker candidates={candidates} busy={dialog.busy} onPick={(assignee) => runBulk("assign", { assignee: { kind: assignee.kind, id: assignee.id } }, assignee.name)} />
          {dialog.error && <Note tone="bad">{dialog.error}</Note>}
        </Modal>
      )}
      {dialog?.kind === "resolve" && (
        <Modal title={`Resolve ${plural(chosen.length)}`} sub="The reason goes on each alert's record and into the NOC reports." icon={CircleCheck} onClose={() => setDialog(null)} width={560}>
          <ResolveForm count={chosen.length} busy={dialog.busy} error={dialog.error} onCancel={() => setDialog(null)} onSubmit={(code, note) => runBulk("resolve", { code, ...(note ? { note } : {}) })} />
        </Modal>
      )}
    </div>
  );
}

const plural = (n) => `${num(n)} alert${n === 1 ? "" : "s"}`;

/** One alert in the queue. */
function Row({ a, now, checked, onCheck, open, fresh, onOpen }) {
  const sla = slaOf(a, now);
  const ackLate = Boolean(a.acknowledgedAt && a.sla?.ackBreached && sla.kind === "resolve" && sla.tone !== "bad");
  const level = a.escalation?.level ?? 0;
  const where = [a.resource?.site, a.resource?.segment && a.resource.segment !== a.resource?.name ? a.resource.segment : null, a.service].filter(Boolean);
  const resolved = a.status === "resolved" || a.status === "closed";
  return (
    <tr className={`nal-row is-${a.status}${checked ? " is-checked" : ""}${open ? " is-viewing" : ""}${fresh ? " is-fresh" : ""}`} onClick={(e) => !e.target.closest("input, button, a, label") && onOpen()}>
      <td className="nal-col-check">
        <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)} aria-label={`Select ${a.title}`} />
      </td>
      <td className="nal-col-sev">
        <SevChip severity={a.severity} />
      </td>
      <td className="nal-col-alert">
        <button type="button" className="nal-row-title" onClick={onOpen} title={a.title}>
          {a.title}
        </button>
        <span className="nal-row-meta">
          {a.resource?.name && <span className="nal-mono">{a.resource.name}</span>}
          {where.map((w) => (
            <span key={w}>{w}</span>
          ))}
          <span className="nal-row-id">{a.id}</span>
        </span>
      </td>
      <td className="nal-col-src">
        <SourceMark source={a.source} size={24} />
      </td>
      <td className="nal-col-state">
        <span className="nal-state">
          <StatusChip status={a.status} until={a.suppressedUntil} />
          {level > 1 && !resolved && (
            <span className="nal-level" title={`Escalation level ${level}: ${a.escalation.levelName}${a.escalation.policyName ? ` · ${a.escalation.policyName}` : ""}`}>
              L{level}
            </span>
          )}
        </span>
      </td>
      <td className="nal-col-age">
        <span className="nal-age" title={`First seen ${shortWhen(a.firstSeenAt, now)} · last seen ${shortWhen(a.lastSeenAt, now)}`}>
          {age(a.firstSeenAt, now)}
          {a.count > 1 && <small className="nal-count">×{num(a.count)}</small>}
        </span>
      </td>
      <td className="nal-col-sla">
        {resolved ? (
          <span className="nal-resolved-at" title={a.resolution?.note ?? undefined}>
            {shortWhen(a.resolvedAt, now)}
            <small>{a.resolution?.code ? a.resolution.code.replace(/-/g, " ") : ""}</small>
          </span>
        ) : (
          <span className={`nal-sla is-${sla.tone}`} title={sla.due ? `${sla.kind === "ack" ? "Acknowledge" : "Resolve"} by ${shortWhen(sla.due, now)}${ackLate ? " · acknowledged after its SLA" : ""}` : undefined}>
            {sla.kind === "ack" || sla.kind === "resolve" ? <small className={ackLate ? "is-late" : undefined}>{ackLate ? `${sla.word} · ack late` : sla.word}</small> : null}
            {sla.text}
          </span>
        )}
      </td>
      <td className="nal-col-owner">
        <Who who={a.assignee} size={22} />
      </td>
      <td className="nal-col-ai">
        <TriageMark agent={a.agent} />
      </td>
    </tr>
  );
}

/** Who is on duty now: the crew, the duty manager and the on-call engineers, with the handover time. */
function OnDuty({ shifts, summary, now, onNavigate, quiet = false }) {
  const sh = shifts.data?.now;
  const fallback = summary?.onCall;
  const crews = shifts.data?.crews ?? [];
  const SlotIcon = sh?.slot === "night" ? Moon : Sun;
  const left = sh?.endsAt ? relative(sh.endsAt, now) : null;
  const span = sh ? Math.max(1, Date.parse(sh.endsAt) - Date.parse(sh.startsAt)) : 1;
  const done = sh ? Math.max(0, Math.min(1, (now - Date.parse(sh.startsAt)) / span)) : 0;
  return (
    <Card
      icon={Users}
      title="On duty now"
      className="nal-side-card nal-duty"
      actions={
        onNavigate ? (
          <button type="button" className="nal-link" onClick={() => onNavigate("noc", "oncall")}>
            Rota <ArrowRight size={13} aria-hidden="true" />
          </button>
        ) : null
      }
    >
      {sh ? (
        <>
          <div className="nal-duty-crew">
            <CrewTag crew={sh.crew} crews={crews} />
            <span className="nal-duty-slot">
              <SlotIcon size={13} aria-hidden="true" /> {sh.slot === "night" ? "Night" : "Day"} {dohaTime(sh.startsAt)}–{dohaTime(sh.endsAt)}
            </span>
          </div>
          <div className="nal-duty-progress" role="img" aria-label={`Hands over ${left}`}>
            <span style={{ width: `${done * 100}%` }} />
          </div>
          <small className="nal-muted">Hands over {left}</small>
          {sh.dutyManager && (
            <div className="nal-duty-manager">
              <PersonAvatar id={sh.dutyManager.id} name={sh.dutyManager.name} size={36} ring="ok" />
              <span>
                <strong>{sh.dutyManager.name}</strong>
                <small>Duty manager</small>
              </span>
            </div>
          )}
          <ul className="nal-duty-oncall" aria-label="On call">
            {onCallOf(sh).map((p) => (
              <li key={p.id ?? p.name}>
                <PersonAvatar id={p.id} name={p.name} size={26} />
                <span>
                  <strong>{p.name}</strong>
                  <small>{roleLabel(p.role) || "On call"} · on call</small>
                </span>
              </li>
            ))}
            {!onCallOf(sh).length && <li className="nal-muted">Nobody else is marked on call in this crew.</li>}
          </ul>
        </>
      ) : fallback ? (
        <>
          <div className="nal-duty-crew">
            <CrewTag crew={{ id: fallback.crew, name: fallback.crew }} />
          </div>
          {fallback.dutyManager && (
            <div className="nal-duty-manager">
              <PersonAvatar name={fallback.dutyManager} size={36} ring="ok" />
              <span>
                <strong>{fallback.dutyManager}</strong>
                <small>Duty manager</small>
              </span>
            </div>
          )}
          <ul className="nal-duty-oncall" aria-label="On call">
            {(fallback.engineers ?? []).map((name) => (
              <li key={name}>
                <PersonAvatar name={name} size={26} />
                <span>
                  <strong>{name}</strong>
                  <small>On call</small>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : shifts.error ? (
        quiet ? <p className="nal-muted nal-small">Not available yet.</p> : <ErrorNote error={shifts.error} compact title="The rota could not be read" />
      ) : (
        <Skeleton rows={4} />
      )}
    </Card>
  );
}
