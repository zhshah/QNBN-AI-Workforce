import { APPLIED_INTEGRATIONS, config, DEPLOYED_INTEGRATIONS, INTEGRATION_PATHS, INTEGRATIONS_FILE, integrationValues, ROLE_MODULES, RUNNING_INTEGRATIONS, withModules } from "./config.js";
import { Dataverse } from "./dataverse.js";
import { dynamics } from "./dynamics.js";
import { fabric, FabricClient, kqlErrorText } from "./fabric.js";
import { moduleState } from "./integration-modules.js";
import { readJson, settle, writeQueue } from "./store.js";

/**
 * Admin › Integrations: the customer's own Dynamics 365 environments and Microsoft Fabric Eventhouse, set up in the app
 * instead of the deployment's settings. An administrator enters the environment URLs or the Eventhouse's query URI and
 * databases, tests them with the app's own identity (no keys or secrets: Dynamics 365 knows the app as an application
 * user, Fabric as a workspace member) and saves them; the app restarts once to apply them everywhere (config.js reads
 * them at start). "Use the deployment's settings" goes back to what the deployment set. The guided setup around them (the
 * request to the customer's administrators, readiness, preparing an environment, data sources) is server/integration-setup.js;
 * the Dynamics 365 modules' switches and places are kept here too (server/integration-modules.js says what they mean).
 */

const KINDS = ["dynamics", "fabric"];
const D365_URL = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.crm\d{0,2}\.dynamics\.com$/i;
const KUSTO_URI = /^https:\/\/[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)*\.kusto\.(fabric\.microsoft\.com|windows\.net)$/i;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATABASE = /^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,259}$/;
const RESTART_DELAY_MS = 1500;
const trimSlash = (url) => url.replace(/\/+$/, "");
const line = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
const bad = (message, status = 400, errors = null) => Object.assign(new Error(message), { status, ...(errors ? { errors } : {}) });

/** The fields of each connection, as the Admin page shows them. */
export const FIELDS = {
  dynamics: [
    { key: "service", label: "Customer Service environment", hint: "e.g. https://contoso.crm4.dynamics.com · cases, bookings, the AI's conversations and the records the agents read", kind: "d365" },
    { key: "sales", label: "Sales environment", hint: "Optional · accounts, the pipeline and the opportunities the agents win (often the same environment)", kind: "d365" },
    { key: "contactCenter", label: "Contact Center environment", hint: "Optional · where hand-offs to people go when it is set", kind: "d365" },
    { key: "handoffs", label: "Hand-offs to people go to", hint: "Which environment receives the AI's hand-offs", kind: "choice", options: [["", "Contact Center when it is set, else none"], ["service", "Customer Service"], ["contactCenter", "Contact Center"]] },
  ],
  fabric: [
    { key: "queryUri", label: "Eventhouse query URI", hint: "e.g. https://trd-xxxx.z5.kusto.fabric.microsoft.com (the Eventhouse's Query URI in Fabric)", kind: "kusto" },
    { key: "database", label: "KQL database", hint: "The app's operational data (missions, conversations, telemetry), e.g. HotelOps", kind: "database" },
    { key: "databaseTelecom", label: "KQL database for Telecommunications", hint: "Optional · the Telecommunications edition's own database, e.g. NetworkOps", kind: "database" },
    { key: "workspaceName", label: "Workspace name", hint: "Optional · shown on the Fabric pages", kind: "text" },
    { key: "workspaceId", label: "Workspace ID", hint: "Optional · links into the Fabric portal", kind: "guid" },
    { key: "eventhouseId", label: "Eventhouse ID", hint: "Optional · links into the Fabric portal", kind: "guid" },
    { key: "databaseId", label: "KQL database ID", hint: "Optional · links into the Fabric portal", kind: "guid" },
    { key: "databaseIdTelecom", label: "Telecommunications database ID", hint: "Optional · links into the Fabric portal", kind: "guid" },
    { key: "dashboardId", label: "Real-Time Dashboard ID", hint: "Optional · links into the Fabric portal", kind: "guid" },
    { key: "querysetId", label: "KQL queryset ID", hint: "Optional · links into the Fabric portal", kind: "guid" },
  ],
};

/** A connection's values, checked: every problem listed (the form shows them all). */
export function checkValues(kind, input) {
  if (!KINDS.includes(kind)) throw bad("Unknown integration", 404);
  const values = {};
  const errors = [];
  for (const f of FIELDS[kind]) {
    let value = line(input?.[f.key], 300);
    if (f.kind === "d365" || f.kind === "kusto") value = trimSlash(value);
    if (value) {
      if (f.kind === "d365" && !D365_URL.test(value)) errors.push(`${f.label}: an environment URL like https://contoso.crm.dynamics.com`);
      if (f.kind === "kusto" && !KUSTO_URI.test(value)) errors.push(`${f.label}: the Eventhouse's query URI, https://… .kusto.fabric.microsoft.com`);
      if (f.kind === "guid" && !GUID.test(value)) errors.push(`${f.label}: an ID like 00000000-0000-0000-0000-000000000000`);
      if (f.kind === "database" && !DATABASE.test(value)) errors.push(`${f.label}: letters, digits, spaces, dots, dashes or underscores`);
      if (f.kind === "choice" && !f.options.some(([v]) => v === value)) errors.push(`${f.label}: one of the choices`);
      if (f.kind === "text" && value.length > 120) errors.push(`${f.label}: up to 120 characters`);
    }
    values[f.key] = f.kind === "guid" ? value.toLowerCase() : value;
  }
  if (kind === "fabric" && Boolean(values.queryUri) !== Boolean(values.database || values.databaseTelecom)) errors.push("The query URI and a KQL database go together: both, or neither (Fabric off)");
  if (kind === "dynamics" && values.handoffs === "contactCenter" && !values.contactCenter) errors.push("Hand-offs to Contact Center need its environment URL");
  if (kind === "dynamics" && values.handoffs === "service" && !values.service) errors.push("Hand-offs to Customer Service need its environment URL");
  if (errors.length) throw bad(errors.join(" · "), 400, errors);
  return values;
}

/** Why a connection test failed, with what to do about it. */
export function connectionAdvice(kind, error, identity) {
  const status = error.status ?? error.httpStatus ?? null;
  const app = identity.clientId ? `app ID ${identity.clientId}` : "the app's identity";
  if (status === 401 || status === 403) {
    return kind === "dynamics"
      ? `The environment does not know the app (HTTP ${status}). In the Power Platform admin center: Environments › this environment › Settings › Users + permissions › Application users › New app user: add ${app} with a security role (e.g. System Administrator, or the role your team prepared).`
      : `Fabric refused the app (HTTP ${status}). In the Fabric workspace: Manage access › add the app's identity (${app}) as Contributor; or on the database: .add database ['<name>'] admins ('aadapp=${identity.clientId ?? "<app id>"};${identity.tenantId ?? "<tenant id>"}').`;
  }
  if (/ENOTFOUND|getaddrinfo|EAI_AGAIN/i.test(`${error.code ?? ""} ${error.cause?.code ?? ""} ${error.message}`)) return "No service answers at this address: check it, and that the app's network reaches it (private endpoint or firewall rule).";
  if (/timeout|aborted/i.test(`${error.name} ${error.message}`)) return "No answer in 15 seconds: check the address and that the app's network reaches it.";
  return null;
}

class IntegrationSettings {
  #saved = null;
  #write = writeQueue(INTEGRATIONS_FILE, "integrations");
  #restartAt = null;
  // Replaced by the tests: what a test of each system calls.
  probe = {
    dynamics: (url) => new Dataverse(url).request("GET", "WhoAmI", { probe: true, timeoutMs: 15_000 }),
    fabric: (queryUri, database) => new FabricClient({ queryUri, database }).query("print ok = 1", { timeoutMs: 15_000 }),
  };
  exit = (code) => process.exit(code);

  async load() {
    const data = await readJson(INTEGRATIONS_FILE);
    this.#saved = data?.version === 1 ? data : { version: 1 };
    this.#share();
  }

  // The modules' switches and places, and the Dynamics 365 connection they share by default, for whoever reads them.
  #share() {
    moduleState.use({ modules: this.#saved?.modules ?? {}, dynamics: this.#savedOf("dynamics")?.values ?? null });
  }

  #savedOf(kind) {
    const own = this.#saved?.[kind];
    return own?.values ? own : null;
  }

  /** The app's own identity, as Dynamics 365 and Fabric are told about it. */
  identity() {
    return { clientId: process.env.AZURE_CLIENT_ID?.trim() || null, tenantId: config.tenantId ?? null, kind: config.hosted ? "managed identity" : "the Azure sign-in on this computer" };
  }

  /**
   * Whether the saved connection differs from the one the app runs with (it applies at the next start): for Dynamics 365,
   * with the environments of the apps switched off in Modules left empty, as the next start leaves them.
   */
  pending(kind) {
    const saved = this.#savedOf(kind);
    const running = RUNNING_INTEGRATIONS[kind];
    let next = saved ? { ...DEPLOYED_INTEGRATIONS[kind], ...saved.values } : DEPLOYED_INTEGRATIONS[kind];
    if (kind === "dynamics") next = withModules(next, this.#saved?.modules);
    return Object.keys(INTEGRATION_PATHS[kind]).some((k) => String(next[k] ?? "") !== String(running[k] ?? ""));
  }

  /** The connection the guided setup works on: the one saved here (it applies at the next start), else the running one. */
  current(kind) {
    if (!KINDS.includes(kind)) throw bad("Unknown integration", 404);
    return { ...integrationValues(kind), ...(this.#savedOf(kind)?.values ?? {}) };
  }

  /**
   * An administrator's word that an environment (a Dynamics 365 URL) or a KQL database (query URI and name) holds no
   * production data, where Dataverse can't say what it is: kept with the connections, by environment, so it stays with
   * that environment whatever is saved or reset; null when nobody gave it.
   */
  nonProduction(kind, target) {
    return this.#saved?.nonProduction?.[`${kind} ${String(target).toLowerCase()}`] ?? null;
  }

  async confirmNonProduction(kind, target, identity) {
    if (!KINDS.includes(kind)) throw bad("Unknown integration", 404);
    const entry = { at: new Date().toISOString(), by: identity?.name ?? null };
    this.#saved = { version: 1, ...this.#saved, nonProduction: { ...(this.#saved?.nonProduction ?? {}), [`${kind} ${String(target).toLowerCase()}`]: entry } };
    await this.#write(JSON.stringify(this.#saved, null, 1));
    return entry;
  }

  async withdrawNonProduction(kind, target) {
    const { [`${kind} ${String(target).toLowerCase()}`]: _gone, ...rest } = this.#saved?.nonProduction ?? {};
    this.#saved = { version: 1, ...this.#saved, nonProduction: rest };
    await this.#write(JSON.stringify(this.#saved, null, 1));
  }

  view() {
    const running = { dynamics: integrationValues("dynamics"), fabric: integrationValues("fabric") };
    const d = dynamics.status?.() ?? {};
    const stats = fabric.stats;
    const out = {
      identity: this.identity(),
      restart: { automatic: config.hosted, at: this.#restartAt },
    };
    for (const kind of KINDS) {
      const saved = this.#savedOf(kind);
      out[kind] = {
        fields: FIELDS[kind].map((f) => ({ ...f, running: running[kind][f.key] ?? "", saved: saved ? (saved.values[f.key] ?? "") : null, deployment: DEPLOYED_INTEGRATIONS[kind][f.key] ?? "" })),
        source: APPLIED_INTEGRATIONS[kind] ? "app" : "deployment",
        savedAt: saved?.savedAt ?? null,
        savedBy: saved?.savedBy ?? null,
        appliedAt: APPLIED_INTEGRATIONS[kind]?.savedAt ?? null,
        pending: this.pending(kind),
      };
    }
    out.dynamics.status = { enabled: Boolean(dynamics.enabled), environments: Object.entries(d.environments ?? {}).map(([key, e]) => ({ key, label: e.label ?? key, url: e.url ?? null, ok: e.ok ?? null, error: e.error ?? null, reconnecting: Boolean(e.reconnecting) })) };
    // The environments whose app is switched off in Modules (left empty from the next start, whatever Connect holds).
    out.dynamics.switchedOff = Object.entries(ROLE_MODULES).filter(([, id]) => !moduleState.switched(id)).map(([role]) => role);
    out.fabric.status = { enabled: fabric.enabled, database: fabric.database || null, rows: stats.rows, lastAt: stats.lastAt, lastError: stats.lastError, lastErrorAt: stats.lastErrorAt };
    return out;
  }

  /** The modules' switches and places as saved (Admin › Integrations › Modules, server/integration-modules.js). */
  modules() {
    return this.#saved?.modules ?? {};
  }

  /** Keeps the modules' switches and places: the read-only modules follow at once, the others at the next start. */
  async saveModules(modules) {
    this.#saved = { version: 1, ...this.#saved, modules };
    await this.#write(JSON.stringify(this.#saved, null, 1));
    this.#share();
    return this.modules();
  }

  /** Tries the connection with the app's identity: every environment or database answers, or says what to do. */
  async test(kind, input) {
    const values = checkValues(kind, input);
    const identity = this.identity();
    const checks = [];
    if (kind === "dynamics") {
      for (const f of FIELDS.dynamics.filter((x) => x.kind === "d365" && values[x.key])) {
        const started = Date.now();
        try {
          const who = await this.probe.dynamics(values[f.key]);
          checks.push({ target: f.label, url: values[f.key], ok: true, ms: Date.now() - started, detail: who?.UserId ? `The app is the environment's application user ${who.UserId}` : "The environment answered" });
        } catch (error) {
          checks.push({ target: f.label, url: values[f.key], ok: false, ms: Date.now() - started, detail: String(error.message ?? error).slice(0, 240), advice: connectionAdvice(kind, error, identity) });
        }
      }
    } else {
      for (const key of ["database", "databaseTelecom"].filter((k) => values[k])) {
        const started = Date.now();
        try {
          await this.probe.fabric(values.queryUri, values[key]);
          checks.push({ target: `KQL database ${values[key]}`, url: values.queryUri, ok: true, ms: Date.now() - started, detail: "The Eventhouse answered a query with the app's identity" });
        } catch (error) {
          checks.push({ target: `KQL database ${values[key]}`, url: values.queryUri, ok: false, ms: Date.now() - started, detail: (error.body ? kqlErrorText(error) : String(error.message ?? error)).slice(0, 240), advice: connectionAdvice(kind, error, identity) });
        }
      }
    }
    if (!checks.length) return { kind, ok: true, checks, detail: kind === "dynamics" ? "No environment: Dynamics 365 is off" : "No Eventhouse: Fabric is off" };
    return { kind, ok: checks.every((c) => c.ok), checks };
  }

  /** Saves a connection; it applies when the app restarts (apply). */
  async save(kind, input, identity) {
    const values = checkValues(kind, input);
    this.#saved = { version: 1, ...this.#saved, [kind]: { values, savedAt: new Date().toISOString(), savedBy: identity?.name ?? null } };
    await this.#write(JSON.stringify(this.#saved, null, 1));
    this.#share();
    return this.view();
  }

  /** Back to the deployment's settings for a connection (from the next start). */
  async reset(kind) {
    if (!KINDS.includes(kind)) throw bad("Unknown integration", 404);
    const { [kind]: _gone, ...rest } = this.#saved ?? { version: 1 };
    this.#saved = { ...rest, version: 1 };
    await this.#write(JSON.stringify(this.#saved, null, 1));
    this.#share();
    return this.view();
  }

  /**
   * Applies what was saved: the hosted app finishes its writes and restarts (Container Apps starts it again within a
   * minute, and every console reconnects by itself); a copy on a laptop is restarted by whoever runs it. `busy()` counts
   * the phone calls and avatar conversations in progress: a restart would cut them off, so it waits until they end.
   */
  async apply({ busy = () => 0 } = {}) {
    if (!KINDS.some((k) => this.pending(k))) throw bad("Nothing new to apply: the app already runs with these connections", 409);
    if (!config.hosted && process.env.INTEGRATIONS_RESTART !== "on") return { restarting: false, message: "Saved. Restart the app on this computer to use the new connections." };
    if (this.#restartAt) return { restarting: true, at: this.#restartAt, message: "The app is already restarting" };
    const calls = busy();
    if (calls) throw Object.assign(bad(`${calls === 1 ? "A call is" : `${calls} calls are`} in progress: applying restarts the app and would end ${calls === 1 ? "it" : "them"}. Apply when ${calls === 1 ? "it has" : "they have"} ended (the saved connections wait).`, 409), { calls });
    this.#restartAt = new Date(Date.now() + RESTART_DELAY_MS).toISOString();
    setTimeout(async () => {
      console.log("[integrations] restarting to apply the connections saved in Admin › Integrations");
      await settle().catch(() => {});
      this.exit(0);
    }, RESTART_DELAY_MS);
    return { restarting: true, at: this.#restartAt, message: "The app restarts now to apply the connections: the console reconnects by itself in about a minute." };
  }
}

export const integrationSettings = new IntegrationSettings();
