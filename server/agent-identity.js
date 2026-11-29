// Microsoft Entra Agent ID for the AI agents registered in Microsoft Agent 365 (scripts/agent365-register.ps1): an agent
// acts only while the organisation's own Microsoft Entra still issues its agent identity a token. Every minute (and on
// demand), for each agent mapped to its agent identity, the app asks Entra for a token as that identity: its blueprint's
// credential first (client credentials for the agent identity, fmi_path), then the exchange for the agent identity's
// own token. While Entra issues it, the agent works. When the organisation's IT disables the agent identity or its
// blueprint (Entra admin center › Agents), blocks it with a Conditional Access policy or deletes it, Entra refuses, and
// the agent is blocked here too, wherever it is asked: everything it would do is denied (agent-access.js), plans leave it
// out and it says so. A check that fails for any other reason (the network, an expired secret, throttling) never blocks
// an agent: it is shown and tried again. No token is kept: each check only asks whether Entra still issues one.
// Settings: AGENT365_TENANT_ID, AGENT365_AGENTS (each agent's registry name, blueprint and identity) and AGENT365_SECRETS
// (each blueprint's client secret, a secret of the container app); scripts/agent365-connect.ps1 sets them. A registration
// is an agent's while the agent carries its registry name: "QNBN-Karim" is Karim while QNBN's edition runs (in the
// Banking edition he is "AlThurayaBank-Karim", registered or not on his own).
import { EventEmitter } from "node:events";
import { config } from "./config.js";
import { AGENTS } from "./personas.js";
import { rebrand } from "./rebrand.js";

const CHECK_MS = 60_000;
// Two checks closer than this share one run (a "Check now" right after the minute's check).
const FRESH_MS = 5_000;
const TIMEOUT_MS = 10_000;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LABEL = {
  disabled: (a, target) => `${a.name} ${target === "blueprint" ? "Blueprint" : "Identity"} is disabled in Microsoft Entra`,
  "conditional access": (a) => `a Conditional Access policy blocks ${a.name} Identity`,
  deleted: (a, target) => `${a.name} ${target === "blueprint" ? "Blueprint" : "Identity"} no longer exists in Microsoft Entra`,
};

const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const firstName = (key) => String(AGENTS[key]?.name ?? key).split(" ")[0];

/**
 * An AI agent's name in Microsoft Agent 365, as scripts/agent365-register.ps1 registers it (the same rule there): the
 * product's words without "AI Workforce", then the agent's name ("QNBN-Layla", "AlThurayaBank-Noor"). Its blueprint,
 * Microsoft Entra agent identity and registration are "<name> Blueprint", "<name> Identity" and "<name> Agent".
 */
export function registryName(product, name) {
  const words = String(product ?? "").replace(/\bAI Workforce\b/gi, "").split(/[^A-Za-z0-9]+/).filter(Boolean);
  const prefix = words.map((w) => w[0].toUpperCase() + w.slice(1)).join("") || "Workforce";
  return `${prefix}-${String(name ?? "").replace(/[^A-Za-z0-9]/g, "") || "Agent"}`;
}

/**
 * What Entra's refusal means: "blocked" when the organisation stopped the agent (its identity or blueprint disabled, a
 * Conditional Access policy, deleted), else "unknown" (a fault of the check, never a reason to stop an agent).
 * `target`: the identity or the blueprint, from the application the answer names.
 */
export function classify(status, body, agent, stage) {
  const codes = Array.isArray(body?.error_codes) ? body.error_codes : [];
  const text = String(body?.error_description ?? "").split(/\r?\n/)[0];
  const target = text.includes(agent.identity) ? "identity" : text.includes(agent.blueprint) ? "blueprint" : stage;
  // A wrong or expired secret is the check's fault, whatever the text says.
  if (codes.some((c) => [7000215, 7000222, 7000221].includes(c))) return { state: "unknown", why: "credential", detail: `${agent.name} Blueprint's client secret is invalid or expired: run scripts/agent365-connect.ps1 again` };
  if (codes.includes(53003) || /conditional access/i.test(text)) return { state: "blocked", why: "conditional access", target: "identity" };
  if (codes.includes(7000112) || /\bis disabled\b/i.test(text)) return { state: "blocked", why: "disabled", target };
  if (codes.includes(700016) || /was not found in the directory|has been deleted/i.test(text)) return { state: "blocked", why: "deleted", target };
  return { state: "unknown", why: "error", detail: clip(text.replace(/^AADSTS\d+:\s*/, ""), 200) || `Microsoft Entra answered HTTP ${status}` };
}

/** The settings, checked: the tenant and each registered agent (key, registry name, blueprint, identity) with its secret. */
export function settingsFrom({ tenantId, agents, secrets } = {}) {
  const tenant = GUID.test(tenantId ?? "") ? tenantId.toLowerCase() : "";
  const list = (Array.isArray(agents?.agents) ? agents.agents : [])
    .map((a) => ({ key: clip(a?.key, 40), name: clip(rebrand(String(a?.name ?? "")), 60), blueprint: String(a?.blueprint ?? "").toLowerCase(), identity: String(a?.identity ?? "").toLowerCase() }))
    .filter((a) => a.key && a.name && GUID.test(a.blueprint) && GUID.test(a.identity));
  const keys = new Map(Object.entries(secrets && typeof secrets === "object" ? secrets : {}).map(([id, s]) => [String(id).toLowerCase(), String(s ?? "")]));
  return { tenant, agents: list, secrets: keys };
}

class AgentIdentity extends EventEmitter {
  #settings = settingsFrom(config.agent365);
  #status = new Map();
  #timer = null;
  #run = null;
  #runAt = 0;
  #checkedAt = null;
  #fetch = (url, options) => fetch(url, options);

  /** For the tests: other settings, another fetch. */
  configure(settings) {
    this.#settings = settingsFrom(settings);
    this.#status.clear();
    this.#checkedAt = null;
    this.#runAt = 0;
  }

  useFetch(fn) {
    this.#fetch = fn;
  }

  get enabled() {
    return Boolean(this.#settings.tenant && this.#settings.agents.length);
  }

  /** Whether a registration is its agent's now: the agent exists and carries the registry name it was registered with. */
  #live(a) {
    return Boolean(AGENTS[a.key]) && registryName(config.hotel.product, AGENTS[a.key].name) === a.name;
  }

  /** Whether any registration applies now (the edition its agents were registered in runs). */
  get applies() {
    return this.enabled && this.#settings.agents.some((a) => this.#live(a));
  }

  #agent(key) {
    const a = this.#settings.agents.find((x) => x.key === key) ?? null;
    return a && this.#live(a) ? a : null;
  }

  /** Null, or why the organisation's IT has blocked this agent (for agent-access.js, plans and the agent's own words). */
  blocked(key) {
    if (!this.#agent(key)) return null;
    const s = this.#status.get(key);
    return s?.state === "blocked" ? { reason: s.reason, detail: s.detail, why: s.why, since: s.since } : null;
  }

  /** One agent's status: active, blocked, unknown (not checked yet, or the check failed) or unregistered. */
  status(key) {
    const a = this.#agent(key);
    if (!a) return { state: "unregistered", name: null };
    const s = this.#status.get(key);
    return { state: s?.state ?? "unknown", name: a.name, identity: a.identity, why: s?.why ?? null, reason: s?.reason ?? null, detail: s?.detail ?? null, checkedAt: s?.checkedAt ?? null, since: s?.since ?? null };
  }

  view() {
    const agents = this.#settings.agents.filter((a) => this.#live(a)).map((a) => ({ key: a.key, ...this.status(a.key) }));
    return {
      enabled: this.enabled,
      applies: this.applies,
      tenant: this.#settings.tenant || null,
      registered: this.#settings.agents.length,
      checkedAt: this.#checkedAt,
      every: CHECK_MS / 1000,
      counts: { registered: agents.length, active: agents.filter((a) => a.state === "active").length, blocked: agents.filter((a) => a.state === "blocked").length, unknown: agents.filter((a) => a.state === "unknown").length },
      agents,
    };
  }

  /**
   * Asks Entra for each live agent identity's token now; resolves with the view. Concurrent checks share one run, and so
   * does one within seconds of the last (a "Check now" right after the minute's check) unless `force`.
   */
  check({ force = false } = {}) {
    if (!this.applies) return Promise.resolve(this.view());
    if (this.#run) return this.#run;
    if (!force && Date.now() - this.#runAt < FRESH_MS) return Promise.resolve(this.view());
    this.#runAt = Date.now();
    this.#run = Promise.all(this.#settings.agents.filter((a) => this.#live(a)).map((a) => this.#checkOne(a)))
      .then(() => {
        this.#checkedAt = new Date().toISOString();
        return this.view();
      })
      .finally(() => {
        this.#run = null;
      });
    return this.#run;
  }

  async #checkOne(a) {
    const before = this.#status.get(a.key);
    let verdict;
    try {
      verdict = await this.#tokenAs(a);
    } catch (error) {
      verdict = { state: "unknown", why: "error", detail: clip(`Microsoft Entra could not be reached: ${error.message}`, 200) };
    }
    const at = new Date().toISOString();
    const label = verdict.state === "blocked" ? LABEL[verdict.why](a, verdict.target) : null;
    const reason = label ? `blocked by IT in Microsoft Entra Agent ID (${label}): ${firstName(a.key)} can't act until it is enabled again` : null;
    const detail = verdict.detail ?? label;
    const since = before?.state === verdict.state ? before.since : at;
    this.#status.set(a.key, { state: verdict.state, why: verdict.why ?? null, reason, detail, checkedAt: at, since });
    if (before?.state !== verdict.state) this.emit("change", { key: a.key, name: a.name, agent: firstName(a.key), from: before?.state ?? null, to: verdict.state, reason, detail });
  }

  async #post(form) {
    const r = await this.#fetch(`https://login.microsoftonline.com/${this.#settings.tenant}/oauth2/v2.0/token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString(), signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await r.json().catch(() => ({}));
    return { ok: r.ok && typeof body.access_token === "string", status: r.status, body };
  }

  /** Entra's answer for this agent: its blueprint asks for the agent identity, then the agent identity for its own token. */
  async #tokenAs(a) {
    const secret = this.#settings.secrets.get(a.blueprint);
    if (!secret) return { state: "unknown", why: "credential", detail: `No client secret for ${a.name} Blueprint in AGENT365_SECRETS: run scripts/agent365-connect.ps1` };
    const exchange = await this.#post({ client_id: a.blueprint, client_secret: secret, scope: "api://AzureADTokenExchange/.default", grant_type: "client_credentials", fmi_path: a.identity });
    if (!exchange.ok) return classify(exchange.status, exchange.body, a, "blueprint");
    const own = await this.#post({ client_id: a.identity, client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: exchange.body.access_token, scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" });
    if (!own.ok) return classify(own.status, own.body, a, "identity");
    return { state: "active" };
  }

  start() {
    if (!this.enabled || this.#timer) return;
    this.check().catch(() => {});
    this.#timer = setInterval(() => this.check().catch(() => {}), CHECK_MS);
    this.#timer.unref?.();
  }

  stop() {
    clearInterval(this.#timer);
    this.#timer = null;
  }
}

export const agentIdentity = new AgentIdentity();
