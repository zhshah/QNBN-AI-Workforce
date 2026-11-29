// The Telecommunications edition's organisation is QNBN, Qatar National Broadband Network. From 6 to 23 November 2026 it
// was shown as Al Thuraya Broadband Network while the open demo link went round (QNBN is a real company), and what the
// app had saved, its Azure SQL rows, Dynamics 365 and Fabric took that name; the real name came back for QNBN's own demo.
// rebrand(text, to) turns a text from one name to the other, by the same rules both ways: whole words only, never a
// code (QNBN-CS-RY, ACC-QNBN, QNBN_FILE stay as they are: they are keys in Dynamics 365 and the files).
// migrateDataDir() gives every string value the app saved in data/*.json (missions, emails, threads, the designer's
// cache...) the code's name (BRAND), once, before any store reads its file, and remembers which name the saved data
// has (data/.telecom-brand; data/.rebrand-atbn was left by the first rename).
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The name the code gives the organisation: "qnbn" (QNBN) or "althuraya" (Al Thuraya Broadband Network). */
export const BRAND = "qnbn";
export const BRAND_NAMES = Object.freeze({ qnbn: "Qatar National Broadband Network", althuraya: "Al Thuraya Broadband Network" });
const SHORT = { qnbn: "QNBN", althuraya: "Al Thuraya Broadband" };
const OTHER = (brand) => (brand === "qnbn" ? "althuraya" : "qnbn");
// Dynamics 365 environments renamed to the other name call their views and forms by its short name ("<prefix> · Clients").
export const LEGACY_PREFIX = SHORT[OTHER(BRAND)];

const CODE_AFTER = "(?![A-Za-z0-9_]|-(?:[A-Z0-9$]|$))";
const WORD_BEFORE = "(?<=^|[^A-Za-z0-9_\\-@.\\/\\\\]|\\\\[ntr])";
const NOT_WORD = "(?![A-Za-z0-9_])";
const RULES = {
  // QNBN → Al Thuraya Broadband Network (6 November 2026).
  althuraya: [
    [/Qatar National Broadband Network \(QNBN\)/g, "Al Thuraya Broadband Network"],
    [/QNBN \(Qatar National Broadband Network\)/g, "Al Thuraya Broadband Network"],
    [/Qatar National Broadband Network/g, "Al Thuraya Broadband Network"],
    [/QATAR NATIONAL BROADBAND NETWORK/g, "AL THURAYA BROADBAND NETWORK"],
    [/Qatar National Broadband/g, "Al Thuraya Broadband"],
    [/https?:\/\/(?:www\.)?qnbn\.qa\b/g, "https://althuraya-broadband.example"],
    [/\bqnbn\.qa\b/g, "althuraya-broadband.example"],
    [/\b800 7626\b/g, "800 2848"],
    [new RegExp(`${WORD_BEFORE}(a|A) (?=QNBN${CODE_AFTER})`, "g"), "$1n "],
    [new RegExp(`${WORD_BEFORE}QNBN${CODE_AFTER}`, "g"), "Al Thuraya Broadband"],
    // Microsoft Agent 365 registry names follow the product's name ("QNBN-Layla" → "AlThurayaBroadband-Layla").
    [/(?<![A-Za-z0-9_-])QNBN-(?=[A-Z][a-z]+(?![A-Za-z0-9_-]))/g, "AlThurayaBroadband-"],
    [/\bext_QNBNAIWorkforce\b/g, "ext_AlThurayaBroadbandAIWorkforce"],
    // QNBN's logo files are not this name's: a saved choice of them falls back to the group's.
    [/^\/brand\/qnbn-(?:emblem|favicon)\.png$/, "/brand/emblem.webp"],
    [/^\/brand\/qnbn-(?:wordmark|logo)\.png$/, ""],
  ],
  // Al Thuraya Broadband Network → QNBN (23 November 2026), the same rules the other way. "Al Thuraya Broadband Network
  // Operations" was "QNBN Network Operations" (the Dynamics 365 app and the NOC); "an" before the name was "a".
  qnbn: [
    [/AL THURAYA BROADBAND NETWORK/g, "QATAR NATIONAL BROADBAND NETWORK"],
    [new RegExp(`${WORD_BEFORE}(a|A)n (?=Al Thuraya Broadband${NOT_WORD}|AL THURAYA BROADBAND${NOT_WORD})`, "g"), "$1 "],
    [/Al Thuraya Broadband Network Operations/g, "QNBN Network Operations"],
    [/Al Thuraya Broadband Network/g, "Qatar National Broadband Network"],
    [/https?:\/\/(?:www\.)?althuraya-broadband\.example\b/g, "https://qnbn.qa"],
    [/\balthuraya-broadband\.example\b/g, "qnbn.qa"],
    [/\b800 2848\b/g, "800 7626"],
    [new RegExp(`Al Thuraya Broadband${NOT_WORD}`, "g"), "QNBN"],
    [new RegExp(`AL THURAYA BROADBAND${NOT_WORD}`, "g"), "QNBN"],
    [/(?<![A-Za-z0-9_-])AlThurayaBroadband-(?=[A-Z][a-z]+(?![A-Za-z0-9_-]))/g, "QNBN-"],
    [/\bext_AlThurayaBroadbandAIWorkforce\b/g, "ext_QNBNAIWorkforce"],
  ],
};
// What a text must contain for a rule of each direction to change it.
const ANY = {
  althuraya: /QNBN|Qatar National Broadband|QATAR NATIONAL BROADBAND|qnbn\.qa|800 7626|\/brand\/qnbn-/,
  qnbn: /Al Thuraya Broadband|AL THURAYA BROADBAND|AlThurayaBroadband|althuraya-broadband\.example|800 2848/,
};
/** Words that find, in a database search (Azure SQL, Dataverse: they ignore case), the texts to rename to each name. */
export const SEARCH_TERMS = Object.freeze({
  qnbn: Object.freeze(["Al Thuraya Broadband", "AlThurayaBroadband", "althuraya-broadband.example", "800 2848"]),
  althuraya: Object.freeze(["QNBN", "Qatar National Broadband", "qnbn.qa", "800 7626"]),
});
const brandOf = (to) => {
  if (!Object.hasOwn(RULES, to)) throw new Error(`No such name: ${to} (qnbn or althuraya)`);
  return to;
};

/** The text with the organisation named `to` (the code's name by default); a text without the other name is returned as it is. */
export function rebrand(text, to = BRAND) {
  if (typeof text !== "string" || !ANY[brandOf(to)].test(text)) return text;
  return RULES[to].reduce((t, [re, by]) => t.replace(re, by), text);
}

/** Whether a text names the organisation by the other name than `to`. */
export const namesOther = (text, to = BRAND) => typeof text === "string" && ANY[brandOf(to)].test(text);

/** A Dynamics 365 name (a view, a form, the app) in the code's words; null stays null. */
export const rebrandName = (name, to = BRAND) => (name == null ? null : rebrand(String(name), to));

/** Every string value in a JSON value, renamed to `to`; counts the strings changed. Keys are never touched. */
export function rebrandDeep(value, counter = { n: 0 }, to = BRAND) {
  if (typeof value === "string") {
    const next = rebrand(value, to);
    if (next !== value) counter.n++;
    return next;
  }
  if (Array.isArray(value)) return value.map((v) => rebrandDeep(v, counter, to));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = rebrandDeep(v, counter, to);
    return out;
  }
  return value;
}

const STATE = ".telecom-brand";
const FIRST_RENAME = ".rebrand-atbn";

/** Which name the data saved in `dir` gives the organisation: its record, or Al Thuraya after the first rename, else QNBN. */
export function savedBrand(dir) {
  try {
    const { brand } = JSON.parse(readFileSync(path.join(dir, STATE), "utf8"));
    if (Object.hasOwn(RULES, brand)) return brand;
  } catch {
    // No record yet: the first rename left its own mark.
  }
  return existsSync(path.join(dir, FIRST_RENAME)) ? "althuraya" : "qnbn";
}

/**
 * Gives the saved data the name `to` (the code's), once: each data/*.json whose text has the other name is rewritten (in
 * place, through a temporary file), and a record remembers the name. To Al Thuraya, QNBN's logo in data/brands goes with
 * its entry; to QNBN, the Telecommunications edition's logos are its own again (Admin choices of the group's emblem made
 * for Al Thuraya are dropped), and server/brands.js reads QNBN's logo from its website again.
 * Returns what it did, or null when the data already has that name.
 */
export function migrateDataDir(dir, { to = BRAND, log = console.log } = {}) {
  if (!existsSync(dir) || savedBrand(dir) === brandOf(to)) return null;
  const done = { files: 0, strings: 0, failed: [] };
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const file = path.join(dir, name);
    try {
      const text = readFileSync(file, "utf8");
      const special = (name === "brands.json" && to === "althuraya") || (name === "branding.json" && to === "qnbn");
      if (!ANY[to].test(text) && !special) continue;
      const counter = { n: 0 };
      let next = rebrandDeep(JSON.parse(text), counter, to);
      const before = JSON.stringify(next);
      if (name === "brands.json" && to === "althuraya") next = dropBrand(next);
      if (name === "branding.json" && to === "qnbn") next = ownLogos(next);
      if (!counter.n && JSON.stringify(next) === before) continue;
      const tmp = `${file}.rebrand.tmp`;
      const indent = /\n( +)["{[\]}]/.exec(text)?.[1].length ?? 0;
      writeFileSync(tmp, JSON.stringify(next, null, indent));
      renameSync(tmp, file);
      done.files++;
      done.strings += counter.n;
    } catch (error) {
      done.failed.push(`${name}: ${error.message}`);
    }
  }
  if (to === "althuraya") for (const logo of ["qnbn.png", "qnbn.svg", "qnbn.webp", "qnbn.jpg", "qnbn.ico"]) rmSync(path.join(dir, "brands", logo), { force: true });
  if (!done.failed.length) {
    writeFileSync(path.join(dir, STATE), JSON.stringify({ brand: to, at: new Date().toISOString(), files: done.files, strings: done.strings }));
    rmSync(path.join(dir, FIRST_RENAME), { force: true });
  }
  log(`[rebrand] saved data now names ${BRAND_NAMES[to]}: ${done.strings} texts in ${done.files} files${done.failed.length ? `; not changed: ${done.failed.join("; ")}` : ""}`);
  return done;
}

/** data/branding.json with the Telecommunications edition's own logos: no Admin choice of the group's emblem or of no wordmark (Al Thuraya's). */
function ownLogos(value) {
  const telecom = value?.editions?.telecom;
  if (!telecom || typeof telecom !== "object") return value;
  const out = structuredClone(value);
  const t = out.editions.telecom;
  for (const [key, generic] of [["emblem", "/brand/emblem.webp"], ["favicon", "/brand/emblem.webp"], ["wordmark", ""], ["wordmarkOnDark", ""]]) {
    if (t.logos && typeof t.logos === "object" && t.logos[key] === generic) delete t.logos[key];
  }
  if (t.logos && typeof t.logos === "object" && !Object.keys(t.logos).length) delete t.logos;
  if (t.imagery && typeof t.imagery === "object" && t.imagery.watermark === "") delete t.imagery.watermark;
  if (t.imagery && typeof t.imagery === "object" && !Object.keys(t.imagery).length) delete t.imagery;
  return out;
}

/** data/brands.json without QNBN's entry (its logo is its own). */
function dropBrand(value) {
  if (Array.isArray(value)) return value.filter((b) => b?.id !== "qnbn");
  if (value && typeof value === "object") {
    const out = { ...value };
    if (Array.isArray(out.brands)) out.brands = out.brands.filter((b) => b?.id !== "qnbn");
    else if (out.brands && typeof out.brands === "object") delete out.brands.qnbn;
    if (out.qnbn && typeof out.qnbn === "object") delete out.qnbn;
    return out;
  }
  return value;
}
