import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BedDouble,
  BriefcaseBusiness,
  CircleCheck,
  Code,
  Crown,
  Factory,
  Headset,
  Hourglass,
  ListTodo,
  LogIn,
  LogOut,
  MessageCircle,
  NotebookPen,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  TriangleAlert,
  Users,
  Wallet,
  Workflow,
  X,
} from "lucide-react";
import { api } from "../../api.js";
import { useBranding, watermark } from "../../branding.jsx";
import { plural, timeAgo } from "../../format.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import { AssistantSection } from "../assistant/Assistant.jsx";
import { starterGuest } from "../assistant/sources.js";
import MsLogo from "../MsLogo.jsx";
import { FINAL } from "../team.js";
import { useSetting } from "../shell/settingsStore.js";
import { industryChangesOn, useConsoleSettings } from "../shell/consoleSettings.js";
import HowCalculated from "../value/HowCalculated.jsx";
import { yearBasis, useValueLedger } from "../value/valueLedger.js";
import ValueSource from "../value/ValueSource.jsx";
import { clockText, useHotelMinutes } from "./hotelClock.js";
import HeroLight, { MotionToggle } from "./HeroLight.jsx";
import { overviewRows, rowColumns } from "./homeLayout.js";
import { ForecastChart, HistoryChart, MixChart, TokensChart } from "./overviewCharts.jsx";
import { CountUp, fmtInt, fmtPct, fmtQar, Glyph, GLYPH_COLOR, Meter, qarShort, Ring, scaled, Spark, StatusDot, usePolled } from "./overviewKit.jsx";
import "./dashboard.css";
import { agentLine } from "../agentIdentity.js";

// The finals demo day: marked on the 30-night forecast.
const DEMO_DAY = "2026-10-21";
const CALL_CHANNELS = new Set(["phone", "inbound", "agent"]);
const ATTENTION = new Set(["awaiting_approval", "needs_attention", "failed"]);
// Most notable state first, as the live architecture map ranks them.
const RANK = { down: 3, degraded: 2, standby: 1, ok: 1, idle: 0, off: -1 };
const EVENT_ICON = { contact: Users, booking: BedDouble, ledger: BedDouble, activity: PhoneCall, opportunity: BriefcaseBusiness, case: Workflow, "case-closed": CircleCheck, handoff: Headset, "handoff-closed": CircleCheck, notes: NotebookPen, task: ListTodo, message: MessageCircle, reconcile: RefreshCw, waiting: Hourglass };
const TIER_ORDER = { Platinum: 0, Gold: 1 };

export const statText = (node, label) => node?.stats?.find(([name]) => name === label)?.[1] ?? null;
export const statNumber = (node, label) => {
  const text = statText(node, label);
  const value = text == null ? NaN : Number(String(text).replace(/[^0-9.]/g, ""));
  return Number.isFinite(value) ? value : null;
};
export const median = (list) => {
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
export const dohaHour = () => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", hour12: false }).format(new Date())) % 24;
export const dateLabel = (iso, weekday = true) => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { ...(weekday ? { weekday: "short" } : {}), day: "numeric", month: "short", timeZone: "UTC" }) : "");
const VIP_STATE = { CheckedIn: "is-ok", NoShow: "is-bad", Cancelled: "is-muted" };
const vipState = (r) => ({ CheckedIn: `Room ${r.roomNumber}`, NoShow: "No-show", Cancelled: "Cancelled", CheckedOut: "Checked out" })[r.status] ?? "Expected";

export function Kpi({ label, icon: Icon, color, children, sub, title, className = "", action = null }) {
  return (
    <div className={`xo-kpi ${className}`} style={{ "--c": color }} title={title}>
      <span className="xo-kpi-label">
        <Icon size={13} aria-hidden="true" />{" "}
        <span className="xo-kpi-name">{label}</span>
        {action}
      </span>
      {children}
      {sub && (
        <span className="xo-kpi-sub" title={typeof sub === "string" ? sub : undefined}>
          {sub}
        </span>
      )}
    </div>
  );
}

function Hero({ hotel, config, team, guests, value, agentsBusy, liveCalls, running }) {
  const branding = useBranding();
  const minutes = useHotelMinutes(hotel.clock);
  const { tonight, ledger, kpis } = hotel;
  const featuredIn = guests.filter((g) => g.booking?.status === "CheckedIn");
  const inHouseRooms = (ledger?.inHouse ?? 0) + featuredIn.length;
  const inHouseGuests = (ledger?.inHouseGuests ?? 0) + featuredIn.reduce((sum, g) => sum + (g.booking.adults ?? 1) + (g.booking.children ?? 0), 0);
  const arrivals = (ledger?.arrivalsToday ?? 0) + hotel.arrivals.length;
  const arrived = (ledger?.arrivedToday ?? 0) + kpis.arrived;
  const departures = (ledger?.departuresToday ?? 0) + hotel.departures.length;
  const departed = (ledger?.departedToday ?? 0) + hotel.departures.filter((d) => d.status === "departed").length;
  const vip = ledger?.vipArrivals?.length ?? 0;
  // Net of the AI's own cost once the day's value covers it; before that, the value created so far.
  const byCategory = value?.today?.byCategory ?? {};
  const gross = Object.entries(byCategory).reduce((sum, [key, amount]) => (key === "aicost" ? sum : sum + (amount ?? 0)), 0);
  const net = value?.today?.total ?? null;
  const aiToday = net == null ? null : net > 0 ? net : gross;
  const aiSub = !value ? "Reading the value ledger…" : `${net > 0 ? "net" : gross > 0 ? "before AI cost" : "so far"} · ${qarShort(value.runRate.perYear)} a year`;
  const aiTitle = value ? `Today: ${fmtQar(gross)} of value, ${fmtQar(-(byCategory.aicost ?? 0))} of AI running cost, ${fmtQar(net)} net. The last ${value.period.days} days: ${fmtQar(value.total90)}, about ${fmtQar(value.runRate.perYear)} a year ${yearBasis(value)}.${value.inputs?.note ? ` ${value.inputs.note}.` : ""}` : undefined;
  return (
    <section className="xo-hero" aria-label="The hotel today">
      <HeroLight />
      {watermark(branding) && <img className="xo-hero-mark" src={watermark(branding)} alt="" aria-hidden="true" />}
      <div className="xo-id">
        <span className="xo-eyebrow">
          Executive overview <span className="xo-live">live</span>
        </span>
        <h2>{config.hotelName}</h2>
        <span className="xo-id-meta">
          {fmtInt(hotel.rooms ?? tonight.rooms)} rooms · Doha · {dateLabel(hotel.date)}
          <span className="xo-clock" title={hotel.clock.mode === "demo" ? "Hotel clock (demo time)" : "Hotel clock (live Doha time)"}>
            {clockText(minutes)}
            <small>{hotel.clock.mode === "demo" ? "demo time" : "Doha"}</small>
          </span>
        </span>
        <span className="xo-crew" aria-label="The AI agent team">
          <span className="xo-crew-faces">
            {team.agents.map((a) => (
              <span key={a.key} className={`xo-face${agentsBusy.has(a.key) ? " is-busy" : ""}`} title={`${agentLine(a)}${agentsBusy.has(a.key) ? " · working now" : ""}`}>
                <Avatar look={agentLook(a)} />
              </span>
            ))}
          </span>
          <span className="xo-crew-text" title={`${running} missions running now · ${liveCalls} live calls`}>
            <b>{team.agents.length} AI agents</b> · {running} mission{running === 1 ? "" : "s"} · {liveCalls} call{liveCalls === 1 ? "" : "s"}
          </span>
          <MotionToggle />
        </span>
      </div>
      <div className="xo-kpis">
        <Kpi label="Occupancy tonight" icon={BedDouble} color="var(--gold)" className="is-ring" sub={`${fmtInt(tonight.available)} rooms free · ${fmtPct(tonight.occupancy)}`}>
          <span className="xo-kpi-ring">
            <Ring value={tonight.occupancy} size={54} label={`Occupancy tonight ${tonight.occupancy}%`}>
              <CountUp value={tonight.occupancy} format={(v) => `${Math.round(v)}%`} />
            </Ring>
            <strong className="xo-kpi-value">
              <CountUp value={tonight.sold} />
              <small>/ {fmtInt(tonight.rooms)}</small>
            </strong>
          </span>
        </Kpi>
        <Kpi label="In house now" icon={Users} color="var(--accent)" sub={`in ${fmtInt(inHouseRooms)} rooms · ${ledger?.lengthOfStayAvg ?? "—"}-night stays`}>
          <strong className="xo-kpi-value">
            <CountUp value={inHouseGuests} />
            <small>guests</small>
          </strong>
        </Kpi>
        <Kpi label="Arrivals today" icon={LogIn} color="#13897f" sub={`${fmtInt(Math.max(0, arrivals - arrived))} still to come · ${vip} VIP`}>
          <strong className="xo-kpi-value">
            <CountUp value={arrived} />
            <small>/ {fmtInt(arrivals)}</small>
          </strong>
          <Meter value={arrived} max={arrivals} color="#13897f" label="Arrivals checked in" />
        </Kpi>
        <Kpi label="Departures today" icon={LogOut} color="#6656c9" sub={`${fmtInt(Math.max(0, departures - departed))} still to check out`}>
          <strong className="xo-kpi-value">
            <CountUp value={departed} />
            <small>/ {fmtInt(departures)}</small>
          </strong>
          <Meter value={departed} max={departures} color="#6656c9" label="Departures checked out" />
        </Kpi>
        <Kpi label="ADR · RevPAR" icon={TrendingUp} color="#2b7cd3" sub={<>RevPAR <b>{fmtQar(ledger?.revparToday)}</b> tonight</>}>
          <strong className="xo-kpi-value">
            <CountUp value={ledger?.adrToday ?? null} format={(v) => fmtQar(v)} />
          </strong>
        </Kpi>
        <Kpi label="Room revenue · MTD" icon={Wallet} color="#1d7a4b" sub={`${fmtPct(ledger?.occupancyMtd)} occupancy this month`} title={`Room revenue tonight: ${fmtQar(ledger?.roomRevenueToday)}`}>
          <strong className="xo-kpi-value">
            <CountUp value={ledger?.revenueMtd ?? null} format={scaled(ledger?.revenueMtd, { prefix: "QAR ", compactFrom: 1e6 })} />
          </strong>
        </Kpi>
        <Kpi label="AI value today" icon={Sparkles} color="var(--gold)" className="is-gold" sub={aiSub} title={aiTitle} action={<HowCalculated iconOnly />}>
          <strong className="xo-kpi-value">
            <CountUp value={aiToday} format={scaled(aiToday, { prefix: "QAR ", compactFrom: 1e6 })} />
          </strong>
        </Kpi>
      </div>
    </section>
  );
}

function ServiceTile({ tile, onNavigate }) {
  return (
    <button type="button" className="xo-tile" style={{ "--c": GLYPH_COLOR[tile.kind] }} onClick={() => onNavigate(...tile.go)} title={`${tile.vendor} ${tile.name}: ${tile.meaning}${tile.models ? ` (${tile.models})` : ""}. Opens ${tile.goLabel}.`}>
      <span className="xo-tile-head">
        <Glyph kind={tile.kind} />
        <span className="xo-tile-name">
          <span className="xo-tile-vendor">
            {tile.vendor}
            <StatusDot state={tile.state} />
          </span>
          <strong>{tile.name}</strong>
        </span>
      </span>
      <span className="xo-tile-value">
        <CountUp value={tile.value} format={tile.format ?? fmtInt} />
        <small>{tile.unit}</small>
      </span>
      <span className="xo-tile-meaning">{tile.meaning}</span>
      <span className="xo-tile-detail">{tile.detail}</span>
      {tile.visual ?? <Spark points={tile.spark} color={GLYPH_COLOR[tile.kind]} height={20} zero={tile.zero !== false} />}
    </button>
  );
}

export function CloudStrip({ tiles, totals, onNavigate }) {
  return (
    <section className="xo-cloud" aria-label="Microsoft Cloud, live">
      <header className="xo-section-head">
        <MsLogo />
        <h3>Microsoft Cloud, live</h3>
        <span className="xo-section-sub">the cloud services the agents work with, measured live</span>
        <span className="xo-section-right">
          {totals && (
            <span className={`xo-health${totals.down?.length ? " is-bad" : totals.degraded?.length ? " is-warn" : ""}`}>
              <i aria-hidden="true" />
              {totals.healthy}/{totals.integrations} integrations healthy · {fmtInt(totals.callsToday)} calls today
            </span>
          )}
          <button type="button" className="xo-link" onClick={() => onNavigate("platform", "estate")}>
            Live architecture <ArrowRight size={13} aria-hidden="true" />
          </button>
        </span>
      </header>
      <div className="xo-tiles">
        {tiles.map((tile) => (
          <ServiceTile key={tile.kind} tile={tile} onNavigate={onNavigate} />
        ))}
      </div>
    </section>
  );
}

function FleetBar({ summary }) {
  if (!summary) return <span className="xo-fleetbar is-empty" />;
  const ok = Math.max(0, summary.assets - summary.watch - summary.alert);
  return (
    <span className="xo-fleetbar" title={`${ok} healthy · ${summary.watch} to watch · ${summary.alert} alert`}>
      <i className="is-ok" style={{ flexGrow: ok }} />
      <i className="is-watch" style={{ flexGrow: summary.watch }} />
      <i className="is-alert" style={{ flexGrow: summary.alert }} />
    </span>
  );
}

export function ChartCard({ title, meta, badge, legend, children, extra, className = "" }) {
  return (
    <section className={`xo-card xo-chart-card ${className}`} aria-label={title}>
      <header className="xo-card-head">
        <h3>{title}</h3>
        {meta && <span className="xo-card-meta">{meta}</span>}
        {badge}
      </header>
      {children}
      {legend && <div className="xo-legend">{legend}</div>}
      {extra}
    </section>
  );
}

function FabricCard({ history }) {
  const [showKql, setShowKql] = useState(false);
  const fromFabric = history?.source === "fabric";
  return (
    <ChartCard
      title="Last 30 days"
      meta={history ? `${dateLabel(history.from, false)} – ${dateLabel(history.to, false)}` : null}
      className="is-fabric"
      badge={
        <span className="xo-card-tools">
          <span className={`xo-badge${fromFabric ? " is-fabric" : ""}`} title={history?.note}>
            <Glyph kind="fabric" size={14} />
            {history ? history.label : "Microsoft Fabric"}
            {history?.stale ? " · cached" : ""}
          </span>
          <button type="button" className="xo-kql-btn" aria-expanded={showKql} onClick={() => setShowKql((v) => !v)} title="Show the query behind this chart" disabled={!history}>
            <Code size={13} aria-hidden="true" /> Query
          </button>
        </span>
      }
      legend={
        <>
          <span>
            <i className="is-bar" /> Room revenue (QAR)
          </span>
          <span>
            <i className="is-gold" /> Occupancy
          </span>
          {history?.averages && (
            <span className="xo-legend-note">
              30-day avg {fmtPct(history.averages.occupancyPct)} · ADR {fmtQar(history.averages.adrQar)}
            </span>
          )}
        </>
      }
      extra={
        showKql &&
        history && (
          <div className="xo-kql" role="dialog" aria-label="The query behind this chart">
            <header>
              <Glyph kind="fabric" size={14} />
              <strong>{fromFabric ? "The query behind this chart · read from Microsoft Fabric" : "Runs on Microsoft Fabric when it is reachable"}</strong>
              <button type="button" className="xo-x" onClick={() => setShowKql(false)} aria-label="Close the query">
                <X size={14} />
              </button>
            </header>
            <pre>
              <code>{history.kql}</code>
            </pre>
            <footer>
              <span>{fromFabric ? `${history.days.length} days · answered in ${history.queryMs ?? "–"} ms · kept 5 min` : history.note}</span>
              {history.links?.dashboard && (
                <a href={history.links.dashboard} target="_blank" rel="noreferrer">
                  Live dashboard <ArrowUpRight size={12} aria-hidden="true" />
                </a>
              )}
            </footer>
          </div>
        )
      }
    >
      <HistoryChart days={history?.days} />
    </ChartCard>
  );
}

function VipArrivals({ ledger, onNavigate }) {
  const rows = [...(ledger?.vipArrivals ?? [])].sort((a, b) => (TIER_ORDER[a.tier] ?? 9) - (TIER_ORDER[b.tier] ?? 9) || a.eta.localeCompare(b.eta));
  const shown = rows.slice(0, 5);
  return (
    <section className="xo-card xo-list-card" aria-label="VIP arrivals today">
      <header className="xo-card-head">
        <Crown size={15} aria-hidden="true" className="xo-head-icon" />
        <h3>VIP arrivals today</h3>
        <span className="xo-card-meta">
          {rows.filter((r) => r.tier === "Platinum").length} Platinum · {rows.filter((r) => r.tier === "Gold").length} Gold
        </span>
      </header>
      <ol className="xo-rows">
        {shown.map((r) => (
          <li key={r.id} className="xo-row" title={`${r.name} · ${r.nationality}${r.company ? ` · ${r.company}` : ""} · ${r.roomType} · ${plural(r.nights, "night")}`}>
            <span className={`tier tier-${r.tier.toLowerCase()}`}>{r.tier}</span>
            <span className="xo-row-main is-line">
              <strong>{r.name}</strong>
              <small>{r.company ?? r.nationality}</small>
            </span>
            <span className="xo-row-time">{r.eta}</span>
            <span className={`xo-row-state ${VIP_STATE[r.status] ?? ""}`}>{vipState(r)}</span>
          </li>
        ))}
        {!rows.length && <li className="xo-empty">No Gold or Platinum arrivals today.</li>}
      </ol>
      {rows.length > shown.length && (
        <button type="button" className="xo-link xo-card-foot" onClick={() => onNavigate("guests", "reservations")}>
          {rows.length - shown.length} more in Reservations <ArrowRight size={13} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

export function AgentMissions({ work, total, onOpenWorkflow, onNavigate }) {
  return (
    <section className="xo-card xo-list-card" aria-label="Missions today by agent">
      <header className="xo-card-head">
        <Workflow size={15} aria-hidden="true" className="xo-head-icon" />
        <h3>Missions today</h3>
        <span className="xo-card-meta">
          {total.count} missions · {total.done} completed
        </span>
        <button type="button" className="xo-link" onClick={() => onNavigate("operations")}>
          Operations <ArrowRight size={13} aria-hidden="true" />
        </button>
      </header>
      <ol className="xo-rows is-agents">
        {work.map((w) => (
          <li key={w.agent.key}>
            <button type="button" className="xo-row xo-agent-row" disabled={!w.latest} onClick={() => w.latest && onOpenWorkflow(w.latest.id)} title={w.latest ? `Latest: ${w.latest.title || w.latest.label} · ${w.latest.statusText}` : `${w.agent.name} has no mission today`}>
              <span className={`xo-face is-small${w.busy ? " is-busy" : ""}`}>
                <Avatar look={agentLook(w.agent)} />
              </span>
              <span className="xo-row-main is-line">
                <strong>{w.agent.name}</strong>
                <small>{w.latest ? w.latest.title || w.latest.label : w.agent.department}</small>
              </span>
              <span className="xo-stack" aria-hidden="true">
                <i className="is-done" style={{ flexGrow: w.done }} />
                <i className="is-running" style={{ flexGrow: w.running }} />
                <i className="is-attention" style={{ flexGrow: w.attention }} />
              </span>
              <span className="xo-row-count">{w.total ? `${w.done}/${w.total}` : w.onCall ? "On a call" : "Ready"}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Autonomy({ data, onNavigate }) {
  const signals = data?.signals ?? [];
  const summary = data?.summary;
  const on = Boolean(data?.policy?.enabled);
  // The value breakdown's share of warnings counted as breakdowns avoided (Admin › AI value & ROI: 1 in every … warnings).
  const oneIn = useSetting("value.ledger")?.breakdownOneIn ?? 2;
  const counted = oneIn <= 1 ? "every warning" : Number.isInteger(oneIn) ? `1 in ${oneIn} warnings` : `${Math.round(100 / oneIn)}% of warnings`;
  const waiting = signals.filter((s) => s.decision?.status === "waiting_approval");
  const wouldAsk = signals.filter((s) => s.decision?.mode === "shadow" && s.decision?.would === "approval");
  const [list, kind] = waiting.length ? [waiting, "Needs approval"] : wouldAsk.length ? [wouldAsk, "Would ask approval"] : [signals.filter((s) => !s.mission), "Open signal"];
  const shown = [...list].sort((a, b) => (b.valueQar ?? 0) - (a.valueQar ?? 0)).slice(0, 3);
  return (
    <section className="xo-card xo-list-card" aria-label="Autonomous operations">
      <header className="xo-card-head">
        <ShieldCheck size={15} aria-hidden="true" className="xo-head-icon" />
        <h3>Autonomous operations</h3>
        <span className={`xo-pill${on ? " is-on" : ""}`}>{on ? "Policy on" : "Shadow mode"}</span>
      </header>
      <div className="xo-chips">
        <span>
          <b>{fmtInt(summary?.signals)}</b> signals
        </span>
        <span>
          <b>{fmtInt(summary?.actedToday)}</b> acted on today
        </span>
        <span className={summary?.waitingApproval ? "is-warn" : ""}>
          <b>{fmtInt(summary?.waitingApproval)}</b> awaiting approval
        </span>
      </div>
      <ol className="xo-rows">
        {shown.map((s) => (
          <li key={s.id} className="xo-row xo-signal">
            <span className={`xo-sev is-${s.severity ?? "low"}`} aria-label={`${s.severity} severity`} />
            <span className="xo-row-main" title={s.recommendation}>
              <strong>{s.title}</strong>
              <small>
                {kind} · {s.category} · {Math.round((s.confidence ?? 0) * 100)}% confident
              </small>
            </span>
            <span className="xo-row-value" title={s.valueQar ? `At stake if it is not acted on: the AI's estimate (the value breakdown counts ${counted} as breakdowns avoided)` : undefined}>
              {s.valueQar ? qarShort(s.valueQar) : "—"}
              {s.valueQar ? <small>at stake</small> : null}
            </span>
          </li>
        ))}
        {data && !shown.length && <li className="xo-empty">No open signals: the hotel is running to plan.</li>}
        {!data && <li className="xo-empty">Reading the agents' signals…</li>}
      </ol>
      <button type="button" className="xo-link xo-card-foot" onClick={() => onNavigate("platform", "ops")}>
        Review in Autonomous operations <ArrowRight size={13} aria-hidden="true" />
      </button>
    </section>
  );
}

export function DynamicsFeed({ events, org, enabled, onNavigate, empty = null, title = "Dynamics 365 · live" }) {
  return (
    <section className="xo-card xo-list-card" aria-label="Dynamics 365 activity">
      <header className="xo-card-head">
        <Glyph kind="d365" size={15} />
        <h3>{title}</h3>
        {org?.links?.app && (
          <a className="xo-link" href={org.links.app} target="_blank" rel="noreferrer">
            Open app <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        )}
      </header>
      <ol className="xo-rows">
        {events.slice(0, 5).map((e) => {
          const Icon = EVENT_ICON[e.kind] ?? Sparkles;
          return (
            <li key={`${e.at}-${e.text}`} className="xo-row xo-event">
              <Icon size={13} aria-hidden="true" />
              <span className="xo-row-main" title={e.text}>
                <span>{e.text}</span>
              </span>
              <span className="xo-row-time">{timeAgo(e.at)}</span>
              {e.url ? (
                <a className="xo-open" href={e.url} target="_blank" rel="noreferrer" aria-label="Open in Dynamics 365">
                  <ArrowUpRight size={13} />
                </a>
              ) : (
                <span className="xo-open" />
              )}
            </li>
          );
        })}
        {!events.length && <li className="xo-empty">{empty ?? (enabled ? "The agents' next booking, case or conversation appears here the moment it reaches Dynamics 365." : "Dynamics 365 is not connected (Admin › Integrations).")}</li>}
      </ol>
      <button type="button" className="xo-link xo-card-foot" onClick={() => onNavigate("guests", "activity")}>
        CRM timeline <ArrowRight size={13} aria-hidden="true" />
      </button>
    </section>
  );
}

export function CaseColumn({ icon: Icon, title, rows, tone }) {
  return (
    <div className={`xo-case-col is-${tone}`}>
      <h4>
        <Icon size={14} aria-hidden="true" /> {title}
      </h4>
      <ul>
        {rows.filter(Boolean).map(([lead, text]) => (
          <li key={lead}>
            <b>{lead}</b> {text}
          </li>
        ))}
      </ul>
    </div>
  );
}

function BusinessCase({ c, onNavigate }) {
  const settings = useConsoleSettings();
  return (
    <section className="xo-case" aria-label="The business case">
      <CaseColumn
        icon={Users}
        title="Who it serves"
        tone="navy"
        rows={[
          ["General manager:", `the day at a glance, ${fmtPct(c.occupancy)} full, ${qarShort(c.revenueMtd)} this month.`],
          ["Front office:", `${fmtInt(c.arrivals)} arrivals, ${fmtInt(c.departures)} departures, ${c.waitlist} waitlisted today.`],
          ["Guest relations:", c.crm ? `${fmtInt(c.crm.openCases)} open cases, ${fmtInt(c.crm.guestRelationsQueue)} waiting for a person.` : "every conversation summarised, hand-offs to a person."],
          ["Engineering:", c.fleet ? `${fmtInt(c.fleet.sensors)} sensors on ${fmtInt(c.fleet.assets)} assets, watched by AI.` : "every plant asset watched by AI."],
          ["Guests:", "24/7 on phone, WhatsApp, SMS and the lobby avatar."],
        ]}
      />
      <CaseColumn
        icon={TriangleAlert}
        title="The pain"
        tone="rose"
        rows={[
          [`${fmtInt(c.arrivals + c.departures)} arrivals and departures:`, "calls, confirmations, follow-ups by hand."],
          c.conversationsPerDay ? [`~${fmtInt(c.conversationsPerDay)} conversations a day`, "answered one by one, in two languages."] : null,
          [`${c.late} late, ${plural(c.noShows, "no-show")}, ${c.waitlist} waitlisted:`, "found late, rooms unsold, fees lost."],
          c.fleet ? [`${fmtInt(c.fleet.watch + c.fleet.alert)} assets trending to failure:`, "found by guests, not engineers."] : null,
          c.crm?.pipelineValueQar ? [`${qarShort(c.crm.pipelineValueQar)} of upsells open:`, "lost when nobody follows up."] : ["Upsells missed", "when nobody follows up."],
        ]}
      />
      <CaseColumn
        icon={Target}
        title="Success, measured"
        tone="green"
        rows={[
          ["Response:", `instant, 24/7${c.medianMinutes != null ? ` · missions closed in a median ${Math.round(c.medianMinutes)} min` : ` · ${fmtInt(c.talks)} conversations today`}.`],
          ["Revenue:", `${qarShort(c.revenueToday)} today, ${qarShort(c.revenue90)} in ${c.days} days (made + protected).`],
          ["Staff time:", `${c.staffHoursToday.toFixed(1)} h returned today${c.staffHours90 != null ? `, ${fmtInt(c.staffHours90)} h in ${c.days} days` : ""}.`],
          c.crm?.aiOpportunitiesWon != null ? ["Upsells won by AI:", `${fmtInt(c.crm.aiOpportunitiesWon)} worth ${qarShort(c.crm.aiWonValueQar)} in Dynamics 365.`] : ["Upsells by AI:", `${qarShort(c.upsellToday)} sold by the agents today.`],
          ["Failures avoided:", `${qarShort(c.avoided90)} in ${c.days} days${c.fleet ? `; ${fmtInt(c.fleet.predictedFailures14d)} predicted now` : ""}.`],
        ]}
      />
      <div className="xo-case-col is-impact">
        <h4>
          <TrendingUp size={14} aria-hidden="true" /> Impact
        </h4>
        <strong className="xo-impact-value">
          <CountUp value={c.perYear} format={scaled(c.perYear, { prefix: "QAR ", compactFrom: 1e6 })} />
          <small>a year, {c.yearBasis}</small>
        </strong>
        <HowCalculated label="How calculated, line by line" className="xo-how" />
        <ValueSource inputs={c.inputs} />
        <p>
          <b>~{fmtInt(c.eventsPerDay)} times a day</b>: {fmtInt(c.arrivals + c.departures)} arrivals and departures, ~{fmtInt(c.conversationsPerDay)} conversations, ~{fmtInt(c.missionsPerDay)} missions.
        </p>
        {industryChangesOn(settings) && (
          <button type="button" className="xo-reuse" onClick={() => onNavigate("platform", "industry")}>
            <Factory size={14} aria-hidden="true" />
            <span>
              <b>Reusable:</b> industry packs for banking, retail and healthcare
            </span>
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * Hotel today's executive overview: the hotel's day in numbers, every Microsoft service the agents use with its live
 * contribution, the AI at work, the value it creates and the business case, from the app's own live data, Dynamics 365
 * and Microsoft Fabric. `sections` are the ones Admin → Home page shows, in order.
 */
export default function ExecutiveOverview({ hotel, team, config, sections, guests = [], workflows = [], conversations = [], emails = [], whatsapp, sms, dynamics, calls, onNavigate, onOpenWorkflow }) {
  const dynamicsEnabled = Boolean(config.dynamics?.enabled);
  const estate = usePolled(api.estateLive, 20_000);
  const value = useValueLedger();
  const autonomy = usePolled(api.autonomy, 30_000);
  // The server caches Dataverse (30 s) and Fabric (5 min) answers, so every console shares the same reads.
  const crm = usePolled(dynamicsEnabled ? api.crmOverview : null, 30_000);
  const fleet = usePolled(api.fleet, 30_000);
  const history = usePolled(api.fabricExecutive, 30_000);
  const designer = usePolled(api.designer, 30_000);
  const timeZone = config.timeZone || "Asia/Qatar";
  const dayFormat = useMemo(() => new Intl.DateTimeFormat("en-CA", { timeZone }), [timeZone]);
  const today = hotel?.date;
  const liveList = calls?.live ?? [];

  const activity = useMemo(() => {
    const isToday = (iso) => Boolean(iso) && dayFormat.format(new Date(iso)) === today;
    const talks = conversations.filter((c) => isToday(c.startedAt));
    const sent = emails.filter((e) => e.status === "sent" && isToday(e.sentAt ?? e.createdAt));
    const missions = workflows.filter((w) => isToday(w.createdAt));
    const closed = missions.filter((w) => w.status === "completed").map((w) => (Date.parse(w.updatedAt) - Date.parse(w.createdAt)) / 60_000);
    return {
      talks: talks.length,
      calls: talks.filter((c) => CALL_CHANNELS.has(c.channel)).length,
      whatsapp: (whatsapp?.messages ?? []).filter((m) => isToday(m.createdAt)).length,
      sms: (sms?.messages ?? []).filter((m) => isToday(m.createdAt)).length,
      emails: sent.length,
      acsEmails: sent.filter((e) => e.transport !== "exchange").length,
      exchangeEmails: sent.filter((e) => e.transport === "exchange").length,
      missions,
      medianMinutes: median(closed.filter((m) => m >= 0)),
    };
  }, [conversations, emails, workflows, whatsapp, sms, dayFormat, today]);

  const work = useMemo(
    () =>
      team.agents.map((agent) => {
        const mine = activity.missions.filter((w) => w.lead === agent.key);
        const onCall = liveList.some((c) => c.agentKey === agent.key);
        const running = mine.filter((w) => !FINAL.has(w.status));
        return {
          agent,
          total: mine.length,
          done: mine.filter((w) => w.status === "completed").length,
          running: running.filter((w) => !ATTENTION.has(w.status)).length,
          attention: mine.filter((w) => ATTENTION.has(w.status)).length,
          onCall,
          busy: onCall || running.length > 0,
          latest: mine[0] ?? null,
        };
      }),
    [team, activity, liveList],
  );

  if (!hotel) return <section className="panel empty-state">Loading the executive overview…</section>;

  const e = estate.data;
  const nodes = e?.nodes ?? null;
  const totals = e?.totals ?? null;
  const stateOf = (ids) => {
    if (!nodes) return "loading";
    const states = ids.map((id) => nodes[id]?.state).filter(Boolean);
    return states.length ? states.reduce((w, s) => ((RANK[s] ?? 0) > (RANK[w] ?? 0) ? s : w)) : "off";
  };
  const seriesOf = (ids) => {
    const lists = ids.map((id) => nodes?.[id]?.series).filter(Boolean);
    return lists.length ? lists[0].map((_, i) => lists.reduce((sum, list) => sum + (list[i] ?? 0), 0)) : null;
  };
  const hour = dohaHour();
  const tokensByHour = totals?.tokensByHour ?? null;
  const counts = crm.data?.connected ? crm.data.counts : null;
  const fleetSummary = fleet.data?.summary ?? null;
  const hist = history.data;
  const designerData = designer.data;
  const exchangeReady = nodes?.m365?.state === "ok" || activity.exchangeEmails > 0;
  const mailbox = config.email?.mailbox ?? null;

  const tiles = [
    {
      kind: "acs",
      vendor: "Azure",
      name: "Communication Services",
      state: stateOf(["acs-calls", "acs-messaging", "acs-email"]),
      value: activity.calls + activity.whatsapp + activity.sms + activity.acsEmails,
      unit: "interactions today",
      meaning: "Calls, SMS, WhatsApp and email",
      detail: `${fmtInt(activity.calls)} calls · ${fmtInt(activity.whatsapp)} WhatsApp · ${fmtInt(activity.sms)} SMS · ${fmtInt(activity.acsEmails)} email`,
      spark: seriesOf(["acs-calls", "acs-messaging", "acs-email"]),
      go: ["conversations"],
      goLabel: "Conversations",
    },
    {
      kind: "foundry",
      vendor: "Microsoft",
      name: "Foundry",
      state: stateOf(["voicelive", "openai", "embeddings", "docintel"]),
      value: totals?.tokensToday ?? null,
      format: scaled(totals?.tokensToday),
      unit: "AI tokens today",
      meaning: "AI voices, chat and documents",
      detail: `${fmtInt(totals?.conversationsToday)} conversations · ${fmtInt(statNumber(nodes?.voicelive, "Sessions open"))} live now`,
      spark: tokensByHour ? tokensByHour.slice(0, hour + 1) : null,
      go: ["platform", "estate"],
      goLabel: "Live architecture",
    },
    {
      kind: "d365",
      vendor: "Microsoft",
      name: "Dynamics 365",
      // A live read of Dataverse proves the connection even before the estate has timed a call to it.
      state: !dynamicsEnabled ? "off" : counts && ["off", "idle", "loading"].includes(stateOf(["d365-service", "d365-sales", "d365-cc"])) ? "ok" : stateOf(["d365-service", "d365-sales", "d365-cc"]),
      value: counts?.bookings ?? null,
      unit: "bookings",
      meaning: "Customer Service & Sales",
      detail: counts ? `${fmtInt(counts.contacts)} contacts · ${fmtInt(counts.openCases)} cases open` : dynamicsEnabled ? (crm.error ?? "Reading Dynamics 365…") : "Not connected: the app keeps its own records",
      spark: seriesOf(["d365-service", "d365-sales", "d365-cc"]),
      go: ["guests", "overview"],
      goLabel: "CRM",
    },
    {
      kind: "fabric",
      vendor: "Microsoft",
      name: "Fabric",
      state: nodes ? (nodes.fabric?.state ?? "off") : "loading",
      value: config.fabric?.enabled ? (totals?.fabricRows ?? null) : null,
      format: scaled(totals?.fabricRows),
      unit: "events recorded live",
      meaning: "The hotel's real-time history",
      detail: `${totals?.fabricPerMinute != null ? `${fmtInt(totals.fabricPerMinute)} events a minute` : config.fabric?.enabled ? "streaming" : "not configured"} · 30-day trends`,
      spark: hist?.days?.map((d) => d.aiConversations) ?? null,
      zero: false,
      go: ["platform", "cloud"],
      goLabel: "Microsoft Cloud",
    },
    {
      kind: "m365",
      vendor: "Microsoft",
      name: "365 · Exchange",
      state: stateOf(["m365"]),
      value: activity.emails,
      unit: "agent emails sent today",
      meaning: "The agents' own mailbox",
      models: mailbox,
      detail: exchangeReady ? `${fmtInt(activity.exchangeEmails)} from the hotel's mailbox · ${fmtInt(activity.acsEmails)} from the backup sender` : "The backup sender delivers until the hotel's mailbox is connected",
      spark: seriesOf(["m365", "acs-email"]),
      go: ["mail", "email"],
      goLabel: "Messages",
    },
    {
      kind: "search",
      vendor: "Azure",
      name: "AI Search",
      state: stateOf(["search"]),
      value: statNumber(nodes?.search, "Queries today"),
      unit: "knowledge searches today",
      meaning: "Answers from the hotel's own information",
      detail: `Policies, services, FAQs · answers in ${statText(nodes?.search, "Latency p95") ?? "—"}`,
      spark: seriesOf(["search", "embeddings"]),
      go: ["platform", "estate"],
      goLabel: "Live architecture",
    },
    {
      kind: "iot",
      vendor: "IoT & AI",
      name: "Predictive maintenance",
      state: fleet.data ? "ok" : fleet.error ? "down" : "loading",
      value: fleetSummary?.sensors ?? null,
      unit: "sensors trended by AI",
      meaning: `${fmtInt(fleetSummary?.assets)} assets · health ${fmtInt(fleetSummary?.health)}/100`,
      detail: fleetSummary ? `${fmtInt(fleetSummary.watch + fleetSummary.alert)} at risk · ${fmtInt(fleetSummary.predictedFailures14d)} failures predicted in 14 days` : "Reading the fleet…",
      visual: <FleetBar summary={fleetSummary} />,
      go: ["platform", "ops"],
      goLabel: "Autonomous operations",
    },
    {
      kind: "sql",
      vendor: "Azure",
      name: "SQL Database",
      state: stateOf(["sql"]),
      value: designerData?.scenarios?.length ?? null,
      unit: "designed processes",
      meaning: "Processes, agents, people",
      detail: designerData ? `${fmtInt(designerData.agents?.length)} agents · ${fmtInt(designerData.contacts?.length)} people · ${fmtInt(designerData.runs?.length)} runs` : "Reading the Designer…",
      spark: seriesOf(["sql"]),
      go: ["designer"],
      goLabel: "Designer",
    },
  ];

  const ledger = hotel.ledger ?? null;
  const v = value.data;
  const byCategory = v?.today?.byCategory ?? {};
  const totals90 = Object.fromEntries((v?.last90?.categories ?? []).map((x) => [x.key, x.subtotal]));
  const arrivals = (ledger?.arrivalsToday ?? 0) + hotel.arrivals.length;
  const departures = (ledger?.departuresToday ?? 0) + hotel.departures.length;
  const conversationsPerDay = hist?.averages?.aiConversations ?? null;
  const missionsPerDay = hist?.averages?.aiMissions ?? null;
  const businessCase = {
    occupancy: hotel.tonight.occupancy,
    revenueMtd: ledger?.revenueMtd ?? null,
    arrivals,
    departures,
    waitlist: hotel.waitlist.filter((w) => !["booked", "declined"].includes(w.status)).length,
    late: hotel.kpis.late,
    noShows: hotel.kpis.noShows,
    crm: counts,
    fleet: fleetSummary,
    talks: activity.talks,
    medianMinutes: activity.medianMinutes,
    conversationsPerDay,
    missionsPerDay,
    revenueToday: (byCategory.revenue ?? 0) + (byCategory.protected ?? 0),
    revenue90: (totals90.revenue ?? 0) + (totals90.protected ?? 0),
    upsellToday: byCategory.revenue ?? 0,
    staffHoursToday: (byCategory.staff ?? 0) / (v?.rates?.staffRatePerHour || 60),
    staffHours90: v ? v.last90.counts.staffMinutes / 60 : null,
    avoided90: totals90.avoided ?? 0,
    perYear: v?.runRate?.perYear ?? null,
    days: v?.period?.days ?? 90,
    yearBasis: yearBasis(v),
    inputs: v?.inputs ?? null,
    eventsPerDay: arrivals + departures + (conversationsPerDay ?? 0) + (missionsPerDay ?? 0),
  };
  const missionTotals = { count: activity.missions.length, done: activity.missions.filter((w) => w.status === "completed").length };
  const busy = new Set(work.filter((w) => w.busy).map((w) => w.agent.key));
  const running = workflows.filter((w) => !FINAL.has(w.status) && w.status !== "waiting_handoff").length;
  const events = dynamics?.events?.length ? dynamics.events : (crm.data?.recent ?? []);

  const part = {
    hero: () => <Hero key="hero" hotel={hotel} config={config} team={team} guests={guests} value={v} agentsBusy={busy} liveCalls={liveList.length} running={running} />,
    cloud: () => <CloudStrip key="cloud" tiles={tiles} totals={totals} onNavigate={onNavigate} />,
    forecast: () => (
      <ChartCard
        key="forecast"
        title="Occupancy & ADR · next 30 nights"
        meta="reservation ledger"
        legend={
          <>
            <span>
              <i className="is-area" /> Occupancy
            </span>
            <span>
              <i className="is-gold" /> ADR (QAR)
            </span>
            <span>
              <i className="is-demo" /> Demo day
            </span>
            <span>
              <i className="is-weekend" /> Weekend
            </span>
          </>
        }
      >
        <ForecastChart forecast={ledger?.forecast} demoDay={DEMO_DAY} />
      </ChartCard>
    ),
    history: () => <FabricCard key="history" history={hist} />,
    mix: () => (
      <ChartCard key="mix" title="Guest mix" meta="channels · next 30 nights">
        <MixChart channels={ledger?.byChannel} nationalities={ledger?.byNationality} />
      </ChartCard>
    ),
    tokens: () => (
      <ChartCard
        key="tokens"
        title="AI at work · tokens by hour"
        meta={totals ? `${scaled(totals.tokensToday)(totals.tokensToday)} today` : null}
        legend={
          <>
            <span>
              <i className="is-violet" /> AI voice & chat
            </span>
            <span>
              <i className="is-gold" /> This hour
            </span>
            <span className="xo-legend-note">{totals ? `${fmtInt(totals.callsToday)} calls · ${fmtInt(totals.errorsToday)} errors` : ""}</span>
          </>
        }
      >
        <TokensChart byHour={tokensByHour} hour={hour} />
      </ChartCard>
    ),
    vip: () => <VipArrivals key="vip" ledger={ledger} onNavigate={onNavigate} />,
    missions: () => <AgentMissions key="missions" work={work} total={missionTotals} onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} />,
    autonomy: () => <Autonomy key="autonomy" data={autonomy.data} onNavigate={onNavigate} />,
    dynamics: () => <DynamicsFeed key="dynamics" events={events} org={crm.data?.org ?? null} enabled={dynamicsEnabled} onNavigate={onNavigate} />,
    case: () => <BusinessCase key="case" c={businessCase} onNavigate={onNavigate} />,
    ask: () => <AssistantSection key="ask" guest={starterGuest(guests)} />,
  };

  // Sections as chosen in Admin → Home page; neighbouring cards of one kind share a row.
  return (
    <div className="xo">
      {overviewRows(sections).map((row) =>
        row.kind === "band" ? (
          part[row.items[0].id]()
        ) : (
          <div key={`row-${row.items[0].id}`} className={row.kind === "chart" ? "xo-charts" : "xo-ops"} data-n={row.items.length} style={{ "--cols": rowColumns(row) }}>
            {row.items.map((s) => part[s.id]())}
          </div>
        ),
      )}
    </div>
  );
}
