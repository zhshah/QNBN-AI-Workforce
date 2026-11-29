// The QNBN Network Operations app's forms in Dynamics 365 Customer Service: "QNBN Client 360" on the account (the
// company, head office, contract and term, service health and people, with the timeline; services and orders;
// agreements, entitlements, invoices and billing; cases, reviews and central office visits; the company profile),
// "QNBN Vendor 360" on the vendors' and partners' accounts (status, rating, punctuality and agreement in the header;
// work orders, contract and rates, compliance), "QNBN Client contact", "QNBN Case" (trouble tickets, major incidents
// with their child cases, complaints and billing disputes) and a full main form for each QNBN table, the vendor work
// orders' and the spare parts' among them. scripts/qnbn-d365.js builds the form XML from these layouts with each field's
// type and label read from the environment's metadata, so a field the environment lacks is never placed.
import { createHash } from "node:crypto";
import { INVENTORY_LOOKUPS, MOVE, PART, relationshipOf, STOCK, STORE } from "./qnbn-d365-inventory.js";

const CLASS = {
  text: "{4273EDBD-AC1D-40d3-9FB2-095C621B552D}",
  email: "{ADA2203E-B4CD-49be-9DDF-234642B43B52}",
  url: "{71716B6C-711E-476c-8AB8-5D11542BFB47}",
  ticker: "{1E1FC551-F7A8-43af-AC34-A8DC35C7B6D4}",
  memo: "{E0DECE4B-6FC8-4a8f-A065-082708572369}",
  choice: "{3EF39988-22BB-4f0b-BBBE-64B5A3748AEE}",
  boolean: "{67FAC785-CD58-4f9f-ABB3-4B7DDC6ED5ED}",
  datetime: "{5B773807-9FB2-42db-97C3-7A91EFF8ADFF}",
  integer: "{C6D124CA-7EDA-4a60-AEA9-7FB8D318B68F}",
  decimal: "{C3EFE0C3-0EC6-42be-8349-CBD9079DFD8E}",
  float: "{0D2C745A-E5A8-4c8f-BA63-C6D3BB604660}",
  money: "{533B9E00-756B-4312-95A0-DC888637AC78}",
  lookup: "{270BD3DB-D9AF-4782-9025-509E298DEC0A}",
  subgrid: "{E7A81278-8635-4d9e-8D4D-59480B391C5B}",
  timeline: "{06375649-c143-495e-a496-c962e5b4488e}",
};
const TYPE_CLASS = { Memo: CLASS.memo, Picklist: CLASS.choice, State: CLASS.choice, Status: CLASS.choice, Boolean: CLASS.boolean, DateTime: CLASS.datetime, Integer: CLASS.integer, BigInt: CLASS.integer, Decimal: CLASS.decimal, Double: CLASS.float, Money: CLASS.money, Lookup: CLASS.lookup, Customer: CLASS.lookup, Owner: CLASS.lookup };
const FORMAT_CLASS = { Email: CLASS.email, Url: CLASS.url, TickerSymbol: CLASS.ticker };
/** The control a column of this type (and string format) takes on a form. */
export const classOf = (meta) => (meta?.type === "String" ? (FORMAT_CLASS[meta.format] ?? CLASS.text) : (TYPE_CLASS[meta?.type] ?? CLASS.text));

/** A stable GUID for a form element: the same layout gives the same form XML on every run. */
export const guid = (key) => {
  const h = createHash("md5").update(String(key)).digest("hex");
  return `{${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}}`;
};
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const labels = (text) => `<labels><label description="${esc(text)}" languagecode="1033" /></labels>`;

// ---------- layout helpers ----------
export const field = (name, label = null) => ({ kind: "field", name, label });
export const grid = (id, label, relationship, entity, view, rows = 6) => ({ kind: "grid", id, label, relationship, entity, view, rows });
export const timeline = (rows = 20) => ({ kind: "timeline", rows });
const fields = (...names) => names.map((n) => (Array.isArray(n) ? field(n[0], n[1]) : field(n)));
const section = (name, label, items) => ({ name, label, items });

/** Every field and grid a layout uses (for the checks and the metadata it needs). */
export function layoutParts(layout) {
  const out = { fields: new Set(layout.header ?? []), grids: [] };
  for (const tab of layout.tabs) for (const [, sections] of tab.columns) for (const s of sections) for (const item of s.items) {
    if (item.kind === "field") out.fields.add(item.name);
    if (item.kind === "grid") out.grids.push(item);
  }
  return out;
}

/**
 * The form XML for a layout. `meta(name)` → { type, format, label } or null for a column the table lacks; `viewId(name)`
 * → a saved view's GUID. A missing column or view throws, so a broken form is never written.
 */
export function buildFormXml(layout, { meta, viewId }) {
  const notesParams = Boolean(layout.notes);
  const prefix = `${layout.entity}:${layout.name}`;
  const used = new Set();
  const controlId = (name) => {
    let id = name;
    for (let i = 1; used.has(id); i++) id = `${name}${i}`;
    used.add(id);
    return id;
  };
  const fieldCell = (key, item, header = false) => {
    const m = meta(item.name);
    if (!m) throw new Error(`${layout.entity} has no column ${item.name} (form ${layout.name})`);
    const id = header ? `header_${item.name}` : controlId(item.name);
    return `<cell id="${guid(`${key}:cell`)}" showlabel="true"${header ? "" : ' locklevel="0"'}>${labels(item.label ?? m.label ?? item.name)}<control id="${id}" classid="${classOf(m)}" datafieldname="${item.name}" disabled="false" /></cell>`;
  };
  const gridCell = (key, item) => {
    const view = viewId(item.view);
    if (!view) throw new Error(`no view "${item.view}" for the ${item.label} grid (form ${layout.name})`);
    const id = controlId(item.id);
    return `<cell id="${guid(`${key}:cell`)}" showlabel="true" rowspan="${item.rows}" colspan="1" auto="false">${labels(item.label)}<control id="${id}" classid="${CLASS.subgrid}" indicationOfSubgrid="true" uniqueid="${guid(`${key}:control`)}"><parameters><ViewId>{${view}}</ViewId><IsUserView>false</IsUserView><RelationshipName>${item.relationship}</RelationshipName><TargetEntityType>${item.entity}</TargetEntityType><AutoExpand>Fixed</AutoExpand><EnableQuickFind>false</EnableQuickFind><EnableViewPicker>false</EnableViewPicker><ViewIds /><EnableJumpBar>false</EnableJumpBar><ChartGridMode>Grid</ChartGridMode><VisualizationId /><IsUserChart>false</IsUserChart><EnableChartPicker>false</EnableChartPicker><RecordsPerPage>${item.rows}</RecordsPerPage></parameters></control></cell>`;
  };
  const timelineCell = (key, item) => `<cell id="${guid(`${key}:cell`)}" showlabel="false" rowspan="${item.rows}" colspan="1" auto="false">${labels("Timeline")}<control id="notescontrol" classid="${CLASS.timeline}" disabled="false"${notesParams ? "><parameters><DefaultTabId>NotesTab</DefaultTabId></parameters></control>" : " />"}</cell>`;
  const rowsOf = (key, items) =>
    items
      .map((item, i) => {
        const k = `${key}:${i}:${item.name ?? item.id ?? item.kind}`;
        if (item.kind === "field") return `<row>${fieldCell(k, item)}</row>`;
        const cell = item.kind === "grid" ? gridCell(k, item) : timelineCell(k, item);
        return `<row>${cell}</row>${"<row />".repeat(item.rows - 1)}`;
      })
      .join("");
  const tabs = layout.tabs
    .map((tab) => {
      const tkey = `${prefix}:${tab.name}`;
      const columns = tab.columns
        .map(([width, sections], ci) => {
          const body = sections
            .map((s) => {
              const skey = `${tkey}:${ci}:${s.name}`;
              const top = s.items.some((x) => x.kind !== "field");
              return `<section name="${s.name}" showlabel="${s.label ? "true" : "false"}" showbar="false" id="${guid(skey)}" IsUserDefined="0" layout="varwidth" columns="1" labelwidth="160" celllabelposition="${top ? "Top" : "Left"}">${labels(s.label ?? "")}<rows>${rowsOf(skey, s.items)}</rows></section>`;
            })
            .join("");
          return `<column width="${width}%"><sections>${body}</sections></column>`;
        })
        .join("");
      return `<tab name="${tab.name}" id="${guid(tkey)}" IsUserDefined="0" showlabel="true" expanded="true" verticallayout="true">${labels(tab.label)}<columns>${columns}</columns></tab>`;
    })
    .join("");
  const head = layout.header?.length ? `<header id="${guid(`${prefix}:header`)}" columns="${"1".repeat(layout.header.length)}" celllabelposition="Top" labelwidth="115"><rows><row>${layout.header.map((name) => fieldCell(`${prefix}:header:${name}`, field(name), true)).join("")}</row></rows></header>` : "";
  const shown = layout.everyone ? '<DisplayConditions Order="5" FallbackForm="false"><Everyone /></DisplayConditions>' : "";
  return `<form showImage="true" shownavigationbar="true" maxWidth="1920"><tabs>${tabs}</tabs>${head}${shown}</form>`;
}

// ---------- the layouts ----------
const CASES = "QNBN · Client cases";
/** New main forms: the account, contact and case forms the QNBN app opens. */
export const NEW_FORMS = [
  {
    name: "QNBN Client 360",
    entity: "account",
    everyone: true,
    description: "QNBN's client 360: company, head office, framework agreement and term, service health, people, services, orders, entitlements, invoices, cases and reviews, with the timeline",
    header: ["accountnumber", "qnbn_tier", "qnbn_monthlyrecurring", "qnbn_contractend"],
    tabs: [
      {
        name: "summary",
        label: "Summary",
        columns: [
          [33, [section("client", "Client", fields("name", "accountnumber", "qnbn_clientid", "qnbn_legalname", ["parentaccountid", "Parent organisation"], "qnbn_tier", "qnbn_slaprofile", "qnbn_accountmanager", "primarycontactid", ["telephone1", "Main phone"], ["emailaddress1", "Email"], "websiteurl")), section("head_office", "Head office", fields(["address1_name", "Building"], ["address1_line1", "Street"], ["address1_line2", "District"], ["address1_postofficebox", "PO Box"], ["address1_city", "City"], ["address1_country", "Country"]))]],
          [34, [section("timeline", "", [timeline(26)])]],
          [33, [section("contract", "Framework agreement", fields("qnbn_msfa", "qnbn_contractstatus", "qnbn_contractstart", "qnbn_termstart", "qnbn_contractend", "qnbn_renewalnoticeby", "qnbn_renewals", "qnbn_monthlyrecurring", "qnbn_annualvalue")), section("health", "Service health", fields("qnbn_activeservices", "qnbn_pendingservices", "qnbn_openorders", "qnbn_lastordernumber", "qnbn_lastorderon", "qnbn_opentickets", "qnbn_opencomplaints", "qnbn_availability", "qnbn_kpisupdatedon")), section("people", "", [grid("contacts_grid", "Client contacts", "contact_customer_accounts", "contact", "QNBN · Client contacts", 6)])]],
        ],
      },
      {
        name: "services",
        label: "Services & orders",
        columns: [[100, [section("services_section", "", [grid("services_grid", "Fibre services", "qnbn_account_qnbn_fibreservice_account", "qnbn_fibreservice", "QNBN · Client services", 10)]), section("orders_section", "", [grid("orders_grid", "Service orders", "qnbn_account_qnbn_serviceorder_account", "qnbn_serviceorder", "QNBN · All service orders", 8)]), section("products_sites", "Products and sites", fields("qnbn_products", "qnbn_sites"))]]],
      },
      {
        name: "contracts",
        label: "Contracts & billing",
        columns: [
          [60, [section("agreements_section", "", [grid("agreements_grid", "Framework and sub-framework agreements", "qnbn_account_qnbn_agreement_account", "qnbn_agreement", "QNBN · All agreements", 5)]), section("entitlements_section", "", [grid("entitlements_grid", "Support entitlements", "account_entitlement_Customer", "entitlement", "QNBN · Support entitlements", 3)]), section("invoices_section", "", [grid("invoices_grid", "Invoices", "qnbn_account_qnbn_invoice_account", "qnbn_invoice", "QNBN · Invoices", 8)])]],
          [40, [section("billing", "Billing", fields("paymenttermscode", "creditlimit", "qnbn_outstanding", "qnbn_overdue", "qnbn_billingcycle", "qnbn_invoicedelivery", "qnbn_porequired", ["defaultpricelevelid", "Price list"], ["transactioncurrencyid", "Currency"])), section("billing_address", "Billing address", fields(["address2_name", "Attention"], ["address2_line1", "Department"], ["address2_line2", "Address"], ["address2_postofficebox", "PO Box"], ["address2_city", "City"], ["emailaddress2", "Accounts payable email"], ["telephone2", "Other phone"]))]],
        ],
      },
      {
        name: "assurance",
        label: "Service assurance",
        columns: [[100, [section("cases_section", "", [grid("cases_grid", "Trouble tickets, complaints and disputes", "incident_customer_accounts", "incident", CASES, 10)]), section("reviews_section", "", [grid("reviews_grid", "Service reviews", "qnbn_account_qnbn_servicereview_account", "qnbn_servicereview", "QNBN · Service reviews", 6)]), section("access_section", "", [grid("access_grid", "Central office visits", "qnbn_account_qnbn_accessrequest_account", "qnbn_accessrequest", "QNBN · Central office access", 5)]), section("escalation", "Escalation", fields("qnbn_escalationmatrix"))]]],
      },
      {
        name: "profile",
        label: "Company profile",
        columns: [
          [50, [section("company", "Company", fields(["industrycode", "Industry"], ["sic", "ISIC code"], ["ownershipcode", "Ownership type"], "qnbn_ownership", ["tickersymbol", "Ticker"], ["stockexchange", "Stock exchange"], ["numberofemployees", "Employees"], ["revenue", "Annual revenue"], "qnbn_revenueyear", "qnbn_foundedyear"))]],
          [50, [section("relationship", "Relationship", fields("qnbn_clientsinceyear", "qnbn_sector", "qnbn_clienttype", ["customertypecode", "Relationship type"], ["accountcategorycode", "Category"], "qnbn_group", "qnbn_groupheadquarters", "qnbn_licence", "qnbn_languages", ["preferredcontactmethodcode", "Preferred contact method"])), section("about", "About", fields(["description", "About the client"]))]],
        ],
      },
    ],
  },
  {
    name: "QNBN Client contact",
    entity: "contact",
    everyone: true,
    description: "A QNBN client's representative: role, department, escalation level, how to reach them and their office, with the timeline",
    header: ["parentcustomerid", "qnbn_contactrole", "qnbn_escalationlevel", "preferredcontactmethodcode"],
    tabs: [
      {
        name: "summary",
        label: "Summary",
        columns: [
          [33, [section("contact", "Contact", fields("firstname", "lastname", "jobtitle", "department", ["parentcustomerid", "Client"], "qnbn_contactrole", ["accountrolecode", "Role in decisions"], "qnbn_escalationlevel", "qnbn_authorisedsignatory", "qnbn_portaluser")), section("reach", "How to reach them", fields(["emailaddress1", "Email"], ["telephone1", "Business phone"], ["mobilephone", "Mobile phone"], "preferredcontactmethodcode", "qnbn_language"))]],
          [34, [section("timeline", "", [timeline(22)])]],
          [33, [section("office", "Office", fields(["address1_name", "Building"], ["address1_line1", "Street"], ["address1_line2", "District"], ["address1_postofficebox", "PO Box"], ["address1_city", "City"], ["address1_country", "Country"])), section("about", "About", fields(["description", "About"], "qnbn_contactkey"))]],
        ],
      },
    ],
  },
  {
    name: "QNBN Case",
    entity: "incident",
    everyone: true,
    description: "A QNBN case: a trouble ticket with its repair deadline, SLA and service credit, a major incident with one child case per client, a complaint or a billing dispute",
    header: ["qnbn_casekind", "qnbn_priority", "statuscode", "qnbn_frtdue"],
    tabs: [
      {
        name: "case",
        label: "Case",
        columns: [
          [33, [section("case", "Case", fields("title", "qnbn_ticketnumber", ["customerid", "Client"], "qnbn_casekind", "qnbn_priority", ["caseorigincode", "Origin"], "qnbn_fibreservice", ["parentcaseid", "Major incident case"], ["entitlementid", "Entitlement"], "qnbn_clientcontact", "description"))]],
          [34, [section("timeline", "", [timeline(24)])]],
          [33, [section("repair", "Repair and SLA", fields("qnbn_cause", "qnbn_detectedby", "qnbn_slaprofile", "qnbn_restoredon", "qnbn_frthours", "qnbn_breach", "qnbn_servicecredit", "qnbn_mrcaffected")), section("major", "Major incident", fields("qnbn_majorincident", "qnbn_segment", "qnbn_servicecount"))]],
        ],
      },
      {
        name: "complaint",
        label: "Complaint or dispute",
        columns: [
          [50, [section("complaint", "Complaint", fields("qnbn_complaintcategory", "qnbn_severity", "qnbn_channel", "qnbn_casestatus", "qnbn_relatedrecord", "qnbn_rootcause", "qnbn_compensation", "qnbn_satisfaction"))]],
          [50, [section("deadlines", "Deadlines and escalation", fields("qnbn_ackdue", "qnbn_acknowledgedon", "qnbn_resolutiondue", "qnbn_escalationlevel")), section("dispute", "Billing dispute", fields("qnbn_invoicenumber", "qnbn_disputedamount"))]],
        ],
      },
      { name: "children", label: "Clients affected", columns: [[100, [section("children_section", "", [grid("children_grid", "Child cases (one per client affected)", "incident_parent_incident", "incident", CASES, 12)])]]] },
    ],
  },
      {
        name: "QNBN Vendor 360",
        entity: "account",
        everyone: true,
        description: "A vendor or partner: category, status, service area and cover, contract and rates, compliance, performance, people and every work order, with the timeline",
        header: ["qnbn_vendorstatus", "qnbn_vendorrating", "qnbn_ontimepct", "qnbn_vendorcontractend"],
        tabs: [
          {
            name: "summary",
            label: "Summary",
            columns: [
              [33, [section("vendor", "Vendor", fields("name", "accountnumber", "qnbn_vendorid", "qnbn_legalname", ["customertypecode", "Relationship type"], "qnbn_vendorcategory", "qnbn_vendorservices", "qnbn_vendorstatus", "qnbn_statusreason", "primarycontactid", ["telephone1", "24×7 line"], ["emailaddress1", "Email"], "qnbn_a2aagent")), section("location", "Where they work", fields(["address1_line1", "Street"], ["address1_line2", "District"], ["address1_city", "City"], "qnbn_servicearea", "qnbn_coverage", "qnbn_responseminutes"))]],
              [34, [section("timeline", "", [timeline(26)])]],
              [33, [section("performance", "Performance", fields("qnbn_vendorrating", "qnbn_ontimepct", "qnbn_jobs90", "qnbn_avgresponseminutes", "qnbn_lastjobon", "qnbn_spendytd")), section("people", "", [grid("vendor_contacts_grid", "Vendor contacts", "contact_customer_accounts", "contact", "QNBN · Vendor contacts", 5)])]],
            ],
          },
          { name: "work", label: "Work orders", columns: [[100, [section("work_section", "", [grid("work_grid", "Work orders", "qnbn_account_qnbn_vendorworkorder_vendor", "qnbn_vendorworkorder", "QNBN · Vendor work orders", 14)])]]] },
          {
            name: "contract",
            label: "Contract & rates",
            columns: [
              [50, [section("agreement", "Vendor agreement", fields("qnbn_vendorcontract", "qnbn_vendorcontractstart", "qnbn_vendorcontractend", "qnbn_annualcap", "qnbn_spendytd", ["paymenttermscode", "Payment terms"], ["transactioncurrencyid", "Currency"]))]],
              [50, [section("rates", "Rates", fields("qnbn_calloutfee", "qnbn_hourlyrate", "qnbn_ratecard"))]],
            ],
          },
          {
            name: "compliance",
            label: "Compliance",
            columns: [
              [50, [section("certificates", "Certificates", fields("qnbn_licenceexpiry", "qnbn_insuranceexpiry", "qnbn_hsecertified", "qnbn_securitycleared", "qnbn_vendorsinceyear"))]],
              [50, [section("about", "About", fields(["description", "About the vendor"], "qnbn_edition"))]],
            ],
          },
        ],
      },
];

// The QNBN tables' main forms ("Information", made with each table): every column, grouped, with notes.
const tableForm = (entity, header, columns, extraTabs = []) => ({ name: "Information", entity, header, notes: true, tabs: [{ name: "general", label: "General", columns }, ...extraTabs] });
export const TABLE_FORMS = [
  tableForm("qnbn_fibreservice", ["qnbn_account", "qnbn_status", "qnbn_slaprofile", "qnbn_mrc"], [[33, [section("service", "Service", fields("qnbn_name", "qnbn_title", "qnbn_account", "qnbn_product", "qnbn_bandwidth", "qnbn_status", "qnbn_criticality", "qnbn_slaprofile", "qnbn_activatedon", "qnbn_ceasedon"))]], [33, [section("route", "Route", fields("qnbn_aend", "qnbn_bend", "qnbn_region", "qnbn_distancekm", "qnbn_routekm", "qnbn_protected", "qnbn_route")), section("charges", "Charges", fields("qnbn_mrc", "qnbn_nrc", ["transactioncurrencyid", "Currency"]))]], [34, [section("notes", "", [timeline(18)])]]], [{ name: "related", label: "Orders & tickets", columns: [[100, [section("orders_section", "", [grid("orders_grid", "Service orders", "qnbn_qnbn_fibreservice_qnbn_serviceorder_fibreservice", "qnbn_serviceorder", "QNBN · All service orders", 6)]), section("cases_section", "", [grid("cases_grid", "Trouble tickets", "qnbn_qnbn_fibreservice_incident_fibreservice", "incident", CASES, 8)])]]] }]),
  tableForm("qnbn_serviceorder", ["qnbn_account", "qnbn_stage", "qnbn_committedon", "qnbn_atrisk"], [[33, [section("order", "Order", fields("qnbn_name", "qnbn_title", "qnbn_account", "qnbn_fibreservice", "qnbn_product", "qnbn_channel", "qnbn_orderstatus", "qnbn_stage"))]], [33, [section("dates", "Dates and supply time", fields("qnbn_orderedon", "qnbn_committedon", "qnbn_rfson", "qnbn_readyforservice", "qnbn_supplydays", "qnbn_delaydays", "qnbn_compensationdays", "qnbn_atrisk")), section("charges", "Route and charges", fields("qnbn_aend", "qnbn_bend", "qnbn_region", "qnbn_quote", "qnbn_mrc", "qnbn_nrc"))]], [34, [section("notes", "", [timeline(18)])]]]),
  tableForm("qnbn_invoice", ["qnbn_account", "qnbn_invoicestatus", "qnbn_total", "qnbn_balance"], [[33, [section("invoice", "Invoice", fields("qnbn_name", "qnbn_title", "qnbn_account", "qnbn_period", "qnbn_periodstart", "qnbn_periodend", "qnbn_issuedon", "qnbn_dueon", "qnbn_invoicestatus", "qnbn_daysoverdue", "qnbn_lastpaymenton"))]], [33, [section("amounts", "Amounts", fields("qnbn_recurring", "qnbn_onetime", "qnbn_credits", "qnbn_latecharges", "qnbn_total", "qnbn_paid", "qnbn_balance")), section("disputes", "Disputes and credit notes", fields("qnbn_disputenumber", "qnbn_disputedamount", "qnbn_creditnote", "qnbn_credited"))]], [34, [section("lines", "Invoice lines", fields("qnbn_lines")), section("notes", "", [timeline(12)])]]]),
  tableForm("qnbn_agreement", ["qnbn_account", "qnbn_agreementstatus", "qnbn_termendon", "qnbn_noticebyon"], [[33, [section("agreement", "Agreement", fields("qnbn_name", "qnbn_title", "qnbn_account", "qnbn_agreementtype", "qnbn_edition", "qnbn_parentagreement", "qnbn_family", "qnbn_products", "qnbn_agreementstatus", "qnbn_slaprofile"))]], [33, [section("term", "Term", fields("qnbn_signedon", "qnbn_commencedon", "qnbn_termstarton", "qnbn_termendon", "qnbn_noticebyon", "qnbn_renewals", "qnbn_mintermmonths")), section("value", "Value and representatives", fields("qnbn_services", "qnbn_monthlyvalue", "qnbn_qnbnrepresentative", "qnbn_clientrepresentative"))]], [34, [section("notes", "", [timeline(18)])]]]),
  tableForm("qnbn_plannedwork", ["qnbn_workstatus", "qnbn_windowstart", "qnbn_clients", "qnbn_services"], [[33, [section("works", "Works", fields("qnbn_name", "qnbn_title", "qnbn_worktype", "qnbn_segment", "qnbn_site", "qnbn_region", "qnbn_crew", "qnbn_permit", "qnbn_emergency", "qnbn_workstatus"))]], [33, [section("window", "Window and notice", fields("qnbn_notifiedon", "qnbn_windowstart", "qnbn_windowend", "qnbn_noticedays", "qnbn_shortnotice", "qnbn_overranmin", "qnbn_ticketnumber")), section("impact", "Impact", fields("qnbn_clients", "qnbn_services", "qnbn_servicesdown", "qnbn_clientlist"))]], [34, [section("notes", "", [timeline(18)])]]]),
  tableForm("qnbn_accessrequest", ["qnbn_account", "qnbn_accessstatus", "qnbn_slotstart", "qnbn_emergency"], [[33, [section("request", "Request", fields("qnbn_name", "qnbn_title", "qnbn_account", "qnbn_site", "qnbn_purpose", "qnbn_visitors", "qnbn_emergency"))]], [33, [section("visit", "Visit", fields("qnbn_requestedon", "qnbn_slotstart", "qnbn_slotend", "qnbn_accessstatus", "qnbn_decidedby", "qnbn_rejectreason"))]], [34, [section("notes", "", [timeline(14)])]]]),
  tableForm("qnbn_servicereview", ["qnbn_account", "qnbn_reviewstatus", "qnbn_heldon", "qnbn_csat"], [[33, [section("review", "Review", fields("qnbn_name", "qnbn_title", "qnbn_account", "qnbn_period", "qnbn_cadence", "qnbn_heldon", "qnbn_reviewstatus", "qnbn_qnbnrepresentative", "qnbn_clientrepresentative"))]], [33, [section("levels", "Service levels", fields("qnbn_tickets", "qnbn_outages", "qnbn_breaches", "qnbn_r5ontime", "qnbn_r6withintarget", "qnbn_availability", "qnbn_credits")), section("satisfaction", "Satisfaction", fields("qnbn_complaints", "qnbn_csat", "qnbn_nps"))]], [34, [section("outcome", "Outcome", fields("qnbn_forecast", "qnbn_actions")), section("notes", "", [timeline(10)])]]]),
  tableForm("qnbn_damageclaim", ["qnbn_contractor", "qnbn_claimstatus", "qnbn_claimamount", "qnbn_recovered"], [[33, [section("claim", "Claim", fields("qnbn_name", "qnbn_title", "qnbn_contractor", "qnbn_permitholder", "qnbn_permit", "qnbn_segment", "qnbn_incidentnumber", "qnbn_ticketnumber"))]], [33, [section("amounts", "Amounts and status", fields("qnbn_damageon", "qnbn_raisedon", "qnbn_repair", "qnbn_credits", "qnbn_claimamount", "qnbn_claimstatus", "qnbn_recovered", "qnbn_closedon"))]], [34, [section("notes", "", [timeline(16)])]]]),
  tableForm("qnbn_vendorworkorder", ["qnbn_vendor", "qnbn_workorderstatus", "qnbn_requestedon", "qnbn_cost"], [[33, [section("work_order", "Work order", fields("qnbn_name", "qnbn_title", "qnbn_vendor", "qnbn_client", "qnbn_category", "qnbn_worktype", "qnbn_crew", "qnbn_workorderstatus", "qnbn_raisedby", "qnbn_missionid"))]], [33, [section("where_when", "Where and when", fields("qnbn_region", "qnbn_site", "qnbn_ticketnumber", "qnbn_ordernumber", "qnbn_requestedon", "qnbn_arrivedon", "qnbn_completedon", "qnbn_responseminutes", "qnbn_workminutes")), section("outcome", "Outcome", fields("qnbn_ontime", "qnbn_cost", "qnbn_rating", ["transactioncurrencyid", "Currency"]))]], [34, [section("notes", "Notes", fields("qnbn_notes")), section("timeline", "", [timeline(12)])]]]),
  // The spare parts (server/qnbn-d365-inventory.js): a part opens on its stock in every store.
  tableForm(PART.logical, ["qnbn_available", "qnbn_minimumstock", "qnbn_stockstatus", "qnbn_onorder"], [[33, [section("part", "Part", fields("qnbn_name", "qnbn_title", "qnbn_category", "qnbn_unit", "qnbn_criticality", "qnbn_serialised", "qnbn_fits")), section("supply", "Supply", fields("qnbn_vendor", "qnbn_leadtimedays", "qnbn_unitcost", ["transactioncurrencyid", "Currency"]))]], [33, [section("stock", "Stock across the stores", fields("qnbn_onhand", "qnbn_reserved", "qnbn_available", "qnbn_minimumstock", "qnbn_stockstatus", "qnbn_onorder", "qnbn_stockvalue", "qnbn_stockupdatedon"))]], [34, [section("stock_section", "", [grid("stock_grid", "Stock by store", relationshipOf(INVENTORY_LOOKUPS[0]), STOCK.logical, "QNBN · Stock by store", 9)])]]], [{ name: "movements", label: "Movements & notes", columns: [[66, [section("moves_section", "", [grid("moves_grid", "Stock movements", relationshipOf(INVENTORY_LOOKUPS[2]), MOVE.logical, "QNBN · Stock movements", 10)])]], [34, [section("notes", "", [timeline(12)])]]] }]),
  tableForm(STORE.logical, ["qnbn_storekind", "qnbn_partsheld", "qnbn_unitsonhand", "qnbn_stockvalue"], [[33, [section("store", "Store", fields("qnbn_name", "qnbn_title", "qnbn_storekind", "qnbn_storecode", "qnbn_site", "qnbn_hours", "qnbn_stockupdatedon", ["transactioncurrencyid", "Currency"]))]], [67, [section("stock_section", "", [grid("stock_grid", "Stock in this store", relationshipOf(INVENTORY_LOOKUPS[1]), STOCK.logical, "QNBN · Stock by store", 12)])]]]),
  tableForm(STOCK.logical, ["qnbn_sparepart", "qnbn_partsstore", "qnbn_available", "qnbn_reserved"], [[50, [section("stock", "Stock", fields("qnbn_name", "qnbn_title", "qnbn_sparepart", "qnbn_partsstore", "qnbn_bin", "qnbn_onhand", "qnbn_reserved", "qnbn_available", "qnbn_stockvalue", "qnbn_stockupdatedon"))]], [50, [section("serials", "Serial numbers", fields("qnbn_serials")), section("notes", "", [timeline(8)])]]]),
  tableForm(MOVE.logical, ["qnbn_movementtype", "qnbn_sparepart", "qnbn_quantity", "qnbn_movedon"], [[50, [section("movement", "Movement", fields("qnbn_name", "qnbn_title", "qnbn_movementtype", "qnbn_reference", "qnbn_sparepart", "qnbn_quantity", "qnbn_value", "qnbn_fromstore", "qnbn_tostore"))]], [50, [section("why", "Why and who", fields("qnbn_purpose", "qnbn_ticketnumber", "qnbn_issuedto", "qnbn_vendor", "qnbn_serials", "qnbn_by", "qnbn_movedon", "qnbn_dueon")), section("notes", "", [timeline(8)])]]]),
];
