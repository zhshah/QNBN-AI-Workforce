// Dynamics 365 for the Telecommunications edition: QNBN's own solution beside the hotel's. In Customer Service it adds the
// Fibre Service and Service Order tables, QNBN columns on accounts, contacts and cases (trouble tickets: priority, the SLA
// clock, breach and service credits), lookups and alternate keys, views, a "QNBN Network Operations" app and the app
// identity's rights; in Sales the client columns and the fibre pipeline. --seed loads the same records as the app and
// Fabric (server/qnbn-data.js): QNBN's clients and their people, every fibre service, 90 days of service orders and
// trouble tickets (major incidents as parent cases with one child case per client), and the opportunities. Safe to run
// again: tables, columns and records already there are kept (records are matched on their QNBN IDs).
//
// The client-service and commercial records (server/qnbn-commercial.js) go to Customer Service too: complaints and
// billing disputes as cases, and tables for invoices, framework agreements, planned works, central office access,
// service reviews and damage claims.
//
// Each client is a full CRM record (server/qnbn-d365-crm.js): the company profile (server/qnbn-profiles.js), head office
// and billing address, account number, industry, tier, account manager, framework agreement and its term, the figures
// (monthly charges, services, latest order, tickets, balances, availability) and an escalation matrix; contacts carry
// their role, department and escalation level. --setup also adds QNBN's industries, the "QNBN Client 360", "QNBN Client
// contact" and "QNBN Case" forms and a full form for each QNBN table (server/qnbn-d365-forms.js), more views, and QNBN's
// product catalogue and price list in both environments; --seed also loads a support entitlement per client for its
// agreement term and each account's timeline (service reviews, account calls, renewal and collection tasks, notes).
//
// Vendor management (server/vendors.js, server/qnbn-d365-vendors.js): both editions' vendors and partners are accounts
// of relationship type Vendor, Partner or Supplier with their category, status, rates, contract, compliance and
// performance, their people are contacts, and every job they do is a Vendor Work Order (QNBN's from its field jobs).
//
// Field inventory (server/qnbn-inventory.js, server/qnbn-d365-inventory.js): Parts Stores, Spare Parts, Stock Levels
// and Stock Movements with their views, forms and a "Field inventory" group in the app; --seed loads today's stock.
//
// An environment without the Dynamics 365 apps (a Developer or plain Dataverse environment: no case table) gets the
// Dataverse-only flavour instead (scripts/qnbn-dataverse.js, server/dataverse-only.js): QNBN's own tables stand in for
// cases, opportunities, products, price lists and entitlements, and the seed writes the same records through them.
// --dataverse chooses it without asking the environment; with --dry as well nothing at all is sent.
//
//   node --env-file=.env scripts/qnbn-d365.js [--setup] [--seed] [--app] [--service <url>] [--sales <url>]
//     [--only accounts,contacts,services,orders,cases,pipeline,complaints,invoices,agreements,works,access,reviews,claims,entitlements,activities,vendors,inventory] [--dry] [--dataverse]
//
// Uses your Azure CLI sign-in (az login) as a System Administrator of each environment.
import { config } from "../server/config.js";
import { Dataverse, odataString } from "../server/dataverse.js";
import { NETWORK, networkAlong, networkRoute } from "../server/network-twin.js";
import { CLIENT_REACH, CLIENTS, dohaDay, dohaMidnight, PRODUCTS, QNBN_ANCHOR, reachColumns } from "../server/qnbn-data.js";
import { buildQnbnRecords, complaintStatus, disputeStatus, SHIFTED_TYPES, shiftDeep } from "../server/qnbn-commercial.js";
import { ACCESS, accessBody, AGREEMENT, agreementBody, B2B_CHOICES, B2B_KEYS, B2B_LOOKUPS, B2B_TABLES, CASE_COLUMNS_B2B, CLAIM, claimBody, complaintCaseBody, disputeCaseBody, INVOICE, invoiceBody, resolutionSubject, REVIEW, reviewBody, WORKS, workBody } from "../server/qnbn-d365-commercial.js";
import { ACCOUNT_COLUMNS, accountRef, primaryContactBody, caseBody, CASE_COLUMNS, CASE_KIND, CHOICES, CONTACT_COLUMNS, FIBRE, incidentCaseBody, KEYS, LOOKUPS, OPPORTUNITY_COLUMNS, ORDER, orderBody, PUBLISHER, QNBN_ACCOUNT, serviceBody, SOLUTION } from "../server/qnbn-d365-schema.js";
import { ACCOUNT_360_COLUMNS, account360Body, accountFigures, activityPlan, CATALOGUE, catalogueProducts, contact360Body, CONTACT_360_COLUMNS, contactRef, deliveryOrders, entitlementBody, entitlementName, INDUSTRY_OPTIONS, RETIRED_ACCOUNT_COLUMNS } from "../server/qnbn-d365-crm.js";
import { buildFormXml, layoutParts, NEW_FORMS, TABLE_FORMS } from "../server/qnbn-d365-forms.js";
import { INVENTORY_CHOICES, INVENTORY_KEYS, INVENTORY_LOOKUPS, INVENTORY_TABLES, inventoryRows, MOVE, PART, STOCK, STORE } from "../server/qnbn-d365-inventory.js";
import { qnbnInventory } from "../server/qnbn-inventory.js";
import { VENDOR_CHOICES, VENDOR_COLUMNS, VENDOR_KEY, vendorAccountBody, vendorContactBody, vendorRef, WORK_ORDER, WORK_ORDER_KEY, WORK_ORDER_LOOKUPS, WORK_ORDER_OPEN, workOrderBody, workOrdersFromJobs } from "../server/qnbn-d365-vendors.js";
import { builtInVendors, EDITIONS, performanceOf } from "../server/vendors.js";

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(`--${name}`) ? (argv[argv.indexOf(`--${name}`) + 1] ?? true) : fallback);
const flag = (name) => argv.includes(`--${name}`);
const DRY = flag("dry");
const ONLY = typeof arg("only") === "string" ? new Set(String(arg("only")).split(",")) : null;
const wants = (part) => !ONLY || ONLY.has(part);
const SERVICE_URL = arg("service", config.dynamics.service);
const SALES_URL = arg("sales", config.dynamics.sales || SERVICE_URL);
const APP_CLIENT_ID = arg("app", process.env.AZURE_CLIENT_ID);
if (typeof SERVICE_URL !== "string" || !SERVICE_URL) {
  console.error("Pass --service <url> or set D365_SERVICE_URL: the Customer Service (or Dataverse) environment. A separate Sales environment: --sales <url> or D365_SALES_URL.");
  process.exit(1);
}
const ROLE_NAME = "Al Thuraya AI concierge (app)";
const CONCURRENCY = 6;

const IN_SOLUTION = { "MSCRM.SolutionUniqueName": SOLUTION.uniquename };

// ---------- metadata ----------
const label = (value) => ({ "@odata.type": "Microsoft.Dynamics.CRM.Label", LocalizedLabels: [{ "@odata.type": "Microsoft.Dynamics.CRM.LocalizedLabel", Label: value, LanguageCode: 1033 }] });
const REQ = { Value: "None", CanBeChanged: true, ManagedPropertyLogicalName: "canmodifyrequirementlevelsettings" };
function attributeMetadata(c) {
  const common = { SchemaName: c.schema, DisplayName: label(c.label), Description: label(c.description ?? c.label), RequiredLevel: REQ };
  const type = (name) => ({ "@odata.type": `Microsoft.Dynamics.CRM.${name}AttributeMetadata`, AttributeType: name, AttributeTypeName: { Value: `${name}Type` } });
  switch (c.kind) {
    case "String":
      return { ...type("String"), MaxLength: c.maxLength ?? 100, FormatName: { Value: "Text" }, ...common };
    case "Memo":
      return { ...type("Memo"), Format: "TextArea", ImeMode: "Auto", MaxLength: c.maxLength ?? 2000, ...common };
    case "Date":
      return { ...type("DateTime"), Format: "DateOnly", DateTimeBehavior: { Value: "DateOnly" }, ImeMode: "Auto", ...common };
    case "DateTime":
      return { ...type("DateTime"), Format: "DateAndTime", DateTimeBehavior: { Value: "UserLocal" }, ImeMode: "Auto", ...common };
    case "Integer":
      return { ...type("Integer"), Format: "None", MinValue: c.min ?? 0, MaxValue: 2_147_483_647, ...common };
    case "Decimal":
      return { ...type("Decimal"), Precision: 2, MinValue: 0, MaxValue: 1_000_000_000, ...common };
    case "Money":
      return { ...type("Money"), Precision: 2, PrecisionSource: 2, MinValue: 0, MaxValue: 1_000_000_000, ImeMode: "Disabled", ...common };
    case "Boolean":
      return { ...type("Boolean"), DefaultValue: false, OptionSet: { "@odata.type": "Microsoft.Dynamics.CRM.BooleanOptionSetMetadata", OptionSetType: "Boolean", TrueOption: { Value: 1, Label: label("Yes") }, FalseOption: { Value: 0, Label: label("No") } }, ...common };
    case "Picklist":
      return { ...type("Picklist"), OptionSet: { "@odata.type": "Microsoft.Dynamics.CRM.OptionSetMetadata", IsGlobal: false, OptionSetType: "Picklist", Options: Object.values(c.options).map((o) => ({ Value: o.value, Label: label(o.label) })) }, ...common };
    default:
      throw new Error(`unknown column kind ${c.kind}`);
  }
}
// ---------- setup ----------
async function step(name, work) {
  if (DRY) return console.log(`  dry   ${name}`), true;
  try {
    const note = await work();
    console.log(`  ok    ${name}${note ? ` (${note})` : ""}`);
    return true;
  } catch (error) {
    console.log(`  FAIL  ${name}: ${String(error.message).slice(0, 400)}`);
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

async function ensureTable(dv, t) {
  const found = await dv.get(`EntityDefinitions(LogicalName='${t.logical}')?$select=LogicalName`).catch(() => null);
  if (found) return "exists";
  const primary = { ...attributeMetadata(t.primary), IsPrimaryName: true, RequiredLevel: { Value: "ApplicationRequired", CanBeChanged: true, ManagedPropertyLogicalName: "canmodifyrequirementlevelsettings" } };
  await dv.request("POST", "EntityDefinitions", { body: { "@odata.type": "Microsoft.Dynamics.CRM.EntityMetadata", SchemaName: t.schema, DisplayName: label(t.display), DisplayCollectionName: label(t.plural), Description: label(t.description), OwnershipType: "OrganizationOwned", IsActivity: false, HasNotes: true, HasActivities: false, PrimaryNameAttribute: t.primary.schema.toLowerCase(), Attributes: [primary] }, headers: IN_SOLUTION, timeoutMs: 180_000 });
  return "created";
}

async function ensureColumns(dv, entity, columns) {
  const have = new Set((await dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes?$select=LogicalName`)).map((a) => a.LogicalName));
  const missing = columns.filter((c) => !have.has(c.schema.toLowerCase()));
  for (const c of missing) await dv.request("POST", `EntityDefinitions(LogicalName='${entity}')/Attributes`, { body: attributeMetadata(c), headers: IN_SOLUTION, timeoutMs: 120_000 });
  return missing.length ? `added ${missing.length}` : `all ${columns.length} present`;
}

async function ensureLookup(dv, [schema, referenced, referencing, lbl]) {
  const logical = schema.toLowerCase();
  const exists = () => dv.get(`EntityDefinitions(LogicalName='${referencing}')/Attributes(LogicalName='${logical}')?$select=LogicalName`).then(() => true, () => false);
  if (await exists()) return "exists";
  const body = {
    "@odata.type": "Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata",
    SchemaName: `qnbn_${referenced}_${referencing}_${logical.replace("qnbn_", "")}`,
    ReferencedEntity: referenced,
    ReferencingEntity: referencing,
    CascadeConfiguration: { Assign: "NoCascade", Delete: "RemoveLink", Merge: "NoCascade", Reparent: "NoCascade", Share: "NoCascade", Unshare: "NoCascade" },
    Lookup: { "@odata.type": "Microsoft.Dynamics.CRM.LookupAttributeMetadata", AttributeType: "Lookup", AttributeTypeName: { Value: "LookupType" }, SchemaName: schema, DisplayName: label(lbl), Description: label(`${lbl} (QNBN)`), RequiredLevel: REQ },
  };
  try {
    await dv.request("POST", "RelationshipDefinitions", { body, headers: IN_SOLUTION, timeoutMs: 180_000 });
  } catch (error) {
    if (!(await exists())) throw error;
  }
  return "created";
}

async function ensureKey(dv, [entity, logical, schema, lbl]) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const keys = (await dv.get(`EntityDefinitions(LogicalName='${entity}')/Keys?$select=SchemaName,KeyAttributes,EntityKeyIndexStatus`)).value;
    const key = keys.find((k) => k.KeyAttributes.length === 1 && k.KeyAttributes[0] === logical);
    if (!key) {
      await dv.request("POST", `EntityDefinitions(LogicalName='${entity}')/Keys`, { body: { SchemaName: schema, DisplayName: label(lbl), KeyAttributes: [logical] }, headers: IN_SOLUTION, timeoutMs: 120_000 });
      continue;
    }
    if (key.EntityKeyIndexStatus === "Active") return "active";
    if (key.EntityKeyIndexStatus === "Failed") throw new Error("index failed: check for duplicate values");
    await new Promise((r) => setTimeout(r, 6000));
  }
  return "index still building";
}

async function ensureAppRole(dv) {
  if (!APP_CLIENT_ID) return "no client ID for the app's identity: set AZURE_CLIENT_ID to the managed identity's client ID";
  const user = (await dv.get(`systemusers?$select=systemuserid&$filter=applicationid eq ${APP_CLIENT_ID}`)).value[0];
  if (!user) return "no application user for the app in this environment";
  const root = (await dv.get("businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value eq null")).value[0].businessunitid;
  let role = (await dv.get(`roles?$select=roleid&$filter=name eq ${odataString(ROLE_NAME)} and _businessunitid_value eq ${root}`)).value[0];
  if (!role) role = { roleid: (await dv.post("roles", { name: ROLE_NAME, description: "The Al Thuraya AI Workforce app's identity", "businessunitid@odata.bind": `/businessunits(${root})` })).id };
  const names = [];
  for (const t of [FIBRE, ORDER, ...B2B_TABLES, WORK_ORDER, ...INVENTORY_TABLES]) for (const p of ["Create", "Read", "Write", "Append", "AppendTo"]) names.push(`prv${p}${t.schema}`);
  const privileges = (await dv.get(`privileges?$select=privilegeid,name&$filter=${names.map((n) => `name eq '${n}'`).join(" or ")}`)).value;
  await dv.post(`roles(${role.roleid})/Microsoft.Dynamics.CRM.AddPrivilegesRole`, { Privileges: privileges.map((p) => ({ PrivilegeId: p.privilegeid, Depth: "Global", BusinessUnitId: root })) });
  const assigned = (await dv.get(`systemusers(${user.systemuserid})/systemuserroles_association?$select=roleid&$filter=roleid eq ${role.roleid}`)).value.length > 0;
  if (!assigned) await dv.post(`systemusers(${user.systemuserid})/systemuserroles_association/$ref`, { "@odata.id": `${dv.api}/roles(${role.roleid})` });
  return `${privileges.length} privileges on the QNBN tables`;
}

async function ensureView(dv, { name, entity, primary, fetchxml, columns, description }) {
  const otc = (await dv.get(`EntityDefinitions(LogicalName='${entity}')?$select=ObjectTypeCode`)).ObjectTypeCode;
  const layoutxml = `<grid name="resultset" object="${otc}" jump="${columns[0][0]}" select="1" icon="1" preview="1"><row name="result" id="${primary}">${columns.map(([c, w]) => `<cell name="${c}" width="${w}" />`).join("")}</row></grid>`;
  const found = (await dv.get(`savedqueries?$select=savedqueryid&$filter=name eq ${odataString(name)} and returnedtypecode eq '${entity}'`)).value[0];
  if (found) {
    await dv.patch(`savedqueries(${found.savedqueryid})`, { description, fetchxml, layoutxml });
    return "updated";
  }
  await dv.request("POST", "savedqueries", { body: { name, description, returnedtypecode: entity, querytype: 0, fetchxml, layoutxml }, headers: IN_SOLUTION });
  return "created";
}
const fetchXml = (entity, attrs, filter, order) => `<fetch version="1.0" mapping="logical"><entity name="${entity}">${attrs.map((a) => `<attribute name="${a}" />`).join("")}${order ? `<order attribute="${order[0]}" descending="${order[1]}" />` : ""}<filter type="and">${filter}</filter></entity></fetch>`;
const VIEWS = [
  { name: "QNBN · Active fibre services", entity: FIBRE.logical, primary: "qnbn_fibreserviceid", description: "Every active fibre service with its client, product, SLA and monthly charge", fetchxml: fetchXml(FIBRE.logical, ["qnbn_name", "qnbn_title", "qnbn_account", "qnbn_product", "qnbn_criticality", "qnbn_slaprofile", "qnbn_mrc", "qnbn_region", "qnbn_activatedon"], `<condition attribute="qnbn_status" operator="eq" value="${CHOICES.serviceStatus.Active.value}" />`, ["qnbn_mrc", "true"]), columns: [["qnbn_name", 140], ["qnbn_title", 320], ["qnbn_account", 200], ["qnbn_product", 110], ["qnbn_criticality", 100], ["qnbn_slaprofile", 110], ["qnbn_mrc", 110], ["qnbn_region", 160], ["qnbn_activatedon", 110]] },
  { name: "QNBN · Open service orders", entity: ORDER.logical, primary: "qnbn_serviceorderid", description: "Orders in flight with their stage, committed date and risk", fetchxml: fetchXml(ORDER.logical, ["qnbn_name", "qnbn_title", "qnbn_account", "qnbn_stage", "qnbn_committedon", "qnbn_atrisk", "qnbn_quote"], `<condition attribute="qnbn_orderstatus" operator="eq" value="${CHOICES.orderStatus.Open.value}" />`, ["qnbn_committedon", "false"]), columns: [["qnbn_name", 120], ["qnbn_title", 340], ["qnbn_account", 200], ["qnbn_stage", 130], ["qnbn_committedon", 140], ["qnbn_atrisk", 80], ["qnbn_quote", 120]] },
  { name: "QNBN · Open trouble tickets", entity: "incident", primary: "incidentid", description: "QNBN trouble tickets being worked, most urgent first, with the repair-time deadline", fetchxml: fetchXml("incident", ["qnbn_ticketnumber", "title", "customerid", "qnbn_priority", "qnbn_frtdue", "qnbn_cause", "qnbn_majorincident", "createdon"], `<condition attribute="qnbn_ticketnumber" operator="not-null" /><condition attribute="statecode" operator="eq" value="0" />`, ["qnbn_priority", "false"]), columns: [["qnbn_ticketnumber", 120], ["title", 360], ["customerid", 200], ["qnbn_priority", 80], ["qnbn_frtdue", 140], ["qnbn_cause", 180], ["qnbn_majorincident", 110]] },
  { name: "QNBN · Major incidents", entity: "incident", primary: "incidentid", description: "Major incidents (a cable cut): the parent case with one child case per client", fetchxml: fetchXml("incident", ["title", "qnbn_majorincident", "qnbn_servicecount", "qnbn_segment", "createdon", "statecode"], `<condition attribute="qnbn_majorincident" operator="not-null" /><condition attribute="parentcaseid" operator="null" />`, ["createdon", "true"]), columns: [["title", 380], ["qnbn_majorincident", 120], ["qnbn_servicecount", 110], ["qnbn_segment", 110], ["createdon", 140], ["statecode", 90]] },
  { name: "QNBN · Open complaints", entity: "incident", primary: "incidentid", description: "Complaints from QNBN's clients being worked: category, severity, QNBN status, the resolve-by date and escalation", fetchxml: fetchXml("incident", ["qnbn_ticketnumber", "title", "customerid", "qnbn_complaintcategory", "qnbn_severity", "qnbn_casestatus", "qnbn_resolutiondue", "qnbn_escalationlevel", "createdon"], `<condition attribute="qnbn_casekind" operator="eq" value="${B2B_CHOICES.caseKind.Complaint.value}" /><condition attribute="statecode" operator="eq" value="0" />`, ["createdon", "true"]), columns: [["qnbn_ticketnumber", 120], ["title", 340], ["customerid", 200], ["qnbn_complaintcategory", 220], ["qnbn_severity", 90], ["qnbn_casestatus", 120], ["qnbn_resolutiondue", 140], ["qnbn_escalationlevel", 150]] },
  { name: "QNBN · All complaints", entity: "incident", primary: "incidentid", description: "Every complaint from QNBN's clients, newest first, with its channel and outcome", fetchxml: fetchXml("incident", ["qnbn_ticketnumber", "title", "customerid", "qnbn_complaintcategory", "qnbn_channel", "qnbn_casestatus", "qnbn_rootcause", "createdon"], `<condition attribute="qnbn_casekind" operator="eq" value="${B2B_CHOICES.caseKind.Complaint.value}" />`, ["createdon", "true"]), columns: [["qnbn_ticketnumber", 120], ["title", 320], ["customerid", 200], ["qnbn_complaintcategory", 220], ["qnbn_channel", 200], ["qnbn_casestatus", 110], ["qnbn_rootcause", 240], ["createdon", 130]] },
  { name: "QNBN · Billing disputes", entity: "incident", primary: "incidentid", description: "Billing disputes under the framework agreement: the invoice, the amount disputed and where they stand", fetchxml: fetchXml("incident", ["qnbn_ticketnumber", "title", "customerid", "qnbn_invoicenumber", "qnbn_disputedamount", "qnbn_casestatus", "qnbn_resolutiondue", "statecode", "createdon"], `<condition attribute="qnbn_casekind" operator="eq" value="${B2B_CHOICES.caseKind["Billing dispute"].value}" />`, ["createdon", "true"]), columns: [["qnbn_ticketnumber", 110], ["title", 320], ["customerid", 200], ["qnbn_invoicenumber", 130], ["qnbn_disputedamount", 130], ["qnbn_casestatus", 170], ["qnbn_resolutiondue", 140]] },
  { name: "QNBN · Overdue invoices", entity: INVOICE.logical, primary: "qnbn_invoiceid", description: "Invoices past their due date with a balance, largest first", fetchxml: fetchXml(INVOICE.logical, ["qnbn_name", "qnbn_title", "qnbn_account", "qnbn_period", "qnbn_dueon", "qnbn_balance", "qnbn_daysoverdue", "qnbn_invoicestatus"], `<condition attribute="qnbn_daysoverdue" operator="gt" value="0" />`, ["qnbn_balance", "true"]), columns: [["qnbn_name", 130], ["qnbn_account", 220], ["qnbn_period", 80], ["qnbn_dueon", 110], ["qnbn_balance", 130], ["qnbn_daysoverdue", 100], ["qnbn_invoicestatus", 140]] },
  { name: "QNBN · Invoices", entity: INVOICE.logical, primary: "qnbn_invoiceid", description: "Every invoice, newest billing period first", fetchxml: fetchXml(INVOICE.logical, ["qnbn_name", "qnbn_account", "qnbn_period", "qnbn_issuedon", "qnbn_total", "qnbn_paid", "qnbn_balance", "qnbn_invoicestatus"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_issuedon", "true"]), columns: [["qnbn_name", 130], ["qnbn_account", 220], ["qnbn_period", 80], ["qnbn_issuedon", 110], ["qnbn_total", 130], ["qnbn_paid", 130], ["qnbn_balance", 120], ["qnbn_invoicestatus", 140]] },
  { name: "QNBN · Framework agreements", entity: AGREEMENT.logical, primary: "qnbn_agreementid", description: "Master Services Framework Agreements with their term and renewal notice date", fetchxml: fetchXml(AGREEMENT.logical, ["qnbn_name", "qnbn_account", "qnbn_agreementstatus", "qnbn_commencedon", "qnbn_termendon", "qnbn_noticebyon", "qnbn_monthlyvalue", "qnbn_qnbnrepresentative"], `<condition attribute="qnbn_agreementtype" operator="eq" value="${B2B_CHOICES.agreementType["Master Services Framework Agreement"].value}" />`, ["qnbn_noticebyon", "false"]), columns: [["qnbn_name", 150], ["qnbn_account", 220], ["qnbn_agreementstatus", 200], ["qnbn_commencedon", 110], ["qnbn_termendon", 110], ["qnbn_noticebyon", 120], ["qnbn_monthlyvalue", 130], ["qnbn_qnbnrepresentative", 160]] },
  { name: "QNBN · Upcoming planned works", entity: WORKS.logical, primary: "qnbn_plannedworkid", description: "Planned works still to come, with the notice given and the clients affected", fetchxml: fetchXml(WORKS.logical, ["qnbn_name", "qnbn_title", "qnbn_windowstart", "qnbn_noticedays", "qnbn_shortnotice", "qnbn_clients", "qnbn_services", "qnbn_workstatus"], `<condition attribute="qnbn_workstatus" operator="in"><value>${B2B_CHOICES.workStatus.Planned.value}</value><value>${B2B_CHOICES.workStatus.Notified.value}</value></condition>`, ["qnbn_windowstart", "false"]), columns: [["qnbn_name", 120], ["qnbn_title", 340], ["qnbn_windowstart", 140], ["qnbn_noticedays", 90], ["qnbn_shortnotice", 90], ["qnbn_clients", 80], ["qnbn_services", 80], ["qnbn_workstatus", 110]] },
  { name: "QNBN · Central office access", entity: ACCESS.logical, primary: "qnbn_accessrequestid", description: "Clients' visits to their equipment in QNBN's central offices", fetchxml: fetchXml(ACCESS.logical, ["qnbn_name", "qnbn_title", "qnbn_account", "qnbn_slotstart", "qnbn_purpose", "qnbn_emergency", "qnbn_accessstatus"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_slotstart", "true"]), columns: [["qnbn_name", 120], ["qnbn_title", 260], ["qnbn_account", 200], ["qnbn_slotstart", 140], ["qnbn_purpose", 220], ["qnbn_emergency", 90], ["qnbn_accessstatus", 110]] },
  { name: "QNBN · Service reviews", entity: REVIEW.logical, primary: "qnbn_servicereviewid", description: "Monthly and quarterly service reviews with the clients: service levels, complaints and satisfaction", fetchxml: fetchXml(REVIEW.logical, ["qnbn_name", "qnbn_account", "qnbn_period", "qnbn_heldon", "qnbn_reviewstatus", "qnbn_breaches", "qnbn_complaints", "qnbn_csat", "qnbn_nps"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_heldon", "true"]), columns: [["qnbn_name", 150], ["qnbn_account", 220], ["qnbn_period", 90], ["qnbn_heldon", 130], ["qnbn_reviewstatus", 100], ["qnbn_breaches", 90], ["qnbn_complaints", 90], ["qnbn_csat", 80], ["qnbn_nps", 70]] },
  { name: "QNBN · Damage claims", entity: CLAIM.logical, primary: "qnbn_damageclaimid", description: "Claims against contractors who cut QNBN's cables, and what was recovered", fetchxml: fetchXml(CLAIM.logical, ["qnbn_name", "qnbn_title", "qnbn_contractor", "qnbn_permit", "qnbn_claimamount", "qnbn_claimstatus", "qnbn_recovered", "qnbn_raisedon"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_raisedon", "true"]), columns: [["qnbn_name", 110], ["qnbn_contractor", 200], ["qnbn_permit", 110], ["qnbn_claimamount", 130], ["qnbn_claimstatus", 190], ["qnbn_recovered", 130], ["qnbn_raisedon", 130]] },
  { name: "QNBN · Clients", entity: "account", primary: "accountid", description: "QNBN's clients: operators, government, health, energy, finance, media and cloud, with their tier, account manager, contract end and monthly charges", fetchxml: fetchXml("account", ["name", "accountnumber", "qnbn_clientid", "qnbn_tier", "qnbn_sector", "qnbn_slaprofile", "qnbn_accountmanager", "qnbn_activeservices", "qnbn_monthlyrecurring", "qnbn_contractend", "telephone1"], `<condition attribute="qnbn_clientid" operator="not-null" />`, ["name", "false"]), columns: [["name", 260], ["accountnumber", 100], ["qnbn_tier", 90], ["qnbn_sector", 170], ["qnbn_slaprofile", 110], ["qnbn_accountmanager", 220], ["qnbn_activeservices", 90], ["qnbn_monthlyrecurring", 130], ["qnbn_contractend", 110], ["telephone1", 120]] },
  { name: "QNBN · Contracts by end date", entity: "account", primary: "accountid", description: "Every client's framework agreement with its current term and renewal notice date, the soonest first", fetchxml: fetchXml("account", ["name", "accountnumber", "qnbn_msfa", "qnbn_contractstatus", "qnbn_contractstart", "qnbn_termstart", "qnbn_contractend", "qnbn_renewalnoticeby", "qnbn_monthlyrecurring", "qnbn_accountmanager"], `<condition attribute="qnbn_contractend" operator="not-null" />`, ["qnbn_renewalnoticeby", "false"]), columns: [["name", 240], ["accountnumber", 100], ["qnbn_msfa", 150], ["qnbn_contractstatus", 170], ["qnbn_contractstart", 110], ["qnbn_termstart", 110], ["qnbn_contractend", 110], ["qnbn_renewalnoticeby", 120], ["qnbn_monthlyrecurring", 130], ["qnbn_accountmanager", 220]] },
  { name: "QNBN · Client contacts", entity: "contact", primary: "contactid", description: "QNBN's clients' representatives with their role, escalation level and how to reach them", fetchxml: fetchXml("contact", ["fullname", "parentcustomerid", "jobtitle", "department", "qnbn_contactrole", "qnbn_escalationlevel", "emailaddress1", "telephone1"], `<condition attribute="qnbn_contactkey" operator="not-null" />`, ["fullname", "false"]), columns: [["fullname", 170], ["parentcustomerid", 200], ["jobtitle", 210], ["department", 160], ["qnbn_contactrole", 150], ["qnbn_escalationlevel", 160], ["emailaddress1", 170], ["telephone1", 120]] },
  { name: "QNBN · Client cases", entity: "incident", primary: "incidentid", description: "Every QNBN case (trouble tickets, major incidents, complaints and billing disputes), newest first", fetchxml: fetchXml("incident", ["qnbn_ticketnumber", "title", "customerid", "qnbn_casekind", "qnbn_priority", "statecode", "createdon"], `<condition attribute="qnbn_ticketnumber" operator="not-null" />`, ["createdon", "true"]), columns: [["qnbn_ticketnumber", 120], ["title", 340], ["customerid", 180], ["qnbn_casekind", 130], ["qnbn_priority", 80], ["statecode", 90], ["createdon", 130]] },
  { name: "QNBN · Client services", entity: FIBRE.logical, primary: "qnbn_fibreserviceid", description: "Fibre services in every status, the largest monthly charge first", fetchxml: fetchXml(FIBRE.logical, ["qnbn_name", "qnbn_title", "qnbn_product", "qnbn_status", "qnbn_slaprofile", "qnbn_mrc", "qnbn_activatedon"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_mrc", "true"]), columns: [["qnbn_name", 130], ["qnbn_title", 320], ["qnbn_product", 110], ["qnbn_status", 120], ["qnbn_slaprofile", 110], ["qnbn_mrc", 110], ["qnbn_activatedon", 110]] },
  { name: "QNBN · All service orders", entity: ORDER.logical, primary: "qnbn_serviceorderid", description: "Every service order with its stage, dates and charges, newest first", fetchxml: fetchXml(ORDER.logical, ["qnbn_name", "qnbn_title", "qnbn_account", "qnbn_stage", "qnbn_orderstatus", "qnbn_orderedon", "qnbn_committedon", "qnbn_rfson", "qnbn_mrc"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_orderedon", "true"]), columns: [["qnbn_name", 120], ["qnbn_title", 300], ["qnbn_account", 180], ["qnbn_stage", 120], ["qnbn_orderstatus", 100], ["qnbn_orderedon", 120], ["qnbn_committedon", 120], ["qnbn_rfson", 120], ["qnbn_mrc", 110]] },
  { name: "QNBN · All agreements", entity: AGREEMENT.logical, primary: "qnbn_agreementid", description: "Framework and sub-framework agreements with their term and renewal notice date", fetchxml: fetchXml(AGREEMENT.logical, ["qnbn_name", "qnbn_title", "qnbn_account", "qnbn_agreementtype", "qnbn_agreementstatus", "qnbn_commencedon", "qnbn_termstarton", "qnbn_termendon", "qnbn_noticebyon", "qnbn_monthlyvalue"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_name", "false"]), columns: [["qnbn_name", 150], ["qnbn_title", 260], ["qnbn_agreementtype", 200], ["qnbn_agreementstatus", 180], ["qnbn_commencedon", 110], ["qnbn_termstarton", 110], ["qnbn_termendon", 110], ["qnbn_noticebyon", 120], ["qnbn_monthlyvalue", 120]] },
  { name: "QNBN · Renewals due in 6 months", entity: AGREEMENT.logical, primary: "qnbn_agreementid", description: "Master Services Framework Agreements whose non-renewal notice date falls in the next six months", fetchxml: fetchXml(AGREEMENT.logical, ["qnbn_name", "qnbn_account", "qnbn_agreementstatus", "qnbn_termendon", "qnbn_noticebyon", "qnbn_services", "qnbn_monthlyvalue", "qnbn_qnbnrepresentative"], `<condition attribute="qnbn_agreementtype" operator="eq" value="${B2B_CHOICES.agreementType["Master Services Framework Agreement"].value}" /><condition attribute="qnbn_noticebyon" operator="next-x-months" value="6" />`, ["qnbn_noticebyon", "false"]), columns: [["qnbn_name", 150], ["qnbn_account", 220], ["qnbn_agreementstatus", 180], ["qnbn_termendon", 110], ["qnbn_noticebyon", 120], ["qnbn_services", 80], ["qnbn_monthlyvalue", 130], ["qnbn_qnbnrepresentative", 160]] },
  { name: "QNBN · Support entitlements", entity: "entitlement", primary: "entitlementid", description: "Each client's support entitlement for its framework agreement's current term", fetchxml: fetchXml("entitlement", ["name", "customerid", "startdate", "enddate", "statecode", "remainingterms"], `<condition attribute="name" operator="like" value="MSFA-%" />`, ["enddate", "false"]), columns: [["name", 260], ["customerid", 200], ["startdate", 110], ["enddate", 110], ["statecode", 90], ["remainingterms", 110]] },
  { name: "QNBN · Vendors and partners", entity: "account", primary: "accountid", description: "Vendors, partners and suppliers of both editions with their category, status, rating, punctuality, response and agreement end", fetchxml: fetchXml("account", ["name", "accountnumber", "customertypecode", "qnbn_vendorcategory", "qnbn_vendorstatus", "qnbn_vendorrating", "qnbn_ontimepct", "qnbn_responseminutes", "qnbn_vendorcontractend", "qnbn_edition"], `<condition attribute="qnbn_vendorid" operator="not-null" />`, ["name", "false"]), columns: [["name", 230], ["accountnumber", 100], ["customertypecode", 100], ["qnbn_vendorcategory", 220], ["qnbn_vendorstatus", 110], ["qnbn_vendorrating", 90], ["qnbn_ontimepct", 90], ["qnbn_responseminutes", 110], ["qnbn_vendorcontractend", 120], ["qnbn_edition", 100]] },
  { name: "QNBN · Vendor agreements by end date", entity: "account", primary: "accountid", description: "Vendor agreements with their term, annual cap and spend so far, the soonest to end first", fetchxml: fetchXml("account", ["name", "qnbn_vendorcontract", "qnbn_vendorcontractstart", "qnbn_vendorcontractend", "qnbn_annualcap", "qnbn_spendytd", "qnbn_vendorstatus", "qnbn_edition"], `<condition attribute="qnbn_vendorid" operator="not-null" /><condition attribute="qnbn_vendorcontractend" operator="not-null" />`, ["qnbn_vendorcontractend", "false"]), columns: [["name", 230], ["qnbn_vendorcontract", 130], ["qnbn_vendorcontractstart", 120], ["qnbn_vendorcontractend", 120], ["qnbn_annualcap", 130], ["qnbn_spendytd", 130], ["qnbn_vendorstatus", 110], ["qnbn_edition", 100]] },
  { name: "QNBN · Vendor compliance due", entity: "account", primary: "accountid", description: "Vendors whose insurance or trade licence expires in the next 90 days, or whose insurance certificate is missing", fetchxml: fetchXml("account", ["name", "qnbn_vendorcategory", "qnbn_insuranceexpiry", "qnbn_licenceexpiry", "qnbn_hsecertified", "qnbn_vendorstatus", "qnbn_edition"], `<condition attribute="qnbn_vendorid" operator="not-null" /><filter type="or"><condition attribute="qnbn_insuranceexpiry" operator="next-x-days" value="90" /><condition attribute="qnbn_licenceexpiry" operator="next-x-days" value="90" /><condition attribute="qnbn_insuranceexpiry" operator="null" /></filter>`, ["qnbn_insuranceexpiry", "false"]), columns: [["name", 240], ["qnbn_vendorcategory", 220], ["qnbn_insuranceexpiry", 130], ["qnbn_licenceexpiry", 130], ["qnbn_hsecertified", 100], ["qnbn_vendorstatus", 110], ["qnbn_edition", 100]] },
  { name: "QNBN · Vendor contacts", entity: "contact", primary: "contactid", description: "The vendors' and partners' people: dispatch desks, crew leads and account managers", fetchxml: fetchXml("contact", ["fullname", "parentcustomerid", "jobtitle", "department", "qnbn_escalationlevel", "telephone1", "emailaddress1"], `<condition attribute="qnbn_contactkey" operator="like" value="VC-%" />`, ["fullname", "false"]), columns: [["fullname", 200], ["parentcustomerid", 220], ["jobtitle", 200], ["department", 140], ["qnbn_escalationlevel", 160], ["telephone1", 120], ["emailaddress1", 170]] },
  { name: "QNBN · Vendor work orders", entity: WORK_ORDER.logical, primary: "qnbn_vendorworkorderid", description: "Every job given to a vendor, newest first: status, response, punctuality, cost and rating", fetchxml: fetchXml(WORK_ORDER.logical, ["qnbn_name", "qnbn_title", "qnbn_vendor", "qnbn_workorderstatus", "qnbn_requestedon", "qnbn_responseminutes", "qnbn_ontime", "qnbn_cost", "qnbn_rating"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_requestedon", "true"]), columns: [["qnbn_name", 120], ["qnbn_title", 330], ["qnbn_vendor", 180], ["qnbn_workorderstatus", 120], ["qnbn_requestedon", 140], ["qnbn_responseminutes", 100], ["qnbn_ontime", 80], ["qnbn_cost", 110], ["qnbn_rating", 70]] },
  { name: "QNBN · Open vendor work orders", entity: WORK_ORDER.logical, primary: "qnbn_vendorworkorderid", description: "Vendor jobs not finished yet: requested, accepted, en route or on site", fetchxml: fetchXml(WORK_ORDER.logical, ["qnbn_name", "qnbn_title", "qnbn_vendor", "qnbn_workorderstatus", "qnbn_requestedon", "qnbn_region", "qnbn_raisedby"], `<condition attribute="qnbn_workorderstatus" operator="in">${WORK_ORDER_OPEN.map((s) => `<value>${VENDOR_CHOICES.workOrderStatus[s].value}</value>`).join("")}</condition>`, ["qnbn_requestedon", "true"]), columns: [["qnbn_name", 120], ["qnbn_title", 330], ["qnbn_vendor", 180], ["qnbn_workorderstatus", 120], ["qnbn_requestedon", 140], ["qnbn_region", 160], ["qnbn_raisedby", 200]] },
  { name: "QNBN · Product catalogue", entity: "product", primary: "productid", description: "QNBN's products at their published tariffs and reference-offer prices (QAR a month)", fetchxml: fetchXml("product", ["name", "productnumber", "price", "defaultuomid", "statecode"], `<condition attribute="productnumber" operator="like" value="QNBN-%" />`, ["productnumber", "false"]), columns: [["name", 340], ["productnumber", 140], ["price", 120], ["defaultuomid", 100], ["statecode", 90]] },
  { name: "QNBN · Spare parts", entity: PART.logical, primary: `${PART.logical}id`, description: "QNBN's spare parts with their stock across the stores, minimum, open purchase orders and status", fetchxml: fetchXml(PART.logical, ["qnbn_name", "qnbn_title", "qnbn_category", "qnbn_available", "qnbn_reserved", "qnbn_minimumstock", "qnbn_onorder", "qnbn_stockstatus", "qnbn_criticality", "qnbn_vendor"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_name", "false"]), columns: [["qnbn_name", 130], ["qnbn_title", 300], ["qnbn_category", 130], ["qnbn_available", 90], ["qnbn_reserved", 90], ["qnbn_minimumstock", 100], ["qnbn_onorder", 90], ["qnbn_stockstatus", 130], ["qnbn_criticality", 100], ["qnbn_vendor", 180]] },
  { name: "QNBN · Parts below minimum", entity: PART.logical, primary: `${PART.logical}id`, description: "Spare parts whose available stock is below the minimum, or gone: reorder or move stock", fetchxml: fetchXml(PART.logical, ["qnbn_name", "qnbn_title", "qnbn_available", "qnbn_minimumstock", "qnbn_onorder", "qnbn_stockstatus", "qnbn_vendor", "qnbn_leadtimedays"], `<condition attribute="qnbn_stockstatus" operator="in"><value>${INVENTORY_CHOICES.stockStatus["Below minimum"].value}</value><value>${INVENTORY_CHOICES.stockStatus["Out of stock"].value}</value></condition>`, ["qnbn_available", "false"]), columns: [["qnbn_name", 130], ["qnbn_title", 300], ["qnbn_available", 90], ["qnbn_minimumstock", 100], ["qnbn_onorder", 90], ["qnbn_stockstatus", 130], ["qnbn_vendor", 180], ["qnbn_leadtimedays", 100]] },
  { name: "QNBN · Stock by store", entity: STOCK.logical, primary: `${STOCK.logical}id`, description: "Each spare part in each store: bin, on hand, reserved for open work and available", fetchxml: fetchXml(STOCK.logical, ["qnbn_name", "qnbn_sparepart", "qnbn_partsstore", "qnbn_bin", "qnbn_onhand", "qnbn_reserved", "qnbn_available", "qnbn_stockupdatedon"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_name", "false"]), columns: [["qnbn_name", 170], ["qnbn_sparepart", 200], ["qnbn_partsstore", 200], ["qnbn_bin", 120], ["qnbn_onhand", 90], ["qnbn_reserved", 90], ["qnbn_available", 90], ["qnbn_stockupdatedon", 140]] },
  { name: "QNBN · Stock movements", entity: MOVE.logical, primary: `${MOVE.logical}id`, description: "Spare parts reserved, issued to engineers, moved between stores and ordered, newest first", fetchxml: fetchXml(MOVE.logical, ["qnbn_name", "qnbn_title", "qnbn_movementtype", "qnbn_sparepart", "qnbn_quantity", "qnbn_fromstore", "qnbn_tostore", "qnbn_issuedto", "qnbn_by", "qnbn_movedon"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_movedon", "true"]), columns: [["qnbn_name", 190], ["qnbn_title", 320], ["qnbn_movementtype", 110], ["qnbn_sparepart", 180], ["qnbn_quantity", 80], ["qnbn_fromstore", 170], ["qnbn_tostore", 170], ["qnbn_issuedto", 150], ["qnbn_by", 150], ["qnbn_movedon", 140]] },
  { name: "QNBN · Parts stores", entity: STORE.logical, primary: `${STORE.logical}id`, description: "Where QNBN keeps its spare parts, with what each holds", fetchxml: fetchXml(STORE.logical, ["qnbn_name", "qnbn_title", "qnbn_storekind", "qnbn_site", "qnbn_partsheld", "qnbn_unitsonhand", "qnbn_stockvalue", "qnbn_hours"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_name", "false"]), columns: [["qnbn_name", 100], ["qnbn_title", 240], ["qnbn_storekind", 120], ["qnbn_site", 90], ["qnbn_partsheld", 90], ["qnbn_unitsonhand", 100], ["qnbn_stockvalue", 130], ["qnbn_hours", 240]] },
];

/** A model-driven app with QNBN's navigation: clients, services, orders, trouble tickets. */
async function ensureApp(dv) {
  const unique = "qnbn_NetworkOperations";
  let app = (await dv.get(`appmodules?$select=appmoduleid&$filter=uniquename eq '${unique}'`)).value[0];
  // Vendors open on their own view (a URL sub-area), since clients are accounts too.
  const vendorView = (await dv.get(`savedqueries?$select=savedqueryid&$filter=${encodeURIComponent("name eq 'QNBN · Vendors and partners' and returnedtypecode eq 'account'")}`)).value[0]?.savedqueryid;
  const vendorsArea = vendorView ? `<SubArea Id="qnbn_vendors" Url="/main.aspx?pagetype=entitylist&amp;etn=account&amp;viewid=${vendorView}" Title="Vendors &amp; partners" />` : `<SubArea Id="qnbn_vendors" Entity="account" Title="Vendors &amp; partners" />`;
  const sitemapxml = `<SiteMap IntroducedVersion="7.0.0.0"><Area Id="qnbn_area" Title="Network operations" ShowGroups="true"><Group Id="qnbn_clients" Title="Clients"><SubArea Id="qnbn_accounts" Entity="account" Title="Clients" /><SubArea Id="qnbn_contacts" Entity="contact" Title="People" /><SubArea Id="qnbn_activities" Entity="activitypointer" Title="Activities" /><SubArea Id="qnbn_entitlements" Entity="entitlement" Title="Support entitlements" /></Group><Group Id="qnbn_services" Title="Services"><SubArea Id="qnbn_fibre" Entity="${FIBRE.logical}" Title="Fibre services" /><SubArea Id="qnbn_orders" Entity="${ORDER.logical}" Title="Service orders" /></Group><Group Id="qnbn_assurance" Title="Assurance"><SubArea Id="qnbn_cases" Entity="incident" Title="Trouble tickets and complaints" /><SubArea Id="qnbn_works" Entity="${WORKS.logical}" Title="Planned works" /><SubArea Id="qnbn_access" Entity="${ACCESS.logical}" Title="Central office access" /><SubArea Id="qnbn_claims" Entity="${CLAIM.logical}" Title="Damage claims" /></Group><Group Id="qnbn_commercial" Title="Commercial"><SubArea Id="qnbn_invoices" Entity="${INVOICE.logical}" Title="Invoices" /><SubArea Id="qnbn_agreements" Entity="${AGREEMENT.logical}" Title="Framework agreements" /><SubArea Id="qnbn_reviews" Entity="${REVIEW.logical}" Title="Service reviews" /><SubArea Id="qnbn_products" Entity="product" Title="Product catalogue" /><SubArea Id="qnbn_pricelists" Entity="pricelevel" Title="Price lists" /></Group><Group Id="qnbn_vendormgmt" Title="Vendors &amp; partners">${vendorsArea}<SubArea Id="qnbn_workorders" Entity="${WORK_ORDER.logical}" Title="Vendor work orders" /></Group><Group Id="qnbn_inventory" Title="Field inventory"><SubArea Id="qnbn_spareparts" Entity="${PART.logical}" Title="Spare parts" /><SubArea Id="qnbn_stocklevels" Entity="${STOCK.logical}" Title="Stock by store" /><SubArea Id="qnbn_stockmovements" Entity="${MOVE.logical}" Title="Stock movements" /><SubArea Id="qnbn_partsstores" Entity="${STORE.logical}" Title="Parts stores" /></Group></Area></SiteMap>`;
  let sitemap = (await dv.get(`sitemaps?$select=sitemapid&$filter=sitemapnameunique eq '${unique}'`)).value[0];
  if (!sitemap) sitemap = { sitemapid: (await dv.request("POST", "sitemaps", { body: { sitemapname: "QNBN Network Operations", sitemapnameunique: unique, isappaware: true, sitemapxml }, headers: IN_SOLUTION })).id };
  else await dv.patch(`sitemaps(${sitemap.sitemapid})`, { sitemapxml });
  if (!app) app = { appmoduleid: (await dv.request("POST", "appmodules", { body: { name: "QNBN Network Operations", uniquename: unique, description: "QNBN's clients, fibre services, service orders and trouble tickets: kept in sync by the Al Thuraya AI Workforce", webresourceid: "953b9fac-1e5e-e611-80d6-00155ded156f", clienttype: 4, formfactor: 1, navigationtype: 0 }, headers: IN_SOLUTION })).id };
  // AddAppComponents takes a table from the reference's own type: a reference typed "entity" adds the metadata table
  // itself, so each table is referenced as one of its own rows (keyed by its metadata ID).
  const tableRef = async (logical) => {
    const m = await dv.get(`EntityDefinitions(LogicalName='${logical}')?$select=MetadataId,PrimaryIdAttribute`);
    return { "@odata.type": `Microsoft.Dynamics.CRM.${logical}`, [m.PrimaryIdAttribute]: m.MetadataId };
  };
  const components = [{ "@odata.type": "Microsoft.Dynamics.CRM.sitemap", sitemapid: sitemap.sitemapid }];
  for (const logical of ["account", "contact", FIBRE.logical, ORDER.logical, "incident", ...B2B_TABLES.map((t) => t.logical), WORK_ORDER.logical, ...INVENTORY_TABLES.map((t) => t.logical), "phonecall", "appointment", "task", "email", "entitlement", "product", "pricelevel", "productpricelevel"]) components.push(await tableRef(logical));
  // The metadata table an earlier version added by mistake.
  const entityTable = (await dv.get("EntityDefinitions(LogicalName='entity')?$select=MetadataId")).MetadataId;
  await dv.post("RemoveAppComponents", { AppId: app.appmoduleid, Components: [{ "@odata.type": "Microsoft.Dynamics.CRM.entity", entityid: entityTable }] }).catch(() => {});
  // The QNBN views are the app's lists (and its forms' grids): a table with QNBN views shows only those in this app.
  for (const v of await dv.list(`savedqueries?$select=savedqueryid&$filter=${encodeURIComponent("startswith(name,'QNBN · ')")}`)) components.push({ "@odata.type": "Microsoft.Dynamics.CRM.savedquery", savedqueryid: v.savedqueryid });
  // The QNBN app opens its own main forms for clients, people and cases (the other apps keep theirs).
  for (const f of NEW_FORMS) {
    const form = (await dv.get(`systemforms?$select=formid&$filter=name eq ${odataString(f.name)} and objecttypecode eq '${f.entity}' and type eq 2`)).value[0];
    if (form) components.push({ "@odata.type": "Microsoft.Dynamics.CRM.systemform", formid: form.formid });
  }
  // One at a time: a batch with a component the app already has is refused as a whole.
  for (const component of components) {
    await dv.post("AddAppComponents", { AppId: app.appmoduleid, Components: [component] }).catch((error) => {
      if (!/already|duplicate|exists/i.test(error.message)) throw error;
    });
  }
  await dv.post("PublishXml", { ParameterXml: `<importexportxml><appmodules><appmodule>${app.appmoduleid}</appmodule></appmodules><sitemaps><sitemap>${sitemap.sitemapid}</sitemap></sitemaps></importexportxml>` });
  // Shared with the app identity's role: the console finds the app to open QNBN's records and lists in it.
  const root = (await dv.get("businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value eq null")).value[0].businessunitid;
  const role = (await dv.get(`roles?$select=roleid&$filter=name eq ${odataString(ROLE_NAME)} and _businessunitid_value eq ${root}`)).value[0];
  const shared = role && (await dv.get(`appmodules(${app.appmoduleid})/appmoduleroles_association?$select=roleid&$filter=roleid eq ${role.roleid}`)).value.length > 0;
  if (role && !shared) await dv.post(`appmodules(${app.appmoduleid})/appmoduleroles_association/$ref`, { "@odata.id": `${dv.api}/roles(${role.roleid})` });
  return `app ${app.appmoduleid}${role ? ", shared with the app identity's role" : ""}`;
}

// ---------- the client record: industries, forms and the product catalogue ----------
/** QNBN's industries on the account's industry list (after Dynamics 365's own 33). */
async function ensureIndustries(dv) {
  const meta = await dv.get("EntityDefinitions(LogicalName='account')/Attributes(LogicalName='industrycode')/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$select=LogicalName&$expand=OptionSet($select=Options)");
  const have = new Set(meta.OptionSet.Options.map((o) => o.Value));
  const missing = INDUSTRY_OPTIONS.filter((o) => !have.has(o.value));
  for (const o of missing) await dv.post("InsertOptionValue", { EntityLogicalName: "account", AttributeLogicalName: "industrycode", Value: o.value, Label: label(o.label), SolutionUniqueName: SOLUTION.uniquename });
  return missing.length ? `added ${missing.length}` : `all ${INDUSTRY_OPTIONS.length} present`;
}

/** Account columns an earlier version added, removed once no form uses them. */
async function retireColumns(dv) {
  const have = new Set((await dv.list("EntityDefinitions(LogicalName='account')/Attributes?$select=LogicalName")).map((a) => a.LogicalName));
  const gone = RETIRED_ACCOUNT_COLUMNS.filter((c) => have.has(c));
  for (const c of gone) await dv.request("DELETE", `EntityDefinitions(LogicalName='account')/Attributes(LogicalName='${c}')`, { timeoutMs: 180_000 });
  return gone.length ? `removed ${gone.join(", ")}` : "none left";
}

/** A table's columns as forms place them: type, string format and display name. */
async function attributeMeta(dv, entity) {
  const all = await dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes?$select=LogicalName,AttributeType,DisplayName,IsValidForForm`);
  const strings = await dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes/Microsoft.Dynamics.CRM.StringAttributeMetadata?$select=LogicalName,FormatName`);
  const format = new Map(strings.map((s) => [s.LogicalName, s.FormatName?.Value ?? null]));
  return new Map(all.filter((a) => a.IsValidForForm !== false).map((a) => [a.LogicalName, { type: a.AttributeType, format: format.get(a.LogicalName) ?? null, label: a.DisplayName?.UserLocalizedLabel?.Label ?? null }]));
}

async function formContext(dv) {
  const views = new Map((await dv.list(`savedqueries?$select=savedqueryid,name&$filter=${encodeURIComponent("startswith(name,'QNBN · ')")}`)).map((v) => [v.name, v.savedqueryid]));
  const metas = new Map();
  return { views, meta: async (entity) => metas.get(entity) ?? metas.set(entity, await attributeMeta(dv, entity)).get(entity) };
}

/** A form from its layout: the QNBN tables' "Information" forms are rewritten, the new forms created or updated. */
async function ensureForm(dv, layout, ctx) {
  const meta = await ctx.meta(layout.entity);
  const formxml = buildFormXml(layout, { meta: (name) => meta.get(name) ?? null, viewId: (name) => ctx.views.get(name) ?? null });
  const found = (await dv.get(`systemforms?$select=formid&$filter=${encodeURIComponent(`name eq ${odataString(layout.name)} and objecttypecode eq '${layout.entity}' and type eq 2`)}`)).value[0];
  const parts = layoutParts(layout);
  if (found) {
    await dv.patch(`systemforms(${found.formid})`, { formxml, ...(layout.description ? { description: layout.description } : {}) });
    return `updated: ${parts.fields.size} fields, ${parts.grids.length} grids`;
  }
  if (!NEW_FORMS.includes(layout)) throw new Error(`${layout.entity} has no main form named ${layout.name}`);
  await dv.request("POST", "systemforms", { body: { name: layout.name, description: layout.description, objecttypecode: layout.entity, type: 2, formxml, formactivationstate: 1 }, headers: IN_SOLUTION, timeoutMs: 120_000 });
  return `created: ${parts.fields.size} fields, ${parts.grids.length} grids`;
}

/** QNBN's products, unit group and price list (QAR), the products published and priced. */
async function ensureCatalogue(dv) {
  const currency = (await dv.get("transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'")).value[0];
  if (!currency) throw new Error("this environment has no Qatari riyal (QAR) currency");
  const qarBind = { "transactioncurrencyid@odata.bind": `/transactioncurrencies(${currency.transactioncurrencyid})` };
  let group = (await dv.get(`uomschedules?$select=uomscheduleid&$filter=${encodeURIComponent(`name eq ${odataString(CATALOGUE.unitGroup)}`)}`)).value[0];
  if (!group) group = { uomscheduleid: (await dv.post("uomschedules", { name: CATALOGUE.unitGroup, baseuomname: CATALOGUE.baseUnit, description: "What QNBN sells in: one fibre service, link, rack or cross-connect" })).id };
  const unit = (await dv.get(`uoms?$select=uomid&$filter=_uomscheduleid_value eq ${group.uomscheduleid} and isschedulebaseuom eq true`)).value[0];
  let list = (await dv.get(`pricelevels?$select=pricelevelid&$filter=${encodeURIComponent(`name eq ${odataString(CATALOGUE.priceList)}`)}`)).value[0];
  if (!list) list = { pricelevelid: (await dv.post("pricelevels", { name: CATALOGUE.priceList, description: CATALOGUE.priceListDescription, begindate: CATALOGUE.begins, enddate: CATALOGUE.ends, ...qarBind })).id };
  const have = new Map((await dv.list(`products?$select=productid,productnumber,statecode&$filter=${encodeURIComponent("startswith(productnumber,'QNBN-')")}`)).map((p) => [p.productnumber, p]));
  let created = 0;
  let published = 0;
  for (const p of catalogueProducts()) {
    let row = have.get(p.productnumber);
    if (!row) {
      const id = (await dv.post("products", { name: p.name, productnumber: p.productnumber, description: p.description, producttypecode: 3, quantitydecimal: 0, price: p.price, "defaultuomscheduleid@odata.bind": `/uomschedules(${group.uomscheduleid})`, "defaultuomid@odata.bind": `/uoms(${unit.uomid})`, ...qarBind })).id;
      row = { productid: id, ...(await dv.get(`products(${id})?$select=statecode`)) };
      created++;
    }
    const item = (await dv.get(`productpricelevels?$select=productpricelevelid&$filter=_productid_value eq ${row.productid} and _pricelevelid_value eq ${list.pricelevelid}`)).value[0];
    if (!item) await dv.post("productpricelevels", { "pricelevelid@odata.bind": `/pricelevels(${list.pricelevelid})`, "productid@odata.bind": `/products(${row.productid})`, "uomid@odata.bind": `/uoms(${unit.uomid})`, amount: p.price, pricingmethodcode: 1, quantitysellingcode: 1, ...qarBind });
    if (row.statecode === 2) {
      await dv.patch(`products(${row.productid})`, { "pricelevelid@odata.bind": `/pricelevels(${list.pricelevelid})` });
      await dv.post(`products(${row.productid})/Microsoft.Dynamics.CRM.PublishProductHierarchy`, {});
      published++;
    }
  }
  return `${created} products created, ${published} published, price list ${CATALOGUE.priceList}`;
}

async function setup() {
  const cs = new Dataverse(SERVICE_URL);
  console.log(`Customer Service: ${SERVICE_URL}`);
  await step("publisher and solution", () => ensureSolution(cs));
  for (const t of [FIBRE, ORDER, ...B2B_TABLES, WORK_ORDER, ...INVENTORY_TABLES]) {
    await step(`table ${t.logical}`, () => ensureTable(cs, t));
    await step(`${t.logical} columns`, () => ensureColumns(cs, t.logical, t.columns));
  }
  await step("account columns", () => ensureColumns(cs, "account", [...ACCOUNT_COLUMNS, ...ACCOUNT_360_COLUMNS, ...VENDOR_COLUMNS]));
  await step("contact columns", () => ensureColumns(cs, "contact", [...CONTACT_COLUMNS, ...CONTACT_360_COLUMNS]));
  await step("account industries", () => ensureIndustries(cs));
  await step("case columns", () => ensureColumns(cs, "incident", [...CASE_COLUMNS, ...CASE_COLUMNS_B2B]));
  for (const lookup of [...LOOKUPS, ...B2B_LOOKUPS, ...WORK_ORDER_LOOKUPS, ...INVENTORY_LOOKUPS]) await step(`lookup ${lookup[2]}.${lookup[0].toLowerCase()} → ${lookup[1]}`, () => ensureLookup(cs, lookup));
  for (const key of [...KEYS, ...B2B_KEYS, VENDOR_KEY, WORK_ORDER_KEY, ...INVENTORY_KEYS]) await step(`key ${key[0]}.${key[1]}`, () => ensureKey(cs, key));
  await step("app identity's rights", () => ensureAppRole(cs));
  await step("publish", async () => void (await cs.request("POST", "PublishXml", { body: { ParameterXml: `<importexportxml><entities>${["account", "contact", "incident", FIBRE.logical, ORDER.logical, ...B2B_TABLES.map((t) => t.logical), WORK_ORDER.logical, ...INVENTORY_TABLES.map((t) => t.logical)].map((e) => `<entity>${e}</entity>`).join("")}</entities></importexportxml>` }, timeoutMs: 300_000 })));
  for (const view of VIEWS) await step(`view ${view.name}`, () => ensureView(cs, view));
  const forms = DRY ? null : await formContext(cs);
  for (const layout of [...TABLE_FORMS, ...NEW_FORMS]) await step(`form ${layout.entity} · ${layout.name}`, () => ensureForm(cs, layout, forms));
  await step("publish forms", async () => void (await cs.request("POST", "PublishXml", { body: { ParameterXml: `<importexportxml><entities>${[...new Set([...TABLE_FORMS, ...NEW_FORMS].map((l) => l.entity))].map((e) => `<entity>${e}</entity>`).join("")}</entities></importexportxml>` }, timeoutMs: 600_000 })));
  await step("retired account columns", () => retireColumns(cs));
  await step("QNBN Network Operations app", () => ensureApp(cs));
  await step("product catalogue and price list", () => ensureCatalogue(cs));

  const sales = new Dataverse(SALES_URL);
  console.log(`Sales: ${SALES_URL}`);
  await step("publisher and solution", () => ensureSolution(sales));
  await step("account columns", () => ensureColumns(sales, "account", [...ACCOUNT_COLUMNS, ...ACCOUNT_360_COLUMNS]));
  await step("contact columns", () => ensureColumns(sales, "contact", [...CONTACT_COLUMNS, ...CONTACT_360_COLUMNS]));
  await step("account industries", () => ensureIndustries(sales));
  await step("retired account columns", () => retireColumns(sales));
  await step("opportunity columns", () => ensureColumns(sales, "opportunity", OPPORTUNITY_COLUMNS));
  for (const key of [KEYS[2], KEYS[3], ["opportunity", "qnbn_opportunitynumber", "qnbn_OpportunityNumberKey", "QNBN opportunity"]]) await step(`key ${key[0]}.${key[1]}`, () => ensureKey(sales, key));
  await step("publish", async () => void (await sales.request("POST", "PublishXml", { body: { ParameterXml: "<importexportxml><entities><entity>account</entity><entity>contact</entity><entity>opportunity</entity></entities></importexportxml>" }, timeoutMs: 300_000 })));
  await step("product catalogue and price list", () => ensureCatalogue(sales));
}
// ---------- seeding ----------
/** Complaints and billing disputes as cases (closed when they are resolved), and the kind of every QNBN case. */
async function seedCases(cs, data, currency) {
  const now = Date.now();
  const rows = [...data.complaints.filter((c) => c.openedAt <= now).map((c) => ({ kind: "complaint", id: c.id, record: c, at: c.openedAt, done: ["Resolved", "Closed"].includes(complaintStatus(c, now)), body: () => complaintCaseBody(c, now, currency), closedAt: c.resolvedAt })), ...data.disputes.filter((x) => x.noticeAt <= now).map((x) => ({ kind: "dispute", id: x.id, record: x, at: x.noticeAt, done: disputeStatus(x, now) === "Resolved", body: () => disputeCaseBody(x, now, currency), closedAt: x.resolvedAt }))];
  const have = await existing(cs, "incidents", "qnbn_ticketnumber", "startswith(qnbn_ticketnumber,'CMP-') or startswith(qnbn_ticketnumber,'BD-')");
  const todo = rows.filter((r) => !have.has(r.id));
  const r1 = DRY ? { ok: todo.length, failed: 0 } : await pool(todo, (r) => cs.post("incidents", { ...r.body(), overriddencreatedon: iso(r.at) }));
  report(`complaints and billing disputes (${todo.length} new of ${rows.length})`, todo.length, r1);
  // Cases already there take today's state (status, escalation, acknowledgement) unless they are closed.
  const active = DRY ? new Set() : new Set((await cs.list(`incidents?$select=qnbn_ticketnumber&$filter=${encodeURIComponent("statecode eq 0 and (startswith(qnbn_ticketnumber,'CMP-') or startswith(qnbn_ticketnumber,'BD-'))")}`)).map((r) => r.qnbn_ticketnumber));
  const refresh = rows.filter((r) => have.has(r.id) && active.has(r.id));
  if (refresh.length) report("complaints and disputes brought up to date", refresh.length, DRY ? { ok: refresh.length, failed: 0 } : await pool(refresh, (r) => cs.patch(`incidents(qnbn_ticketnumber=${odataString(r.id)})`, r.body())));
  const close = rows.filter((r) => r.done && (!have.has(r.id) || active.has(r.id)));
  const r2 = DRY ? { ok: close.length, failed: 0 } : await pool(close, (r) => cs.post("CloseIncident", { Status: 5, IncidentResolution: { subject: resolutionSubject(r.kind, r.record), actualend: iso(r.closedAt), "incidentid@odata.bind": `/incidents(qnbn_ticketnumber=${odataString(r.id)})` } }).catch((error) => {
    if (!/already|closed|resolved|state/i.test(error.message)) throw error;
  }));
  report("complaint and dispute resolutions", close.length, r2);
  // Trouble tickets and major incidents loaded before the Case kind column existed.
  const untyped = DRY ? [] : await cs.list(`incidents?$select=qnbn_ticketnumber&$filter=${encodeURIComponent("qnbn_casekind eq null and (startswith(qnbn_ticketnumber,'TT-') or startswith(qnbn_ticketnumber,'MI-'))")}`);
  if (untyped.length) report("case kinds for tickets and major incidents", untyped.length, await pool(untyped, (r) => cs.patch(`incidents(qnbn_ticketnumber=${odataString(r.qnbn_ticketnumber)})`, { qnbn_casekind: r.qnbn_ticketnumber.startsWith("MI-") ? CASE_KIND.incident : CASE_KIND.ticket })));
}
async function pool(items, work) {
  let i = 0;
  let ok = 0;
  const errors = [];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (i < items.length) {
      const item = items[i++];
      try {
        await work(item);
        ok++;
      } catch (error) {
        errors.push(String(error.message).slice(0, 240));
      }
    }
  }));
  return { ok, failed: errors.length, errors: errors.slice(0, 3) };
}
const report = (what, total, r) => console.log(`  ${r.failed ? "WARN" : "ok  "}  ${what}: ${r.ok}/${total}${r.failed ? ` (${r.failed} failed: ${r.errors.join(" | ")})` : ""}`);
const iso = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const day = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? dohaDay(ms) : null);
const clip = (text, max) => String(text ?? "").slice(0, max);
async function existing(dv, set, key, filter = `${key} ne null`) {
  const rows = await dv.list(`${set}?$select=${key}&$filter=${encodeURIComponent(filter)}`);
  return new Set(rows.map((r) => r[key]));
}
async function qar(dv) {
  const row = (await dv.get("transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'")).value[0];
  return row ? { "transactioncurrencyid@odata.bind": `/transactioncurrencies(${row.transactioncurrencyid})` } : {};
}

const SITE_NAME = Object.fromEntries(NETWORK.sites.map((s) => [s.id, s.name]));
const figuresOf = (c, data, now) => accountFigures(c, data, now, { siteName: (id) => SITE_NAME[id] ?? id });

/** Every client as a full account: company profile, addresses, relationship, framework agreement and figures (QAR). */
async function seedAccounts(dv, label, data) {
  const now = Date.now();
  const have = await existing(dv, "accounts", "qnbn_clientid");
  const currency = DRY ? {} : await qar(dv);
  const priceList = DRY ? null : ((await dv.get(`pricelevels?$select=pricelevelid&$filter=${encodeURIComponent(`name eq ${odataString(CATALOGUE.priceList)}`)}`)).value[0]?.pricelevelid ?? null);
  const rows = [QNBN_ACCOUNT, ...CLIENTS].map((c) => ({ ...c, since: c.since ?? 2014 }));
  const bodyOf = (c) => account360Body(c, c.id === QNBN_ACCOUNT.id ? null : figuresOf(c, data, now), { people: data.contacts, currency, priceList, now });
  // The parent organisation (QatarEnergy, Qatar Foundation, MCIT) is linked once every account exists.
  const withoutParent = (c) => {
    const { "parentaccountid@odata.bind": _parent, ...body } = bodyOf(c);
    return body;
  };
  const r = DRY ? { ok: rows.length, failed: 0 } : await pool(rows, (c) => (have.has(c.id) ? dv.patch(`accounts(qnbn_clientid=${odataString(c.id)})`, withoutParent(c)) : dv.post("accounts", { ...withoutParent(c), overriddencreatedon: `${c.since}-02-01T08:00:00Z` })));
  report(`${label} accounts`, rows.length, r);
  const children = rows.filter((c) => bodyOf(c)["parentaccountid@odata.bind"]);
  const linked = DRY ? { ok: children.length, failed: 0 } : await pool(children, (c) => dv.patch(`accounts(qnbn_clientid=${odataString(c.id)})`, { "parentaccountid@odata.bind": bodyOf(c)["parentaccountid@odata.bind"] }));
  report(`${label} parent organisations`, children.length, linked);
}
async function seedContacts(dv, label, data, primaryOnly = false) {
  const have = await existing(dv, "contacts", "qnbn_contactkey");
  const rows = data.contacts.filter((p) => !primaryOnly || p.primary);
  const r = DRY ? { ok: rows.length, failed: 0 } : await pool(rows, (p) => (have.has(p.id) ? dv.patch(`contacts(qnbn_contactkey=${odataString(p.id)})`, contact360Body(p)) : dv.post("contacts", contact360Body(p))));
  report(`${label} contacts`, rows.length, r);
  // Each client account names its primary representative.
  const primary = rows.filter((p) => p.primary);
  const linked = DRY ? { ok: primary.length, failed: 0 } : await pool(primary, (p) => dv.patch(`accounts(qnbn_clientid=${odataString(p.client)})`, primaryContactBody(p.id)));
  report(`${label} accounts' primary contacts`, primary.length, linked);
}

/**
 * Both editions' vendors and partners (accounts), their people (contacts) and, for QNBN, a work order for every field job
 * its vendors' crews did in the last 90 days; the figures (jobs, punctuality, response, spend) from those jobs.
 */
async function seedVendors(cs, data) {
  const now = Date.now();
  const currency = DRY ? {} : await qar(cs);
  const rows = EDITIONS.flatMap((edition) => builtInVendors(edition, now).map((v) => ({ v, perf: performanceOf(v, edition === "telecom" ? data.jobs : [], now) })));
  const have = DRY ? new Set() : await existing(cs, "accounts", "qnbn_vendorid");
  const r1 = DRY ? { ok: rows.length, failed: 0 } : await pool(rows, ({ v, perf }) => (have.has(v.id) ? cs.patch(vendorRef(v.id).slice(1), vendorAccountBody(v, perf, { currency })) : cs.post("accounts", { ...vendorAccountBody(v, perf, { currency }), overriddencreatedon: `${v.since}-03-01T08:00:00Z` })));
  report(`vendors and partners (${rows.filter(({ v }) => !have.has(v.id)).length} new)`, rows.length, r1);
  const people = rows.flatMap(({ v }) => v.contacts.map((c) => ({ c, v })));
  const known = DRY ? new Set() : await existing(cs, "contacts", "qnbn_contactkey", "startswith(qnbn_contactkey,'VC-')");
  const r2 = DRY ? { ok: people.length, failed: 0 } : await pool(people, ({ c, v }) => (known.has(c.id) ? cs.patch(`contacts(qnbn_contactkey=${odataString(c.id)})`, vendorContactBody(c, v)) : cs.post("contacts", vendorContactBody(c, v))));
  report("vendor contacts", people.length, r2);
  const r3 = DRY ? { ok: rows.length, failed: 0 } : await pool(rows, ({ v }) => cs.patch(vendorRef(v.id).slice(1), primaryContactBody(v.contacts.find((c) => c.primary)?.id ?? v.contacts[0].id)));
  report("vendors' primary contacts", rows.length, r3);
  const orders = workOrdersFromJobs(rows.filter(({ v }) => v.edition === "telecom").map(({ v }) => v), { jobs: data.jobs, tickets: data.tickets, orders: data.orders }, now);
  const done = DRY ? new Set() : await existing(cs, WORK_ORDER.set, "qnbn_name");
  const r4 = DRY ? { ok: orders.length, failed: 0 } : await pool(orders, (wo) => (done.has(wo.id) ? cs.patch(`${WORK_ORDER.set}(qnbn_name=${odataString(wo.id)})`, workOrderBody(wo, { currency })) : cs.post(WORK_ORDER.set, { ...workOrderBody(wo, { currency }), overriddencreatedon: iso(wo.requestedAt) })));
  report(`vendor work orders (${orders.filter((wo) => !done.has(wo.id)).length} new)`, orders.length, r4);
}

/** A support entitlement per client for its framework agreement's current term, active. */
async function seedEntitlements(cs, data) {
  const now = Date.now();
  const have = new Map((await cs.list(`entitlements?$select=entitlementid,name,statecode&$filter=${encodeURIComponent("startswith(name,'MSFA-')")}`)).map((e) => [e.name, e]));
  const rows = CLIENTS.map((c) => ({ c, f: figuresOf(c, data, now) })).filter((x) => x.f.msfa?.termStartAt);
  const todo = rows.filter((x) => !have.has(entitlementName(x.f.msfa.id)));
  const r = DRY ? { ok: todo.length, failed: 0 } : await pool(todo, async ({ c, f }) => {
    const row = await cs.post("entitlements?$select=entitlementid", entitlementBody(c, f), { Prefer: "return=representation" });
    await cs.patch(`entitlements(${row.entitlementid})`, { statecode: 1, statuscode: 1 });
    await cs.patch(`entitlements(${row.entitlementid})`, { isdefault: true });
  });
  report(`support entitlements (${todo.length} new of ${rows.length})`, todo.length, r);
  const drafts = [...have.values()].filter((e) => e.statecode === 0);
  if (drafts.length) report("support entitlements activated", drafts.length, DRY ? { ok: drafts.length, failed: 0 } : await pool(drafts, async (e) => {
    await cs.patch(`entitlements(${e.entitlementid})`, { statecode: 1, statuscode: 1 });
    await cs.patch(`entitlements(${e.entitlementid})`, { isdefault: true });
  }));
}

/** One activity on an account's timeline (`a` from activityPlan), regarding the account, by the signed-in user. */
async function createActivity(cs, accountId, a, me) {
  const regarding = { "regardingobjectid_account@odata.bind": `/accounts(${accountId})` };
  const prefer = { Prefer: "return=representation" };
  const when = (ms) => iso(Math.min(ms, Date.now()));
  if (a.type === "note") return cs.post("annotations", { subject: a.subject, notetext: a.text, isdocument: false, "objectid_account@odata.bind": `/accounts(${accountId})` });
  if (a.type === "task") return cs.post("tasks", { subject: clip(a.subject, 200), description: clip(a.description, 2000), scheduledend: iso(a.due), prioritycode: a.priority ?? 1, subcategory: a.key, ...regarding });
  if (a.type === "appointment") {
    const parties = [{ "partyid_systemuser@odata.bind": `/systemusers(${me})`, participationtypemask: 7 }, ...(a.attendee ? [{ "partyid_contact@odata.bind": contactRef(a.attendee), participationtypemask: 5 }] : [])];
    const row = await cs.post("appointments?$select=activityid", { subject: clip(a.subject, 200), description: clip(a.description, 2000), location: a.location, scheduledstart: iso(a.start), scheduledend: iso(a.end), subcategory: a.key, ...regarding, appointment_activity_parties: parties, ...(a.done ? { overriddencreatedon: when(a.start - 7 * 86_400_000) } : {}) }, prefer);
    return cs.patch(`appointments(${row.activityid})`, a.done ? { statecode: 1, statuscode: 3 } : { statecode: 3, statuscode: 5 });
  }
  const parties = [{ "partyid_systemuser@odata.bind": `/systemusers(${me})`, participationtypemask: 1 }, ...(a.to ? [{ "partyid_contact@odata.bind": contactRef(a.to), participationtypemask: 2 }] : [])];
  const row = await cs.post("phonecalls?$select=activityid", { subject: clip(a.subject, 200), description: clip(a.description, 2000), directioncode: true, ...reachColumns({ phonenumber: CLIENT_REACH.phone }), scheduledend: iso(a.start), actualdurationminutes: 15, subcategory: a.key, ...regarding, phonecall_activity_parties: parties, overriddencreatedon: when(a.start) }, prefer);
  if (a.done) await cs.patch(`phonecalls(${row.activityid})`, { statecode: 1, statuscode: 2 });
}

/** Each account's timeline: service reviews, account and P1 calls, renewal, collection and order tasks, notes. */
async function seedActivities(cs, data) {
  const now = Date.now();
  const me = DRY ? null : (await cs.get("WhoAmI")).UserId;
  const accounts = new Map((await cs.list("accounts?$select=accountid,qnbn_clientid&$filter=qnbn_clientid ne null")).map((a) => [a.qnbn_clientid, a.accountid]));
  const keys = new Set();
  for (const set of ["phonecalls", "appointments", "tasks"]) for (const r of await cs.list(`${set}?$select=subcategory&$filter=${encodeURIComponent("startswith(subcategory,'qnbn:')")}`)) keys.add(r.subcategory);
  const notes = new Set((await cs.list(`annotations?$select=subject,_objectid_value&$filter=${encodeURIComponent("objecttypecode eq 'account' and (startswith(subject,'Account plan') or startswith(subject,'Escalation matrix'))")}`)).map((n) => `${n._objectid_value}|${n.subject}`));
  const items = [];
  for (const c of CLIENTS) {
    const accountId = accounts.get(c.id);
    if (!accountId) continue;
    for (const a of activityPlan(c, figuresOf(c, data, now), { people: data.contacts, opportunities: data.opportunities, now })) if (!(a.type === "note" ? notes.has(`${accountId}|${a.subject}`) : keys.has(a.key))) items.push({ accountId, a });
  }
  const r = DRY ? { ok: items.length, failed: 0 } : await pool(items, ({ accountId, a }) => createActivity(cs, accountId, a, me));
  report(`account timelines (${items.length} new activities)`, items.length, r);
}

async function seed() {
  const raw = buildQnbnRecords({ net: NETWORK, route: networkRoute, along: networkAlong, anchor: QNBN_ANCHOR });
  // The same days as the app and Fabric: the history ends yesterday.
  const shift = dohaMidnight(dohaDay(Date.now())) - raw.end;
  const TIMES = ["activatedOn", "ceasedOn", "orderedAt", "committedAt", "rfsAt", "cancelledAt", "openedAt", "frtDueAt", "restoredAt", "expectedRestoreAt", "rfoSentAt", "closeAt", "dispatchedAt", "arrivedAt", "completedAt"];
  const move = (r) => {
    const o = { ...r };
    for (const k of TIMES) if (typeof o[k] === "number") o[k] += shift;
    return o;
  };
  const data = { ...raw, services: raw.services.map(move), orders: raw.orders.map(move), tickets: raw.tickets.map(move), incidents: raw.incidents.map(move), opportunities: raw.opportunities.map(move), jobs: raw.jobs.map(move), ...Object.fromEntries(SHIFTED_TYPES.map((k) => [k, raw[k].map((r) => shiftDeep(r, shift))])) };
  console.log(`Records for ${QNBN_ANCHOR} (moved ${Math.round(shift / 86_400_000)} days): ${data.services.length} services, ${data.orders.length} orders, ${data.tickets.length} tickets, ${data.incidents.length} major incidents`);

  const cs = connect(SERVICE_URL);
  const csQar = DRY ? {} : await qar(cs);
  console.log(`Customer Service: ${SERVICE_URL}`);
  if (wants("accounts")) await seedAccounts(cs, "Customer Service", data);
  if (wants("contacts")) await seedContacts(cs, "Customer Service", data);
  if (wants("services")) {
    const have = await existing(cs, FIBRE.set, "qnbn_name");
    const r = DRY ? { ok: data.services.length, failed: 0 } : await pool(data.services, (s) => (have.has(s.id) ? cs.patch(`${FIBRE.set}(qnbn_name=${odataString(s.id)})`, serviceBody(s, csQar)) : cs.post(FIBRE.set, { ...serviceBody(s, csQar), overriddencreatedon: iso(s.activatedOn ?? data.end - 86_400_000) })));
    report("fibre services", data.services.length, r);
  }
  if (wants("orders")) {
    const have = await existing(cs, ORDER.set, "qnbn_name");
    // With each client's delivery orders from before the 90 days of history, so every account has its order numbers.
    const history = CLIENTS.flatMap((c) => deliveryOrders(c, data, { siteName: (id) => SITE_NAME[id] ?? id }));
    const all = [...data.orders, ...history];
    const r = DRY ? { ok: all.length, failed: 0 } : await pool(all, (o) => (have.has(o.id) ? cs.patch(`${ORDER.set}(qnbn_name=${odataString(o.id)})`, orderBody(o, csQar)) : cs.post(ORDER.set, { ...orderBody(o, csQar), overriddencreatedon: iso(o.orderedAt) })));
    report(`service orders (${history.length} delivery orders from before the history)`, all.length, r);
  }
  if (wants("cases")) {
    // Major incidents first (parent cases on QNBN's own account), then one case per ticket, then the resolutions.
    const parents = new Map((await cs.list(`incidents?$select=incidentid,qnbn_ticketnumber&$filter=${encodeURIComponent("startswith(qnbn_ticketnumber,'MI-')")}`)).map((r) => [r.qnbn_ticketnumber, r.incidentid]));
    const r1 = DRY ? { ok: data.incidents.length, failed: 0 } : await pool(data.incidents.filter((i) => !parents.has(i.id)), async (i) => {
      const row = await cs.post("incidents?$select=incidentid", { ...incidentCaseBody(i, csQar), overriddencreatedon: iso(i.openedAt) }, { Prefer: "return=representation" });
      parents.set(i.id, row.incidentid);
    });
    report("major incidents (parent cases)", data.incidents.length, r1);
    const have = await existing(cs, "incidents", "qnbn_ticketnumber", "startswith(qnbn_ticketnumber,'TT-')");
    const todo = data.tickets.filter((t) => !have.has(t.id));
    const created = new Map();
    const r2 = DRY ? { ok: todo.length, failed: 0 } : await pool(todo, async (t) => {
      const parent = t.incident ? parents.get(t.incident) : null;
      const row = await cs.post("incidents?$select=incidentid", { ...caseBody(t, csQar), ...(parent ? { "parentcaseid@odata.bind": `/incidents(${parent})` } : {}), overriddencreatedon: iso(t.openedAt) }, { Prefer: "return=representation" });
      created.set(t.id, row.incidentid);
    });
    report(`trouble tickets (${todo.length} new of ${data.tickets.length})`, todo.length, r2);
    const resolved = data.tickets.filter((t) => t.status === "resolved" && created.has(t.id));
    const r3 = DRY ? { ok: resolved.length, failed: 0 } : await pool(resolved, (t) => cs.post("CloseIncident", { Status: 5, IncidentResolution: { subject: clip(`Restored: ${t.resolution ?? "repaired and tested"}`, 200), actualend: iso(t.restoredAt), "incidentid@odata.bind": `/incidents(${created.get(t.id)})` } }));
    report("ticket resolutions", resolved.length, r3);
    // Tickets resolved in the record but still active in Dynamics 365 (e.g. a create that was retried): close them too.
    if (!DRY) {
      const active = new Set((await cs.list(`incidents?$select=qnbn_ticketnumber&$filter=${encodeURIComponent("statecode eq 0 and startswith(qnbn_ticketnumber,'TT-')")}`)).map((r) => r.qnbn_ticketnumber));
      const stale = data.tickets.filter((t) => t.status === "resolved" && active.has(t.id));
      if (stale.length) report("resolutions caught up", stale.length, await pool(stale, (t) => cs.post("CloseIncident", { Status: 5, IncidentResolution: { subject: clip(`Restored: ${t.resolution ?? "repaired and tested"}`, 200), actualend: iso(t.restoredAt), "incidentid@odata.bind": `/incidents(qnbn_ticketnumber=${odataString(t.id)})` } })));
    }
    const closedParents = data.incidents.filter((i) => parents.has(i.id) && i.restoredAt < Date.now());
    const r4 = DRY ? { ok: closedParents.length, failed: 0 } : await pool(closedParents, (i) => cs.post("CloseIncident", { Status: 5, IncidentResolution: { subject: clip(`Major incident restored: RFO sent to every client`, 200), actualend: iso(i.restoredAt), "incidentid@odata.bind": `/incidents(${parents.get(i.id)})` } }).catch((error) => {
      if (!/already|closed|resolved/i.test(error.message)) throw error;
    }));
    report("major incident resolutions", closedParents.length, r4);
  }

  if (wants("complaints")) await seedCases(cs, data, csQar);
  const now = Date.now();
  const tables = [["invoices", INVOICE, data.invoices.filter((i) => i.issuedAt <= now), (r) => invoiceBody(r, now, csQar), (r) => r.issuedAt], ["agreements", AGREEMENT, data.agreements, (r) => agreementBody(r, now, csQar), (r) => r.commencedAt ?? now - 86_400_000], ["works", WORKS, data.works.filter((w) => w.notifiedAt <= now || w.windowStartAt > now), (r) => workBody(r, now), (r) => Math.min(r.notifiedAt, now)], ["access", ACCESS, data.access.filter((a) => a.requestedAt <= now), (r) => accessBody(r, now), (r) => r.requestedAt], ["reviews", REVIEW, data.reviews, (r) => reviewBody(r, now, csQar), (r) => Math.min(r.heldAt, now)], ["claims", CLAIM, data.claims.filter((c) => c.raisedAt <= now), (r) => claimBody(r, now, csQar), (r) => r.raisedAt]];
  for (const [part, t, rows, body, created] of tables) {
    if (!wants(part)) continue;
    const have = await existing(cs, t.set, "qnbn_name");
    const r = DRY ? { ok: rows.length, failed: 0 } : await pool(rows, (x) => (have.has(x.id) ? cs.patch(`${t.set}(qnbn_name=${odataString(x.id)})`, body(x)) : cs.post(t.set, { ...body(x), overriddencreatedon: iso(created(x)) })));
    report(`${t.plural.toLowerCase()} (${rows.filter((x) => !have.has(x.id)).length} new)`, rows.length, r);
  }

  if (wants("entitlements")) await seedEntitlements(cs, data);
  if (wants("activities")) await seedActivities(cs, data);
  if (wants("vendors")) await seedVendors(cs, data);
  if (wants("inventory")) {
    // Today's opening stock (the app writes every change from then on, server/qnbn-dynamics.js): the stores and parts
    // first, then the stock by store that names them.
    const rows = inventoryRows(qnbnInventory.snapshot(), { now: Date.now(), currency: csQar }).filter((x) => x.table !== MOVE);
    for (const batch of [rows.filter((x) => x.table !== STOCK), rows.filter((x) => x.table === STOCK)]) {
      const r = DRY ? { ok: batch.length, failed: 0 } : await pool(batch, (x) => cs.patch(`${x.table.set}(qnbn_name=${odataString(x.name)})`, x.body));
      report(batch[0]?.table === STOCK ? "spare parts: stock by store" : "spare parts: stores and parts", batch.length, r);
    }
  }

  if (wants("pipeline") || wants("accounts") || wants("contacts")) {
    const sales = connect(SALES_URL);
    console.log(`Sales: ${dataverse?.salesUrl ?? SALES_URL}`);
    if (wants("accounts")) await seedAccounts(sales, "Sales", data);
    if (wants("contacts")) await seedContacts(sales, "Sales", data, true);
    if (wants("pipeline")) {
      const salesQar = DRY ? {} : await qar(sales);
      const have = await existing(sales, "opportunities", "qnbn_opportunitynumber");
      const todo = data.opportunities.filter((o) => !have.has(o.id));
      const r = DRY ? { ok: todo.length, failed: 0 } : await pool(todo, async (o) => {
        const won = o.stage === "Won";
        const row = await sales.post("opportunities?$select=opportunityid", { name: clip(o.title, 300), "customerid_account@odata.bind": accountRef(o.client), qnbn_opportunitynumber: o.id, qnbn_productcode: o.product, isrevenuesystemcalculated: false, estimatedvalue: o.value, closeprobability: Math.round(o.probability * 100), estimatedclosedate: day(o.closeAt), stepname: o.stage, description: clip(`${PRODUCTS[o.product]?.name ?? o.product}${o.connections > 1 ? ` × ${o.connections}` : ""}: QAR ${Math.round(o.mrc).toLocaleString("en-US")} a month plus QAR ${Math.round(o.nrc).toLocaleString("en-US")} set-up, at QNBN's published tariffs. Source: ${o.source}.`, 2000), ...salesQar, overriddencreatedon: iso(Math.min(Date.now() - 86_400_000, (o.closeAt ?? Date.now()) - 40 * 86_400_000)) }, { Prefer: "return=representation" });
        if (won) await sales.post("WinOpportunity", { Status: 3, OpportunityClose: { subject: "Won: order placed", actualrevenue: o.value, actualend: day(o.closeAt), "opportunityid@odata.bind": `/opportunities(${row.opportunityid})` } });
      });
      report(`fibre pipeline (${todo.length} new)`, todo.length, r);
    }
  }
}

if (!flag("setup") && !flag("seed") && !flag("app")) {
  console.log("Pass --setup (schema), --seed (records) and/or --app (the QNBN Network Operations app only).");
  process.exit(1);
}
// An environment without the Dynamics 365 apps (no case table), or --dataverse: QNBN's own tables stand in for cases,
// opportunities, products and entitlements (scripts/qnbn-dataverse.js builds them; the seed writes through them).
const dataverse = await import("./qnbn-dataverse.js").then((m) => m.dataverseFlavour({ argv, serviceUrl: SERVICE_URL, salesUrl: SALES_URL, appClientId: APP_CLIENT_ID, roleName: ROLE_NAME, views: VIEWS, helpers: { ensureSolution, ensureTable, ensureColumns, ensureLookup, ensureKey, ensureView, ensureIndustries, ensureCatalogue, retireColumns, inSolution: IN_SOLUTION } }));
const connect = dataverse ? (url) => dataverse.connect(url) : (url) => new Dataverse(url);
if (dataverse) await dataverse.setup();
else if (flag("setup")) await setup();
else if (flag("app")) await step("QNBN Network Operations app", () => ensureApp(new Dataverse(SERVICE_URL)));
if (flag("seed")) await seed();
console.log("Done.");
