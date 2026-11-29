// Admin › Integrations, step by step, for Dynamics 365 and Microsoft Fabric: ask the customer's administrator (a request
// to copy or email: a dedicated non-production environment, the app's identity and roles, what the app uses there),
// connect (server/integration-settings.js), for Dynamics 365 choose the modules the organisation runs (Customer Service,
// Sales, Contact Center, Field Service, Customer Insights, Project Operations, the finance and operations apps, Business
// Central: server/integration-modules.js), each with its own test, readiness and request, check readiness (what the
// environment has of what the app needs), prepare it (the app adds what is missing: never in production), and add data
// sources for the Designer (a Dynamics 365 view by its link or a table of any module that is on, a finance and operations
// data entity, a Business Central API entity, a Fabric KQL query or table). Readiness and preparations are kept in memory
// (a restart forgets them, and a check reads them again); the data sources are the designer store's (Azure SQL).
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { config, integrationValues } from "./config.js";
import { DataverseError } from "./dataverse.js";
import { designer } from "./designer.js";
import { FabricClient, kqlErrorText } from "./fabric.js";
import { industry } from "./industry.js";
import { checkDataverse, checkDataverseModule, environmentOf, prepareSteps, readDataverse, setupClient } from "./integration-dataverse.js";
import { businessCentralClient, businessCentralSets, checkBusinessCentral, checkOperations, erpAdvice, ErpError, operationsClient, operationsColumns, operationsEntities, operationsEntity, operationsKind, testBusinessCentral, testOperations, words } from "./integration-erp.js";
import { checkFabric, fabricSteps, readFabric } from "./integration-fabric.js";
import { HOMES, MODULE, MODULES, checkModuleInput, moduleOf, moduleRequest as requestForModule, modulesSection, moduleState, moduleView, ROLE_MODULES } from "./integration-modules.js";
import { APP_ROLE, dataversePlan, dynamicsRequest, fabricPlan, fabricRequest, ROLE_LABEL } from "./integration-requirements.js";
import { connectionAdvice, integrationSettings } from "./integration-settings.js";
import { cleanInput, dynamicsColumns, dynamicsTables, newSourceKey, parseViewLink, READ_ROWS, resolveBusinessCentral, resolveDynamics, resolveFabric, resolveOperations, SOURCE_SYSTEMS, SYSTEMS_OF } from "./integration-sources.js";
import { editionOf } from "./vendors.js";

const KINDS = ["dynamics", "fabric"];
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Longer mailto: links are cut off by some mail apps: the email then says the full request is on the clipboard.
const MAILTO_MAX = 2000;
const TABLES_TTL_MS = 5 * 60_000;
// The finance and operations entity list and Business Central's metadata are large: read again after half an hour.
const ERP_TTL_MS = 30 * 60_000;
const ERP_HOME = { operations: "operations", businesscentral: "businesscentral" };
const bad = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const clip = (value, max) => String(value ?? "").slice(0, max);
const line = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const hostOf = (url) => String(url ?? "").replace(/^https:\/\//, "").replace(/\/.*$/, "");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sentence = (list) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

class IntegrationSetup extends EventEmitter {
  // How the setup reaches each system (the tests replace them).
  clients = {
    dynamics: (url) => setupClient(url),
    operations: (url) => operationsClient(url),
    businesscentral: (home) => businessCentralClient(home),
    fabric: (queryUri, database) => new FabricClient({ queryUri, database }),
  };
  // How a preparation waits for an alternate key's index (the tests make it instant).
  wait = sleep;
  #checks = new Map();
  #jobs = new Map();
  #runs = new Map();
  #tables = new Map();
  #moduleChecks = new Map();
  #erp = new Map();

  #identity() {
    const id = integrationSettings.identity();
    return { ...id, clientId: GUID.test(id.clientId ?? "") ? id.clientId : null };
  }

  /** A failure in the customer's system, said with what to do about it (502); the setup's own refusals pass as they are. */
  #upstream(kind, error) {
    const theirs = error instanceof DataverseError || error instanceof ErpError || error.httpStatus || !error.status;
    if (!theirs) return error;
    const advice = ERP_HOME[kind] ? erpAdvice(ERP_HOME[kind], error, this.#identity()) : connectionAdvice(kind, error, this.#identity());
    return bad(`${SOURCE_SYSTEMS[kind]}: ${clip(kind === "fabric" && error.body ? kqlErrorText(error) : (error.message ?? error), 300)}${advice ? ` · ${advice}` : ""}`, 502);
  }

  /**
   * Where each system's setup works, from the connection saved in step 2 (else the running one): the Dynamics 365
   * environments (one per address, with the roles it serves; an app switched off in Modules leaves its role out) or the
   * Eventhouse's KQL databases. `running`: the app runs with it now (a saved one runs once applied; until then the
   * Designer can't read its data sources).
   */
  targets(kind) {
    if (kind === "dynamics") {
      const values = integrationSettings.current("dynamics");
      const running = integrationValues("dynamics");
      const byUrl = new Map();
      for (const role of Object.keys(ROLE_LABEL)) {
        const url = values[role];
        if (!url || !moduleState.switched(ROLE_MODULES[role])) continue;
        const ref = url.toLowerCase();
        if (byUrl.has(ref)) byUrl.get(ref).roles.push(role);
        else byUrl.set(ref, { id: role, url, ref, roles: [role] });
      }
      return [...byUrl.values()].map((t) => ({ ...t, host: hostOf(t.url), label: t.roles.map((r) => ROLE_LABEL[r]).join(" and "), running: Object.keys(ROLE_LABEL).some((r) => running[r].toLowerCase() === t.ref) }));
    }
    if (kind !== "fabric") throw bad("Unknown integration", 404);
    const values = integrationSettings.current("fabric");
    const running = integrationValues("fabric");
    const out = [];
    for (const id of values.queryUri ? ["database", "databaseTelecom"] : []) {
      const database = values[id];
      if (!database || out.some((t) => t.database.toLowerCase() === database.toLowerCase())) continue;
      const live = running.queryUri.toLowerCase() === values.queryUri.toLowerCase() && [running.database, running.databaseTelecom].some((d) => d.toLowerCase() === database.toLowerCase());
      out.push({ id, queryUri: values.queryUri, database, ref: `${values.queryUri}|${database}`.toLowerCase(), host: hostOf(values.queryUri), label: id === "database" ? "The app's database" : "The Telecommunications edition's database", running: live });
    }
    return out;
  }

  #target(kind, id) {
    if (!KINDS.includes(kind)) throw bad("Unknown integration", 404);
    const all = this.targets(kind);
    const target = id ? all.find((t) => t.id === id) : all[0];
    if (!target) throw bad(kind === "dynamics" ? "No such environment: enter its URL in step 2 (Connect) and save it" : "No such KQL database: enter the Eventhouse and its database in step 2 (Connect) and save them", 404);
    return target;
  }

  /**
   * The Dynamics 365 environments data sources can read tables from: step 2's, and those of the read-only Dataverse
   * modules switched on (Field Service, Customer Insights, Project Operations), one per address with what lives there.
   */
  sourceTargets() {
    const list = this.targets("dynamics").map((t) => ({ ...t, modules: [] }));
    for (const m of MODULES.filter((x) => x.home === "dataverse" && !x.role && moduleState.switched(x.id))) {
      const url = moduleState.dataverseUrl(m.id);
      if (!url) continue;
      const ref = url.toLowerCase();
      const at = list.find((t) => t.ref === ref);
      if (at) at.modules.push(m.id);
      else list.push({ id: m.id, url, ref, roles: [], modules: [m.id], host: hostOf(url), running: moduleState.on(m.id) });
    }
    return list.map((t) => ({ ...t, label: sentence([...t.roles.map((r) => ROLE_LABEL[r]), ...t.modules.map((id) => MODULE[id].name)]) }));
  }

  #sourceTarget(id) {
    const all = this.sourceTargets();
    const target = id ? all.find((t) => t.id === id) : all[0];
    if (!target) throw bad("No such environment: enter it in step 2 (Connect), or switch on the module that lives there (Modules)", 404);
    return target;
  }

  /** Every step's state for the console. */
  view() {
    const edition = industry.active();
    const side = (kind) => ({
      targets: this.targets(kind).map((t) => ({ ...t, check: this.#checks.get(`${kind} ${t.ref}`) ?? null, nonProduction: integrationSettings.nonProduction(kind, t.ref) })),
      job: this.#jobs.get(kind) ?? null,
      sources: designer.dataSources().filter((s) => SYSTEMS_OF[kind].includes(s.system)).length,
    });
    const dynamics = side("dynamics");
    const on = MODULES.filter((m) => moduleState.switched(m.id) && moduleState.placed(m.id));
    dynamics.sourceTargets = this.sourceTargets();
    // What the data sources step can add from: the finance and operations apps and Business Central once one of them is on.
    dynamics.erp = { operations: on.some((m) => m.home === "operations"), businesscentral: on.some((m) => m.home === "businesscentral") };
    dynamics.modules = { on: on.length, total: MODULES.length, ids: MODULES.filter((m) => moduleState.switched(m.id)).map((m) => m.id), restart: MODULES.filter((m) => m.role && moduleState.switched(m.id) !== moduleState.on(m.id) && (moduleState.placed(m.id) || !moduleState.switched(m.id))).length };
    return { identity: this.#identity(), edition: { id: edition.id, name: edition.name }, readRows: READ_ROWS, sourcesKeptIn: designer.configured ? "Azure SQL" : "the app's local copy (Azure SQL is not set up)", dynamics, fabric: side("fabric") };
  }

  // ---------- 1. ask the administrator ----------
  #mail(mail) {
    const link = (body) => `mailto:?subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(body)}`;
    const full = link(mail.text);
    const complete = full.length <= MAILTO_MAX;
    return { ...mail, mailto: complete ? full : link(`${mail.text.split("\n\n").slice(0, 2).join("\n\n")}\n\n(The full request is on the clipboard: paste it here.)`), complete };
  }

  /** The request to the customer's administrator: { subject, text, mailto, complete } (complete: the email has it all). */
  request(kind) {
    const identity = this.#identity();
    const edition = industry.active();
    const telecom = editionOf(edition.id) === "telecom";
    const organisation = config.hotel.name;
    let mail;
    if (kind === "dynamics") {
      const configured = this.targets("dynamics").flatMap((t) => t.roles);
      const wanted = ["service", "sales", ...(!telecom && configured.includes("contactCenter") ? ["contactCenter"] : [])];
      const roles = wanted.filter((r) => moduleState.switched(ROLE_MODULES[r]));
      const more = modulesSection(MODULES.filter((m) => !m.role && moduleState.switched(m.id)), { identity });
      mail = dynamicsRequest({ identity, editionName: edition.name, organisation, plan: dataversePlan({ edition: edition.id, roles: roles.length ? roles : wanted }), more });
    } else if (kind === "fabric") {
      const values = integrationSettings.current("fabric");
      const databases = [{ name: values.database || "WorkforceOps", plan: fabricPlan("database") }, ...(telecom || values.databaseTelecom ? [{ name: values.databaseTelecom || "NetworkOps", plan: fabricPlan("databaseTelecom") }] : [])];
      mail = fabricRequest({ identity, editionName: edition.name, organisation, databases });
    } else throw bad("Unknown integration", 404);
    return this.#mail(mail);
  }

  // ---------- the Dynamics 365 modules ----------
  /** Every module with its switch, place, state, last readiness and the lists read from it, and where each home is. */
  modules() {
    const edition = industry.active();
    const family = editionOf(edition.id);
    const saved = moduleState.saved();
    const running = integrationValues("dynamics");
    const sources = designer.dataSources();
    const operations = moduleState.operations();
    return {
      identity: this.#identity(),
      edition: { id: edition.id, name: edition.name },
      homes: {
        dataverse: { ...HOMES.dataverse, serviceUrl: moduleState.serviceUrl(), environments: this.targets("dynamics").map(({ id, url, host, label }) => ({ id, url, host, label })) },
        operations: { ...HOMES.operations, ...operations, host: hostOf(operations.url), kind: operations.url ? operationsKind(operations.url) : null, savedAt: saved.operations?.savedAt ?? null, savedBy: saved.operations?.savedBy ?? null },
        businesscentral: { ...HOMES.businesscentral, ...moduleState.businessCentral(), defaultTenant: config.tenantId ?? null },
      },
      modules: MODULES.map((m) => ({ ...moduleView(m, { family, savedModules: saved, running }), check: this.#moduleChecks.get(m.id) ?? null, sources: sources.filter((s) => moduleState.sourceModule(s) === m.id).map((s) => s.name) })),
    };
  }

  /**
   * Switches a module on or off and keeps where it lives. The read-only modules follow at once; the apps the app writes
   * to from the next start (Apply). The finance and operations environment the four apps share is saveHome's.
   */
  async saveModule(id, input, identity) {
    const saved = moduleState.saved();
    const { module } = checkModuleInput(id, { ...(input ?? {}), url: MODULE[id]?.home === "operations" ? undefined : input?.url, company: MODULE[id]?.home === "operations" ? undefined : input?.company }, { saved });
    const now = new Date().toISOString();
    await integrationSettings.saveModules({ ...saved, [id]: { ...module, savedAt: now, savedBy: identity?.name ?? null } });
    this.#moduleChecks.delete(id);
    this.#erp.clear();
    return this.modules();
  }

  /** Where the finance and operations apps live: one environment (and legal entity) for Finance, SCM, Commerce and HR. */
  async saveHome(home, input, identity) {
    if (home !== "operations") throw bad("Unknown place", 404);
    const saved = moduleState.saved();
    const { operations } = checkModuleInput("finance", { url: input?.url ?? "", company: input?.company ?? "", enabled: false }, { saved });
    await integrationSettings.saveModules({ ...saved, operations: { ...operations, savedAt: new Date().toISOString(), savedBy: identity?.name ?? null } });
    for (const m of MODULES) if (m.home === "operations") this.#moduleChecks.delete(m.id);
    this.#erp.clear();
    return this.modules();
  }

  /**
   * Tries a module's place with the app's identity, from what the form holds (nothing is saved): the environment knows
   * the app, and what kind it is (Dataverse's type, Business Central's; a finance and operations address may say), with
   * the legal entities or companies it can read. { ok, target, detail, … } or { ok: false, error, advice }.
   */
  async testModule(id, input = {}) {
    const m = MODULE[id];
    if (!m) throw bad("Unknown module", 404);
    const identity = this.#identity();
    const { module, operations } = checkModuleInput(id, { ...input, enabled: false }, { saved: moduleState.saved() });
    const started = Date.now();
    let target = null;
    try {
      if (m.home === "dataverse") {
        const url = m.role ? moduleState.dataverseUrl(id) : module.url || moduleState.serviceUrl();
        if (!url) throw bad(m.role ? "No environment for it in step 2 (Connect)" : "No environment to test: enter its URL, or the Customer Service environment in step 2 (Connect)");
        target = hostOf(url);
        const dv = this.clients.dynamics(url);
        const who = await dv.get("WhoAmI");
        const environment = await environmentOf(dv);
        return { ok: true, target, ms: Date.now() - started, environment, detail: `The environment knows the app (its application user ${who.UserId}) · ${environment.label}` };
      }
      if (m.home === "operations") {
        if (!operations.url) throw bad("Enter the finance and operations environment's URL");
        target = hostOf(operations.url);
        return { ...(await testOperations(this.clients.operations(operations.url), { url: operations.url })), target, ms: Date.now() - started };
      }
      const home = { tenant: module.tenant || config.tenantId || "", environment: module.environment };
      if (!home.tenant || !home.environment) throw bad("Enter the Business Central tenant and environment");
      target = `${home.environment} (${home.tenant})`;
      return { ...(await testBusinessCentral(this.clients.businesscentral(home), home)), target, ms: Date.now() - started };
    } catch (error) {
      // The setup's own refusals (what is missing from the form) are said as they are.
      if (error.status && !error.httpStatus && !(error instanceof DataverseError)) throw error;
      const advice = m.home === "dataverse" ? connectionAdvice("dynamics", error, identity) : erpAdvice(m.home, error, identity);
      return { ok: false, target, ms: Date.now() - started, error: clip(error.message ?? error, 300), advice };
    }
  }

  /** A module's readiness where it is saved to live: its key tables or entities there, and whether the app reads them. */
  async checkModule(id) {
    const m = MODULE[id];
    if (!m) throw bad("Unknown module", 404);
    if (!moduleState.placed(id)) throw bad(m.home === "dataverse" ? (m.role ? "Enter its environment in step 2 (Connect) first" : "Save its environment first, or the Customer Service environment in step 2 (Connect)") : m.home === "operations" ? "Save the finance and operations environment first" : "Save the Business Central environment first", 409);
    const identity = this.#identity();
    const started = Date.now();
    let where;
    let result;
    try {
      if (m.home === "dataverse") {
        const url = moduleState.dataverseUrl(id);
        where = hostOf(url);
        result = await checkDataverseModule(this.clients.dynamics(url), m);
      } else if (m.home === "operations") {
        const home = moduleState.operations();
        where = `${hostOf(home.url)}${home.company ? ` · ${home.company.toUpperCase()}` : ""}`;
        result = await checkOperations(this.clients.operations(home.url), m, home);
      } else {
        const home = moduleState.businessCentral();
        where = `${home.environment}${home.companyName ? ` · ${home.companyName}` : ""}`;
        result = await checkBusinessCentral(this.clients.businesscentral(home), m, home);
      }
    } catch (error) {
      result = { ok: false, error: clip(error.message ?? error, 400), advice: m.home === "dataverse" ? connectionAdvice("dynamics", error, identity) : erpAdvice(m.home, error, identity) };
    }
    const check = { ...result, module: id, where, checkedAt: new Date().toISOString(), ms: Date.now() - started };
    this.#moduleChecks.set(id, check);
    return check;
  }

  /** The request to the customer's administrator for one module. */
  moduleRequest(id) {
    const m = MODULE[id];
    if (!m) throw bad("Unknown module", 404);
    const edition = industry.active();
    const where = m.home === "dataverse" ? { url: moduleState.dataverseUrl(id) } : m.home === "operations" ? moduleState.operations() : moduleState.businessCentral();
    return this.#mail(requestForModule(m, { identity: this.#identity(), organisation: config.hotel.name, editionName: edition.name, family: editionOf(edition.id), where }));
  }

  // ---------- 3. readiness ----------
  /** What a target has of what the app needs, read now: { ok, items, summary, … } or { ok: false, error, advice }. */
  async check(kind, id) {
    const target = this.#target(kind, id);
    const identity = this.#identity();
    const started = Date.now();
    let result;
    try {
      if (kind === "dynamics") {
        const { plan, snapshot } = await readDataverse(this.clients.dynamics(target.url), { edition: industry.active().id, roles: target.roles, clientId: identity.clientId, appRole: APP_ROLE });
        result = { ok: true, flavour: plan.flavour, environment: snapshot.environment, ...checkDataverse(plan, snapshot) };
      } else {
        const plan = fabricPlan(target.id);
        const readiness = checkFabric(plan, await readFabric(this.clients.fabric(target.queryUri, target.database)));
        result = { ok: true, ...readiness, commands: fabricSteps(plan, readiness.items, target.database).map((s) => s.csl).join("\n\n") };
      }
    } catch (error) {
      result = { ok: false, error: clip(kind === "fabric" && error.body ? kqlErrorText(error) : (error.message ?? error), 400), advice: connectionAdvice(kind, error, identity) };
    }
    const check = { ...result, target: target.id, ref: target.ref, checkedAt: new Date().toISOString(), ms: Date.now() - started };
    this.#checks.set(`${kind} ${target.ref}`, check);
    return check;
  }

  // ---------- 4. prepare ----------
  /** An administrator's word that a target holds no production data (refused where Dataverse says it is production). */
  async confirmNonProduction(kind, id, identity) {
    const target = this.#target(kind, id);
    if (kind === "dynamics") {
      const env = await environmentOf(this.clients.dynamics(target.url));
      if (env.production) throw bad(`${target.host} is a ${env.label} environment (Dataverse says so): it can't be marked as not production`, 409);
    }
    return { target: target.id, nonProduction: await integrationSettings.confirmNonProduction(kind, target.ref, identity) };
  }

  async withdrawNonProduction(kind, id) {
    const target = this.#target(kind, id);
    await integrationSettings.withdrawNonProduction(kind, target.ref);
    return { target: target.id, nonProduction: null };
  }

  /**
   * Starts adding what a target lacks; the steps run one after the other in the background (job(kind) follows them).
   * Refused for a production environment (Dataverse's environment type), and, where nothing says what it is (any Fabric
   * database, a Dataverse environment whose type can't be read), until an administrator confirms it is not production.
   */
  async prepare(kind, id, identity) {
    if (this.#jobs.get(kind)?.status === "running") throw bad("A preparation is already running: it is shown below", 409);
    const target = this.#target(kind, id);
    const ident = this.#identity();
    if (kind === "dynamics") {
      const dv = this.clients.dynamics(target.url);
      const env = await environmentOf(dv);
      if (env.production) throw bad(`${target.host} is a ${env.label} environment: the app prepares only a dedicated non-production environment. Ask your administrator for one (step 1) and connect it instead.`, 409, { production: true });
      if (!env.readable && !integrationSettings.nonProduction(kind, target.ref)) throw bad(`Dataverse does not say what kind of environment ${target.host} is: confirm it is not production first`, 409, { needsConfirmation: true });
      let steps;
      try {
        const { plan, snapshot } = await readDataverse(dv, { edition: industry.active().id, roles: target.roles, clientId: ident.clientId, appRole: APP_ROLE });
        steps = prepareSteps(plan, checkDataverse(plan, snapshot).items, { clientId: ident.clientId, wait: (ms) => this.wait(ms) });
      } catch (error) {
        throw this.#upstream(kind, error);
      }
      return this.#start(kind, target, identity, steps.map((s) => ({ ...s, run: () => s.run(dv) })));
    }
    if (!integrationSettings.nonProduction(kind, target.ref)) throw bad(`Confirm that ${target.database} holds no production data first: Fabric can't say what a database is used for`, 409, { needsConfirmation: true });
    const client = this.clients.fabric(target.queryUri, target.database);
    const plan = fabricPlan(target.id);
    let steps;
    try {
      steps = fabricSteps(plan, checkFabric(plan, await readFabric(client)).items, target.database);
    } catch (error) {
      throw this.#upstream(kind, error);
    }
    return this.#start(kind, target, identity, steps.map((s) => ({ ...s, run: () => client.mgmt(s.csl, { timeoutMs: 120_000 }).then(() => null) })));
  }

  #start(kind, target, identity, steps) {
    const now = new Date().toISOString();
    const job = { id: randomBytes(4).toString("hex"), kind, target: target.id, ref: target.ref, label: kind === "dynamics" ? target.host : target.database, status: steps.length ? "running" : "done", by: identity?.name ?? null, startedAt: now, finishedAt: steps.length ? null : now, summary: steps.length ? null : "Nothing to prepare: everything the app can add is there", steps: steps.map((s) => ({ id: s.id, label: s.label, status: "waiting", note: null, ms: null })) };
    this.#jobs.set(kind, job);
    if (!steps.length) return job;
    const run = (async () => {
      const failed = new Set();
      for (const [i, s] of steps.entries()) {
        const out = job.steps[i];
        if (s.needs?.some((need) => failed.has(need))) {
          failed.add(s.id);
          Object.assign(out, { status: "skipped", note: "Skipped: a step it needs did not succeed" });
          continue;
        }
        out.status = "running";
        this.emit("job", job);
        const started = Date.now();
        try {
          const note = await s.run();
          Object.assign(out, { status: "done", note: note ? clip(note, 400) : null });
        } catch (error) {
          failed.add(s.id);
          Object.assign(out, { status: "failed", note: clip(kind === "fabric" && error.body ? kqlErrorText(error) : (error.message ?? error), 400) });
        }
        out.ms = Date.now() - started;
        this.emit("job", job);
      }
      const count = (status) => job.steps.filter((s) => s.status === status).length;
      Object.assign(job, { status: failed.size ? "failed" : "done", finishedAt: new Date().toISOString(), summary: [`${count("done")} done`, count("failed") && `${count("failed")} failed`, count("skipped") && `${count("skipped")} skipped`].filter(Boolean).join(" · ") });
      // What the environment has now (the console shows it in step 3).
      await this.check(kind, target.id).catch(() => null);
      this.emit("job", job);
    })();
    this.#runs.set(kind, run);
    return job;
  }

  /** The latest preparation of a system (running or finished), or null. */
  job(kind) {
    if (!KINDS.includes(kind)) throw bad("Unknown integration", 404);
    return this.#jobs.get(kind) ?? null;
  }

  /** Resolves once the system's preparation has finished (the tests wait for it). */
  settled(kind) {
    return this.#runs.get(kind) ?? Promise.resolve();
  }

  // ---------- 5. data sources ----------
  #summary(s) {
    return { key: s.key, name: s.name, system: s.system, systemLabel: SOURCE_SYSTEMS[s.system], kind: s.kind, describe: s.describe, noun: s.noun, fields: s.fields.map(({ key, label, type }) => ({ key, label, type })), environment: s.environment ?? null, url: s.url ?? null, entity: s.entity ?? null, entityLabel: s.entityLabel ?? null, view: s.view ?? null, link: s.link ?? null, database: s.database ?? null, table: s.table ?? null, query: s.query ?? null, company: s.company ?? null, companyName: s.companyName ?? null, tenant: s.tenant ?? null, module: moduleState.sourceModule(s), problem: moduleState.sourceProblem(s), warnings: s.warnings ?? [], storage: s.storage ?? null, createdAt: s.createdAt, createdBy: s.createdBy, updatedAt: s.updatedAt, updatedBy: s.updatedBy, usedBy: designer.sourceUsers(s.key) };
  }

  sources() {
    return { sources: designer.dataSources().map((s) => this.#summary(s)).sort((a, b) => a.name.localeCompare(b.name)), keptIn: designer.configured ? "Azure SQL" : "the app's local copy (Azure SQL is not set up)", readRows: READ_ROWS };
  }

  /** Where finance and operations or Business Central sources are read from, once one of its modules is on and placed. */
  #erpHome(system) {
    if (system === "operations") {
      const home = moduleState.operations();
      if (!home.url || !MODULES.some((m) => m.home === "operations" && moduleState.switched(m.id))) throw bad("Switch on a finance and operations app and save its environment first (Modules)", 409);
      return { home, client: this.clients.operations(home.url), key: `operations ${home.url}` };
    }
    if (system === "businesscentral") {
      const home = moduleState.businessCentral();
      if (!moduleState.switched("businessCentral") || !home.tenant || !home.environment) throw bad("Switch on Business Central and save its environment first (Modules)", 409);
      return { home, client: this.clients.businesscentral(home), key: `businesscentral ${home.tenant}/${home.environment}` };
    }
    throw bad("Unknown system", 404);
  }

  async #erpCached(key, load) {
    const hit = this.#erp.get(key);
    if (hit && Date.now() - hit.at < ERP_TTL_MS) return hit.value;
    const value = await load();
    this.#erp.set(key, { at: Date.now(), value });
    return value;
  }

  /** The finance and operations data entities or Business Central API entities a source can read, by name (40 at most). */
  async erpEntities(system, q = "") {
    const { client, key } = this.#erpHome(system);
    const asked = String(q ?? "").trim().toLowerCase().slice(0, 60);
    try {
      const list =
        system === "operations"
          ? (await this.#erpCached(key, () => operationsEntities(client))).map((e) => ({ name: e.name, label: e.label, collection: e.collection, module: moduleOf("operations", e.name) }))
          : [...(await this.#erpCached(key, () => businessCentralSets(client))).values()].filter((s) => s.name !== "companies").map((s) => ({ name: s.name, label: s.label, collection: s.name, module: moduleOf("businesscentral", s.name) }));
      const found = list.filter((e) => !asked || e.name.toLowerCase().includes(asked) || e.label.toLowerCase().includes(asked) || e.collection.toLowerCase().includes(asked));
      // The modules' own entities first, then by name.
      found.sort((a, b) => Number(Boolean(b.module)) - Number(Boolean(a.module)) || a.label.localeCompare(b.label));
      return { system, entities: found.slice(0, 40).map((e) => ({ ...e, moduleName: e.module ? MODULE[e.module].name : null })), total: found.length };
    } catch (error) {
      throw this.#upstream(system, error);
    }
  }

  /** An entity's columns a source can read: { entity, label, keys, company (it has legal entities), columns }. */
  async erpColumns(system, entity) {
    const { client, key } = this.#erpHome(system);
    const name = String(entity ?? "").trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(name)) throw bad("Choose the entity");
    try {
      if (system === "operations") {
        const meta = await operationsEntity(client, name);
        if (!meta) throw bad(`There is no data entity “${name}” in this environment`, 404);
        if (!meta.odata) throw bad(`${name} is not on the OData service: your administrator makes it public`);
        const info = await operationsColumns(client, meta.publicName ?? name);
        return { system, entity: meta.name, label: words(meta.publicName ?? name), collection: meta.collection, keys: info.keys, company: info.columns.some((c) => c.name === "dataAreaId"), columns: info.columns };
      }
      const set = (await this.#erpCached(key, () => businessCentralSets(client))).get(name);
      if (!set) throw bad(`Business Central's API has no “${name}”`, 404);
      return { system, entity: name, label: set.label, collection: name, keys: set.keys, company: false, columns: set.columns };
    } catch (error) {
      throw this.#upstream(system, error);
    }
  }

  /** A source from what the administrator gave, read from its system: { input, definition, rows, warnings }. */
  async #resolve(given) {
    const input = cleanInput(given);
    try {
      if (input.system === "dynamics" && input.kind === "view") {
        const link = parseViewLink(input.link);
        const targets = this.sourceTargets();
        const target = targets.find((t) => t.ref === link.url);
        if (!target) throw bad(`The link is to ${hostOf(link.url)}, which is not an environment connected in step 2 or a module's (${targets.map((t) => t.host).join(", ") || "none yet"}): connect it there first`);
        return { input: { ...input, target: target.id }, ...(await resolveDynamics(input, { url: target.url, environment: target.id, dv: this.clients.dynamics(target.url) })) };
      }
      if (input.system === "dynamics" && input.kind === "table") {
        const target = this.#sourceTarget(input.target);
        return { input: { ...input, target: target.id }, ...(await resolveDynamics(input, { url: target.url, environment: target.id, dv: this.clients.dynamics(target.url) })) };
      }
      if (input.system === "operations" && input.kind === "entity") {
        const { home, client } = this.#erpHome("operations");
        return { input, ...(await resolveOperations(input, { client, url: home.url, company: input.company ?? home.company })) };
      }
      if (input.system === "businesscentral" && input.kind === "entity") {
        const { home, client } = this.#erpHome("businesscentral");
        return { input, ...(await resolveBusinessCentral(input, { client, home })) };
      }
      if (input.system === "fabric" && input.kind) {
        const target = this.#target("fabric", input.target);
        return { input: { ...input, target: target.id }, ...(await resolveFabric(input, { queryUri: target.queryUri, database: target.database, databaseKey: target.id, client: this.clients.fabric(target.queryUri, target.database) })) };
      }
    } catch (error) {
      throw this.#upstream(input.system ?? "dynamics", error);
    }
    throw bad("Choose what to add: a Dynamics 365 view or table, a finance and operations or Business Central entity, or a Fabric KQL query or table");
  }

  /** What a source would be, with its first rows (nothing is saved). */
  async preview(given) {
    const { definition, rows, warnings } = await this.#resolve(given);
    return { title: definition.title, describe: definition.describe, system: definition.system, kind: definition.kind, fields: definition.fields.map(({ key, label, type }) => ({ key, label, type })), rows: rows.slice(0, 10).map(({ id, name, values, link }) => ({ id, name, values, link })), total: rows.length, readRows: READ_ROWS, warnings };
  }

  #nameFree(name, key = null) {
    const taken = designer.dataSources().find((s) => s.key !== key && s.name.toLowerCase() === name.toLowerCase());
    if (taken) throw bad(`A data source is already called “${taken.name}”: give this one another name`, 409);
  }

  /** Saves a new source for the Designer (its key comes from its name and never changes). */
  async addSource(given, identity) {
    const { definition, input } = await this.#resolve(given);
    const { title, ...rest } = definition;
    const name = line(given?.name, 80) || title;
    this.#nameFree(name);
    const now = new Date().toISOString();
    const key = newSourceKey(name, new Set(designer.dataSources().map((s) => s.key)));
    return this.#summary(await designer.saveDataSource({ ...rest, key, name, input, createdAt: now, createdBy: identity?.name ?? null, updatedAt: now, updatedBy: identity?.name ?? null }));
  }

  /**
   * Renames a source, or reads it again from its system (`refresh`: the view's query and columns, the table's columns):
   * refused when a column the processes filter or sort on is gone.
   */
  async updateSource(key, given, identity) {
    const current = designer.dataSource(key);
    if (!current) throw bad("Data source not found", 404);
    const { storage: _storage, ...next } = current;
    if (given?.refresh === true) {
      const { definition, input } = await this.#resolve(current.input);
      const { title: _title, ...rest } = definition;
      const lost = [...designer.sourceFieldUsers(key)].filter(([field]) => !rest.fields.some((f) => f.key === field));
      if (lost.length) throw bad(`${lost.map(([field, names]) => `${current.fields.find((f) => f.key === field)?.label ?? field} (${names.map((n) => `“${n}”`).join(", ")})`).join("; ")}: no longer in it, and processes use ${lost.length === 1 ? "it" : "them"}. Change those processes first`, 409);
      Object.assign(next, rest, { input });
    }
    if (given?.name !== undefined) {
      const name = line(given.name, 80);
      if (!name) throw bad("Give the data source a name");
      this.#nameFree(name, key);
      next.name = name;
    }
    Object.assign(next, { updatedAt: new Date().toISOString(), updatedBy: identity?.name ?? null });
    return this.#summary(await designer.saveDataSource(next));
  }

  async removeSource(key) {
    await designer.deleteDataSource(key);
    return { ok: true };
  }

  /** A Dynamics 365 environment's tables, by name (cached five minutes): step 2's or a module's environment. */
  async dynamicsTables(id, q = "") {
    const target = this.#sourceTarget(id);
    let cached = this.#tables.get(target.ref);
    if (!cached || Date.now() - cached.at > TABLES_TTL_MS) {
      const list = await dynamicsTables(this.clients.dynamics(target.url)).catch((error) => {
        throw this.#upstream("dynamics", error);
      });
      this.#tables.set(target.ref, (cached = { at: Date.now(), list }));
    }
    const asked = String(q ?? "").trim().toLowerCase().slice(0, 60);
    return { target: target.id, tables: cached.list.filter((t) => !asked || t.logical.includes(asked) || t.label.toLowerCase().includes(asked)).slice(0, 40) };
  }

  /** A Dynamics 365 table's columns a source can read. */
  async dynamicsColumns(id, table) {
    const target = this.#sourceTarget(id);
    return dynamicsColumns(this.clients.dynamics(target.url), String(table ?? "").trim().toLowerCase()).catch((error) => {
      throw this.#upstream("dynamics", error);
    });
  }

  /** A KQL database's tables with their columns. */
  async fabricTables(id) {
    const target = this.#target("fabric", id);
    try {
      const [row] = await this.clients.fabric(target.queryUri, target.database).mgmt(`.show database ['${target.database.replace(/'/g, "")}'] schema as json`, { timeoutMs: 30_000 });
      const tables = Object.values(JSON.parse(Object.values(row ?? {})[0] ?? "{}").Databases ?? {})[0]?.Tables ?? {};
      return { target: target.id, tables: Object.entries(tables).map(([name, t]) => ({ name, columns: (t.OrderedColumns ?? []).map((c) => ({ name: c.Name, type: c.CslType ?? c.Type ?? "" })) })).sort((a, b) => a.name.localeCompare(b.name)) };
    } catch (error) {
      throw this.#upstream("fabric", error);
    }
  }
}

export const integrationSetup = new IntegrationSetup();
