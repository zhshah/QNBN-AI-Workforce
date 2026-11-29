import { getToken } from "./azure.js";
import { dynamicsHealth } from "./d365-health.js";

const RETRIES = 4;
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** An OData string literal ('O''Brien'). */
export const odataString = (value) => `'${String(value).replace(/'/g, "''")}'`;

export class DataverseError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** One Dataverse (Dynamics 365) environment's Web API, reached with the app's Microsoft Entra identity: no keys. */
export class Dataverse {
  constructor(url) {
    this.url = url.replace(/\/+$/, "");
    this.api = `${this.url}/api/data/v9.2`;
  }

  /** `probe`: the background check of an environment that stopped answering (one try, reported by its caller). */
  async request(method, path, { body, headers = {}, timeoutMs = 30_000, probe = false } = {}) {
    // The environment did not answer a moment ago: fail at once, it is tried again in the background (server/d365-health.js).
    if (!probe && dynamicsHealth.blocked(this.url)) throw dynamicsHealth.offlineError(this.url);
    const url = path.startsWith("https://") ? path : `${this.api}/${path}`;
    for (let attempt = 0; ; attempt++) {
      let response;
      try {
        response = await fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${await getToken(`${this.url}/.default`)}`,
            Accept: "application/json",
            "OData-MaxVersion": "4.0",
            "OData-Version": "4.0",
            ...(body === undefined ? {} : { "Content-Type": "application/json; charset=utf-8" }),
            ...headers,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        // Tried again unless another request found meanwhile that the environment does not answer.
        if (!probe && attempt < RETRIES && !dynamicsHealth.blocked(this.url)) {
          await sleep(1000 * 2 ** attempt);
          continue;
        }
        if (!probe) dynamicsHealth.failed(this.url, error);
        throw error;
      }
      if (!probe) dynamicsHealth.answered(this.url);
      // Service protection limits and transient errors: wait as long as Dataverse asks.
      if (!probe && RETRY_STATUS.has(response.status) && attempt < RETRIES) {
        await sleep(Math.min(Number(response.headers.get("retry-after")) || 2 ** (attempt + 1), 60) * 1000);
        continue;
      }
      const text = await response.text();
      if (!response.ok) {
        let code = null;
        let message = text.slice(0, 400);
        try {
          ({ code, message } = JSON.parse(text).error);
        } catch {
          // not JSON: keep the raw text
        }
        throw new DataverseError(response.status, code, `${method} ${url.replace(this.api, "").split("?")[0]}: HTTP ${response.status} ${message}`);
      }
      if (text) return JSON.parse(text);
      return { id: response.headers.get("OData-EntityId")?.match(/\(([0-9a-f-]{36})\)\s*$/i)?.[1] ?? null };
    }
  }

  get(path, headers) {
    return this.request("GET", path, { headers });
  }

  post(path, body, headers) {
    return this.request("POST", path, { body, headers });
  }

  patch(path, body, headers) {
    return this.request("PATCH", path, { body, headers });
  }

  delete(path) {
    return this.request("DELETE", path);
  }

  /** Every row of a query, following the server's paging links. */
  async list(path, headers) {
    const rows = [];
    for (let next = path; next; ) {
      const page = await this.get(next, headers);
      rows.push(...(page.value ?? []));
      next = page["@odata.nextLink"] ?? null;
    }
    return rows;
  }
}

// A reconnecting environment is checked with one light request (any answer, even a refusal, means it is back).
dynamicsHealth.probeWith((url) => new Dataverse(url).request("GET", "WhoAmI", { probe: true, timeoutMs: 15_000 }));
