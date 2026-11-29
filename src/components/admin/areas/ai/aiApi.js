import { useCallback, useEffect, useRef } from "react";
import { apiRequest, useLive } from "../../../../api.js";

/**
 * Admin › AI control center's calls to the server (server/routes/ai-control.js, Global Administrators only) and the
 * figures' formats. The settings themselves (Workloads, Models, Budget, Prices, Voice, Controls) are saved with the
 * settings API like every Admin group.
 */

const get = (path) => apiRequest(path);
const post = (path, body) => apiRequest(path, { method: "POST", body: JSON.stringify(body ?? {}) });
const query = (params) => {
  const q = new URLSearchParams(Object.entries(params ?? {}).filter(([, v]) => v != null && v !== ""));
  return q.toString() ? `?${q}` : "";
};

export const aiApi = {
  /** Spend, budget, health, models, voice, controls and what needs a look, at a glance. */
  overview: () => get("/api/ai/overview"),
  /** Usage over a period ("today", "7d", "30d", "month", "last-month", "90d", "12m") by "workload", "model", "agent", "user", "via", "day" or "hour". */
  usage: (period = "month", by = "workload") => get(`/api/ai/usage${query({ period, by })}`),
  /** The latest AI calls (figures only), newest first. */
  calls: (filters = {}) => get(`/api/ai/calls${query({ limit: 200, ...filters })}`),
  /** Every part of the app that uses AI, with its policy and figures, and the models it may use. */
  workloads: () => get("/api/ai/workloads"),
  /** The models (built-in and added) with their state, and the deployments found in Azure (`refresh` reads Azure again). */
  models: (refresh = false) => get(`/api/ai/models${query({ refresh: refresh ? "1" : "" })}`),
  /** A short test of a model: { ref } (a model's ID) or { endpoint, deployment } (before it is added). */
  testModel: (target) => post("/api/ai/models/test", target),
  /** Opens and closes a Voice Live session with the current settings. */
  testVoice: () => post("/api/ai/voice/test"),
  /** Azure's list prices for a model in a region (the Azure Retail Prices API). */
  lookupPrices: (q, region = "") => get(`/api/ai/prices/lookup${query({ q, region })}`),
  /** What Azure billed this month for the AI resources (Azure Cost Management), when the app may read it. */
  azureCost: (refresh = false) => get(`/api/ai/azure-cost${query({ refresh: refresh ? "1" : "" })}`),
  /** One prompt on up to three models side by side: { prompt, system, models: [ids], maxTokens, reasoningEffort, temperature }. */
  playground: (body) => post("/api/ai/playground", body),
  /** Recommendations from the figures (no AI). */
  advisor: () => get("/api/ai/advisor"),
  /** Ideas from the AI advisor, from the usage figures only: { question }. */
  brainstorm: (question = "") => post("/api/ai/advisor/brainstorm", { question }),
  /** The usage of a period as a CSV file's address. */
  csvUrl: (period = "month", by = "workload") => `/api/ai/usage.csv${query({ period, by })}`,
};

// The tabs with changes not saved yet (their Save bars say so): the shell asks before another tab replaces one.
const unsaved = new Set();
export const unsavedChanges = {
  set(key, dirty) {
    if (dirty) unsaved.add(key);
    else unsaved.delete(key);
  },
  any: () => unsaved.size > 0,
};

// ---- formats ----

const nf = (digits = 0) => new Intl.NumberFormat("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });

/** Money from US dollars in the currency chosen in Budget: "QAR 1,234", "USD 12.30"; an amount under a hundredth keeps two significant digits ("QAR 0.00042"). */
export function money(usd, currency = { code: "QAR", qarPerUsd: 3.64 }) {
  const value = Number(usd) || 0;
  const code = currency?.code === "USD" ? "USD" : "QAR";
  const amount = code === "QAR" ? value * (Number(currency?.qarPerUsd) || 3.64) : value;
  const size = Math.abs(amount);
  if (size > 0 && size < 0.01) return `${code} ${amount.toLocaleString("en-US", { maximumSignificantDigits: 2 })}`;
  return `${code} ${nf(size >= 100 || size === 0 ? 0 : 2).format(amount)}`;
}

/** Tokens in short: 950, 12.4K, 3.1M, 1.2B. */
export function tokens(n) {
  const v = Number(n) || 0;
  if (v >= 1e9) return `${nf(1).format(v / 1e9)}B`;
  if (v >= 1e6) return `${nf(1).format(v / 1e6)}M`;
  if (v >= 1e4) return `${nf(1).format(v / 1e3)}K`;
  return nf().format(v);
}

export const count = (n) => nf().format(Number(n) || 0);
export const ms = (n) => (n == null ? "—" : n >= 10_000 ? `${nf(1).format(n / 1000)} s` : `${nf().format(n)} ms`);
export const pct = (n, digits = 0) => (n == null || !Number.isFinite(Number(n)) ? "—" : `${nf(digits).format(n)}%`);
export const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
export const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—");

/** Calls `reload` when the AI figures change ("ai.updated") or a setting is saved, at most every `waitMs`. */
export function useAiLive(reload, waitMs = 4000) {
  const last = useRef(0);
  const timer = useRef(null);
  const latest = useRef(reload);
  latest.current = reload;
  const run = useCallback(() => {
    const wait = last.current + waitMs - Date.now();
    if (wait <= 0) {
      last.current = Date.now();
      latest.current();
    } else if (!timer.current) {
      timer.current = setTimeout(() => {
        timer.current = null;
        last.current = Date.now();
        latest.current();
      }, wait);
    }
  }, [waitMs]);
  useLive("ai.updated", run);
  useLive("settings.updated", run);
  useEffect(() => () => clearTimeout(timer.current), []);
}
