import { useState } from "react";
import { ChevronRight, Database, ExternalLink, FolderOpen, Grip, Landmark, LayoutGrid, Menu, Radio, SquareTerminal, Unplug, WandSparkles } from "lucide-react";
import { api } from "../../api.js";
import { visibleTabs } from "../access/accessStore.js";
import { Builder, MyReports, refineSaved, SavedReport } from "./FabricBuilder.jsx";
import { editor, Explore, QueryEditor, Realtime, Workspace } from "./FabricData.jsx";
import { ReportGallery, ReportView } from "./FabricReports.jsx";
import { FabricMark, useFab } from "./fabKit.jsx";
import "./fabric.css";

// The item list mirrors a Fabric workspace: the workspace, the Eventhouse's data, the real-time hub and the reports.
export const FABRIC_SITEMAP = [
  { label: "Workspace", items: [{ id: "workspace", label: "Workspace", sub: "Items, tables and rows arriving", icon: LayoutGrid }] },
  {
    label: "Real-Time Intelligence",
    items: [
      { id: "explore", label: "Explore data", sub: "Tables, schema and sample rows", icon: Database },
      { id: "query", label: "KQL queryset", sub: "Read-only KQL editor", icon: SquareTerminal },
      { id: "realtime", label: "Real-time hub", sub: "Rows streaming in now", icon: Radio },
    ],
  },
  {
    label: "Reports",
    items: [
      { id: "reports", label: "Report gallery", sub: "22 reports by audience", icon: Landmark },
      { id: "mine", label: "My reports", sub: "Reports built with AI and saved", icon: FolderOpen },
      { id: "builder", label: "Build with AI", sub: "Describe a report, the AI builds it", icon: WandSparkles },
    ],
  },
];
const SECTIONS = new Set(FABRIC_SITEMAP.flatMap((g) => g.items.map((i) => i.id)));
const DAYS_KEY = "fabric-days";

/** The section and its argument: "report:gm-brief", "saved:mine-1a2b3c4d", "table:FolioPostings". */
const parse = (section) => {
  const [kind, arg] = String(section ?? "").split(":");
  if (kind === "report" && arg) return { nav: "reports", kind, arg };
  if (kind === "saved" && arg) return { nav: "mine", kind, arg };
  if (kind === "table") return { nav: "explore", kind: "explore", arg };
  return { nav: SECTIONS.has(kind) ? kind : "workspace", kind: SECTIONS.has(kind) ? kind : "workspace", arg: null };
};

/** The site map without the items an administrator hid (Admin › Pages & tabs); a hidden item gives way to the first shown. */
function shownSitemap(where) {
  const groups = FABRIC_SITEMAP.map((g) => ({ ...g, items: visibleTabs("fabric", g.items) })).filter((g) => g.items.length);
  const first = groups[0]?.items[0]?.id;
  const shown = groups.some((g) => g.items.some((i) => i.id === where.nav));
  return { groups: groups.length ? groups : FABRIC_SITEMAP, where: shown || !first ? where : { nav: first, kind: first, arg: null } };
}

function NotConnected() {
  return (
    <div className="fab-page fab-off">
      <Unplug size={28} aria-hidden="true" />
      <h2>Microsoft Fabric isn't connected in this environment</h2>
      <p>
        Set <code>FABRIC_QUERY_URI</code> (the Eventhouse's query URI) and <code>FABRIC_DATABASE</code> in the app's settings. The app then streams every mission, conversation, booking and sensor reading to the Eventhouse, and this tab reads it back: the workspace, the data explorer, the KQL editor, the real-time hub and the reports.
      </p>
    </div>
  );
}

/** A catalogue report for a period, with "Summarize with AI". */
function CatalogueReport({ id, days, onDays, onBack }) {
  const state = useFab(`report:${id}:${days}`, (fresh) => api.fabricReport(id, days, fresh), { keep: true });
  return <ReportView state={state} days={days} onDays={onDays} onBack={onBack} summarize={(fresh) => api.fabricSummary(id, days, fresh)} />;
}

/**
 * The Fabric tab: Microsoft Fabric inside the app, shaped like a Fabric workspace (app bar, item list, command bars):
 * the Eventhouse's tables and rows, a read-only KQL editor, the rows streaming in, and the reports with AI on top.
 */
export default function Fabric({ config, section, onSection }) {
  const enabled = Boolean(config.fabric?.enabled);
  const links = config.fabric?.links ?? {};
  const ws = useFab("workspace", () => api.fabricWorkspace(), { every: 30_000, keep: true, skip: !enabled });
  const catalogue = useFab("catalogue", () => api.fabricReports(), { keep: true, skip: !enabled });
  const saved = useFab("saved", () => api.fabricSaved(), { keep: true, skip: !enabled });
  const [days, setDaysState] = useState(() => Number(sessionStorage.getItem(DAYS_KEY)) || 30);
  const [collapsed, setCollapsed] = useState(() => window.matchMedia?.("(max-width: 1440px)").matches ?? false);
  const setDays = (d) => {
    sessionStorage.setItem(DAYS_KEY, String(d));
    setDaysState(d);
  };
  const { groups: sitemap, where } = shownSitemap(parse(section));
  const go = (id) => onSection(id);
  const data = ws.data;
  const capacity = data?.capacity;
  const rate = Math.round(data?.nowPerMinute ?? 0);
  const live = !enabled ? "off" : data ? (data.stale ? "down" : "live") : ws.error ? "down" : "connecting";
  const current = FABRIC_SITEMAP.flatMap((g) => g.items).find((i) => i.id === where.nav);
  const reportTitle = where.kind === "report" ? catalogue.data?.reports.find((r) => r.id === where.arg)?.title : where.kind === "saved" ? saved.data?.find((r) => r.id === where.arg)?.title : null;

  return (
    <section className="fab" aria-label="Microsoft Fabric">
      <header className="fab-bar">
        {links.workspace ? (
          <a className="fab-waffle" href={links.workspace} target="_blank" rel="noreferrer" title="The workspace in the Fabric portal" aria-label="Open the workspace in the Fabric portal">
            <Grip size={18} aria-hidden="true" />
          </a>
        ) : (
          <span className="fab-waffle" aria-hidden="true">
            <Grip size={18} />
          </span>
        )}
        <FabricMark size={22} />
        <span className="fab-brand">Microsoft Fabric</span>
        <span className="fab-bar-sep" aria-hidden="true" />
        <span className="fab-crumbs">
          <span className="fab-crumb-ws">{config.fabric?.workspace ?? data?.workspace?.name ?? "Workspace"}</span>
          <ChevronRight size={14} aria-hidden="true" />
          <span className="fab-crumb">{reportTitle ?? current?.label}</span>
        </span>
        <div className="fab-bar-right">
          {capacity && (capacity.sku || capacity.region) && (
            <span className="fab-capacity" title={`Fabric capacity${capacity.name ? ` ${capacity.name}` : ""}${capacity.state ? ` · ${capacity.state}` : ""}`}>
              {[capacity.sku, capacity.region].filter(Boolean).join(" · ")}
            </span>
          )}
          <span className={`fab-live is-${live}`} role="status" title={live === "down" ? (ws.error ?? "Showing the last good read") : "Rows arriving in the Eventhouse, all tables (last 5 minutes)"}>
            <span className="fab-live-dot" aria-hidden="true" />
            {live === "live" ? `Streaming · ${rate.toLocaleString("en-US")} rows/min` : live === "connecting" ? "Connecting to Fabric…" : live === "down" ? "Fabric unreachable" : "Not connected"}
          </span>
          {links.workspace && (
            <a className="fab-bar-open" href={links.workspace} target="_blank" rel="noreferrer" title="Open the workspace in the Fabric portal (you sign in to Fabric)">
              <ExternalLink size={14} aria-hidden="true" /> Open in Fabric
            </a>
          )}
        </div>
      </header>

      <div className={`fab-body${collapsed ? " is-collapsed" : ""}`}>
        <nav className="fab-nav" aria-label="Fabric items">
          <button type="button" className="fab-nav-toggle" onClick={() => setCollapsed((v) => !v)} aria-label={collapsed ? "Expand the item list" : "Collapse the item list"} aria-expanded={!collapsed}>
            <Menu size={16} aria-hidden="true" />
          </button>
          {sitemap.map((group) => (
            <div key={group.label} className="fab-nav-group">
              <span className="fab-nav-title">{group.label}</span>
              {group.items.map((item) => (
                <button key={item.id} type="button" className="fab-nav-item" aria-current={where.nav === item.id ? "page" : undefined} onClick={() => go(item.id)} title={collapsed ? item.label : item.sub}>
                  <item.icon size={16} aria-hidden="true" />
                  <span>{item.label}</span>
                  {item.id === "mine" && saved.data?.length > 0 && <small className="fab-count">{saved.data.length}</small>}
                </button>
              ))}
            </div>
          ))}
          <p className="fab-nav-foot">
            {data ? `${data.database} · ${data.totals?.tables ?? 0} tables` : (config.fabric?.database ?? "")}
            <br />
            Read live from the Eventhouse
          </p>
        </nav>

        <main className="fab-main">
          {!enabled && <NotConnected />}
          {enabled && where.kind === "workspace" && <Workspace ws={ws} links={links} onTable={(name) => go(`table:${name}`)} onSection={go} />}
          {enabled && where.kind === "explore" && (
            <Explore
              table={where.arg}
              onTable={(name) => go(`table:${name}`)}
              onQuery={(kql) => {
                editor.kql = kql;
                go("query");
              }}
            />
          )}
          {enabled && where.kind === "query" && <QueryEditor functions={data?.functions ?? []} edition={config.industry?.id} />}
          {enabled && where.kind === "realtime" && <Realtime />}
          {enabled && where.kind === "reports" && <ReportGallery catalogue={catalogue.data} mine={saved.data} onOpen={(id) => go(`report:${id}`)} onOpenSaved={(id) => go(`saved:${id}`)} edition={config.industry?.id} onBuild={() => go("builder")} />}
          {enabled && where.kind === "reports" && catalogue.error && !catalogue.data && <p className="fab-muted">{catalogue.error}</p>}
          {enabled && where.kind === "report" && <CatalogueReport key={where.arg} id={where.arg} days={days} onDays={setDays} onBack={() => go("reports")} />}
          {enabled && where.kind === "mine" && <MyReports list={saved} onOpen={(id) => go(`saved:${id}`)} onBuild={() => go("builder")} onRefine={(id) => api.fabricReport(id, days).then((r) => { refineSaved(r); go("builder"); })} />}
          {enabled && where.kind === "saved" && (
            <SavedReport
              key={where.arg}
              id={where.arg}
              days={days}
              onDays={setDays}
              onBack={() => go("mine")}
              onRefine={(report) => {
                refineSaved(report);
                go("builder");
              }}
            />
          )}
          {enabled && where.kind === "builder" && <Builder onSaved={saved.reload} onOpenSaved={(id) => go(`saved:${id}`)} edition={config.industry?.id} />}
        </main>
      </div>
    </section>
  );
}
