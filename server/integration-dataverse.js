// Dynamics 365 (Dataverse) in Admin › Integrations: what kind of environment it is (production or not), what it has of
// what the app needs (its EntityDefinitions metadata), and the steps that add what it lacks. The steps are the setup
// scripts' own (scripts/d365-setup.js and scripts/qnbn-d365.js), moved here so the app runs them itself: each one finds
// what is there first, so a preparation that stopped half way is simply run again.
import { Dataverse, odataString } from "./dataverse.js";
import { candidateTables, dataversePlan, tableLabel } from "./integration-requirements.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clip = (value, max) => String(value ?? "").slice(0, max);
const lower = (value) => String(value ?? "").toLowerCase();
const inSolution = (name) => (name ? { "MSCRM.SolutionUniqueName": name } : {});
const REQUIRED_NONE = { Value: "None", CanBeChanged: true, ManagedPropertyLogicalName: "canmodifyrequirementlevelsettings" };
export const label = (value) => ({ "@odata.type": "Microsoft.Dynamics.CRM.Label", LocalizedLabels: [{ "@odata.type": "Microsoft.Dynamics.CRM.LocalizedLabel", Label: value, LanguageCode: 1033 }] });
export const labelText = (l) => l?.UserLocalizedLabel?.Label ?? l?.LocalizedLabels?.[0]?.Label ?? null;

/** A column's metadata as the Web API creates it (text, memo, dates, whole and decimal numbers, money, yes/no, choices). */
export function attributeMetadata(c) {
  const common = { SchemaName: c.schema, DisplayName: label(c.label), Description: label(c.description ?? c.label), RequiredLevel: REQUIRED_NONE };
  const type = (name) => ({ "@odata.type": `Microsoft.Dynamics.CRM.${name}AttributeMetadata`, AttributeType: name, AttributeTypeName: { Value: `${name}Type` } });
  switch (c.kind) {
    case "String":
      return { ...type("String"), MaxLength: c.maxLength ?? 100, FormatName: { Value: c.format ?? "Text" }, ...common };
    case "Memo":
      return { ...type("Memo"), Format: "TextArea", ImeMode: "Auto", MaxLength: c.maxLength ?? 2000, ...common };
    case "Date":
      return { ...type("DateTime"), Format: "DateOnly", DateTimeBehavior: { Value: "DateOnly" }, ImeMode: "Auto", ...common };
    case "DateTime":
      return { ...type("DateTime"), Format: "DateAndTime", DateTimeBehavior: { Value: "UserLocal" }, ImeMode: "Auto", ...common };
    case "Integer":
      return { ...type("Integer"), Format: "None", MinValue: c.min ?? 0, MaxValue: 2_147_483_647, ...common };
    case "Decimal":
      return { ...type("Decimal"), Precision: c.precision ?? 2, MinValue: c.min ?? 0, MaxValue: c.max ?? 1_000_000_000, ...common };
    case "Money":
      return { ...type("Money"), Precision: 2, PrecisionSource: 2, MinValue: 0, MaxValue: 1_000_000_000, ImeMode: "Disabled", ...common };
    case "Boolean":
      return { ...type("Boolean"), DefaultValue: false, OptionSet: { "@odata.type": "Microsoft.Dynamics.CRM.BooleanOptionSetMetadata", OptionSetType: "Boolean", TrueOption: { Value: 1, Label: label("Yes") }, FalseOption: { Value: 0, Label: label("No") } }, ...common };
    case "Picklist":
      return { ...type("Picklist"), OptionSet: { "@odata.type": "Microsoft.Dynamics.CRM.OptionSetMetadata", IsGlobal: false, OptionSetType: "Picklist", Options: Object.values(c.options).map((o) => ({ Value: o.value, Label: label(o.label), ...(o.color ? { Color: o.color } : {}) })) }, ...common };
    default:
      throw new Error(`unknown column kind ${c.kind}`);
  }
}

/**
 * A client for one environment while it is set up: requests go straight to it, with no retries when it does not answer
 * and none of the app's reconnect tracking (the environment being set up may not be the one the app runs with yet).
 */
export function setupClient(url) {
  const dv = new Dataverse(url);
  async function request(method, path, { body, headers, timeoutMs = 60_000 } = {}) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await dv.request(method, path, { body, headers, timeoutMs, probe: true });
      } catch (error) {
        // Service protection limits: wait, then try again a few times.
        if (attempt < 3 && [429, 503].includes(error.status)) {
          await sleep(2000 * 2 ** attempt);
          continue;
        }
        throw error;
      }
    }
  }
  return {
    url: dv.url,
    api: dv.api,
    request,
    get: (path, headers) => request("GET", path, { headers }),
    post: (path, body, headers) => request("POST", path, { body, headers }),
    patch: (path, body, headers) => request("PATCH", path, { body, headers }),
    async list(path, headers) {
      const rows = [];
      for (let next = path; next; ) {
        const page = await request("GET", next, { headers });
        rows.push(...(page.value ?? []));
        next = page["@odata.nextLink"] ?? null;
      }
      return rows;
    },
  };
}

// ---------- production or not ----------
// Dataverse's organisation types (RetrieveCurrentOrganization › OrganizationType), in their numeric order.
const ORG_TYPES = ["Customer", "Monitoring", "Support", "BackEnd", "Secondary", "CustomerTest", "CustomerFreeTest", "CustomerPreview", "Placeholder", "TestDrive", "MsftInvestigation", "EmailTrial", "Default", "Developer", "Trial", "Teams", "Platform"];
const PRODUCTION = { Customer: "Production", Secondary: "Production", Default: "Default (a production environment)", Teams: "Microsoft Teams (a production environment)" };
const NON_PRODUCTION = { CustomerTest: "Sandbox", CustomerFreeTest: "Sandbox", CustomerPreview: "Preview", TestDrive: "Trial", EmailTrial: "Trial", Developer: "Developer", Trial: "Trial" };

/** What an organisation type says: production (true), not production (false), or nothing to go by (null, not readable). */
export function environmentKind(type) {
  const name = typeof type === "number" ? (ORG_TYPES[type] ?? String(type)) : String(type ?? "");
  if (PRODUCTION[name]) return { type: name, label: PRODUCTION[name], production: true, readable: true };
  if (NON_PRODUCTION[name]) return { type: name, label: NON_PRODUCTION[name], production: false, readable: true };
  return { type: name || null, label: name ? `${name} (a type the app does not know)` : "Not readable", production: null, readable: false };
}

/** The environment as Dataverse describes it: its type, name, region and version (never throws: unreadable is said). */
export async function environmentOf(dv) {
  try {
    const { Detail: d = {} } = await dv.get("RetrieveCurrentOrganization(AccessType=@p1)?@p1=Microsoft.Dynamics.CRM.EndpointAccessType'Default'");
    return { ...environmentKind(d.OrganizationType), name: d.FriendlyName ?? null, uniqueName: d.UniqueName ?? null, geo: d.Geo ?? null, environmentId: d.EnvironmentId ?? null, version: d.OrganizationVersion ?? null };
  } catch (error) {
    return { ...environmentKind(null), name: null, geo: null, version: null, error: clip(error.message ?? error, 200) };
  }
}

// ---------- what the environment has ----------
const attempt = (work) => work().then((value) => ({ value }), (error) => ({ error: clip(error.message ?? error, 200) }));
async function each(items, limit, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await work(queue.shift());
  }));
}

async function existingTables(dv, names) {
  const found = new Map();
  for (let i = 0; i < names.length; i += 12) {
    const filter = names.slice(i, i + 12).map((n) => `LogicalName eq '${n}'`).join(" or ");
    for (const r of (await dv.get(`EntityDefinitions?$select=LogicalName,EntitySetName,SchemaName&$filter=${filter}`)).value ?? []) found.set(r.LogicalName, { set: r.EntitySetName, schema: r.SchemaName });
  }
  return found;
}

/**
 * Reads what an environment serving `roles` has of the edition's plan: { plan, snapshot }. The first request (WhoAmI)
 * throws when the environment does not answer or does not know the app; anything read after it that fails is noted and
 * its part shows as unknown. Whether the environment has cases and opportunities decides the plan's flavour.
 */
export async function readDataverse(dv, { edition, roles, clientId = null, appRole = null }) {
  const me = await dv.get("WhoAmI");
  const tables = await existingTables(dv, candidateTables({ edition, roles }));
  const plan = dataversePlan({ edition, roles, has: { incident: tables.has("incident"), opportunity: tables.has("opportunity") } });
  const snapshot = { tables, columns: new Map(), keys: new Map(), options: new Map(), solutions: null, queues: null, subjects: null, currency: null, role: null, user: null, environment: null, errors: [] };
  const of = (type) => plan.components.filter((c) => c.type === type);
  const noted = (what, r) => (r.error ? (snapshot.errors.push(`${what}: ${r.error}`), null) : r.value);

  const entities = new Set([...of("columns").map((c) => c.entity), ...of("options").map((c) => c.entity), ...of("lookup").map((c) => c.lookup[2])].filter((e) => tables.has(e)));
  await each([...entities], 4, async (entity) => {
    const rows = noted(`${tableLabel(entity)} columns`, await attempt(() => dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes?$select=LogicalName`)));
    if (rows) snapshot.columns.set(entity, new Set(rows.map((a) => a.LogicalName)));
  });
  await each([...new Set(of("key").map((c) => c.key[0]).filter((e) => tables.has(e)))], 4, async (entity) => {
    const keys = noted(`${tableLabel(entity)} keys`, await attempt(() => dv.get(`EntityDefinitions(LogicalName='${entity}')/Keys?$select=KeyAttributes,EntityKeyIndexStatus`)));
    if (keys) snapshot.keys.set(entity, (keys.value ?? []).map((k) => ({ attributes: k.KeyAttributes ?? [], status: k.EntityKeyIndexStatus })));
  });
  for (const c of of("options")) {
    if (!snapshot.columns.get(c.entity)?.has(c.attribute)) continue;
    const meta = noted(c.label, await attempt(() => dv.get(`EntityDefinitions(LogicalName='${c.entity}')/Attributes(LogicalName='${c.attribute}')/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$select=LogicalName&$expand=OptionSet($select=Options)`)));
    if (meta) snapshot.options.set(c.id, new Set((meta.OptionSet?.Options ?? []).map((o) => o.Value)));
  }
  const solutions = of("solution").map((c) => c.solution.uniquename);
  if (solutions.length) {
    const rows = noted("Solutions", await attempt(() => dv.get(`solutions?$select=uniquename&$filter=${solutions.map((n) => `uniquename eq ${odataString(n)}`).join(" or ")}`)));
    if (rows) snapshot.solutions = new Set((rows.value ?? []).map((r) => lower(r.uniquename)));
  }
  const [queues] = of("queues");
  if (queues) {
    const rows = noted("Queues", await attempt(() => dv.get(`queues?$select=name&$filter=${encodeURIComponent(queues.queues.map((q) => `name eq ${odataString(q.name)}`).join(" or "))}`)));
    if (rows) snapshot.queues = new Set((rows.value ?? []).map((r) => r.name));
  }
  const [subjects] = of("subjects");
  if (subjects) {
    const rows = noted("Case categories", await attempt(() => dv.get("subjects?$select=subjectid,title,_parentsubject_value&$top=500")));
    if (rows) {
      const root = (rows.value ?? []).find((s) => s.title === subjects.root && !s._parentsubject_value);
      snapshot.subjects = { root: Boolean(root), titles: new Set((rows.value ?? []).filter((s) => root && s._parentsubject_value === root.subjectid).map((s) => s.title)) };
    }
  }
  const [currency] = of("currency");
  if (currency) {
    const rows = noted("Currency", await attempt(() => dv.get(`transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq ${odataString(currency.code)}`)));
    if (rows) snapshot.currency = (rows.value ?? []).length > 0;
  }
  const user = noted("The app's user", await attempt(() => dv.get(`systemusers(${me.UserId})?$select=fullname,applicationid&$expand=systemuserroles_association($select=name)`)));
  snapshot.user = { id: me.UserId, name: user?.fullname ?? null, applicationId: user?.applicationid ?? null, roles: user ? (user.systemuserroles_association ?? []).map((r) => r.name) : null };
  const [role] = of("role");
  if (role && !clientId) snapshot.role = { skipped: true };
  else if (role) {
    const rows = noted("The app's role", await attempt(() => dv.get(`roles?$select=roleid&$filter=name eq ${odataString(appRole ?? role.name)}`)));
    if (rows) snapshot.role = { exists: (rows.value ?? []).length > 0, assigned: Boolean(snapshot.user.roles?.includes(appRole ?? role.name)) };
  }
  snapshot.environment = await environmentOf(dv);
  return { plan, snapshot };
}

// ---------- what it lacks ----------
const KEY_STATUS = { Active: "ok", Pending: "building", InProgress: "building", Failed: "failed" };

/**
 * Compares a plan with what an environment has: one item per part with its status (ok, missing, partial, building,
 * failed, blocked, warning or unknown), what is missing and who fixes it ("prepare": the app; "admin": the customer's
 * administrator). Parts on a standard table the environment lacks (cases without Customer Service) are blocked.
 */
export function checkDataverse(plan, snap) {
  const items = [];
  const has = (logical) => snap.tables.has(logical);
  const standardMissing = new Set(plan.components.filter((c) => c.type === "standard" && !has(c.logical)).map((c) => c.logical));
  const addedHere = new Set(plan.components.filter((c) => c.type === "table").map((c) => c.table.logical));
  const blockedTable = (logical) => standardMissing.has(logical) || (!has(logical) && !addedHere.has(logical));
  const add = (item) => items.push({ missing: [], fix: null, detail: null, ...item });
  const env = snap.environment;
  if (env) {
    const detail = env.production ? `${env.label}: the app prepares only a dedicated non-production environment` : env.readable ? [env.label, env.geo && `region ${env.geo}`, env.version && `version ${env.version}`].filter(Boolean).join(" · ") : `Dataverse does not say what kind of environment this is${env.error ? ` (${env.error})` : ""}: confirm it is not production before preparing it`;
    add({ id: "environment", group: "Environment", label: env.name ? `Environment ${env.name}` : "The environment", status: env.production ? "blocked" : env.readable ? "ok" : "warning", detail, fix: env.production ? "admin" : null });
  }
  if (snap.user) {
    const roles = snap.user.roles;
    const status = !roles ? "unknown" : roles.length ? "ok" : "warning";
    add({ id: "user", group: "Environment", label: `The app signs in as ${snap.user.name ?? "its application user"}`, status, detail: !roles ? "Its security roles could not be read" : roles.length ? `Security roles: ${roles.join(", ")}` : "It has no security role: the administrator gives the app's application user one (step 1)", fix: status === "warning" ? "admin" : null });
  }
  for (const c of plan.components) {
    if (c.type === "solution") {
      const ok = snap.solutions?.has(lower(c.solution.uniquename));
      add({ id: c.id, group: "Solutions", label: `${c.solution.friendlyname} (${c.solution.uniquename})`, status: !snap.solutions ? "unknown" : ok ? "ok" : "missing", detail: ok ? "The publisher and solution the app's changes are made in" : `Publisher ${c.publisher.friendlyname} (prefix ${c.publisher.customizationprefix}) and the solution the app's tables and columns go in`, fix: "prepare" });
    } else if (c.type === "standard") {
      add({ id: c.id, group: "Tables", label: `${c.label} (${c.logical})`, status: has(c.logical) ? "ok" : "blocked", detail: has(c.logical) ? "Standard table" : `Not in this environment: install ${c.app ?? "the Dynamics 365 app that brings it"} (the administrator)`, fix: has(c.logical) ? null : "admin" });
    } else if (c.type === "table") {
      add({ id: c.id, group: "Tables", label: `${c.table.display} (${c.table.logical})`, status: has(c.table.logical) ? "ok" : "missing", detail: has(c.table.logical) ? "Table the app adds" : `The app adds it: ${c.table.columns.length + 1} columns`, fix: "prepare" });
    } else if (c.type === "columns") {
      const all = c.columns.map((col) => lower(col.schema));
      if (blockedTable(c.entity)) {
        add({ id: c.id, group: "Columns", label: `${c.label}: ${all.length} columns`, status: "blocked", detail: `Needs the ${c.label} table first`, missing: all, fix: "admin" });
        continue;
      }
      const have = snap.columns.get(c.entity);
      const missing = have ? all.filter((name) => !have.has(name)) : has(c.entity) ? null : all;
      const status = missing === null ? "unknown" : !missing.length ? "ok" : missing.length === all.length ? "missing" : "partial";
      add({ id: c.id, group: "Columns", label: `${c.label}: ${all.length} columns`, status, detail: status === "ok" ? `All ${all.length} there` : status === "unknown" ? "Could not be read" : `${missing.length} of ${all.length} missing`, missing: missing ?? [], fix: "prepare" });
    } else if (c.type === "options") {
      if (blockedTable(c.entity) || (snap.columns.has(c.entity) && !snap.columns.get(c.entity).has(c.attribute))) {
        add({ id: c.id, group: "Choices", label: `${tableLabel(c.entity)} › ${c.label}: ${c.options.length} choices`, status: "blocked", detail: `This environment's ${tableLabel(c.entity)} table has no ${c.label} column`, fix: "admin" });
        continue;
      }
      const have = snap.options.get(c.id);
      const missing = have ? c.options.filter((o) => !have.has(o.value)).map((o) => o.label) : null;
      add({ id: c.id, group: "Choices", label: `${tableLabel(c.entity)} › ${c.label}: ${c.options.length} choices`, status: !missing ? "unknown" : !missing.length ? "ok" : missing.length === c.options.length ? "missing" : "partial", detail: missing?.length ? `${missing.length} missing` : missing ? "All there" : "Could not be read", missing: missing ?? [], fix: "prepare" });
    } else if (c.type === "lookup") {
      const [schema, referenced, referencing, lbl] = c.lookup;
      const name = `${tableLabel(referencing)} › ${lbl} (${lower(schema)} → ${referenced})`;
      if (blockedTable(referenced) || blockedTable(referencing)) {
        add({ id: c.id, group: "Lookups", label: name, status: "blocked", detail: `Needs the ${tableLabel(blockedTable(referenced) ? referenced : referencing)} table first`, fix: "admin" });
        continue;
      }
      const have = snap.columns.get(referencing);
      const status = have ? (have.has(lower(schema)) ? "ok" : "missing") : has(referencing) ? "unknown" : "missing";
      add({ id: c.id, group: "Lookups", label: name, status, detail: status === "ok" ? "Lookup in place" : status === "unknown" ? "Could not be read" : "The app adds it", fix: "prepare" });
    } else if (c.type === "key") {
      const [entity, logical, , lbl] = c.key;
      const name = `${tableLabel(entity)} › ${lbl} (${logical})`;
      if (blockedTable(entity)) {
        add({ id: c.id, group: "Keys", label: name, status: "blocked", detail: `Needs the ${tableLabel(entity)} table first`, fix: "admin" });
        continue;
      }
      const keys = snap.keys.get(entity);
      const key = keys?.find((k) => k.attributes.length === 1 && k.attributes[0] === logical);
      const status = !keys ? (has(entity) ? "unknown" : "missing") : key ? (KEY_STATUS[key.status] ?? "building") : "missing";
      const detail = { ok: "The app finds its records by it", building: "Its index is building (a few minutes)", failed: "Its index failed: the column has duplicate values (fix them in Dynamics 365, then reactivate the key)", missing: "The app adds it: it finds its records by this column", unknown: "Could not be read" }[status];
      add({ id: c.id, group: "Keys", label: name, status, detail, fix: status === "failed" ? "admin" : "prepare" });
    } else if (c.type === "queues") {
      const missing = snap.queues ? c.queues.filter((q) => !snap.queues.has(q.name)).map((q) => q.name) : null;
      add({ id: c.id, group: "Records", label: `Queues: ${c.queues.length}`, status: !missing ? "unknown" : !missing.length ? "ok" : missing.length === c.queues.length ? "missing" : "partial", detail: missing?.length ? `${missing.length} missing` : missing ? "All there" : "Could not be read", missing: missing ?? [], fix: "prepare" });
    } else if (c.type === "subjects") {
      const missing = snap.subjects ? [...(snap.subjects.root ? [] : [c.root]), ...c.titles.filter((t) => !snap.subjects.titles.has(t))] : null;
      add({ id: c.id, group: "Records", label: `Case categories under “${c.root}”: ${c.titles.length}`, status: !missing ? "unknown" : !missing.length ? "ok" : "missing", detail: missing?.length ? `${missing.length} missing` : missing ? "All there" : "Could not be read", missing: missing ?? [], fix: "prepare" });
    } else if (c.type === "currency") {
      add({ id: c.id, group: "Records", label: `Currency ${c.name} (${c.code})`, status: snap.currency === null ? "unknown" : snap.currency ? "ok" : "missing", detail: snap.currency ? "There" : "The app adds it: its amounts are in QAR", fix: "prepare" });
    } else if (c.type === "role") {
      if (snap.role?.skipped) add({ id: c.id, group: "Security", label: `Role “${c.name}”`, status: "warning", detail: "The app runs as your own Azure sign-in here: the role goes to its application user once it runs in Azure" });
      else add({ id: c.id, group: "Security", label: `Role “${c.name}” for the app`, status: !snap.role ? "unknown" : snap.role.exists && snap.role.assigned ? "ok" : "missing", detail: snap.role?.exists && snap.role.assigned ? "Assigned to the app's application user" : `Create, read, write and append on the ${c.tables.length} tables the app adds`, fix: "prepare" });
    }
  }
  const count = (test) => items.filter(test).length;
  const toPrepare = count((i) => i.fix === "prepare" && ["missing", "partial", "unknown"].includes(i.status));
  const blocked = count((i) => i.status === "blocked" || i.status === "failed");
  return { items, summary: { total: items.length, ok: count((i) => i.status === "ok"), toPrepare, blocked, building: count((i) => i.status === "building"), ready: !toPrepare && !blocked }, errors: snap.errors ?? [] };
}

// ---------- a module's key tables (Admin › Integrations › Modules) ----------
/**
 * What an environment has of a Dynamics 365 module's key tables, and whether the app may read each (one row is read):
 * { ok, items, summary, environment }. The first request (WhoAmI) throws when the environment does not answer or does
 * not know the app. A production environment is said: refused for an app the app writes to (as Prepare refuses it), a
 * warning for one it only reads.
 */
export async function checkDataverseModule(dv, module) {
  const me = await dv.get("WhoAmI");
  const names = module.tables.map((x) => x.name);
  const found = new Map();
  for (let i = 0; i < names.length; i += 12) {
    const filter = names.slice(i, i + 12).map((n) => `LogicalName eq '${n}'`).join(" or ");
    for (const r of (await dv.get(`EntityDefinitions?$select=LogicalName,EntitySetName,PrimaryIdAttribute&$filter=${filter}`)).value ?? []) found.set(r.LogicalName, { set: r.EntitySetName, id: r.PrimaryIdAttribute ?? null });
  }
  const env = await environmentOf(dv);
  const user = await attempt(() => dv.get(`systemusers(${me.UserId})?$select=fullname`));
  const items = [];
  const add = (item) => items.push({ missing: [], fix: null, detail: null, ...item });
  const where = [env.label, env.geo && `region ${env.geo}`, env.version && `version ${env.version}`].filter(Boolean).join(" · ");
  if (env.production) add({ id: "environment", group: "Connection", label: env.name ? `Environment ${env.name}` : "The environment", status: module.writes ? "blocked" : "warning", detail: module.writes ? `${env.label}: the app writes ${module.name} records here, and Prepare refuses a production environment. Ask for a non-production one (the request below)` : `${env.label}: the app only reads its tables here, but the request asks for a non-production environment`, fix: module.writes ? "admin" : null });
  else add({ id: "environment", group: "Connection", label: env.name ? `Environment ${env.name}` : "The environment", status: env.readable ? "ok" : "warning", detail: env.readable ? where : `Dataverse does not say what kind of environment this is${env.error ? ` (${env.error})` : ""}` });
  add({ id: "user", group: "Connection", label: `The app signs in as ${user.value?.fullname ?? "its application user"}`, status: "ok", detail: `Application user ${me.UserId}` });
  for (const x of module.tables) {
    const table = found.get(x.name);
    const label = `${x.label} (${x.name})`;
    if (!table) {
      add({ id: `table:${x.name}`, group: "Tables", label, status: "missing", detail: `Not in this environment: install ${module.product}`, fix: "admin" });
      continue;
    }
    const read = await attempt(() => dv.get(`${table.set}?$select=${table.id ?? `${x.name}id`}&$top=1`));
    const refused = /HTTP 403|prv\w*Read|privilege/i.test(read.error ?? "");
    add({ id: `table:${x.name}`, group: "Tables", label, status: !read.error ? "ok" : refused ? "warning" : "unknown", detail: !read.error ? "There, and the app can read it" : refused ? "There, but the app's security role may not read it: give it Read on this table" : `Could not be read: ${read.error}`, fix: refused ? "admin" : null });
  }
  const count = (test) => items.filter(test).length;
  const blocked = count((i) => i.fix === "admin" && i.status !== "ok");
  return { ok: true, items, summary: { total: items.length, ok: count((i) => i.status === "ok"), toPrepare: 0, blocked, building: 0, ready: !items.some((i) => i.group === "Tables" && i.status !== "ok") && !items.some((i) => i.status === "blocked") }, errors: [], environment: env };
}

// ---------- adding what it lacks (the scripts' steps) ----------
async function ensureSolution(dv, { publisher, solution }) {
  const byName = (await dv.get(`publishers?$select=publisherid,uniquename&$filter=uniquename eq ${odataString(publisher.uniquename)}`)).value?.[0];
  // A publisher with the same prefix (the customer's team made one) is used rather than a second one.
  const found = byName ?? (await dv.get(`publishers?$select=publisherid,uniquename&$filter=customizationprefix eq ${odataString(publisher.customizationprefix)}`)).value?.[0];
  const publisherId = found?.publisherid ?? (await dv.post("publishers", publisher)).id;
  if ((await dv.get(`solutions?$select=solutionid&$filter=uniquename eq ${odataString(solution.uniquename)}`)).value?.length) return "already there";
  await dv.post("solutions", { ...solution, "publisherid@odata.bind": `/publishers(${publisherId})` });
  return found ? `solution created (publisher ${found.uniquename})` : "publisher and solution created";
}

async function ensureTable(dv, { table, solution }) {
  const exists = () => dv.get(`EntityDefinitions(LogicalName='${table.logical}')?$select=LogicalName`).then(() => true, () => false);
  if (await exists()) return "already there";
  const primary = { ...attributeMetadata(table.primary), IsPrimaryName: true, RequiredLevel: { Value: "ApplicationRequired", CanBeChanged: true, ManagedPropertyLogicalName: "canmodifyrequirementlevelsettings" } };
  const body = { "@odata.type": "Microsoft.Dynamics.CRM.EntityMetadata", SchemaName: table.schema, DisplayName: label(table.display), DisplayCollectionName: label(table.plural), Description: label(table.description), OwnershipType: "OrganizationOwned", IsActivity: false, HasNotes: true, HasActivities: false, PrimaryNameAttribute: table.primary.schema.toLowerCase(), Attributes: [primary] };
  try {
    await dv.request("POST", "EntityDefinitions", { body, headers: inSolution(solution), timeoutMs: 180_000 });
  } catch (error) {
    // A slow create can fail on its way back after it succeeded: the table is there then.
    if (!(await exists())) throw error;
  }
  return "created";
}

async function ensureColumns(dv, { entity, columns, solution }) {
  const have = new Set((await dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes?$select=LogicalName`)).map((a) => a.LogicalName));
  const missing = columns.filter((c) => !have.has(c.schema.toLowerCase()));
  // Metadata changes on one table run one at a time in Dataverse.
  for (const c of missing) await dv.request("POST", `EntityDefinitions(LogicalName='${entity}')/Attributes`, { body: attributeMetadata(c), headers: inSolution(solution), timeoutMs: 120_000 });
  return missing.length ? `added ${missing.length}: ${missing.map((c) => c.schema.toLowerCase()).join(", ")}` : `all ${columns.length} already there`;
}

async function ensureOptions(dv, { entity, attribute, options, solution }) {
  const meta = await dv.get(`EntityDefinitions(LogicalName='${entity}')/Attributes(LogicalName='${attribute}')/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$select=LogicalName&$expand=OptionSet($select=Options)`);
  const have = new Set((meta.OptionSet?.Options ?? []).map((o) => o.Value));
  const missing = options.filter((o) => !have.has(o.value));
  for (const o of missing) await dv.post("InsertOptionValue", { EntityLogicalName: entity, AttributeLogicalName: attribute, Value: o.value, Label: label(o.label), SolutionUniqueName: solution });
  return missing.length ? `added ${missing.length}` : `all ${options.length} already there`;
}

async function ensureLookup(dv, { lookup: [schema, referenced, referencing, lbl, relationship], solution }) {
  const logical = schema.toLowerCase();
  const exists = () => dv.get(`EntityDefinitions(LogicalName='${referencing}')/Attributes(LogicalName='${logical}')?$select=LogicalName`).then(() => true, () => false);
  if (await exists()) return "already there";
  const prefix = logical.split("_")[0];
  const body = {
    "@odata.type": "Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata",
    SchemaName: relationship ?? `${prefix}_${referenced}_${referencing}_${logical.replace(`${prefix}_`, "")}`,
    ReferencedEntity: referenced,
    ReferencingEntity: referencing,
    CascadeConfiguration: { Assign: "NoCascade", Delete: "RemoveLink", Merge: "NoCascade", Reparent: "NoCascade", Share: "NoCascade", Unshare: "NoCascade" },
    Lookup: { "@odata.type": "Microsoft.Dynamics.CRM.LookupAttributeMetadata", AttributeType: "Lookup", AttributeTypeName: { Value: "LookupType" }, SchemaName: schema, DisplayName: label(lbl), Description: label(prefix === "qnbn" ? `${lbl} (QNBN)` : lbl), RequiredLevel: REQUIRED_NONE },
  };
  try {
    await dv.request("POST", "RelationshipDefinitions", { body, headers: inSolution(solution), timeoutMs: 180_000 });
  } catch (error) {
    if (!(await exists())) throw error;
  }
  return "created";
}

/** An alternate key: created when missing, then its index is waited for a while (it builds in the background). */
async function ensureKey(dv, { key: [entity, logical, schema, lbl], solution }, { wait = sleep, waitMs = 120_000 } = {}) {
  const started = Date.now();
  let created = false;
  for (;;) {
    const keys = (await dv.get(`EntityDefinitions(LogicalName='${entity}')/Keys?$select=SchemaName,KeyAttributes,EntityKeyIndexStatus`)).value ?? [];
    const key = keys.find((k) => k.KeyAttributes?.length === 1 && k.KeyAttributes[0] === logical);
    if (!key && !created) {
      await dv.request("POST", `EntityDefinitions(LogicalName='${entity}')/Keys`, { body: { SchemaName: schema, DisplayName: label(lbl), KeyAttributes: [logical] }, headers: inSolution(solution), timeoutMs: 120_000 });
      created = true;
      continue;
    }
    if (key?.EntityKeyIndexStatus === "Active") return created ? "created and active" : "active";
    if (key?.EntityKeyIndexStatus === "Failed") throw new Error("its index failed: the column has duplicate values (fix them in Dynamics 365, then reactivate the key)");
    if (Date.now() - started > waitMs) return created ? "created: its index is still building" : "its index is still building";
    await wait(6000);
  }
}

async function ensureQueues(dv, { queues }) {
  const created = [];
  for (const q of queues) {
    if ((await dv.get(`queues?$select=queueid&$filter=${encodeURIComponent(`name eq ${odataString(q.name)}`)}`)).value?.length) continue;
    await dv.post("queues", { name: q.name, description: q.description, queueviewtype: 0 });
    created.push(q.name);
  }
  return created.length ? `created ${created.length}: ${created.join(", ")}` : `all ${queues.length} already there`;
}

async function ensureSubjects(dv, { root: title, titles }) {
  const subjects = (await dv.get("subjects?$select=subjectid,title,_parentsubject_value&$top=500")).value ?? [];
  let root = subjects.find((s) => s.title === title && !s._parentsubject_value)?.subjectid;
  const created = [];
  if (!root) {
    root = (await dv.post("subjects?$select=subjectid", { title, description: "The operations the AI agents run as cases" }, { Prefer: "return=representation" })).subjectid;
    created.push(title);
  }
  const have = new Set(subjects.filter((s) => s._parentsubject_value === root).map((s) => s.title));
  for (const t of titles.filter((x) => !have.has(x))) {
    await dv.post("subjects", { title: t, "parentsubject@odata.bind": `/subjects(${root})` });
    created.push(t);
  }
  return created.length ? `created ${created.length}: ${created.join(", ")}` : `all ${titles.length} already there`;
}

async function ensureCurrency(dv, { code, name, rate }) {
  if ((await dv.get(`transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq ${odataString(code)}`)).value?.length) return "already there";
  await dv.post("transactioncurrencies", { currencyname: name, isocurrencycode: code, currencysymbol: code, exchangerate: rate, currencyprecision: 2 });
  return "created";
}

/** The app's own role: create, read, write and append rights on the tables it adds, given to its application user. */
async function ensureRole(dv, { name, tables, extra }, { clientId }) {
  const user = (await dv.get(`systemusers?$select=systemuserid&$filter=applicationid eq ${clientId}`)).value?.[0];
  if (!user) throw new Error(`the app's application user (${clientId}) is not in this environment: the administrator adds it (step 1)`);
  const root = (await dv.get("businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value eq null")).value[0].businessunitid;
  let role = (await dv.get(`roles?$select=roleid&$filter=name eq ${odataString(name)} and _businessunitid_value eq ${root}`)).value?.[0];
  if (!role) role = { roleid: (await dv.post("roles", { name, description: "The AI Workforce app's identity: the tables it adds", "businessunitid@odata.bind": `/businessunits(${root})` })).id };
  const schemas = [];
  for (const logical of tables) {
    const t = await dv.get(`EntityDefinitions(LogicalName='${logical}')?$select=SchemaName`).catch(() => null);
    if (t?.SchemaName) schemas.push(t.SchemaName);
  }
  const names = [...schemas.flatMap((s) => ["Create", "Read", "Write", "Append", "AppendTo"].map((p) => `prv${p}${s}`)), ...extra];
  const privileges = [];
  for (let i = 0; i < names.length; i += 20) privileges.push(...((await dv.get(`privileges?$select=privilegeid,name&$filter=${names.slice(i, i + 20).map((n) => `name eq '${n}'`).join(" or ")}`)).value ?? []));
  if (privileges.length) await dv.post(`roles(${role.roleid})/Microsoft.Dynamics.CRM.AddPrivilegesRole`, { Privileges: privileges.map((p) => ({ PrivilegeId: p.privilegeid, Depth: "Global", BusinessUnitId: root })) });
  const assigned = (await dv.get(`systemusers(${user.systemuserid})/systemuserroles_association?$select=roleid&$filter=roleid eq ${role.roleid}`)).value?.length > 0;
  if (!assigned) await dv.post(`systemusers(${user.systemuserid})/systemuserroles_association/$ref`, { "@odata.id": `${dv.api}/roles(${role.roleid})` });
  return `${privileges.length} privileges on ${schemas.length} tables, ${assigned ? "already assigned" : "assigned"} to the app`;
}

const ENSURE = { solution: ensureSolution, table: ensureTable, columns: ensureColumns, options: ensureOptions, lookup: ensureLookup, key: ensureKey, queues: ensureQueues, subjects: ensureSubjects, currency: ensureCurrency, role: ensureRole };
const entityOf = (c) => ({ table: c.table?.logical, columns: c.entity, options: c.entity, lookup: c.lookup?.[2], key: c.key?.[0] })[c.type] ?? null;

/**
 * The steps that add what an environment lacks, in the plan's order: [{ id, label, needs, run(dv) }]. `needs`: the steps
 * of this run a step depends on (columns need their new table): when one fails, the step is skipped. A publish ends it.
 */
export function prepareSteps(plan, items, { clientId = null, wait } = {}) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const steps = [];
  const touched = new Set();
  for (const c of plan.components) {
    const item = byId.get(c.id);
    if (!item || item.fix !== "prepare" || !["missing", "partial", "unknown"].includes(item.status)) continue;
    if (c.type === "role" && !clientId) continue;
    const tables = [c.type === "columns" || c.type === "key" || c.type === "options" ? entityOf(c) : null, ...(c.type === "lookup" ? [c.lookup[1], c.lookup[2]] : [])].filter(Boolean);
    const needs = [...tables.map((t) => `table:${t}`), ...(c.type === "key" ? [`columns:${c.key[0]}`] : [])];
    steps.push({ id: c.id, label: item.label, needs, run: (dv) => ENSURE[c.type](dv, c, { clientId, wait }) });
    if (entityOf(c)) touched.add(entityOf(c));
  }
  if (touched.size) steps.push({ id: "publish", label: `Publish the changes (${touched.size} tables)`, needs: [], run: (dv) => dv.request("POST", "PublishXml", { body: { ParameterXml: `<importexportxml><entities>${[...touched].map((e) => `<entity>${e}</entity>`).join("")}</entities></importexportxml>` }, timeoutMs: 300_000 }).then(() => "published") });
  return steps;
}
