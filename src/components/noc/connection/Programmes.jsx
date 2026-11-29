import { useMemo, useState } from "react";
import { CalendarClock, Layers, ListChecks, MapPinned, RadioTower, Route, Sparkles, Workflow } from "lucide-react";
import MapSnippet from "../../visuals/MapSnippet.jsx";
import { num, pct } from "../../qnbn/qnbnKit.jsx";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { AgentTag, useAgentWork } from "../planning/agentWork.jsx";
import { dayDate, Party, RiskBadge, useNocData } from "./connectionKit.jsx";
import "../../visuals/visuals.css";
import "./connection.css";

const EVENTS = ["qnbn.updated", "noc.orders.updated", "settings.updated"];
const KIND_TONE = { planned: "is-ai", "batch order": "is-info", "site orders": "is-muted" };
const STATUSES = [
  { id: "all", label: "All" },
  { id: "late", label: "Late" },
  { id: "at_risk", label: "At risk" },
  { id: "on_track", label: "On track" },
  { id: "ready", label: "Ready" },
];
const PAGE = 24;

function ProgrammeCard({ p, on, onPick, mission = null }) {
  const k = p.kpis;
  const share = (n) => `${k.sites ? (n / k.sites) * 100 : 0}%`;
  return (
    <li>
      <button type="button" className={`pg-card${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => onPick(p.id)}>
        <span className="pg-card-top">
          <span className={`aur-badge ${KIND_TONE[p.kind] ?? "is-muted"}`}>{p.kind}</span>
          <span className="aur-muted">{p.area}</span>
          <AgentTag mission={mission} />
        </span>
        <strong className="pg-card-name">{p.name}</strong>
        <span className="pg-bar" role="img" aria-label={`${k.ready} ready, ${k.onTrack} on track, ${k.atRisk} at risk, ${k.late} late of ${k.sites} sites`}>
          <i className="is-ready" style={{ width: share(k.ready) }} />
          <i className="is-on_track" style={{ width: share(k.onTrack) }} />
          <i className="is-at_risk" style={{ width: share(k.atRisk) }} />
          <i className="is-late" style={{ width: share(k.late) }} />
        </span>
        <span className="pg-counts">
          <span>
            <b>{num(k.sites)}</b> sites
          </span>
          <span className="is-ready">
            <b>{k.ready}</b> ready
          </span>
          <span className="is-on_track">
            <b>{k.onTrack}</b> on track
          </span>
          <span className="is-at_risk">
            <b>{k.atRisk}</b> at risk
          </span>
          <span className="is-late">
            <b>{k.late}</b> late
          </span>
        </span>
        <small className="pg-next">{k.nextMilestone}</small>
      </button>
    </li>
  );
}

function SitesTable({ sites }) {
  const [status, setStatus] = useState("all");
  const [all, setAll] = useState(false);
  const list = useMemo(() => sites.filter((s) => status === "all" || s.status === status), [sites, status]);
  const shown = all ? list : list.slice(0, PAGE);
  return (
    <>
      <div className="pg-filter">
        <div className="aur-tabs" role="tablist" aria-label="Sites by status">
          {STATUSES.map((s) => {
            const n = s.id === "all" ? sites.length : sites.filter((x) => x.status === s.id).length;
            return (
              <button key={s.id} type="button" role="tab" aria-selected={status === s.id} onClick={() => setStatus(s.id)} disabled={!n && s.id !== "all"}>
                {s.label} <span className="aur-muted">{n}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="pg-table-wrap">
        <table className="aur-table pg-table">
          <thead>
            <tr>
              <th scope="col">Site</th>
              <th scope="col">Stage</th>
              <th scope="col">Status</th>
              <th scope="col">Ready (ETA)</th>
              <th scope="col">Access</th>
              <th scope="col">Blocker</th>
              <th scope="col">Next move</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.id}>
                <td>
                  <strong>{s.name}</strong>
                  <small className="pg-sub aur-mono">{s.order ?? s.id}</small>
                </td>
                <td>
                  {s.stage}
                  {s.priority && <small className="pg-sub pg-priority">Priority site</small>}
                </td>
                <td>
                  <RiskBadge risk={s.status} />
                  {s.freeDaysOwed > 0 && <small className="pg-sub pg-late">{s.freeDaysOwed} free days</small>}
                </td>
                <td className="pg-date">
                  {dayDate(s.eta)}
                  <small className="pg-sub">committed {dayDate(s.committedAt)}</small>
                </td>
                <td>
                  <span className={`aur-badge ${s.net === "on-net" ? "is-ok" : "is-info"}`}>{s.net}</span>
                  {s.net === "near-net" && s.leadM ? <small className="pg-sub">{num(s.leadM)} m new duct</small> : s.access ? <small className="pg-sub">{s.access}</small> : null}
                </td>
                <td>
                  {s.blocker ? (
                    <>
                      <span className="pg-blocker">{s.blocker.title}</span>
                      <small className="pg-sub">
                        {s.blocker.party} · {s.blocker.chaser} chases
                      </small>
                    </>
                  ) : (
                    <span className="aur-muted">–</span>
                  )}
                </td>
                <td>
                  <Party who={s.owner} compact />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.length > PAGE && (
        <button type="button" className="aur-btn is-ghost is-small pg-more" onClick={() => setAll((x) => !x)}>
          {all ? "Show the first 24" : `Show all ${list.length} sites`}
        </button>
      )}
    </>
  );
}

function Detail({ id, onNavigate, onOpenWorkflow }) {
  const { data: p, error } = useNocData(`programmes/${encodeURIComponent(id)}`, { events: EVENTS, throttleMs: 6000 });
  if (error && !p) return <div className="aur-empty">The programme could not be read: {error}</div>;
  if (!p) return <div className="aur-empty aur-scan">Reading the programme's sites…</div>;
  const k = p.kpis;
  const left = k.sites - k.ready;
  return (
    <section className="aur-card pg-detail" aria-label={p.name}>
      <header className="aur-card-head pg-detail-head">
        <Layers size={16} aria-hidden="true" />
        <div className="cd-head-text">
          <h2>{p.name}</h2>
          <span className="aur-card-sub">
            {p.source} · started {dayDate(p.startedAt)}
            {p.tariff ? ` · tariff ${p.tariff}` : ""}
          </span>
        </div>
        <div className="aur-actions">
          {p.order ? (
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("planning", "orders")}>
              <Workflow size={14} aria-hidden="true" /> Order {p.order} in the journey
            </button>
          ) : (
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("planning", "design")}>
              <Route size={14} aria-hidden="true" /> Design a tower link
            </button>
          )}
        </div>
      </header>
      <div className="aur-card-body">
        <p className="pg-desc">{p.description}</p>
        <div className="pg-detail-grid has-ai">
          <div className="pg-main-col">
            <div className="pg-map">
              <MapSnippet v={p.map} animate onOpen={(target) => onNavigate?.("network", target)} />
            </div>
            <dl className="pg-kpis">
              <div>
                <dt>Ready for service</dt>
                <dd className="is-ready">
                  {k.ready} <small>of {k.sites}</small>
                </dd>
              </div>
              <div>
                <dt>On track</dt>
                <dd>{k.onTrack}</dd>
              </div>
              <div>
                <dt>At risk</dt>
                <dd className={k.atRisk ? "is-at_risk" : ""}>{k.atRisk}</dd>
              </div>
              <div>
                <dt>Late</dt>
                <dd className={k.late ? "is-late" : ""}>{k.late}</dd>
              </div>
              <div>
                <dt>On-net / near-net</dt>
                <dd>
                  {k.onNet} / {k.nearNet}
                  {k.newDuctM ? <small> · {num(k.newDuctM)} m new duct</small> : null}
                </dd>
              </div>
              <div>
                <dt>R5 compliance</dt>
                <dd className={k.r5.compliance !== null && k.r5.compliance < k.r5.target ? "is-late" : ""}>
                  {k.r5.compliance === null ? "–" : pct(k.r5.compliance, 0)}
                  <small> · projected {k.r5.projected === null ? "–" : pct(k.r5.projected, 0)} · target {pct(k.r5.target, 0)}</small>
                </dd>
              </div>
              <div>
                <dt>Free days owed</dt>
                <dd className={k.freeDaysOwed ? "is-late" : ""}>{k.freeDaysOwed}</dd>
              </div>
              <div>
                <dt>Last site ready</dt>
                <dd>{dayDate(k.lastEta)}</dd>
              </div>
              <div className="pg-kpi-wide">
                <dt>Next milestone</dt>
                <dd className="pg-milestone">
                  <CalendarClock size={13} aria-hidden="true" /> {k.nextMilestone}
                </dd>
              </div>
            </dl>
          </div>
          <WorkforcePanel
            compact
            title="Run the batch with the agents"
            context={{ kind: "programme", id: p.id, label: `Programme: ${p.name}` }}
            playbook={left > 0 ? { id: "planning.batch", args: { programme: p.id }, label: left === 1 ? "Run the last site" : `Run the ${left} sites left in waves` } : null}
            onOpenWorkflow={onOpenWorkflow}
          />
        </div>
        <h3 className="pg-h3">
          <ListChecks size={14} aria-hidden="true" /> Site by site
        </h3>
        <SitesTable key={p.id} sites={p.sites} />
      </div>
    </section>
  );
}

/**
 * Network planning › Programmes: batch builds followed site by site — the Ooredoo 5G densification plan, real batch orders
 * and the operators' site orders — with each site's stage, ETA and blocker, on a map coloured by stage, and the
 * programme's KPIs (ready for service, on track, at risk, R5 compliance).
 */
export default function Programmes({ onNavigate, onOpenWorkflow = null }) {
  const { data, error } = useNocData("programmes", { events: EVENTS, throttleMs: 6000, every: 120_000 });
  const work = useAgentWork("programme");
  const [picked, setPicked] = useState(null);
  const list = data?.programmes ?? [];
  const id = picked && list.some((p) => p.id === picked) ? picked : (list[0]?.id ?? null);

  if (error && !data) return <div className="aur-empty">The programmes could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Reading the batch builds…</div>;
  const sites = list.reduce((s, p) => s + p.kpis.sites, 0);
  const ready = list.reduce((s, p) => s + p.kpis.ready, 0);
  const risky = list.reduce((s, p) => s + p.kpis.atRisk + p.kpis.late, 0);

  return (
    <div className="aur-page pg-root">
      <header className="aur-hero pg-hero">
        <div>
          <div className="aur-eyebrow">
            <RadioTower size={14} aria-hidden="true" /> Network planning · Programmes
          </div>
          <h1>
            Batch builds, <span className="aur-gradient-text">site by site</span>
          </h1>
          <p>
            {list.length} programmes · {num(sites)} sites · {num(ready)} ready for service · {num(risky)} at risk or late. Each site's stage, ETA and blocker come from its order's journey; the same offer and lead times apply to every operator (open access).
          </p>
        </div>
        <div className="aur-actions">
          <button type="button" className="aur-btn is-ghost" onClick={() => onNavigate?.("planning", "orders")}>
            <Workflow size={15} aria-hidden="true" /> Order journey
          </button>
          <button type="button" className="aur-btn" onClick={() => onNavigate?.("orchestrator")}>
            <Sparkles size={15} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
        </div>
      </header>

      {!list.length ? (
        <div className="aur-empty">No batch build in flight.</div>
      ) : (
        <>
          <section aria-label="Programmes">
            <h2 className="pg-h2">
              <MapPinned size={15} aria-hidden="true" /> Programmes
            </h2>
            <ul className="pg-cards">
              {list.map((p) => (
                <ProgrammeCard key={p.id} p={p} on={p.id === id} onPick={setPicked} mission={work.get(p.id)} />
              ))}
            </ul>
          </section>
          {id && <Detail key={id} id={id} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        </>
      )}
    </div>
  );
}
