import { accessHeaders, reportDenied } from "../access/accessStore.js";

/**
 * Saves a conversation's plan as a reusable designed process: { name } names it, { asNew } saves a new process instead
 * of the next version of the one this conversation saved before. Resolves to { scenario, version, warnings, thread }.
 */
export async function saveAsProcess(threadId, { name = "", asNew = false } = {}) {
  const response = await fetch(`/api/orchestrator/threads/${encodeURIComponent(threadId)}/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...accessHeaders() },
    body: JSON.stringify({ ...(name ? { name } : {}), ...(asNew ? { asNew: true } : {}) }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    // Access management refused it: every console shows why.
    if (response.status === 403 && body.denied) reportDenied(body);
    throw Object.assign(new Error(body.error ?? `Request failed (HTTP ${response.status})`), { status: response.status, errors: body.errors ?? null });
  }
  return body;
}
