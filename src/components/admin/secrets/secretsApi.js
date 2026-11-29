import { useEffect, useSyncExternalStore } from "react";
import { apiRequest, liveBus } from "../../../api.js";

/**
 * The integrations' keys and secrets a Global Administrator sets in the app, kept in Azure Key Vault (server/secrets.js,
 * server/routes/secrets.js): where each one comes from (set in the app, the deployment's, or missing) and when it last
 * changed, never its value. A value only ever travels to the server. Every SecretField and the Key Vault card share one
 * read of GET /api/secrets, made again after every change (secrets.updated) and when the vault is changed.
 */

export const secretsApi = {
  /**
   * { vault: { url, configured, ok, error, checkedAt }, secrets: [{ name, label, purpose, area, used, source,
   * updatedAt, updatedBy, removedAt, removedBy }] }. `names`: secrets the catalogue does not list yet (a connection's
   * before it is saved), added to the answer.
   */
  list: (names = []) => apiRequest(`/api/secrets${names.length ? `?names=${encodeURIComponent(names.join(","))}` : ""}`),
  /** Sets or replaces a secret in Key Vault: { secret } (its view, never the value). */
  set: (name, value) => apiRequest(`/api/secrets/${encodeURIComponent(name)}`, { method: "PUT", body: JSON.stringify({ value }) }),
  /** Removes the app's value (Key Vault keeps a disabled version): { secret }. The deployment's, if any, applies again. */
  remove: (name) => apiRequest(`/api/secrets/${encodeURIComponent(name)}`, { method: "DELETE" }),
  /** Whether the app's identity reads and writes secrets in the vault (`url`: one entered but not saved yet): { ok, read, write, error }. */
  check: (url = null) => apiRequest("/api/secrets/check", { method: "POST", body: JSON.stringify(url ? { url } : {}) }),
};

/** How a secret's source reads, as a chip: [chip class, words]. `used`: the app needs it now (a missing one is a warning). */
export function sourceChip(source, used = true) {
  if (source === "app") return ["chip-ok", "Set in the app · Key Vault"];
  if (source === "deployment") return ["chip-info", "In the deployment"];
  if (source === "missing") return used ? ["chip-warn", "Missing"] : ["chip-muted", "Not set"];
  return ["chip-muted", "Not known"];
}

/** A moment as the consoles show it: "27 Nov, 21:40". */
export const whenOf = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null);

// ---------- one shared read for every field on the page ----------

let state = { view: null, error: null, loading: false };
const listeners = new Set();
// The names the fields on the page show (some may not be in the catalogue yet), with how many fields show each.
const wanted = new Map();
let timer = null;
let seq = 0;
let following = false;

function set(patch) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

/** Reads where the secrets come from again (shortly: the fields that mount together share one read). */
export function reloadSecrets() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const mine = ++seq;
    set({ loading: true });
    try {
      const view = await secretsApi.list([...wanted.keys()].sort());
      if (mine === seq) set({ view, error: null, loading: false });
    } catch (error) {
      if (mine === seq) set({ error: error.message, loading: false });
    }
  }, 40);
}

/** A secret's view as a change returned it, shown at once (the read that follows the change confirms it). */
export function showSecret(secret) {
  if (!state.view || !secret?.name) return;
  const known = state.view.secrets.some((s) => s.name === secret.name);
  set({ view: { ...state.view, secrets: known ? state.view.secrets.map((s) => (s.name === secret.name ? { ...s, ...secret } : s)) : [...state.view.secrets, secret] } });
}

function follow() {
  if (following) return;
  following = true;
  const again = () => listeners.size && reloadSecrets();
  liveBus.addEventListener("secrets.updated", again);
  liveBus.addEventListener("resync", again);
  liveBus.addEventListener("settings.updated", (event) => event.detail?.id === "secrets.vault" && again());
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const snapshot = () => state;

/**
 * Where the secrets come from ({ view, error, loading }), shared by every SecretField and the Key Vault card, kept up
 * to date while mounted. `name`: a secret this component shows (read too when the catalogue does not list it).
 * `enabled: false` (someone who is not a Global Administrator): nothing is read.
 */
export function useSecrets(name = null, { enabled = true } = {}) {
  useEffect(() => {
    if (!enabled) return undefined;
    follow();
    const fresh = Boolean(name) && !wanted.has(name);
    if (name) wanted.set(name, (wanted.get(name) ?? 0) + 1);
    if (!state.view || (fresh && !state.view.secrets.some((s) => s.name === name))) reloadSecrets();
    return () => {
      if (!name) return;
      const left = (wanted.get(name) ?? 1) - 1;
      if (left > 0) wanted.set(name, left);
      else wanted.delete(name);
    };
  }, [name, enabled]);
  return useSyncExternalStore(subscribe, snapshot);
}
