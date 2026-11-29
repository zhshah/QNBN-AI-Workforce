// What every monitoring tool's adapter shares: reading a field from a native payload, its severity in the NOC's five, its
// status (firing or resolved), tags and a few details kept small and free of secrets. An adapter turns one webhook call
// into a list of normalized alerts: { title, description, severity, status, check, fingerprint, resource: { name, type,
// site, segment }, service, tags, details, externalId, url, firedAt, resolvedAt }.

export const SEVERITIES = ["critical", "major", "minor", "warning", "info"];
export const RESOURCE_TYPES = ["olt", "segment", "site", "service", "host", "app", "closure"];
const SECRET = /secret|password|passwd|token|apikey|api_key|authorization|signature|cookie|credential|private[-_]?key|sas/i;
const RESOLVED = /^(resolved|resolve|ok|clear|cleared|recovered|recovery|closed|close|closing|normal|inactive|reset|up|success|succeeded|ended|0|false)$/i;
// Words tools use, in the NOC's severities (a source's own map and the adapter's come first).
const WORDS = [
  ["critical", /^(critical|crit|fatal|emergency|emerg|disaster|p0|p1|sev0|sev-0|sev 0|page|urgent|highest)$/i],
  ["major", /^(major|high|error|err|serious|p2|sev1|sev-1|sev 1)$/i],
  ["minor", /^(minor|medium|average|moderate|p3|sev2|sev-2|sev 2)$/i],
  ["warning", /^(warning|warn|low|p4|sev3|sev-3|sev 3)$/i],
  ["info", /^(info|informational|information|notice|debug|none|not classified|p5|sev4|sev-4|sev 4|lowest)$/i],
];

export const clip = (value, max) => {
  const flat = String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
export const obj = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
export const bad = (message) => Object.assign(new Error(message), { status: 400 });

/** The first of `keys` the object has a non-empty value for (keys compared without case, - or _). */
export function pick(source, keys) {
  const o = obj(source);
  const norm = (k) => String(k).toLowerCase().replace(/[-_\s]/g, "");
  const index = new Map(Object.keys(o).map((k) => [norm(k), k]));
  for (const key of keys) {
    const real = index.get(norm(key));
    if (real === undefined) continue;
    const v = o[real];
    if (v === null || v === undefined) continue;
    if (typeof v === "string" && !v.trim()) continue;
    // A macro a tool did not fill in ({HOST.NAME}, $HOSTNAME$, ${N=…}) says nothing.
    if (typeof v === "string" && /^(\{[A-Z0-9_.$]+\}|\$[A-Z_]+\$|\$\{[^}]*\})$/.test(v.trim())) continue;
    return v;
  }
  return null;
}

/** A value at a JSON path: "data.title", "$.alerts[0].labels.alertname", "items.0.name". Never reaches a prototype. */
export function getPath(source, path) {
  const steps = String(path ?? "")
    .trim()
    .replace(/^\$\.?/, "")
    .replace(/\[(\d+)\]/g, ".$1")
    .replace(/\[["']([^"']+)["']\]/g, ".$1")
    .split(".")
    .filter(Boolean);
  if (!steps.length || steps.length > 20) return undefined;
  let at = source;
  for (const step of steps) {
    if (at === null || typeof at !== "object") return undefined;
    if (!Object.hasOwn(at, step)) return undefined;
    at = at[step];
  }
  return at;
}

/** One of the NOC's severities: the source's map, the adapter's, the common words, else `fallback`. */
export function severityOf(value, { map = {}, fallback = "warning" } = {}) {
  const raw = clip(value, 60);
  if (raw) {
    const lowered = new Map(Object.entries(obj(map)).map(([k, v]) => [String(k).trim().toLowerCase(), v]));
    const mapped = lowered.get(raw.toLowerCase());
    if (SEVERITIES.includes(mapped)) return mapped;
    for (const [severity, re] of WORDS) if (re.test(raw)) return severity;
  }
  return SEVERITIES.includes(fallback) ? fallback : "warning";
}

/** Whether a tool's status word means the problem is over. */
export const isResolved = (value) => (typeof value === "boolean" ? !value : RESOLVED.test(clip(value, 40)));

/** Tags from a list, or a "k:v, k2:v2" string: at most 12, each short, lower case. */
export function tagsOf(value) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,;]+/) : [];
  return [...new Set(list.map((t) => clip(t && typeof t === "object" ? `${t.tag ?? t.name ?? t.key ?? ""}${t.value ? `:${t.value}` : ""}` : t, 60).toLowerCase()).filter(Boolean))].slice(0, 12);
}

/** A tag's value from "key:value" tags (e.g. "site:lusail"), or null. */
export const tagValue = (tags, key) => tags.find((t) => t.startsWith(`${key}:`))?.slice(key.length + 1) || null;

/** "key:value" pairs of a tag list or string, their values as written: { site: "Al Wakrah CO", … }. */
export function pairsOf(value) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,;]+/) : [];
  const out = {};
  for (const t of list) {
    const text = t && typeof t === "object" ? `${t.tag ?? t.name ?? t.key ?? ""}:${t.value ?? ""}` : String(t ?? "");
    const at = text.indexOf(":");
    if (at <= 0) continue;
    const key = clip(text.slice(0, at), 40).toLowerCase();
    const v = clip(text.slice(at + 1), 80);
    if (key && v && !(key in out)) out[key] = v;
  }
  return out;
}

/** A few details worth keeping (at most 20, short strings, no secrets). */
export function detailsOf(source, { skip = [] } = {}) {
  const out = {};
  for (const [k, v] of Object.entries(obj(source))) {
    if (Object.keys(out).length >= 20) break;
    if (skip.includes(k) || SECRET.test(k) || v === null || v === undefined || v === "") continue;
    const text = typeof v === "object" ? JSON.stringify(v) : String(v);
    out[clip(k, 60)] = clip(text, 200);
  }
  return out;
}

/** An ISO time from a tool's time (ISO text, epoch seconds or milliseconds), or null (Go's zero time is none). */
export function isoOf(value) {
  if (value === null || value === undefined || value === "") return null;
  let ms = NaN;
  if (typeof value === "number" || /^\d{9,13}$/.test(String(value))) {
    const n = Number(value);
    ms = n < 1e12 ? n * 1000 : n;
  } else ms = Date.parse(String(value));
  if (!Number.isFinite(ms) || ms < Date.UTC(2000, 0, 1)) return null;
  return new Date(ms).toISOString();
}

/** A host without its port ("olt-lus-03:9100" → "olt-lus-03"); an IPv6 address stays as it is. */
export const stripPort = (host) => {
  const h = clip(host, 160);
  return /^[^:\s]+:\d{1,5}$/.test(h) ? h.replace(/:\d{1,5}$/, "") : h;
};

/** What a resource name says it is (an OLT, otherwise a host), when the tool does not say. */
export function typeOf(name, given = null) {
  const g = clip(given, 20).toLowerCase();
  if (RESOURCE_TYPES.includes(g)) return g;
  const n = clip(name, 120);
  if (/^olt[-_ ]/i.test(n)) return "olt";
  return n ? "host" : null;
}

/** A normalized alert with every field present and cleaned. */
export function alertOf(a) {
  const resource = obj(a.resource);
  const name = clip(resource.name, 120) || null;
  return {
    title: clip(a.title, 200) || "Alert",
    description: clip(a.description, 2000),
    severity: SEVERITIES.includes(a.severity) ? a.severity : "warning",
    status: a.status === "resolved" ? "resolved" : "firing",
    check: clip(a.check, 120) || null,
    fingerprint: clip(a.fingerprint, 160) || null,
    resource: { name, type: name ? typeOf(name, resource.type) : null, site: clip(resource.site, 80) || null, segment: clip(resource.segment, 40) || null },
    service: clip(a.service, 80) || null,
    tags: tagsOf(a.tags),
    details: detailsOf(a.details),
    externalId: clip(a.externalId, 300) || null,
    url: /^https?:\/\//i.test(String(a.url ?? "")) ? clip(a.url, 600) : null,
    firedAt: isoOf(a.firedAt),
    resolvedAt: isoOf(a.resolvedAt),
  };
}
