// Admin › Integrations › Dynamics 365 › Modules: the Dynamics 365 apps an organisation runs, what this app does with each,
// where each lives and whether it is on. Customer Service, Sales and Contact Center are the apps the app keeps records in
// (server/dynamics.js, server/qnbn-dynamics.js): each rides on its environment in Connect, and switching one off empties
// that environment from the next start (config.js), like any connection change. The others are read only: their tables or
// data entities become lists the Designer's processes and agents read (server/integration-sources.js), and switching them
// takes effect at once. Dataverse apps share an environment (https://<org>.crm<N>.dynamics.com); the finance and
// operations apps share theirs (https://<env>.operations.dynamics.com, the app registered in its Microsoft Entra
// applications); Business Central is reached by tenant and environment (API v2.0). The switches and places are kept with
// the connections (integrations.json, server/integration-settings.js), which hands them to `moduleState` here.
import { DEPLOYED_INTEGRATIONS, config, ROLE_MODULES } from "./config.js";

export { ROLE_MODULES };

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const D365_URL = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.crm\d{0,2}\.dynamics\.com$/i;
// Finance and operations environments: production and sandboxes (…operations.dynamics.com, …sandbox.operations…),
// regional and sovereign variants, and the older development and test boxes (…cloudax / …axcloud.dynamics.com).
export const OPERATIONS_URL = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}(\.[a-z0-9][a-z0-9-]{0,62}){0,3}\.(operations(\.[a-z0-9-]{1,20}){0,2}\.dynamics\.com|cloudax\.dynamics\.com|axcloud\.dynamics\.com)$/i;
export const TENANT = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z0-9][a-z0-9-]{0,62}(\.[a-z0-9-]{1,63})+)$/i;
export const BC_ENVIRONMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/;
// A legal entity's ID (dataAreaId: usmf).
export const COMPANY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,7}$/;
const trimSlash = (url) => url.replace(/\/+$/, "");
const line = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const sentence = (list) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/** Where the modules live. */
export const HOMES = {
  dataverse: { label: "Dataverse", detail: "The apps of one Power Platform environment share its address", where: "https://<org>.crm<N>.dynamics.com" },
  operations: { label: "Finance and operations apps", detail: "Finance, Supply Chain Management, Commerce and Human Resources share one environment", where: "https://<environment>.operations.dynamics.com" },
  businesscentral: { label: "Business Central", detail: "Reached by tenant, environment and company", where: "https://api.businesscentral.dynamics.com/v2.0/<tenant>/<environment>/api/v2.0" },
};

// A key table or entity: its name in the system, the name people know, and `shared` for the core tables any app has
// (an account is not Sales': switching Sales off does not stop a list of accounts).
const t = (name, label, shared = false) => ({ name, label, ...(shared ? { shared } : {}) });

/**
 * The modules, in the order the console shows them. `role`: the Connect field a module the app writes to rides on.
 * `uses` and `relies` per edition family (telecom, hospitality: every other edition); `tables` (Dataverse) or `entities`
 * (finance and operations: the entity's name; Business Central: the API's entity set).
 */
export const MODULES = [
  {
    id: "customerService",
    name: "Customer Service",
    product: "Dynamics 365 Customer Service",
    home: "dataverse",
    role: "service",
    writes: true,
    uses: {
      hospitality: "Every mission as a case that resolves itself when the mission completes, the guests' bookings (the Guest Booking table the app adds), the AI's calls and messages on each guest's timeline, the Guest Relations queue for hand-offs to people (unless Contact Center takes them) and the knowledge articles the CRM pages show.",
      telecom: "QNBN's trouble tickets and major incidents as cases with their SLA clock (repair deadline, breach and service credits on each case), complaints and billing disputes, support entitlements, fibre services, service orders, invoices, agreements, vendor work orders and spare parts: the tables of the QNBN Network Operations app.",
    },
    relies: {
      hospitality: ["The CRM pages (cases, bookings, knowledge)", "Mission cases and their tasks", "Hand-offs to people, when Contact Center is off", "The vendor register and its work orders"],
      telecom: ["The CRM pages (clients, services, orders, tickets, incidents)", "Ticket and incident cases with their credits", "Spare parts in the Inventory tab", "The vendor register and its work orders", "The agents' look-ups in the CRM"],
    },
    whenOff: "The app keeps its own records and writes nothing to Dynamics 365: the CRM pages say so and show the app's records.",
    tables: [t("incident", "Case"), t("queue", "Queue", true), t("queueitem", "Queue Item", true), t("subject", "Subject", true), t("entitlement", "Entitlement"), t("sla", "SLA"), t("knowledgearticle", "Knowledge Article")],
  },
  {
    id: "sales",
    name: "Sales",
    product: "Dynamics 365 Sales",
    home: "dataverse",
    role: "sales",
    writes: true,
    uses: {
      hospitality: "Guests as contacts, the AI's conversations on their timeline, and the extras the AI sold (spa, dining, transfers, upgrades) as won opportunities.",
      telecom: "QNBN's pipeline: opportunities with QNBN's numbers on the client accounts and contacts, and the products and price lists they quote from.",
    },
    relies: {
      hospitality: ["Upsells as won opportunities", "The sales pipeline page", "Guests' contacts and their timeline"],
      telecom: ["The pipeline count on the CRM page", "The agents' look-ups of opportunities"],
    },
    whenOff: "Nothing is written to Sales: opportunities and the pipeline stay in the app.",
    tables: [t("account", "Account", true), t("contact", "Contact", true), t("opportunity", "Opportunity"), t("lead", "Lead"), t("quote", "Quote"), t("salesorder", "Order"), t("product", "Product", true), t("pricelevel", "Price List", true)],
  },
  {
    id: "contactCenter",
    name: "Contact Center",
    product: "Dynamics 365 Contact Center (Omnichannel)",
    home: "dataverse",
    role: "contactCenter",
    writes: true,
    uses: {
      hospitality: "Hand-offs to people: a guest the AI hands to a person becomes a case in the Guest Relations queue there; when an agent resolves it, the follow-up is done in the app.",
      telecom: "Not used by the Telecommunications edition today: its hand-offs to people stay in Human in the loop. Its conversations and workstreams can be lists for the Designer.",
    },
    relies: {
      hospitality: ["Hand-offs to people (the Guest Relations queue)"],
      telecom: ["Designer lists on its conversations, if you add them"],
    },
    whenOff: "Hand-offs go to the Guest Relations queue in Customer Service instead, or stay in the app when Customer Service is off too.",
    tables: [t("msdyn_ocliveworkitem", "Conversation"), t("msdyn_liveworkstream", "Workstream"), t("queue", "Queue", true), t("incident", "Case")],
  },
  {
    id: "fieldService",
    name: "Field Service",
    product: "Dynamics 365 Field Service",
    home: "dataverse",
    uses: {
      hospitality: "Read only: the work orders of field technicians and their bookings (who goes where, and when), customer assets and functional locations, as lists the Designer's processes and agents read. The app's own vendor work orders stay in Customer Service.",
      telecom: "Read only: field engineers' work orders and their bookings (who goes where, and when), customer assets and functional locations, as lists the Designer's processes and agents read. QNBN's vendor work orders stay in Customer Service.",
    },
    relies: { hospitality: ["Designer lists on its tables"], telecom: ["Designer lists on its tables"] },
    whenOff: "Lists on its tables say Field Service is off: a Find step on them stops with that reason, and a record trigger waits.",
    tables: [t("msdyn_workorder", "Work Order"), t("bookableresourcebooking", "Bookable Resource Booking"), t("bookableresource", "Bookable Resource"), t("msdyn_customerasset", "Customer Asset"), t("msdyn_incidenttype", "Incident Type"), t("msdyn_functionallocation", "Functional Location")],
  },
  {
    id: "customerInsightsJourneys",
    name: "Customer Insights – Journeys",
    product: "Dynamics 365 Customer Insights – Journeys",
    home: "dataverse",
    uses: {
      hospitality: "Read only: the journeys, emails and segments your marketing team runs, so a process can see who is in a journey before the agents write to a guest. The app sends its own messages (email, SMS, WhatsApp) and starts no journey.",
      telecom: "Read only: the journeys, emails and segments your marketing team runs, so a process can see who is in a journey before the agents write to a client. The app sends its own client communications (email, SMS, WhatsApp) and starts no journey.",
    },
    relies: { hospitality: ["Designer lists on its tables"], telecom: ["Designer lists on its tables"] },
    whenOff: "Lists on its tables say Customer Insights – Journeys is off: a Find step on them stops with that reason, and a record trigger waits.",
    tables: [t("msdynmkt_journey", "Journey"), t("msdynmkt_email", "Email (marketing)"), t("msdynmkt_segment", "Segment")],
  },
  {
    id: "customerInsightsData",
    name: "Customer Insights – Data",
    product: "Dynamics 365 Customer Insights – Data",
    home: "dataverse",
    uses: {
      hospitality: "Read only: the unified customer profiles, segment memberships and measures Customer Insights – Data writes to its Dataverse environment, as lists the Designer's processes read.",
      telecom: "Read only: the unified customer profiles, segment memberships and measures Customer Insights – Data writes to its Dataverse environment, as lists the Designer's processes read.",
    },
    relies: { hospitality: ["Designer lists on its tables"], telecom: ["Designer lists on its tables"] },
    whenOff: "Lists on its tables say Customer Insights – Data is off: a Find step on them stops with that reason, and a record trigger waits.",
    tables: [t("msdynci_customerprofile", "Customer Profile"), t("msdynci_segmentmembership", "Segment Membership"), t("msdynci_customermeasure", "Customer Measure"), t("msdynci_unifiedactivity", "Unified Activity"), t("msdynci_alternatekey", "Alternate Key")],
  },
  {
    id: "projectOperations",
    name: "Project Operations",
    product: "Dynamics 365 Project Operations",
    home: "dataverse",
    uses: {
      hospitality: "Read only: projects (renovations, openings), their tasks, teams and time entries, as lists the Designer's processes read.",
      telecom: "Read only: network build projects (fibre roll-outs, new sites), their tasks, teams and time entries, for the planning processes the Designer runs.",
    },
    relies: { hospitality: ["Designer lists on its tables"], telecom: ["Designer lists on its tables"] },
    whenOff: "Lists on its tables say Project Operations is off: a Find step on them stops with that reason, and a record trigger waits.",
    tables: [t("msdyn_project", "Project"), t("msdyn_projecttask", "Project Task"), t("msdyn_resourceassignment", "Resource Assignment"), t("msdyn_projectteam", "Project Team Member"), t("msdyn_timeentry", "Time Entry")],
  },
  {
    id: "finance",
    name: "Finance",
    product: "Dynamics 365 Finance",
    home: "operations",
    uses: {
      hospitality: "Read only: vendors and their invoices (headers and lines), so a process can check an invoice against what was ordered before the Finance agent replies. The app's own invoice matching works on the invoices emailed to it.",
      telecom: "Read only: vendors and their invoices (headers and lines), so a process can check an invoice against what was ordered before the Finance agent replies. The app's own invoice matching works on the invoices emailed to it.",
    },
    relies: { hospitality: ["Designer lists on its data entities"], telecom: ["Designer lists on its data entities"] },
    whenOff: "Lists on its data entities say Finance is off: a Find step on them stops with that reason, and a record trigger waits.",
    entities: [t("VendVendorV2Entity", "Vendors V2"), t("VendorInvoiceHeaderEntity", "Vendor invoice header"), t("VendorInvoiceLineEntity", "Vendor invoice line"), t("OMLegalEntity", "Legal entities", true)],
  },
  {
    id: "supplyChain",
    name: "Supply Chain Management",
    product: "Dynamics 365 Supply Chain Management",
    home: "operations",
    uses: {
      hospitality: "Read only: purchase orders, released products, warehouses and on-hand stock, as lists the Designer's processes read before an order is placed or a part is promised.",
      telecom: "Read only: purchase orders, released products (spare parts), warehouses and on-hand stock, for processes that check stock and orders before an engineer is sent. QNBN's own spare parts stay in Customer Service (the Inventory tab).",
    },
    relies: { hospitality: ["Designer lists on its data entities"], telecom: ["Designer lists on its data entities"] },
    whenOff: "Lists on its data entities say Supply Chain Management is off: a Find step on them stops with that reason, and a record trigger waits.",
    entities: [t("PurchPurchaseOrderHeaderV2Entity", "Purchase order headers V2"), t("PurchPurchaseOrderLineV2Entity", "Purchase order lines V2"), t("EcoResReleasedProductV2Entity", "Released products V2"), t("InventWarehouseEntity", "Warehouses"), t("InventWarehouseOnHandV2Entity", "Inventory on-hand by warehouse V2")],
  },
  {
    id: "commerce",
    name: "Commerce",
    product: "Dynamics 365 Commerce",
    home: "operations",
    uses: {
      hospitality: "Read only: stores and channels, as lists the Designer's processes read. Nothing else in the app depends on it.",
      telecom: "Read only: stores and channels, as lists the Designer's processes read. Nothing else in the app depends on it.",
    },
    relies: { hospitality: ["Designer lists on its data entities"], telecom: ["Designer lists on its data entities"] },
    whenOff: "Lists on its data entities say Commerce is off: a Find step on them stops with that reason, and a record trigger waits.",
    entities: [t("RetailStoreEntity", "Stores"), t("RetailChannelEntity", "Retail channel")],
  },
  {
    id: "humanResources",
    name: "Human Resources",
    product: "Dynamics 365 Human Resources (in finance and operations)",
    home: "operations",
    uses: {
      hospitality: "Read only: workers and positions, as lists the Designer's processes read (who holds a role, for example). The app's own people and their roles come from Microsoft Entra ID.",
      telecom: "Read only: workers and positions, as lists the Designer's processes read (who holds a role, for example). The app's own people and their roles come from Microsoft Entra ID.",
    },
    relies: { hospitality: ["Designer lists on its data entities"], telecom: ["Designer lists on its data entities"] },
    whenOff: "Lists on its data entities say Human Resources is off: a Find step on them stops with that reason, and a record trigger waits.",
    entities: [t("HcmWorkerEntity", "Worker"), t("HcmPositionV2Entity", "Positions V2")],
  },
  {
    id: "businessCentral",
    name: "Business Central",
    product: "Dynamics 365 Business Central",
    home: "businesscentral",
    uses: {
      hospitality: "Read only, for smaller organisations: vendors, purchase orders, purchase invoices and items with their stock, as lists the Designer's processes read.",
      telecom: "Read only, for smaller organisations: vendors, purchase orders, purchase invoices and items (spare parts) with their stock, as lists the Designer's processes read.",
    },
    relies: { hospitality: ["Designer lists on its API"], telecom: ["Designer lists on its API"] },
    whenOff: "Lists on its API say Business Central is off: a Find step on them stops with that reason, and a record trigger waits.",
    entities: [t("vendors", "Vendors"), t("purchaseOrders", "Purchase orders"), t("purchaseInvoices", "Purchase invoices"), t("items", "Items"), t("locations", "Locations")],
  },
];
export const MODULE = Object.fromEntries(MODULES.map((m) => [m.id, m]));
export const MODULE_IDS = MODULES.map((m) => m.id);
const ROLE_OF = Object.fromEntries(Object.entries(ROLE_MODULES).map(([role, id]) => [id, role]));

// A module's own tables and entities (not the shared ones): a list read from one of them belongs to that module.
const OWNER = new Map();
for (const m of MODULES) for (const x of m.tables ?? m.entities ?? []) if (!x.shared && !OWNER.has(`${m.home} ${x.name.toLowerCase()}`)) OWNER.set(`${m.home} ${x.name.toLowerCase()}`, m.id);
/** The module a Dataverse table, a finance and operations entity or a Business Central entity set belongs to, or null. */
export const moduleOf = (home, name) => OWNER.get(`${home} ${String(name ?? "").toLowerCase()}`) ?? null;
const HOME_OF_SYSTEM = { dynamics: "dataverse", operations: "operations", businesscentral: "businesscentral" };

/**
 * The switches and places, as integrations.json keeps them (server/integration-settings.js hands them over on load and
 * on every save), and what they mean now. Read by the sources (is a list's module on, where does it live) and the setup.
 */
class ModuleState {
  #modules = {};
  #dynamics = null;

  /** `modules`: integrations.json's "modules"; `dynamics`: the Dynamics 365 connection saved in Connect (or null). */
  use({ modules = {}, dynamics = null } = {}) {
    this.#modules = modules && typeof modules === "object" ? modules : {};
    this.#dynamics = dynamics && typeof dynamics === "object" ? dynamics : null;
  }

  saved() {
    return this.#modules;
  }

  /** A module's switch as saved: true, false, or its default (the apps the app writes to are on; the others off). */
  switched(id) {
    const own = this.#modules[id]?.enabled;
    if (typeof own === "boolean") return own;
    return Boolean(MODULE[id]?.role);
  }

  /** The Customer Service environment entered in Connect (whatever its switch): the other Dataverse apps share it by default. */
  serviceUrl() {
    return (this.#dynamics ? this.#dynamics.service : DEPLOYED_INTEGRATIONS.dynamics.service) || "";
  }

  /** Where a Dataverse module lives: its own address, else the Customer Service environment's ("" when neither is set). */
  dataverseUrl(id) {
    const m = MODULE[id];
    if (m?.role) return (this.#dynamics ? this.#dynamics[m.role] : DEPLOYED_INTEGRATIONS.dynamics[m.role]) || "";
    return this.#modules[id]?.url || this.serviceUrl();
  }

  /** The finance and operations environment the four apps share: { url, company }. */
  operations() {
    const o = this.#modules.operations ?? {};
    return { url: o.url || "", company: o.company || "" };
  }

  /** Business Central's tenant, environment and company (the app's own tenant when none is given). */
  businessCentral() {
    const b = this.#modules.businessCentral ?? {};
    return { tenant: b.tenant || config.tenantId || "", environment: b.environment || "", company: b.company || "", companyName: b.companyName || "" };
  }

  /** Whether a module has what it needs to be read: an environment, the shared finance and operations one, or BC's place. */
  placed(id) {
    const m = MODULE[id];
    if (!m) return false;
    if (m.home === "dataverse") return Boolean(this.dataverseUrl(id));
    if (m.home === "operations") return Boolean(this.operations().url);
    const b = this.businessCentral();
    return Boolean(b.tenant && b.environment);
  }

  /**
   * Whether a module is on now: the apps the app writes to by the environment the app runs with (their switch applies
   * at a start), the others by their switch and place (at once).
   */
  on(id) {
    const m = MODULE[id];
    if (!m) return false;
    if (m.role) return Boolean(config.dynamics[m.role]);
    return this.switched(id) && this.placed(id);
  }

  /** The Dataverse environments the read-only modules that are on live in. */
  dataverseUrls() {
    return [...new Set(MODULES.filter((m) => m.home === "dataverse" && !m.role && this.on(m.id)).map((m) => trimSlash(this.dataverseUrl(m.id))))];
  }

  /** The module a saved list reads from: its table's or entity's, else (finance and operations) any of the four. */
  sourceModule(def) {
    const home = HOME_OF_SYSTEM[def?.system];
    if (!home) return null;
    if (home === "businesscentral") return "businessCentral";
    return moduleOf(home, def.entity) ?? null;
  }

  /**
   * Why a saved list can't be read because of a module (in words), or null. An app the app writes to stops being read
   * once it is switched off and the app has started without it; a read-only one at once.
   */
  sourceProblem(def) {
    const id = this.sourceModule(def);
    const m = MODULE[id];
    const where = "Admin › Integrations › Dynamics 365 › Modules";
    if (m?.role) return !this.switched(id) && !this.on(id) ? `${m.name} is off in ${where}` : null;
    if (m && !this.switched(id)) return `${m.name} is off in ${where}`;
    if (m && !this.placed(id)) return `${m.name} has no ${m.home === "operations" ? "finance and operations environment" : "environment"} in ${where}`;
    if (def?.system === "operations" && !MODULES.some((x) => x.home === "operations" && this.on(x.id))) return `The finance and operations apps are off in ${where}`;
    return null;
  }
}

export const moduleState = new ModuleState();

/**
 * A module's settings from what an administrator gave: { module, operations? } to keep (only what applies to it), or an
 * error naming every problem. Dataverse: the switch and its own address ("" shares the Customer Service environment);
 * finance and operations: the switch and the shared environment and legal entity; Business Central: the switch and its
 * tenant, environment and company. The apps the app writes to take their switch only (their address is in Connect).
 */
export function checkModuleInput(id, input = {}, { saved = {} } = {}) {
  const m = MODULE[id];
  if (!m) throw bad("Unknown module", 404);
  const errors = [];
  const own = saved[id] ?? {};
  const enabled = input.enabled === undefined ? (typeof own.enabled === "boolean" ? own.enabled : Boolean(m.role)) : input.enabled;
  if (typeof enabled !== "boolean") errors.push("On or off: true or false");
  const module = { enabled };
  let operations = null;
  if (m.home === "dataverse" && !m.role) {
    const url = trimSlash(line(input.url ?? own.url ?? "", 300));
    if (url && !D365_URL.test(url)) errors.push("Its environment: a URL like https://contoso.crm4.dynamics.com, or empty to share the Customer Service environment");
    module.url = url.toLowerCase();
  }
  if (m.home === "operations") {
    const was = saved.operations ?? {};
    const url = trimSlash(line(input.url ?? was.url ?? "", 300)).toLowerCase();
    const company = line(input.company ?? was.company ?? "", 8).toLowerCase();
    if (url && !OPERATIONS_URL.test(url)) errors.push("The finance and operations environment: a URL like https://contoso.sandbox.operations.dynamics.com");
    if (company && !COMPANY.test(company)) errors.push("The legal entity: its ID, like usmf (up to 8 letters or digits)");
    if (enabled && !url) errors.push("Enter the finance and operations environment's URL to switch it on");
    operations = { url, company };
  }
  if (m.home === "businesscentral") {
    const tenant = line(input.tenant ?? own.tenant ?? "", 120).toLowerCase();
    const environment = line(input.environment ?? own.environment ?? "", 30);
    const company = line(input.company ?? own.company ?? "", 40).toLowerCase();
    const companyName = line(input.companyName ?? own.companyName ?? "", 120);
    if (tenant && !TENANT.test(tenant)) errors.push("The tenant: its ID (a GUID) or its domain, like contoso.com");
    if (environment && !BC_ENVIRONMENT.test(environment)) errors.push("The environment: its name, like Sandbox (letters, digits, - or _)");
    if (company && !GUID.test(company)) errors.push("The company: choose it from the list the connection test reads");
    if (enabled && !environment) errors.push("Enter the Business Central environment's name to switch it on");
    if (enabled && !tenant && !config.tenantId) errors.push("Enter the Business Central tenant to switch it on");
    Object.assign(module, { tenant, environment, company, companyName: company ? companyName : "" });
  }
  if (m.home === "dataverse" && !m.role && enabled && !module.url && !moduleState.serviceUrl()) errors.push("Enter its environment's URL: there is no Customer Service environment to share yet (Connect)");
  if (errors.length) throw Object.assign(bad(errors.join(" · ")), { errors });
  return { module, operations };
}

/** A module as the console shows it (switch, place, state in words, what it is for in this edition). */
export function moduleView(m, { family, savedModules = {}, running = {} } = {}) {
  const switched = moduleState.switched(m.id);
  const placed = moduleState.placed(m.id);
  const own = savedModules[m.id] ?? {};
  const out = {
    id: m.id,
    name: m.name,
    product: m.product,
    home: m.home,
    role: m.role ?? null,
    writes: Boolean(m.writes),
    uses: m.uses[family] ?? m.uses.hospitality,
    relies: m.relies?.[family] ?? m.relies?.hospitality ?? [],
    whenOff: m.whenOff,
    reads: (m.tables ?? m.entities ?? []).map((x) => ({ name: x.name, label: x.label })),
    switched,
    on: moduleState.on(m.id),
    savedAt: own.savedAt ?? null,
    savedBy: own.savedBy ?? null,
  };
  if (m.home === "dataverse") {
    const url = moduleState.dataverseUrl(m.id);
    Object.assign(out, { url, host: url.replace(/^https:\/\//, ""), own: m.role ? null : own.url || "", shares: !m.role && !own.url && Boolean(url) });
  }
  if (m.role) {
    const runs = Boolean(running[m.role]);
    out.restart = switched !== runs && (switched ? placed : true);
    out.state = runs ? (switched ? "on" : "stopping") : switched ? (placed ? "starting" : "unplaced") : "off";
  } else out.state = switched ? (placed ? "on" : "unplaced") : "off";
  out.stateText = {
    on: "On",
    off: "Off",
    stopping: "Switched off: applies at the next restart",
    starting: "On once the saved connection is applied",
    unplaced: m.role ? "No environment in Connect" : m.home === "operations" ? "No finance and operations environment" : m.home === "businesscentral" ? "No environment" : "No environment",
  }[out.state];
  return out;
}

// ---------- the request to the customer's administrator, for one module ----------
const appOf = (identity) => identity.clientId ?? "<the app's client ID: Admin › Integrations shows it once the app runs in Azure>";
const tenantOf = (identity) => identity.tenantId ?? "<our tenant ID>";

/**
 * The request for one module: { subject, text }. `where`: what the app knows of its place (an environment URL, the
 * finance and operations environment and legal entity, Business Central's environment).
 */
export function moduleRequest(m, { identity, organisation, editionName, family, where = {} }) {
  const uses = m.uses[family] ?? m.uses.hospitality;
  const reads = (m.tables ?? m.entities ?? []).map((x) => `${x.label} (${x.name})`);
  const product = m.product;
  const lines = ["Hello,", ""];
  if (m.home === "dataverse") {
    lines.push(
      `We are connecting ${organisation}'s AI Workforce to ${product}. ${m.writes ? `It works there: ${uses}` : `${uses} It only reads there: it creates, changes and deletes nothing.`}`,
      "",
      "1. The environment",
      `- A non-production environment with ${product} installed: a Sandbox, or a copy of production without its data (Copy › Customizations and schemas only). Never the production environment itself.`,
      ...(where.url ? [`- The environment the app is connected to now is ${where.url}: if ${m.name} is installed there, that one (the apps of one Dataverse environment share its address).`] : []),
      "",
      "2. An application user for the app",
      "- Power Platform admin center › Environments › the environment › Settings › Users + permissions › Application users › New app user.",
      `- App (client) ID ${appOf(identity)} in tenant ${tenantOf(identity)}: the app's managed identity. It signs in with Microsoft Entra ID, so no secret or password is needed.`,
      m.writes
        ? "- Business unit: the root one. Security role: System Administrator in this environment while the app adds its own tables (Admin › Integrations › Prepare); then System Customizer and the role the app makes for its own tables."
        : "- Business unit: the root one. Security role: read access (Organization level) to the tables below and nothing more, for example a copy of Basic User with those tables' Read privilege added.",
      "",
      `3. The tables it ${m.writes ? "uses" : "reads"} (${editionName} edition)`,
      `- ${sentence(reads)}.`,
      ...(m.writes ? ["- The app also adds its own tables and columns there: the full Dynamics 365 request in Admin › Integrations (step 1) lists them."] : []),
      "",
      "4. Please send back",
      "- The environment's URL (https://<name>.crm<N>.dynamics.com) and its type (Sandbox or Developer).",
      "- The security role the app's application user has.",
    );
  } else if (m.home === "operations") {
    lines.push(
      `We are connecting ${organisation}'s AI Workforce to ${product}. ${uses} It only reads there, through the OData service: it creates, changes and deletes nothing.`,
      "",
      "1. The environment",
      "- A sandbox (non-production) finance and operations environment, for example https://<name>.sandbox.operations.dynamics.com. Never the production environment itself.",
      ...(where.url ? [`- The environment the app is set up with now is ${where.url}${where.company ? `, legal entity ${where.company.toUpperCase()}` : ""}.`] : []),
      "- The legal entity (company) it should read, for example USMF.",
      "",
      "2. The app, registered in the environment",
      "- System administration › Setup › Microsoft Entra applications › New.",
      `- Client ID ${appOf(identity)}: the app's managed identity in tenant ${tenantOf(identity)}. It signs in with Microsoft Entra ID, so no secret or password is needed.`,
      `- Name: ${organisation} AI Workforce. User ID: a user dedicated to the app (not Admin) whose security roles only read the data entities below.`,
      "",
      `3. The data entities it reads (${editionName} edition)`,
      `- ${sentence(reads)}.`,
      "- Their OData service must be on (it is by default for these entities).",
      "",
      "4. Please send back",
      "- The environment's URL and its type (sandbox).",
      "- The legal entity to read, and the user the app is mapped to.",
    );
  } else {
    const b = where;
    lines.push(
      `We are connecting ${organisation}'s AI Workforce to ${product}. ${uses} It only reads there, through the Business Central API (v2.0): it creates, changes and deletes nothing.`,
      "",
      "1. The environment",
      `- A Sandbox environment in our Business Central tenant (${b.tenant || tenantOf(identity)}), with a copy of the company to read. Never the Production environment itself.`,
      ...(b.environment ? [`- The environment the app is set up with now is ${b.environment}${b.companyName ? `, company ${b.companyName}` : ""}.`] : []),
      "",
      "2. The app's access",
      `- Microsoft Entra admin center: give the app's identity (app (client) ID ${appOf(identity)}) the Dynamics 365 Business Central application permission API.ReadWrite.All, with admin consent. It is a managed identity: the permission is an app role assignment (for example New-MgServicePrincipalAppRoleAssignment in Microsoft Graph PowerShell), with no secret. API.ReadWrite.All is the only application permission the API has: what the app may do inside is set by its permission set below.`,
      `- In Business Central: search “Microsoft Entra applications” › New: Client ID ${appOf(identity)}, Description “${organisation} AI Workforce”, State Enabled, and the permission set D365 READ (read access only). Never SUPER.`,
      "",
      `3. What it reads (API v2.0, ${editionName} edition)`,
      `- ${sentence(reads)}, in the company you choose.`,
      "",
      "4. Please send back",
      "- The environment's name (for example Sandbox) and the company's name.",
    );
  }
  lines.push("", "Thank you");
  return { subject: `Request: ${product} for ${organisation}'s AI Workforce${m.writes ? "" : " (read only)"}`, text: lines.join("\n") };
}

/** The lines the main Dynamics 365 request adds for the read-only modules that are on (empty when none is). */
export function modulesSection(list, { identity }) {
  const read = list.filter((m) => !m.role);
  if (!read.length) return [];
  const out = ["", "5. Other Dynamics 365 apps the app reads (read only)"];
  for (const m of read) {
    const reads = sentence((m.tables ?? m.entities ?? []).map((x) => x.label));
    if (m.home === "dataverse") out.push(`- ${m.product}: the app's application user needs Read on ${reads} in the environment it is installed in.`);
    else if (m.home === "operations") out.push(`- ${m.product}: register the app (client ID ${appOf(identity)}) in System administration › Setup › Microsoft Entra applications of a sandbox environment, mapped to a user who can read ${reads}.`);
    else out.push(`- ${m.product}: the app's identity needs the API.ReadWrite.All application permission and an entry in Business Central's Microsoft Entra applications page with the D365 READ permission set, to read ${reads}.`);
  }
  out.push("- Each module in Admin › Integrations › Dynamics 365 › Modules has its own request with the details.");
  return out;
}
