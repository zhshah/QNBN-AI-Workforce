// The business data a designed scenario reads with no code: each source is a list of Dynamics 365 records (QNBN's client
// accounts, framework agreements, open cases, service orders, invoices, vendors and work orders; the hotel's vendors
// and work orders) or, for the hotel's guests, the booking system. A Find step or a record trigger names a source, a few
// filters (a field, an operator, a value), a sort and a limit; the same query previews live in the designer. Rows are read
// from Dynamics 365 (cached a minute) and filtered here, so every source filters alike; without Dynamics 365 the same
// fields come from the app's own records (labelled so). The customer's own sources (a Dynamics 365 view or table, a
// Fabric KQL query or table: Admin › Integrations, server/integration-sources.js) are lists here too, in every edition.
import { crm, isAutopilot } from "./crm.js";
import { industry } from "./industry.js";
import { qnbn } from "./qnbn.js";
import { dohaDay } from "./qnbn-data.js";
import { profileOf } from "./qnbn-profiles.js";
import { vendorDirectory } from "./vendor-directory.js";
import { WORK_ORDER } from "./qnbn-d365-vendors.js";
import { complianceOf, editionOf } from "./vendors.js";
import { Dataverse } from "./dataverse.js";
import { flavoured, linkEntity } from "./dataverse-only.js";
import { config } from "./config.js";
import { offline } from "./d365-health.js";
import { checkSource, readSource, SOURCE_SYSTEMS } from "./integration-sources.js";

const F = "@OData.Community.Display.V1.FormattedValue";
const FORMATTED = { Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' };
const TTL_MS = 60_000;
const DAY = 86_400_000;
export const MAX_ROWS = 50;
const fmt = (row, column) => row[`${column}${F}`] ?? row[column] ?? null;
const dateOnly = (v) => (v ? String(v).slice(0, 10) : null);
const clientOfAgreement = (name) => (/^MSFA-/.test(name ?? "") ? `ACC-${String(name).slice(5)}` : null);

// A field: [key, label, type, Dynamics 365 column or a function of the row]. Types: text, number, money, date, choice, bool.
const f = (key, label, type, d365 = null) => ({ key, label, type, d365 });
export const OPERATORS = {
  text: ["equals", "not_equals", "contains", "not_contains", "is_empty", "not_empty"],
  choice: ["equals", "not_equals", "in", "is_empty", "not_empty"],
  number: ["equals", "not_equals", "greater", "less", "at_least", "at_most", "is_empty", "not_empty"],
  money: ["greater", "less", "at_least", "at_most", "equals", "is_empty", "not_empty"],
  date: ["within_next", "within_last", "passed", "before", "after", "is_empty", "not_empty"],
  bool: ["is_true", "is_false"],
};
export const OPERATOR_TEXT = { equals: "is", not_equals: "is not", contains: "contains", not_contains: "does not contain", in: "is one of", is_empty: "is empty", not_empty: "is filled in", greater: "is more than", less: "is less than", at_least: "is at least", at_most: "is at most", within_next: "is within the next", within_last: "was within the last", passed: "has passed", before: "is before", after: "is after", is_true: "is yes", is_false: "is no" };

const SOURCES = {
  clients: {
    label: "Client accounts",
    noun: ["client", "clients"],
    system: "Dynamics 365",
    editions: ["telecom"],
    describe: "QNBN's client accounts with their tier, SLA, account manager, contract dates, monthly charges and service health",
    fields: [f("name", "Client", "text", "name"), f("accountNumber", "Account number", "text", "accountnumber"), f("tier", "Tier", "choice", "qnbn_tier"), f("sector", "Sector", "choice", "qnbn_sector"), f("sla", "SLA profile", "choice", "qnbn_slaprofile"), f("manager", "Account manager", "text", "qnbn_accountmanager"), f("contractStatus", "Contract status", "choice", "qnbn_contractstatus"), f("contractEnd", "Contract ends", "date", "qnbn_contractend"), f("noticeBy", "Renewal notice by", "date", "qnbn_renewalnoticeby"), f("mrc", "Monthly recurring (QAR)", "money", "qnbn_monthlyrecurring"), f("services", "Active services", "number", "qnbn_activeservices"), f("openTickets", "Open tickets", "number", "qnbn_opentickets"), f("openComplaints", "Open complaints", "number", "qnbn_opencomplaints"), f("overdue", "Overdue (QAR)", "money", "qnbn_overdue"), f("availability", "Availability, 30 days (%)", "number", "qnbn_availability"), f("latestOrder", "Latest order", "text", "qnbn_lastordernumber"), f("contact", "Primary contact", "text", "_primarycontactid_value")],
    d365: { set: "accounts", key: "qnbn_clientid", filter: "qnbn_clientid ne null and qnbn_clientid ne 'ACC-QNBN'", extra: ["accountid", "qnbn_clientid"], order: "name" },
    row: (r) => ({ id: r.qnbn_clientid, name: r.name, recipient: `client:${r.qnbn_clientid}`, entity: "account", d365Id: r.accountid }),
  },
  contracts: {
    label: "Framework agreements",
    noun: ["agreement", "agreements"],
    system: "Dynamics 365",
    editions: ["telecom"],
    describe: "Each client's Master Services Framework Agreement with its status, current term end, renewal notice date and monthly value",
    fields: [f("name", "Agreement", "text", "qnbn_name"), f("client", "Client", "text", "_qnbn_account_value"), f("status", "Status", "choice", "qnbn_agreementstatus"), f("termEnd", "Term ends", "date", "qnbn_termendon"), f("noticeBy", "Notice by", "date", "qnbn_noticebyon"), f("monthly", "Monthly value (QAR)", "money", "qnbn_monthlyvalue"), f("services", "Services", "number", "qnbn_services"), f("qnbnRep", "QNBN representative", "text", "qnbn_qnbnrepresentative"), f("clientRep", "Client representative", "text", "qnbn_clientrepresentative")],
    d365: { set: "qnbn_agreements", key: "qnbn_name", filter: "startswith(qnbn_name,'MSFA-')", extra: ["qnbn_agreementid"], order: "qnbn_noticebyon" },
    row: (r) => ({ id: r.qnbn_name, name: `${r.qnbn_name} · ${fmt(r, "_qnbn_account_value") ?? ""}`, recipient: clientOfAgreement(r.qnbn_name) ? `client:${clientOfAgreement(r.qnbn_name)}` : null, entity: "qnbn_agreement", d365Id: r.qnbn_agreementid }),
  },
  cases: {
    label: "Open cases",
    noun: ["case", "cases"],
    system: "Dynamics 365",
    editions: ["telecom"],
    describe: "Trouble tickets, complaints and billing disputes being worked, with priority, status and deadlines",
    fields: [f("name", "Case", "text", "qnbn_ticketnumber"), f("title", "Title", "text", "title"), f("client", "Client", "text", "_customerid_value"), f("kind", "Kind", "choice", "qnbn_casekind"), f("priority", "Priority", "choice", "qnbn_priority"), f("severity", "Severity", "choice", "qnbn_severity"), f("status", "QNBN status", "choice", "qnbn_casestatus"), f("created", "Opened", "date", "createdon"), f("repairDue", "Repair due", "date", "qnbn_frtdue"), f("resolveBy", "Resolve by", "date", "qnbn_resolutiondue"), f("credit", "Service credit (QAR)", "money", "qnbn_servicecredit")],
    d365: { set: "incidents", key: "qnbn_ticketnumber", filter: "qnbn_ticketnumber ne null and statecode eq 0 and _customerid_value ne null", extra: ["incidentid"], expand: "customerid_account($select=qnbn_clientid)", order: "createdon desc" },
    row: (r) => ({ id: r.qnbn_ticketnumber, name: String(r.title ?? "").startsWith(r.qnbn_ticketnumber) ? r.title : `${r.qnbn_ticketnumber} · ${r.title ?? ""}`, recipient: r.customerid_account?.qnbn_clientid && r.customerid_account.qnbn_clientid !== "ACC-QNBN" ? `client:${r.customerid_account.qnbn_clientid}` : null, entity: "incident", d365Id: r.incidentid }),
  },
  orders: {
    label: "Service orders",
    noun: ["order", "orders"],
    system: "Dynamics 365",
    editions: ["telecom"],
    describe: "Clients' service orders with their stage, status, committed date, risk and charges",
    fields: [f("name", "Order", "text", "qnbn_name"), f("title", "Title", "text", "qnbn_title"), f("client", "Client", "text", "_qnbn_account_value"), f("stage", "Stage", "choice", "qnbn_stage"), f("status", "Status", "choice", "qnbn_orderstatus"), f("ordered", "Ordered on", "date", "qnbn_orderedon"), f("committed", "Committed date", "date", "qnbn_committedon"), f("atRisk", "At risk", "bool", "qnbn_atrisk"), f("mrc", "Monthly charge (QAR)", "money", "qnbn_mrc")],
    d365: { set: "qnbn_serviceorders", key: "qnbn_name", filter: "qnbn_name ne null", extra: ["qnbn_serviceorderid"], expand: "qnbn_Account($select=qnbn_clientid)", order: "qnbn_orderedon desc" },
    row: (r) => ({ id: r.qnbn_name, name: `${r.qnbn_name} · ${r.qnbn_title ?? ""}`, recipient: r.qnbn_Account?.qnbn_clientid ? `client:${r.qnbn_Account.qnbn_clientid}` : null, entity: "qnbn_serviceorder", d365Id: r.qnbn_serviceorderid }),
  },
  invoices: {
    label: "Invoices",
    noun: ["invoice", "invoices"],
    system: "Dynamics 365",
    editions: ["telecom"],
    describe: "QNBN's invoices with their period, due date, balance, days overdue and status",
    fields: [f("name", "Invoice", "text", "qnbn_name"), f("client", "Client", "text", "_qnbn_account_value"), f("period", "Period", "text", "qnbn_period"), f("due", "Due on", "date", "qnbn_dueon"), f("total", "Total (QAR)", "money", "qnbn_total"), f("balance", "Balance (QAR)", "money", "qnbn_balance"), f("daysOverdue", "Days overdue", "number", "qnbn_daysoverdue"), f("status", "Status", "choice", "qnbn_invoicestatus")],
    d365: { set: "qnbn_invoices", key: "qnbn_name", filter: "qnbn_name ne null", extra: ["qnbn_invoiceid"], expand: "qnbn_Account($select=qnbn_clientid)", order: "qnbn_issuedon desc" },
    row: (r) => ({ id: r.qnbn_name, name: `${r.qnbn_name} · ${fmt(r, "_qnbn_account_value") ?? ""}`, recipient: r.qnbn_Account?.qnbn_clientid ? `client:${r.qnbn_Account.qnbn_clientid}` : null, entity: "qnbn_invoice", d365Id: r.qnbn_invoiceid }),
  },
  vendors: {
    label: "Vendors & partners",
    noun: ["vendor", "vendors"],
    system: "Dynamics 365",
    editions: ["telecom", "hospitality"],
    describe: "Vendors, partners and suppliers with their category, status, rating, punctuality, agreement and compliance dates",
    fields: [f("name", "Vendor", "text"), f("category", "Category", "choice"), f("status", "Status", "choice"), f("relationship", "Relationship", "choice"), f("rating", "Rating (1-5)", "number"), f("onTime", "On time (%)", "number"), f("response", "Contracted response (min)", "number"), f("contractEnd", "Agreement ends", "date"), f("insurance", "Insurance expires", "date"), f("licence", "Trade licence expires", "date"), f("compliance", "Compliance", "choice"), f("spend", "Spend this year (QAR)", "money"), f("cap", "Annual cap (QAR)", "money"), f("security", "Security cleared", "bool"), f("openWorkOrders", "Open work orders", "number"), f("contact", "Primary contact", "text")],
  },
  workorders: {
    label: "Vendor work orders",
    noun: ["work order", "work orders"],
    system: "Dynamics 365",
    editions: ["telecom", "hospitality"],
    describe: "Jobs given to vendors: status, response, punctuality, cost and rating",
    fields: [f("name", "Work order", "text", "qnbn_name"), f("title", "Title", "text", "qnbn_title"), f("vendor", "Vendor", "text", "_qnbn_vendor_value"), f("status", "Status", "choice", "qnbn_workorderstatus"), f("requested", "Requested on", "date", "qnbn_requestedon"), f("response", "Response (min)", "number", "qnbn_responseminutes"), f("onTime", "On time", "bool", "qnbn_ontime"), f("cost", "Cost (QAR)", "money", "qnbn_cost"), f("rating", "Rating (1-5)", "number", "qnbn_rating"), f("region", "Region", "choice", "qnbn_region")],
    d365: { set: WORK_ORDER.set, key: "qnbn_name", filter: "qnbn_name ne null", extra: ["qnbn_vendorworkorderid"], expand: "qnbn_Vendor($select=qnbn_vendorid,qnbn_edition)", order: "qnbn_requestedon desc" },
    row: (r) => ({ id: r.qnbn_name, name: `${r.qnbn_name} · ${r.qnbn_title ?? ""}`, recipient: r.qnbn_Vendor?.qnbn_vendorid ? `vendor:${r.qnbn_Vendor.qnbn_vendorid}` : null, entity: WORK_ORDER.logical, d365Id: r.qnbn_vendorworkorderid, edition: r.qnbn_Vendor?.qnbn_edition ?? null }),
  },
  guests: {
    label: "Guests & bookings",
    noun: ["guest", "guests"],
    system: "Booking system",
    editions: ["hospitality"],
    describe: "The hotel's guests with their loyalty tier, nationality, room, dates, stay value and booking status",
    fields: [f("name", "Guest", "text"), f("tier", "Loyalty tier", "choice"), f("nationality", "Nationality", "choice"), f("language", "Language", "choice"), f("room", "Room type", "choice"), f("arrival", "Arrival", "date"), f("departure", "Departure", "date"), f("nights", "Nights", "number"), f("value", "Stay value (QAR)", "money"), f("status", "Booking status", "choice"), f("channel", "Booking channel", "choice")],
  },
};

// The customer's own sources, as the designer store keeps them (useDataSources): every edition reads them.
const CUSTOM = new Map();
// Bumped when they change, so rows read under an older definition are read again.
let customGeneration = 0;
const sourceDef = (key) => (Object.hasOwn(SOURCES, key) ? SOURCES[key] : (CUSTOM.get(key) ?? null));
const fieldsOut = (fields) => fields.map(({ key: k, label, type }) => ({ key: k, label, type, operators: OPERATORS[type] }));
export const sourcesFor = (edition) => [
  ...Object.entries(SOURCES)
    .filter(([, s]) => s.editions.includes(editionOf(edition)))
    .map(([key, s]) => ({ key, label: s.label, noun: s.noun, system: s.system, describe: s.describe, fields: fieldsOut(s.fields) })),
  ...[...CUSTOM.values()].sort((a, b) => a.label.localeCompare(b.label)).map((s) => ({ key: s.key, label: s.label, noun: s.noun, system: s.systemLabel, describe: s.describe, fields: fieldsOut(s.fields), custom: true })),
];
export const fieldOf = (source, key) => sourceDef(source)?.fields.find((x) => x.key === key || x.label.toLowerCase() === String(key).toLowerCase()) ?? null;
/** Which system a source's records come from, in words ("Microsoft Fabric" for a KQL source). */
export const sourceSystem = (key) => {
  const def = sourceDef(key);
  return def?.custom ? def.systemLabel : (def?.system ?? "Dynamics 365");
};

/** The designer store's data sources become lists (each checked: one that is not right is left out and logged). */
export function useDataSources(rows) {
  CUSTOM.clear();
  for (const row of rows ?? []) {
    try {
      const def = checkSource(row);
      CUSTOM.set(def.key, { ...def, label: def.name, systemLabel: SOURCE_SYSTEMS[def.system], custom: true });
    } catch (error) {
      console.warn(`[designer] data source ${row?.key ?? "?"} is left out: ${error.message}`);
    }
  }
  customGeneration++;
}

// ---------- reading ----------
class DesignerData {
  #cache = new Map();
  #reader = null;

  #dv() {
    const url = config.dynamics.service || process.env.D365_READ_URL?.trim().replace(/\/+$/, "") || "";
    if (!url) return null;
    this.#reader ??= flavoured(new Dataverse(url));
    return this.#reader;
  }

  /** A record's link in Dynamics 365. */
  #link(entity, id) {
    const url = config.dynamics.service || process.env.D365_READ_URL?.trim().replace(/\/+$/, "") || "";
    return url && entity && id ? `${url}/main.aspx?pagetype=entityrecord&etn=${linkEntity(url, entity)}&id=${id}` : null;
  }

  async #fromD365(key, def) {
    const dv = this.#dv();
    const columns = def.fields.map((x) => x.d365).filter(Boolean);
    const select = [...new Set([...columns, ...(def.d365.extra ?? [])])].join(",");
    const path = `${def.d365.set}?$select=${select}&$filter=${encodeURIComponent(def.d365.filter)}${def.d365.expand ? `&$expand=${def.d365.expand}` : ""}${def.d365.order ? `&$orderby=${encodeURIComponent(def.d365.order)}` : ""}&$top=400`;
    const rows = (await dv.get(path, FORMATTED)).value ?? [];
    return rows.map((r) => {
      const base = def.row(r);
      const values = Object.fromEntries(
        def.fields.map((x) => {
          const raw = x.d365?.startsWith("_") ? fmt(r, x.d365) : x.type === "choice" ? fmt(r, x.d365) : r[x.d365];
          return [x.key, x.type === "date" ? dateOnly(raw) : x.type === "bool" ? (raw == null ? null : Boolean(raw)) : (raw ?? null)];
        }),
      );
      return { ...base, values, link: this.#link(base.entity, base.d365Id) };
    });
  }

  #vendors(edition) {
    return vendorDirectory.listNow(edition).map((v) => {
      const c = complianceOf(v);
      return {
        id: v.id,
        name: v.name,
        recipient: `vendor:${v.id}`,
        entity: "account",
        link: v.d365?.url ?? null,
        values: { name: v.name, category: v.category, status: v.status, relationship: v.relationship, rating: v.performance?.rating ?? null, onTime: v.performance?.onTimePct ?? null, response: v.responseMin ?? null, contractEnd: v.contract?.end ?? null, insurance: v.insuranceExpiry, licence: v.licenceExpiry, compliance: { ok: "Valid", due: "Renewal due", lapsed: "Lapsed or missing" }[c.state], spend: v.performance?.spendYtd ?? 0, cap: v.contract?.cap ?? 0, security: Boolean(v.security), openWorkOrders: v.openWorkOrders ?? v.performance?.openJobs ?? 0, contact: v.contacts.find((x) => x.primary)?.name ?? v.contacts[0]?.name ?? null },
      };
    });
  }

  /** The app's own records, shaped like the Dynamics 365 rows (no Dynamics 365 here, or it could not be read). */
  #local(key, edition) {
    const now = Date.now();
    if (key === "vendors") return this.#vendors(edition);
    if (key === "guests") {
      return crm
        .list()
        .filter((g) => !isAutopilot(g) && g.booking)
        .map((g) => {
          const b = g.booking;
          const nights = b.checkIn && b.checkOut ? Math.round((Date.parse(b.checkOut) - Date.parse(b.checkIn)) / DAY) : null;
          return { id: g.id, name: g.fullName, recipient: `guest:${g.id}`, entity: "contact", link: null, values: { name: g.fullName, tier: g.loyalty?.tier ?? null, nationality: g.nationality ?? null, language: g.language ?? null, room: b.roomType ?? null, arrival: dateOnly(b.checkIn), departure: dateOnly(b.checkOut), nights, value: nights && b.nightlyRate ? nights * b.nightlyRate : null, status: b.status ?? null, channel: b.channel ?? null } };
        });
    }
    if (key === "workorders") {
      return vendorDirectory.localWorkOrders(edition).map((w) => ({ id: w.id, name: `${w.id} · ${w.title}`, recipient: `vendor:${w.vendor}`, entity: WORK_ORDER.logical, link: null, values: { name: w.id, title: w.title, vendor: w.vendorName, status: w.status, requested: dateOnly(new Date(w.requestedAt).toISOString()), response: w.responseMin ?? null, onTime: w.onTime ?? null, cost: w.cost ?? null, rating: w.rating ?? null, region: w.region ?? null } }));
    }
    if (editionOf(edition) !== "telecom") return [];
    if (key === "clients") {
      return qnbn.clients().map((c) => {
        const fig = qnbn.crmFigures(c.id);
        const p = profileOf(c.id);
        return { id: c.id, name: c.name, recipient: `client:${c.id}`, entity: "account", link: null, values: { name: c.name, accountNumber: p?.accountNumber ?? null, tier: p?.tier ?? null, sector: c.sector, sla: c.sla, manager: c.accountManager, contractStatus: fig?.msfa?.status ?? null, contractEnd: fig?.msfa?.termEndAt ? dohaDay(fig.msfa.termEndAt) : null, noticeBy: fig?.msfa?.noticeByAt ? dohaDay(fig.msfa.noticeByAt) : null, mrc: c.mrcQar, services: c.services, openTickets: c.openTickets, openComplaints: c.openComplaints, overdue: c.overdueQar, availability: c.availability30, latestOrder: fig?.lastOrder?.id ?? null, contact: null } };
      });
    }
    if (key === "contracts") {
      return qnbn.agreements({ type: "msfa" }).items.map((a) => ({ id: a.id, name: `${a.id} · ${a.clientName}`, recipient: `client:${a.client}`, entity: "qnbn_agreement", link: null, values: { name: a.id, client: a.clientName, status: a.status, termEnd: dateOnly(a.termEndAt), noticeBy: dateOnly(a.noticeByAt), monthly: a.monthlyValue ?? null, services: a.services ?? null, qnbnRep: a.qnbnRepresentative ?? null, clientRep: a.clientRepresentative ?? null } }));
    }
    if (key === "cases") {
      const tickets = qnbn.tickets({ status: "open", limit: 400 }).items.map((t) => ({ id: t.id, name: `${t.id} · ${t.title}`, recipient: `client:${t.client}`, entity: "incident", link: null, values: { name: t.id, title: t.title, client: t.clientName, kind: "Trouble ticket", priority: t.priority, severity: null, status: "Open", created: dateOnly(t.openedAt), repairDue: dateOnly(t.frtDueAt), resolveBy: null, credit: t.creditQar ?? 0 } }));
      const complaints = qnbn.complaints({ open: true, limit: 200 }).items.map((c) => ({ id: c.id, name: `${c.id} · ${c.title ?? c.categoryLabel ?? "Complaint"}`, recipient: `client:${c.client}`, entity: "incident", link: null, values: { name: c.id, title: c.title ?? c.summary ?? null, client: c.clientName ?? null, kind: "Complaint", priority: null, severity: c.severity ?? null, status: c.status ?? null, created: dateOnly(c.openedAt), repairDue: null, resolveBy: dateOnly(c.resolutionDueAt), credit: 0 } }));
      return [...tickets, ...complaints];
    }
    if (key === "orders") return qnbn.orders({ limit: 400 }).items.map((o) => ({ id: o.id, name: `${o.id} · ${o.title}`, recipient: `client:${o.client}`, entity: "qnbn_serviceorder", link: null, values: { name: o.id, title: o.title, client: o.clientName, stage: o.stage, status: { open: "Open", completed: "Completed", cancelled: "Cancelled" }[o.status] ?? o.status, ordered: dateOnly(o.orderedAt), committed: dateOnly(o.committedAt), atRisk: Boolean(o.atRisk), mrc: o.mrc ?? null } }));
    if (key === "invoices") return qnbn.invoices({ limit: 400 }).items.map((i) => ({ id: i.id, name: `${i.id} · ${i.clientName ?? i.client}`, recipient: `client:${i.client}`, entity: "qnbn_invoice", link: null, values: { name: i.id, client: i.clientName ?? i.client, period: i.period, due: dateOnly(i.dueAt), total: i.total, balance: i.balance, daysOverdue: i.daysOverdue ?? 0, status: i.status } }));
    return [];
  }

  /** The rows of a source for the running edition: { rows, system, live } (Dynamics 365 when it can be read). */
  async rows(key, { edition = industry.active().id, force = false } = {}) {
    const def = sourceDef(key);
    const ed = editionOf(edition);
    if (!def || !(def.custom || def.editions.includes(ed))) throw Object.assign(new Error(`“${key}” is not a data source in this edition`), { status: 400 });
    const cacheKey = def.custom ? `custom:${customGeneration}:${key}` : `${ed}:${key}`;
    const hit = this.#cache.get(cacheKey);
    if (!force && hit && Date.now() - hit.at < TTL_MS) return hit;
    let out;
    if (def.custom) {
      out = await this.#fromSource(def);
    } else if (key === "vendors") {
      const r = await vendorDirectory.list({ edition: ed });
      // `fallback`: Dynamics 365 is connected but its records could not be used (what is shown stands in for them).
      out = { rows: this.#vendors(ed), system: r.source === "dynamics" ? "Dynamics 365" : "Built-in vendor registry", live: r.source === "dynamics", fallback: r.source !== "dynamics" && Boolean(this.#dv()), reconnecting: Boolean(r.reconnecting), note: r.error ?? null };
    } else if (def.d365 && this.#dv()) {
      try {
        let rows = await this.#fromD365(key, def);
        // Work orders belong to the edition of their vendor.
        if (key === "workorders") rows = rows.filter((r) => !r.edition || r.edition === ed);
        out = { rows, system: "Dynamics 365", live: true, fallback: false, note: null };
      } catch (error) {
        // Dynamics 365 does not answer: the app's own records stand in until it does (server/d365-health.js).
        const note = offline(error) ? `Dynamics 365 is reconnecting: ${ed === "telecom" ? "QNBN's" : "the app's"} own records are shown until it answers again` : `Dynamics 365 could not be read (${String(error.message).slice(0, 120)}): the app's own records instead`;
        out = { rows: this.#local(key, ed), system: "the app's records", live: false, fallback: true, reconnecting: offline(error), note };
      }
    } else {
      out = { rows: this.#local(key, ed), system: def.system === "Booking system" ? "the booking system" : "the app's records", live: def.system === "Booking system", fallback: false, note: def.d365 ? "Dynamics 365 is not connected: the app's own records instead" : null };
    }
    const value = { ...out, at: Date.now() };
    if (def.custom) for (const k of this.#cache.keys()) if (k.startsWith("custom:") && !k.startsWith(`custom:${customGeneration}:`)) this.#cache.delete(k);
    this.#cache.set(cacheKey, value);
    return value;
  }

  /**
   * A customer's own source, read from its system. Nothing stands in for it: when it can't be read it has no rows and says
   * why (`unavailable`), so a Find step fails rather than finding nothing and a record trigger waits (`fallback`).
   */
  async #fromSource(def) {
    try {
      return { rows: await readSource(def), system: def.systemLabel, live: true, fallback: false, note: null };
    } catch (error) {
      return { rows: [], system: def.systemLabel, live: false, fallback: true, unavailable: true, reconnecting: offline(error), note: `${def.systemLabel} could not be read: ${String(error.message ?? error).slice(0, 200)}` };
    }
  }

  /**
   * Runs a query: the rows of `source` that pass every filter ({ field, op, value }), sorted, at most `limit` (≤ 50).
   * Returns { source, label, system, live, total, rows, text } where `text` says the query in words.
   */
  async query({ source, filters = [], sort = null, limit = 10 } = {}, { edition = industry.active().id, force = false } = {}) {
    const def = sourceDef(source);
    if (!def) throw Object.assign(new Error("Choose what to look in"), { status: 400 });
    const clean = cleanFilters(source, filters);
    const { rows, system, live, note, reconnecting = false, unavailable = false } = await this.rows(source, { edition, force });
    const matching = rows.filter((r) => clean.every((q) => passes(r.values[q.field], q, fieldOf(source, q.field).type)));
    const by = sort?.field ? fieldOf(source, sort.field) : null;
    if (by) {
      const dir = sort.dir === "desc" ? -1 : 1;
      matching.sort((a, b) => compare(a.values[by.key], b.values[by.key], by.type) * dir);
    }
    const n = Math.max(1, Math.min(MAX_ROWS, Math.round(Number(limit) || 10)));
    return { source, label: def.label, noun: def.noun, system, live, note, reconnecting, ...(unavailable ? { unavailable } : {}), total: matching.length, rows: matching.slice(0, n), limit: n, filters: clean, sort: by ? { field: by.key, dir: sort.dir === "desc" ? "desc" : "asc" } : null, text: describeQuery(source, clean, by ? { field: by.key, dir: sort.dir } : null, n) };
  }

  /**
   * Every record of a source that passes the filters, with no limit (record triggers must see all of them):
   * { rows, total, system, live, fallback, note, text }.
   */
  async matches(source, filters = [], { edition = industry.active().id, force = false } = {}) {
    const def = sourceDef(source);
    if (!def) throw Object.assign(new Error("Choose what to look in"), { status: 400 });
    const clean = cleanFilters(source, filters);
    const r = await this.rows(source, { edition, force });
    const rows = r.rows.filter((row) => clean.every((q) => passes(row.values[q.field], q, fieldOf(source, q.field).type))).map((row) => ({ ...row, source }));
    return { rows, total: rows.length, system: r.system, live: r.live, fallback: Boolean(r.fallback), note: r.note, text: describeQuery(source, clean, null, null) };
  }

  /** One record of a source by its ID (a run about a record), or null. */
  async record(source, id, { edition = industry.active().id } = {}) {
    const { rows } = await this.rows(source, { edition });
    const r = rows.find((x) => x.id === id);
    return r ? { ...r, source } : null;
  }

  /** The values a field takes in a source, with how many records have each (the designer's pickers), most common first. */
  async distinct(source, field, { edition = industry.active().id } = {}) {
    const def = fieldOf(source, field);
    if (!def) throw Object.assign(new Error("Choose a field of this list"), { status: 400 });
    const { rows } = await this.rows(source, { edition });
    const counts = new Map();
    for (const r of rows) {
      const v = r.values[def.key];
      if (v === null || v === undefined || v === "") continue;
      counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 40).map(([value, count]) => ({ value, count }));
  }
}

// ---------- filters ----------
/** Filters as the query engine takes them: known fields, an operator their type has, a value where one is needed. */
export function cleanFilters(source, filters) {
  const out = [];
  for (const q of Array.isArray(filters) ? filters.slice(0, 8) : []) {
    const field = fieldOf(source, q?.field);
    if (!field) continue;
    const op = OPERATORS[field.type].includes(q.op) ? q.op : OPERATORS[field.type][0];
    const value = ["is_empty", "not_empty", "passed", "is_true", "is_false"].includes(op) ? null : String(q.value ?? "").trim().slice(0, 100);
    out.push({ field: field.key, op, value });
  }
  return out;
}

const today = () => dohaDay(Date.now());
const num = (v) => (v === null || v === undefined || v === "" ? NaN : Number(String(v).replace(/[^\d.-]/g, "")));
const plusDays = (days) => dohaDay(Date.now() + days * DAY);

/** Whether a value passes a filter. Dates are compared as YYYY-MM-DD in Doha. */
export function passes(value, { op, value: want }, type) {
  const empty = value === null || value === undefined || value === "";
  if (op === "is_empty") return empty;
  if (op === "not_empty") return !empty;
  if (type === "bool") return op === "is_true" ? value === true : value === false || value === null;
  if (empty) return op === "not_equals" || op === "not_contains";
  if (type === "date") {
    const d = String(value).slice(0, 10);
    if (op === "passed") return d < today();
    if (op === "within_next") return d >= today() && d <= plusDays(Number(want) || 0);
    if (op === "within_last") return d <= today() && d >= plusDays(-(Number(want) || 0));
    if (op === "before") return d < String(want).slice(0, 10);
    if (op === "after") return d > String(want).slice(0, 10);
    return false;
  }
  if (type === "number" || type === "money") {
    const a = num(value);
    const b = num(want);
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    return { equals: a === b, not_equals: a !== b, greater: a > b, less: a < b, at_least: a >= b, at_most: a <= b }[op] ?? false;
  }
  const a = String(value).toLowerCase();
  const b = String(want ?? "").toLowerCase();
  if (op === "in") return b.split(/\s*,\s*/).filter(Boolean).includes(a);
  return { equals: a === b, not_equals: a !== b, contains: a.includes(b), not_contains: !a.includes(b) }[op] ?? false;
}

function compare(a, b, type) {
  const ea = a === null || a === undefined || a === "";
  const eb = b === null || b === undefined || b === "";
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  if (type === "number" || type === "money") return num(a) - num(b);
  return String(a).localeCompare(String(b));
}

/** A query in words: “Framework agreements where Notice by is within the next 120 days, soonest Notice by first (up to 10)”. */
export function describeQuery(source, filters, sort, limit) {
  const def = sourceDef(source);
  if (!def) return "";
  const parts = filters.map((q) => {
    const field = fieldOf(source, q.field);
    const v = q.op === "within_next" || q.op === "within_last" ? `${q.value} days` : q.value;
    return `${field.label} ${OPERATOR_TEXT[q.op]}${v != null && v !== "" ? ` ${v}` : ""}`;
  });
  const by = sort ? fieldOf(source, sort.field) : null;
  return `${def.label}${parts.length ? ` where ${parts.join(" and ")}` : ""}${by ? `, by ${by.label}${sort.dir === "desc" ? " (highest or latest first)" : ""}` : ""}${limit ? ` · up to ${limit}` : ""}`;
}

/** A value as a message shows it: QAR 48,000 for money, 11 November 2026 for a date, yes/no; null when there is none. */
export function formatValue(type, value) {
  if (value === null || value === undefined || value === "") return null;
  if (type === "money") return Number.isNaN(num(value)) ? String(value) : `QAR ${Math.round(num(value)).toLocaleString("en-US")}`;
  if (type === "date") {
    const d = new Date(`${String(value).slice(0, 10)}T12:00:00+03:00`);
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Qatar" });
  }
  if (type === "bool") return value ? "yes" : "no";
  if (type === "number" && typeof value === "number") return value.toLocaleString("en-US", { maximumFractionDigits: 1 });
  return String(value);
}

/** A field of a record by its key or label ("Contract ends"), formatted for a message; null when the record has none. */
export function recordValue(record, field) {
  if (!record) return null;
  const want = String(field).trim().toLowerCase();
  if (want === "name") return record.values?.name ?? record.name ?? null;
  const def = fieldOf(record.source, want);
  const key = def?.key ?? Object.keys(record.values ?? {}).find((k) => k.toLowerCase() === want);
  return key ? formatValue(def?.type ?? "text", record.values?.[key]) : null;
}

/** A short list of rows in words, for messages and summaries: “QCHEH (Notice by 11 November 2026); Aspire Zone Foundation (…)”. */
export function rowsText(result, { max = 8, field = null } = {}) {
  const by = field ? fieldOf(result.source, field) : result.sort ? fieldOf(result.source, result.sort.field) : result.filters?.[0] ? fieldOf(result.source, result.filters[0].field) : null;
  const shown = result.rows.slice(0, max).map((r) => {
    const name = r.values.client && result.source === "contracts" ? r.values.client : r.values.name ?? r.name;
    const value = by && by.key !== "name" ? formatValue(by.type, r.values[by.key]) : null;
    const extra = value ? ` (${by.label} ${value})` : "";
    return `${name}${extra}`;
  });
  const more = result.total - shown.length;
  return shown.length ? `${shown.join("; ")}${more > 0 ? `; and ${more} more` : ""}` : `no ${result.noun?.[1] ?? "records"}`;
}

export const designerData = new DesignerData();
