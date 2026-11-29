import { useSyncExternalStore } from "react";

/**
 * Who this console acts as and what they may do (GET /api/access/me), and the presenter's View as: the console then
 * sends header x-view-as on every API request (`as=` on the lobby avatar's WebSocket) and the server enforces that
 * person's roles. Elements marked data-perm="<permission>" are dimmed and refuse clicks while it is missing.
 */
const KEY = "access-view-as";

const stored = () => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY)) ?? null;
  } catch {
    return null;
  }
};

let state = { me: null, viewAs: stored() };
const listeners = new Set();
const deniedListeners = new Set();

function set(patch) {
  state = { ...state, ...patch };
  if ("viewAs" in patch) {
    if (patch.viewAs) sessionStorage.setItem(KEY, JSON.stringify(patch.viewAs));
    else sessionStorage.removeItem(KEY);
  }
  syncGuard();
  for (const listener of listeners) listener();
}

/** Headers for an API request: the person viewed as, if any. */
export const accessHeaders = () => (state.viewAs ? { "x-view-as": state.viewAs.id } : {});

/** The person viewed as (for WebSocket addresses, which cannot carry headers). */
export const viewAsId = () => state.viewAs?.id ?? null;

/** Whether this console's identity has a permission (and, for approvals, an approval limit that covers `amount`). */
export function can(permission, amount = null) {
  const me = state.me;
  if (!me) return true;
  if (!me.all && !me.permissions.includes(permission)) return false;
  return amount == null || me.approvalLimit == null || amount <= me.approvalLimit;
}

/** A permission's name for messages (the catalogue comes with /api/access/me). */
export const permissionLabel = (key) => state.me?.catalogue?.find((p) => p.key === key)?.label ?? key;

/** Whether this person is shown a page (Admin › Pages & tabs, and their roles' page lists): all until /api/access/me is read. */
export const pageShown = (view) => !state.me?.pages || state.me.pages.includes(view);

/** A page's tabs without the ones an administrator hid: `visibleTabs("noc", NOC_TABS)`. */
export const visibleTabs = (page, tabs) => {
  const hidden = state.me?.hiddenTabs?.[page];
  return hidden?.length ? tabs.filter((t) => !hidden.includes(t.id)) : tabs;
};

/** Called by the API client when the server refuses a request (403 with { denied: true }). */
export function reportDenied(info) {
  for (const listener of deniedListeners) listener(info);
}

let leaving = false;
/** Once: the console reloads into the sign-in page, which says the session ended and brings them back here after. */
export function sessionEnded() {
  if (leaving) return;
  leaving = true;
  const back = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  window.location.assign(`/?expired=1&next=${encodeURIComponent(back)}`);
}

async function call(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...accessHeaders(), ...options.headers } });
  const body = await response.json().catch(() => ({}));
  // Sign-in is required and this browser is no longer signed in.
  if (response.status === 401 && body.signedOut) sessionEnded();
  if (!response.ok) throw Object.assign(new Error(body.error ?? `Request failed (HTTP ${response.status})`), { status: response.status });
  return body;
}

export const accessStore = {
  get: () => state,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  onDenied(listener) {
    deniedListeners.add(listener);
    return () => deniedListeners.delete(listener);
  },
  /** Reloads who this console is; a View as whose person left the directory ends here. */
  async refresh() {
    try {
      const me = await call("/api/access/me");
      if (state.viewAs && !me.viewAs) set({ me, viewAs: null });
      else set({ me });
    } catch {
      // The server is restarting: the live connection triggers another refresh when it is back.
    }
  },
  /** Starts (person) or ends (null) viewing the app as someone else; the server records it in the audit trail. */
  async viewAs(person) {
    const me = await call("/api/access/view-as", { method: "POST", headers: { "x-view-as": "" }, body: JSON.stringify({ userId: person?.id ?? null }) });
    set({ me, viewAs: person ? { id: person.id, name: person.displayName ?? person.name, upn: person.userPrincipalName ?? person.upn ?? null } : null });
    return me;
  },
};

export const useAccess = () => useSyncExternalStore(accessStore.subscribe, accessStore.get);

// ---- the click guard: elements marked data-perm refuse clicks (and look disabled) while the permission is missing ----
let style = null;
let observer = null;

function denied(element) {
  const permission = element.dataset.perm;
  const amount = element.dataset.permAmount ? Number(element.dataset.permAmount) : null;
  return permission && !can(permission, amount) ? permission : null;
}

function onClick(event) {
  const element = event.target.closest?.("[data-perm]");
  const permission = element && denied(element);
  if (!permission) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const me = state.me;
  const roles = me.roles.map((r) => r.name).join(", ") || "no roles";
  const limit = element.dataset.permAmount && me.permissions.includes(permission);
  reportDenied({
    action: permissionLabel(permission),
    error: limit ? `${me.identity.name} (${roles}) can approve up to QAR ${Number(me.approvalLimit).toLocaleString("en-US")}: a higher approval limit has to decide this one.` : `${me.identity.name} (${roles}) doesn't have the “${permissionLabel(permission)}” permission. A Global Administrator can grant it in Access management.`,
    permissionLabel: permissionLabel(permission),
    console: true,
  });
}

function mark() {
  for (const element of document.querySelectorAll("[data-perm]")) {
    const off = Boolean(denied(element));
    if (off !== element.hasAttribute("data-denied")) element.toggleAttribute("data-denied", off);
    if (off) element.setAttribute("aria-disabled", "true");
    else if (element.getAttribute("aria-disabled") === "true" && !element.disabled) element.removeAttribute("aria-disabled");
  }
}

/** Installed only while something is denied: the presenter (every permission) pays nothing for it. */
function syncGuard() {
  const restricted = Boolean(state.me && !state.me.all);
  if (restricted && !style) {
    style = Object.assign(document.createElement("style"), { textContent: "[data-denied]{opacity:.5;cursor:not-allowed!important;filter:saturate(.4)}" });
    document.head.append(style);
    document.addEventListener("click", onClick, true);
    observer = new MutationObserver(mark);
    observer.observe(document.body, { childList: true, subtree: true });
  } else if (!restricted && style) {
    style.remove();
    style = null;
    document.removeEventListener("click", onClick, true);
    observer.disconnect();
    observer = null;
  }
  mark();
}
