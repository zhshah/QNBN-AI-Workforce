// QNBN's records kept live in Dynamics 365 Customer Service while the Telecommunications edition runs: a major incident on
// the twin becomes a parent case on QNBN's own account with one child case per client, tickets close with their repair
// time and service credits, new orders and their pending services appear and move through their stages. Rows are
// addressed by their QNBN IDs (alternate keys), so nothing depends on remembered GUIDs; writes run one at a time in the
// order things happened. Complaints and billing disputes are cases too (closed when resolved); invoices, planned works,
// central office access and damage claims are upserted on their QNBN IDs as they change. Each client account's figures
// (framework agreement and term, monthly charges, services, latest order, open tickets and complaints, balances,
// availability) are refreshed every six hours and shortly after one of its records changes. The spare parts (stores,
// parts, stock levels and stock movements, server/qnbn-d365-inventory.js) follow the stock as it moves. A catch-up writes
// the live major incidents and tickets a failed write missed. scripts/qnbn-d365.js creates the tables and loads the
// history.
import { EventEmitter } from "node:events";
import { auditLog } from "./audit-log.js";
import { config } from "./config.js";
import { Dataverse, odataString } from "./dataverse.js";
import { flavourOf, flavoured, linkEntity } from "./dataverse-only.js";
import { industry } from "./industry.js";
import { qnbn } from "./qnbn.js";
import { caseBody, caseRef, CHOICES, FIBRE, incidentCaseBody, ORDER, orderBody, serviceBody } from "./qnbn-d365-schema.js";
import { ACCESS, accessBody, AGREEMENT, CLAIM, claimBody, complaintCaseBody, disputeCaseBody, INVOICE, invoiceBody, resolutionSubject, REVIEW, WORKS, workBody } from "./qnbn-d365-commercial.js";
import { inventoryRows, MOVE, PART, STOCK, STORE } from "./qnbn-d365-inventory.js";
import { qnbnInventory } from "./qnbn-inventory.js";
import { msDeep } from "./qnbn-commercial.js";
import { CLIENTS } from "./qnbn-data.js";
import { accountKpiBody } from "./qnbn-d365-crm.js";
import { LEGACY_PREFIX, rebrandName } from "./rebrand.js";
import { dynamicsHealth, offline } from "./d365-health.js";

const at = (iso) => (iso ? Date.parse(iso) : null);
const MAX_LOG = 40;
const MIN = 60_000;
// The catch-up leaves a record this young to its own events (they may still be on the way).
const CATCH_UP_SETTLE_MS = 5 * MIN;
const APP_UNIQUE = "qnbn_NetworkOperations";

/**
 * What the sync missed for the console's own (live) major incidents and tickets, from each case's state in Dynamics 365
 * (`states`: statecode by QNBN number, 0 active, 1 resolved, 2 cancelled; absent when the case is not there): the missing
 * ones are created (a major incident before its tickets, which name it as their parent) and the ones the console has
 * resolved are closed. Each step is { kind: "incident" | "ticket", type: "opened" | "resolved", record }.
 */
export function catchUpPlan({ incidents = [], tickets = [] }, states, now = Date.now(), settleMs = CATCH_UP_SETTLE_MS) {
  const settled = (r) => now - Date.parse(r.openedAt) >= settleMs && !(r.restoredAt && now - Date.parse(r.restoredAt) < settleMs);
  const steps = [];
  for (const [kind, list] of [["incident", incidents], ["ticket", tickets]]) {
    for (const record of list.filter((r) => r.live && settled(r))) {
      const state = states.get(record.id);
      if (state === undefined) steps.push({ kind, type: "opened", record });
      if (record.status === "resolved" && state !== 1 && state !== 2) steps.push({ kind, type: "resolved", record });
    }
  }
  return steps;
}

/** A failed write in one line for the log: a refused privilege names the privilege (it comes last in a long message). */
export function syncReason(error) {
  const text = String(error?.message ?? error);
  const missing = text.match(/is missing (prv\w+) privilege/i);
  const entity = text.match(/for entity '(\w+)'/i)?.[1];
  if (missing) return `${text.split(" HTTP ")[0]} HTTP 403: the app's identity is missing the ${missing[1]} privilege${entity ? ` (${entity})` : ""}`;
  return text.slice(0, 300);
}

/** The table or column a write failed for because the environment does not have it (its edition's setup not run there), or null. */
export function missingTable(error) {
  const text = String(error?.message ?? error);
  return text.match(/Resource not found for the segment '(\w+)'/i)?.[1] ?? text.match(/Could not find a property named '(\w+)'/i)?.[1] ?? text.match(/entity with a name = '(\w+)'/i)?.[1] ?? null;
}
const duplicate = (error) => /already exists|duplicate key|matching key values/i.test(String(error?.message));
// Where QNBN's records are read: the live sync's environment, or D365_READ_URL on a copy without the sync, which reads
// Dynamics 365 (the CRM pages, their links, the AI's tools) but never writes there (start() needs the sync's own URL).
const readUrl = () => config.dynamics.service || process.env.D365_READ_URL?.trim().replace(/\/+$/, "") || "";
// The console's CRM tabs and the QNBN views in Dynamics 365 that list the same records (scripts/qnbn-d365.js makes them).
const LISTS = {
  clients: ["account", "QNBN · Clients"],
  services: [FIBRE.logical, "QNBN · Active fibre services"],
  orders: [ORDER.logical, "QNBN · Open service orders"],
  tickets: ["incident", "QNBN · Open trouble tickets"],
  incidents: ["incident", "QNBN · Major incidents"],
  complaints: ["incident", "QNBN · Open complaints"],
  billing: [INVOICE.logical, "QNBN · Overdue invoices"],
  agreements: [AGREEMENT.logical, "QNBN · Framework agreements"],
  works: [WORKS.logical, "QNBN · Upcoming planned works"],
  access: [ACCESS.logical, "QNBN · Central office access"],
  reviews: [REVIEW.logical, "QNBN · Service reviews"],
  claims: [CLAIM.logical, "QNBN · Damage claims"],
  inventory: [PART.logical, "QNBN · Spare parts"],
};
// A QNBN record by its own ID: [entity set, primary key, the column holding the QNBN ID, table, the tab that lists it].
const table = (t, tab) => [t.set, `${t.logical}id`, "qnbn_name", t.logical, tab];
const RECORDS = {
  client: ["accounts", "accountid", "qnbn_clientid", "account", "clients"],
  service: table(FIBRE, "services"),
  order: table(ORDER, "orders"),
  ticket: ["incidents", "incidentid", "qnbn_ticketnumber", "incident", "tickets"],
  incident: ["incidents", "incidentid", "qnbn_ticketnumber", "incident", "incidents"],
  complaint: ["incidents", "incidentid", "qnbn_ticketnumber", "incident", "complaints"],
  dispute: ["incidents", "incidentid", "qnbn_ticketnumber", "incident", "billing"],
  invoice: table(INVOICE, "billing"),
  agreement: table(AGREEMENT, "agreements"),
  work: table(WORKS, "works"),
  access: table(ACCESS, "access"),
  review: table(REVIEW, "reviews"),
  claim: table(CLAIM, "claims"),
  part: table(PART, "inventory"),
  store: table(STORE, "inventory"),
  stock: table(STOCK, "inventory"),
  movement: table(MOVE, "inventory"),
};
export const D365_KINDS = Object.keys(RECORDS);
const RECORD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{1,47}$/;

class QnbnDynamics extends EventEmitter {
  #cs = null;
  #queue = Promise.resolve();
  #currency = undefined;
  #stats = { writes: 0, errors: 0, lastError: null, lastErrorAt: null, lastAt: null, log: [] };

  get configured() {
    return Boolean(this.#cs);
  }

  /** Writing to Dynamics 365 now: it is configured and the Telecommunications edition is the active one. */
  get active() {
    return Boolean(this.#cs) && industry.active().id === "telecom";
  }

  view() {
    // `waiting`: the changes kept while Dynamics 365 does not answer, alike ones together, the latest first.
    const waiting = new Map();
    for (const { what, at } of this.#held) waiting.set(what, { what, at, count: (waiting.get(what)?.count ?? 0) + 1 });
    return { configured: this.configured, active: this.active, readOnly: !config.dynamics.service && Boolean(readUrl()), environment: config.dynamics.service || null, ...this.#stats, log: this.#stats.log.slice(0, 15), waiting: [...waiting.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 15), waitingCount: this.#held.length };
  }

  /** A link to a record in Dynamics 365 (the main form) by its table and GUID, for the views. */
  link(entity, id, env = "service") {
    const url = env === "sales" ? config.dynamics.sales : readUrl();
    return url && id ? `${url}/main.aspx?etn=${linkEntity(url, entity)}&pagetype=entityrecord&id=${id}` : null;
  }

  #app = { at: 0, value: null, loading: null };
  /** The QNBN Network Operations app and its QNBN views (an hour once the app is found; until then, again in five minutes). */
  async app() {
    if (!readUrl()) return null;
    const c = this.#app;
    if (c.at && Date.now() - c.at < (c.value?.id ? 60 * MIN : 5 * MIN)) return c.value;
    c.loading ??= (async () => {
      try {
        // An environment renamed while the edition had the Al Thuraya name still has it: its views count as QNBN's.
        const [apps, views] = await Promise.all([this.read(`appmodules?$select=appmoduleid,name&$filter=uniquename eq '${APP_UNIQUE}'`), this.read(`savedqueries?$select=savedqueryid,name&$filter=startswith(name,${odataString("QNBN · ")}) or startswith(name,${odataString(`${LEGACY_PREFIX} · `)})`)]);
        const app = apps?.value?.[0];
        c.value = { id: app?.appmoduleid ?? null, name: rebrandName(app?.name) ?? "QNBN Network Operations", views: Object.fromEntries((views?.value ?? []).map((v) => [rebrandName(v.name), v.savedqueryid])) };
      } catch {
        c.value = null;
      }
      c.at = Date.now();
      c.loading = null;
      return c.value;
    })();
    return c.loading;
  }

  /** The app's address and each CRM tab's list in Dynamics 365 (in the QNBN app with its QNBN view when they are known). */
  links(app = null) {
    const url = readUrl();
    if (!url) return { app: null, lists: {}, org: null, appName: null };
    const base = app?.id ? `${url}/main.aspx?appid=${app.id}&` : `${url}/main.aspx?`;
    const lists = Object.fromEntries(Object.entries(LISTS).map(([tab, [etn, view]]) => [tab, `${base}pagetype=entitylist&etn=${linkEntity(url, etn)}${app?.views?.[view] ? `&viewid=${app.views[view]}&viewType=1039` : ""}`]));
    return { app: app?.id ? `${url}/main.aspx?appid=${app.id}` : `${url}/main.aspx`, lists, org: { url, host: new URL(url).hostname }, appName: app?.name ?? "QNBN Network Operations" };
  }

  #guids = new Map();
  /** Where a QNBN record (by its QNBN ID) opens in Dynamics 365, or null when it is not there. */
  async recordUrl(kind, id) {
    const r = Object.hasOwn(RECORDS, kind) ? RECORDS[kind] : null;
    const url = readUrl();
    if (!r || !url || !RECORD_ID.test(String(id ?? ""))) return null;
    const key = `${kind}:${id}`;
    let guid = this.#guids.get(key);
    if (!guid) {
      const rows = await this.read(`${r[0]}?$select=${r[1]}&$filter=${r[2]} eq ${odataString(id)}&$top=1`);
      guid = rows?.value?.[0]?.[r[1]] ?? null;
      if (!guid) return null;
      this.#guids.set(key, guid);
      if (this.#guids.size > 800) this.#guids.delete(this.#guids.keys().next().value);
    }
    const app = await this.app();
    return `${url}/main.aspx?${app?.id ? `appid=${app.id}&` : ""}pagetype=entityrecord&etn=${linkEntity(url, r[3])}&id=${guid}`;
  }

  /** The CRM tab that lists a kind of record (where "open" lands when the record itself is not found). */
  listOf(kind) {
    return Object.hasOwn(RECORDS, kind) ? RECORDS[kind][4] : null;
  }

  /** Whether the assistant can read QNBN's records in Dynamics 365 here (Customer Service, and Sales for the pipeline). */
  get readable() {
    return Boolean(readUrl());
  }

  /** A read-only Web API query with the choices' labels, for the AI's tools: `path` is always built by the server. */
  read(path, { env = "service", timeoutMs = 12_000 } = {}) {
    const url = env === "sales" ? config.dynamics.sales : readUrl();
    if (!url) return Promise.reject(Object.assign(new Error(`Dynamics 365 ${env === "sales" ? "Sales" : "Customer Service"} is not connected`), { status: 503, expose: true }));
    this.#readers[env] ??= flavoured(new Dataverse(url));
    return this.#readers[env].request("GET", path, { headers: { Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' }, timeoutMs });
  }

  #readers = {};

  start() {
    if (this.#cs || !config.dynamics.service) return;
    this.#cs = flavoured(new Dataverse(config.dynamics.service));
    // With or without the Dynamics 365 apps (server/dataverse-only.js): found now, not at the first write.
    void flavourOf(config.dynamics.service, this.#cs.inner);
    qnbn.on("incident", (e) => this.#enqueue(`incident ${e.type}`, () => this.#incident(e)));
    qnbn.on("ticket", (e) => this.#enqueue(`ticket ${e.type}`, () => this.#ticket(e)));
    qnbn.on("order", (e) => this.#enqueue(`order ${e.type}`, () => this.#order(e)));
    qnbn.on("complaint", (e) => this.#enqueue(`complaint ${e.complaint?.id} ${e.type}`, () => this.#case("complaint", e.type, msDeep(e.complaint))));
    qnbn.on("dispute", (e) => this.#enqueue(`billing dispute ${e.dispute?.id} ${e.type}`, () => this.#case("dispute", e.type, msDeep(e.dispute))));
    qnbn.on("invoice", (e) => this.#enqueue(e.type === "run" ? `billing run ${e.period}` : `invoice ${e.invoice?.id} ${e.type}`, () => this.#invoice(e)));
    qnbn.on("work", (e) => this.#enqueue(`planned works ${e.work?.id} ${e.type}`, () => this.#upsert(WORKS, e.work.id, workBody(msDeep(e.work), Date.now()))));
    qnbn.on("access", (e) => this.#enqueue(`access ${e.access?.id} ${e.type}`, () => this.#upsert(ACCESS, e.access.id, accessBody(msDeep(e.access), Date.now()))));
    qnbn.on("claim", (e) => this.#enqueue(`damage claim ${e.claim?.id} ${e.type}`, async () => this.#upsert(CLAIM, e.claim.id, claimBody(msDeep(e.claim), Date.now(), await this.#qar()))));
    // The client's figures on its account follow its orders, tickets, complaints, disputes and invoices.
    qnbn.on("order", (e) => this.#touch(e.order?.client));
    qnbn.on("ticket", (e) => this.#touch(e.ticket?.client));
    qnbn.on("complaint", (e) => this.#touch(e.complaint?.client));
    qnbn.on("dispute", (e) => this.#touch(e.dispute?.client));
    qnbn.on("invoice", (e) => this.#touch(e.invoice?.client));
    const everyone = () => this.#enqueue("client figures (every client)", () => this.#refreshFigures(CLIENTS.map((c) => c.id)));
    setTimeout(everyone, 90_000).unref?.();
    setInterval(everyone, 6 * 60 * MIN).unref?.();
    // Whatever the sync missed (Dynamics 365 unreachable, a write refused) is written two minutes after the start, every
    // six hours, and ten minutes after a failed write.
    this.#scheduleCatchUp(2 * MIN);
    setInterval(() => this.#scheduleCatchUp(0), 6 * 60 * MIN).unref?.();
    // The spare parts: every row once a little after the start, then the rows a change touched.
    qnbnInventory.on("change", () => this.#inventoryChanged());
    setTimeout(() => this.#inventoryChanged(), 3 * MIN).unref?.();
  }

  // Paused until then when the spare parts tables are not in the environment (scripts/qnbn-d365.js --setup makes them).
  #inventoryOffUntil = 0;
  #inventoryTimer = null;
  // What each inventory row last held in Dynamics 365 (without its "updated on" time): unchanged rows are not written again.
  #inventorySent = new Map();
  /** A change to the stock: written five seconds after the last of a burst (a runbook reserves, issues and reorders at once). */
  #inventoryChanged() {
    if (!this.active || Date.now() < this.#inventoryOffUntil) return;
    clearTimeout(this.#inventoryTimer);
    this.#inventoryTimer = setTimeout(() => this.#enqueue("spare parts", () => this.#inventory()), 5000);
    this.#inventoryTimer.unref?.();
  }

  async #inventory() {
    if (Date.now() < this.#inventoryOffUntil) return "paused: the spare parts tables are not in this environment yet";
    const currency = await this.#qar();
    let written = 0;
    for (const { table: t, name, body } of inventoryRows(qnbnInventory.snapshot(), { now: Date.now(), currency })) {
      const key = `${t.logical}|${name}`;
      const { qnbn_stockupdatedon: _when, ...content } = body;
      const same = JSON.stringify(content);
      if (this.#inventorySent.get(key) === same) continue;
      try {
        await this.#upsert(t, name, body);
      } catch (error) {
        // The tables are not there yet: ask again in an hour. Anything else is tried again in ten minutes, in case no other
        // change comes along.
        const missing = error.status === 404 && /resource not found for the segment/i.test(error.message);
        if (missing) this.#inventoryOffUntil = Date.now() + 60 * MIN;
        setTimeout(() => this.#inventoryChanged(), (missing ? 61 : 10) * MIN).unref?.();
        throw error;
      }
      this.#inventorySent.set(key, same);
      written++;
    }
    return written ? `${written} spare parts row${written === 1 ? "" : "s"}` : "spare parts unchanged";
  }

  #catchUpTimer = null;
  #scheduleCatchUp(ms) {
    if (this.#catchUpTimer) return;
    this.#catchUpTimer = setTimeout(() => {
      this.#catchUpTimer = null;
      this.#enqueue("catch-up (cases the sync missed)", () => this.#catchUp());
    }, ms);
    this.#catchUpTimer.unref?.();
  }

  /** The live major incidents and tickets missing in Dynamics 365, or still active there once resolved (see catchUpPlan). */
  async #catchUp() {
    const live = { incidents: qnbn.incidents().filter((i) => i.live), tickets: qnbn.tickets({ limit: 100_000 }).items.filter((t) => t.live) };
    const ids = [...live.incidents, ...live.tickets].map((r) => r.id);
    const states = new Map();
    for (let i = 0; i < ids.length; i += 40) {
      const rows = await this.#cs.get(`incidents?$select=qnbn_ticketnumber,statecode&$filter=${ids.slice(i, i + 40).map((id) => `qnbn_ticketnumber eq ${odataString(id)}`).join(" or ")}`);
      for (const r of rows.value ?? []) states.set(r.qnbn_ticketnumber, r.statecode);
    }
    const steps = catchUpPlan(live, states);
    let failed = null;
    let failures = 0;
    for (const s of steps) {
      try {
        await (s.kind === "incident" ? this.#incident({ type: s.type, incident: s.record }) : this.#ticket({ type: s.type, ticket: s.record }));
      } catch (error) {
        failures++;
        failed ??= `${s.record.id}: ${syncReason(error)}`;
      }
    }
    const created = steps.filter((s) => s.type === "opened").length;
    const summary = steps.length ? `${created} created, ${steps.length - created} closed of ${ids.length} live cases` : `all ${ids.length} live cases in step`;
    if (failures) throw new Error(`${summary}; ${failures} failed, first ${failed}`);
    if (steps.length) console.log(`[qnbn-d365] catch-up: ${summary}`);
    return summary;
  }

  #figuresOff = false;
  #pending = new Set();
  #flush = null;
  /** A client's figures, refreshed 20 seconds after its last change (several changes make one write). */
  #touch(id) {
    if (!id || !this.active || this.#figuresOff) return;
    this.#pending.add(id);
    this.#flush ??= setTimeout(() => {
      const ids = [...this.#pending];
      this.#pending.clear();
      this.#flush = null;
      this.#enqueue(`client figures ${ids.length === 1 ? ids[0] : `(${ids.length} clients)`}`, () => this.#refreshFigures(ids));
    }, 20_000);
    this.#flush.unref?.();
  }

  /** The accounts' figures from the live records (only existing accounts: If-Match keeps the key from creating one). */
  async #refreshFigures(ids) {
    if (this.#figuresOff) return "off: the client figure columns are not in this environment";
    const currency = await this.#qar();
    let n = 0;
    for (const id of ids) {
      const f = qnbn.crmFigures(id);
      if (!f) continue;
      try {
        await this.#cs.patch(`accounts(qnbn_clientid=${odataString(id)})`, { ...accountKpiBody(f), ...currency }, { "If-Match": "*" });
        n++;
      } catch (error) {
        // Before scripts/qnbn-d365.js --setup has added the columns, stop asking (until the app restarts).
        if (/property named|qnbn_kpisupdatedon/i.test(error.message)) {
          this.#figuresOff = true;
          throw error;
        }
        if (error.status !== 404 && error.status !== 412) throw error;
      }
    }
    return `${n} client account${n === 1 ? "" : "s"}`;
  }

  #enqueue(what, work) {
    if (!this.active) return;
    this.#queue = this.#queue
      .then(work)
      .then((detail) => this.#note(what, true, detail))
      .catch((error) => {
        // Dynamics 365 does not answer: the change waits and is written when it answers again (server/d365-health.js logs
        // that once for the environment, not once per change).
        if (offline(error)) return this.#hold(what, work);
        const reason = syncReason(error);
        Object.assign(this.#stats, { errors: this.#stats.errors + 1, lastError: reason, lastErrorAt: new Date().toISOString() });
        this.#note(what, false, reason.slice(0, 160));
        // A table or column this environment does not have (its edition's setup not run there) is logged once.
        const missing = missingTable(error);
        if (!missing || !this.#missing.has(missing)) console.error(`[qnbn-d365] ${what}:`, reason);
        if (missing) this.#missing.add(missing);
        if (!what.startsWith("catch-up")) this.#scheduleCatchUp(10 * MIN);
      });
  }

  #missing = new Set();
  // Changes Dynamics 365 did not answer for, oldest first: written again as soon as it answers.
  #held = [];
  #waitingForAnswer = false;
  #hold(what, work) {
    // The catch-up runs again when Dynamics 365 answers; a refresh of everything waits once (it writes what is current).
    if (what.startsWith("catch-up")) return;
    if (what === "client figures (every client)" || what === "spare parts") this.#held = this.#held.filter((h) => h.what !== what);
    this.#held.push({ what, work, at: new Date().toISOString() });
    if (this.#held.length > 2000) this.#held.splice(0, this.#held.length - 2000);
    if (!this.#waitingForAnswer) {
      this.#waitingForAnswer = true;
      dynamicsHealth.track("qnbn", () => this.#held.length);
      dynamicsHealth.on("up", (key) => key === dynamicsHealth.key(config.dynamics.service) && this.#release());
    }
    this.emit("change");
  }

  /** Dynamics 365 answers again: the changes that waited are written in the order they happened, then the catch-up. */
  #release() {
    const held = this.#held.splice(0);
    if (!held.length) return;
    for (const { what, work } of held) this.#enqueue(what, work);
    this.#scheduleCatchUp(0);
    this.emit("change");
  }

  #note(what, ok, detail) {
    if (ok) Object.assign(this.#stats, { writes: this.#stats.writes + 1, lastAt: new Date().toISOString() });
    this.#stats.log.unshift({ at: new Date().toISOString(), what, ok, detail: detail ?? null });
    this.#stats.log.length = Math.min(this.#stats.log.length, MAX_LOG);
    auditLog.record({ category: "integration", action: ok ? `Wrote to Dynamics 365: ${what}` : `Dynamics 365 refused a change: ${what}`, outcome: ok ? "success" : "failure", actor: { kind: "system", name: "Dynamics 365 sync" }, target: "Dynamics 365 Customer Service", detail: typeof detail === "string" ? detail.slice(0, 400) : null, source: "qnbn-dynamics" });
    this.emit("change");
  }

  async #qar() {
    if (this.#currency !== undefined) return this.#currency;
    const row = (await this.#cs.get("transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'")).value[0];
    this.#currency = row ? { "transactioncurrencyid@odata.bind": `/transactioncurrencies(${row.transactioncurrencyid})` } : {};
    return this.#currency;
  }

  async #close(ticket, subject, when) {
    await this.#cs.post("CloseIncident", { Status: 5, IncidentResolution: { subject: String(subject).slice(0, 200), actualend: when, "incidentid@odata.bind": caseRef(ticket) } }).catch((error) => {
      if (!/already|closed|resolved|state/i.test(error.message)) throw error;
    });
  }

  async #incident({ type, incident }) {
    const currency = await this.#qar();
    const i = { ...incident, openedAt: at(incident.openedAt), restoredAt: at(incident.restoredAt) };
    if (type === "opened") {
      // Created as it opens. Back-dating (overriddencreatedon) needs a data-import privilege the app's identity does not
      // hold: only the seed script, run by an administrator, back-dates the history. Already there (the catch-up wrote it
      // first): nothing to do.
      const made = await this.#cs.post("incidents", incidentCaseBody(i, currency)).then(
        () => true,
        (error) => {
          if (duplicate(error)) return false;
          throw error;
        },
      );
      return `parent case ${incident.id}${made ? "" : " (already there)"}`;
    }
    if (type === "resolved") {
      await this.#cs.patch(caseRef(incident.id).slice(1), { qnbn_restoredon: incident.restoredAt, qnbn_frthours: incident.durationH, qnbn_servicecredit: incident.creditsQar ?? 0 });
      await this.#close(incident.id, "Major incident restored: fibre spliced and tested; RFO to every client", incident.restoredAt);
      return `closed ${incident.id}`;
    }
    return null;
  }

  async #ticket({ type, ticket }) {
    const currency = await this.#qar();
    const t = { ...ticket, openedAt: at(ticket.openedAt), frtDueAt: at(ticket.frtDueAt), restoredAt: at(ticket.restoredAt) };
    if (type === "opened") {
      const parent = ticket.incident ? { "parentcaseid@odata.bind": caseRef(ticket.incident) } : {};
      const made = await this.#cs.post("incidents", { ...caseBody(t, currency), ...parent }).then(
        () => true,
        (error) => {
          if (duplicate(error)) return false;
          throw error;
        },
      );
      return `case ${ticket.id}${made ? "" : " (already there)"}`;
    }
    if (type === "resolved") {
      const row = caseBody(t, currency);
      await this.#cs.patch(caseRef(ticket.id).slice(1), { qnbn_restoredon: row.qnbn_restoredon, qnbn_frthours: row.qnbn_frthours, qnbn_breach: row.qnbn_breach, qnbn_servicecredit: row.qnbn_servicecredit });
      await this.#close(ticket.id, `Restored: ${ticket.resolution ?? "repaired and tested"}`, ticket.restoredAt ?? new Date().toISOString());
      return `closed ${ticket.id}`;
    }
    return null;
  }

  /** A row on a QNBN table by its QNBN ID: created when it is not there yet (an upsert on the alternate key). */
  async #upsert(t, id, body) {
    await this.#cs.patch(`${t.set}(qnbn_name='${String(id).replace(/'/g, "''")}')`, body);
    return `${t.display} ${id}`;
  }

  /** A complaint or billing dispute as a case: created when it arrives, updated as it moves, closed when it is resolved. */
  async #case(kind, type, record) {
    const currency = await this.#qar();
    const now = Date.now();
    const body = kind === "complaint" ? complaintCaseBody(record, now, currency) : disputeCaseBody(record, now, currency);
    if (type === "opened" || type === "notified") {
      await this.#cs.post("incidents", body);
      return `case ${record.id}`;
    }
    // A reopened complaint: its resolved case is made active again first (a resolved case takes no changes).
    if (type === "reopened") await this.#cs.patch(caseRef(record.id).slice(1), { statecode: 0, statuscode: 1 });
    // A case already resolved in Dynamics 365 cannot change; anything else is created if missing (upsert on the QNBN ID).
    await this.#cs.patch(caseRef(record.id).slice(1), body).catch((error) => {
      if (!/resolved|closed|state|cancel/i.test(error.message)) throw error;
    });
    const done = kind === "complaint" ? ["resolved", "closed"].includes(type) : type === "resolved";
    if (done) await this.#close(record.id, resolutionSubject(kind, record), new Date(record.resolvedAt ?? now).toISOString());
    return `${record.id} ${type}`;
  }

  async #invoice({ type, invoice, period }) {
    const currency = await this.#qar();
    const now = Date.now();
    if (type === "run") {
      const list = qnbn.invoices({ period, limit: 300 }).items;
      for (const i of list) await this.#upsert(INVOICE, i.id, invoiceBody(msDeep(qnbn.invoice(i.id)), now, currency));
      return `${list.length} invoices for ${period}`;
    }
    return this.#upsert(INVOICE, invoice.id, invoiceBody(msDeep(qnbn.invoice(invoice.id)), now, currency));
  }

  async #order({ type, order }) {
    const currency = await this.#qar();
    const o = { ...order, orderedAt: at(order.orderedAt), committedAt: at(order.committedAt), rfsAt: at(order.rfsAt) };
    if (type === "opened") {
      const s = order.service ? qnbn.service(order.service) : null;
      if (s) await this.#cs.patch(`${FIBRE.set}(qnbn_name='${s.id.replace(/'/g, "''")}')`, serviceBody({ ...s, activatedOn: at(s.activatedOn), ceasedOn: null }, currency));
      await this.#cs.patch(`${ORDER.set}(qnbn_name='${order.id.replace(/'/g, "''")}')`, orderBody(o, currency));
      return `order ${order.id}`;
    }
    await this.#cs.patch(`${ORDER.set}(qnbn_name='${order.id.replace(/'/g, "''")}')`, orderBody(o, currency));
    if (type === "completed" && order.service) await this.#cs.patch(`${FIBRE.set}(qnbn_name='${order.service.replace(/'/g, "''")}')`, { qnbn_status: CHOICES.serviceStatus.Active.value, qnbn_activatedon: String(order.rfsAt ?? new Date().toISOString()).slice(0, 10) });
    return `order ${order.id} ${order.stage}`;
  }
}

export const qnbnDynamics = new QnbnDynamics();
