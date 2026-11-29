import { useSyncExternalStore } from "react";
import { api, liveBus } from "../../api.js";

// The value ledger (GET /api/value): one shared poll for every screen that shows the agents' value, so all of them show
// the same figures from the same answer. A change to the value model (Admin › AI value & ROI) is read at once.
const REFRESH_MS = 30_000;
let state = { data: null, error: null };
const listeners = new Set();
let timer = null;
let busy = false;
let again = false;

function emit(next) {
  state = next;
  for (const listener of listeners) listener();
}

/** Reads the ledger now (one request at a time, and once more when asked during one; skipped while the page is hidden). */
export async function refreshValueLedger() {
  if (document.hidden) return;
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  try {
    emit({ data: await api.value(), error: null });
  } catch (error) {
    emit({ ...state, error: error.message });
  } finally {
    busy = false;
    if (again) {
      again = false;
      refreshValueLedger();
    }
  }
}

const onVisible = () => {
  if (!document.hidden) refreshValueLedger();
};
const onSettings = (event) => {
  if (String(event.detail?.id ?? "").startsWith("value.")) refreshValueLedger();
};

function subscribe(listener) {
  listeners.add(listener);
  if (listeners.size === 1) {
    refreshValueLedger();
    timer = setInterval(refreshValueLedger, REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    liveBus.addEventListener("settings.updated", onSettings);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearInterval(timer);
    timer = null;
    document.removeEventListener("visibilitychange", onVisible);
    liveBus.removeEventListener("settings.updated", onSettings);
  };
}

/** `{ data, error }`: the last good answer stays while a later read fails. */
export function useValueLedger() {
  return useSyncExternalStore(subscribe, () => state);
}

// ---- how every screen writes the value ----
export const qar = (n) => (n == null || !Number.isFinite(n) ? "—" : `${n < 0 ? "−" : ""}QAR ${Math.abs(Math.round(n)).toLocaleString("en-US")}`);
/** The yearly figure as the headlines show it: QAR 1.35M (the breakdown shows every riyal). */
export const qarYear = (n) => (n == null || !Number.isFinite(n) ? "—" : Math.abs(n) >= 1e6 ? `QAR ${(n / 1e6).toFixed(2)}M` : qar(n));
export const unitText = (n) => `QAR ${Number.isInteger(n) ? n.toLocaleString("en-US") : n.toFixed(2)}`;
/** What the yearly figure assumes, in the record's own number of days. */
export const yearBasis = (ledger) => `if the next 12 months run like the last ${ledger?.period?.days ?? 90} days`;

const short = (ymd, year) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
/** "12 Jul – 9 Oct 2026". */
export const periodText = (period) => (period?.from ? `${short(period.from, period.from.slice(0, 4) !== period.to.slice(0, 4))} – ${short(period.to, true)}` : "");

// ---- whose figures the value is worked out from (Admin › AI value & ROI, server/mission-value.js) ----
export const REFERENCE_SOURCE = "The product's reference figures";
/** The words every value screen uses for where its figures come from (the server's, for a settings group read here). */
export const sourceNote = (own, source = "") => (own ? `Your organisation's figures${source && source !== REFERENCE_SOURCE ? ` (${source})` : ""}, set in Admin › AI value & ROI` : "Reference figures: set your organisation's own in Admin › AI value & ROI");
/** A value model settings group (the settings store's) as the ledger's `inputs`: { source, reference, note }. */
export function inputsOfGroup(group) {
  if (!group) return null;
  const own = (group.changed?.length ?? 0) > 0;
  const source = String(group.values?.source ?? "").trim();
  return { group: group.id, source, reference: !own, changed: group.changed ?? [], note: sourceNote(own, source) };
}
