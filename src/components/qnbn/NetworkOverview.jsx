import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, AlertTriangle, ArrowRight, ArrowUp, Building2, Cable, Check, ClipboardList, Factory, Gauge, Handshake, Layers, LoaderCircle, MessageCircleQuestion, PackageCheck, Radio, Sparkles, Target, Timer, TrendingUp, TriangleAlert, Users, Wallet } from "lucide-react";
import { api } from "../../api.js";
import { useBranding, watermark } from "../../branding.jsx";
import Avatar, { agentLook } from "../Avatar.jsx";
import { agentLine } from "../agentIdentity.js";
import { ASK_SHORTCUT } from "../assistant/Assistant.jsx";
import { assistant, useAssistant, useAssistantStatus } from "../assistant/assistantStore.js";
import { workforceApi } from "../noc/workforce/workforceApi.js";
import { useWorkforceLive } from "../noc/workforce/workforceKit.jsx";
import WorkforceToday from "../noc/workforce/WorkforceToday.jsx";
import { VIEWS } from "../shell/nav.js";
import { industryChangesOn, useConsoleSettings } from "../shell/consoleSettings.js";
import { FINAL } from "../team.js";
import HowCalculated from "../value/HowCalculated.jsx";
import { useValueLedger, yearBasis } from "../value/valueLedger.js";
import ValueSource from "../value/ValueSource.jsx";
import { AgentMissions, Autonomy, CaseColumn, ChartCard, median } from "../dashboard/ExecutiveOverview.jsx";
import HeroLight, { MotionToggle } from "../dashboard/HeroLight.jsx";
import { CountUp, fmtInt, Meter, qarShort, Ring, scaled, Spark, usePolled, useSize } from "../dashboard/overviewKit.jsx";
import { FibreHealthChart, NetDaysChart, PRIORITY_COLOR, RevenueChart, SplitDonut, StageFlow } from "./networkCharts.jsx";
import { ago, dateTime, num, PRIORITY_TONE, SlaMeter, STAGE_ORDER, useNow } from "./qnbnKit.jsx";
import { castOf, chartStories, dayLine, findAgent, int, nameOf, onShift, plural, qar, tileStories } from "./overviewWords.js";
import "../dashboard/dashboard.css";
import "./qnbn.css";
import "./networkOverview.css";
import "./overview-v6.css";

// Loaders kept stable for usePolled; the server caches the reads, so every console shares them.
const loadRevenue = () => api.qnbnRevenue({ months: 12 });
const loadOrders = () => api.qnbnOrders({ status: "open" });
const loadTickets = () => api.qnbnTickets({ status: "open" });
const ATTENTION = new Set(["awaiting_approval", "needs_attention", "failed"]);
const CAUSE_COLOR = { excavation: "#e11d48", civil: "#f97316", splice: "#8b5cf6", water: "#06b6d4", rodent: "#f5b301", power: "#ec4899", odf: "#2563eb", customer: "#94a3b8", planned: "#14b8a6" };
const CLIENT_COLORS = ["#2563eb", "#4f46e5", "#7c3aed", "#0891b2", "#0d9488", "#16a34a"];
const WIDE = "minmax(0, 1.25fr) minmax(0, 1fr)";
const EVEN = "minmax(0, 1fr) minmax(0, 1fr)";
const pctOf = (v, digits = 1) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(digits)}%`);
const dohaDate = () => new Date().toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" });
const dohaClock = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" });
// QNBN's specialists' studio portraits (public/agents), for a face the team does not list.
const SPECIALIST_FACES = new Set(["x_aya", "x_basel", "x_lina", "x_ziad", "x_rania"]);
const faceOf = (agent) => agentLook(agent.portrait || !SPECIALIST_FACES.has(agent.key) ? agent : { ...agent, portrait: `/agents/${agent.key.slice(2)}.webp` });
const roleOf = (agent) => String(agent.role || agent.title || "").replace(/\s+agent$/i, "");
// Questions an executive asks, each answered from QNBN's own records (every answer names its sources).
const QUESTIONS = ["What did the AI agents do today, and what value did they create?", "Which open trouble tickets are closest to breaching their SLA?", "Which clients hit by this quarter's major incidents have orders at risk?", "Which clients have overdue invoices, and how much is overdue?", "What service credits apply when a repair is late?"];

/** The AI workforce's day: read now, every 30 s while the page shows, and soon after a mission changes. */
function useWorkforceDay() {
  const [state, setState] = useState({ data: null, error: null });
  const alive = useRef(true);
  const busy = useRef(false);
  const load = useCallback(() => {
    if (busy.current || document.hidden) return;
    busy.current = true;
    workforceApi
      .today()
      .then(
        (data) => alive.current && setState({ data, error: null }),
        (error) => alive.current && setState((s) => ({ ...s, error: error.message })),
      )
      .finally(() => {
        busy.current = false;
      });
  }, []);
  useEffect(() => {
    alive.current = true;
    load();
    const timer = setInterval(load, 30_000);
    const onVisible = () => !document.hidden && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive.current = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);
  useWorkforceLive(load, () => true, 1500);
  return state;
}

/** A few agents' faces, overlapping, each named on hover. */
function Faces({ agents, team, max = 3, size = "sm" }) {
  const list = (agents ?? []).map((a) => findAgent(team.agents, a)).filter(Boolean).slice(0, max);
  if (!list.length) return null;
  return (
    <span className={`ov6-faces is-${size}`}>
      {list.map((a) => (
        <span key={a.key ?? a.name} className="ov6-face" title={a.name}>
          <Avatar look={faceOf(a)} />
        </span>
      ))}
    </span>
  );
}

/** Who delivered a figure, and what: the agents' faces leading one sentence. */
function By({ story, team }) {
  if (!story?.text) return null;
  return (
    <span className="ov6-by" title={story.text} data-raw>
      <span className="ov6-by-text">
        <Faces agents={story.agents} team={team} />
        {story.text}
      </span>
    </span>
  );
}

/** A headline tile: the figure, its target or detail, and who in the AI workforce delivered it. */
function Tile({ label, icon: Icon, color, sub, title, className = "", action = null, story, team, children }) {
  return (
    <div className={`xo-kpi ov6-tile ${className}`} style={{ "--c": color }} title={title}>
      <span className="xo-kpi-label">
        <Icon size={13} aria-hidden="true" /> <span className="xo-kpi-name">{label}</span>
        {action}
      </span>
      {children}
      {sub && (
        <span className="xo-kpi-sub" title={typeof sub === "string" ? sub : undefined}>
          {sub}
        </span>
      )}
      <By story={story} team={team} />
    </div>
  );
}

/** The network today: who QNBN is, the AI team on shift, and eight figures, each with who delivered it. */
function NetHero({ config, team, o, hist, revenue, value, stories, busy, liveCalls, running }) {
  const branding = useBranding();
  useNow(20_000);
  const byCategory = value?.today?.byCategory ?? {};
  const gross = Object.entries(byCategory).reduce((sum, [key, amount]) => (key === "aicost" ? sum : sum + (amount ?? 0)), 0);
  const net = value?.today?.total ?? null;
  const aiToday = net == null ? null : net > 0 ? net : gross;
  const p = o?.tickets.byPriority ?? {};
  const openFaults = o?.tickets.open ?? 0;
  const r6 = o?.qos.r6;
  const r5 = o?.qos.r5;
  const months = revenue ?? [];
  const lastMonth = months.at(-1);
  return (
    <section className="xo-hero net-hero" aria-label="The network today">
      <HeroLight />
      {watermark(branding) && <img className="xo-hero-mark" src={watermark(branding)} alt="" aria-hidden="true" />}
      <div className="xo-id">
        <span className="xo-eyebrow">
          <span className="net-eyebrow-text">Executive overview</span> <span className="xo-live">live</span>
        </span>
        <h2>{config.hotelName}</h2>
        <span className="xo-id-meta">
          {o ? `${fmtInt(o.services.active)} fibre services · ${o.clients} clients` : "Reading the network…"} · Doha · {dohaDate()}
          <span className="xo-clock" title="Live Doha time">
            {dohaClock()}
            <small>Doha</small>
          </span>
        </span>
        <span className="xo-crew" aria-label="The AI agent team">
          <span className="xo-crew-faces">
            {team.agents.map((a) => (
              <span key={a.key} className={`xo-face${busy.has(a.key) ? " is-busy" : ""}`} title={`${agentLine(a)}${busy.has(a.key) ? " · working now" : ""}`}>
                <Avatar look={faceOf(a)} />
              </span>
            ))}
          </span>
          <span className="xo-crew-text">
            <b>{team.agents.length} AI agents</b> · {running} mission{running === 1 ? "" : "s"} · {liveCalls} call{liveCalls === 1 ? "" : "s"}
          </span>
          <MotionToggle />
        </span>
      </div>
      <div className="xo-kpis net-kpis">
        <Tile label="Availability" icon={Activity} color="#0d9488" sub="30 days · target 99.9%" story={stories.availability} team={team} title={hist?.averages ? `Outage minutes over service minutes, the last 30 days: ${fmtInt(hist.totals.faults)} faults. The target is 99.9%.` : "Outage minutes over service minutes, the last 30 days. The target is 99.9%."}>
          <strong className="xo-kpi-value">
            <CountUp value={o?.availability30 ?? null} format={(v) => `${v.toFixed(3)}%`} />
          </strong>
          <Spark points={hist?.days?.map((d) => d.availabilityPct ?? 100)} color="#0d9488" height={18} label="Daily availability, 30 days" />
        </Tile>
        <Tile label="Fibre services" icon={Cable} color="#2563eb" sub={o ? `${fmtInt(o.services.protected)} on a diverse route` : null} story={stories.services} team={team} title={o ? `${fmtInt(o.services.active)} live services: ${fmtInt(o.services.critical)} critical, ${fmtInt(o.services.protected)} on a diverse route.` : undefined}>
          <strong className="xo-kpi-value">
            <CountUp value={o?.services.active ?? null} />
            <small>live</small>
          </strong>
          <Meter value={o?.services.protected ?? 0} max={o?.services.active ?? 1} color="#2563eb" label="Services with a diverse route" />
        </Tile>
        <Tile label="Open faults" icon={AlertTriangle} color={openFaults && (p.P1 || o?.tickets.overdue) ? "#e11d48" : "#f97316"} sub={o ? `P1 ${p.P1} · P2 ${p.P2} · P3 ${p.P3} · P4 ${p.P4}${o.tickets.overdue ? ` · ${o.tickets.overdue} overdue` : ""}` : null} story={stories.faults} team={team}>
          <strong className="xo-kpi-value">
            <CountUp value={o ? openFaults : null} />
            <small>open</small>
          </strong>
          <span className="net-prio" aria-hidden="true">
            {["P1", "P2", "P3", "P4"].map((k) => (
              <i key={k} style={{ flexGrow: p[k] ?? 0, background: PRIORITY_COLOR[k] }} />
            ))}
          </span>
        </Tile>
        <Tile label="Faults repaired" icon={Timer} color={r6 && r6.value < r6.target ? "#e11d48" : "#16a34a"} className="is-ring" sub={r6 ? `within 24 h · target ${pctOf(r6.target, 0)}` : null} story={stories.repairs} team={team} title={r6 ? `R6: faults repaired within 24 working hours, the last 90 days: ${pctOf(r6.value)} against the CRA's ${pctOf(r6.target, 0)}.` : undefined}>
          <span className="xo-kpi-ring">
            <Ring value={(r6?.value ?? 0) * 100} size={50} stroke={6} from="#34d399" to="#059669" track="rgb(16 185 129 / 0.14)" label={`Faults repaired within 24 hours: ${pctOf(r6?.value)}`}>
              {r6 ? r6.value >= r6.target ? <Check size={20} strokeWidth={3} aria-hidden="true" /> : <AlertTriangle size={17} aria-hidden="true" /> : null}
            </Ring>
            <strong className="xo-kpi-value">
              <CountUp value={r6 ? r6.value * 100 : null} format={(v) => `${v.toFixed(1)}%`} />
            </strong>
          </span>
        </Tile>
        <Tile label="Orders on time" icon={PackageCheck} color={r5 && r5.value < r5.target ? "#e11d48" : "#16a34a"} className="is-ring" sub={r5 ? `within 10 days · target ${pctOf(r5.target, 0)}` : null} story={stories.supply} team={team} title={r5 ? `R5: orders delivered within 10 working days, the last 90 days: ${pctOf(r5.value)} against the CRA's ${pctOf(r5.target, 0)}.` : undefined}>
          <span className="xo-kpi-ring">
            <Ring value={(r5?.value ?? 0) * 100} size={50} stroke={6} from="#60a5fa" to="#4f46e5" track="rgb(79 70 229 / 0.12)" label={`Orders delivered on time: ${pctOf(r5?.value)}`}>
              {r5 ? r5.value >= r5.target ? <Check size={20} strokeWidth={3} aria-hidden="true" /> : <AlertTriangle size={17} aria-hidden="true" /> : null}
            </Ring>
            <strong className="xo-kpi-value">
              <CountUp value={r5 ? r5.value * 100 : null} format={(v) => `${v.toFixed(1)}%`} />
            </strong>
          </span>
        </Tile>
        <Tile label="Monthly revenue" icon={Wallet} color="#4f46e5" sub="a month · from live services" story={stories.revenue} team={team} title={lastMonth ? `Monthly recurring revenue from the services live today; this month ${fmtInt(lastMonth.services)} services were billed and ${qarShort(lastMonth.credits)} of service credits paid.` : undefined}>
          <strong className="xo-kpi-value">
            <CountUp value={o?.mrcQar ?? null} format={scaled(o?.mrcQar, { prefix: "QAR ", compactFrom: 1e6 })} />
          </strong>
          <Spark points={months.map((m) => m.mrc)} color="#4f46e5" height={18} label="Monthly recurring revenue, 12 months" />
        </Tile>
        <Tile label="Orders" icon={ClipboardList} color="#7c3aed" sub={o ? `${o.orders.atRisk} at risk · ${qarShort(o.orders.pipelineQar)} first year` : null} story={stories.orders} team={team} title={o ? `${o.orders.open} orders open, ${o.orders.atRisk} at risk of missing the committed date; ${qarShort(o.orders.pipelineQar)} of first-year value.` : undefined}>
          <strong className="xo-kpi-value">
            <CountUp value={o?.orders.open ?? null} />
            <small>in flight</small>
          </strong>
          <Meter value={Math.max(0, (o?.orders.open ?? 0) - (o?.orders.atRisk ?? 0))} max={o?.orders.open || 1} color="#7c3aed" label="Orders on track" />
        </Tile>
        <Tile label="AI value today" icon={Sparkles} color="var(--gold)" className="is-gold" sub={!value ? "Reading the value…" : `${net > 0 ? "net of AI cost" : gross > 0 ? "before AI cost" : "so far"} · ${qarShort(value.runRate.perYear)} a year`} action={<HowCalculated iconOnly />} story={stories.value} team={team} title={`Measured today: people's time returned, failures avoided and revenue, each failure weighted by how likely it was, less the AI running cost. The missions below count the full revenue they kept safe.${value?.inputs?.note ? ` ${value.inputs.note}.` : ""}`}>
          <strong className="xo-kpi-value">
            <CountUp value={aiToday} format={scaled(aiToday, { prefix: "QAR ", compactFrom: 1e6 })} />
          </strong>
        </Tile>
      </div>
    </section>
  );
}

/** Who the agents worked with today: QNBN's people, partners' agents and clients, each opening where they are. */
function CastChips({ cast, onNavigate }) {
  const chips = [
    { key: "people", icon: Users, n: cast.people, one: "person", many: "people", go: () => onNavigate("workforce", "model"), where: "QNBN's people the agents worked with" },
    { key: "partners", icon: Handshake, n: cast.partners, one: "partner", many: "partners", go: () => onNavigate("integrations", "partners"), where: "Partners and their AI agents" },
    { key: "customers", icon: Building2, n: cast.customers, one: "client", many: "clients", go: () => onNavigate("guests", "clients"), where: "Clients kept informed" },
  ];
  return (
    <span className="ov6-cast" aria-label="Who the AI workforce worked with today">
      <span className="ov6-cast-with">with</span>
      {chips.map(({ key, icon: Icon, n, one, many, go, where }) => (
        <button key={key} type="button" className={`ov6-cast-chip is-${key}`} onClick={go} title={n.names.length ? `${where}: ${n.names.slice(0, 8).join(" · ")}${n.names.length > 8 ? ` and ${n.names.length - 8} more` : ""}` : where}>
          <Icon size={13} aria-hidden="true" />
          <b>{int(n.count)}</b> {n.count === 1 ? one : many}
        </button>
      ))}
    </span>
  );
}

/** On shift: the agents' faces with what each is doing, busiest first; the rest as faces, ready. */
function OnShift({ rows, team, onOpenWorkflow, onNavigate }) {
  const [ref, { width }] = useSize();
  const fit = width ? Math.max(2, Math.floor((width + 8) / (200 + 8))) : 6;
  const shown = rows.length > fit ? rows.slice(0, fit - 1) : rows;
  const rest = rows.slice(shown.length);
  return (
    <ul ref={ref} className="ov6-shift" style={{ "--n": Math.max(1, shown.length + (rest.length ? 1 : 0)) }} aria-label="On shift">
      {!rows.length && <li className="xo-empty">The agents start their day with the first fault, order or call.</li>}
      {shown.map((r) => {
        const agent = findAgent(team.agents, r) ?? r;
        const busy = r.running > 0 || r.onCall;
        const now = r.now ?? (r.completed ? `${plural(r.completed, "mission")} done today` : "Ready for the next job");
        return (
          <li key={r.key ?? r.name}>
            <button type="button" className={`ov6-shift-card${busy ? " is-busy" : ""}`} onClick={() => (r.missionId ? onOpenWorkflow(r.missionId) : onNavigate("workforce", `agent:${r.key}`))} title={`${r.name} · ${roleOf(r) || roleOf(agent)}: ${now}${r.missionId ? " · open the mission" : " · open Agent 360"}`}>
              <span className="ov6-shift-face">
                <Avatar look={faceOf({ ...agent, ...r, portrait: r.portrait ?? agent.portrait })} />
              </span>
              <span className="ov6-shift-who">
                <b>{r.name}</b>
                <small>{roleOf(r) || roleOf(agent)}</small>
              </span>
              <span className={`ov6-shift-count${busy ? " is-on" : ""}`}>{r.running ? `${r.running} live` : r.onCall ? "On a call" : `${int(r.completed)} done`}</span>
              <span className="ov6-shift-now">{now}</span>
            </button>
          </li>
        );
      })}
      {rest.length > 0 && (
        <li>
          <button type="button" className="ov6-shift-card ov6-shift-more" onClick={() => onNavigate("workforce")} title={`${rest.map((r) => r.name).join(", ")}: ${rest.some((r) => r.running) ? "on shift" : "ready for the next job"} · open the AI workforce`}>
            <Faces agents={rest} team={team} max={4} />
            <span className="ov6-shift-who">
              <b>+{rest.length} more</b>
              <small>{rest.some((r) => r.running) ? "on shift" : "ready"}</small>
            </span>
          </button>
        </li>
      )}
    </ul>
  );
}

/** The AI workforce today: who is on shift and what each is doing, with whom, and (the workforce's own card) what it delivered. */
function WorkforceSection({ day, team, work, fallback, onOpenWorkflow, onNavigate }) {
  const today = day.data;
  const rows = useMemo(() => onShift({ today, agents: team.agents, work }), [today, team, work]);
  const cast = castOf(today?.cast);
  return (
    <section className="ov6-wf" aria-label="The AI workforce today" data-raw>
      <header className="ov6-wf-head">
        <span className="ov6-wf-mark" aria-hidden="true">
          <Sparkles size={15} />
        </span>
        <h3>The AI workforce today</h3>
        <span className="ov6-wf-line">{today ? "on shift now, and what they delivered" : dayLine(null, fallback)}</span>
        {today && <CastChips cast={cast} onNavigate={onNavigate} />}
        <button type="button" className="xo-link ov6-wf-all" onClick={() => onNavigate("operations")}>
          All missions <ArrowRight size={13} aria-hidden="true" />
        </button>
      </header>
      <OnShift rows={rows} team={team} onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} />
      <WorkforceToday compact onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} />
    </section>
  );
}

/** QNBN's service lines today: the AI workforce's missions on each, and what they delivered. */
function ServicesToday({ lines, onNavigate }) {
  // The services page opens each line once it is part of the console.
  const page = VIEWS.services ? "services" : "operations";
  const rows = [...lines].sort((a, b) => b.running + b.completed - (a.running + a.completed) || (b.valueQar ?? 0) - (a.valueQar ?? 0));
  const max = Math.max(1, ...rows.map((l) => l.running + l.completed));
  return (
    <section className="xo-card xo-list-card ov6-lines" aria-label="QNBN's services today" data-raw>
      <header className="xo-card-head">
        <Layers size={15} aria-hidden="true" className="xo-head-icon" />
        <h3>Services today</h3>
        <span className="xo-card-meta">the AI workforce across QNBN's service lines</span>
        <button type="button" className="xo-link" onClick={() => onNavigate(page)}>
          {page === "services" ? "Services" : "Operations"} <ArrowRight size={13} aria-hidden="true" />
        </button>
      </header>
      <ol className="xo-rows">
        {rows.map((l) => (
          <li key={l.id}>
            <button type="button" className="xo-row xo-agent-row ov6-line" onClick={() => onNavigate(page, page === "services" ? l.id : null)} title={`${l.name}: ${plural(l.running, "mission")} running, ${int(l.completed)} done today${l.valueQar ? `, ${qar(l.valueQar)} delivered` : ""}`}>
              <span className="xo-row-main is-line">
                <strong>{l.short ?? l.name}</strong>
                <small>{l.running || l.completed ? `${l.running ? `${int(l.running)} running` : ""}${l.running && l.completed ? " · " : ""}${l.completed ? `${int(l.completed)} done` : ""}` : "no missions yet today"}</small>
              </span>
              <span className="xo-stack" aria-hidden="true">
                <i className="is-done" style={{ flexGrow: l.completed }} />
                <i className="is-running" style={{ flexGrow: l.running }} />
                <i style={{ flexGrow: max - l.running - l.completed }} />
              </span>
              <span className="xo-row-count">{l.valueQar ? qar(l.valueQar) : "—"}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The trouble-ticket queue with each repair-time clock and the agent on it, most urgent first. */
function FaultQueue({ tickets, team, story, onNavigate }) {
  const now = useNow(20_000);
  const rows = (tickets ?? []).slice().sort((a, b) => (PRIORITY_TONE[a.priority] === PRIORITY_TONE[b.priority] ? Date.parse(a.frtDueAt ?? 0) - Date.parse(b.frtDueAt ?? 0) : a.priority.localeCompare(b.priority)));
  return (
    <section className="xo-card xo-list-card net-queue" aria-label="Faults being fixed">
      <header className="xo-card-head">
        <AlertTriangle size={15} aria-hidden="true" className="xo-head-icon" />
        <h3>Faults being fixed</h3>
        <span className="xo-card-meta" data-raw>
          {story.text}
        </span>
        <button type="button" className="xo-link" onClick={() => onNavigate("dashboard", "board")}>
          Operations board <ArrowRight size={13} aria-hidden="true" />
        </button>
      </header>
      <ol className="xo-rows">
        {rows.slice(0, 6).map((t) => {
          const owner = t.owner ?? t.agent ?? null;
          return (
            <li key={t.id} className="xo-row net-ticket ov6-ticket">
              <span className={`aur-badge ${PRIORITY_TONE[t.priority]}`}>{t.priority}</span>
              <span className="xo-row-main">
                <strong>{t.clientName}</strong>
                <small title={t.title}>
                  {t.id} · {t.title}
                </small>
              </span>
              <span className="net-ticket-clock">{t.outage && !t.excused ? <SlaMeter openedAt={t.openedAt} dueAt={t.frtDueAt} now={now} /> : <span className="aur-badge is-muted">{t.excused ? "client side" : "no outage"}</span>}</span>
              <Faces agents={owner ? [owner] : []} team={team} max={1} />
              <span className="xo-row-time" title={`Opened ${dateTime(t.openedAt)}${owner ? ` · ${nameOf(team.agents, owner)} on it` : ""}`}>
                {ago(t.openedAt, now)}
              </span>
            </li>
          );
        })}
        {!rows.length && <li className="xo-empty">No faults open: every service is up.</li>}
      </ol>
    </section>
  );
}

/** Ask the AI workforce: one question about the business, answered in the side panel with the sources of every figure. */
function AskBand() {
  const branding = useBranding();
  const short = branding?.identity.shortName ?? "";
  const status = useAssistantStatus();
  const { turns } = useAssistant();
  const [text, setText] = useState("");
  const running = turns.some((t) => t.status === "running");
  const ready = status?.ready !== false;
  const last = turns.filter((t) => t.status === "done").at(-1);
  const ask = (q) => {
    if (running || q.trim().length < 2) return;
    assistant.open(q);
    setText("");
  };
  return (
    <section className="asst-band ov6-ask" aria-label={`Ask ${short}`} data-raw>
      <div className="asst-band-top">
        <span className="asst-head-mark is-large" aria-hidden="true">
          <Sparkles size={22} />
        </span>
        <div className="asst-band-intro">
          <h3>
            Ask {short}
            <span className="asst-band-tag">AI assistant</span>
          </h3>
          <p>Ask about faults, clients, orders, revenue or what the AI workforce did today: every answer shows where its figures come from.</p>
        </div>
        <form
          className="asst-band-form"
          onSubmit={(e) => {
            e.preventDefault();
            ask(text);
          }}
        >
          <Sparkles size={16} aria-hidden="true" />
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder={ready ? "Ask about faults, clients, circuits, orders, SLAs or the network…" : "The AI assistant is not set up here"} aria-label={`Question for Ask ${short}`} disabled={!ready} />
          <kbd className="asst-kbd">{ASK_SHORTCUT}</kbd>
          <button type="submit" className="btn-primary" disabled={!ready || running || text.trim().length < 2}>
            {running ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <ArrowUp size={15} aria-hidden="true" />} Ask
          </button>
        </form>
      </div>
      <div className="asst-pills">
        {QUESTIONS.map((q) => (
          <button key={q} type="button" className="asst-pill" disabled={!ready || running} onClick={() => ask(q)}>
            <MessageCircleQuestion size={15} aria-hidden="true" className="ov6-ask-icon" />
            {q}
          </button>
        ))}
      </div>
      {last && (
        <button type="button" className="asst-band-last" onClick={() => assistant.open()}>
          <span>Last answer</span>
          <strong>{last.question}</strong>
          <small>Open the conversation</small>
        </button>
      )}
    </section>
  );
}

/** The Telecommunications edition's executive overview: the business, and the AI workforce that runs it with QNBN's people, partners and clients. */
export default function NetworkOverview({ team = { agents: [] }, config, workflows = [], conversations = [], calls, onNavigate, onOpenWorkflow }) {
  const settings = useConsoleSettings();
  const overview = usePolled(api.qnbnOverview, 30_000);
  const history = usePolled(api.fabricNetwork, 60_000);
  const twin = usePolled(api.networkKpis, 20_000);
  const revenue = usePolled(loadRevenue, 120_000);
  const orders = usePolled(loadOrders, 60_000);
  const tickets = usePolled(loadTickets, 30_000);
  const incidents = usePolled(api.qnbnIncidents, 30_000);
  const autonomy = usePolled(api.autonomy, 30_000);
  const value = useValueLedger();
  const day = useWorkforceDay();
  const dayFormat = useMemo(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Qatar" }), []);
  const today = dayFormat.format(new Date());
  const liveList = calls?.live ?? [];
  const isToday = useCallback((iso) => Boolean(iso) && dayFormat.format(new Date(iso)) === today, [dayFormat, today]);

  const activity = useMemo(() => {
    const missions = workflows.filter((w) => isToday(w.createdAt));
    const closed = missions.filter((w) => w.status === "completed").map((w) => (Date.parse(w.updatedAt) - Date.parse(w.createdAt)) / 60_000);
    return { talks: conversations.filter((c) => isToday(c.startedAt)).length, missions, medianMinutes: median(closed.filter((m) => m >= 0)) };
  }, [conversations, workflows, isToday]);

  const work = useMemo(
    () =>
      team.agents.map((agent) => {
        const mine = activity.missions.filter((w) => w.lead === agent.key);
        const onCall = liveList.some((c) => c.agentKey === agent.key);
        const runningNow = mine.filter((w) => !FINAL.has(w.status));
        const current = runningNow[0] ?? null;
        return {
          agent,
          total: mine.length,
          done: mine.filter((w) => w.status === "completed").length,
          running: runningNow.filter((w) => !ATTENTION.has(w.status)).length,
          attention: mine.filter((w) => ATTENTION.has(w.status)).length,
          onCall,
          busy: onCall || runningNow.length > 0,
          latest: mine[0] ?? null,
          now: current ? current.title || current.label : null,
          missionId: (current ?? mine[0])?.id ?? null,
        };
      }),
    [team, activity, liveList],
  );
  const shiftWork = useMemo(() => work.map((w) => ({ agent: w.agent, running: w.running + w.attention, completed: w.done, now: w.now, missionId: w.missionId, onCall: w.onCall })), [work]);

  const o = overview.data;
  const hist = history.data;
  const k = twin.data;
  const v = value.data;
  const busy = new Set(work.filter((w) => w.busy).map((w) => w.agent.key));
  // The same count as the workforce's day below, so the page tells one story; the console's own list stands in until it is read.
  const running = day.data?.totals?.running ?? workflows.filter((w) => !FINAL.has(w.status) && w.status !== "waiting_handoff").length;
  const missionTotals = { count: activity.missions.length, done: activity.missions.filter((w) => w.status === "completed").length };
  const liveIncidents = (incidents.data ?? []).filter((i) => i.status === "open");
  const stages = Object.fromEntries(STAGE_ORDER.map((s) => [s, 0]));
  for (const x of orders.data?.items ?? []) stages[x.stage] = (stages[x.stage] ?? 0) + 1;

  const byCategory = v?.today?.byCategory ?? {};
  const staffHours = v ? (byCategory.staff ?? 0) / (v.rates?.staffRatePerHour || 60) : null;
  const totals90 = Object.fromEntries((v?.last90?.categories ?? []).map((x) => [x.key, x.subtotal]));
  const excavation = o?.causes90?.find((x) => x.cause === "excavation")?.count ?? null;
  const cs = o?.clientService ?? null;
  const eventsPerDay = (hist?.averages?.faults ?? 0) + (o ? o.orders.delivered90 / 90 : 0) + (hist?.totals?.alarms24h ?? 0) + activity.talks;
  const stories = o ? tileStories({ o, hist, months: revenue.data ?? [], today: day.data, missions: missionTotals, staffHours, agents: team.agents }) : null;
  const charts = o ? chartStories({ o, hist, months: revenue.data ?? [], agents: team.agents }) : null;
  const lines = day.data?.byService ?? [];
  const meta = (s) => (s ? <span data-raw>{s.text}</span> : null);
  const faces = (s) => (s ? <Faces agents={s.agents} team={team} /> : null);

  if (!o) return <div className="aur-empty aur-scan">{overview.error ? `The network's records could not be read: ${overview.error}` : "Reading the network's records…"}</div>;

  return (
    <div className="xo net-xo">
      <NetHero config={config} team={team} o={o} hist={hist} revenue={revenue.data} value={v} stories={stories} busy={busy} liveCalls={liveList.length} running={running} />

      {liveIncidents.map((i) => (
        <div key={i.id} className="qn-incident-banner aur-glow-border" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>
              {i.id} · {i.title}
            </strong>
            <span>
              {num(i.servicesDown)} services down, {num(i.servicesRerouted)} on their diverse route · {i.clients} clients · {num(i.cellsAffected)} 5G sites · {num(i.homesAffected)} homes · opened {dateTime(i.openedAt)}
            </span>
            <span className="ov6-banner-by" data-raw>
              <Faces agents={["operations", "transport", "x_rania"]} team={team} />
              {nameOf(team.agents, "operations")} leads the restoration with {nameOf(team.agents, "transport")}'s crews · {nameOf(team.agents, "x_rania")} keeps the {plural(i.clients, "client")} informed
            </span>
          </div>
          <button type="button" className="aur-btn is-small is-danger" onClick={() => onNavigate("network")}>
            Follow it live <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      ))}

      <WorkforceSection day={day} team={team} work={shiftWork} fallback={{ done: missionTotals.done, running }} onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} />

      <div className="xo-charts" data-n="2" style={{ "--cols": WIDE }}>
        <ChartCard
          title="Faults & availability · last 30 days"
          meta={meta(charts.days)}
          badge={faces(charts.days)}
          legend={
            <>
              {["P1", "P2", "P3", "P4"].map((k2) => (
                <span key={k2}>
                  <i style={{ background: PRIORITY_COLOR[k2] }} /> {k2}
                </span>
              ))}
              <span>
                <i className="is-teal-line" /> Availability
              </span>
              {hist?.averages && <span className="xo-legend-note">30-day avg {hist.averages.availabilityPct?.toFixed(3)}% · repairs {hist.averages.mttrH} h</span>}
            </>
          }
        >
          {hist?.days?.length ? (
            <NetDaysChart days={hist.days} />
          ) : (
            <div className="xo-chart">
              <span className="xo-chart-empty">{history.error ? "The last 30 days could not be read just now." : "Reading the last 30 days…"}</span>
            </div>
          )}
        </ChartCard>
        <ChartCard
          title="Fibre health · last 24 hours"
          meta={meta(charts.hours)}
          badge={faces(charts.hours)}
          legend={
            <>
              <span>
                <i className="is-amber" /> Alarms raised
              </span>
              <span>
                <i className="is-violet-line" /> Loss over baseline
              </span>
              <span>
                <i className="is-cut" /> Cable cut
              </span>
              {hist?.averages?.lossDb != null && <span className="xo-legend-note">avg {hist.averages.lossDb.toFixed(2)} dB over the baseline</span>}
            </>
          }
        >
          {hist?.hours?.length ? (
            <FibreHealthChart hours={hist.hours} />
          ) : (
            <div className="xo-chart">
              <span className="xo-chart-empty">{history.error ? "The last 24 hours could not be read just now." : "Reading the fibre's last 24 hours…"}</span>
            </div>
          )}
        </ChartCard>
      </div>

      <div className="xo-charts" data-n="2" style={{ "--cols": WIDE }}>
        <ChartCard title="Why fibre failed" meta={meta(charts.causes)} badge={faces(charts.causes)}>
          <SplitDonut
            slices={(o.causes90 ?? []).map((x) => ({ key: x.cause, label: x.label, value: x.count, color: CAUSE_COLOR[x.cause] ?? "#94a3b8" }))}
            totalLabel="faults · 90 days"
            bars={(o.topClients ?? []).map((x, i) => ({ label: x.name, value: x.mrc, color: CLIENT_COLORS[i % CLIENT_COLORS.length] }))}
            barsTitle="Largest clients · monthly"
            barFormat={(n) => qarShort(n)}
          />
        </ChartCard>
        <ChartCard
          title="Revenue · 12 months"
          meta={meta(charts.revenue)}
          badge={faces(charts.revenue)}
          legend={
            <>
              <span>
                <i className="is-indigo" /> Monthly recurring (QAR)
              </span>
              <span>
                <i className="is-rose-line" /> Service credits
              </span>
            </>
          }
        >
          <RevenueChart months={revenue.data} />
        </ChartCard>
      </div>

      <div className="xo-ops" data-n="2" style={{ "--cols": WIDE }}>
        <ChartCard title="Orders in flight" meta={meta(charts.orders)} badge={faces(charts.orders)}>
          <StageFlow stages={stages} order={STAGE_ORDER} atRisk={o.orders.atRisk} />
        </ChartCard>
        <FaultQueue tickets={tickets.data?.items} team={team} story={charts.queue} onNavigate={onNavigate} />
      </div>

      <div className="xo-ops" data-n="2" style={{ "--cols": EVEN }}>
        {lines.length ? <ServicesToday lines={lines} onNavigate={onNavigate} /> : <AgentMissions work={work} total={missionTotals} onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} />}
        <Autonomy data={autonomy.data} onNavigate={onNavigate} />
      </div>

      <section className="xo-case" aria-label="The business case">
        <CaseColumn
          icon={Users}
          title="Who it serves"
          tone="navy"
          rows={[
            ["NOC manager:", `${fmtInt(o.tickets.open)} faults being fixed, ${o.tickets.byPriority.P1} P1, every repair-time clock live.`],
            ["Service delivery:", `${fmtInt(o.orders.open)} orders in flight, ${o.orders.atRisk} at risk of the committed date.`],
            ["Regulatory affairs:", `R6 ${pctOf(o.qos.r6.value)} and R5 ${pctOf(o.qos.r5.value)} against the CRA's 90% and 95%.`],
            ["Account managers:", cs ? `${o.clients} clients · ${fmtInt(cs.complaintsOpen)} open complaints · ${qarShort(cs.arOverdueQar)} overdue · ${fmtInt(cs.renewalsDue)} renewals due.` : `${o.clients} clients under framework agreements.`],
            ["Field & partners:", `${fmtInt(o.permits.active)} digs near the fibre today, ${o.permits.highRisk} high-risk.`],
          ]}
        />
        <CaseColumn
          icon={TriangleAlert}
          title="The pain"
          tone="rose"
          rows={[
            hist?.totals ? [`${fmtInt(hist.totals.faults)} faults in 30 days:`, "triaged, dispatched and chased by hand."] : null,
            excavation != null ? [`${fmtInt(excavation)} cuts from third-party digging`, "in 90 days, found when the light goes out."] : null,
            [`${qarShort(o.qos.contractual.creditsQar)} in service credits`, "in 90 days: every minute past the SLA costs money."],
            [`${fmtInt(o.orders.open)} orders through ${STAGE_ORDER.length} stages:`, "permits, civil works and splicing chased one by one."],
            ["The same facts to every client,", "at the same time, by phone and email."],
          ]}
        />
        <CaseColumn
          icon={Target}
          title="Success, measured"
          tone="green"
          rows={[
            ["Availability:", `${o.availability30.toFixed(3)}% over 30 days.`],
            ["Repairs:", `${pctOf(o.qos.r6.value)} within 24 working hours, against 90%.`],
            ["Supply:", `${pctOf(o.qos.r5.value)} within 10 working days, against 95%.`],
            ["Response:", `instant, 24/7${activity.medianMinutes != null ? ` · missions closed in a median ${Math.round(activity.medianMinutes)} min` : ` · ${fmtInt(activity.talks)} conversations today`}.`],
            ["Staff time:", `${(staffHours ?? 0).toFixed(1)} h returned today${v ? `, ${fmtInt(v.last90.counts.staffMinutes / 60)} h in ${v.period.days} days` : ""}.`],
            ["Failures avoided:", `${qarShort(totals90.avoided ?? 0)} in ${v?.period?.days ?? 90} days.`],
          ]}
        />
        <div className="xo-case-col is-impact">
          <h4>
            <TrendingUp size={14} aria-hidden="true" /> Impact
          </h4>
          <strong className="xo-impact-value">
            <CountUp value={v?.runRate?.perYear ?? null} format={scaled(v?.runRate?.perYear, { prefix: "QAR ", compactFrom: 1e6 })} />
            <small>a year, {yearBasis(v)}</small>
          </strong>
          <HowCalculated label="How calculated, line by line" className="xo-how" />
          <ValueSource inputs={v?.inputs} />
          <p>
            <b>~{fmtInt(eventsPerDay)} times a day</b>: faults, alarms, orders and conversations the agents take on.
          </p>
          {industryChangesOn(settings) && (
            <button type="button" className="xo-reuse" onClick={() => onNavigate("platform", "industry")} data-raw>
              <Factory size={14} aria-hidden="true" />
              <span>
                <b>Reusable:</b> the same workforce runs the hotel, banking, retail and healthcare editions
              </span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </section>

      <AskBand />

      <p className="net-foot" data-raw>
        <Gauge size={13} aria-hidden="true" /> Live from QNBN's network, field and client records · refreshed every minute{k ? " · " : ""}
        {k && (
          <>
            <Radio size={12} aria-hidden="true" /> {fmtInt(k.sensors)} sensors on {fmtInt(k.cables)} cables, watched by {nameOf(team.agents, "x_aya")}
          </>
        )}
      </p>
    </div>
  );
}
