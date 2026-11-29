// Builds the hotel's Dynamics 365 Customer Service experience: a branded live overview (an HTML web resource that reads
// Dataverse), charts across guest bookings, AI mission cases and hand-offs, the "Al Thuraya · Guest experience"
// dashboard, and the "Al Thuraya Guest Experience" model-driven app that opens on it (guest bookings, guests, cases,
// queues, AI conversations and the hotel's knowledge). Run scripts/d365-setup.js first. Safe to run again.
//
//   node --env-file=.env scripts/d365-dashboard.js [--service <url>]
//
// Uses your Azure CLI sign-in (az login) as a System Administrator of the Customer Service environment.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../server/config.js";
import { Dataverse, odataString } from "../server/dataverse.js";
import { BOOKINGS, CHECK_IN, HOTEL_APP, SOURCE, STATUS } from "../server/guestbooking.js";

const argv = process.argv.slice(2);
const URL = argv.includes("--service") ? argv[argv.indexOf("--service") + 1] : config.dynamics.service;
if (!URL) {
  console.error("Pass --service <Customer Service URL> (or set D365_SERVICE_URL in .env).");
  process.exit(1);
}
const IN_SOLUTION = { "MSCRM.SolutionUniqueName": "AlThurayaConcierge" };
const RETURN = { Prefer: "return=representation" };
const ROOT = path.join(import.meta.dirname, "..");
const dv = new Dataverse(URL);
const xml = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const guid = () => `{${randomUUID()}}`;

async function step(name, work) {
  try {
    const note = await work();
    console.log(`  ok    ${name}${note ? ` (${note})` : ""}`);
    return note;
  } catch (error) {
    console.log(`  FAIL  ${name}: ${error.message}`);
    process.exitCode = 1;
    return null;
  }
}

// ---- web resources: the live overview and the hotel emblem ----
const TOKENS = { SOURCE_LIVE: SOURCE.live.value, STATUS_CHECKED_IN: STATUS.CheckedIn.value, CHECK_IN_KIOSK: CHECK_IN.kiosk.value };

async function webResource(name, displayname, type, file) {
  let bytes = await fs.readFile(path.join(ROOT, file));
  if (type === 1) bytes = Buffer.from(bytes.toString("utf8").replace(/\{\{(\w+)\}\}/g, (_, token) => String(TOKENS[token])));
  const content = bytes.toString("base64");
  const found = (await dv.get(`webresourceset?$select=webresourceid&$filter=name eq ${odataString(name)}`)).value[0];
  if (found) {
    await dv.patch(`webresourceset(${found.webresourceid})`, { content, displayname });
    return found.webresourceid;
  }
  return (await dv.post("webresourceset?$select=webresourceid", { name, displayname, webresourcetype: type, content }, { ...IN_SOLUTION, ...RETURN })).webresourceid;
}

// ---- charts ----
const PALETTE = { navy: "35, 66, 107", gold: "168, 134, 74", steel: "61, 97, 146", sand: "212, 176, 106", slate: "107, 116, 131", mist: "169, 186, 211", green: "29, 122, 75", red: "180, 35, 49" };
const colors = (...names) => names.map((n) => PALETTE[n].replace(/ /g, "")).join("; ") + ";";
const AXES = `<ChartAreas><ChartArea BorderColor="White" BorderDashStyle="Solid"><AxisY LabelAutoFitMinFontSize="8" TitleForeColor="59, 59, 59" TitleFont="{0}, 10.5px" LineColor="165, 172, 181" IntervalAutoMode="VariableCount"><MajorGrid LineColor="239, 242, 246" /><MajorTickMark LineColor="165, 172, 181" /><LabelStyle Font="{0}, 10.5px" ForeColor="59, 59, 59" /></AxisY><AxisX LabelAutoFitMinFontSize="8" TitleForeColor="59, 59, 59" TitleFont="{0}, 10.5px" LineColor="165, 172, 181" IntervalAutoMode="VariableCount"><MajorTickMark LineColor="165, 172, 181" /><MajorGrid LineColor="Transparent" /><LabelStyle Font="{0}, 10.5px" ForeColor="59, 59, 59" /></AxisX></ChartArea></ChartAreas>`;
const TITLE = `<Titles><Title Alignment="TopLeft" DockingOffset="-3" Font="{0}, 13px" ForeColor="59, 59, 59"></Title></Titles>`;
const LEGEND = `<Legends><Legend Alignment="Center" LegendStyle="Table" Docking="Bottom" IsEquallySpacedItems="True" Font="{0}, 11px" ShadowColor="0, 0, 0, 0" ForeColor="59, 59, 59" /></Legends>`;

/** Chart styling: one colour on single-series charts (Series Color), the hotel palette on pies and stacked series. */
function presentation(type, palette) {
  const first = PALETTE[palette[0]];
  const head = `<Chart Palette="None" PaletteCustomColors="${colors(...palette)}">`;
  if (type === "Pie" || type === "Doughnut")
    return `${head}<Series><Series ChartType="${type}" IsValueShownAsLabel="True" Font="{0}, 10.5px" LabelForeColor="59, 59, 59" CustomProperties="PieLabelStyle=Outside, PieDrawingStyle=Default${type === "Doughnut" ? ", DoughnutRadius=55" : ""}"><SmartLabelStyle Enabled="True" /></Series></Series><ChartAreas><ChartArea BorderColor="White" BorderDashStyle="Solid"><Area3DStyle Enable3D="False" /></ChartArea></ChartAreas>${LEGEND}${TITLE}</Chart>`;
  if (type === "Line") return `${head}<Series><Series ChartType="Line" Color="${first}" IsValueShownAsLabel="False" BorderWidth="3" MarkerStyle="Circle" MarkerSize="6" Font="{0}, 9.5px" LabelForeColor="59, 59, 59" /></Series>${AXES}${TITLE}</Chart>`;
  const stacked = type === "StackedColumn";
  return `${head}<Series><Series ChartType="${type}"${stacked ? "" : ` Color="${first}" BackSecondaryColor="${first}"`} IsValueShownAsLabel="${stacked ? "False" : "True"}" Font="{0}, 9.5px" LabelForeColor="59, 59, 59" CustomProperties="PointWidth=0.75, MaxPixelPointWidth=40" /></Series>${AXES}${stacked ? LEGEND : ""}${TITLE}</Chart>`;
}

function dataDescription({ entity, measure, aggregate = "count", by, dategrouping, series, filter = "", order }) {
  const attributes = [
    `<attribute name="${measure}" aggregate="${aggregate}" alias="aggregate_column" />`,
    `<attribute name="${by}" groupby="true" alias="groupby_column"${dategrouping ? ` dategrouping="${dategrouping}"` : ""} />`,
    series ? `<attribute name="${series}" groupby="true" alias="groupby_series" />` : "",
  ].join("");
  const sort = order ?? (dategrouping ? `<order alias="groupby_column" descending="false" />` : `<order alias="aggregate_column" descending="true" />`);
  return `<datadefinition><fetchcollection><fetch mapping="logical" aggregate="true"><entity name="${entity}">${attributes}${filter ? `<filter type="and">${filter}</filter>` : ""}${sort}</entity></fetch></fetchcollection><categorycollection><category${series ? ' alias="groupby_column"' : ""}><measurecollection><measure alias="aggregate_column" /></measurecollection></category></categorycollection></datadefinition>`;
}

const B = BOOKINGS.entity;
const ARRIVED = `<condition attribute="cr9ef_bookingstatus" operator="in"><value>${STATUS.CheckedIn.value}</value><value>${STATUS.CheckedOut.value}</value></condition>`;
const CHARTS = [
  { key: "arrivals", name: "Arrivals per week", description: "Guests who arrived, week by week (the same arrivals as in Microsoft Fabric)", entity: B, type: "Column", palette: ["navy"], data: { measure: BOOKINGS.id, by: "cr9ef_arrivaldate", dategrouping: "week", filter: ARRIVED } },
  { key: "rooms", name: "Bookings by room type", description: "Every booking by room type", entity: B, type: "Doughnut", palette: ["navy", "gold", "steel", "sand", "slate", "mist"], data: { measure: BOOKINGS.id, by: "cr9ef_roomtype" } },
  { key: "revenue", name: "Room nights per month", description: "Nights the guests stayed, by arrival month", entity: B, type: "Column", palette: ["steel"], data: { measure: "cr9ef_nights", aggregate: "sum", by: "cr9ef_arrivaldate", dategrouping: "month", filter: ARRIVED } },
  { key: "checkin", name: "Passport self check-in vs front desk, per week", description: "How guests checked in: at the lobby avatar with their passport (Azure AI Document Intelligence) or at the desk", entity: B, type: "StackedColumn", palette: ["navy", "gold", "mist"], data: { measure: BOOKINGS.id, by: "cr9ef_arrivaldate", dategrouping: "week", series: "cr9ef_checkinmethod", filter: `<condition attribute="cr9ef_checkinmethod" operator="not-null" />` } },
  { key: "ai", name: "Stays the AI concierge sold extras to, per month", description: "Stays with upgrades, extensions, spa, dining or transfers the AI agents sold", entity: B, type: "Column", palette: ["gold"], data: { measure: BOOKINGS.id, by: "cr9ef_arrivaldate", dategrouping: "month", filter: `<condition attribute="cr9ef_airevenue" operator="gt" value="0" />` } },
  { key: "channels", name: "Bookings by channel", description: "Where bookings came from", entity: B, type: "Pie", palette: ["navy", "gold", "steel", "sand", "slate", "mist", "green", "red"], data: { measure: BOOKINGS.id, by: "cr9ef_bookingchannel" } },
  { key: "missions", name: "AI mission cases per week", description: "Missions the AI agents ran as cases (they resolve themselves)", entity: "incident", view: "Al Thuraya AI mission cases", type: "Column", palette: ["navy"], data: { measure: "incidentid", by: "createdon", dategrouping: "week", filter: `<condition attribute="thur_missionid" operator="like" value="WF-%" />` } },
  { key: "origins", name: "Where AI missions start", description: "Guest phone calls, chats and the building's IoT sensors", entity: "incident", view: "Al Thuraya AI mission cases", type: "Doughnut", palette: ["navy", "gold", "steel", "sand"], data: { measure: "incidentid", by: "caseorigincode", filter: `<condition attribute="thur_missionid" operator="like" value="WF-%" /><condition attribute="caseorigincode" operator="not-null" />` } },
  { key: "sentiment", name: "Guest sentiment after AI conversations", description: "The latest AI conversation's sentiment, per booking", entity: B, type: "Pie", palette: ["green", "slate", "red"], data: { measure: BOOKINGS.id, by: "cr9ef_sentiment", filter: `<condition attribute="cr9ef_sentiment" operator="not-null" />` } },
];

async function chart(c) {
  const body = { name: c.name, description: c.description, primaryentitytypecode: c.entity, datadescription: dataDescription({ entity: c.entity, ...c.data }), presentationdescription: presentation(c.type, c.palette), isdefault: false };
  const found = (await dv.get(`savedqueryvisualizations?$select=savedqueryvisualizationid&$filter=name eq ${odataString(c.name)} and primaryentitytypecode eq '${c.entity}'`)).value[0];
  if (found) {
    await dv.patch(`savedqueryvisualizations(${found.savedqueryvisualizationid})`, body);
    return found.savedqueryvisualizationid;
  }
  return (await dv.post("savedqueryvisualizations?$select=savedqueryvisualizationid", body, { ...IN_SOLUTION, ...RETURN })).savedqueryvisualizationid;
}

async function viewId(entity, name) {
  const filter = name ? `name eq ${odataString(name)}` : "querytype eq 0 and isdefault eq true";
  const id = (await dv.get(`savedqueries?$select=savedqueryid&$filter=returnedtypecode eq '${entity}' and ${filter}`)).value[0]?.savedqueryid;
  if (!id) throw new Error(`view "${name ?? "default"}" of ${entity} not found (run scripts/d365-setup.js)`);
  return id;
}

// ---- the dashboard ----
const ROWS = (n) => "<row />".repeat(n - 1);
const label = (text) => `<labels><label description="${xml(text)}" languagecode="1033" /></labels>`;
function gridCell({ title, entity, view, chartId, records = 6, rows }) {
  const mode = chartId ? "Chart" : "Grid";
  return `<cell id="${guid()}" showlabel="${chartId ? "false" : "true"}" colspan="1" rowspan="${rows}">${label(title)}<control id="thur_${randomUUID().slice(0, 8)}" classid="{E7A81278-8635-4d9e-8D4D-59480B391C5B}"><parameters><ViewId>{${view}}</ViewId><IsUserView>false</IsUserView><RelationshipName /><TargetEntityType>${entity}</TargetEntityType><AutoExpand>Fixed</AutoExpand><EnableQuickFind>false</EnableQuickFind><EnableViewPicker>false</EnableViewPicker><EnableJumpBar>false</EnableJumpBar><ChartGridMode>${mode}</ChartGridMode>${chartId ? `<VisualizationId>{${chartId}}</VisualizationId><IsUserChart>false</IsUserChart><EnableChartPicker>false</EnableChartPicker>` : ""}<RecordsPerPage>${records}</RecordsPerPage></parameters></control></cell>`;
}
const section = (name, title, cells, rows) => `<section name="thur_${name}" showlabel="false" showbar="false" columns="${"1".repeat(cells.length)}" id="${guid()}">${label(title)}<rows><row>${cells.join("")}</row>${ROWS(rows)}</rows></section>`;

function dashboardXml({ webResourceId, charts, views }) {
  const c = (key, rows = 12) => gridCell({ title: charts[key].name, entity: charts[key].entity, view: charts[key].view, chartId: charts[key].id, rows });
  const hero = `<cell id="${guid()}" showlabel="false" colspan="1" rowspan="9">${label("Al Thuraya: the AI concierge in Dynamics 365")}<control id="WebResource_thur_overview" classid="{9FDF5F91-88B1-47f4-AD53-C11EFC01A01D}"><parameters><Url>thur_/dashboard/overview.html</Url><PassParameters>false</PassParameters><Security>false</Security><Scrolling>no</Scrolling><Border>false</Border><WebResourceId>{${webResourceId}}</WebResourceId><ShowOnMobileClient>false</ShowOnMobileClient></parameters></control></cell>`;
  const sections = [
    section("overview", "Overview", [hero], 9),
    section("bookings", "Guest bookings", [c("arrivals"), c("rooms"), c("revenue")], 12),
    section("experience", "Guest experience and AI value", [c("checkin"), c("ai"), c("channels")], 12),
    section("service", "AI missions and guests", [c("missions"), c("origins"), c("sentiment")], 12),
    section("lists", "Right now", [gridCell({ title: "In-house guests", entity: B, view: views.inHouse, records: 8, rows: 12 }), gridCell({ title: "Hand-offs waiting for Guest Relations", entity: "incident", view: views.waiting, records: 8, rows: 12 }), gridCell({ title: "Live from the AI concierge app", entity: B, view: views.live, records: 8, rows: 12 })], 12),
  ];
  return `<form><tabs><tab name="thur_dashboard" verticallayout="true" showlabel="false" id="${guid()}">${label(HOTEL_APP.dashboard)}<columns><column width="100%"><sections>${sections.join("")}</sections></column></columns></tab></tabs></form>`;
}

async function dashboard(formxml) {
  const found = (await dv.get(`systemforms?$select=formid&$filter=type eq 0 and name eq ${odataString(HOTEL_APP.dashboard)}`)).value[0];
  const body = { name: HOTEL_APP.dashboard, description: "Al Thuraya Grand Hotel: guest bookings, AI missions, hand-offs and the value of the AI concierge, live from the AI concierge app", formxml };
  if (found) {
    await dv.patch(`systemforms(${found.formid})`, body);
    return found.formid;
  }
  return (await dv.post("systemforms?$select=formid", { ...body, type: 0 }, { ...IN_SOLUTION, ...RETURN })).formid;
}

// ---- the app ----
const SUB = (id, title, attrs) => `<SubArea Id="thur_${id}" ${attrs} AvailableOffline="true" PassParams="false" Client="All,Outlook,OutlookLaptopClient,OutlookWorkstationClient,Web" Sku="All,OnPremise,Live,SPLA"><Titles><Title LCID="1033" Title="${xml(title)}" /></Titles></SubArea>`;
const GROUP = (id, title, subs) => `<Group Id="thur_${id}" IsProfile="false" IntroducedVersion="7.0.0.0"><Titles><Title LCID="1033" Title="${xml(title)}" /></Titles>${subs.join("")}</Group>`;
const sitemapXml = (dashboardId) =>
  `<SiteMap IntroducedVersion="7.0.0.0"><Area Id="thur_area" ShowGroups="true" IntroducedVersion="7.0.0.0"><Titles><Title LCID="1033" Title="Al Thuraya" /></Titles>${[
    GROUP("overview", "Overview", [SUB("dashboard", "Guest experience dashboard", `Url="/main.aspx?pagetype=dashboard&amp;id=${dashboardId}" Icon="/_imgs/area/16_dashboards.png"`)]),
    GROUP("guests", "Guests and bookings", [SUB("bookings", "Guest bookings", `Entity="${B}"`), SUB("contacts", "Guests", 'Entity="contact"')]),
    GROUP("service", "AI concierge service", [SUB("cases", "Cases: AI missions and hand-offs", 'Entity="incident"'), SUB("queues", "Queues", 'Entity="queueitem"'), SUB("activities", "AI conversations and activities", 'Entity="activitypointer"'), SUB("knowledge", "Hotel knowledge", 'Entity="knowledgearticle"')]),
  ].join("")}</Area></SiteMap>`;
const APP_ENTITIES = [B, "contact", "account", "incident", "activitypointer", "phonecall", "task", "queue", "queueitem", "knowledgearticle"];

/** A published app module or site map's ID, else an unpublished one's (null when there is none). */
async function findComponent(set, idField, filter) {
  const published = (await dv.get(`${set}?$select=${idField}&$filter=${filter}`)).value[0]?.[idField];
  if (published) return { id: published, published: true };
  const draft = (await dv.get(`${set}/Microsoft.Dynamics.CRM.RetrieveUnpublishedMultiple()?$select=${idField}&$filter=${filter}`).catch(() => null))?.value?.[0]?.[idField];
  return draft ? { id: draft, published: false } : null;
}

async function app(dashboardId, iconId) {
  const description = "Al Thuraya Grand Hotel's guest experience: bookings, guests, AI mission cases, hand-offs and AI conversations, kept in sync by the AI concierge app";
  // Dataverse can't return or update an unpublished app or site map (an update becomes a create): only published ones
  // are updated; new ones are created without asking for the record back and published below.
  const existingApp = await findComponent("appmodules", "appmoduleid", `uniquename eq '${HOTEL_APP.uniquename}'`);
  const appId = existingApp?.id ?? (await dv.post("appmodules", { name: HOTEL_APP.name, uniquename: HOTEL_APP.uniquename, description, webresourceid: iconId, clienttype: 4, formfactor: 1, navigationtype: 0 }, IN_SOLUTION)).id;
  if (existingApp?.published) await dv.patch(`appmodules(${appId})`, { name: HOTEL_APP.name, description, webresourceid: iconId });
  const sitemapxml = sitemapXml(dashboardId);
  const existingMap = await findComponent("sitemaps", "sitemapid", `sitemapnameunique eq '${HOTEL_APP.uniquename}'`);
  const sitemapId = existingMap?.id ?? (await dv.post("sitemaps", { sitemapname: HOTEL_APP.name, sitemapnameunique: HOTEL_APP.uniquename, isappaware: true, sitemapxml }, IN_SOLUTION)).id;
  if (existingMap?.published) await dv.patch(`sitemaps(${sitemapId})`, { sitemapxml });
  const entities = await Promise.all(APP_ENTITIES.map(async (name) => (await dv.get(`EntityDefinitions(LogicalName='${name}')?$select=MetadataId`)).MetadataId));
  const components = [{ "@odata.type": "Microsoft.Dynamics.CRM.sitemap", sitemapid: sitemapId }, { "@odata.type": "Microsoft.Dynamics.CRM.systemform", formid: dashboardId }, ...entities.map((entityid) => ({ "@odata.type": "Microsoft.Dynamics.CRM.entity", entityid }))];
  await dv.post("AddAppComponents", { AppId: appId, Components: components });
  const publish = () => dv.post("PublishXml", { ParameterXml: `<importexportxml><appmodules><appmodule>${appId}</appmodule></appmodules><sitemaps><sitemap>${sitemapId}</sitemap></sitemaps><dashboards><dashboard>${dashboardId}</dashboard></dashboards></importexportxml>` });
  await publish();
  // Who sees the app: System Administrators and the Customer Service Representative role.
  const roles = (await dv.get("roles?$select=roleid,name&$filter=(name eq 'System Administrator' or name eq 'Customer Service Representative') and _parentroleid_value eq null")).value;
  const has = new Set((await dv.get(`appmodules(${appId})/appmoduleroles_association?$select=roleid`)).value.map((r) => r.roleid));
  for (const role of roles.filter((r) => !has.has(r.roleid))) await dv.post(`appmodules(${appId})/appmoduleroles_association/$ref`, { "@odata.id": `${dv.api}/roles(${role.roleid})` });
  const validation = await dv.get(`ValidateApp(AppModuleId=${appId})`);
  const issues = validation.AppValidationResponse?.ValidationIssueList ?? [];
  for (const issue of issues.filter((i) => i.ErrorType === "Error")) console.log(`        app error: ${issue.Message}`);
  await publish();
  return { appId, note: `${validation.AppValidationResponse?.ValidationSuccess ? "valid" : `${issues.filter((i) => i.ErrorType === "Error").length} error(s)`}, ${issues.filter((i) => i.ErrorType !== "Error").length} warning(s), roles: ${roles.map((r) => r.name).join(", ")}` };
}

console.log(`Customer Service: ${URL}`);
const overviewId = await step("web resource: live overview", () => webResource("thur_/dashboard/overview.html", "Al Thuraya · live overview", 1, "scripts/d365/dashboard.html"));
const emblemId = await step("web resource: emblem", () => webResource("thur_/dashboard/emblem.png", "Al Thuraya emblem", 5, "public/brand/app-icon-180.png"));
const charts = {};
for (const c of CHARTS) {
  const id = await step(`chart: ${c.name}`, () => chart(c));
  charts[c.key] = { ...c, id, view: await viewId(c.entity, c.view) };
}
const views = { inHouse: await viewId(B, "In-house guests"), waiting: await viewId("incident", "Al Thuraya hand-offs waiting for a person"), live: await viewId(B, "Live from the AI concierge app") };
const dashboardId = await step("dashboard", () => dashboard(dashboardXml({ webResourceId: overviewId, charts, views })));
// Earlier money charts, retired once the published dashboard no longer uses them: Dataverse sums money in the base currency (USD).
const retired = [];
for (const name of ["Room revenue by month (QAR)", "Sold by the AI concierge per month (QAR)"]) {
  const old = (await dv.get(`savedqueryvisualizations?$select=savedqueryvisualizationid&$filter=name eq ${odataString(name)}`)).value[0];
  if (old) retired.push([name, old.savedqueryvisualizationid]);
}
if (retired.length && dashboardId) await dv.post("PublishXml", { ParameterXml: `<importexportxml><dashboards><dashboard>${dashboardId}</dashboard></dashboards></importexportxml>` });
for (const [name, id] of retired) await step(`retired chart: ${name}`, async () => void (await dv.delete(`savedqueryvisualizations(${id})`)));
const result = dashboardId && (await step("app: Al Thuraya Guest Experience", async () => {
  const r = await app(dashboardId, emblemId);
  return `${r.appId}: ${r.note}`;
}));
await step("publish", async () => void (await dv.post("PublishXml", { ParameterXml: `<importexportxml><webresources><webresource>{${overviewId}}</webresource><webresource>{${emblemId}}</webresource></webresources><entities><entity>${B}</entity><entity>incident</entity></entities></importexportxml>` })));
if (result) {
  const appId = result.split(":")[0];
  console.log(`\nOpen: ${URL}/main.aspx?appid=${appId}&pagetype=dashboard&id=${dashboardId}`);
}
console.log(process.exitCode ? "\nSome steps failed." : "\nDone.");
