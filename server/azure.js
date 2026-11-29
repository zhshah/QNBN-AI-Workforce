import { performance } from "node:perf_hooks";
import { DefaultAzureCredential } from "@azure/identity";
import { aiControl, kindOfName } from "./ai-control.js";
import { aiUsage } from "./ai-usage.js";
import { config } from "./config.js";
import { telemetry } from "./telemetry.js";

export const credential = new DefaultAzureCredential({ tenantId: config.tenantId });

/** Conditional access ends an Azure CLI sign-in after a day: these errors mean `az login` is needed again. */
export const signInExpired = (error) => /AADSTS|az login|CredentialUnavailable|authentication failed|refresh token has expired|Interaction ?Required/i.test(`${error?.name} ${error?.message}`);

export const COGNITIVE_SCOPE = "https://cognitiveservices.azure.com/.default";

// AzureCliCredential shells out to `az` on every call, so cache tokens for tool-call latency.
const tokenCache = new Map();

export async function getToken(scope = COGNITIVE_SCOPE) {
  const entry = tokenCache.get(scope);
  if (entry?.token && entry.expiresOnTimestamp - Date.now() > 5 * 60_000) return entry.token;
  if (entry?.pending) return (await entry.pending).token;

  const pending = telemetry.time("entra", "token", () => credential.getToken(scope));
  tokenCache.set(scope, { pending });
  try {
    const token = await pending;
    tokenCache.set(scope, token);
    return token.token;
  } catch (error) {
    tokenCache.delete(scope);
    throw error;
  }
}

/**
 * Azure OpenAI's content filter refused the prompt: the categories it flagged (jailbreak, violence, ...), an empty list
 * when it named none, or null for any other error body.
 */
export function filteredCategories(text) {
  let error;
  try {
    error = JSON.parse(text)?.error;
  } catch {
    return null;
  }
  if (!error || !(error.code === "content_filter" || error.innererror?.code === "ResponsibleAIPolicyViolation" || /content management policy/i.test(error.message ?? ""))) return null;
  return Object.entries(error.innererror?.content_filter_result ?? {})
    .filter(([, v]) => v?.filtered)
    .map(([k]) => k);
}

/** An Azure OpenAI request the content filter refused (see filteredCategories). */
export const contentFiltered = (error) => Array.isArray(error?.contentFilter);

// Parameters a model may not take (a reasoning model and temperature, say): left out and the request tried again.
const HEALABLE = new Set(["temperature", "reasoning_effort", "top_p"]);

/** The parameter a 400's body says this model does not take (temperature, reasoning_effort), or null. */
export function refusedParam(text) {
  let error;
  try {
    error = JSON.parse(text)?.error;
  } catch {
    return null;
  }
  if (!error) return null;
  const message = String(error.message ?? "");
  if (!/unsupported|not supported|does not support/i.test(`${error.code ?? ""} ${message}`)) return null;
  const param = typeof error.param === "string" && HEALABLE.has(error.param) ? error.param : (/'(temperature|reasoning_effort|top_p)'/.exec(message)?.[1] ?? null);
  return param;
}

/**
 * POSTs to an Azure OpenAI endpoint with the app's identity: waits as long as Azure asks when throttled (twice at
 * most), tries a passing service error once more, and leaves out a parameter the model refuses (`heal`). Returns
 * { result, meta: { attempts, throttles, http } }; a failure carries `http` and `meta`.
 */
async function postJson(url, body, { timeoutMs = 30_000, onResponse = null, heal = null } = {}) {
  const meta = { attempts: 0, throttles: 0, http: null };
  let healed = 0;
  for (let attempt = 0; ; attempt++) {
    meta.attempts++;
    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw Object.assign(error, { meta });
    }
    meta.http = response.status;
    onResponse?.(response);
    // Rate limited (the deployment's tokens per minute): wait as long as Azure asks, twice at most.
    if (response.status === 429 && attempt < 2) {
      meta.throttles++;
      const wait = Number(response.headers.get("retry-after-ms")) || Number(response.headers.get("retry-after")) * 1000 || 2000 * (attempt + 1);
      await response.text().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 10_000)));
      continue;
    }
    // A passing service error (the background missions make many calls a day): one more try after a moment.
    if ([500, 502, 503].includes(response.status) && attempt < 1) {
      await response.text().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 1500));
      continue;
    }
    if (!response.ok) {
      const text = await response.text();
      if (response.status === 400 && heal && healed < 2) {
        const param = refusedParam(text);
        if (param && param in body) {
          heal(param);
          delete body[param];
          healed++;
          attempt--;
          continue;
        }
      }
      const filtered = response.status === 400 ? filteredCategories(text) : null;
      if (filtered) throw Object.assign(new Error(`${new URL(url).pathname} returned HTTP 400: Azure OpenAI's content filter refused the prompt${filtered.length ? ` (${filtered.join(", ")})` : ""}`), { contentFilter: filtered, http: 400, meta });
      if (response.status === 429) meta.throttles++;
      throw Object.assign(new Error(`${new URL(url).pathname} returned HTTP ${response.status}: ${text.slice(0, 300)}`), { http: response.status, meta });
    }
    const result = await response.json();
    telemetry.tokens(url.includes("/embeddings") ? "embeddings" : "openai", result?.usage);
    return { result, meta };
  }
}

const NOT_SET_UP = "The AI model is not set up: a Global Administrator sets it up in Admin › AI control center › Models.";
const short = (text) => String(text ?? "").replace(/\s+/g, " ").slice(0, 240);
// Worth trying another model: throttled, a service error, no answer in time or none at all.
const busyOrFailing = (error) => error?.http === 429 || error?.http >= 500 || error?.name === "TimeoutError" || error?.name === "AbortError" || (!error?.http && !error?.contentFilter && !error?.aiBlocked);
const statusOf = (error) => (error?.contentFilter ? "filtered" : error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : error?.http === 429 ? "throttled" : "error");

/** What every record of a plan's calls shares: the part of the app, the model and who and what it worked for. */
const callOf = (plan, model, fallback) => ({ workload: plan.workload, kind: plan.kind, modelRef: model?.id ?? null, deployment: model?.deployment ?? null, endpoint: model?.host ?? null, agent: plan.ctx.agent, user: plan.ctx.user, userId: plan.ctx.userId, missionId: plan.ctx.missionId, via: plan.ctx.via, source: plan.source, fallback });

/** One chat completion on one model of a plan, metered. */
async function askModel(plan, model, body, { maxTokens, timeoutMs, fallback = false }) {
  if (!model?.endpoint || !model?.deployment) throw Object.assign(new Error(NOT_SET_UP), { status: 503 });
  const request = { model: model.deployment, ...body, ...aiControl.params(plan.policy, model, maxTokens) };
  const started = performance.now();
  try {
    const { result, meta } = await postJson(`${model.endpoint}/openai/v1/chat/completions`, request, { timeoutMs, onResponse: (r) => aiControl.observe(model, r.headers), heal: (param) => aiControl.unsupported(model, param) });
    const u = result?.usage ?? {};
    const [input, cached, output] = [u.prompt_tokens ?? 0, u.prompt_tokens_details?.cached_tokens ?? 0, u.completion_tokens ?? 0];
    const name = result?.model || model.model || model.deployment;
    const { cost, priced } = aiControl.costOf({ model: name, deployment: model.deployment, input, cached, output });
    aiUsage.record({ ...callOf(plan, model, fallback), status: "ok", model: name, input, cached, output, reasoning: u.completion_tokens_details?.reasoning_tokens ?? 0, ms: performance.now() - started, cost, priced, finish: result?.choices?.[0]?.finish_reason ?? null, http: meta.http, attempts: meta.attempts, throttles: meta.throttles });
    return result;
  } catch (error) {
    aiUsage.record({ ...callOf(plan, model, fallback), status: statusOf(error), model: model.model || model.deployment, ms: performance.now() - started, http: error?.http ?? null, attempts: error?.meta?.attempts ?? null, throttles: error?.meta?.throttles ?? 0, error: short(error?.message) });
    throw error;
  }
}

/**
 * A chat completion for a part of the app (Admin › AI control center): its model and parameters, refused when it may
 * not use AI now, metered, and on its fallback model when its own is busy or failing.
 */
async function complete(body, { maxTokens, timeoutMs, workload, stack }) {
  const plan = aiControl.prepare({ workload, stack, kind: "chat", maxTokens });
  try {
    return await askModel(plan, plan.model, body, { maxTokens, timeoutMs });
  } catch (error) {
    if (!plan.fallback || !busyOrFailing(error) || error.status === 503) throw error;
    return askModel(plan, plan.fallback, body, { maxTokens, timeoutMs, fallback: true });
  }
}

/** Vectors for texts (the knowledge search), metered as the part of the app that asked. */
export async function embed(texts, { workload = null } = {}) {
  const plan = aiControl.prepare({ workload, stack: new Error().stack, kind: "embeddings" });
  const { endpoint, deployment } = config.embeddings;
  const model = { ...plan.model, endpoint: trimEnd(endpoint), deployment };
  const started = performance.now();
  try {
    const { result, meta } = await postJson(`${endpoint}/openai/v1/embeddings`, { model: deployment, input: texts }, { onResponse: (r) => aiControl.observe(model, r.headers) });
    const input = result?.usage?.prompt_tokens ?? result?.usage?.total_tokens ?? 0;
    const name = result?.model || deployment;
    const { cost, priced } = aiControl.costOf({ model: name, deployment, input });
    aiUsage.record({ ...callOf(plan, model, false), status: "ok", model: name, input, ms: performance.now() - started, cost, priced, http: meta.http, attempts: meta.attempts, throttles: meta.throttles, log: false });
    return result.data.sort((a, b) => a.index - b.index).map((item) => item.embedding);
  } catch (error) {
    aiUsage.record({ ...callOf(plan, model, false), status: statusOf(error), model: deployment, ms: performance.now() - started, http: error?.http ?? null, attempts: error?.meta?.attempts ?? null, throttles: error?.meta?.throttles ?? 0, error: short(error?.message) });
    throw error;
  }
}
const trimEnd = (url) => String(url ?? "").replace(/\/+$/, "");

/** A JSON answer. `workload`: the part of the app it is for (else found from the caller). */
export async function chatJson(messages, { maxTokens = 4000, timeoutMs = 90_000, workload = null } = {}) {
  const result = await complete({ messages, response_format: { type: "json_object" } }, { maxTokens, timeoutMs, workload, stack: new Error().stack });
  const choice = result.choices[0];
  if (!choice.message.content) throw new Error(`The AI model returned no answer${choice.finish_reason === "length" ? " (it ran out of room)" : ""}`);
  return JSON.parse(choice.message.content);
}

/** One chat turn that may call function tools; returns the assistant message (content and/or tool_calls). */
export async function chatWithTools(messages, tools, { maxTokens = 1500, toolChoice = "auto", timeoutMs = 60_000, workload = null } = {}) {
  const result = await complete({ messages, tools, tool_choice: toolChoice }, { maxTokens, timeoutMs, workload, stack: new Error().stack });
  return result.choices[0].message;
}

/** A plain chat reply (no tools, no JSON). */
export async function chatText(messages, { maxTokens = 800, timeoutMs = 60_000, workload = null } = {}) {
  const result = await complete({ messages }, { maxTokens, timeoutMs, workload, stack: new Error().stack });
  return result.choices[0].message.content ?? "";
}

/**
 * A plain chat reply from one model (Admin › AI control center: the playground and a model's test). `target`: a model's
 * ID in Models ("default" for the default text model), or { endpoint, deployment, kind } for one not added yet (an Azure
 * OpenAI endpoint: the caller checks it). Metered as `workload`; the reasoning effort and temperature are this call's.
 * Returns { text, model, finish, input, cached, output, reasoning, ms, cost, priced }.
 */
export async function chatOnModel(target, messages, { maxTokens = 800, timeoutMs = 60_000, workload = "playground", reasoningEffort = "", temperature = "" } = {}) {
  const plan = aiControl.prepare({ workload, kind: "chat", maxTokens });
  const model =
    typeof target === "string"
      ? aiControl.model(target)
      : target && typeof target === "object"
        ? { id: "new", label: String(target.deployment ?? ""), endpoint: trimEnd(target.endpoint), deployment: String(target.deployment ?? ""), model: null, kind: target.kind === "reasoning" || target.kind === "standard" ? target.kind : kindOfName(target.deployment), host: hostOfUrl(target.endpoint), enabled: true, purpose: "text" }
        : null;
  if (!model) throw Object.assign(new Error(`There is no model “${String(target).slice(0, 40)}” in Models`), { status: 400 });
  const started = performance.now();
  const result = await askModel({ ...plan, policy: { ...plan.policy, maxOutputTokens: 0, reasoningEffort: String(reasoningEffort ?? ""), temperature: temperature === "" || temperature == null ? "" : String(temperature) } }, model, { messages }, { maxTokens, timeoutMs });
  const u = result?.usage ?? {};
  const [input, cached, output] = [u.prompt_tokens ?? 0, u.prompt_tokens_details?.cached_tokens ?? 0, u.completion_tokens ?? 0];
  const name = result?.model || model.model || model.deployment;
  const { cost, priced } = aiControl.costOf({ model: name, deployment: model.deployment, input, cached, output });
  return { text: result?.choices?.[0]?.message?.content ?? "", model: name, finish: result?.choices?.[0]?.finish_reason ?? null, input, cached, output, reasoning: u.completion_tokens_details?.reasoning_tokens ?? 0, ms: Math.round(performance.now() - started), cost, priced };
}
const hostOfUrl = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

/**
 * Azure AI Document Intelligence (keyless): one document (PDF, image, Word, PowerPoint, Excel, HTML) through a prebuilt
 * model; returns its analyzeResult. `params` adds query options (e.g. outputContentFormat=markdown for prebuilt-layout).
 */
export async function analyzeDocument(model, bytes, { params = "", maxWaitMs = 60_000 } = {}) {
  const { endpoint, apiVersion } = config.docIntel;
  const headers = { Authorization: `Bearer ${await getToken()}` };
  const start = await fetch(`${endpoint}/documentintelligence/documentModels/${model}:analyze?api-version=${apiVersion}${params ? `&${params}` : ""}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ base64Source: bytes.toString("base64") }),
    signal: AbortSignal.timeout(30_000),
  });
  if (start.status !== 202) throw new Error(`Document Intelligence returned HTTP ${start.status}: ${(await start.text()).slice(0, 200)}`);
  const location = start.headers.get("operation-location");
  const until = Date.now() + maxWaitMs;
  for (let i = 0; Date.now() < until; i++) {
    await new Promise((resolve) => setTimeout(resolve, i < 6 ? 400 : 1000));
    const poll = await fetch(location, { headers, signal: AbortSignal.timeout(15_000) });
    const body = await poll.json();
    if (body.status === "succeeded") return body.analyzeResult;
    if (body.status === "failed") throw new Error(`Document Intelligence could not analyse the document: ${body.error?.message ?? "failed"}`);
  }
  throw new Error("Document Intelligence did not finish in time");
}
