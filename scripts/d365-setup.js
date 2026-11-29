// Prepares the Dynamics 365 environments for the hotel app: an "Al Thuraya AI Concierge" solution with the hotel-guest
// columns on contacts (and their alternate key), the AI mission column on cases, the reservation column on opportunities,
// the conversation column on phone calls and tasks, an "Al Thuraya hotel stay" section on the contact forms, views,
// queues and the QAR currency. In Customer Service it also builds out the hotel team's GuestBooking table (columns,
// booking-reference key, form and views), gives the app's identity a role that may write it, adds a queue per hotel
// department (where mission cases are routed), the case categories (subjects) and the case's lookup to its booking.
// Safe to run again.
//
//   node --env-file=.env scripts/d365-setup.js --sales <url> --service <url> --contact-center <url> [--force-forms]
//     [--only queues,subjects,caseBooking]   (parts: solution, columns, keys, forms, views, queues, currency, bookings,
//                                             subjects, caseBooking, publish)
//
// Uses your Azure CLI sign-in (az login): run it as a System Administrator of each environment. Defaults to the
// D365_*_URL settings. Forms are backed up to data/d365-form-backups before they change.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../server/config.js";
import { CASE_BOOKING, CATEGORIES, DEPARTMENTS, SUBJECT_ROOT } from "../server/crm-ops.js";
import { Dataverse, odataString } from "../server/dataverse.js";
import { BOOKING_COLUMNS, BOOKINGS, CHECK_IN, SOURCE, STATUS, TIERS } from "../server/guestbooking.js";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, i, all) => (arg.startsWith("--") ? [...pairs, [arg.slice(2), all[i + 1]?.startsWith("--") ? true : (all[i + 1] ?? true)]] : pairs), []));
// --only runs just the named parts (comma-separated); without it everything runs.
const ONLY = typeof args.only === "string" ? new Set(args.only.split(",").map((part) => part.trim())) : null;
const wanted = (part) => !ONLY || ONLY.has(part);
const ENVIRONMENTS = Object.entries({ sales: args.sales ?? config.dynamics.sales, service: args.service ?? config.dynamics.service, contactCenter: args["contact-center"] ?? config.dynamics.contactCenter }).filter(([, url]) => typeof url === "string" && url);
if (!ENVIRONMENTS.length) {
  console.error("Pass --sales, --service and/or --contact-center with the environment URLs (or set D365_*_URL in .env).");
  process.exit(1);
}

const PUBLISHER = { uniquename: "althuraya", friendlyname: "Al Thuraya Grand Hotel", customizationprefix: "thur", customizationoptionvalueprefix: 72180, description: "Al Thuraya Grand Hotel & Resorts" };
const SOLUTION = { uniquename: "AlThurayaConcierge", friendlyname: "Al Thuraya AI Concierge", version: "1.0.0.0", description: "Hotel guest columns, AI mission cases, views and queues used by the Al Thuraya AI concierge app" };
const IN_SOLUTION = { "MSCRM.SolutionUniqueName": SOLUTION.uniquename };
// The GuestBooking table belongs to the hotel team's own publisher (prefix cr9ef): its columns go in that solution.
const IN_BOOKING_SOLUTION = { "MSCRM.SolutionUniqueName": BOOKINGS.solution };
const APP_CLIENT_ID = args.app ?? process.env.AZURE_CLIENT_ID;
const ROLE_NAME = "Al Thuraya AI concierge (app)";
const FORCE_FORMS = Boolean(args["force-forms"]);
const BACKUPS = path.join(import.meta.dirname, "..", "data", "d365-form-backups");

const text = (schema, label, maxLength, description) => ({ kind: "String", schema, label, maxLength, description });
const memo = (schema, label, maxLength, description) => ({ kind: "Memo", schema, label, maxLength, description });
const date = (schema, label) => ({ kind: "Date", schema, label });

const GUEST_ID = text("thur_GuestId", "Hotel guest ID", 20, "The guest's ID in the Al Thuraya AI concierge app (kept in sync by the app)");
const CONTACT_COLUMNS = [
  GUEST_ID,
  text("thur_LoyaltyTier", "Thuraya Rewards tier", 20),
  text("thur_LoyaltyNumber", "Thuraya Rewards number", 20),
  text("thur_BookingRef", "Booking reference", 20),
  text("thur_RoomType", "Room type", 100),
  text("thur_RoomNumber", "Room", 10),
  date("thur_Arrival", "Arrival"),
  date("thur_Departure", "Departure"),
  text("thur_StayStatus", "Stay status", 30),
  text("thur_Nationality", "Nationality", 60),
  text("thur_Language", "Preferred language", 30),
  memo("thur_Preferences", "Guest preferences", 2000),
  memo("thur_ConciergeNotes", "Notes for the AI concierge", 2000, "What the hotel team wants the AI concierge to know about this guest: the app reads it within a minute"),
];
const MISSION_ID = text("thur_MissionId", "AI mission ID", 40, "The mission or hand-off in the Al Thuraya AI concierge app that this case follows");
const RESERVATION_ID = text("thur_ReservationId", "AI reservation ID", 40, "The booking the Al Thuraya AI concierge made");
const CONVERSATION_ID = text("thur_ConversationId", "AI conversation ID", 40, "The Al Thuraya AI concierge conversation this activity records");

// The hotel section on the contact forms: the app keeps these in sync (read-only), the team writes the concierge notes.
const FORMS = ["1fed44d1-ae68-4a41-bd2b-f13acac4acfa", "e06af4d1-2812-45c7-a9c2-9fb73fee7bec", "cc760212-3eab-4009-b5c3-ea9cf6f3e141"];
const CONTROL = {
  String: "{4273EDBD-AC1D-40d3-9FB2-095C621B552D}",
  Memo: "{E0DECE4B-6FC8-4a8f-A065-082708572369}",
  Date: "{5B773807-9FB2-42db-97C3-7A91EFF8ADFF}",
  DateTime: "{5B773807-9FB2-42db-97C3-7A91EFF8ADFF}",
  Integer: "{C6D124CA-7EDA-4a60-AEA9-7FB8D318B68F}",
  Decimal: "{C3EFE0C3-0EC6-42be-8349-CBD9079DFD8E}",
  Money: "{533B9E00-756B-4312-95A0-DC888637AC78}",
  Picklist: "{3EF39988-22BB-4f0b-BBBE-64B5A3748AEE}",
  Boolean: "{67FAC785-CD58-4f9f-ABB3-4B7DDC6ED5ED}",
  Lookup: "{270BD3DB-D9AF-4782-9025-509E298DEC0A}",
};
const SECTION_NAME = "thur_hotel";

const MISSIONS_QUEUE = { name: "Al Thuraya AI missions", description: "Cases for the missions the Al Thuraya AI agents run (guest requests, room issues, IoT alerts). They resolve themselves when the mission completes." };
const RELATIONS_QUEUE = { name: "Al Thuraya Guest Relations", description: "Guests the Al Thuraya AI concierge handed to a person: call them back, then resolve the case and the AI concierge sees it." };
// Mission cases are routed to the queue of the department that owns the work (server/crm-ops.js).
const DEPARTMENT_QUEUES = Object.values(DEPARTMENTS).map((d) => ({ name: d.queue, description: `${d.name}: ${d.description} The Al Thuraya AI agents route their mission cases here.` }));
const PLAN = {
  sales: { columns: { contact: CONTACT_COLUMNS, opportunity: [RESERVATION_ID], phonecall: [CONVERSATION_ID], task: [CONVERSATION_ID] }, keys: { contact: GUEST_ID, opportunity: RESERVATION_ID }, currency: true },
  service: { columns: { contact: CONTACT_COLUMNS, incident: [MISSION_ID], phonecall: [CONVERSATION_ID], task: [CONVERSATION_ID] }, keys: { contact: GUEST_ID, incident: MISSION_ID }, queues: [MISSIONS_QUEUE, RELATIONS_QUEUE, ...DEPARTMENT_QUEUES], currency: true, bookings: true, subjects: true, caseBooking: true },
  contactCenter: { columns: { contact: CONTACT_COLUMNS, incident: [MISSION_ID] }, keys: { contact: GUEST_ID, incident: MISSION_ID }, queues: [RELATIONS_QUEUE] },
};

const label = (value) => ({ "@odata.type": "Microsoft.Dynamics.CRM.Label", LocalizedLabels: [{ "@odata.type": "Microsoft.Dynamics.CRM.LocalizedLabel", Label: value, LanguageCode: 1033 }] });
const xmlText = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function attributeMetadata(column) {
  const common = { SchemaName: column.schema, DisplayName: label(column.label), Description: label(column.description ?? column.label), RequiredLevel: { Value: "None", CanBeChanged: true, ManagedPropertyLogicalName: "canmodifyrequirementlevelsettings" } };
  const type = (name) => ({ "@odata.type": `Microsoft.Dynamics.CRM.${name}AttributeMetadata`, AttributeType: name, AttributeTypeName: { Value: `${name}Type` } });
  switch (column.kind) {
    case "String":
      return { ...type("String"), MaxLength: column.maxLength, FormatName: { Value: column.format ?? "Text" }, ...common };
    case "Memo":
      return { ...type("Memo"), Format: "TextArea", ImeMode: "Auto", MaxLength: column.maxLength, ...common };
    case "Date":
      return { ...type("DateTime"), Format: "DateOnly", DateTimeBehavior: { Value: "DateOnly" }, ImeMode: "Auto", ...common };
    case "DateTime":
      return { ...type("DateTime"), Format: "DateAndTime", DateTimeBehavior: { Value: "UserLocal" }, ImeMode: "Auto", ...common };
    case "Integer":
      return { ...type("Integer"), Format: "None", MinValue: 0, MaxValue: 2_147_483_647, ...common };
    case "Decimal":
      return { ...type("Decimal"), Precision: column.precision ?? 2, MinValue: column.min ?? 0, MaxValue: column.max ?? 1_000_000_000, ...common };
    case "Money":
      return { ...type("Money"), Precision: 2, PrecisionSource: 2, MinValue: 0, MaxValue: 1_000_000_000, ImeMode: "Disabled", ...common };
    case "Boolean":
      return { ...type("Boolean"), DefaultValue: false, OptionSet: { "@odata.type": "Microsoft.Dynamics.CRM.BooleanOptionSetMetadata", OptionSetType: "Boolean", TrueOption: { Value: 1, Label: label("Yes") }, FalseOption: { Value: 0, Label: label("No") } }, ...common };
    case "Picklist":
      return { ...type("Picklist"), OptionSet: { "@odata.type": "Microsoft.Dynamics.CRM.OptionSetMetadata", IsGlobal: false, OptionSetType: "Picklist", Options: Object.values(column.options).map((o) => ({ Value: o.value, Label: label(o.label), ...(o.color ? { Color: o.color } : {}) })) }, ...common };
    default:
      throw new Error(`unknown column kind ${column.kind}`);
  }
}

async function step(name, work) {
  try {
    const note = await work();
    console.log(`  ok    ${name}${note ? ` (${note})` : ""}`);
    return true;
  } catch (error) {
    console.log(`  FAIL  ${name}: ${error.message}`);
    return false;
  }
}

async function ensureSolution(dv) {
  let publisher = (await dv.get(`publishers?$select=publisherid&$filter=uniquename eq '${PUBLISHER.uniquename}'`)).value[0];
  if (!publisher) publisher = { publisherid: (await dv.post("publishers", PUBLISHER)).id };
  if ((await dv.get(`solutions?$select=solutionid&$filter=uniquename eq '${SOLUTION.uniquename}'`)).value.length) return "exists";
  await dv.post("solutions", { ...SOLUTION, "publisherid@odata.bind": `/publishers(${publisher.publisherid})` });
  return "created";
}

async function ensureColumns(dv, entity, columns, headers = IN_SOLUTION) {
  const have = new Set((await dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes?$select=LogicalName`)).map((a) => a.LogicalName));
  const missing = columns.filter((c) => !have.has(c.schema.toLowerCase()));
  // Metadata changes on one table run one at a time in Dataverse.
  for (const column of missing) await dv.post(`EntityDefinitions(LogicalName='${entity}')/Attributes`, attributeMetadata(column), headers);
  return missing.length ? `added ${missing.length}: ${missing.map((c) => c.schema.toLowerCase()).join(", ")}` : `all ${columns.length} present`;
}

async function ensureKey(dv, entity, column, headers = IN_SOLUTION) {
  const keys = (await dv.get(`EntityDefinitions(LogicalName='${entity}')/Keys?$select=SchemaName,KeyAttributes,EntityKeyIndexStatus`)).value;
  const logical = column.schema.toLowerCase();
  const existing = keys.find((k) => k.KeyAttributes.length === 1 && k.KeyAttributes[0] === logical);
  if (existing) return existing.EntityKeyIndexStatus;
  await dv.post(`EntityDefinitions(LogicalName='${entity}')/Keys`, { SchemaName: `${column.schema}Key`, DisplayName: label(column.label), KeyAttributes: [logical] }, headers);
  return "created (index building)";
}

function hotelSection() {
  const cell = (column, editable) => {
    const name = column.schema.toLowerCase();
    return `<row><cell id="{${randomUUID()}}" showlabel="true" locklevel="0"><labels><label description="${xmlText(column.label)}" languagecode="1033" /></labels><control id="${name}" classid="${CONTROL[column.kind]}" datafieldname="${name}" disabled="${editable ? "false" : "true"}" /></cell></row>`;
  };
  const rows = CONTACT_COLUMNS.map((column) => cell(column, column.schema === "thur_ConciergeNotes")).join("");
  return `<section name="${SECTION_NAME}" showlabel="true" showbar="false" locklevel="0" id="{${randomUUID()}}" IsUserDefined="1" layout="varwidth" columns="1" labelwidth="115" celllabelalignment="Left" celllabelposition="Left"><labels><label description="AL THURAYA HOTEL STAY" languagecode="1033" /></labels><rows>${rows}</rows></section>`;
}

/** Adds the hotel section under the contact information on the Summary tab, after backing up the form. */
async function ensureFormSection(dv, envName, formId) {
  const form = await dv.get(`systemforms(${formId})?$select=name,formxml`).catch(() => null);
  if (!form) return "form not in this environment";
  if (form.formxml.includes(`name="${SECTION_NAME}"`)) return `${form.name}: already there`;
  const start = form.formxml.search(/<section\b[^>]*\bname="CONTACT_INFORMATION"/);
  const end = start < 0 ? -1 : form.formxml.indexOf("</section>", start);
  if (end < 0) throw new Error(`${form.name}: no CONTACT_INFORMATION section`);
  await fs.mkdir(BACKUPS, { recursive: true });
  await fs.writeFile(path.join(BACKUPS, `${envName}-${formId}.xml`), form.formxml);
  const at = end + "</section>".length;
  await dv.patch(`systemforms(${formId})`, { formxml: `${form.formxml.slice(0, at)}${hotelSection()}${form.formxml.slice(at)}` });
  return `${form.name}: added`;
}

async function ensureView(dv, { name, entity, objectTypeCode, primary, description, fetchxml, columns, replace = false }, headers = IN_SOLUTION) {
  const layoutxml = `<grid name="resultset" object="${objectTypeCode}" jump="${columns[0][0]}" select="1" icon="1" preview="1"><row name="result" id="${primary}">${columns.map(([column, width]) => `<cell name="${column}" width="${width}" />`).join("")}</row></grid>`;
  const found = (await dv.get(`savedqueries?$select=savedqueryid&$filter=name eq ${odataString(name)} and returnedtypecode eq '${entity}'`)).value[0];
  if (found && !replace) return "exists";
  if (found) {
    await dv.patch(`savedqueries(${found.savedqueryid})`, { description, fetchxml, layoutxml });
    return "updated";
  }
  await dv.post("savedqueries", { name, description, returnedtypecode: entity, querytype: 0, fetchxml, layoutxml }, headers);
  return "created";
}

const INCIDENT_COLUMNS = [["title", 300], ["ticketnumber", 120], ["customerid", 160], ["prioritycode", 90], ["caseorigincode", 90], ["statecode", 90], ["createdon", 140]];
// Missions are WF-…; hand-offs to a person are T-… (live) and HT-… (history).
const MISSIONS_ONLY = `<condition attribute="thur_missionid" operator="like" value="WF-%" />`;
const HANDOFFS_ONLY = `<filter type="or"><condition attribute="thur_missionid" operator="like" value="T-%" /><condition attribute="thur_missionid" operator="like" value="HT-%" /></filter>`;

const VIEWS = {
  contact: {
    name: "Al Thuraya hotel guests",
    entity: "contact",
    objectTypeCode: 2,
    primary: "contactid",
    description: "Guests of Al Thuraya Grand Hotel, kept in sync by the AI concierge app",
    fetchxml: `<fetch version="1.0" mapping="logical"><entity name="contact"><attribute name="fullname" /><attribute name="thur_loyaltytier" /><attribute name="thur_bookingref" /><attribute name="thur_roomtype" /><attribute name="thur_roomnumber" /><attribute name="thur_arrival" /><attribute name="thur_departure" /><attribute name="thur_staystatus" /><attribute name="emailaddress1" /><attribute name="contactid" /><order attribute="thur_arrival" descending="false" /><filter type="and"><condition attribute="thur_guestid" operator="not-null" /><condition attribute="statecode" operator="eq" value="0" /></filter></entity></fetch>`,
    columns: [["fullname", 200], ["thur_loyaltytier", 110], ["thur_bookingref", 110], ["thur_roomtype", 180], ["thur_roomnumber", 70], ["thur_arrival", 100], ["thur_departure", 100], ["thur_staystatus", 110], ["emailaddress1", 220]],
  },
  incident: (name, description, conditions = `<condition attribute="thur_missionid" operator="not-null" />`, replace = false) => ({
    name,
    entity: "incident",
    objectTypeCode: 112,
    primary: "incidentid",
    description,
    replace,
    fetchxml: `<fetch version="1.0" mapping="logical"><entity name="incident">${INCIDENT_COLUMNS.map(([c]) => `<attribute name="${c}" />`).join("")}<attribute name="incidentid" /><order attribute="createdon" descending="true" /><filter type="and">${conditions}</filter></entity></fetch>`,
    columns: INCIDENT_COLUMNS,
  }),
};

// ---- the GuestBooking table (Customer Service) ----
const col = (...names) => names.map((name) => `cr9ef_${name.toLowerCase()}`);
const widths = (list) => list.map((name) => [name, { cr9ef_name: 250, cr9ef_roomtype: 170, cr9ef_bookingchannel: 150, cr9ef_recordsource: 170, cr9ef_airporttransfer: 260, cr9ef_arrivalflight: 200, cr9ef_appupdatedby: 170, cr9ef_iddocument: 160 }[name] ?? (/number|nights|adults|children|revision/.test(name) ? 70 : 110)]);
const BOOKING_LIST = widths(col("Name", "BookingStatus", "RoomType", "RoomNumber", "ArrivalDate", "DepartureDate", "Nights", "LoyaltyTier", "BookingChannel", "TotalValue", "AIRevenue", "RecordSource"));
const ARRIVAL_LIST = widths(col("Name", "BookingStatus", "ExpectedArrival", "ArrivalFlight", "AirportTransfer", "RoomType", "RoomNumber", "Nights", "LoyaltyTier"));
const LIVE_LIST = widths(col("Name", "BookingStatus", "RoomType", "RoomNumber", "ArrivalDate", "DepartureDate", "AppUpdatedBy", "AppRevision", "SyncedOn", "AIConversations", "TotalValue"));
const AI_LIST = widths(col("Name", "ArrivalDate", "RoomType", "AIRevenue", "ExtrasRevenue", "TotalValue", "AIConversations", "Sentiment", "RecordSource"));
const CHECKIN_LIST = widths(col("Name", "CheckedInOn", "CheckInMethod", "IdDocument", "IdConfidence", "RoomType", "RoomNumber", "Nationality", "LoyaltyTier"));
const NOTES_LIST = [...widths(col("Name", "BookingStatus", "ArrivalDate", "DepartureDate", "RoomNumber", "LoyaltyTier")), ["modifiedon", 140], ["modifiedby", 170]];
const statusIn = (...keys) => `<condition attribute="cr9ef_bookingstatus" operator="in">${keys.map((k) => `<value>${STATUS[k].value}</value>`).join("")}</condition>`;

const BOOKING_VIEWS = [
  { name: "In-house guests", description: "Guests staying in the hotel now", conditions: statusIn("CheckedIn"), order: [["cr9ef_roomnumber", false]] },
  { name: "Arrivals today", description: "Bookings arriving today", conditions: `<condition attribute="cr9ef_arrivaldate" operator="today" />${statusIn("Reserved", "CheckedIn")}`, order: [["cr9ef_expectedarrival", false]], columns: ARRIVAL_LIST },
  { name: "Arrivals in the next 7 days", description: "Reserved bookings arriving within a week", conditions: `<condition attribute="cr9ef_arrivaldate" operator="next-x-days" value="7" />${statusIn("Reserved")}`, order: [["cr9ef_arrivaldate", false]], columns: ARRIVAL_LIST },
  { name: "Departures today", description: "Bookings leaving today", conditions: `<condition attribute="cr9ef_departuredate" operator="today" />${statusIn("CheckedIn", "CheckedOut")}`, order: [["cr9ef_roomnumber", false]] },
  { name: "Live from the AI concierge app", description: "Bookings the AI concierge app keeps in sync as they change", conditions: `<condition attribute="cr9ef_recordsource" operator="eq" value="${SOURCE.live.value}" />`, order: [["cr9ef_syncedon", true]], columns: LIVE_LIST },
  { name: "Extras sold by the AI concierge", description: "Stays where the AI agents sold upgrades, extensions, spa, dining or transfers", conditions: `<condition attribute="cr9ef_airevenue" operator="gt" value="0" />`, order: [["cr9ef_airevenue", true]], columns: AI_LIST },
  { name: "Passport self check-ins", description: "Guests who checked in with their passport at the lobby avatar (Azure AI Document Intelligence)", conditions: `<condition attribute="cr9ef_checkinmethod" operator="eq" value="${CHECK_IN.kiosk.value}" />`, order: [["cr9ef_checkedinon", true]], columns: CHECKIN_LIST },
  { name: "Gold and Platinum guests", description: "Thuraya Rewards Gold and Platinum members", conditions: `<condition attribute="cr9ef_loyaltytier" operator="in"><value>${TIERS.Gold.value}</value><value>${TIERS.Platinum.value}</value></condition>`, order: [["cr9ef_arrivaldate", true]] },
  { name: "Notes for the AI concierge", description: "Bookings where the hotel team left notes the AI concierge reads", conditions: `<condition attribute="cr9ef_conciergenotes" operator="not-null" />`, order: [["modifiedon", true]], columns: NOTES_LIST },
];

function bookingFetch({ columns = BOOKING_LIST, conditions = "", order = [["cr9ef_arrivaldate", true]] }) {
  const attributes = [...new Set([...columns.map(([name]) => name), BOOKINGS.id, "transactioncurrencyid"])];
  return `<fetch version="1.0" mapping="logical"><entity name="${BOOKINGS.entity}">${attributes.map((name) => `<attribute name="${name}" />`).join("")}${order.map(([name, descending]) => `<order attribute="${name}" descending="${descending}" />`).join("")}<filter type="and"><condition attribute="statecode" operator="eq" value="0" />${conditions}</filter></entity></fetch>`;
}

const bookingView = (objectTypeCode, view) => ({ ...view, entity: BOOKINGS.entity, objectTypeCode, primary: BOOKINGS.id, columns: view.columns ?? BOOKING_LIST, fetchxml: bookingFetch(view), replace: true });

/** The table's own default, quick find and related-records views show the booking instead of just its name. */
async function ensureBookingSystemViews(dv, objectTypeCode) {
  const views = (await dv.get(`savedqueries?$select=savedqueryid,name,querytype,isdefault&$filter=returnedtypecode eq '${BOOKINGS.entity}' and (querytype eq 0 or querytype eq 2 or querytype eq 4)`)).value;
  const layoutxml = `<grid name="resultset" object="${objectTypeCode}" jump="cr9ef_name" select="1" icon="1" preview="1"><row name="result" id="${BOOKINGS.id}">${BOOKING_LIST.map(([name, width]) => `<cell name="${name}" width="${width}" />`).join("")}</row></grid>`;
  const done = [];
  for (const view of views.filter((v) => (v.querytype === 0 && v.isdefault) || v.querytype === 2 || v.querytype === 4)) {
    // Dataverse rejects any change to a Quick Find view's query through the Web API (it searches the booking name).
    await dv.patch(`savedqueries(${view.savedqueryid})`, view.querytype === 4 ? { layoutxml } : { fetchxml: bookingFetch({}), layoutxml });
    done.push(view.name);
  }
  return done.join(", ");
}

/** The booking form: the guest, the stay and its value, arrival and check-in, the team's notes and the AI's work. */
function bookingForm() {
  const byName = new Map(BOOKING_COLUMNS.map((c) => [c.schema.toLowerCase(), c]));
  const SYSTEM = { cr9ef_name: ["String", "Booking"], cr9ef_contact: ["Lookup", "Guest (contact)"], ownerid: ["Lookup", "Owner"], transactioncurrencyid: ["Lookup", "Currency"], modifiedon: ["DateTime", "Changed in Dynamics 365 on"] };
  const cell = (name, editable, prefix = "") => {
    const [kind, title] = byName.has(name) ? [byName.get(name).kind, byName.get(name).label] : SYSTEM[name];
    return `<cell id="{${randomUUID()}}" showlabel="true" locklevel="0"><labels><label description="${xmlText(title)}" languagecode="1033" /></labels><control id="${prefix}${name}" classid="${CONTROL[kind]}" datafieldname="${name}" disabled="${editable ? "false" : "true"}" /></cell>`;
  };
  const section = (name, title, fields, editable = []) =>
    `<section name="thur_${name}" showlabel="true" showbar="false" locklevel="0" id="{${randomUUID()}}" IsUserDefined="0" layout="varwidth" columns="1" labelwidth="140" celllabelalignment="Left" celllabelposition="Left"><labels><label description="${xmlText(title)}" languagecode="1033" /></labels><rows>${fields.map((f) => `<row>${cell(f, editable.includes(f))}</row>`).join("")}</rows></section>`;
  const column = (width, sections) => `<column width="${width}"><sections>${sections.join("")}</sections></column>`;
  const tab = (name, title, columns) => `<tab name="thur_${name}" verticallayout="true" id="{${randomUUID()}}" IsUserDefined="1" expanded="true" showlabel="true" locklevel="0"><labels><label description="${xmlText(title)}" languagecode="1033" /></labels><columns>${columns.join("")}</columns></tab>`;
  const header = `<header id="{${randomUUID()}}" celllabelposition="Top" columns="1111" labelwidth="115" celllabelalignment="Left"><rows><row>${col("BookingStatus", "ArrivalDate", "DepartureDate", "TotalValue").map((name) => cell(name, false, "header_")).join("")}</row></rows></header>`;
  const tabs = [
    tab("booking", "Booking", [
      column("33%", [section("guest", "Guest", ["cr9ef_name", "cr9ef_contact", ...col("GuestName", "Salutation", "FirstName", "LastName", "Email", "MobilePhone", "Nationality", "Language", "GuestId")], ["cr9ef_contact"]), section("loyalty", "Thuraya Rewards", col("LoyaltyTier", "LoyaltyNumber", "LoyaltyPoints", "PreviousStays"))]),
      column("33%", [section("stay", "Stay", col("BookingRef", "BookingStatus", "BookingChannel", "RoomType", "RoomNumber", "ArrivalDate", "DepartureDate", "Nights", "Adults", "Children", "RatePlan", "Guarantee"))]),
      column("34%", [section("value", "Stay value", ["transactioncurrencyid", ...col("NightlyRate", "RoomRevenue", "ExtrasRevenue", "AIRevenue", "TotalValue")]), section("arrival", "Arrival and check-in", col("ArrivalFlight", "ExpectedArrival", "ArrivalConfirmed", "AirportTransfer", "EarlyCheckIn", "LateCheckout", "CheckInMethod", "CheckedInOn", "IdDocument", "IdConfidence"))]),
    ]),
    tab("experience", "Guest experience", [
      column("50%", [section("concierge", "Notes for the AI concierge (the agents read them within a minute)", col("ConciergeNotes"), col("ConciergeNotes")), section("requests", "Requests and bookings", col("SpecialRequests", "HotelReservations", "BookingChanges"))]),
      column("50%", [section("profile", "Guest profile", col("Preferences", "GuestNotes", "StayHistory"))]),
    ]),
    tab("ai", "AI concierge", [
      column("50%", [section("aiwork", "What the AI concierge did", col("AIConversations", "LastAIContact", "Sentiment", "LastAISummary", "AIMissions", "OpenFollowUps"))]),
      column("50%", [section("sync", "Sync with the AI concierge app", [...col("RecordSource", "AppUpdatedBy", "AppRevision", "SyncedOn"), "ownerid", "modifiedon"])]),
    ]),
  ];
  return `<form><tabs>${tabs.join("")}</tabs>${header}</form>`;
}

async function ensureBookingForm(dv, envName) {
  const forms = (await dv.get(`systemforms?$select=formid,name,formxml&$filter=objecttypecode eq '${BOOKINGS.entity}' and type eq 2`)).value;
  if (!forms.length) throw new Error("the GuestBooking table has no main form");
  const done = [];
  for (const form of forms) {
    if (!FORCE_FORMS && form.formxml.includes('name="thur_aiwork"')) {
      done.push(`${form.name}: already there`);
      continue;
    }
    await fs.mkdir(BACKUPS, { recursive: true });
    await fs.writeFile(path.join(BACKUPS, `${envName}-${form.formid}.xml`), form.formxml);
    await dv.patch(`systemforms(${form.formid})`, { formxml: bookingForm() });
    done.push(`${form.name}: laid out`);
  }
  return done.join(", ");
}

/** A role that lets the app's identity write the GuestBooking table (its other rights come from the standard roles). */
async function ensureAppRole(dv) {
  if (!APP_CLIENT_ID) throw new Error("no client ID for the app's identity: set AZURE_CLIENT_ID to the managed identity's client ID (or pass --app <client ID>)");
  const user = (await dv.get(`systemusers?$select=systemuserid&$filter=applicationid eq ${APP_CLIENT_ID}`)).value[0];
  if (!user) throw new Error(`the app's application user (${APP_CLIENT_ID}) is not in this environment`);
  const root = (await dv.get("businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value eq null")).value[0].businessunitid;
  let role = (await dv.get(`roles?$select=roleid&$filter=name eq ${odataString(ROLE_NAME)} and _businessunitid_value eq ${root}`)).value[0];
  if (!role) role = { roleid: (await dv.post("roles", { name: ROLE_NAME, description: "The Al Thuraya AI concierge app's identity: keeps the GuestBooking table in sync", "businessunitid@odata.bind": `/businessunits(${root})` }, IN_SOLUTION)).id };
  const schema = (await dv.get(`EntityDefinitions(LogicalName='${BOOKINGS.entity}')?$select=SchemaName`)).SchemaName;
  const names = [...["Create", "Read", "Write", "Append", "AppendTo"].map((p) => `prv${p}${schema}`), "prvAppendToContact"];
  const privileges = (await dv.get(`privileges?$select=privilegeid,name&$filter=${names.map((n) => `name eq '${n}'`).join(" or ")}`)).value;
  if (privileges.length !== names.length) throw new Error(`found ${privileges.length} of ${names.length} privileges`);
  await dv.post(`roles(${role.roleid})/Microsoft.Dynamics.CRM.AddPrivilegesRole`, { Privileges: privileges.map((p) => ({ PrivilegeId: p.privilegeid, Depth: "Global", BusinessUnitId: root })) });
  const assigned = (await dv.get(`systemusers(${user.systemuserid})/systemuserroles_association?$select=roleid&$filter=roleid eq ${role.roleid}`)).value.length > 0;
  if (!assigned) await dv.post(`systemusers(${user.systemuserid})/systemuserroles_association/$ref`, { "@odata.id": `${dv.api}/roles(${role.roleid})` });
  return `${privileges.length} privileges (organization), ${assigned ? "already assigned" : "assigned"} to the app user`;
}

async function ensureQueue(dv, { name, description }) {
  if ((await dv.get(`queues?$select=queueid&$filter=${encodeURIComponent(`name eq ${odataString(name)}`)}`)).value.length) return "exists";
  await dv.post("queues", { name, description, queueviewtype: 0 });
  return "created";
}

/** The case categories: one subject per mission type under the hotel's root subject. */
async function ensureSubjects(dv) {
  const subjects = (await dv.get("subjects?$select=subjectid,title,_parentsubject_value&$top=500")).value;
  let root = subjects.find((s) => s.title === SUBJECT_ROOT && !s._parentsubject_value)?.subjectid;
  const created = [];
  if (!root) {
    root = (await dv.post("subjects?$select=subjectid", { title: SUBJECT_ROOT, description: "The hotel's operations the Al Thuraya AI agents run as cases" }, { Prefer: "return=representation" })).subjectid;
    created.push(SUBJECT_ROOT);
  }
  const have = new Set(subjects.filter((s) => s._parentsubject_value === root).map((s) => s.title));
  for (const title of new Set(Object.values(CATEGORIES))) {
    if (have.has(title)) continue;
    await dv.post("subjects", { title, "parentsubject@odata.bind": `/subjects(${root})` });
    created.push(title);
  }
  return created.length ? `created ${created.length}: ${created.join(", ")}` : `all ${have.size} present`;
}

/** A lookup from the case to the guest's GuestBooking row, so a mission's case links to the booking it changed. */
async function ensureCaseBooking(dv) {
  const logical = CASE_BOOKING.toLowerCase();
  const exists = () => dv.get(`EntityDefinitions(LogicalName='incident')/Attributes(LogicalName='${logical}')?$select=LogicalName`).then(() => true, () => false);
  if (await exists()) return "exists";
  const relationship = {
    "@odata.type": "Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata",
    SchemaName: `thur_${BOOKINGS.entity}_incident`,
    ReferencedEntity: BOOKINGS.entity,
    ReferencingEntity: "incident",
    CascadeConfiguration: { Assign: "NoCascade", Delete: "RemoveLink", Merge: "NoCascade", Reparent: "NoCascade", Share: "NoCascade", Unshare: "NoCascade" },
    Lookup: {
      "@odata.type": "Microsoft.Dynamics.CRM.LookupAttributeMetadata",
      AttributeType: "Lookup",
      AttributeTypeName: { Value: "LookupType" },
      SchemaName: CASE_BOOKING,
      DisplayName: label("Guest booking"),
      Description: label("The guest's booking (GuestBooking row) this case changed or concerns: set by the Al Thuraya AI agents"),
      RequiredLevel: { Value: "None", CanBeChanged: true, ManagedPropertyLogicalName: "canmodifyrequirementlevelsettings" },
    },
  };
  try {
    await dv.post("RelationshipDefinitions", relationship, IN_SOLUTION);
  } catch (error) {
    // A slow metadata create can be retried by the client after it succeeded: it is there then.
    if (!(await exists())) throw error;
  }
  return "created";
}

async function ensureCurrency(dv) {
  if ((await dv.get("transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'")).value.length) return "exists";
  await dv.post("transactioncurrencies", { currencyname: "Qatari Riyal", isocurrencycode: "QAR", currencysymbol: "QAR", exchangerate: 3.64, currencyprecision: 2 });
  return "created";
}

const BOOKING_KEY = BOOKING_COLUMNS.find((c) => c.schema === "cr9ef_BookingRef");
const results = [];
for (const [envName, url] of ENVIRONMENTS) {
  const dv = new Dataverse(url);
  const plan = PLAN[envName];
  console.log(`\n${envName}: ${url}`);
  const me = await dv.get("WhoAmI");
  const user = await dv.get(`systemusers(${me.UserId})?$select=fullname`);
  console.log(`  signed in as ${user.fullname}`);
  if (wanted("solution")) results.push(await step("publisher and solution", () => ensureSolution(dv)));
  if (wanted("columns")) for (const [entity, columns] of Object.entries(plan.columns)) results.push(await step(`${entity} columns`, () => ensureColumns(dv, entity, columns)));
  if (wanted("keys")) for (const [entity, column] of Object.entries(plan.keys)) results.push(await step(`${entity} alternate key ${column.schema.toLowerCase()}`, () => ensureKey(dv, entity, column)));
  if (wanted("forms")) for (const formId of FORMS) results.push(await step(`contact form ${formId}`, () => ensureFormSection(dv, envName, formId)));
  if (wanted("views")) results.push(await step("view: hotel guests", () => ensureView(dv, VIEWS.contact)));
  if (envName === "service" && wanted("views")) {
    results.push(await step("view: AI mission cases", () => ensureView(dv, VIEWS.incident("Al Thuraya AI mission cases", "Cases for the missions the Al Thuraya AI agents run", MISSIONS_ONLY, true))));
    results.push(await step("view: AI hand-offs", () => ensureView(dv, VIEWS.incident("Al Thuraya AI hand-offs to people", "Guests the Al Thuraya AI concierge handed to a person", HANDOFFS_ONLY, true))));
    results.push(await step("view: hand-offs waiting", () => ensureView(dv, VIEWS.incident("Al Thuraya hand-offs waiting for a person", "Guests the AI concierge handed to Guest Relations who still need a call back", `<condition attribute="statecode" operator="eq" value="0" />${HANDOFFS_ONLY}`, true))));
  }
  if (envName === "contactCenter" && wanted("views")) results.push(await step("view: AI hand-offs", () => ensureView(dv, VIEWS.incident("Al Thuraya AI hand-offs to people", "Guests the Al Thuraya AI concierge handed to a person"))));
  if (wanted("queues")) for (const queue of plan.queues ?? []) results.push(await step(`queue: ${queue.name}`, () => ensureQueue(dv, queue)));
  if (plan.subjects && wanted("subjects")) results.push(await step(`case categories (subjects under "${SUBJECT_ROOT}")`, () => ensureSubjects(dv)));
  if (plan.currency && wanted("currency")) results.push(await step("currency QAR", () => ensureCurrency(dv)));
  if (plan.bookings && wanted("bookings")) {
    results.push(await step("GuestBooking columns", () => ensureColumns(dv, BOOKINGS.entity, BOOKING_COLUMNS, IN_BOOKING_SOLUTION)));
    results.push(await step("GuestBooking alternate key cr9ef_bookingref", () => ensureKey(dv, BOOKINGS.entity, BOOKING_KEY, IN_BOOKING_SOLUTION)));
    results.push(await step("GuestBooking form", () => ensureBookingForm(dv, envName)));
    const objectTypeCode = (await dv.get(`EntityDefinitions(LogicalName='${BOOKINGS.entity}')?$select=ObjectTypeCode`)).ObjectTypeCode;
    results.push(await step("GuestBooking default, quick find and related views", () => ensureBookingSystemViews(dv, objectTypeCode)));
    for (const view of BOOKING_VIEWS) results.push(await step(`GuestBooking view: ${view.name}`, () => ensureView(dv, bookingView(objectTypeCode, view), IN_BOOKING_SOLUTION)));
    results.push(await step(`security role: ${ROLE_NAME}`, () => ensureAppRole(dv)));
  }
  if (plan.caseBooking && wanted("caseBooking")) results.push(await step(`case lookup ${CASE_BOOKING.toLowerCase()} → ${BOOKINGS.entity}`, () => ensureCaseBooking(dv)));
  const entities = ["contact", "incident", "opportunity", "phonecall", "task", ...(plan.bookings ? [BOOKINGS.entity] : [])];
  if (!ONLY || ONLY.has("publish") || ONLY.has("caseBooking")) results.push(await step("publish", async () => void (await dv.post("PublishXml", { ParameterXml: `<importexportxml><entities>${entities.map((e) => `<entity>${e}</entity>`).join("")}</entities></importexportxml>` }))));
}

// Alternate keys build their index in the background: wait so the app's first sync can use them.
for (const [envName, url] of wanted("keys") || wanted("bookings") ? ENVIRONMENTS : []) {
  const dv = new Dataverse(url);
  const keys = [...Object.entries(PLAN[envName].keys), ...(PLAN[envName].bookings ? [[BOOKINGS.entity, BOOKING_KEY]] : [])];
  for (const [entity, column] of keys) {
    const logical = column.schema.toLowerCase();
    for (let i = 0; i < 60; i++) {
      const key = (await dv.get(`EntityDefinitions(LogicalName='${entity}')/Keys?$select=KeyAttributes,EntityKeyIndexStatus`)).value.find((k) => k.KeyAttributes[0] === logical);
      if (!key || key.EntityKeyIndexStatus !== "Pending" && key.EntityKeyIndexStatus !== "InProgress") {
        console.log(`${envName}: ${entity} key ${logical} ${key?.EntityKeyIndexStatus ?? "missing"}`);
        if (key?.EntityKeyIndexStatus !== "Active") results.push(false);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
  }
}

const failed = results.filter((ok) => !ok).length;
console.log(failed ? `\n${failed} step(s) failed` : "\nAll environments ready.");
process.exit(failed ? 1 : 0);
