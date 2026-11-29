import { useEffect, useMemo, useState } from "react";
import { BarChart3, BedDouble, BookOpenCheck, BriefcaseBusiness, Building2, CheckCircle2, CircleDashed, Cloud, Code, Database, ExternalLink, Headset, Hourglass, Inbox, ListTodo, Mail, MessageSquareText, PhoneCall, Radio, RefreshCw, ScanFace, ShieldCheck, Sparkles, Users, Workflow } from "lucide-react";
import { api } from "../../api.js";
import { useBranding } from "../../branding.jsx";
import { timeAgo } from "../../format.js";
import { TokensChart } from "../dashboard/overviewCharts.jsx";
import { compact, usePolled } from "../dashboard/overviewKit.jsx";
import TeamsMark from "../teams/TeamsMark.jsx";
import { useFabricStatus } from "../twin/FabricPanels.jsx";
import "../qnbn/overview-v6.css";

const TeamsIcon = ({ size }) => <TeamsMark size={size} mono />;

const whole = (n) => (n == null ? "–" : Number(n).toLocaleString("en-US"));
const qar = (n) => (n == null ? "–" : n >= 1_000_000 ? `QAR ${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `QAR ${Math.round(n / 1000).toLocaleString("en-US")}k` : `QAR ${Math.round(n).toLocaleString("en-US")}`);
const sum = (...values) => (values.every((v) => v == null) ? null : values.reduce((t, v) => t + (v ?? 0), 0));

function Status({ ok, error, waiting, label }) {
  if (ok) return <span className="chip chip-ok"><CheckCircle2 size={13} aria-hidden="true" /> {label ?? "Connected"}</span>;
  if (waiting) return <span className="chip chip-warn" title={waiting}><CircleDashed size={13} aria-hidden="true" /> Awaiting permission</span>;
  if (error) return <span className={`chip ${/^Reconnecting/.test(error) ? "chip-warn" : "chip-bad"}`} title={error}>Reconnecting</span>;
  return <span className="chip chip-muted">Not configured</span>;
}

function Stat({ value, label, tone }) {
  return (
    <div className={`mc-stat${tone ? ` mc-stat-${tone}` : ""}`}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

function Open({ href, children }) {
  if (!href) return null;
  return (
    <a className="mc-open" href={href} target="_blank" rel="noreferrer">
      {children} <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}

/** One cloud: what it is for in the hotel, its live state, what it holds and where to open it. */
function CloudCard({ tone, logo: Logo, name, role, status, stats, products, links, foot }) {
  return (
    <section className={`panel mc-cloud mc-${tone}`}>
      <header className="mc-cloud-head">
        <span className="mc-cloud-logo"><Logo size={20} aria-hidden="true" /></span>
        <div>
          <h3>{name}</h3>
          <p>{role}</p>
        </div>
        {status}
      </header>
      {stats.length > 0 && <div className="mc-stats">{stats.map((s) => <Stat key={s.label} {...s} />)}</div>}
      <ul className="mc-products">
        {products.map(([icon, title, text, link]) => {
          const Icon = icon;
          return (
            <li key={title}>
              <Icon size={15} aria-hidden="true" />
              <div>
                <strong>{title}</strong>
                <span>{text}</span>
              </div>
              {link && <Open href={link.href}>{link.label}</Open>}
            </li>
          );
        })}
      </ul>
      {(links?.length > 0 || foot) && (
        <footer className="mc-cloud-foot">
          {foot && <span>{foot}</span>}
          {links?.map((l) => <Open key={l.label} href={l.href}>{l.label}</Open>)}
        </footer>
      )}
    </section>
  );
}

const EVENT_ICON = { contact: Users, booking: BedDouble, ledger: BedDouble, activity: PhoneCall, opportunity: BriefcaseBusiness, case: Workflow, "case-closed": CheckCircle2, handoff: Headset, "handoff-closed": CheckCircle2, notes: Sparkles };

// ---- The Telecommunications edition: what the executive overview reads (it shows the business only), for the IT team ----
const QNBN_KIND = { incident: "case", ticket: "case", order: "task", complaint: "handoff", "billing dispute": "reconcile", invoice: "notes", "billing run": "notes", "planned works": "task", access: "contact", "damage claim": "case" };
const QNBN_ICON = { ...EVENT_ICON, task: ListTodo, reconcile: RefreshCw, waiting: Hourglass };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const dohaHour = () => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", hour12: false }).format(new Date())) % 24;

/** QNBN's Dynamics 365 sync log: what waits to sync first, then what the agents wrote (newest first). */
function qnbnSyncEvents(sync) {
  const waiting = (sync?.waiting ?? []).map((e) => ({ at: e.at, kind: "waiting", text: `${cap(String(e.what ?? ""))}${e.count > 1 ? ` ×${e.count}` : ""} · waiting to sync` }));
  const written = (sync?.log ?? [])
    .filter((e) => e.ok)
    .map((e) => {
      const what = String(e.what ?? "");
      const head = Object.keys(QNBN_KIND).find((k) => what.startsWith(k)) ?? "ticket";
      const closed = /resolved|restored|closed|completed/.test(what);
      return { at: e.at, kind: closed && QNBN_KIND[head] === "case" ? "case-closed" : QNBN_KIND[head], text: `${cap(what)}${e.detail ? ` · ${e.detail}` : ""}` };
    });
  return [...waiting, ...written];
}

/** One query behind an executive chart; the first is open, so the IT team sees what the charts run. */
function KqlQuery({ title, kql, rows, unit, initiallyOpen = false }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <li className="ov6-kql-item">
      <div className="ov6-kql-row">
        <Code size={14} aria-hidden="true" />
        <span>
          <strong>{title}</strong>
          <small>{rows != null ? `${whole(rows)} ${unit} returned` : "Reading…"}</small>
        </span>
        <button type="button" className="ov6-mc-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)} disabled={!kql}>
          {open ? "Hide the query" : "Show the query"}
        </button>
      </div>
      {open && kql && (
        <pre className="ov6-kql">
          <code>{kql}</code>
        </pre>
      )}
    </li>
  );
}

/**
 * Behind the Telecommunications executive overview: the AI's work hour by hour, the KQL its 30-day and 24-hour charts
 * run on Microsoft Fabric, and QNBN's records the agents write to Dynamics 365 (what waits while it reconnects).
 */
function BehindTheOverview({ onNavigate }) {
  const estate = usePolled(api.estateLive, 30_000);
  const history = usePolled(api.fabricNetwork, 60_000);
  const crm = usePolled(api.qnbnCrmLive, 30_000);
  const totals = estate.data?.totals ?? null;
  const hist = history.data;
  const fromFabric = hist?.source === "fabric";
  const c = crm.data;
  const away = c?.health?.state === "reconnecting" ? c.health : null;
  const counts = c?.connected ? c.counts : null;
  const events = qnbnSyncEvents(c?.sync);
  return (
    <section className="ov6-mc" aria-label="Behind the Executive overview" data-raw>
      <header className="ov6-mc-head">
        <div>
          <h3>Behind the Executive overview</h3>
          <p>What QNBN's home page reads: the AI's work hour by hour, the queries behind its charts in Microsoft Fabric and the records the agents keep in Dynamics 365. The executives see the business it adds up to.</p>
        </div>
        {onNavigate && (
          <button type="button" className="ov6-mc-btn" onClick={() => onNavigate("dashboard", "overview")}>
            Open the Executive overview
          </button>
        )}
      </header>
      <div className="ov6-mc-grid">
        <section className="panel ov6-mc-card" aria-label="AI at work: tokens by hour">
          <header className="panel-head">
            <Sparkles size={16} aria-hidden="true" /> AI at work · tokens by hour
            <span className="panel-sub">{totals ? `${compact(totals.tokensToday)} today` : ""}</span>
          </header>
          <div className="mc-stats">
            <Stat value={totals ? compact(totals.tokensToday) : "–"} label="AI tokens today" />
            <Stat value={whole(totals?.callsToday)} label="Service calls today" />
            <Stat value={whole(totals?.errorsToday)} label="Errors today" />
          </div>
          <div className="ov6-mc-chart">
            <TokensChart byHour={totals?.tokensByHour ?? null} hour={dohaHour()} />
            <div className="xo-legend">
              <span>
                <i className="is-violet" /> AI voice & chat
              </span>
              <span>
                <i className="is-gold" /> This hour
              </span>
              <span className="xo-legend-note">Doha time · GPT, Voice Live and embeddings</span>
            </div>
          </div>
          <footer className="mc-cloud-foot">
            <span>{estate.error && !totals ? "The live architecture did not answer just now" : `${whole(totals?.conversationsToday)} conversations today`}</span>
            {onNavigate && (
              <button type="button" className="ov6-mc-btn" onClick={() => onNavigate("platform", "estate")}>
                Live architecture
              </button>
            )}
          </footer>
        </section>

        <section className="panel ov6-mc-card" aria-label="The queries behind the executive charts">
          <header className="panel-head">
            <Database size={16} aria-hidden="true" /> The network's history · KQL
            <span className="panel-sub">{hist && <span className={`chip ${fromFabric ? "chip-ok" : /could not be read/.test(hist.note ?? "") ? "chip-warn" : "chip-muted"}`} title={hist.note}>{fromFabric ? (hist.stale ? "Live history · cached" : "Live history") : /could not be read/.test(hist.note ?? "") ? "Reconnecting" : "QNBN's records"}</span>}</span>
          </header>
          <p className="ov6-mc-note">{hist ? (fromFabric ? `Read from ${hist.database ?? "NetworkOps"}${hist.workspace ? ` in ${hist.workspace}` : ""}: the executive overview's 30-day and 24-hour charts run these two fixed queries.` : hist.note) : "Reading the network's history…"}</p>
          <ul className="ov6-kql-list">
            <KqlQuery title="Faults & availability · last 30 days" kql={hist?.kql} rows={hist?.days?.length ?? null} unit="days" initiallyOpen />
            <KqlQuery title="Fibre health · last 24 hours" kql={hist?.hoursKql} rows={hist?.hours?.length ?? null} unit="hours" />
          </ul>
          <footer className="mc-cloud-foot">
            <span>{fromFabric ? `Answered in ${whole(hist.queryMs)} ms · kept 5 minutes` : "Runs on Microsoft Fabric when it is reachable"}</span>
            {hist?.links?.database && <Open href={hist.links.database}>Open in Fabric</Open>}
          </footer>
        </section>

        <section className="panel mc-feed ov6-mc-card ov6-mc-sync" aria-label="QNBN's records in Dynamics 365">
          <header className="panel-head">
            <Radio size={16} aria-hidden="true" /> QNBN in Dynamics 365 · live sync
            <span className="panel-sub">{c && <Status ok={Boolean(counts)} error={away ? `Reconnecting · ${whole(away.waiting)} waiting to sync` : c.readable && !counts ? "Reconnecting · Dynamics 365 did not answer just now" : null} label="Live" />}</span>
          </header>
          {counts && (
            <div className="mc-stats">
              <Stat value={whole(counts.openCases)} label={`Active cases${counts.p1 ? ` · ${whole(counts.p1)} P1` : ""}`} />
              <Stat value={whole(counts.services)} label="Fibre services" />
              <Stat value={whole(counts.openOrders)} label={`Open orders${counts.atRisk ? ` · ${whole(counts.atRisk)} at risk` : ""}`} />
            </div>
          )}
          {events.length ? (
            <ol>
              {events.slice(0, 6).map((e) => {
                const Icon = QNBN_ICON[e.kind] ?? Sparkles;
                return (
                  <li key={`${e.at}-${e.text}`}>
                    <Icon size={14} aria-hidden="true" />
                    <div>
                      <span>{e.text}</span>
                      <small>{e.kind === "waiting" ? "Waiting to sync" : "Written by the agents"} · {timeAgo(e.at)}</small>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="panel-empty">{away ? "Dynamics 365 is reconnecting: QNBN's own records stand in, and the agents' next changes are written there as soon as it answers." : c?.readable ? "QNBN's next case, order or invoice appears here the moment the agents write it to Dynamics 365." : c ? "Dynamics 365 is not connected (Admin › Integrations)." : "Reading the sync…"}</p>
          )}
          <footer className="mc-cloud-foot">
            <span>{away ? `${whole(away.waiting)} change${away.waiting === 1 ? "" : "s"} waiting to sync` : counts && c?.at ? `Counts from Dynamics 365, ${timeAgo(c.at)}` : "The agents write every change as it happens"}</span>
            {c?.links?.app && <Open href={c.links.app}>Open app</Open>}
          </footer>
        </section>
      </div>
    </section>
  );
}

export default function MicrosoftCloud({ config, dynamics, quota, emails, conversations, workflows, guests, onNavigate }) {
  // The Telecommunications edition keeps its executive overview to the business: what it reads is shown here.
  const telecom = useBranding()?.edition?.id === "telecom";
  const fabric = useFabricStatus(Boolean(config.fabric?.enabled));
  const envs = dynamics?.environments ?? {};
  const sales = envs.sales;
  const service = envs.service;
  const center = envs.contactCenter;
  // No links into an environment that does not answer just now (it is reconnecting).
  const open = (env, href, label = "Open") => Boolean(env && href && !env.reconnecting) && { href, label };
  const exchange = quota?.exchange;
  const viaExchange = exchange?.state === "ready";
  const sent = emails.filter((e) => e.status === "sent");
  const sentExchange = sent.filter((e) => e.transport === "exchange").length;
  const missionsToday = workflows.length;
  const tables = fabric?.totals?.tables ?? [];
  const cs = service?.totals;
  // Hand-offs live in Customer Service when the app sends them there (D365_HANDOFFS=service), else in Contact Center.
  const handoffsInService = dynamics?.handoffsIn === "service";
  const waiting = handoffsInService ? cs?.waiting : center?.totals?.active;
  const talks = sum(cs?.calls, cs?.chats) ?? sum(sales?.totals?.calls, sales?.totals?.chats);
  // Re-renders the feed's relative times.
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const headline = useMemo(
    () => [
      { label: "Rows in Microsoft Fabric", value: whole(fabric?.totals?.rows), tone: "fabric" },
      { label: "Guest bookings in Dynamics 365", value: whole(cs?.bookings ?? sales?.totals?.guests), tone: "d365" },
      { label: "AI mission cases", value: whole(cs?.cases), tone: "d365" },
      { label: "AI conversations on guest timelines", value: whole(talks), tone: "d365" },
      { label: "Sold by the AI concierge", value: qar(cs?.aiValue ?? sales?.totals?.revenue), tone: "gold" },
    ],
    [fabric, sales, cs, talks],
  );

  return (
    <div className="mc">
      <section className="mc-hero">
        <div className="mc-hero-text">
          <span className="mc-kicker"><Cloud size={14} aria-hidden="true" /> Connected Microsoft Cloud</span>
          <h2>One AI workforce, connected across the Microsoft Cloud</h2>
          <p>The agents' live footprint in Azure, Microsoft 365, Dynamics 365 and Microsoft Fabric.</p>
        </div>
        <div className="mc-hero-stats">
          {headline.map((s) => (
            <div key={s.label} className={`mc-hero-stat mc-${s.tone}`}>
              <b>{s.value}</b>
              <span>{s.label}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="mc-clouds">
        <CloudCard
          tone="azure"
          logo={Radio}
          name="Microsoft Azure"
          role="Where the agents live, listen and speak"
          status={<Status ok label="Running" />}
          stats={[
            { value: whole(conversations.length), label: "AI conversations" },
            { value: whole(missionsToday), label: "Missions" },
            { value: whole(guests.length), label: "Guests today" },
          ]}
          products={[
            [PhoneCall, "Azure Communication Services", exchange?.mailbox ? "The hotel number, agent calls, WhatsApp and SMS" : "The hotel number, agent calls, WhatsApp, SMS and email"],
            [Sparkles, "Azure AI Voice Live + Azure OpenAI", `Real-time voice (${config.models.voice}), the avatar, summaries (${config.models.notes})`],
            [BookOpenCheck, "Azure AI Search", "Hotel knowledge and each guest's profile, hybrid search"],
            [ScanFace, "Azure Document Intelligence", "Passport self check-in at the lobby avatar"],
            [ShieldCheck, "Azure Container Apps + Microsoft Entra ID", "The app and its managed identity: one identity for every service"],
          ]}
        />

        <CloudCard
          tone="m365"
          logo={Mail}
          name="Microsoft 365"
          role="The concierge's own mailbox, and approvals in Teams"
          status={<Status ok={viaExchange} waiting={exchange?.mailbox && !viaExchange ? exchange?.reason ?? "Waiting for Exchange Online" : null} label="Exchange Online" />}
          stats={[
            { value: whole(sent.length), label: "Emails delivered today" },
            { value: viaExchange ? whole(sentExchange) : exchange?.mailbox ? "Held" : "ACS", label: viaExchange ? "From the mailbox" : exchange?.mailbox ? "Until Exchange is back" : "Sending now with" },
            { value: whole(emails.filter((e) => e.status === "queued").length), label: "Waiting" },
          ]}
          products={[
            [Inbox, "Exchange Online · Microsoft Graph", exchange?.mailbox ? `Agents email from ${exchange.mailbox}, and only from it, with a copy in its Sent Items` : "Set M365_MAILBOX to send from a Microsoft 365 mailbox"],
            [ShieldCheck, "Exchange RBAC for Applications", "The app may send from this one mailbox only, with its managed identity"],
            [TeamsIcon, "Microsoft Teams · Azure Bot Service", "Approval cards the right people decide in Teams, alerts, a daily digest and the assistant in chat (Platform › Microsoft Teams)"],
            ...(exchange?.mailbox ? [] : [[MessageSquareText, "ACS Email", "Delivers every email (no Microsoft 365 mailbox is set)"]]),
          ]}
          foot={exchange?.checkedAt ? `Checked ${timeAgo(exchange.checkedAt)}` : null}
        />

        <CloudCard
          tone="d365"
          logo={Building2}
          name="Microsoft Dynamics 365"
          role="Customer Service: bookings, guests, AI cases and the Guest Relations queue"
          status={<Status ok={sales?.ok || service?.ok || center?.ok} error={[sales, service, center].find((e) => e?.error)?.error} />}
          stats={[
            { value: whole(cs?.bookings), label: "Guest bookings" },
            { value: whole(cs?.inHouse), label: "In house now" },
            { value: whole(waiting), label: "Hand-offs waiting" },
          ]}
          products={[
            [BedDouble, "Customer Service · GuestBooking table", `${whole(cs?.bookings)} bookings (${whole(cs?.live)} live from this app, synced as they change) · ${qar(cs?.bookingValue)} on the books · ${qar(cs?.aiValue)} sold by the AI · ${whole(cs?.selfCheckIns)} passport self check-ins`, service?.dashboard ? open(service, service.dashboard, "Dashboard") : open(service, service?.bookings)],
            [Workflow, "Customer Service · cases and queues", `${whole(cs?.cases)} AI mission cases (${whole(cs?.resolved)} resolved by the agents)${handoffsInService ? ` · ${whole(cs?.handoffs)} hand-offs to Guest Relations, ${whole(cs?.waiting)} waiting` : ""} · ${whole(talks)} AI conversations on timelines · ${whole(cs?.articles)} knowledge articles`, open(service, service?.view)],
            [Users, "Sales", `${whole(sales?.totals?.guests)} guests · ${qar(sales?.totals?.revenue)} of upsells won · ${whole(sales?.totals?.pipeline)} corporate deals open with ${whole(sales?.totals?.accounts)} accounts`, open(sales, sales?.view)],
            ...(handoffsInService ? [] : [[Headset, "Contact Center", `${whole(center?.totals?.cases)} hand-offs to Guest Relations · ${whole(center?.totals?.active)} waiting for a call-back`, open(center, center?.view)]]),
          ]}
          foot={cs?.at ? `Counts from Dynamics 365, ${timeAgo(cs.at)}` : sales?.totals?.at ? `Counts from Dynamics 365, ${timeAgo(sales.totals.at)}` : null}
        />

        <CloudCard
          tone="fabric"
          logo={Database}
          name="Microsoft Fabric"
          role="Real-Time Intelligence: every event, 90 days of history"
          status={<Status ok={fabric && !fabric.error} error={fabric?.error} label="Streaming" />}
          stats={[
            { value: whole(fabric?.totals?.rows), label: "Rows in the Eventhouse" },
            { value: whole(fabric?.stream?.rows), label: "Streamed since start" },
            { value: fabric?.stream?.lastAt ? timeAgo(fabric.stream.lastAt) : "–", label: "Last write" },
          ]}
          products={[
            [Database, "Eventhouse · KQL database", `${tables.length || 10} tables: telemetry, detections, missions, conversations, messages, check-ins, KPIs`],
            [BarChart3, "Real-Time Dashboard", "Live operations, the AI workforce over 90 days, energy and sustainability", fabric?.links?.dashboard && { href: fabric.links.dashboard, label: "Open" }],
            [Sparkles, "KQL queryset", "Questions to ask the hotel's data, live on stage", fabric?.links?.queryset && { href: fabric.links.queryset, label: "Open" }],
          ]}
          links={fabric?.links?.workspace ? [{ href: fabric.links.workspace, label: "Workspace" }] : []}
        />
      </div>

      {telecom && <BehindTheOverview onNavigate={onNavigate} />}

      <section className="panel mc-feed">
        <header className="panel-head">
          <Radio size={16} aria-hidden="true" /> Live in Dynamics 365
          <span className="panel-sub">{dynamics?.events?.length ? `${dynamics.events.length} latest` : ""}</span>
        </header>
        {dynamics?.events?.length ? (
          <ol>
            {dynamics.events.slice(0, 14).map((e) => {
              const Icon = EVENT_ICON[e.kind] ?? Sparkles;
              return (
                <li key={`${e.at}-${e.text}`}>
                  <Icon size={14} aria-hidden="true" />
                  <div>
                    <span>{e.text}</span>
                    <small>
                      {e.label} · {timeAgo(e.at)}
                    </small>
                  </div>
                  {e.url && <Open href={e.url}>Open</Open>}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="panel-empty">The AI's next conversation, mission or hand-off appears here the moment it reaches Dynamics 365.</p>
        )}
      </section>
    </div>
  );
}
