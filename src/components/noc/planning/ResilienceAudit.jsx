import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, FileText, GitBranch, Route, ShieldCheck, Sparkles, Zap } from "lucide-react";
import MapSnippet from "../../visuals/MapSnippet.jsx";
import { nocApi } from "../nocApi.js";
import { num, qar } from "../../qnbn/qnbnKit.jsx";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { AgentTag, useAgentWork } from "./agentWork.jsx";
import { frameOf, Meter, reportHref, RiskBadge, usePlanning, useReportAllowed } from "./planningKit.jsx";
import "./resilience.css";

const FILTERS = [
  { id: "risk", label: "At risk", test: (c) => c.severity > 0 },
  { id: "same-cable", label: "Same cable", test: (c) => c.badges.includes("same-cable") },
  { id: "same-duct", label: "Same duct", test: (c) => c.badges.includes("same-duct") },
  { id: "same-co", label: "Same CO/POP", test: (c) => c.badges.includes("same-co") },
  { id: "no-protection", label: "No protection", test: (c) => c.badges.includes("no-protection") },
  { id: "critical", label: "Critical", test: (c) => c.criticality === "critical" && c.severity > 0 },
  { id: "all", label: "All circuits", test: () => true },
];
const CRIT_TONE = { critical: "bad", high: "warn", standard: "info" };
const LIVE = { up: null, rerouted: { label: "On its protection now", tone: "warn" }, down: { label: "Down now", tone: "bad" } };
const minutes = (m) => (m >= 100 ? `${Math.round(m).toLocaleString("en-US")} min` : m >= 1 ? `${m.toFixed(1)} min` : m > 0 ? `${Math.round(m * 60)} s` : "0 min");
const avail = (a) => `${a.availabilityPct.toFixed(a.availabilityPct >= 99.999 ? 5 : 4)}%`;

/** Network planning › Resilience: every circuit whose backup shares a cable, a duct or a building with its main path, ranked. */
export default function ResilienceAudit({ onNavigate, onOpenWorkflow = null }) {
  const { data, error } = usePlanning("resilience");
  const reportAllowed = useReportAllowed();
  const offers = useAgentWork("resilience-offer");
  const builds = useAgentWork("resilience-build");
  const [filter, setFilter] = useState("risk");
  const [picked, setPicked] = useState(null);
  const list = useMemo(() => (data ? data.circuits.filter(FILTERS.find((f) => f.id === filter)?.test ?? (() => true)) : []), [data, filter]);
  const id = picked && data?.circuits.some((c) => c.id === picked) ? picked : (list[0]?.id ?? data?.circuits[0]?.id ?? null);

  if (error && !data) return <div className="aur-empty">The resilience audit could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Comparing every circuit's main path with its protection…</div>;
  const t = data.totals;
  const max = Math.max(1, ...data.circuits.map((c) => c.score));
  const counts = Object.fromEntries(FILTERS.map((f) => [f.id, data.circuits.filter(f.test).length]));

  return (
    <div className="aur-page res-root">
      <header className="aur-hero res-hero">
        <div>
          <div className="aur-eyebrow">
            <ShieldCheck size={14} aria-hidden="true" /> Network planning · Resilience · shared-route audit
          </div>
          <h1>
            Where a backup shares <span className="aur-gradient-text">a cable, a duct or a building</span>
          </h1>
          <p>
            {t.withSharedRisk} of {t.protected} protected circuits share risk with their main path and {t.criticalUnprotected} critical circuits have no protection at all. QNBN's standard: a diverse route shares no duct or chamber with the first. Failure rates: {data.model.cutsPer100KmYear} cuts per 100 km a year, {data.model.mttrHours} h median repair ({data.model.source}).
          </p>
        </div>
        <div className="aur-actions">
          {reportAllowed && (
            <a className="aur-btn is-ghost" href={reportHref()} target="_blank" rel="noreferrer">
              <FileText size={15} aria-hidden="true" /> Planning report
            </a>
          )}
          <button type="button" className="aur-btn" onClick={() => onNavigate?.("orchestrator")}>
            <Sparkles size={15} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
        </div>
      </header>

      <section className="aur-kpis" aria-label="Shared-route risk at a glance">
        <Kpi label="Circuits audited" value={t.circuits} note={`${t.protected} protected · ${t.clean} fully diverse`} />
        <Kpi label="Backup shares risk" value={t.withSharedRisk} note={`${t.sameCable} same cable · ${t.sameSite} same CO/POP`} tone={t.withSharedRisk ? "is-warn" : "is-ok"} />
        <Kpi label="Same duct" value={t.sameDuct} note="within 100 m for 300 m or more" tone={t.sameDuct ? "is-warn" : "is-ok"} />
        <Kpi label="Critical on one path" value={t.criticalUnprotected} note={`${t.unprotected} circuits unprotected in all`} tone={t.criticalUnprotected ? "is-bad" : "is-ok"} />
        <Kpi label="Value at risk" value={qar(t.exposureMonthlyQar, true)} note={`a month · ${qar(t.criticalExposureMonthlyQar, true)} on critical circuits`} />
        <Kpi label="Fixes proposed" value={qar(t.fixCapexQar, true)} note={`${num(Math.round(t.fixGainMinYear))} expected outage minutes a year removed`} />
      </section>

      <div className="pl-chips res-filters" role="group" aria-label="Filter the circuits">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" className="pl-chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.label} <b>{counts[f.id]}</b>
          </button>
        ))}
      </div>

      <div className="res-main">
        <section className="aur-card res-list-card" aria-label="Circuits ranked by shared-route risk">
          <header className="aur-card-head">
            <GitBranch size={16} aria-hidden="true" />
            <div>
              <h2>Ranked by risk</h2>
              <span className="aur-card-sub">criticality × severity of the shared risk × monthly value</span>
            </div>
          </header>
          <div className="aur-card-body">
            {list.length ? (
              <ol className="res-list">
                {list.map((c) => (
                  <li key={c.id}>
                    <button type="button" className={`res-row${c.id === id ? " is-on" : ""}`} aria-pressed={c.id === id} onClick={() => setPicked(c.id)}>
                      <span className="res-rank">{c.rank ?? "–"}</span>
                      <span className="res-row-main">
                        <span className="res-row-head">
                          <b className="aur-mono">{c.id}</b>
                          <span className={`pl-badge is-${CRIT_TONE[c.criticality] ?? "info"}`}>{c.criticality}</span>
                          {LIVE[c.live] && <span className={`pl-badge is-${LIVE[c.live].tone}`}>{LIVE[c.live].label}</span>}
                          <AgentTag mission={builds.get(c.id) ?? offers.get(c.id)} />
                        </span>
                        <span className="res-row-client">
                          {c.client} · {c.type}
                        </span>
                        <span className="pl-row-badges">
                          {c.badges.length ? c.badges.map((b) => <RiskBadge key={b} id={b} />) : <span className="pl-badge is-ok">Fully diverse</span>}
                        </span>
                        <span className="res-row-facts">
                          <Meter value={c.score / max} tone={c.score >= 100 ? "bad" : c.score >= 40 ? "risk" : c.score ? "warn" : "ok"} label={`Score ${c.score}`} />
                          <span className="pl-num">score {c.score}</span>
                          <span className="pl-num">{qar(c.monthlyQar, true)}/mo</span>
                          {c.fix?.capexQar ? <span className="pl-num res-fix-cost">fix {qar(c.fix.capexQar, true)}</span> : null}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="aur-empty">No circuit matches this filter.</div>
            )}
          </div>
        </section>
        {id ? <CircuitPanel key={id} id={id} at={data.at} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} /> : <div className="aur-empty">Select a circuit.</div>}
      </div>
    </div>
  );
}

function Kpi({ label, value, note, tone = "" }) {
  return (
    <div className={`aur-kpi ${tone}`}>
      <span className="aur-kpi-label">{label}</span>
      <span className="aur-kpi-value">{value}</span>
      {note && <span className="aur-kpi-note">{note}</span>}
    </div>
  );
}

/** One circuit: both paths on the map with what they share, the what-if of each shared element and the proposed fix. */
function CircuitPanel({ id, at, onNavigate, onOpenWorkflow }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [what, setWhat] = useState(null);
  const [busy, setBusy] = useState(null);
  const [option, setOption] = useState(0);
  const [note, setNote] = useState(null);
  const [layers, setLayers] = useState({ main: true, protection: true, shared: true, fix: true });
  const [lines, setLines] = useState(false);

  useEffect(() => {
    let live = true;
    nocApi.get(`resilience/${encodeURIComponent(id)}`).then(
      (body) => {
        if (!live) return;
        setD(body);
        setError(null);
        setWhat((w) => w ?? (body.whatIf ? { ...body.whatIf, downLines: [] } : null));
      },
      (e) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [id, at]);

  const options = d?.fix?.options ?? [];
  const chosen = options[Math.min(option, Math.max(0, options.length - 1))] ?? null;

  const map = useMemo(() => {
    if (!d) return null;
    const out = [];
    if (layers.main) out.push({ id: "main", points: d.primary.points, tone: "focus", label: `Main · ${d.primary.km} km` });
    if (layers.protection && d.protection) out.push({ id: "protection", points: d.protection.points, tone: "ai", label: `Protection · ${d.protection.km} km`, dashed: true });
    if (layers.shared) for (const r of d.risks.filter((x) => x.kind === "cable" || x.kind === "duct")) out.push({ id: r.id, points: r.points, tone: "cut", label: r.kind === "cable" ? `Shared ${r.id}` : `Same duct ${Math.round(r.km * 1000)} m` });
    if (layers.fix && chosen) {
      out.push({ id: "fix", points: chosen.points, tone: "reroute", label: `Proposed · ${chosen.label.toLowerCase()}` });
      for (const b of chosen.newBuild) out.push({ id: b.id, points: b.points, tone: "warn", label: `New lead-in ${b.km} km`, dashed: true });
    }
    for (const l of what?.downLines ?? []) if (l.points.length > 1) out.push({ id: `cut-${l.id}`, points: l.points, tone: "bad", label: `If cut: ${l.id}` });
    const sites = new Set(d.ends);
    const points = [
      ...d.ends.map((s, i) => ({ id: s, lat: (i ? d.primary.points.at(-1) : d.primary.points[0])[0], lon: (i ? d.primary.points.at(-1) : d.primary.points[0])[1], kind: "site", tone: "info", label: d.endNames[i] })),
      ...d.risks.filter((x) => (x.kind === "site" || x.kind === "landing") && x.points?.length && !sites.has(x.id)).map((x) => ({ id: x.id, lat: x.points[0][0], lon: x.points[0][1], kind: "fault", tone: "bad", label: x.label.replace(/^Same [a-z ]+: /i, "Shared: ") })),
      ...(layers.fix && chosen ? chosen.newBuild.map((b) => ({ id: b.to, lat: b.points.at(-1)[0], lon: b.points.at(-1)[1], kind: "site", tone: "ok", label: b.toName })) : []),
    ];
    const coords = [...out.flatMap((l) => l.points), ...points.map((p) => [p.lat, p.lon])];
    return {
      type: "map",
      title: `${d.id} · ${d.client}`,
      bbox: frameOf(coords, { minKm: 4, pad: 0.25 }),
      lines: out,
      points,
      rings: [],
      legend: [
        { tone: "focus", label: "Main path" },
        { tone: "ai", label: "Protection" },
        { tone: "cut", label: "Shared" },
        { tone: "reroute", label: "Proposed route" },
        { tone: "warn", label: "New build" },
        ...(what?.downLines?.length ? [{ tone: "bad", label: "What-if cut" }] : []),
      ].slice(0, 6),
      open: `circuit:${d.id}`,
      caption: chosen ? chosen.siteNames.join(" → ") : d.risks[0]?.detail,
    };
  }, [d, layers, chosen, what]);

  const runWhatIf = async (element) => {
    setBusy(`what:${element}`);
    try {
      setWhat(await nocApi.post(`resilience/${encodeURIComponent(id)}/whatif`, { element }));
    } catch (e) {
      setWhat({ error: e.message });
    } finally {
      setBusy(null);
    }
  };
  const draftNote = async () => {
    setBusy("note");
    try {
      setNote(await nocApi.post(`resilience/${encodeURIComponent(id)}/fix`, {}));
    } catch (e) {
      setNote({ error: e.message });
    } finally {
      setBusy(null);
    }
  };

  if (error && !d) return <div className="aur-empty">{id} could not be read: {error}</div>;
  if (!d) return <div className="aur-empty aur-scan">Reading {id}'s two paths…</div>;
  const fix = d.fix;
  const cuttable = d.risks.filter((r) => r.kind !== "record");

  return (
    <section className="aur-card res-detail" aria-label={`${d.id} shared-route risk`}>
      <header className="aur-card-head">
        <Route size={16} aria-hidden="true" />
        <div className="res-detail-title">
          <h2>
            <span className="aur-mono">{d.id}</span> · {d.client}
          </h2>
          <span className="aur-card-sub">
            {d.type} · {d.bandwidth} · {d.endNames.join(" ↔ ")} · {qar(d.monthlyQar)} a month
          </span>
        </div>
        <div className="aur-actions">
          <span className={`pl-badge is-${CRIT_TONE[d.criticality] ?? "info"}`}>{d.criticality}</span>
          {d.rank && <span className="pl-badge is-ai">Rank {d.rank}</span>}
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("network", `circuit:${d.id}`)}>
            Live Operations <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className="aur-card-body">
        <div className="pl-chips res-layers" role="group" aria-label="Map layers">
          {[
            ["main", "Main path"],
            ["protection", "Protection"],
            ["shared", "Shared"],
            ["fix", "Proposed route"],
          ].map(([k, label]) => (
            <button key={k} type="button" className="pl-chip" aria-pressed={layers[k]} onClick={() => setLayers((l) => ({ ...l, [k]: !l[k] }))}>
              {label}
            </button>
          ))}
          <button type="button" className="pl-chip" aria-pressed={lines} onClick={() => setLines((v) => !v)}>
            Cables of both paths
          </button>
        </div>
        <div className="res-map">{map && <MapSnippet v={map} onOpen={(target) => onNavigate?.("network", target)} />}</div>
        {lines && (
          <div className="res-paths">
            <PathList title={`Main path · ${d.primary.km} km`} segments={d.primary.segments} sites={d.primary.sites} shared={d.shared} />
            {d.protection ? <PathList title={`Protection · ${d.protection.km} km${d.protection.completed ? " (completed from the network)" : ""}`} segments={d.protection.segments} sites={d.protection.sites} shared={d.shared} /> : <div className="aur-empty">No protection path on record.</div>}
          </div>
        )}

        <div className="res-cols">
          <div className="res-col">
            <h3>
              <AlertTriangle size={14} aria-hidden="true" /> What the two paths share
            </h3>
            {cuttable.length ? (
              <ul className="res-risks">
                {cuttable.map((r) => (
                  <li key={r.id} className={what?.element?.id === r.id ? "is-on" : ""}>
                    <div className="res-risk-head">
                      <b>{r.label}</b>
                      <Meter value={r.severity} tone={r.severity >= 0.9 ? "bad" : r.severity >= 0.6 ? "risk" : "warn"} label={`Severity ${Math.round(r.severity * 100)}%`} />
                    </div>
                    <p>{r.detail}</p>
                    <button type="button" className="aur-btn is-ghost is-small" disabled={Boolean(busy)} onClick={() => runWhatIf(r.id)}>
                      <Zap size={13} aria-hidden="true" /> {busy === `what:${r.id}` ? "Working it out…" : r.kind === "site" || r.kind === "landing" ? "What if it is lost?" : "What if it is cut?"}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="res-clean">
                <CheckCircle2 size={15} aria-hidden="true" /> The two paths share no cable, duct or building.
              </p>
            )}
            {d.gap && <p className="res-gap">{d.gap.detail}</p>}
            {d.notes.map((n) => (
              <p key={n} className="pl-source">
                {n}
              </p>
            ))}
            {what && <WhatIf w={what} />}
          </div>

          <div className="res-col">
            <h3>
              <ShieldCheck size={14} aria-hidden="true" /> Proposed fix
            </h3>
            {fix?.found && chosen ? (
              <>
                {options.length > 1 && (
                  <div className="pl-chips" role="group" aria-label="Fix options">
                    {options.map((o, i) => (
                      <button key={`${o.tier}-${i}`} type="button" className="pl-chip" aria-pressed={chosen === o} onClick={() => setOption(i)}>
                        {o.label} · {qar(o.capex.totalQar, true)}
                        {o.recommended ? " ★" : ""}
                      </button>
                    ))}
                  </div>
                )}
                <article className={`res-fix${chosen.recommended ? " is-recommended" : ""}`}>
                  <header>
                    <span className={`pl-badge is-${chosen.tier === "A" ? "ok" : chosen.tier === "B" ? "warn" : "risk"}`}>{chosen.label}</span>
                    {chosen.recommended && <span className="pl-badge is-ai">Recommended</span>}
                  </header>
                  <p>{chosen.tierDetail}.</p>
                  <p className="res-fix-route">{chosen.siteNames.join(" → ")}</p>
                  {chosen.newBuild.map((b) => (
                    <p key={b.id} className="res-fix-build">
                      New lead-in: {b.fromName} → {b.toName}, {b.km} km, 2 × 110 mm duct and a {b.fibres}-fibre cable
                    </p>
                  ))}
                  <dl className="res-fix-facts">
                    <div>
                      <dt>Capex</dt>
                      <dd>{qar(chosen.capex.totalQar)}</dd>
                    </div>
                    <div>
                      <dt>Lead time</dt>
                      <dd>
                        {chosen.leadTime.weeks[0]}-{chosen.leadTime.weeks[1]} weeks
                      </dd>
                    </div>
                    <div>
                      <dt>Availability</dt>
                      <dd>
                        {avail(fix.before)} → {avail(chosen.after)}
                      </dd>
                    </div>
                    <div>
                      <dt>Expected outage a year</dt>
                      <dd>
                        {minutes(fix.before.outageMinYear)} → {minutes(chosen.after.outageMinYear)}
                      </dd>
                    </div>
                  </dl>
                  {chosen.residual.length ? (
                    <p className="res-residual">Still shared: {chosen.residual.map((r) => r.label).join("; ")}</p>
                  ) : (
                    <p className="res-clean">
                      <CheckCircle2 size={15} aria-hidden="true" /> Shares nothing with the main path: no cable, no duct, no building.
                    </p>
                  )}
                  {fix.capacity?.map((c) => (
                    <p key={c.id} className="res-residual">
                      {c.note}
                    </p>
                  ))}
                  <details className="res-capex">
                    <summary>The capex lines</summary>
                    <table>
                      <tbody>
                        {chosen.capex.lines.map((l) => (
                          <tr key={l.label}>
                            <td>{l.label}</td>
                            <td className="pl-num">{qar(l.qar)}</td>
                          </tr>
                        ))}
                        <tr className="res-capex-total">
                          <td>Total</td>
                          <td className="pl-num">{qar(chosen.capex.totalQar)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </details>
                </article>
                <button type="button" className="aur-btn" disabled={Boolean(busy)} onClick={draftNote}>
                  <Sparkles size={14} aria-hidden="true" /> {busy === "note" ? "Writing the design note…" : "Draft the design note"}
                </button>
              </>
            ) : (
              <p className="res-clean">{fix?.summary ?? "No fix needed."}</p>
            )}
            {note && <DesignNote n={note} />}
          </div>
        </div>
        {fix?.found && fix.recommended ? (
          <section className="res-ai" aria-label={`The AI workforce on ${d.id}'s diverse route`}>
            <h3>
              <Sparkles size={14} aria-hidden="true" /> Sell it and build it with the AI workforce
            </h3>
            <p className="pl-source">
              The agents work on the recommended route ({fix.recommended.label.toLowerCase()}, {qar(fix.recommended.capex.totalQar, true)} to build): the offer goes to {d.client} at the published tariff, and the build {fix.recommended.newBuild.length ? "through Ashghal's road-opening permit and Gulf FiberWorks' crews" : "with Gulf FiberWorks' splicing crew"} to its acceptance test.
            </p>
            <div className="res-ai-grid">
              <WorkforcePanel compact title={`Offer the fix to ${d.client}`} context={{ kind: "resilience-offer", id: d.id, label: `Diverse route offer for ${d.id}` }} playbook={{ id: "planning.offer-fix", args: { circuit: d.id }, label: "Offer the fix" }} onOpenWorkflow={onOpenWorkflow} />
              <WorkforcePanel compact title="Build it" context={{ kind: "resilience-build", id: d.id, label: `Diverse route build for ${d.id}` }} playbook={{ id: "planning.build-fix", args: { circuit: d.id }, label: "Build it" }} onOpenWorkflow={onOpenWorkflow} />
            </div>
          </section>
        ) : null}
      </div>
    </section>
  );
}

function PathList({ title, segments, sites, shared }) {
  return (
    <div className="res-path">
      <b>{title}</b>
      <ol>
        {segments.map((s, i) => (
          <li key={`${s}-${i}`} className={shared.cables.includes(s) ? "is-shared" : ""}>
            <span className="aur-mono">{s}</span>
            <small>
              {sites[i]} → {sites[i + 1]}
            </small>
          </li>
        ))}
      </ol>
    </div>
  );
}

function WhatIf({ w }) {
  if (w.error) return <div className="aur-empty">The what-if could not be worked out: {w.error}</div>;
  return (
    <div className="res-whatif" role="status">
      <p className="res-whatif-head">
        <Zap size={14} aria-hidden="true" /> {w.headline}
      </p>
      <dl className="res-whatif-facts">
        <div>
          <dt>Circuits down</dt>
          <dd className={w.circuits.down.length ? "res-bad" : ""}>{w.circuits.down.length}</dd>
        </div>
        <div>
          <dt>On protection</dt>
          <dd>{w.circuits.rerouted.length}</dd>
        </div>
        <div>
          <dt>Credits at 8 h</dt>
          <dd>{qar(w.creditsQar["8h"], true)}</dd>
        </div>
        <div>
          <dt>Credits at 24 h</dt>
          <dd>{qar(w.creditsQar["24h"], true)}</dd>
        </div>
      </dl>
      {w.circuits.down.length > 0 && (
        <div className="pl-row-badges">
          {w.circuits.down.map((c) => (
            <span key={c.id} className={`pl-badge is-${c.criticality === "critical" ? "bad" : "warn"}`} title={`${c.client} · ${c.type}`}>
              {c.id}
            </span>
          ))}
        </div>
      )}
      {w.records && (
        <p className="res-records">
          In QNBN's records: {num(w.records.servicesDown)} fibre services down ({num(w.records.criticalServices)} critical) for {w.records.clients} clients, {qar(w.records.mrcAffectedQar)} a month of charges; {qar(w.records.creditsQar["8h"])} in service credits if restored in 8 hours, {qar(w.records.creditsQar["24h"])} in 24.
          {w.records.cellSites ? ` ${w.records.cellSites} 5G sites.` : ""}
        </p>
      )}
      <p className="pl-source">Worked out on the network model and QNBN's records: the live network was not touched.</p>
    </div>
  );
}

function DesignNote({ n }) {
  if (n.error) return <div className="aur-empty">The design note could not be written: {n.error}</div>;
  const x = n.note;
  return (
    <article className="res-note" aria-label="Design note">
      <header>
        <b>{x.headline}</b>
        <span className={`pl-badge is-${x.source === "ai" ? "ai" : "info"}`}>{x.source === "ai" ? `AI · ${x.model ?? "Azure OpenAI"}` : "Rules"}</span>
      </header>
      <p>{x.summary}</p>
      <ol>
        {x.steps.map((s, i) => (
          <li key={`${s.who}-${i}`}>
            <b>{s.who}</b> {s.what}
          </li>
        ))}
      </ol>
      {x.risks?.length > 0 && (
        <ul className="res-note-risks">
          {x.risks.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </article>
  );
}
