// Organisations' logos from the backend's registry (GET /api/brands, read from their official websites): loaded once,
// looked up by an organisation's name, short name or client ID. Screens show initials until (or unless) there is one.
import { useEffect, useState } from "react";

const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
let index = null;
let loading = null;
const listeners = new Set();

export function loadBrands(force = false) {
  if (loading && !force) return loading;
  loading = fetch("/api/brands")
    .then((r) => (r.ok ? r.json() : { brands: [] }))
    .catch(() => ({ brands: [] }))
    .then((data) => {
      index = new Map();
      for (const b of data.brands ?? []) {
        if (!b.logo) continue;
        for (const name of [b.name, b.id, ...(b.aliases ?? [])]) if (norm(name)) index.set(norm(name), b.logo);
      }
      for (const listener of listeners) listener();
      return index;
    });
  return loading;
}

/** The logo of the first of these names (an organisation, its short name, its client ID) that has one, else null. */
export function logoOf(...names) {
  for (const name of names) {
    const hit = index?.get(norm(name));
    if (hit) return hit;
  }
  return null;
}

/**
 * The logo of the organisation a name starts with: the name itself, else its first word ("Ooredoo OSS", "Microsoft 365
 * Copilot", "Kahramaa Grid"), a word of four letters or more so "An operator's OSS" names nobody.
 */
export function logoOfOrg(name) {
  const first = String(name ?? "").trim().split(/\s+/)[0] ?? "";
  return logoOf(name) ?? (first.replace(/[^A-Za-z]/g, "").length >= 4 ? logoOf(first) : null);
}

/** logoOf, re-rendering the component once the registry has loaded (for lists). */
export function useBrands() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((n) => n + 1);
    listeners.add(listener);
    if (!index) loadBrands();
    return () => listeners.delete(listener);
  }, []);
  return logoOf;
}
