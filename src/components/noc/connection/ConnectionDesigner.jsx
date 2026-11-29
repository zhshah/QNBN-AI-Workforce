import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, Building2, Cable, CalendarClock, CheckCircle2, ClipboardList, FileText, Gauge, History, Loader2, MapPin, MapPinned, Network, Route, Send, ShieldCheck, Sparkles, TriangleAlert, Wallet, Workflow, XCircle } from "lucide-react";
import MapSnippet from "../../visuals/MapSnippet.jsx";
import { nocApi } from "../nocApi.js";
import { num, qar, shortDate } from "../../qnbn/qnbnKit.jsx";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { pctText, useCalendar, useSla, weekText } from "../planning/processRules.js";
import { dayDate, dbText, kmText, useNocData, wdText } from "./connectionKit.jsx";
import "../../visuals/visuals.css";
import "./connection.css";

const COORDS = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;
const NET_TONE = { "on-net": "is-ok", "near-net": "is-info", "off-net": "is-warn", venue: "is-info" };
const STATUS_TONE = { ok: "is-ok", degraded: "is-warn", at_risk: "is-warn", cut: "is-bad" };
const STATUS_TEXT = { ok: "OK", degraded: "Degrading", at_risk: "At risk", cut: "Cut" };

// Quick starts: real places and QNBN sites, each showing something a planner checks every day.
const PRESETS = [
  { label: "HIA terminal ↔ Doha Tower", note: "R5 on-net, diverse dual entry", from: "PL-HIA-TERMINAL", to: "PL-DOHA-TOWER", client: "ACC-HIA", product: "P2P-2", connections: 2, diverse: true },
  { label: "Lusail Boulevard ↔ West Bay CO", note: "New lead-in, Ashghal and Baladiya permits", from: "PL-LUSAIL-BOULEVARD", to: "CO-WB", client: "ACC-OOREDOO", product: "P2P-2", connections: 1, diverse: true },
  { label: "North Field East ↔ West Bay CO", note: "67 km long-haul: ZR optic or DWDM", from: "PL-RL-NFE", to: "CO-WB", client: "ACC-QE", product: "P2P-2", connections: 2, diverse: false },
  { label: "Doha South DC ↔ QSTP data centre", note: "Single-cable sites: diversity is a project", from: "DC-DS", to: "DC-QSTP", client: "ACC-MSFT", product: "P2P-2", connections: 4, diverse: true },
];

const endKey = (e) => (e ? (e.type === "point" ? `${e.lat},${e.lon}` : e.id) : "");
const endRequest = (e) => (e?.type === "point" ? { lat: e.lat, lon: e.lon, name: e.name } : e?.id);

/** A searchable picker over Qatar's places, QNBN's sites and coordinates typed as "25.32, 51.53". */
function EndPicker({ label, value, onChange, catalogue }) {
  const uid = useId();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef(null);
  const options = useMemo(() => {
    if (!catalogue) return [];
    const t = q.trim().toLowerCase();
    const out = [];
    const c = COORDS.exec(q);
    if (c) {
      const lat = Number(c[1]);
      const lon = Number(c[2]);
      if (lat > 24.4 && lat < 26.3 && lon > 50.7 && lon < 51.8) out.push({ key: `pt:${lat},${lon}`, type: "point", id: null, name: `Point ${lat.toFixed(4)}, ${lon.toFixed(4)}`, lat, lon, group: "Coordinates", detail: "A building at these coordinates" });
    }
    const hit = (x) => !t || `${x.name} ${x.id} ${x.area ?? ""} ${x.kind ?? ""} ${x.detail ?? ""}`.toLowerCase().includes(t);
    for (const p of catalogue.places.filter(hit).slice(0, t ? 12 : 8)) out.push({ key: p.id, type: "place", id: p.id, name: p.name, lat: p.lat, lon: p.lon, group: "Places", detail: p.detail, rfs: p.rfs, kind: p.kind });
    for (const s of catalogue.sites.filter(hit).slice(0, t ? 10 : 6)) out.push({ key: s.id, type: "site", id: s.id, name: s.name, lat: s.lat, lon: s.lon, group: "QNBN sites", detail: `${s.id} · ${s.detail ?? s.kind}`, rfs: s.onNet, kind: s.kind });
    return out;
  }, [catalogue, q]);
  useEffect(() => setActive(0), [q]);

  const pick = (o) => {
    onChange(o);
    setQ("");
    setEditing(false);
    input.current?.blur();
  };
  const onKey = (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setEditing(true);
      setActive((i) => Math.min(options.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && editing && options[active]) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === "Escape") {
      setEditing(false);
      setQ("");
    }
  };
  let group = null;
  return (
    <div className="cd-end">
      <label className="cd-label" htmlFor={`${uid}-in`}>
        {label}
      </label>
      <div className={`cd-combo${editing ? " is-open" : ""}`}>
        <MapPin size={15} aria-hidden="true" />
        <input
          ref={input}
          id={`${uid}-in`}
          type="text"
          role="combobox"
          aria-expanded={editing && options.length > 0}
          aria-controls={`${uid}-list`}
          aria-autocomplete="list"
          aria-activedescendant={editing && options[active] ? `${uid}-o${active}` : undefined}
          autoComplete="off"
          placeholder="Search a building, district or site, or type 25.32, 51.53"
          value={editing ? q : (value?.name ?? "")}
          onFocus={() => {
            setEditing(true);
            setQ("");
          }}
          onBlur={() => setTimeout(() => setEditing(false), 120)}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKey}
        />
      </div>
      {editing && options.length > 0 && (
        <ul className="cd-options" id={`${uid}-list`} role="listbox" aria-label={label}>
          {options.map((o, i) => {
            const head = o.group !== group ? (group = o.group) : null;
            return (
              <li key={o.key} role="presentation">
                {head && <span className="cd-group">{head}</span>}
                <button type="button" id={`${uid}-o${i}`} role="option" aria-selected={i === active} className={i === active ? "is-active" : ""} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => pick(o)}>
                  <span className="cd-opt-name">
                    {o.type === "site" ? <Network size={13} aria-hidden="true" /> : <Building2 size={13} aria-hidden="true" />}
                    {o.name}
                  </span>
                  <small>{o.detail}</small>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {value && !editing && (
        <p className="cd-end-note">
          <span className={`aur-badge ${value.type === "site" ? "is-info" : value.rfs ? "is-ok" : "is-warn"}`}>{value.type === "site" ? "QNBN site" : value.type === "point" ? "Point" : value.rfs ? "Fibre in the building" : "Needs a lead-in"}</span>
          <span className="aur-muted">{value.detail}</span>
        </p>
      )}
    </div>
  );
}

function Kpi({ label, value, note, tone = "", title = null }) {
  return (
    <div className={`aur-kpi ${tone}`} title={title ?? undefined}>
      <span className="aur-kpi-label">{label}</span>
      <span className="aur-kpi-value">{value}</span>
      {note && <span className="aur-kpi-note">{note}</span>}
    </div>
  );
}

function Card({ icon: Icon, title, sub, children, className = "", action = null }) {
  return (
    <section className={`aur-card ${className}`} aria-label={title}>
      <header className="aur-card-head">
        {Icon && <Icon size={16} aria-hidden="true" />}
        <div className="cd-head-text">
          <h2>{title}</h2>
          {sub && <span className="aur-card-sub">{sub}</span>}
        </div>
        {action && <div className="aur-actions">{action}</div>}
      </header>
      <div className="aur-card-body">{children}</div>
    </section>
  );
}

function SummaryKpis({ d }) {
  const main = d.leadTime.main;
  const div = d.leadTime.diverse;
  const w1550 = d.loss.main.wavelengths.find((w) => w.nm === 1550);
  return (
    <section className="aur-kpis cd-kpis" aria-label="The design at a glance">
      <Kpi label="Route" value={kmText(d.route.totalKm)} note={d.diverse?.feasible ? `Diverse ${kmText(d.diverse.route.totalKm)} · ${d.diverse.shared.none ? "shares nothing" : "partly shared"}` : d.diverseRequested ? "No diverse route" : `${d.route.cables.length} cable${d.route.cables.length === 1 ? "" : "s"} · ${d.route.sites.length} sites`} tone={d.diverseRequested && !d.diverse?.feasible ? "is-warn" : ""} />
      <Kpi label="Price" value={qar(d.price.mrc, true)} note={`a month · ${qar(d.price.nrc)} set-up · tariff ${d.price.tariff} · ${d.price.band ?? "flat"}`} title={d.price.basis} />
      <Kpi label="Ready for service" value={main.regime === "R5" ? `R5 · ${main.workingDays} wd` : `${main.workingDays} wd`} note={`${main.regime === "R5" ? "" : "project · "}${dayDate(main.dueAt)}${div && div.workingDays > main.workingDays ? ` · diverse ${div.workingDays} wd` : ""}`} tone={main.regime === "R5" ? "is-ok" : "is-warn"} title={main.text} />
      <Kpi label="Loss at 1550 nm" value={dbText(w1550?.expectedDb)} note={`limit ${dbText(w1550?.limitDb)} · ${d.loss.main.optic.name}`} tone={d.loss.main.pass ? "is-ok" : "is-bad"} title={d.loss.main.basis} />
      <Kpi label="Capex" value={qar(d.capex.totalQar, true)} note={d.capex.paybackMonths != null ? `pays back in ${d.capex.paybackMonths} months of rental` : "no build"} />
    </section>
  );
}

function PermitList({ permits }) {
  if (!permits?.length) return <p className="aur-muted cd-small">No permits: QNBN's own duct and fibres.</p>;
  return (
    <ul className="cd-permits">
      {permits.map((p, i) => (
        <li key={`${p.key}-${i}`}>
          <span className="cd-permit-name">
            <ShieldCheck size={13} aria-hidden="true" /> {p.name}
          </span>
          <span className="aur-muted">
            {p.authority} · {wdText(p.days)}
            {p.feeQar ? ` · ${qar(p.feeQar)}` : ""}
          </span>
          <small>{p.why}</small>
        </li>
      ))}
    </ul>
  );
}

function LeadIn({ lead, access }) {
  if (!lead) return <p className="cd-small aur-muted">{access ? access.detail : "The connection starts at the site's ODF."}</p>;
  return (
    <div className="cd-lead">
      <p className="cd-small">
        <strong>{lead.existing ? "Existing lead-in" : lead.drop ? "Drop cable" : lead.second ? "Second entry" : "New lead-in"}</strong> · {lead.basis}
      </p>
      {!lead.existing && !lead.drop && (
        <ul className="cd-facts">
          <li>
            <b>{num(lead.crossings)}</b> road crossing{lead.crossings === 1 ? "" : "s"}
            {lead.hdd ? ` (${lead.hdd} HDD)` : ""}
          </li>
          <li>
            <b>{num(lead.manholes)}</b> manholes
          </li>
          <li>
            <b>{num(lead.trenchM)}</b> m trench
          </li>
          {lead.cableFibres && (
            <li>
              <b>{lead.cableFibres}</b>-fibre cable
            </li>
          )}
        </ul>
      )}
      <p className="cd-small aur-muted">{lead.note}</p>
    </div>
  );
}

function EndBlock({ tag, end, second }) {
  return (
    <div className="cd-endcard">
      <div className="cd-endcard-head">
        <span className="cd-tag">{tag}</span>
        <div>
          <strong>{end.name}</strong>
          <small className="aur-muted">
            {end.kind} · {end.area ?? end.municipality ?? ""}
          </small>
        </div>
        <span className={`aur-badge ${NET_TONE[end.net] ?? "is-muted"}`}>{end.netText}</span>
      </div>
      {end.access && end.access.type !== "site" && (
        <p className="cd-small">
          <Cable size={13} aria-hidden="true" /> Access: <strong>{end.access.name}</strong>
          {end.access.spare != null ? <span className="aur-muted"> · {end.access.spare} fibres spare</span> : null}
        </p>
      )}
      {end.access?.type === "site" && end.type !== "site" && (
        <p className="cd-small">
          <Network size={13} aria-hidden="true" /> Access: <strong>{end.access.name}</strong> <span className="aur-muted">(ODF)</span>
        </p>
      )}
      <LeadIn lead={end.leadIn} access={end.access} />
      <PermitList permits={end.permits} />
      {second && (
        <div className="cd-second">
          <p className="cd-small">
            <Route size={13} aria-hidden="true" /> Diverse second entry: <strong>{second.access?.name ?? "the site's ODF"}</strong>
          </p>
          <LeadIn lead={second.leadIn} access={second.access} />
          {second.permits?.length > 0 && <PermitList permits={second.permits} />}
        </div>
      )}
    </div>
  );
}

function CableTable({ cables }) {
  return (
    <div className="cd-table-wrap">
      <table className="aur-table cd-table">
        <thead>
          <tr>
            <th scope="col">Cable</th>
            <th scope="col" className="is-num">
              km
            </th>
            <th scope="col" className="is-num">
              Spare
            </th>
            <th scope="col" className="is-num">
              dB/km
            </th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {cables.map((c, i) => (
            <tr key={`${c.id}-${i}`}>
              <td>
                <span className="aur-mono">{c.id}</span>
                <small className="cd-sub">
                  {c.name} · {c.tier}
                </small>
              </td>
              <td className="is-num">{c.km}</td>
              <td className="is-num">
                {c.spare}/{c.fibres}
              </td>
              <td className="is-num">{c.lossDbPerKm ?? <span className="aur-muted" title="No live OTDR reading on this cable: the loss budget uses a typical 0.22 dB/km at 1550 nm">0.22*</span>}</td>
              <td>
                <span className={`aur-badge ${STATUS_TONE[c.status] ?? "is-muted"}`}>{STATUS_TEXT[c.status] ?? c.status}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RouteBlock({ title, route, tone, extra = null }) {
  return (
    <div className={`cd-route is-${tone}`}>
      <div className="cd-route-head">
        <i aria-hidden="true" />
        <strong>{title}</strong>
        <span className="aur-muted">
          {kmText(route.totalKm)} with lead-ins · {kmText(route.km)} on QNBN's cables
        </span>
      </div>
      <p className="cd-chain">{route.siteNames.length ? route.siteNames.join(" → ") : "Along one cable, between its joints"}</p>
      {extra}
      <CableTable cables={route.cables} />
      {route.capacityRouted && <p className="cd-small aur-muted">Routed around a cable without enough spare fibres (the shortest path is {kmText(route.shortestKm)}).</p>}
      {route.overlays?.length > 0 && <p className="cd-small cd-warn-text">{route.overlays.map((o) => `${o.segment}: ${o.spare} spare for ${o.need} needed, overlay ${o.fibres}-fibre over ${kmText(o.km)}`).join(" · ")}</p>}
      {route.works?.length > 0 && (
        <ul className="cd-works">
          {route.works.map((w) => (
            <li key={w.id}>
              <TriangleAlert size={13} aria-hidden="true" /> <span className="aur-mono">{w.id}</span> {w.holder} digging on {w.segment} at {w.km} km
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RouteCard({ d }) {
  const dv = d.diverse;
  return (
    <Card icon={Route} title="Routes and shared risk" sub="Over the cables that are up now, on the network twin's spare fibres" className="cd-routes">
      <RouteBlock title="Main route" route={d.route} tone="main" />
      {dv?.feasible && (
        <RouteBlock
          title="Diverse route"
          route={dv.route}
          tone="diverse"
          extra={
            <p className={`cd-shared ${dv.shared.none ? "is-ok" : "is-bad"}`}>
              {dv.shared.none ? <CheckCircle2 size={14} aria-hidden="true" /> : <XCircle size={14} aria-hidden="true" />}
              {dv.shared.text}
            </p>
          }
        />
      )}
      {dv && !dv.feasible && (
        <p className="cd-shared is-bad">
          <XCircle size={14} aria-hidden="true" /> No diverse route: {dv.reason}
        </p>
      )}
      {!dv && <p className="cd-small aur-muted">No diverse route asked for: tick “Diverse route” to plan a second path that shares no cable or central office.</p>}
    </Card>
  );
}

function Wavelength({ w }) {
  const max = Math.max(w.limitDb, w.expectedDb) * 1.05 || 1;
  const pc = (v) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  return (
    <div className="cd-wave">
      <div className="cd-wave-head">
        <strong>{w.nm} nm</strong>
        <span className={`aur-badge ${w.pass ? "is-ok" : "is-bad"}`}>{w.pass ? `${dbText(w.marginDb)} margin` : "over the limit"}</span>
      </div>
      <div className="cd-wave-bar" role="img" aria-label={`${w.nm} nm: expected ${w.expectedDb} dB against a limit of ${w.limitDb} dB`}>
        <span className="is-fibre" style={{ width: pc(w.fibreDb) }} title={`Fibre ${w.fibreDb} dB`} />
        <span className="is-splice" style={{ width: pc(w.spliceDb) }} title={`Splices ${w.spliceDb} dB`} />
        <span className="is-conn" style={{ width: pc(w.connectorDb) }} title={`Connectors ${w.connectorDb} dB`} />
        <i style={{ left: pc(w.limitDb) }} title={`Acceptance limit ${w.limitDb} dB`} />
      </div>
      <small className="aur-muted">
        fibre {dbText(w.fibreDb)} + splices {dbText(w.spliceDb)} + connectors {dbText(w.connectorDb)} = <b>{dbText(w.expectedDb)}</b> · limit {dbText(w.limitDb)}
      </small>
    </div>
  );
}

function LossBlock({ title, loss }) {
  return (
    <div className="cd-loss">
      <div className="cd-loss-head">
        <strong>{title}</strong>
        <span className="aur-muted">
          {kmText(loss.km, 2)} · {loss.connectors} connectors · {loss.splices} splices
        </span>
      </div>
      {loss.wavelengths.map((w) => (
        <Wavelength key={w.nm} w={w} />
      ))}
      <p className="cd-optic">
        <Gauge size={14} aria-hidden="true" />
        <span>
          <strong>{loss.optic.name}</strong> · {loss.optic.why}
        </span>
      </p>
      <ul className="cd-alts" aria-label="Optics considered">
        {loss.alternatives.map((o) => (
          <li key={o.id} className={o.fits ? "is-fit" : ""} title={o.reason}>
            {o.fits ? <CheckCircle2 size={12} aria-hidden="true" /> : <XCircle size={12} aria-hidden="true" />} {o.name}
            <small>{o.reason}</small>
          </li>
        ))}
      </ul>
      {loss.degraded?.length > 0 && <p className="cd-small cd-warn-text">Degrading on the route: {loss.degraded.map((x) => `${x.segment} at ${x.dbPerKm} dB/km`).join(", ")}.</p>}
    </div>
  );
}

function LossCard({ d }) {
  return (
    <Card icon={Gauge} title="Loss budget and optics" sub={`QNBN's acceptance rule: ${d.loss.main.rule}`} className="cd-losscard">
      <LossBlock title="Main route" loss={d.loss.main} />
      {d.loss.diverse && <LossBlock title="Diverse route" loss={d.loss.diverse} />}
      <p className="cd-basis">{d.loss.main.basis}</p>
    </Card>
  );
}

function Gantt({ lead, title }) {
  const sla = useSla();
  const total = Math.max(1, lead.phases.reduce((s, p) => s + p.days, 0));
  const r5 = lead.r5?.targetDays ?? sla.r5Days;
  return (
    <div className="cd-gantt">
      <div className="cd-gantt-head">
        <strong>{title}</strong>
        <span className={`aur-badge ${lead.regime === "R5" ? "is-ok" : "is-warn"}`}>{lead.regime === "R5" ? `R5 · ${wdText(r5)}` : `Project · ${wdText(lead.workingDays)}`}</span>
        <span className="aur-muted">ready by {dayDate(lead.dueAt)}</span>
      </div>
      <ol className="cd-phases">
        {lead.phases.map((p, i) => (
          <li key={`${p.label}-${i}`} title={p.basis}>
            <span className="cd-phase-label">
              {p.label}
              <small>{p.basis}</small>
            </span>
            <span className="cd-phase-track">
              <span className="cd-phase-bar" style={{ left: `${(p.startDay / total) * 100}%`, width: `${Math.max(2, (p.days / total) * 100)}%` }} />
              {lead.regime !== "R5" && r5 < total && <i className="cd-r5" style={{ left: `${(r5 / total) * 100}%` }} title={`R5: ${wdText(r5)}`} />}
            </span>
            <span className="cd-phase-days">{p.days} wd</span>
          </li>
        ))}
      </ol>
      {lead.regime !== "R5" && r5 < total && (
        <small className="cd-r5-note">
          <i aria-hidden="true" />
          R5's {r5} working days, for a ready-for-service building
        </small>
      )}
    </div>
  );
}

function LeadCard({ d }) {
  const main = d.leadTime.main;
  const calendar = useCalendar();
  return (
    <Card icon={CalendarClock} title="Lead time against R5" sub={`QNBN's working days, ${weekText(calendar.workingDays)}`} className="cd-leadcard">
      <p className="cd-lead-text">{main.text}</p>
      <Gantt lead={main} title="Main route" />
      {d.leadTime.diverse && <Gantt lead={d.leadTime.diverse} title="Diverse route" />}
    </Card>
  );
}

function BoqCard({ d }) {
  const both = Boolean(d.boq.diverse);
  const capex = [["Main route", d.capex.main], ...(d.capex.diverse ? [["Diverse route", d.capex.diverse]] : [])];
  return (
    <Card icon={ClipboardList} title="Bill of quantities and capex" sub="QNBN's framework rates (demonstration figures), each line with its basis" className="cd-boq">
      <div className="cd-boq-grid">
        <div className="cd-table-wrap">
          <table className="aur-table cd-table">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">Unit</th>
                <th scope="col" className="is-num">
                  Main
                </th>
                {both && (
                  <th scope="col" className="is-num">
                    Diverse
                  </th>
                )}
                {both && (
                  <th scope="col" className="is-num">
                    Total
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {d.boq.rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    {r.label}
                    <small className="cd-sub">{r.basis}</small>
                  </td>
                  <td className="aur-muted">{r.unit}</td>
                  <td className="is-num">{num(r.main)}</td>
                  {both && <td className="is-num">{num(r.diverse)}</td>}
                  {both && <td className="is-num">{num(r.total)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="cd-capex">
          {capex.map(([label, c]) => (
            <div key={label} className="cd-capex-block">
              <div className="cd-capex-head">
                <strong>{label}</strong>
                <span>{qar(c.totalQar)}</span>
              </div>
              <ul>
                {c.lines.map((l) => (
                  <li key={l.key} title={l.basis}>
                    <span>
                      {l.label}
                      <small>{l.basis}</small>
                    </span>
                    <b>{qar(l.qar)}</b>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="cd-capex-total">
            <span>Capex</span>
            <b>{qar(d.capex.totalQar)}</b>
            {d.capex.paybackMonths != null && <small>{d.capex.paybackMonths} months of the monthly rental</small>}
          </p>
        </div>
      </div>
    </Card>
  );
}

function PriceCard({ d }) {
  const p = d.price;
  const q = p.withDiverse ?? p.main;
  return (
    <Card icon={Wallet} title="Price at QNBN's published tariff" sub={`${p.name} · tariff ${p.tariff}${p.demoPrice ? " (demonstration price list)" : ""}`} className="cd-price">
      <div className="cd-price-top">
        <div>
          <span className="aur-kpi-label">Monthly</span>
          <strong>{qar(p.mrc)}</strong>
        </div>
        <div>
          <span className="aur-kpi-label">Set-up</span>
          <strong>{qar(p.nrc)}</strong>
        </div>
        <div>
          <span className="aur-kpi-label">First year</span>
          <strong>{qar(p.firstYear)}</strong>
        </div>
      </div>
      <table className="aur-table cd-table cd-quote">
        <tbody>
          {q.lines.map((l, i) => (
            <tr key={`${l.label}-${i}`}>
              <td>{l.label}</td>
              <td className="is-num">{l.qty} ×</td>
              <td className="is-num">{qar(l.unit)}</td>
              <td className="aur-muted">{l.monthly ? "a month" : "once"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="cd-basis">{p.basis}</p>
      <ul className="cd-notes">
        <li>Minimum term {p.minimumTermMonths} months.</li>
        {p.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </Card>
  );
}

function OrderCard({ d, busy, onOrder, startMission, setStartMission, committedAt, onNavigate, onOpenWorkflow }) {
  return (
    <Card icon={Send} title="Proposal and order" sub={`Design ${d.id} · ${d.by ? `by ${d.by} · ` : ""}${shortDate(d.at)}`} className="cd-order">
      <div className="cd-actions">
        <a className="aur-btn is-ghost" href={nocApi.href(`connection/${d.id}/quote`)} target="_blank" rel="noreferrer">
          <FileText size={15} aria-hidden="true" /> Open the proposal
        </a>
        {!d.orderId && (
          <button type="button" className="aur-btn" disabled={Boolean(busy) || !d.client} onClick={onOrder}>
            {busy === "order" ? <Loader2 size={15} className="cd-spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />} Create the order
          </button>
        )}
      </div>
      {!d.orderId && (
        <label className="cd-check">
          <input type="checkbox" checked={startMission} onChange={(e) => setStartMission(e.target.checked)} />
          <span>Start Reem's delivery mission: Ashghal's permits agent and Gulf FiberWorks' dispatch agent over A2A, then the quote to the client with real dates</span>
        </label>
      )}
      {!d.client && !d.orderId && <p className="cd-small cd-warn-text">Choose the client and design again to order it.</p>}
      {d.orderId && (
        <div className="cd-ordered" role="status">
          <p>
            <CheckCircle2 size={15} aria-hidden="true" /> Order <b className="aur-mono">{d.orderId}</b> is in QNBN's records{committedAt ? `, committed for ${dayDate(committedAt)}` : ""}.
          </p>
          {d.missionText && <p className="cd-small aur-muted">{d.missionText}</p>}
          <div className="cd-actions">
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("planning", "orders")}>
              <Workflow size={14} aria-hidden="true" /> Follow it in the Order journey
            </button>
            {d.missionId && (
              <button type="button" className="aur-btn is-ghost is-small" onClick={() => (onOpenWorkflow ? onOpenWorkflow(d.missionId) : onNavigate?.("orchestrator"))}>
                <Sparkles size={14} aria-hidden="true" /> Open the delivery mission
              </button>
            )}
          </div>
        </div>
      )}
      <dl className="cd-terms">
        <div>
          <dt>Product</dt>
          <dd>
            {d.connections} × {d.product} · {d.fibres} fibres
          </dd>
        </div>
        <div>
          <dt>Client</dt>
          <dd>{d.client ? `${d.client.name} (${d.client.sector})` : "–"}</dd>
        </div>
        <div>
          <dt>Order sites</dt>
          <dd className="aur-mono">
            {d.ends.a.orderSite} → {d.ends.b.orderSite}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

function RecentDesigns({ list, current, onOpen }) {
  if (!list) return <div className="aur-empty aur-scan">Reading the designs…</div>;
  if (!list.length) return <p className="aur-muted cd-small">No designs yet: each one you make is kept here as a proposal (DS-26-…).</p>;
  return (
    <ul className="cd-recent">
      {list.slice(0, 8).map((x) => (
        <li key={x.id}>
          <button type="button" className={x.id === current ? "is-on" : ""} aria-pressed={x.id === current} onClick={() => onOpen(x.id)}>
            <span className="cd-recent-top">
              <span className="aur-mono">{x.id}</span>
              {x.orderId ? <span className="aur-badge is-ok">{x.orderId}</span> : <span className="aur-badge is-muted">Proposal</span>}
            </span>
            <strong>
              {x.a} ↔ {x.b}
            </strong>
            <small>{[x.client, `${x.connections} × ${x.product}`, kmText(x.km), `${qar(x.mrc, true)}/mo`, x.leadTime.regime === "R5" ? "R5" : `${x.leadTime.workingDays} wd`].filter(Boolean).join(" · ")}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Intro({ rules }) {
  const sla = useSla();
  return (
    <section className="aur-card cd-intro" aria-label="How the designer works">
      <header className="aur-card-head">
        <Sparkles size={16} aria-hidden="true" />
        <div className="cd-head-text">
          <h2>Every number explained</h2>
          <span className="aur-card-sub">Pick two ends or a quick start: the design reads the live network twin</span>
        </div>
      </header>
      <div className="aur-card-body">
        <ol className="cd-steps">
          <li>
            <strong>Access point.</strong> The nearest QNBN central office, POP or cable joint with enough spare fibres (fibres less lit, from the twin), or a drop through QNBN's duct within {rules?.onNetLeadM ?? 350} m.
          </li>
          <li>
            <strong>Lead-in.</strong> The straight line × {rules?.roadFactor ?? 1.3} along the roads, its road crossings, manholes and trenchless bores, and the permits: Ashghal, Kahramaa near power corridors, Baladiya and the building owner's wayleave.
          </li>
          <li>
            <strong>Routes.</strong> The shortest path over the cables that are up; the diverse route avoids every cable and central office of the main one, with a second building entry.
          </li>
          <li>
            <strong>Loss budget.</strong> {rules?.acceptance ?? "Under 0.3 dB per connector plus 0.7 dB/km"}; the optic: {(rules?.optics ?? []).join(" · ")}.
          </li>
          <li>
            <strong>Price and lead time.</strong> QNBN's published tariff by radial distance band; {rules?.r5 ?? `R5: ${pctText(sla.r5Target)} within ${sla.r5Days} working days to a ready-for-service building`}; otherwise the civil works set the date.
          </li>
        </ol>
      </div>
    </section>
  );
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Network planning › Connection designer: two ends (a building, a QNBN site or a point) → the access points and lead-ins,
 * the main and diverse routes and their shared risk, the loss budget and optic, the bill of quantities and capex, the
 * price at the published tariff, the lead time against R5, the QNBN proposal and the order.
 */
export default function ConnectionDesigner({ onNavigate, onOpenWorkflow = null }) {
  const { data: catalogue, error: catalogueError } = useNocData("connection/places", { events: ["settings.updated"] });
  const { data: recent, reload: reloadRecent } = useNocData("connection/designs", { events: ["noc.connection.updated"] });
  const [form, setForm] = useState({ from: null, to: null, product: "P2P-2", connections: 1, client: "ACC-OOREDOO", diverse: true });
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [committedAt, setCommittedAt] = useState(null);
  const [startMission, setStartMission] = useState(true);
  const results = useRef(null);

  const endFor = useCallback(
    (id) => {
      if (!catalogue) return null;
      const p = catalogue.places.find((x) => x.id === id);
      if (p) return { type: "place", id: p.id, name: p.name, lat: p.lat, lon: p.lon, detail: p.detail, rfs: p.rfs };
      const s = catalogue.sites.find((x) => x.id === id);
      return s ? { type: "site", id: s.id, name: s.name, lat: s.lat, lon: s.lon, detail: `${s.id} · ${s.detail ?? s.kind}`, rfs: s.onNet } : null;
    },
    [catalogue],
  );
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const show = (out) => {
    setD(out);
    requestAnimationFrame(() => results.current?.scrollIntoView?.({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" }));
  };

  const design = async (f = form) => {
    if (!f.from || !f.to) {
      setError("Choose the A-end and the B-end first.");
      return;
    }
    if (endKey(f.from) === endKey(f.to)) {
      setError("The two ends are the same: choose two different places.");
      return;
    }
    setBusy("design");
    setError(null);
    setCommittedAt(null);
    try {
      show(await nocApi.post("connection/design", { from: endRequest(f.from), to: endRequest(f.to), product: f.product, connections: f.connections, client: f.client || null, diverse: f.diverse }));
      reloadRecent();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const preset = (p) => {
    const next = { ...form, from: endFor(p.from), to: endFor(p.to), client: p.client, product: p.product, connections: p.connections, diverse: p.diverse };
    setForm(next);
    design(next);
  };

  const open = async (id) => {
    setBusy("open");
    setError(null);
    try {
      const out = await nocApi.get(`connection/${encodeURIComponent(id)}`);
      const back = (e) => (e.type === "point" ? { type: "point", id: e.id, name: e.name, lat: e.lat, lon: e.lon, detail: "A point on the map" } : endFor(e.id) ?? { type: e.type, id: e.id, name: e.name, lat: e.lat, lon: e.lon, detail: e.detail, rfs: e.rfs });
      setForm((f) => ({ ...f, from: back(out.ends.a), to: back(out.ends.b), product: out.product, connections: out.connections, client: out.client?.id ?? "", diverse: Boolean(out.diverseRequested) }));
      setCommittedAt(null);
      show(out);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const order = async () => {
    if (!d) return;
    setBusy("order");
    setError(null);
    try {
      const out = await nocApi.post(`connection/${encodeURIComponent(d.id)}/order`, { startDelivery: startMission });
      setD(out.design);
      setCommittedAt(out.order?.committedAt ?? null);
      reloadRecent();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  if (catalogueError && !catalogue) return <div className="aur-empty">The connection designer could not read QNBN's sites and places: {catalogueError}</div>;
  if (!catalogue) return <div className="aur-empty aur-scan">Reading QNBN's sites, Qatar's places and the tariffs…</div>;

  return (
    <div className="aur-page cd-root">
      <header className="aur-hero cd-hero">
        <div>
          <div className="aur-eyebrow">
            <Route size={14} aria-hidden="true" /> Network planning · Connection designer · live network twin
          </div>
          <h1>
            From the route on the map to <span className="aur-gradient-text">a quote with real dates</span>
          </h1>
          <p>Two ends — a building, a QNBN site or a point — give the nearest access point with spare fibres, the lead-in and its permits, the main and diverse routes, the loss budget and optic, the bill of quantities, the price at QNBN's published tariff and the lead time against R5.</p>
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

      <div className="cd-layout">
        <aside className="cd-side">
          <section className="aur-card cd-form" aria-label="Design a connection">
            <header className="aur-card-head">
              <MapPinned size={16} aria-hidden="true" />
              <div className="cd-head-text">
                <h2>Design a connection</h2>
                <span className="aur-card-sub">{catalogue.places.length} places and {catalogue.sites.length} QNBN sites, or coordinates</span>
              </div>
            </header>
            <form
              className="aur-card-body cd-form-body"
              onSubmit={(e) => {
                e.preventDefault();
                design();
              }}
            >
              <EndPicker label="A-end" value={form.from} onChange={(v) => set({ from: v })} catalogue={catalogue} />
              <button type="button" className="cd-swap" aria-label="Swap the A-end and the B-end" title="Swap the ends" onClick={() => set({ from: form.to, to: form.from })}>
                <ArrowLeftRight size={14} aria-hidden="true" />
              </button>
              <EndPicker label="B-end" value={form.to} onChange={(v) => set({ to: v })} catalogue={catalogue} />
              <div className="cd-row">
                <label className="cd-field">
                  <span className="cd-label">Product</span>
                  <select value={form.product} onChange={(e) => set({ product: e.target.value })}>
                    {catalogue.products.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.code} · {p.name.split(" (")[0]} ({p.tariff})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="cd-field cd-narrow">
                  <span className="cd-label">Connections</span>
                  <input type="number" min={1} max={48} value={form.connections} onChange={(e) => set({ connections: Math.max(1, Math.min(48, Math.round(Number(e.target.value) || 1))) })} />
                </label>
              </div>
              <label className="cd-field">
                <span className="cd-label">Client</span>
                <select value={form.client} onChange={(e) => set({ client: e.target.value })}>
                  <option value="">No client yet (design only)</option>
                  {catalogue.clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.short} · {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="cd-switch">
                <input type="checkbox" checked={form.diverse} onChange={(e) => set({ diverse: e.target.checked })} />
                <span>Diverse route, with a second building entry</span>
              </label>
              <button type="submit" className="aur-btn cd-go" disabled={Boolean(busy) || !form.from || !form.to}>
                {busy === "design" ? <Loader2 size={15} className="cd-spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />} Design the connection
              </button>
              {error && (
                <p className="cd-error" role="alert">
                  {error}
                </p>
              )}
            </form>
          </section>

          <section className="aur-card cd-presets" aria-label="Quick starts">
            <header className="aur-card-head">
              <Sparkles size={16} aria-hidden="true" />
              <div className="cd-head-text">
                <h2>Quick starts</h2>
                <span className="aur-card-sub">Real buildings and QNBN sites</span>
              </div>
            </header>
            <div className="aur-card-body">
              <ul className="cd-preset-list">
                {PRESETS.map((p) => (
                  <li key={p.label}>
                    <button type="button" disabled={Boolean(busy)} onClick={() => preset(p)}>
                      <strong>{p.label}</strong>
                      <small>{p.note}</small>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section className="aur-card cd-recent-card" aria-label="Designs kept as proposals">
            <header className="aur-card-head">
              <History size={16} aria-hidden="true" />
              <div className="cd-head-text">
                <h2>Designs</h2>
                <span className="aur-card-sub">Kept as proposals, newest first</span>
              </div>
            </header>
            <div className="aur-card-body">
              <RecentDesigns list={recent?.designs ?? null} current={d?.id} onOpen={open} />
            </div>
          </section>
        </aside>

        <div className="cd-results" ref={results}>
          {!d && <Intro rules={catalogue.rules} />}
          {d && (
            <>
              <div className="cd-title" aria-live="polite">
                <h2>
                  {d.ends.a.name} <span aria-hidden="true">↔</span> {d.ends.b.name}
                </h2>
                <span className="aur-muted">
                  {d.connections} × {d.productName} · {d.client?.short ?? "no client yet"} · {d.id}
                </span>
              </div>
              <SummaryKpis d={d} />
              <section className="aur-card cd-mapcard" aria-label="The design on the map">
                <div className="aur-card-body cd-map">
                  <MapSnippet v={d.map} animate onOpen={(target) => onNavigate?.("network", target)} />
                </div>
              </section>
              {d.warnings?.length > 0 && (
                <ul className="cd-warnings" aria-label="What to check">
                  {d.warnings.map((w) => (
                    <li key={w}>
                      <TriangleAlert size={14} aria-hidden="true" /> {w}
                    </li>
                  ))}
                </ul>
              )}
              <div className="cd-two">
                <Card icon={Building2} title="The two ends" sub="Access point, lead-in and permits" className="cd-ends">
                  <EndBlock tag="A" end={d.ends.a} second={d.diverse?.feasible && d.ends.a.type !== "site" ? d.diverse.ends.a : null} />
                  <EndBlock tag="B" end={d.ends.b} second={d.diverse?.feasible && d.ends.b.type !== "site" ? d.diverse.ends.b : null} />
                </Card>
                <RouteCard d={d} />
              </div>
              <div className="cd-two">
                <LossCard d={d} />
                <LeadCard d={d} />
              </div>
              <BoqCard d={d} />
              <div className="cd-two">
                <PriceCard d={d} />
                <OrderCard d={d} busy={busy} onOrder={order} startMission={startMission} setStartMission={setStartMission} committedAt={committedAt} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />
              </div>
              {d.orderId ? (
                <WorkforcePanel
                  title="The delivery mission"
                  context={{ kind: "order", id: d.orderId, label: `Delivery of ${d.orderId}${d.client?.short ? ` (${d.client.short})` : ""}` }}
                  playbook={{ id: "planning.deliver", args: { order: d.orderId }, label: "Let the agents deliver it" }}
                  onOpenWorkflow={onOpenWorkflow}
                />
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
