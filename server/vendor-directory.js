// The vendors and partners the agents work with, read live from Dynamics 365: the running edition's accounts of type
// Vendor, Partner or Supplier, their contacts and their open work orders, kept for a few minutes. What people change
// there wins: a vendor put on hold, a renewed insurance certificate, another dispatch desk. Without Dynamics 365 it is
// the built-in registry (server/vendors.js) with the figures from QNBN's field jobs. The agents dispatch from here (the
// ranking), reach the vendors' people ("vendor:<id>", "vcon:<contact id>") and raise a Vendor Work Order for each job.
// D365_READ_URL lets a copy without the live sync read Dynamics 365 (it never writes there).
import { config } from "./config.js";
import { auditLog } from "./audit-log.js";
import { Dataverse, odataString } from "./dataverse.js";
import { dynamicsHealth, offline } from "./d365-health.js";
import { outbox } from "./d365-outbox.js";
import { industry } from "./industry.js";
import { CONTACTS } from "./personas.js";
import { qnbn } from "./qnbn.js";
import { CLIENT_REACH, dohaDay } from "./qnbn-data.js";
import { newWorkOrderId, VENDOR_CHOICES, WORK_ORDER, WORK_ORDER_OPEN, workOrderBody, workOrdersFromJobs, vendorRef } from "./qnbn-d365-vendors.js";
import { builtInVendors, complianceOf, editionOf, performanceOf, rankVendors, STRATEGIES, VENDOR_CATEGORIES, vendorContactOf } from "./vendors.js";
import { LEGACY_PREFIX, rebrandName } from "./rebrand.js";

const TTL_MS = 3 * 60_000;
const F = "@OData.Community.Display.V1.FormattedValue";
const FORMATTED = { Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' };
const VENDOR_KEY = /^(vendor|vcon):([A-Z0-9-]{4,30})$/;
const SELECT = [
  "accountid", "name", "accountnumber", "customertypecode", "qnbn_vendorid", "qnbn_edition", "qnbn_legalname", "qnbn_vendorcategory", "qnbn_vendorstatus", "qnbn_statusreason", "qnbn_vendorservices", "qnbn_servicearea", "qnbn_coverage", "qnbn_vendorsinceyear", "qnbn_responseminutes",
  "qnbn_calloutfee", "qnbn_hourlyrate", "qnbn_ratecard", "qnbn_vendorcontract", "qnbn_vendorcontractstart", "qnbn_vendorcontractend", "qnbn_annualcap", "qnbn_spendytd", "qnbn_vendorrating", "qnbn_ontimepct", "qnbn_jobs90", "qnbn_avgresponseminutes", "qnbn_lastjobon",
  "qnbn_licenceexpiry", "qnbn_insuranceexpiry", "qnbn_hsecertified", "qnbn_securitycleared", "qnbn_a2aagent", "telephone1", "emailaddress1", "address1_composite", "address1_latitude", "address1_longitude", "description", "_primarycontactid_value", "modifiedon",
].join(",");
const label = (row, column) => row[`${column}${F}`] ?? row[column] ?? null;
const split = (text) => String(text ?? "").split(/\s*,\s*/).filter(Boolean);
const dateOnly = (value) => (value ? String(value).slice(0, 10) : null);

class VendorDirectory {
  #cache = new Map();
  #reader = null;
  #meta = { at: 0, value: null };
  #raised = [];

  constructor() {
    // Work orders raised or moved on while Dynamics 365 did not answer, written as soon as it answers (oldest first).
    outbox.handle("workorder", (item) => this.#writeWorkOrder(item.wo));
    outbox.handle("workorder-update", (item) => (config.dynamics.service ? new Dataverse(config.dynamics.service).patch(`${WORK_ORDER.set}(qnbn_name=${odataString(item.workOrder)})`, item.patch) : null));
    // The registry stood in while Dynamics 365 was away: its vendors are read again.
    dynamicsHealth.on("up", (_key, was) => was === "reconnecting" && this.#cache.clear());
  }

  /** Reads Dynamics 365 here (the live sync's environment, or D365_READ_URL for a read-only copy). */
  get url() {
    return config.dynamics.service || process.env.D365_READ_URL?.trim().replace(/\/+$/, "") || "";
  }

  /** Writes work orders to Dynamics 365 only where the app keeps it in sync (never from a read-only copy). */
  get writable() {
    return Boolean(config.dynamics.service);
  }

  #dv() {
    if (!this.url) return null;
    this.#reader ??= new Dataverse(this.url);
    return this.#reader;
  }

  get edition() {
    return editionOf(industry.active().id);
  }

  /** The vendors from the built-in registry, with their figures from the field jobs (telecom). */
  #builtIn(edition) {
    const now = Date.now();
    const jobs = edition === "telecom" ? qnbn.fieldJobs() : [];
    return builtInVendors(edition, now).map((v) => ({ ...v, performance: performanceOf(v, jobs, now), openWorkOrders: 0, d365: null }));
  }

  /** The Vendor 360 form and the app to open vendors in (looked up once an hour). */
  async #links(dv) {
    if (this.#meta.value && Date.now() - this.#meta.at < 60 * 60_000) return this.#meta.value;
    // An environment renamed while the edition had the Al Thuraya name still has it: its form and views count as QNBN's.
    const [form, apps, views] = await Promise.all([
      dv.get(`systemforms?$select=formid,name&$filter=${encodeURIComponent(`(name eq 'QNBN Vendor 360' or name eq '${LEGACY_PREFIX} Vendor 360') and objecttypecode eq 'account' and type eq 2`)}`).catch(() => ({ value: [] })),
      dv.get(`appmodules?$select=appmoduleid,uniquename&$filter=${encodeURIComponent("uniquename eq 'qnbn_NetworkOperations' or uniquename eq 'thur_GuestExperience'")}`).catch(() => ({ value: [] })),
      dv.get(`savedqueries?$select=savedqueryid,name&$filter=${encodeURIComponent(["Vendors and partners", "Vendor work orders"].flatMap((v) => [`name eq 'QNBN · ${v}'`, `name eq '${LEGACY_PREFIX} · ${v}'`]).join(" or "))}`).catch(() => ({ value: [] })),
    ]);
    const viewId = (name) => (views.value ?? []).find((v) => rebrandName(v.name) === name)?.savedqueryid ?? null;
    this.#meta = { at: Date.now(), value: { formId: form.value?.[0]?.formid ?? null, apps: Object.fromEntries((apps.value ?? []).map((a) => [a.uniquename, a.appmoduleid])), vendorView: viewId("QNBN · Vendors and partners"), workOrderView: viewId("QNBN · Vendor work orders") } };
    return this.#meta.value;
  }

  /** Where a vendor opens in Dynamics 365: its record on the Vendor 360 form, in the edition's app. */
  recordUrl(accountId, edition = this.edition, links = this.#meta.value) {
    if (!this.url || !accountId) return null;
    const app = links?.apps?.[edition === "telecom" ? "qnbn_NetworkOperations" : "thur_GuestExperience"] ?? links?.apps?.qnbn_NetworkOperations;
    return `${this.url}/main.aspx?${app ? `appid=${app}&` : ""}pagetype=entityrecord&etn=account&id=${accountId}${links?.formId ? `&formid=${links.formId}` : ""}`;
  }

  /** A list or record of work orders in Dynamics 365. */
  workOrderUrl(id = null) {
    if (!this.url) return null;
    const app = this.#meta.value?.apps?.qnbn_NetworkOperations;
    const view = this.#meta.value?.workOrderView;
    return `${this.url}/main.aspx?${app ? `appid=${app}&` : ""}${id ? `pagetype=entityrecord&etn=${WORK_ORDER.logical}&id=${id}` : `pagetype=entitylist&etn=${WORK_ORDER.logical}${view ? `&viewid=${view}&viewType=1039` : ""}`}`;
  }

  async #read(edition) {
    const dv = this.#dv();
    if (!dv) return { list: this.#builtIn(edition), source: "built-in", error: "Dynamics 365 is not connected" };
    const builtIn = new Map(this.#builtIn(edition).map((v) => [v.id, v]));
    const filter = encodeURIComponent(`qnbn_vendorid ne null and qnbn_edition eq ${odataString(edition)}`);
    const open = WORK_ORDER_OPEN.map((s) => `qnbn_workorderstatus eq ${VENDOR_CHOICES.workOrderStatus[s].value}`).join(" or ");
    const [accounts, contacts, orders, links] = await Promise.all([
      dv.list(`accounts?$select=${SELECT}&$filter=${filter}&$orderby=name`, FORMATTED),
      dv.list(`contacts?$select=contactid,fullname,jobtitle,department,telephone1,mobilephone,emailaddress1,qnbn_contactkey,qnbn_escalationlevel,_parentcustomerid_value&$filter=${encodeURIComponent("startswith(qnbn_contactkey,'VC-')")}`, FORMATTED),
      dv.list(`${WORK_ORDER.set}?$select=_qnbn_vendor_value&$filter=${encodeURIComponent(open)}`).catch(() => []),
      this.#links(dv),
    ]);
    const people = new Map();
    for (const c of contacts) {
      const list = people.get(c._parentcustomerid_value) ?? [];
      list.push(c);
      people.set(c._parentcustomerid_value, list);
    }
    const openBy = new Map();
    for (const o of orders) openBy.set(o._qnbn_vendor_value, (openBy.get(o._qnbn_vendor_value) ?? 0) + 1);
    const list = accounts.map((a) => {
      const base = builtIn.get(a.qnbn_vendorid) ?? null;
      const known = new Map((base?.contacts ?? []).map((c) => [c.id, c]));
      const rows = (people.get(a.accountid) ?? []).map((c) => {
        const b = known.get(c.qnbn_contactkey);
        const level = Number(String(label(c, "qnbn_escalationlevel") ?? "").match(/Level (\d)/)?.[1] ?? b?.level ?? 1);
        return { id: c.qnbn_contactkey, name: c.fullname, title: c.jobtitle ?? b?.title ?? "", department: c.department ?? b?.department ?? "", level, directory: b?.directory ?? null, primary: c.contactid === a._primarycontactid_value, email: c.emailaddress1 || CLIENT_REACH.email || null, phone: c.mobilephone || c.telephone1 || CLIENT_REACH.phone || null, d365Id: c.contactid };
      });
      return {
        ...(base ?? {}),
        id: a.qnbn_vendorid,
        edition,
        accountNumber: a.accountnumber ?? base?.accountNumber ?? null,
        name: a.name,
        legalName: a.qnbn_legalname ?? base?.legalName ?? a.name,
        relationship: label(a, "customertypecode") ?? base?.relationship ?? "Vendor",
        category: a.qnbn_vendorcategory ?? base?.category ?? "",
        services: split(a.qnbn_vendorservices).length ? split(a.qnbn_vendorservices) : (base?.services ?? []),
        status: label(a, "qnbn_vendorstatus") ?? base?.status ?? "Approved",
        statusReason: a.qnbn_statusreason ?? null,
        since: Number(a.qnbn_vendorsinceyear) || base?.since || null,
        regions: split(a.qnbn_servicearea).length ? split(a.qnbn_servicearea) : (base?.regions ?? []),
        hours: a.qnbn_coverage ?? base?.hours ?? "",
        responseMin: a.qnbn_responseminutes ?? base?.responseMin ?? null,
        callOut: a.qnbn_calloutfee ?? base?.callOut ?? 0,
        hourly: a.qnbn_hourlyrate ?? base?.hourly ?? 0,
        rates: a.qnbn_ratecard ?? base?.rates ?? "",
        contract: a.qnbn_vendorcontract ? { id: a.qnbn_vendorcontract, start: dateOnly(a.qnbn_vendorcontractstart), end: dateOnly(a.qnbn_vendorcontractend), cap: a.qnbn_annualcap ?? 0 } : null,
        licenceExpiry: dateOnly(a.qnbn_licenceexpiry),
        insuranceExpiry: dateOnly(a.qnbn_insuranceexpiry),
        hse: Boolean(a.qnbn_hsecertified),
        security: Boolean(a.qnbn_securitycleared),
        a2a: a.qnbn_a2aagent ?? null,
        phone: a.telephone1 ?? (CLIENT_REACH.phone || null),
        email: a.emailaddress1 ?? (CLIENT_REACH.email || null),
        address: a.address1_composite ? String(a.address1_composite).replace(/\s*\r?\n\s*/g, ", ") : (base?.address ?? ""),
        hq: base?.hq ?? (a.address1_latitude ? { lat: a.address1_latitude, lon: a.address1_longitude } : null),
        about: a.description ?? base?.about ?? "",
        contacts: rows.length ? rows.sort((x, y) => Number(y.primary) - Number(x.primary) || x.level - y.level) : (base?.contacts ?? []),
        performance: { source: "dynamics", jobs: a.qnbn_jobs90 ?? 0, completed: a.qnbn_jobs90 ?? 0, onTimePct: a.qnbn_ontimepct ?? null, avgResponseMin: a.qnbn_avgresponseminutes ?? null, rating: a.qnbn_vendorrating ?? null, spendYtd: a.qnbn_spendytd ?? 0, lastJobAt: a.qnbn_lastjobon ? Date.parse(`${a.qnbn_lastjobon}T12:00:00+03:00`) : null },
        openWorkOrders: openBy.get(a.accountid) ?? 0,
        d365: { accountId: a.accountid, url: this.recordUrl(a.accountid, edition, links), modifiedOn: a.modifiedon ?? null },
      };
    });
    return { list, source: "dynamics", error: null };
  }

  /** The edition's vendors (cached for a few minutes; `force` reads again). */
  async list({ edition = this.edition, force = false } = {}) {
    const ed = editionOf(edition);
    const c = this.#cache.get(ed);
    if (!force && c?.list && Date.now() - c.at < TTL_MS) return c;
    if (c?.loading) return c.loading;
    const loading = this.#read(ed)
      .catch((error) =>
        offline(error)
          ? { list: this.#builtIn(ed), source: "built-in", error: "Dynamics 365 is reconnecting: the vendor registry's records are shown until it answers again", reconnecting: true }
          : { list: this.#builtIn(ed), source: "built-in", error: `Dynamics 365 could not be read: ${String(error.message).slice(0, 160)}` },
      )
      .then((r) => {
        const value = { ...r, at: Date.now(), loading: null };
        // An empty answer from Dynamics 365 (the vendors not loaded there yet) falls back to the registry.
        if (r.source === "dynamics" && !r.list.length) Object.assign(value, { list: this.#builtIn(ed), source: "built-in", error: "No vendors in Dynamics 365 yet: run scripts/qnbn-d365.js --setup --seed --only vendors" });
        this.#cache.set(ed, value);
        return value;
      });
    this.#cache.set(ed, { ...(c ?? {}), loading });
    return loading;
  }

  /** What is known right now without waiting (the last read, else the registry); a stale copy is refreshed meanwhile. */
  listNow(edition = this.edition) {
    const ed = editionOf(edition);
    const c = this.#cache.get(ed);
    if (!c?.list || Date.now() - c.at > TTL_MS) this.list({ edition: ed }).catch(() => {});
    return c?.list ?? this.#builtIn(ed);
  }

  vendor(id, edition = this.edition) {
    return this.listNow(edition).find((v) => v.id === id) ?? null;
  }

  categories(edition = this.edition) {
    return VENDOR_CATEGORIES[editionOf(edition)];
  }

  /** The vendors for a job, best first (server/vendors.js rankVendors), from the live list. */
  async rank(params = {}, { edition = this.edition } = {}) {
    const { list, source } = await this.list({ edition });
    return { source, strategy: STRATEGIES[params.strategy] ? params.strategy : "best", ranked: rankVendors(list, params) };
  }

  /** The contact behind "vendor:<id>" (the primary) or "vcon:<contact id>" (null otherwise), shaped like a directory contact. */
  person(key) {
    const m = VENDOR_KEY.exec(String(key ?? ""));
    if (!m) return null;
    const [, kind, id] = m;
    const list = this.listNow();
    const vendor = kind === "vendor" ? list.find((v) => v.id === id) : list.find((v) => v.contacts.some((c) => c.id === id));
    if (!vendor) return null;
    const c = vendorContactOf(vendor, kind === "vcon" ? id : null);
    if (!c) return null;
    // A vendor's person the directory also holds (a pack's or the hotel's partner) comes with their voice and persona.
    const directory = c.directory ? (CONTACTS[industry.contactKey(c.directory)] ?? CONTACTS[c.directory] ?? null) : null;
    if (directory) return directory;
    return { key: `vcon:${c.id}`, name: c.name, role: c.title, organisation: vendor.name, department: c.department || "Vendor", phone: c.phone || CLIENT_REACH.phone || null, email: c.email || CLIENT_REACH.email || null, realEmail: c.email || CLIENT_REACH.email || null, vendor: { id: vendor.id, name: vendor.name, category: vendor.category } };
  }

  /** Whether a "vendor:"/"vcon:" key names someone this edition's vendors have. */
  knows(key) {
    return Boolean(this.person(key));
  }

  /** People the agents can reach at the vendors, for the designer's pickers. */
  people(edition = this.edition) {
    return this.listNow(edition).flatMap((v) => v.contacts.map((c) => ({ key: `vcon:${c.id}`, name: c.name, role: c.title, organisation: v.name, vendorId: v.id, category: v.category, status: v.status, primary: c.primary })));
  }

  /** The latest work orders for a vendor (Dynamics 365, else from the field jobs). */
  async workOrders(vendorId, top = 8) {
    const dv = this.#dv();
    const vendor = this.vendor(vendorId);
    if (!vendor) return [];
    if (dv && vendor.d365?.accountId) {
      const rows = await dv
        .get(`${WORK_ORDER.set}?$select=qnbn_vendorworkorderid,qnbn_name,qnbn_title,qnbn_workorderstatus,qnbn_requestedon,qnbn_responseminutes,qnbn_ontime,qnbn_cost,qnbn_rating,qnbn_region,qnbn_raisedby&$filter=_qnbn_vendor_value eq ${vendor.d365.accountId}&$orderby=qnbn_requestedon desc&$top=${Math.min(25, top)}`, FORMATTED)
        .catch(() => null);
      if (rows?.value) return rows.value.map((r) => ({ id: r.qnbn_name, title: r.qnbn_title, status: label(r, "qnbn_workorderstatus"), requestedAt: r.qnbn_requestedon, responseMin: r.qnbn_responseminutes ?? null, onTime: r.qnbn_ontime ?? null, cost: r.qnbn_cost ?? null, rating: r.qnbn_rating ?? null, region: r.qnbn_region ?? null, raisedBy: r.qnbn_raisedby ?? null, url: this.workOrderUrl(r.qnbn_vendorworkorderid), source: "dynamics" }));
    }
    const raised = this.#raised.filter((w) => w.vendor === vendorId);
    const history = vendor.edition === "telecom" ? workOrdersFromJobs([vendor], { jobs: qnbn.fieldJobs() }) : [];
    return [...raised, ...history.sort((a, b) => b.requestedAt - a.requestedAt)]
      .slice(0, top)
      .map((w) => ({ id: w.id, title: w.title, status: w.status, requestedAt: new Date(w.requestedAt).toISOString(), responseMin: w.responseMin ?? null, onTime: w.onTime ?? null, cost: w.cost ?? null, rating: w.rating ?? null, region: w.region ?? null, raisedBy: w.raisedBy ?? null, url: null, source: w.missionId ? "app" : "jobs" }));
  }

  /** The work orders the app knows without Dynamics 365: those raised here and, for QNBN, the field jobs' history. */
  localWorkOrders(edition = this.edition) {
    const list = this.listNow(edition);
    const name = new Map(list.map((v) => [v.id, v.name]));
    const history = editionOf(edition) === "telecom" ? workOrdersFromJobs(list, { jobs: qnbn.fieldJobs() }) : [];
    return [...this.#raised.filter((w) => name.has(w.vendor)), ...history.sort((a, b) => b.requestedAt - a.requestedAt)].map((w) => ({ ...w, vendorName: name.get(w.vendor) ?? w.vendor }));
  }

  /**
   * A work order for a vendor an agent dispatches: in Dynamics 365 where the app keeps it in sync (status Requested),
   * otherwise kept here so the mission shows what would be raised. Returns { id, status, url, detail }.
   */
  async raiseWorkOrder({ vendorId, title, workType = null, region = null, site = null, ticket = null, order = null, client = null, missionId = null, raisedBy = "AI Workforce", cost = null, notes = null }) {
    const vendor = this.vendor(vendorId);
    if (!vendor) throw Object.assign(new Error(`No vendor ${vendorId}`), { status: 404 });
    const now = Date.now();
    const wo = { id: newWorkOrderId(now), vendor: vendor.id, client: client && /^ACC-/.test(client) ? client : null, title: title || `${vendor.name} · ${workType ?? vendor.category}`, category: vendor.category, workType: workType ?? vendor.category, crew: null, region, site, ticket, order, requestedAt: now, arrivedAt: null, completedAt: null, responseMin: null, workMin: null, status: "Requested", onTime: null, cost: cost ?? vendor.callOut ?? null, rating: null, raisedBy, missionId, notes };
    this.#raised.unshift(wo);
    this.#raised.length = Math.min(this.#raised.length, 60);
    if (!this.writable) return { id: wo.id, status: "preview", url: null, detail: `Dynamics 365 is not connected: work order ${wo.id} for ${vendor.name} is kept in the app` };
    // In the audit log: the work order, its vendor and who raised it (a write that waits is the outbox's entry).
    const audit = (ok, detail) => auditLog.record({ category: "integration", action: ok ? "Raised a vendor work order in Dynamics 365" : "Could not raise a vendor work order in Dynamics 365", outcome: ok ? "success" : "failure", target: `${wo.id} · ${vendor.name}`, detail: [String(wo.title).slice(0, 200), `raised by ${raisedBy}`, detail].filter(Boolean).join(" · "), source: "vendor-directory", correlationId: missionId ?? undefined, data: { workOrder: wo.id, vendor: vendor.id, missionId, ticket, order } });
    try {
      const row = await this.#writeWorkOrder(wo);
      audit(true, null);
      return { id: wo.id, status: "done", url: this.workOrderUrl(row.qnbn_vendorworkorderid), d365Id: row.qnbn_vendorworkorderid, detail: `Work order ${wo.id} raised in Dynamics 365 for ${vendor.name}` };
    } catch (error) {
      if (!offline(error)) {
        audit(false, String(error.message).slice(0, 200));
        throw error;
      }
      // Dynamics 365 does not answer: the work order is raised here and written there as soon as it answers.
      outbox.hold("workorder", `Work order ${wo.id} for ${vendor.name}`, { wo });
      return { id: wo.id, status: "queued", url: null, detail: `Work order ${wo.id} raised for ${vendor.name}: Dynamics 365 is reconnecting, it is written there as soon as it answers` };
    }
  }

  /** Writes a work order to Dynamics 365 (with a new number when its number is taken there) and the vendor's last job. */
  async #writeWorkOrder(wo) {
    const dv = new Dataverse(config.dynamics.service);
    const currency = (await dv.get("transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'").catch(() => ({ value: [] }))).value?.[0];
    // The work order number is unique in Dynamics 365 (an alternate key): one it already holds gets a new number.
    let row = null;
    for (let attempt = 0; !row; attempt++) {
      try {
        row = await dv.post(`${WORK_ORDER.set}?$select=qnbn_vendorworkorderid`, { ...workOrderBody(wo), ...(currency ? { "transactioncurrencyid@odata.bind": `/transactioncurrencies(${currency.transactioncurrencyid})` } : {}) }, { Prefer: "return=representation" });
      } catch (error) {
        const duplicate = [409, 412].includes(error.status) || /already exists|duplicate/i.test(error.message);
        if (!duplicate || attempt >= 2) throw error;
        wo.id = newWorkOrderId(Date.now() + (attempt + 1) * 100);
      }
    }
    // The vendor's last job is the work order's day (its figures are refreshed with the next seed).
    await dv.patch(vendorRef(wo.vendor).slice(1), { qnbn_lastjobon: dohaDay(wo.requestedAt) }).catch(() => {});
    this.#cache.delete(this.vendor(wo.vendor)?.edition ?? this.edition);
    return row;
  }

  /** A work order's progress (accepted, en route, on site, completed or cancelled), in Dynamics 365 when it is kept there. */
  async updateWorkOrder(id, { status, notes = null, rating = null }) {
    const local = this.#raised.find((w) => w.id === id);
    if (local) Object.assign(local, { status, ...(notes ? { notes } : {}), ...(rating ? { rating } : {}), ...(status === "On site" ? { arrivedAt: Date.now() } : {}), ...(status === "Completed" ? { completedAt: Date.now() } : {}) });
    if (!this.writable) return { id, status: "preview" };
    const dv = new Dataverse(config.dynamics.service);
    const patch = { qnbn_workorderstatus: VENDOR_CHOICES.workOrderStatus[status]?.value, ...(notes ? { qnbn_notes: String(notes).slice(0, 2000) } : {}), ...(rating ? { qnbn_rating: Math.max(1, Math.min(5, Math.round(rating))) } : {}), ...(status === "On site" ? { qnbn_arrivedon: new Date().toISOString() } : {}), ...(status === "Completed" ? { qnbn_completedon: new Date().toISOString() } : {}) };
    try {
      await dv.patch(`${WORK_ORDER.set}(qnbn_name=${odataString(id)})`, patch);
    } catch (error) {
      if (!offline(error)) {
        auditLog.record({ category: "integration", action: "Could not update a vendor work order in Dynamics 365", outcome: "failure", target: id, detail: `${status} · ${String(error.message).slice(0, 200)}`, source: "vendor-directory" });
        throw error;
      }
      // After its work order, if that waits too: the outbox writes oldest first.
      outbox.hold("workorder-update", `Work order ${id}: ${status}`, { workOrder: id, patch });
      return { id, status: "queued" };
    }
    auditLog.record({ category: "integration", action: "Updated a vendor work order in Dynamics 365", target: id, detail: `now ${status}${rating ? ` · rated ${rating}` : ""}`, source: "vendor-directory" });
    return { id, status: "done" };
  }

  /** The figures a vendors page opens with: how many, by status, compliance due, open work orders and spend against caps. */
  summary(list) {
    const now = Date.now();
    const compliance = list.map((v) => complianceOf(v, now));
    return {
      vendors: list.length,
      byStatus: Object.fromEntries(["Preferred", "Approved", "Onboarding", "On hold", "Suspended"].map((s) => [s, list.filter((v) => v.status === s).length])),
      byRelationship: Object.fromEntries(["Partner", "Vendor", "Supplier"].map((r) => [r, list.filter((v) => v.relationship === r).length])),
      complianceDue: compliance.filter((c) => c.state !== "ok").length,
      openWorkOrders: list.reduce((s, v) => s + (v.openWorkOrders ?? v.performance?.openJobs ?? 0), 0),
      jobs90: list.reduce((s, v) => s + (v.performance?.jobs ?? 0), 0),
      spendYtd: list.reduce((s, v) => s + (v.performance?.spendYtd ?? 0), 0),
      cap: list.reduce((s, v) => s + (v.contract?.cap ?? 0), 0),
      avgRating: Math.round((list.filter((v) => v.performance?.rating).reduce((s, v) => s + v.performance.rating, 0) / Math.max(1, list.filter((v) => v.performance?.rating).length)) * 10) / 10,
    };
  }

  /** A vendor for the screens: the record with its compliance and how it opens in Dynamics 365. */
  view(v) {
    return { ...v, compliance: complianceOf(v), a2aConnected: Boolean(v.a2a) };
  }

  /** The vendors page: the list, the figures and where they come from (no links into Dynamics 365 while it is reconnecting). */
  async page({ force = false } = {}) {
    const r = await this.list({ force });
    const away = dynamicsHealth.blocked(this.url);
    return { edition: this.edition, source: r.source, error: r.error ?? null, reconnecting: away, waiting: away ? dynamicsHealth.waiting() : 0, readAt: new Date(r.at ?? Date.now()).toISOString(), categories: this.categories(), strategies: Object.entries(STRATEGIES).map(([key, s]) => ({ key, label: s.label })), summary: this.summary(r.list), vendors: r.list.map((v) => this.view(v)), links: away ? { list: null, workOrders: null } : { list: this.#listUrl(), workOrders: this.workOrderUrl() } };
  }

  #listUrl() {
    if (!this.url) return null;
    const app = this.#meta.value?.apps?.qnbn_NetworkOperations;
    const view = this.#meta.value?.vendorView;
    return `${this.url}/main.aspx?${app ? `appid=${app}&` : ""}pagetype=entitylist&etn=account${view ? `&viewid=${view}&viewType=1039` : ""}`;
  }
}

export const vendorDirectory = new VendorDirectory();
