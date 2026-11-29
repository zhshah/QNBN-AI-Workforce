// Publishes the hotel's Real-Time Dashboard and KQL queryset to the Fabric workspace (creates them, or updates them in
// place). Uses your Azure CLI sign-in locally. Safe to run again.
//   node --env-file=.env scripts/fabric-dashboard.js [--workspace <id>] [--uri <query URI>] [--db <name>] [--dbid <KQL database id>]
//   --out <file>: only write the dashboard definition to a file (to check it against the dashboard JSON schema).
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { config } from "../server/config.js";
import { getToken } from "../server/azure.js";
import { FabricClient } from "../server/fabric.js";

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const workspace = arg("workspace", config.fabric.workspaceId);
const clusterUri = arg("uri", config.fabric.queryUri);
const dbName = arg("db", config.fabric.database);
const dbId = arg("dbid", config.fabric.databaseId);
if (!workspace || !clusterUri || !dbName || !dbId) {
  console.error("Needs FABRIC_WORKSPACE_ID, FABRIC_QUERY_URI, FABRIC_DATABASE and FABRIC_DATABASE_ID (or --workspace --uri --db --dbid).");
  process.exit(1);
}
const API = "https://api.fabric.microsoft.com/v1";
const DASHBOARD_NAME = "Al Thuraya - Agentic Hotel Operations (live)";
const QUERYSET_NAME = "Al Thuraya - Ask the hotel's data";

async function fabricApi(method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await getToken("https://api.fabric.microsoft.com/.default")}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 202) {
    // A long-running operation: wait for it, then read its result.
    const location = response.headers.get("location");
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, Number(response.headers.get("retry-after") ?? 2) * 1000));
      const poll = await fetch(location, { headers: { Authorization: `Bearer ${await getToken("https://api.fabric.microsoft.com/.default")}` } });
      const state = await poll.json().catch(() => ({}));
      if (state.status === "Succeeded") {
        const result = await fetch(`${location}/result`, { headers: { Authorization: `Bearer ${await getToken("https://api.fabric.microsoft.com/.default")}` } });
        return result.ok ? result.json().catch(() => ({})) : {};
      }
      if (state.status === "Failed") throw new Error(`${method} ${path} failed: ${JSON.stringify(state.error ?? state)}`);
    }
    throw new Error(`${method} ${path} did not finish`);
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} returned HTTP ${response.status}: ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : {};
}

const part = (path, json) => ({ path, payload: Buffer.from(JSON.stringify(json, null, 2)).toString("base64"), payloadType: "InlineBase64" });

// ---- the dashboard ----
const ds = randomUUID();
const queries = [];
const tiles = [];
const pages = [];
const axes = (label = "") => ({ base: { id: "-1", label, columns: [], yAxisMaximumValue: null, yAxisMinimumValue: null, yAxisScale: "linear", horizontalLines: [] }, additional: [], showMultiplePanels: false });
const chart = ({ label = "", x = null, y = null, series = null, legend = "bottom" } = {}) => ({
  multipleYAxes: axes(label),
  hideLegend: false,
  legendLocation: legend,
  xColumnTitle: "",
  xColumn: x,
  yColumns: y,
  seriesColumns: series,
  xAxisScale: "linear",
  verticalLine: "",
  crossFilterDisabled: false,
  drillthroughDisabled: false,
  crossFilter: [],
  drillthrough: [],
});
const VISUAL = {
  card: () => ({ multiStat__textSize: "auto", multiStat__valueColumn: null, colorRulesDisabled: true, colorRules: [] }),
  table: () => ({ table__enableRenderLinks: true, colorRulesDisabled: true, colorRules: [], crossFilterDisabled: false, drillthroughDisabled: false, crossFilter: [], drillthrough: [], table__renderLinks: [] }),
  pie: () => ({ hideLegend: false, legendLocation: "right", xColumn: null, yColumns: null, seriesColumns: null, crossFilterDisabled: false, drillthroughDisabled: false, labelDisabled: false, pie__label: ["name", "percentage"], tooltipDisabled: false, pie__tooltip: ["name", "percentage", "value"], pie__orderBy: "size", pie__kind: "donut", pie__topNSlices: null, crossFilter: [], drillthrough: [] }),
};

function page(name) {
  const id = randomUUID();
  pages.push({ name, id });
  return id;
}

function tile(pageId, title, visualType, [x, y, width, height], text, options = {}) {
  const queryId = randomUUID();
  queries.push({ id: queryId, dataSource: { kind: "inline", dataSourceId: ds }, text, usedVariables: [] });
  tiles.push({ id: randomUUID(), title, visualType, pageId, layout: { x, y, width, height }, queryRef: { kind: "query", queryId }, visualOptions: VISUAL[visualType]?.() ?? chart(options) });
}

function note(pageId, [x, y, width, height], markdownText) {
  tiles.push({ id: randomUUID(), title: "", visualType: "markdownCard", pageId, layout: { x, y, width, height }, markdownText, visualOptions: {} });
}

// Page 1: live operations.
const live = page("Live operations");
note(
  live,
  [0, 0, 24, 2],
  "### Al Thuraya Grand Hotel & Resorts · agentic AI operations, live\nStreamed every 30 seconds by the concierge app (Azure Container Apps, managed identity, Kusto streaming ingestion) into this Eventhouse, on top of 90 days of history. IoT plant telemetry · AI detections · multi-agent missions · AI conversations · passport self check-ins (Azure AI Document Intelligence).",
);
tile(live, "IoT readings today", "card", [0, 2, 4, 3], "HotelTelemetry()\n| where Timestamp >= HotelDayStart()\n| count");
tile(live, "Hotel load now (kW)", "card", [4, 2, 4, 3], "HotelPlant()\n| top 1 by Timestamp desc\n| project ['Load (kW)'] = round(LoadKw)");
tile(live, "Open AI detections", "card", [8, 2, 4, 3], 'HotelDetections()\n| summarize arg_max(Timestamp, State) by DetectionId\n| where State == "open"\n| count');
tile(live, "AI missions · last 24 h", "card", [12, 2, 4, 3], "HotelMissionEvents()\n| where Timestamp > ago(24h)\n| summarize Missions = dcount(MissionId)");
tile(live, "AI conversations · last 24 h", "card", [16, 2, 4, 3], "HotelConversations()\n| where Timestamp > ago(24h)\n| count");
tile(live, "Passport check-ins · last 24 h", "card", [20, 2, 4, 3], 'HotelCheckIns()\n| where Timestamp > ago(24h) and Method has "Passport" and Result == "checked_in"\n| count');
tile(live, "Energy flows · last 24 hours (kW)", "line", [0, 5, 12, 7], "HotelPlant()\n| where Timestamp > ago(24h)\n| summarize Load = avg(LoadKw), Grid = avg(GridKw), Solar = avg(SolarKw), Chillers = avg(ChillerKw) by bin(Timestamp, 10m)\n| order by Timestamp asc", { label: "kW" });
tile(live, "Chiller vibration · last 7 days (mm/s, hourly)", "line", [12, 5, 12, 7], 'HotelTelemetry()\n| where Timestamp > ago(7d) and Metric == "vibration"\n| summarize Vibration = round(avg(Value), 2) by bin(Timestamp, 1h), Asset\n| order by Timestamp asc', { label: "mm/s", series: ["Asset"] });
tile(live, "AI detections · latest state", "table", [0, 12, 14, 7], 'HotelDetections()\n| where Timestamp > ago(90d)\n| summarize arg_max(Timestamp, *) by DetectionId, MissionId\n| where State != "resolved" or Timestamp > ago(7d)\n| project Updated = Timestamp, Detection = Title, Asset = AssetId, Category, Severity, State, ["Value (QAR)"] = ValueQar, Confidence, Mission = MissionId\n| order by Updated desc\n| take 15');
tile(live, "Diesel in the tank · 30 days (L)", "line", [14, 12, 10, 7], "HotelPlant()\n| where Timestamp > ago(30d)\n| summarize Diesel = round(avg(DieselLitres)) by bin(Timestamp, 2h)\n| order by Timestamp asc", { label: "litres" });
tile(live, "Live telemetry feed", "table", [0, 19, 24, 6], 'Telemetry\n| where Source == "live"\n| top 25 by Timestamp desc\n| project Timestamp, Asset, Reading = Label, Value, Unit, State');

// Page 2: the AI workforce over 90 days.
const work = page("AI workforce · 90 days");
tile(work, "AI missions · 90 days", "card", [0, 0, 5, 3], "HotelKpis()\n| summarize Missions = sum(AiMissions)");
tile(work, "Staff hours returned · 90 days", "card", [5, 0, 5, 3], "HotelKpis()\n| summarize Hours = round(sum(StaffHoursReturned))");
tile(work, "AI conversations · 90 days", "card", [10, 0, 5, 3], "HotelKpis()\n| summarize Conversations = sum(AiConversations)");
tile(work, "Passport self check-ins since launch", "card", [15, 0, 5, 3], "HotelKpis()\n| summarize SelfCheckIns = sum(SelfCheckIns)");
tile(work, "Positive sentiment · 30 days", "card", [20, 0, 4, 3], "HotelKpis()\n| top 30 by Date desc\n| summarize ['Positive %'] = round(avg(PositiveSentimentPct), 1)");
tile(work, "AI missions per day, by type", "stackedcolumn", [0, 3, 14, 8], "HotelMissions()\n| where Timestamp > ago(90d)\n| summarize Missions = count() by Day = startofday(Timestamp + 3h), Label\n| order by Day asc", { label: "missions", series: ["Label"] });
tile(work, "Staff hours returned per week", "column", [14, 3, 10, 8], "HotelKpis()\n| summarize Hours = round(sum(StaffHoursReturned)) by Week = startofweek(Date)\n| order by Week asc", { label: "hours" });
tile(work, "Conversations by channel · 30 days", "pie", [0, 11, 8, 8], "HotelConversations()\n| where Timestamp > ago(30d)\n| summarize Conversations = count() by Channel");
tile(work, "Passport self check-in share of arrivals (%)", "line", [8, 11, 8, 8], "HotelKpis()\n| where Arrivals > 0\n| project Date, ['Self check-in %'] = round(100.0 * SelfCheckIns / Arrivals, 1)\n| order by Date asc", { label: "%" });
tile(work, "Check-ins by nationality · 30 days", "bar", [16, 11, 8, 8], "HotelCheckIns()\n| where Timestamp > ago(30d)\n| summarize Guests = count() by Nationality\n| top 12 by Guests", { label: "guests" });
tile(work, "Missions led by each AI agent · 30 days", "bar", [0, 19, 8, 7], "HotelMissions()\n| where Timestamp > ago(30d)\n| summarize Missions = count() by Agent = Lead\n| order by Missions desc", { label: "missions" });
tile(work, "Mission steps · live", "table", [8, 19, 16, 7], "HotelMissionEvents()\n| where Timestamp > ago(2d) and isnotempty(Step)\n| top 25 by Timestamp desc\n| project Timestamp, Mission = Label, Step = StepTitle, Status = StepStatus, Agent = Actor, MissionId");

// Page 3: energy and sustainability.
const energy = page("Energy & sustainability");
tile(energy, "Energy per day (kWh)", "column", [0, 0, 12, 8], "HotelKpis()\n| project Date, ['Total (kWh)'] = EnergyKwh, ['Solar (kWh)'] = SolarKwh\n| order by Date asc", { label: "kWh" });
tile(energy, "Energy per occupied room (kWh)", "line", [12, 0, 12, 8], "HotelKpis()\n| project Date, ['kWh per occupied room'] = round(EnergyKwh / RoomsSold, 1)\n| order by Date asc", { label: "kWh / room" });
tile(energy, "Outdoor temperature and cooling load · 30 days", "line", [0, 8, 12, 8], "HotelPlant()\n| where Timestamp > ago(30d)\n| summarize ['Outdoor (°C)'] = round(avg(OutdoorC), 1), ['Cooling load (%)'] = round(avg(CoolingLoadPct), 1) by bin(Timestamp, 3h)\n| order by Timestamp asc");
tile(energy, "CO₂ from the grid per day (kg)", "column", [12, 8, 12, 8], "HotelKpis()\n| project Date, ['CO₂ (kg)'] = Co2Kg\n| order by Date asc", { label: "kg" });

// Schema 85 (https://dataexplorer.azure.com/static/d/schema/85/dashboard.json): Fabric no longer migrates dashboards as
// old as schema 63, which then fail to open with "Missing migration for dashboard version 63".
const dashboard = {
  schema_version: 85,
  title: DASHBOARD_NAME,
  autoRefresh: { enabled: true, defaultInterval: "30s", minInterval: "30s" },
  baseQueries: [],
  tiles,
  dataSources: [{ kind: "kusto-trident", clusterUri, databaseArtifactId: dbId, database: dbId, name: dbName, id: ds, workspace }],
  pages,
  parameters: [],
  queries,
  embeddedApps: [],
};
if (arg("out")) {
  await writeFile(arg("out"), JSON.stringify(dashboard, null, 2));
  console.log(`wrote ${arg("out")}`);
  process.exit(0);
}

// ---- the queryset: questions a presenter can run live ----
const qds = randomUUID();
const QUESTIONS = [
  ["What is in the Eventhouse", "union withsource=Table Telemetry, PlantState, Detections, MissionEvents, Missions, Conversations, Messages, CheckIns, DailyKpis, Assets\n| summarize Rows = count(), Live = countif(Source == \"live\") by Table\n| order by Rows desc"],
  ["Chiller 2: vibration against its 30-day baseline", 'HotelTelemetry()\n| where AssetId == "chiller-2" and Metric == "vibration" and Timestamp > ago(30d)\n| summarize Daily = avg(Value) by Day = startofday(Timestamp + 3h)\n| extend Baseline = toscalar(HotelTelemetry() | where AssetId == "chiller-2" and Metric == "vibration" and Timestamp between (ago(30d) .. ago(7d)) | summarize avg(Value))\n| extend ["x baseline"] = round(Daily / Baseline, 2)\n| order by Day asc\n| render timechart'],
  ["Anomaly detection on the chiller plant (series_decompose_anomalies)", 'HotelTelemetry()\n| where Kind == "chiller" and Metric == "vibration" and Timestamp > ago(14d)\n| make-series Vibration = avg(Value) default = 0 on Timestamp step 1h by Asset\n| extend (Anomalies, Score, Baseline) = series_decompose_anomalies(Vibration, 2.5)\n| render anomalychart with (anomalycolumns = Anomalies)'],
  ["Live: the last minutes of telemetry", 'Telemetry\n| where Source == "live" and Timestamp > ago(10m)\n| summarize Latest = arg_max(Timestamp, Value, Unit, State) by Asset, Label\n| order by Asset asc'],
  ["The AI workforce: missions and staff hours per week", "HotelKpis()\n| summarize Missions = sum(AiMissions), ['Staff hours returned'] = round(sum(StaffHoursReturned)) by Week = startofweek(Date)\n| order by Week asc\n| render columnchart"],
  ["Passport self check-in: speed against the front desk", 'HotelCheckIns()\n| where Timestamp > ago(30d) and Result == "checked_in"\n| summarize Guests = count(), ["Median seconds"] = percentile(DurationSec, 50) by Method'],
  ["Which incidents did the agents fix, and what did it save", 'HotelDetections()\n| summarize arg_max(Timestamp, *) by DetectionId, MissionId\n| where State in ("resolved", "scheduled")\n| summarize Incidents = count(), ["Value protected (QAR)"] = sum(ValueQar) by Category\n| order by ["Value protected (QAR)"] desc'],
  ["Energy per occupied room, week by week", "HotelKpis()\n| summarize kWh = sum(EnergyKwh), Rooms = sum(RoomsSold) by Week = startofweek(Date)\n| extend ['kWh per occupied room'] = round(kWh / Rooms, 1)\n| order by Week asc\n| render linechart"],
];
const queryset = {
  queryset: {
    version: "1.0.0",
    dataSources: [{ id: qds, clusterUri, type: "AzureDataExplorer", databaseName: dbId }],
    tabs: QUESTIONS.map(([title, content]) => ({ id: randomUUID(), title, content, dataSourceId: qds })),
  },
};

// Every tile's and every question's KQL must run against the database before anything is published.
const kusto = new FabricClient({ queryUri: clusterUri, database: dbName });
const checks = [...queries.map((q) => [tiles.find((t) => t.queryRef?.queryId === q.id)?.title ?? q.id, q.text]), ...QUESTIONS];
let failed = 0;
for (const [title, text] of checks) {
  try {
    const rows = await kusto.query(text.replace(/\n\| render[\s\S]*$/, ""));
    console.log(`  ok   ${title} (${rows.length} rows)`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL ${title}: ${error.message.slice(0, 300)}`);
  }
}
if (failed) {
  console.error(`${failed} queries failed: nothing published.`);
  process.exit(1);
}

async function publish(collection, displayName, description, parts) {
  const items = (await fabricApi("GET", `/workspaces/${workspace}/${collection}`)).value ?? [];
  const existing = items.find((i) => i.displayName === displayName);
  if (existing) {
    await fabricApi("POST", `/workspaces/${workspace}/${collection}/${existing.id}/updateDefinition`, { definition: { parts } });
    console.log(`updated ${collection} ${displayName}: ${existing.id}`);
    return existing.id;
  }
  const created = await fabricApi("POST", `/workspaces/${workspace}/${collection}`, { displayName, description, definition: { parts } });
  const id = created.id ?? (await fabricApi("GET", `/workspaces/${workspace}/${collection}`)).value.find((i) => i.displayName === displayName)?.id;
  console.log(`created ${collection} ${displayName}: ${id}`);
  return id;
}

const dashboardId = await publish("kqlDashboards", DASHBOARD_NAME, "Live hotel operations from the agentic AI concierge app: IoT telemetry, AI detections, multi-agent missions, conversations and passport self check-ins.", [part("RealTimeDashboard.json", dashboard)]);
const querysetId = await publish("kqlQuerysets", QUERYSET_NAME, "Questions to ask the hotel's 90 days of operational data, live.", [part("RealTimeQueryset.json", queryset)]);
// The probe item from setting this up.
for (const item of (await fabricApi("GET", `/workspaces/${workspace}/kqlDashboards`)).value ?? []) {
  if (item.displayName.startsWith("Schema probe")) {
    await fabricApi("DELETE", `/workspaces/${workspace}/kqlDashboards/${item.id}`);
    console.log(`removed ${item.displayName}`);
  }
}
console.log(`FABRIC_DASHBOARD_ID=${dashboardId}`);
console.log(`FABRIC_QUERYSET_ID=${querysetId}`);
console.log(`Dashboard: https://app.fabric.microsoft.com/groups/${workspace}/kustodashboards/${dashboardId}?experience=fabric-developer`);
