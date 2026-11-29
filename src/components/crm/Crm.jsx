import { useState } from "react";
import {
  Activity,
  ArrowLeftRight,
  BedDouble,
  BookOpen,
  BookUser,
  Building2,
  ContactRound,
  DoorOpen,
  ExternalLink,
  Grip,
  Headset,
  LayoutDashboard,
  LifeBuoy,
  Menu,
  NotebookPen,
  PhoneCall,
  PlaneLanding,
  TrendingUp,
  Trophy,
  Unplug,
} from "lucide-react";
import { api } from "../../api.js";
import { shortDate, timeAgo } from "../../format.js";
import { can, visibleTabs } from "../access/accessStore.js";
import { BarList, CHANNEL_LABEL, Cmd, CommandBar, Donut, DynamicsMark, ErrorNote, EventFeed, Loading, NOT_CONNECTED, NotConnected, num, PageHead, qarShort, Refresh, Sparkline, STATUS_META, updated, useCrm } from "./crmKit.jsx";
import CrmCustomers, { CustomerCard } from "./CrmCustomers.jsx";
import CrmReservations from "./CrmReservations.jsx";
import { ActivityView, CasesView, KnowledgeView, PipelineView } from "./CrmRecords.jsx";
import "./crm.css";

// The site map mirrors the hotel's own Dynamics 365 app (Al Thuraya Guest Experience).
export const SITEMAP = [
  { label: "Dashboards", items: [{ id: "overview", label: "Overview", icon: LayoutDashboard }] },
  {
    label: "Guests and bookings",
    items: [
      { id: "customers", label: "Customers 360", icon: ContactRound },
      { id: "reservations", label: "Reservations", icon: BedDouble },
    ],
  },
  {
    label: "Service and sales",
    items: [
      { id: "cases", label: "Cases", icon: LifeBuoy },
      { id: "pipeline", label: "Sales pipeline", icon: TrendingUp },
      { id: "knowledge", label: "Knowledge", icon: BookOpen },
    ],
  },
  { label: "Timeline", items: [{ id: "activity", label: "Activity", icon: Activity }] },
];
const SECTIONS = new Set(SITEMAP.flatMap((g) => g.items.map((i) => i.id)));

const LIVE = {
  live: "Connected · live",
  connecting: "Connecting to Dynamics 365…",
  down: "Dynamics 365 unreachable",
  off: "Dynamics 365 not connected",
};
// Where a Global Administrator connects Dynamics 365: opened in place when the console passes onNavigate, else by
// this address (the app opens the page from it).
const CONNECT_LINK = "?view=admin&section=integrations";
const connectLink = (onNavigate) => ({
  href: CONNECT_LINK,
  onClick: (e) => {
    if (!onNavigate || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate("admin", "integrations");
  },
});

const USES = [
  { icon: BookUser, title: "Read the guest before every call", text: "Profile, stay, preferences and the team's notes, from the guest's contact and booking." },
  { icon: PhoneCall, title: "Write the timeline", text: "Every AI call, WhatsApp, SMS and email lands on the guest's contact as an activity." },
  { icon: LifeBuoy, title: "Open and resolve cases", text: "Each mission is a case the agents resolve; hand-offs wait in the Guest Relations queue." },
  { icon: Trophy, title: "Sell upsells as opportunities", text: "Spa, dining, transfers and upgrades a guest accepts become won opportunities in Sales." },
  { icon: NotebookPen, title: "Read the hotel team's notes", text: "Notes for the AI concierge written in Dynamics 365 reach the agents within a minute." },
  { icon: ArrowLeftRight, title: "Take bookings made in Dynamics 365", text: "A booking created or changed in Dynamics 365 (or a guest's contact) is in the app within a minute, and can start a designed scenario." },
];

const IMPORT_KIND = { created: "New booking", changed: "Changed", ledger: "Ledger booking" };

/** Bookings and guest details people created or changed in Dynamics 365 that came into the app. */
function ImportsCard({ imports }) {
  return (
    <section className="crm-card crm-imports">
      <header className="crm-card-head">
        From Dynamics 365 into the app <span>two-way · checked every 30 seconds</span>
      </header>
      {imports.length ? (
        <ul className="crm-import-list">
          {imports.slice(0, 6).map((i) => (
            <li key={`${i.at}-${i.ref ?? i.guestId}`}>
              <span className={`crm-import-kind is-${i.kind}`}>{IMPORT_KIND[i.kind] ?? i.kind}</span>
              <div>
                <strong>{i.name}</strong>
                {i.ref ? ` · ${i.ref}` : ""}
                <small>{i.what}</small>
                <small>
                  by {i.by} · {timeAgo(i.at)}
                </small>
              </div>
              {i.url && (
                <a href={i.url} target="_blank" rel="noreferrer" title="Open the record in Dynamics 365" className="crm-import-open">
                  <ExternalLink size={13} aria-hidden="true" />
                </a>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="crm-muted">
          Create a booking in Dynamics 365 (Al Thuraya Guest Experience → Guest bookings → New) or change one: within a minute the guest and booking are in the app, on Hotel today and with the AI agents. Designed scenarios set to start “when a booking arrives from Dynamics 365” then run for the guest.
        </p>
      )}
    </section>
  );
}

/** The overview: what is in Dynamics 365 right now, charts, the latest writes and how the agents use the CRM. */
function Overview({ overview, links, events, imports, onGo, conversations, onOpenConversation, enabled, canConnect, onNavigate }) {
  const stats = useCrm("ledger-stats", () => api.reservationStats());
  const data = overview.data;
  const c = data?.connected ? data.counts : null;
  const tiles = c
    ? [
        { icon: ContactRound, label: "Customers", value: num(c.guests ?? c.contacts), sub: c.guests != null ? `Guests with a booking · ${num(c.contacts)} with a contact record` : "Guest contacts in Dynamics 365", go: ["customers"] },
        { icon: BedDouble, label: "Bookings in Dynamics 365", value: num(c.bookings), sub: `Guest bookings · ${qarShort(c.bookingValueQar)} booked`, go: ["reservations", { source: "dataverse" }] },
        { icon: DoorOpen, label: "In house now", value: num(c.inHouse), sub: "Checked in, per Dynamics 365", go: ["reservations", { source: "dataverse", status: "CheckedIn" }] },
        { icon: PlaneLanding, label: "Arrivals next 7 days", value: num(c.arrivalsNext7), sub: "Reserved or checked in, from today", go: ["reservations", { source: "dataverse", days: 6, arrivals: true }] },
        { icon: LifeBuoy, label: "Open cases", value: num(c.openCases), sub: `${num(c.casesResolvedToday)} resolved today`, go: ["cases"] },
        { icon: Headset, label: "Guest Relations queue", value: num(c.guestRelationsQueue), sub: "Hand-offs waiting for a person", go: ["cases"] },
        { icon: TrendingUp, label: "Pipeline value", value: qarShort(c.pipelineValueQar), sub: `${num(c.opportunitiesOpen)} open opportunities in Sales`, go: ["pipeline"] },
        { icon: Trophy, label: "Won by AI", value: qarShort(c.aiWonValueQar), sub: `${num(c.aiOpportunitiesWon)} upsells won · ${qarShort(c.aiRevenueQar)} on bookings`, go: ["pipeline"], gold: true },
      ]
    : [];
  const byStatus = c?.bookingsByStatus ? Object.entries(STATUS_META).map(([key, meta]) => ({ key, label: meta.label, value: c.bookingsByStatus[key] ?? 0, color: meta.color })) : [];
  const byChannel = c?.bookingsByChannel
    ? Object.entries(c.bookingsByChannel)
        .map(([key, value]) => ({ key, label: CHANNEL_LABEL[key] ?? key, value, color: "var(--accent-2)" }))
        .sort((a, b) => b.value - a.value)
    : [];
  const priorities = c?.casesByPriority ? [["High", "var(--bad)"], ["Normal", "var(--accent-2)"], ["Low", "oklch(from var(--accent) 0.679 0.026 h)"]].map(([key, color]) => ({ key, label: key, value: c.casesByPriority[key] ?? 0, color })) : [];
  const arrivals = (stats.data?.forecast ?? []).slice(0, 14).map((f) => ({ key: f.night, label: shortDate(f.night), value: f.arrivals ?? f.sold }));

  return (
    <>
      <PageHead title="Overview" sub={data?.connected ? `Read live from Dynamics 365 · ${data.org?.name ?? ""} · ${updated(overview.at)}` : enabled ? "Al Thuraya Guest Experience · Dynamics 365 Customer Service and Sales" : "The records the app keeps · Dynamics 365 is not connected"}>
        <CommandBar label="Overview commands">
          <Refresh state={overview} />
          <Cmd icon={LayoutDashboard} href={links?.dashboard ?? links?.app ?? null} title="The Al Thuraya · Guest experience dashboard in Dynamics 365">
            Open dashboard in Dynamics 365
          </Cmd>
          <Cmd icon={TrendingUp} href={links?.sales ?? null} title="Dynamics 365 Sales Hub">
            Sales Hub
          </Cmd>
        </CommandBar>
      </PageHead>

      {overview.error && <ErrorNote error={overview.error} onRetry={overview.reload} />}
      {!data && overview.loading && <Loading text="Reading counts from Dynamics 365…" />}
      {data && !data.connected && (enabled ? <NotConnected reason={data.reason} /> : (
        <NotConnected reason={NOT_CONNECTED}>
          These pages read Dynamics 365 Customer Service and Sales live once it is connected. Until then the app keeps its own records: its guests and their bookings are in Customers 360 and Reservations, and every conversation is on the Conversations page.
          {canConnect && (
            <>
              {" "}
              <a {...connectLink(onNavigate)}>Connect it in Admin › Integrations</a>.
            </>
          )}
        </NotConnected>
      ))}

      {c && (
        <div className="crm-kpis">
          {tiles.map((t) => (
            <button key={t.label} type="button" className={`crm-kpi${t.gold ? " is-gold" : ""}`} onClick={() => onGo(...t.go)}>
              <span className="crm-kpi-icon">
                <t.icon size={18} aria-hidden="true" />
              </span>
              <span className="crm-kpi-label">{t.label}</span>
              <span className="crm-kpi-value">{t.value}</span>
              <span className="crm-kpi-sub">{t.sub}</span>
            </button>
          ))}
        </div>
      )}

      <section className="crm-uses" aria-label="How the agents use the CRM">
        <h3>
          <DynamicsMark size={16} /> How the AI agents use the CRM
        </h3>
        <ol>
          {USES.map((u) => (
            <li key={u.title}>
              <u.icon size={16} aria-hidden="true" />
              <div>
                <strong>{u.title}</strong>
                <span>{u.text}</span>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {c && (
        <div className="crm-charts">
          <section className="crm-card">
            <header className="crm-card-head">Bookings by status</header>
            <div className="crm-donut-wrap">
              <Donut items={byStatus} value={num(c.bookings)} caption="bookings" />
              <ul className="crm-legend">
                {byStatus.map((s) => (
                  <li key={s.key}>
                    <i style={{ background: s.color }} />
                    {s.label}
                    <b>{num(s.value)}</b>
                  </li>
                ))}
              </ul>
            </div>
          </section>
          <section className="crm-card">
            <header className="crm-card-head">Bookings by channel</header>
            {byChannel.length ? <BarList items={byChannel} /> : <p className="crm-muted">No bookings yet.</p>}
          </section>
          <section className="crm-card">
            <header className="crm-card-head">
              Open cases by priority <span>{num(c.openCases)} open</span>
            </header>
            <BarList items={priorities} />
            <p className="crm-card-foot">AI missions and hand-offs to people, in Customer Service</p>
          </section>
          <section className="crm-card">
            <header className="crm-card-head">
              Arrivals · next 14 days <span>reservation ledger</span>
            </header>
            {arrivals.length > 1 ? <Sparkline points={arrivals} /> : stats.error ? <p className="crm-muted">{stats.error}</p> : <Loading text="Reading the ledger…" />}
          </section>
        </div>
      )}

      <section className="crm-card crm-feed">
        <header className="crm-card-head">
          Recent activity in Dynamics 365 <span>{events.length ? `${Math.min(events.length, 12)} latest · live` : ""}</span>
        </header>
        <EventFeed events={events} limit={12} conversations={conversations} onOpenConversation={onOpenConversation} />
      </section>
      <ImportsCard imports={imports} />
    </>
  );
}

/**
 * The CRM tab: Microsoft Dynamics 365 (Dataverse) inside the app, in the shape of a model-driven app. Customers 360
 * keeps the featured guests' full records (GuestList, GuestDetail) and adds their Dynamics 365 record beside them.
 * Without Dynamics 365 it is the records the app keeps, and its header says so (a Global Administrator can connect it).
 */
export default function Crm({ config, dynamics, section, onSection, guests, conversations, selectedGuestId, onSelectGuest, activeGuestId, conversationCounts, busy, onAddGuest, onEditGuest, onCall, onConcierge, onOpenConversation, onNavigate }) {
  const enabled = Boolean(config.dynamics?.enabled);
  const overview = useCrm("overview", (fresh) => (enabled ? api.crmOverview(fresh) : Promise.resolve({ connected: false, reason: NOT_CONNECTED, recent: [] })), { every: 60_000, keep: true });
  const [card, setCard] = useState(null);
  const [preset, setPreset] = useState(null);
  const [collapsed, setCollapsed] = useState(() => window.matchMedia?.("(max-width: 1680px)").matches ?? false);
  // The site map without the items an administrator hid (Admin › Pages & tabs); a hidden item gives way to the first shown.
  const shownGroups = SITEMAP.map((g) => ({ ...g, items: visibleTabs("guests", g.items) })).filter((g) => g.items.length);
  const sitemap = shownGroups.length ? shownGroups : SITEMAP;
  const shownIds = sitemap.flatMap((g) => g.items.map((i) => i.id));
  const current = SECTIONS.has(section) && shownIds.includes(section) ? section : shownIds.includes("overview") ? "overview" : shownIds[0];
  const org = overview.data?.org ?? null;
  const links = org?.links ?? null;
  const live = !enabled ? "off" : overview.data?.connected ? "live" : overview.data || overview.error ? "down" : "connecting";
  const events = dynamics?.events?.length ? dynamics.events : (overview.data?.recent ?? []);
  const canConnect = can("integrations.manage");

  const go = (id, filters = null) => {
    setPreset(filters ? { ...filters, n: Date.now() } : null);
    onSection(id);
  };
  const openGuest = (id) => {
    setCard(null);
    onSelectGuest(id);
    go("customers");
  };

  return (
    <section className="crm" aria-label={enabled ? "CRM · Dynamics 365" : "CRM · the records the app keeps"}>
      {enabled ? (
      <header className="crm-bar">
        {org ? (
          <a className="crm-waffle" href={`${org.url}/apps`} target="_blank" rel="noreferrer" title="The organisation's Dynamics 365 apps" aria-label="App launcher">
            <Grip size={18} aria-hidden="true" />
          </a>
        ) : (
          <span className="crm-waffle" aria-hidden="true">
            <Grip size={18} />
          </span>
        )}
        <DynamicsMark size={22} />
        <span className="crm-brand">Dynamics 365</span>
        <span className="crm-bar-sep" aria-hidden="true" />
        <span className="crm-bar-app">{org?.product ?? "Customer Service"}</span>
        <span className="crm-bar-dot" aria-hidden="true">
          ·
        </span>
        <span className="crm-bar-app crm-bar-app-name">{org?.appName ?? "Al Thuraya Guest Experience"}</span>
        <div className="crm-bar-right">
          {org && (
            <span className="crm-org" title={`${org.name} · ${org.host}${org.version ? ` · version ${org.version}` : ""}${org.geo ? ` · ${org.geo}` : ""}`}>
              <Building2 size={14} aria-hidden="true" />
              {org.name}
              {org.uniqueName !== org.name && <small>{org.uniqueName}</small>}
            </span>
          )}
          <span className={`crm-live is-${live}`} role="status" title={live === "down" ? (overview.data?.reason ?? overview.error ?? "") : "Every page reads Dynamics 365 live (answers kept up to 30 seconds)"}>
            <span className="crm-live-dot" aria-hidden="true" />
            {LIVE[live]}
          </span>
          {org?.appUrl && (
            <a className="crm-bar-open" href={org.dashboardUrl ?? org.appUrl} target="_blank" rel="noreferrer" title="Open the Al Thuraya Guest Experience app in Dynamics 365">
              <ExternalLink size={14} aria-hidden="true" /> Open in Dynamics 365
            </a>
          )}
        </div>
      </header>
      ) : (
        <header className="crm-bar is-local">
          <span className="crm-waffle" aria-hidden="true">
            <Grip size={18} />
          </span>
          <span className="crm-brand">CRM</span>
          <span className="crm-bar-sep" aria-hidden="true" />
          <span className="crm-bar-app">The records the app keeps</span>
          <div className="crm-bar-right">
            <span className="crm-live is-off" role="status" title="These are the app's own records: its guests, their bookings and every conversation, kept current by the agents">
              <span className="crm-live-dot" aria-hidden="true" />
              {LIVE.off}
            </span>
            {canConnect && (
              <a className="crm-bar-open" {...connectLink(onNavigate)} title="Admin › Integrations › Dynamics 365">
                <Unplug size={14} aria-hidden="true" /> Connect it in Admin › Integrations
              </a>
            )}
          </div>
        </header>
      )}

      <div className={`crm-body${collapsed ? " is-collapsed" : ""}`}>
        <nav className="crm-nav" aria-label="CRM site map">
          <button type="button" className="crm-nav-toggle" onClick={() => setCollapsed((v) => !v)} aria-label={collapsed ? "Expand the site map" : "Collapse the site map"} aria-expanded={!collapsed}>
            <Menu size={16} aria-hidden="true" />
          </button>
          {sitemap.map((group) => (
            <div key={group.label} className="crm-nav-group">
              <span className="crm-nav-title">{group.label}</span>
              {group.items.map((item) => (
                <button key={item.id} type="button" className="crm-nav-item" aria-current={current === item.id ? "page" : undefined} onClick={() => go(item.id)} title={collapsed ? item.label : undefined}>
                  <item.icon size={16} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          ))}
          <p className="crm-nav-foot">{enabled ? "Read live from Dynamics 365" : "The app's own records"}</p>
        </nav>

        <div className={`crm-main${current === "customers" ? " is-fixed" : ""}`}>
          {current === "overview" && <Overview overview={overview} links={links} events={events} imports={dynamics?.imports ?? []} onGo={go} conversations={conversations} onOpenConversation={onOpenConversation} enabled={enabled} canConnect={canConnect} onNavigate={onNavigate} />}
          {current === "customers" && (
            <CrmCustomers
              config={config}
              dynamics={dynamics}
              enabled={enabled}
              links={links}
              guests={guests}
              conversations={conversations}
              selectedGuestId={selectedGuestId}
              onSelectGuest={onSelectGuest}
              activeGuestId={activeGuestId}
              conversationCounts={conversationCounts}
              busy={busy}
              onAddGuest={onAddGuest}
              onEditGuest={onEditGuest}
              onCall={onCall}
              onConcierge={onConcierge}
              onOpenConversation={onOpenConversation}
              onOpenCard={setCard}
            />
          )}
          {current === "reservations" && <CrmReservations key={preset?.n ?? "reservations"} config={config} enabled={enabled} links={links} initial={preset} onOpenCard={setCard} />}
          {current === "cases" && <CasesView enabled={enabled} links={links} />}
          {current === "pipeline" && <PipelineView enabled={enabled} links={links} />}
          {current === "knowledge" && <KnowledgeView enabled={enabled} links={links} />}
          {current === "activity" && <ActivityView enabled={enabled} links={links} events={events} conversations={conversations} onOpenConversation={onOpenConversation} />}
        </div>
      </div>

      {card && <CustomerCard key={card.ref} target={card} guests={guests} enabled={enabled} onClose={() => setCard(null)} onOpenGuest={openGuest} onOpenConversation={onOpenConversation} />}
    </section>
  );
}
