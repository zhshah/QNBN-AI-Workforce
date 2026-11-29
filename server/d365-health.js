// Whether each Dynamics 365 (Dataverse) environment answers, for every part of the app that reads or writes there: the
// hotel's sync, QNBN's sync, the Designer, the vendors and the CRM pages. An environment is known by its address, so one
// environment serving two roles (Sales and Customer Service at the same URL) is one environment here. One that does not
// answer (its name does not resolve, the connection is refused, reset or times out) is "reconnecting": that is logged
// once, its requests fail at once instead of retrying for 15 seconds each, and it is tried again in the background (after
// 30 seconds, then twice as long each time, at most every 5 minutes). Its first answer, even a refusal, makes it
// "connected" again (logged once) and "up" tells the syncs to write the changes that waited. Those changes wait where
// they were made (QNBN's sync, the mission cases, server/d365-outbox.js), which report how many here.
import { EventEmitter } from "node:events";
import { config } from "./config.js";

const RETRY = { firstMs: 30_000, maxMs: 5 * 60_000 };
// What a request without an answer fails with (undici's network errors and Node's socket errors).
const NETWORK = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|CERT_|certificate|socket hang up/i;
const REASON = [
  [/ENOTFOUND|EAI_AGAIN/i, "its address does not resolve"],
  [/ECONNREFUSED/i, "the connection is refused"],
  [/ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT/i, "the connection times out"],
  [/ECONNRESET|EPIPE|socket hang up|UND_ERR_SOCKET/i, "the connection drops"],
  [/CERT_|certificate/i, "its certificate is not accepted"],
];
const ROLE = { service: "Customer Service", sales: "Sales", contactCenter: "Contact Center" };

/** The error a request gets while its environment is reconnecting: it never reached Dynamics 365. */
export class DynamicsOffline extends Error {
  constructor(host, reason = null) {
    super(`Dynamics 365 is reconnecting: ${host} does not answer${reason ? ` (${reason})` : ""}`);
    this.name = "DynamicsOffline";
    this.offline = true;
    this.status = 503;
    this.expose = true;
  }
}

/** True when a request failed without an answer from Dynamics 365 (an answer, even a refusal, has an HTTP status). */
export function offline(error) {
  if (!error) return false;
  if (error.offline) return true;
  if (typeof error.status === "number") return false;
  const cause = error.cause ?? {};
  return /^fetch failed$/i.test(error.message ?? "") || NETWORK.test(`${error.code ?? ""} ${cause.code ?? ""} ${cause.message ?? ""}`);
}

/** A failure in a few words for the log ("ENOTFOUND") and the screens ("its address does not resolve"). */
function reasonOf(error) {
  const code = error?.cause?.code ?? error?.code ?? null;
  const text = `${code ?? ""} ${error?.cause?.message ?? ""} ${error?.message ?? ""}`;
  return { code: code ?? (offline(error) ? "no answer" : null), words: REASON.find(([pattern]) => pattern.test(text))?.[1] ?? "it does not answer" };
}

const hostOf = (key) => {
  try {
    return new URL(key).host;
  } catch {
    return key;
  }
};
const minutes = (ms) => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 90 * 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3_600_000)} h`);

class DynamicsHealth extends EventEmitter {
  #envs = new Map();
  #waiting = new Map();
  #probe = null;

  /** An environment's key: its address (https://org.crm4.dynamics.com), whatever role it serves. */
  key(url) {
    try {
      return new URL(String(url)).origin.toLowerCase();
    } catch {
      return String(url ?? "").trim().replace(/\/+$/, "").toLowerCase();
    }
  }

  /** The addresses of the environments this app uses, once each (D365_READ_URL for a read-only copy). */
  configured() {
    const urls = [config.dynamics.service, config.dynamics.sales, config.dynamics.contactCenter, process.env.D365_READ_URL?.trim()].filter(Boolean);
    return [...new Set(urls.map((url) => this.key(url)))];
  }

  #env(url) {
    const key = this.key(url);
    let env = this.#envs.get(key);
    if (!env) this.#envs.set(key, (env = { key, host: hostOf(key), state: "unknown", since: null, code: null, reason: null, tries: 0, nextTryAt: null, timer: null }));
    return env;
  }

  /** The roles an address serves, for the log ("Customer Service and Sales"). */
  #roles(key) {
    const roles = Object.entries(ROLE).filter(([role]) => config.dynamics[role] && this.key(config.dynamics[role]) === key).map(([, name]) => name);
    return roles.length ? `Dynamics 365 ${roles.join(" and ")}` : "Dynamics 365";
  }

  /** How an environment is checked again while it is reconnecting: (url) => a promise of one request, no retries. */
  probeWith(probe) {
    this.#probe = probe;
  }

  /** Requests to this environment fail at once: it did not answer and is being tried again in the background. */
  blocked(url) {
    return Boolean(url) && this.#envs.get(this.key(url))?.state === "reconnecting";
  }

  /** The error a request to a reconnecting environment fails with. */
  offlineError(url) {
    const env = this.#env(url);
    return new DynamicsOffline(env.host, env.code);
  }

  /** Dynamics 365 answered (any HTTP status): a reconnecting environment is connected again. */
  answered(url) {
    const env = this.#env(url);
    if (env.state === "connected") return;
    const was = env.state;
    const away = env.since ? Date.now() - Date.parse(env.since) : 0;
    clearTimeout(env.timer);
    Object.assign(env, { state: "connected", since: new Date().toISOString(), code: null, reason: null, tries: 0, nextTryAt: null, timer: null });
    if (was === "reconnecting") {
      const waiting = this.waiting();
      console.log(`[dynamics] ${this.#roles(env.key)} (${env.host}) answers again after ${minutes(away)}${waiting ? `: writing the ${waiting} change${waiting === 1 ? "" : "s"} that waited` : ""}`);
    }
    this.emit("change", env.key);
    this.emit("up", env.key, was);
  }

  /**
   * A request failed. Without an answer from Dynamics 365 the environment is reconnecting (logged once, then tried again
   * in the background); true in that case. Any other failure (a refusal, a missing table) is the caller's to report.
   */
  failed(url, error) {
    if (!offline(error) || error instanceof DynamicsOffline) return offline(error);
    const env = this.#env(url);
    const { code, words } = reasonOf(error);
    Object.assign(env, { code, reason: words });
    // Requests that were already on their way fail too: the background check stays as it was planned.
    if (env.state === "reconnecting") return true;
    Object.assign(env, { state: "reconnecting", since: new Date().toISOString(), tries: 0 });
    console.warn(`[dynamics] ${this.#roles(env.key)} (${env.host}) does not answer (${code}): the app goes on with its own records and writes the changes to Dynamics 365 when it answers again`);
    this.emit("change", env.key);
    this.#schedule(env);
    return true;
  }

  #schedule(env) {
    clearTimeout(env.timer);
    const wait = Math.min(RETRY.maxMs, RETRY.firstMs * 2 ** env.tries);
    env.tries += 1;
    env.nextTryAt = new Date(Date.now() + wait).toISOString();
    env.timer = setTimeout(() => this.#try(env), wait);
    env.timer.unref?.();
  }

  async #try(env) {
    env.timer = null;
    if (env.state !== "reconnecting") return;
    try {
      if (!this.#probe) throw new Error("No way to check the environment yet");
      await this.#probe(env.key);
      this.answered(env.key);
    } catch (error) {
      // An HTTP answer (even 401) means it is back; anything else (no answer, no token yet) is tried again later.
      if (typeof error?.status === "number" && !error.offline) return this.answered(env.key);
      if (offline(error)) Object.assign(env, { code: reasonOf(error).code, reason: reasonOf(error).words });
      if (env.state === "reconnecting") this.#schedule(env);
    }
  }

  /** A place where changes wait for Dynamics 365 reports how many: `count()` is asked each time. */
  track(name, count) {
    this.#waiting.set(name, count);
  }

  /** How many changes wait to be written to Dynamics 365, everywhere. */
  waiting() {
    let n = 0;
    for (const count of this.#waiting.values()) {
      try {
        n += Number(count()) || 0;
      } catch {
        // a counter that fails counts nothing
      }
    }
    return n;
  }

  /** What the screens show: the environments' state (the worst first), why, since when and how many changes wait. */
  view(urls = this.configured()) {
    const list = [...new Set(urls.filter(Boolean).map((url) => this.key(url)))].map((key) => this.#envs.get(key) ?? { key, host: hostOf(key), state: "unknown" });
    const away = list.filter((env) => env.state === "reconnecting");
    return {
      state: away.length ? "reconnecting" : !list.length ? "off" : list.every((env) => env.state === "connected") ? "connected" : "unknown",
      since: away[0]?.since ?? null,
      reason: away[0]?.reason ?? null,
      nextTryAt: away.map((env) => env.nextTryAt).filter(Boolean).sort()[0] ?? null,
      waiting: this.waiting(),
      environments: list.map(({ key, host, state, since = null, reason = null, nextTryAt = null }) => ({ url: key, host, roles: this.#roles(key), state, since, reason, nextTryAt })),
    };
  }

  /** Back to knowing nothing (tests). */
  reset() {
    for (const env of this.#envs.values()) clearTimeout(env.timer);
    this.#envs.clear();
  }
}

export const dynamicsHealth = new DynamicsHealth();
