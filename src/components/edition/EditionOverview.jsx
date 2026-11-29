import { useMemo } from "react";
import { Activity, AlertTriangle, ArrowRight, ClipboardList, Factory, Gauge, Radio, Sparkles, Target, TrendingUp, TriangleAlert, Users, Wallet } from "lucide-react";
import { api } from "../../api.js";
import { useBranding, watermark } from "../../branding.jsx";
import Avatar, { agentLook } from "../Avatar.jsx";
import { agentLine } from "../agentIdentity.js";
import { AssistantSection } from "../assistant/Assistant.jsx";
import { industryChangesOn, useConsoleSettings } from "../shell/consoleSettings.js";
import { FINAL } from "../team.js";
import HowCalculated from "../value/HowCalculated.jsx";
import ValueSource from "../value/ValueSource.jsx";
import { useValueLedger, yearBasis } from "../value/valueLedger.js";
import { AgentMissions, Autonomy, CaseColumn, ChartCard, CloudStrip, DynamicsFeed, Kpi, dohaHour, median, statNumber } from "../dashboard/ExecutiveOverview.jsx";
import HeroLight, { MotionToggle } from "../dashboard/HeroLight.jsx";
import { TokensChart } from "../dashboard/overviewCharts.jsx";
import { CountUp, fmtInt, Glyph, Meter, qarShort, Ring, scaled, Spark, usePolled } from "../dashboard/overviewKit.jsx";
import { PRIORITY_COLOR, SplitDonut, StageFlow } from "../qnbn/networkCharts.jsx";
import { ago, dateTime, PRIORITY_TONE, SlaMeter, useNow } from "../qnbn/qnbnKit.jsx";
import { EditionDaysChart, EditionHoursChart, EditionRevenueChart } from "./editionCharts.jsx";
import { kitIcon } from "./kitIcons.js";
import { LiveAlarms, LiveFeed } from "./LiveOperations.jsx";
import "../dashboard/dashboard.css";
import "../qnbn/qnbn.css";
import "../qnbn/networkOverview.css";
import "./edition.css";

const CALL_CHANNELS = new Set(["phone", "inbound", "agent"]);
const ATTENTION = new Set(["awaiting_approval", "needs_attention", "failed"]);
const RANK = { down: 3, degraded: 2, standby: 1, ok: 1, idle: 0, off: -1 };
const ACCOUNT_COLORS = ["#2563eb", "#4f46e5", "#7c3aed", "#0891b2", "#0d9488", "#16a34a"];
const WIDE = "minmax(0, 1.25fr) minmax(0, 1fr)";
const EVEN = "minmax(0, 1fr) minmax(0, 1fr)";
const dohaDate = () => new Date().toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" });
const dohaClock = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" });
const pct = (v, digits = 1) => (v == null ? "—" : `${(v * 100).toFixed(digits)}%`);
const figure = (k) => (v) => `${k.prefix ?? ""}${Number(v).toLocaleString("en-US", { minimumFractionDigits: k.decimals, maximumFractionDigits: k.decimals })}${k.suffix ?? ""}`;
const sumRows = (tabs) => (tabs ?? []).filter((t) => t.id !== "glossary").reduce((s, t) => s + (t.count ?? 0), 0);

/** The edition today: who it is, the live AI team, and eight KPIs that count up as they arrive (as QNBN's). */
function Hero({ config, team, o, value, busy, liveCalls, running }) {
  const branding = useBranding();
  useNow(20_000);
  const byCategory = value?.today?.byCategory ?? {};
  const gross = Object.entries(byCategory).reduce((sum, [key, amount]) => (key === "aicost" ? sum : sum + (amount ?? 0)), 0);
  const net = value?.today?.total ?? null;
  const aiToday = net == null ? null : net > 0 ? net : gross;
  const q = o.queue;
  const p = q.byPriority;
  const months = o.revenue.months;
  const pipeline = o.pipeline;
  return (
    <section className="xo-hero net-hero" aria-label={`${config.hotelName} today`} data-raw>
      <HeroLight />
      {watermark(branding) && <img className="xo-hero-mark" src={watermark(branding)} alt="" aria-hidden="true" />}
      <div className="xo-id">
        <span className="xo-eyebrow">
          <span className="net-eyebrow-text">Executive overview</span> <span className="xo-live">live</span>
        </span>
        <h2>{config.hotelName}</h2>
        <span className="xo-id-meta">
          {o.scale} · Doha · {dohaDate()}
          <span className="xo-clock" title="Live Doha time">
            {dohaClock()}
            <small>Doha</small>
          </span>
        </span>
        <span className="xo-crew" aria-label="The AI agent team">
          <span className="xo-crew-faces">
            {team.agents.map((a) => (
              <span key={a.key} className={`xo-face${busy.has(a.key) ? " is-busy" : ""}`} title={`${agentLine(a)}${busy.has(a.key) ? " · working now" : ""}`}>
                <Avatar look={agentLook(a)} />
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
        {o.headline.map((k) => (
          <Kpi key={k.label} label={k.label} icon={kitIcon(k.icon)} color={k.color} sub={k.sub} title={k.title || undefined}>
            <strong className="xo-kpi-value">
              <CountUp value={k.value} format={figure(k)} />
              {k.unit && <small>{k.unit}</small>}
            </strong>
            {k.spark ? <Spark points={k.spark} color={k.color} height={18} label={`${k.label}, recent trend`} /> : k.meter ? <Meter value={k.meter.value} max={k.meter.max} color={k.color} label={k.meter.label} /> : null}
          </Kpi>
        ))}
        <Kpi label={o.queue.label} icon={AlertTriangle} color={p.P1 || q.overdue ? "#e11d48" : "#f97316"} sub={`P1 ${p.P1} · P2 ${p.P2} · P3 ${p.P3} · P4 ${p.P4}${q.overdue ? ` · ${q.overdue} overdue` : ""}`}>
          <strong className="xo-kpi-value">
            <CountUp value={q.open} />
            <small>open</small>
          </strong>
          <span className="net-prio" aria-hidden="true">
            {["P1", "P2", "P3", "P4"].map((key) => (
              <i key={key} style={{ flexGrow: p[key] ?? 0, background: PRIORITY_COLOR[key] }} />
            ))}
          </span>
        </Kpi>
        {o.rings.map((k, i) => {
          const met = k.value >= k.target;
          return (
            <Kpi key={k.label} label={k.label} icon={kitIcon(k.icon)} color={met ? "#16a34a" : "#e11d48"} className="is-ring" sub={k.sub} title={k.title || undefined}>
              <span className="xo-kpi-ring">
                <Ring value={k.value * 100} size={50} stroke={6} from={i ? "#60a5fa" : "#34d399"} to={i ? "#4f46e5" : "#059669"} track={i ? "rgb(79 70 229 / 0.12)" : "rgb(16 185 129 / 0.14)"} label={`${k.label} ${pct(k.value)}`}>
                  {met ? <Target size={18} aria-hidden="true" /> : <AlertTriangle size={17} aria-hidden="true" />}
                </Ring>
                <strong className="xo-kpi-value">
                  <CountUp value={k.value * 100} format={(v) => `${v.toFixed(1)}%`} />
                </strong>
              </span>
            </Kpi>
          );
        })}
        <Kpi label="Monthly revenue" icon={Wallet} color="#4f46e5" sub={o.revenue.bar.replace(/\s*\(QAR\)$/, "")} title={`${o.revenue.bar} this month; the line is ${o.revenue.line.toLowerCase()}.`}>
          <strong className="xo-kpi-value">
            <CountUp value={o.revenue.thisMonth} format={scaled(o.revenue.thisMonth, { prefix: "QAR ", compactFrom: 1e6 })} />
          </strong>
          <Spark points={months.map((m) => m.mrc)} color="#4f46e5" height={18} label="Revenue, 12 months" />
        </Kpi>
        <Kpi label={pipeline.label} icon={ClipboardList} color="#7c3aed" sub={`${pipeline.atRisk} at risk${pipeline.valueQar ? ` · ${qarShort(pipeline.valueQar)}` : ""}`} title={`${pipeline.open} ${pipeline.unit} in flight${pipeline.meta ? ` (${pipeline.meta})` : ""}, ${pipeline.atRisk} at risk.`}>
          <strong className="xo-kpi-value">
            <CountUp value={pipeline.open} />
            <small>{pipeline.unit}</small>
          </strong>
          <Meter value={Math.max(0, pipeline.open - pipeline.atRisk)} max={pipeline.open || 1} color="#7c3aed" label="On track" />
        </Kpi>
        <Kpi label="AI value today" icon={Sparkles} color="var(--gold)" className="is-gold" sub={!value ? "Reading the value ledger…" : `${net > 0 ? "net" : gross > 0 ? "before AI cost" : "so far"} · ${qarShort(value.runRate.perYear)} a year`} action={<HowCalculated iconOnly />}>
          <strong className="xo-kpi-value">
            <CountUp value={aiToday} format={scaled(aiToday, { prefix: "QAR ", compactFrom: 1e6 })} />
          </strong>
        </Kpi>
      </div>
    </section>
  );
}

/** The work queue with each SLA clock, most urgent first (QNBN's "Faults being fixed"). */
export function WorkQueue({ queue, agentName, onNavigate, limit = 6, title = null }) {
  const now = useNow(20_000);
  const rows = (queue?.items ?? []).slice().sort((a, b) => (a.priority === b.priority ? Date.parse(a.dueAt ?? a.openedAt) - Date.parse(b.dueAt ?? b.openedAt) : a.priority.localeCompare(b.priority)));
  return (
    <section className="xo-card xo-list-card net-queue" aria-label={queue.title} data-raw>
      <header className="xo-card-head">
        <AlertTriangle size={15} aria-hidden="true" className="xo-head-icon" />
        <h3>{title ?? queue.title}</h3>
        <span className="xo-card-meta">
          {rows.length} open · each {queue.clock}
        </span>
        {onNavigate && (
          <button type="button" className="xo-link" onClick={() => onNavigate("dashboard", "board")}>
            Operations board <ArrowRight size={13} aria-hidden="true" />
          </button>
        )}
      </header>
      <ol className="xo-rows">
        {rows.slice(0, limit).map((t) => (
          <li key={t.id} className="xo-row net-ticket">
            <span className={`aur-badge ${PRIORITY_TONE[t.priority]}`}>{t.priority}</span>
            <span className="xo-row-main">
              <strong>{t.account}</strong>
              <small title={t.title}>
                {t.id} · {t.title}
              </small>
            </span>
            <span className="net-ticket-clock">{t.dueAt ? <SlaMeter openedAt={t.openedAt} dueAt={t.dueAt} now={now} /> : <span className="aur-badge is-muted">no SLA clock</span>}</span>
            <span className="xo-row-time" title={`Opened ${dateTime(t.openedAt)} · ${agentName(t.agent)}`}>
              {ago(t.openedAt, now)}
            </span>
          </li>
        ))}
        {!rows.length && <li className="xo-empty">Nothing open: every clock is green.</li>}
      </ol>
    </section>
  );
}

/**
 * An industry edition's executive overview, in QNBN's design: the edition's own live figures (its records in Dynamics
 * 365 and Microsoft Fabric), every Microsoft service the agents use, the AI at work, the value and the business case.
 */
export default function EditionOverview({ team = { agents: [] }, config, workflows = [], conversations = [], emails = [], whatsapp, sms, dynamics, calls, onNavigate, onOpenWorkflow }) {
  const settings = useConsoleSettings();
  const overview = usePolled(api.editionOverview, 30_000);
  const edition = usePolled(api.edition, 120_000);
  const estate = usePolled(api.estateLive, 20_000);
  const autonomy = usePolled(api.autonomy, 30_000);
  const designer = usePolled(api.designer, 60_000);
  const dynamicsEnabled = Boolean(config.dynamics?.enabled);
  const crm = usePolled(dynamicsEnabled ? api.crmOverview : null, 30_000);
  const value = useValueLedger();
  const dayFormat = useMemo(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Qatar" }), []);
  const today = dayFormat.format(new Date());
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
        const runningNow = mine.filter((w) => !FINAL.has(w.status));
        return { agent, total: mine.length, done: mine.filter((w) => w.status === "completed").length, running: runningNow.filter((w) => !ATTENTION.has(w.status)).length, attention: mine.filter((w) => ATTENTION.has(w.status)).length, onCall, busy: onCall || runningNow.length > 0, latest: mine[0] ?? null };
      }),
    [team, activity, liveList],
  );

  const o = overview.data;
  if (!o) return <div className="aur-empty aur-scan">{overview.error ? `The records could not be read: ${overview.error}` : "Reading the records…"}</div>;
  const e = estate.data;
  const nodes = e?.nodes ?? null;
  const totals = e?.totals ?? null;
  const v = value.data;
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
  const exchangeReady = nodes?.m365?.state === "ok" || activity.exchangeEmails > 0;
  const busy = new Set(work.filter((w) => w.busy).map((w) => w.agent.key));
  const running = workflows.filter((w) => !FINAL.has(w.status) && w.status !== "waiting_handoff").length;
  const missionTotals = { count: activity.missions.length, done: activity.missions.filter((w) => w.status === "completed").length };
  const agentName = (key) => team.agents.find((a) => a.key === key)?.name ?? key;
  const records = sumRows(edition.data?.tabs);
  const counts = crm.data?.connected ? crm.data.counts : null;
  const byCategory = v?.today?.byCategory ?? {};
  const totals90 = Object.fromEntries((v?.last90?.categories ?? []).map((x) => [x.key, x.subtotal]));
  const short = o.edition.short ?? o.edition.organisation;

  const tiles = [
    { kind: "acs", vendor: "Azure", name: "Communication Services", state: stateOf(["acs-calls", "acs-messaging", "acs-email"]), value: activity.calls + activity.whatsapp + activity.sms + activity.acsEmails, unit: "interactions today", meaning: "Calls, SMS, WhatsApp and email", detail: `${fmtInt(activity.calls)} calls · ${fmtInt(activity.whatsapp)} WhatsApp · ${fmtInt(activity.sms)} SMS · ${fmtInt(activity.acsEmails)} email`, spark: seriesOf(["acs-calls", "acs-messaging", "acs-email"]), go: ["conversations"], goLabel: "Conversations" },
    { kind: "foundry", vendor: "Microsoft", name: "Foundry", state: stateOf(["voicelive", "openai", "embeddings", "docintel"]), value: totals?.tokensToday ?? null, format: scaled(totals?.tokensToday), unit: "AI tokens today", meaning: "AI voices, chat and the agents' analysis", detail: `${fmtInt(totals?.conversationsToday)} conversations · ${fmtInt(statNumber(nodes?.voicelive, "Sessions open"))} live now`, spark: tokensByHour ? tokensByHour.slice(0, hour + 1) : null, go: ["platform", "estate"], goLabel: "Live architecture" },
    { kind: "d365", vendor: "Microsoft", name: "Dynamics 365", state: !dynamicsEnabled ? "off" : counts ? "ok" : stateOf(["d365-service", "d365-sales", "d365-cc"]), value: o.queue.open, unit: `${o.queue.noun[1]} open`, meaning: `${short}'s records: ${(edition.data?.tabs ?? []).filter((t) => t.id !== "glossary" && t.id !== "queue").map((t) => t.label.toLowerCase()).slice(0, 3).join(", ")}`, detail: `${fmtInt(records)} records · ${counts ? `${fmtInt(counts.openCases)} cases from the agents` : dynamicsEnabled ? "the agents write every step" : "the agents' cases go there once it is connected"}`, spark: seriesOf(["d365-service", "d365-sales", "d365-cc"]), go: ["guests"], goLabel: "Records" },
    { kind: "fabric", vendor: "Microsoft", name: "Fabric", state: nodes ? (nodes.fabric?.state ?? "off") : "loading", value: config.fabric?.enabled ? (totals?.fabricRows ?? null) : null, format: scaled(totals?.fabricRows), unit: "events streamed live", meaning: `${short}'s real-time history`, detail: `${totals?.fabricPerMinute != null ? `${fmtInt(totals.fabricPerMinute)} a minute` : config.fabric?.enabled ? "streaming" : "not configured"} · 30-day trends`, spark: o.daily.days.map((d) => d.total), go: ["platform", "cloud"], goLabel: "Microsoft Cloud" },
    { kind: "iot", vendor: "IoT & AI", name: o.iot.name, state: "ok", value: o.iot.value, unit: o.iot.unit, meaning: o.iot.meaning, detail: o.iot.detail, spark: o.hourly.hours.map((h) => h.bars), zero: false, go: ["platform", "ops"], goLabel: "Autonomous operations" },
    { kind: "maps", vendor: "Azure", name: o.twin.name, state: "ok", value: o.twin.value, unit: o.twin.unit, meaning: o.twin.meaning, detail: o.twin.detail, go: ["twin"], goLabel: "3D Digital Twin" },
    { kind: "m365", vendor: "Microsoft", name: "365 · Exchange", state: stateOf(["m365"]), value: activity.emails, unit: "agent emails sent today", meaning: "The agents' own mailbox", models: config.email?.mailbox ?? null, detail: exchangeReady ? `${fmtInt(activity.exchangeEmails)} from the mailbox · ${fmtInt(activity.acsEmails)} from the backup sender` : "The backup sender delivers until the mailbox is connected", spark: seriesOf(["m365", "acs-email"]), go: ["mail", "email"], goLabel: "Messages" },
    { kind: "sql", vendor: "Azure", name: "SQL Database", state: stateOf(["sql"]), value: designer.data?.scenarios?.length ?? null, unit: "designed processes", meaning: "Processes, agents, people", detail: designer.data ? `${fmtInt(designer.data.agents?.length)} agents · ${fmtInt(designer.data.contacts?.length)} people · ${fmtInt(designer.data.runs?.length)} runs` : "Reading the Designer…", spark: seriesOf(["sql"]), go: ["designer"], goLabel: "Designer" },
  ];
  const events = dynamics?.events?.length ? dynamics.events : (crm.data?.recent ?? []);
  const cs = o.case;

  return (
    <div className="xo net-xo ed-xo">
      <Hero config={config} team={team} o={o} value={v} busy={busy} liveCalls={liveList.length} running={running} />

      {o.incident && (
        <div className="qn-incident-banner aur-glow-border" role="alert" data-raw>
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>
              {o.incident.id} · {o.incident.title}
            </strong>
            <span>
              {o.incident.detail} · opened {dateTime(o.incident.openedAt)}
            </span>
          </div>
          <button type="button" className="aur-btn is-small is-danger" onClick={() => onNavigate("orchestrator")}>
            Ask the AI Orchestrator <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      <CloudStrip tiles={tiles} totals={totals} onNavigate={onNavigate} />

      {o.live && (
        <div className="xo-ops" data-n="2" style={{ "--cols": WIDE }}>
          <LiveAlarms live={o.live} onNavigate={onNavigate} />
          <LiveFeed live={o.live} />
        </div>
      )}

      <div className="xo-charts" data-n="2" style={{ "--cols": WIDE }} data-raw>
        <ChartCard
          title={o.daily.title}
          meta={`${o.daily.days.length} days · ${fmtInt(o.daily.totals.total)} ${o.daily.bars} · ${o.daily.line.label.toLowerCase()} ${o.daily.averages.line}${o.daily.line.unit === "%" ? "%" : ` ${o.daily.line.unit}`} on average`}
          className="is-fabric"
          legend={
            <>
              {["P1", "P2", "P3", "P4"].map((k2) => (
                <span key={k2}>
                  <i style={{ background: PRIORITY_COLOR[k2] }} /> {k2}
                </span>
              ))}
              <span>
                <i className="is-teal-line" /> {o.daily.line.label}
              </span>
            </>
          }
        >
          <EditionDaysChart daily={o.daily} />
        </ChartCard>
        <ChartCard
          title={o.hourly.title}
          meta={`${fmtInt(o.hourly.total)} ${o.hourly.bars.label.toLowerCase()} in 24 hours`}
          className="is-fabric"
          legend={
            <>
              <span>
                <i className="is-amber" /> {o.hourly.bars.label}
              </span>
              <span>
                <i className="is-violet-line" /> {o.hourly.line.label}
              </span>
              {o.hourly.hours.some((h) => h.event) && (
                <span>
                  <i className="is-cut" /> {o.hourly.hours.find((h) => h.event).event}
                </span>
              )}
            </>
          }
        >
          <EditionHoursChart hourly={o.hourly} />
        </ChartCard>
      </div>

      <div className="xo-charts" data-n="2" style={{ "--cols": WIDE }} data-raw>
        <ChartCard title={o.causes.title} meta={o.causes.meta}>
          <SplitDonut slices={o.causes.items.map((x) => ({ key: x.key, label: x.label, value: x.value, color: x.color }))} totalLabel={`${o.queue.noun[1]} · 90 days`} bars={o.accounts.items.map((x, i) => ({ label: x.name, value: x.value, color: ACCOUNT_COLORS[i % ACCOUNT_COLORS.length] }))} barsTitle={o.accounts.title} barFormat={(n) => qarShort(n)} />
        </ChartCard>
        <ChartCard
          title={o.revenue.title}
          meta={`${qarShort(o.revenue.thisMonth)} this month`}
          legend={
            <>
              <span>
                <i className="is-indigo" /> {o.revenue.bar}
              </span>
              <span>
                <i className="is-rose-line" /> {o.revenue.line}
              </span>
            </>
          }
        >
          <EditionRevenueChart revenue={o.revenue} />
        </ChartCard>
      </div>

      <div className="xo-charts" data-n="2" style={{ "--cols": WIDE }} data-raw>
        <ChartCard title={o.pipeline.title} meta={`${fmtInt(o.pipeline.open)} ${o.pipeline.unit}${o.pipeline.meta ? ` · ${o.pipeline.meta}` : ""}`}>
          <StageFlow stages={o.pipeline.stages} order={o.pipeline.order} atRisk={o.pipeline.atRisk} />
        </ChartCard>
        <ChartCard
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
      </div>

      <div className="xo-ops" data-n="2" style={{ "--cols": WIDE }}>
        <WorkQueue queue={o.queue} agentName={agentName} onNavigate={onNavigate} />
        <AgentMissions work={work} total={missionTotals} onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} />
      </div>

      <div className="xo-ops" data-n="2" style={{ "--cols": EVEN }}>
        <Autonomy data={autonomy.data} onNavigate={onNavigate} />
        <DynamicsFeed events={events} org={crm.data?.org ?? null} enabled={dynamicsEnabled} onNavigate={onNavigate} empty={dynamicsEnabled ? `${short}'s next case, work order or update appears here the moment the agents write it to Dynamics 365.` : "Dynamics 365 is not connected (Admin › Integrations): once it is, the agents write every step there."} />
      </div>

      <section className="xo-case" aria-label="The business case" data-raw>
        <CaseColumn icon={Users} title="Who it serves" tone="navy" rows={cs.serves} />
        <CaseColumn icon={TriangleAlert} title="The pain" tone="rose" rows={cs.pain} />
        <CaseColumn icon={Target} title="Success, measured" tone="green" rows={[...cs.success, ["Failures avoided:", `${qarShort(totals90.avoided ?? 0)} in ${v?.period?.days ?? 90} days.`], ["AI staff time:", `${((byCategory.staff ?? 0) / (v?.rates?.staffRatePerHour || 60)).toFixed(1)} h returned today${v ? `, ${fmtInt(v.last90.counts.staffMinutes / 60)} h in ${v.period.days} days` : ""}.`]].filter(([lead], i, all) => all.findIndex(([other]) => other === lead) === i)} />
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
            <b>~{fmtInt(o.eventsPerDay + activity.talks)} times a day</b>: {o.impact} the agents take on.
          </p>
          {industryChangesOn(settings) && (
            <button type="button" className="xo-reuse" onClick={() => onNavigate("platform", "industry")}>
              <Factory size={14} aria-hidden="true" />
              <span>
                <b>Reusable:</b> the same workforce runs every industry edition, switched in one click
              </span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </section>

      <AssistantSection placeholder={o.ask.placeholder} questions={o.ask.questions} />

      <p className="net-foot" data-raw>
        <Gauge size={13} aria-hidden="true" /> Live from {o.edition.organisation}'s records in Dynamics 365 and Microsoft Fabric · <Radio size={12} aria-hidden="true" /> {fmtInt(o.iot.value)} {o.iot.unit} · <Activity size={12} aria-hidden="true" /> {o.queue.open} {o.queue.noun[1]} on the clock
        <Glyph kind="fabric" size={12} />
      </p>
    </div>
  );
}
