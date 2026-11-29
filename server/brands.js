// The organisations' logos, from the backend: each organisation the platform names (QNBN's clients, the partner
// agents' organisations, the authorities and utilities) has its official website on record, and its logo is the mark
// the organisation publishes there (its touch icon, or its largest square icon), fetched once and kept with the app's
// data. Screens ask for a logo by name; an organisation without one (or a fictional contractor) shows its initials.
// Administrators correct a website or the other names, read the logos again or upload one, and add any organisation
// (a client from the records, or by name) and remove those they added (Admin › Organisation logos).
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import { readJson, writeQueue } from "./store.js";
import { safeFetch } from "./knowledge-sources.js";

const FILE = process.env.BRANDS_FILE || path.join(import.meta.dirname, "..", "data", "brands.json");
const DIR = process.env.BRANDS_DIR || path.join(import.meta.dirname, "..", "data", "brands");
const MAX_LOGO_BYTES = 1024 * 1024;
const REFRESH_MS = 7 * 24 * 3_600_000;
// Adding an organisation waits this long for its logo; a slow website finishes in the background.
const READ_WAIT_MS = 25_000;
const MAX_ALIASES = 12;
// Addresses under /api/brands that are not an organisation.
const RESERVED = new Set(["refresh", "candidates", "logo"]);

// The organisations and their official websites (the logo is read from the site, never stored in the code).
const SEED = [
  ["ooredoo", "Ooredoo", "https://www.ooredoo.qa/", ["Ooredoo Qatar", "ACC-OOREDOO"]],
  ["vodafone-qatar", "Vodafone Qatar", "https://www.vodafone.qa/en", ["Vodafone", "ACC-VODAFONE"]],
  ["moi", "Ministry of Interior (MoI)", "https://portal.moi.gov.qa/wps/portal", ["Ministry of Interior", "MoI", "ACC-MOI", "Civil Defense"]],
  ["mofa", "Ministry of Foreign Affairs (MoFA)", "https://mofa.gov.qa/en", ["Ministry of Foreign Affairs", "MoFA", "ACC-MOFA"]],
  ["mcit", "Ministry of Communications and IT (MCIT)", "https://www.mcit.gov.qa/", ["Ministry of Communications and IT", "MCIT", "ACC-MCIT", "Government Network (GN)", "GN"]],
  ["diwan", "Emiri Diwan", "https://www.diwan.gov.qa/", ["ACC-DIWAN"]],
  ["cra", "Communications Regulatory Authority (CRA)", "https://www.cra.gov.qa/en", ["Communications Regulatory Authority", "CRA", "ACC-CRA"]],
  ["mm", "Ministry of Municipality (Baladiya)", "https://www.mm.gov.qa/", ["Ministry of Municipality", "Baladiya", "ACC-MME"]],
  ["moehe", "Ministry of Education and Higher Education (MOEHE)", "https://www.edu.gov.qa/", ["Ministry of Education and Higher Education", "MOEHE", "ACC-MOEHE"]],
  ["moph", "Ministry of Public Health (MoPH)", "https://www.moph.gov.qa/", ["Ministry of Public Health", "MoPH", "ACC-MOPH"]],
  ["hmc", "Hamad Medical Corporation (HMC)", "https://www.hamad.qa/EN/Pages/default.aspx", ["Hamad Medical Corporation", "HMC", "ACC-HMC"]],
  ["ashghal", "Public Works Authority (Ashghal)", "https://www.ashghal.gov.qa/", ["Ashghal", "Public Works Authority", "ACC-PWA"]],
  ["sc", "Supreme Committee for Delivery & Legacy (SC)", "https://www.sc.qa/", ["Supreme Committee for Delivery & Legacy", "ACC-SC"]],
  ["sjc", "Supreme Judicial Council (SJC)", "https://www.sjc.gov.qa/", ["Supreme Judicial Council", "SJC", "ACC-SJC"]],
  ["ncsa", "National Cyber Security Agency (NCSA)", "https://www.ncsa.gov.qa/", ["National Cyber Security Agency", "NCSA", "ACC-NCSA"]],
  ["customs", "General Authority of Customs (GAC)", "https://www.customs.gov.qa/", ["General Authority of Customs", "Customs", "ACC-GAC"]],
  ["qm", "Qatar Museums", "https://qm.org.qa/", ["ACC-QM"]],
  ["qatarenergy", "QatarEnergy", "https://www.qatarenergy.qa/", ["ACC-QE"]],
  ["qatargas", "Qatargas", "https://www.qatarenergylng.qa/", ["QatarEnergy LNG", "ACC-QG"]],
  ["mcdermott", "McDermott", "https://www.mcdermott.com/", ["ACC-MCD"]],
  ["totalenergies", "TotalEnergies", "https://totalenergies.com/", ["ACC-TOTAL"]],
  ["saipem", "Saipem", "https://www.saipem.com/", ["ACC-SAIPEM"]],
  ["dukhan", "Dukhan Bank", "https://www.dukhanbank.com/", ["ACC-DUKHAN"]],
  ["qiib", "QIIB", "https://www.qiib.com.qa/", ["ACC-QIIB"]],
  ["bein", "beIN Sports", "https://www.beinsports.com/", ["beIN", "ACC-BEIN"]],
  ["alkass", "Al Kass Sports Channels", "https://www.alkass.net/", ["Al Kass", "ACC-ALKASS"]],
  ["msheireb", "Msheireb Properties", "https://www.msheireb.com/", ["Msheireb", "ACC-MSHEIREB"]],
  ["microsoft", "Microsoft", "https://www.microsoft.com/", ["ACC-MSFT"]],
  ["google", "Google", "https://www.google.com/", ["ACC-GOOGLE"]],
  ["eshailsat", "Es'hailSat", "https://www.eshailsat.qa/", ["ACC-ESHAILSAT"]],
  ["gbi", "Gulf Bridge International (GBI)", "https://www.gbiinc.com/", ["Gulf Bridge International", "GBI", "ACC-GBI"]],
  ["gsma", "GSMA · MWC Doha", "https://www.mwcdoha.com/", ["GSMA", "MWC Doha", "ACC-GSMA"]],
  ["hia", "Hamad International Airport", "https://dohahamadairport.com/", ["HIA", "ACC-HIA"]],
  ["qf", "Qatar Foundation", "https://www.qf.org.qa/", ["QF", "ACC-QF"]],
  ["qstp", "Qatar Science & Technology Park", "https://qstp.org.qa/", ["QSTP", "ACC-QSTP"]],
  ["aspire", "Aspire Zone Foundation", "https://www.aspirezone.qa/", ["Aspire", "ACC-ASPIRE"]],
  ["kahramaa", "Kahramaa", "https://www.km.qa/", ["ACC-KAHRAMAA", "Qatar General Electricity & Water Corporation"]],
  ["qnbn", "Qatar National Broadband Network", "https://qnbn.qa/", ["QNBN", "ACC-QNBN"]],
  // The hotel edition's partners' organisations (their AI agents in the Agent Mesh).
  ["mowasalat", "Mowasalat (Karwa)", "https://www.karwa.qa/", ["Mowasalat", "Karwa"]],
  ["qatar-airways", "Qatar Airways", "https://www.qatarairways.com/", []],
  ["visit-qatar", "Visit Qatar", "https://visitqatar.com/", []],
];
// The organisations that come with the app: corrected, never removed.
const SEEDED = new Set(SEED.map(([id]) => id));

const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const fail = (status, message) => Object.assign(new Error(message), { status });
const line = (s, max) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const ATTR = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] ?? null;
const wait = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms, false);
    timer.unref?.();
  });

/** A website's address as typed ("www.example.qa" is https://www.example.qa/); null when nothing is typed. */
function siteOf(input) {
  const text = line(input, 300);
  if (!text) return null;
  let url = null;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    // reported below
  }
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) throw fail(400, "Give the website's address, for example https://www.example.qa/");
  return url.href;
}

/** An uploaded logo (base64): PNG, JPEG, WebP or SVG without scripts, up to 1 MB. */
function logoOf(content) {
  const bytes = Buffer.from(String(content ?? ""), "base64");
  if (!bytes.length || bytes.length > MAX_LOGO_BYTES) throw fail(413, "A logo can be up to 1 MB");
  const type = imageType(bytes);
  if (!type) throw fail(400, "Use a PNG, JPEG, WebP or SVG image (an SVG without scripts)");
  return { bytes, contentType: type };
}

/** What kind of image the bytes are (never trusted from the server's header alone). */
function imageType(bytes, declared = "") {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.length > 6 && bytes.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
  if (bytes.length > 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (bytes.length > 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return "image/x-icon";
  const head = bytes.subarray(0, 600).toString("utf8").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg\b/i.test(head) || /svg/i.test(declared)) {
    const text = bytes.toString("utf8");
    // Served as an image only, and only when it carries nothing active.
    return /<svg\b/i.test(text) && !/<script|<foreignObject|\bon[a-z]+\s*=|javascript:|<iframe|<embed|<object/i.test(text) ? "image/svg+xml" : null;
  }
  return null;
}

/** The icons a home page declares, best first: an SVG icon, the touch icon, then the largest square icon, then /favicon.ico. */
function iconsOf(html, base) {
  const found = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = (ATTR(tag, "rel") ?? "").toLowerCase();
    const href = ATTR(tag, "href");
    if (!href || !/\bicon\b|apple-touch-icon/.test(rel) || /mask-icon/.test(rel)) continue;
    let url;
    try {
      url = new URL(href.replace(/&amp;/g, "&"), base).href;
    } catch {
      continue;
    }
    const type = (ATTR(tag, "type") ?? "").toLowerCase();
    const size = Math.max(0, ...String(ATTR(tag, "sizes") ?? "").split(/\s+/).map((s) => Number(s.split("x")[0]) || 0));
    const score = type.includes("svg") || /\.svg(\?|$)/i.test(url) ? 1000 : rel.includes("apple-touch-icon") ? Math.max(size, 180) : size || 32;
    found.push({ url, score });
  }
  // A page that declares no icon still shows its logo: the first image whose address, name or class says "logo".
  for (const tag of (html.match(/<img\b[^>]*>/gi) ?? []).filter((x) => /logo/i.test(x)).slice(0, 2)) {
    const src = ATTR(tag, "src");
    if (!src || /^data:/i.test(src)) continue;
    try {
      found.push({ url: new URL(src.replace(/&amp;/g, "&"), base).href, score: 20 });
    } catch {
      // a malformed address is skipped
    }
  }
  found.push({ url: new URL("/favicon.ico", base).href, score: 16 });
  const seen = new Set();
  return found.sort((a, b) => b.score - a.score).filter((c) => !seen.has(c.url) && seen.add(c.url));
}

class Brands extends EventEmitter {
  #state = { version: 1, brands: {} };
  #write = writeQueue(FILE, "brands");
  #running = null;

  async load() {
    const data = await readJson(FILE).catch(() => null);
    if (data?.brands) this.#state.brands = data.brands;
    await fs.mkdir(DIR, { recursive: true }).catch(() => {});
    // New organisations in the seed join; what people corrected (a website, an uploaded logo) stays.
    for (const [id, name, site, aliases] of SEED) {
      const b = this.#state.brands[id];
      if (!b) this.#state.brands[id] = { id, name, site, aliases, logo: null, status: "new" };
      else if (!b.custom) Object.assign(b, { name, ...(b.site !== site ? { site, status: b.logo ? b.status : "new" } : {}), aliases: [...new Set([...(b.aliases ?? []), ...aliases])] });
    }
    // A logo a restart interrupted is read again.
    for (const b of Object.values(this.#state.brands)) if (b.status === "reading") b.status = b.logo ? "ready" : "new";
    await this.#save();
  }

  /** Reads the logos it does not have yet (and every week, all of them), in the background. */
  start() {
    const run = () => this.refresh({ missingOnly: true }).catch((error) => console.warn("[brands]", error.message));
    setTimeout(run, 15_000).unref?.();
    setInterval(() => this.refresh({ missingOnly: false, olderThanMs: REFRESH_MS }).catch(() => {}), 24 * 3_600_000).unref?.();
  }

  #save() {
    this.emit("change");
    return this.#write(JSON.stringify(this.#state, null, 1));
  }

  #view(b) {
    return { id: b.id, name: b.name, aliases: b.aliases ?? [], site: b.site ?? null, logo: b.logo ? `/api/brands/${b.id}/logo?v=${encodeURIComponent(b.logo.fetchedAt ?? "")}` : null, source: b.logo?.source ?? null, fetchedAt: b.logo?.fetchedAt ?? null, uploaded: Boolean(b.logo?.uploaded), status: b.status, error: b.error ?? null, added: b.added ? { at: b.added.at ?? null, by: b.added.by ?? null, from: b.added.from ?? null } : null, removable: !SEEDED.has(b.id) };
  }

  view() {
    const list = Object.values(this.#state.brands).map((b) => this.#view(b)).sort((a, b) => a.name.localeCompare(b.name));
    return { brands: list, stats: { organisations: list.length, withLogo: list.filter((b) => b.logo).length, added: list.filter((b) => b.removable).length } };
  }

  /** An organisation by its ID (only the list's own entries). */
  #get(id) {
    return Object.hasOwn(this.#state.brands, id) ? this.#state.brands[id] : null;
  }

  /** The brand an organisation's name, short name or client ID belongs to. */
  find(name) {
    const n = norm(name);
    if (!n) return null;
    return Object.values(this.#state.brands).find((b) => norm(b.name) === n || norm(b.id) === n || (b.aliases ?? []).some((a) => norm(a) === n)) ?? null;
  }

  /** The cached logo file of a brand: { file, contentType } or null. */
  logoFile(id) {
    const b = this.#get(id);
    return b?.logo?.file ? { file: path.join(DIR, b.logo.file), contentType: b.logo.contentType } : null;
  }

  /** Reads one organisation's logo from its website (its declared icons, best first). */
  async #fetch(b) {
    // A home page that refuses a reader (a firewall, a missing page) still has its icons at the usual addresses.
    const page = await safeFetch(b.site, { maxBytes: 3 * 1024 * 1024 }).catch(() => null);
    const origin = new URL(b.site).origin;
    const candidates = page ? iconsOf(page.bytes.toString("utf8"), page.url) : ["/apple-touch-icon.png", "/favicon.png", "/favicon.ico"].map((p) => ({ url: `${origin}${p}`, score: 0 }));
    let lastError = page ? null : new Error(`${new URL(b.site).host} did not answer`);
    for (const c of candidates.slice(0, 6)) {
      try {
        const icon = await safeFetch(c.url, { maxBytes: MAX_LOGO_BYTES });
        const type = imageType(icon.bytes, icon.type);
        if (!type || icon.bytes.length < 100) continue;
        return { bytes: icon.bytes, contentType: type, source: icon.url };
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError ?? new Error("The website declares no usable icon");
  }

  async #store(b, { bytes, contentType, source, uploaded = false }) {
    const ext = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/x-icon": "ico", "image/svg+xml": "svg" }[contentType];
    const file = `${b.id}.${ext}`;
    await this.#dropFiles(b.id, file);
    await fs.writeFile(path.join(DIR, file), bytes);
    b.logo = { file, contentType, bytes: bytes.length, source, fetchedAt: new Date().toISOString(), uploaded };
    b.status = "ready";
    b.error = null;
  }

  async #dropFiles(id, keep = null) {
    for (const old of await fs.readdir(DIR).catch(() => [])) if (old.startsWith(`${id}.`) && old !== keep) await fs.rm(path.join(DIR, old), { force: true }).catch(() => {});
  }

  /** Reads one organisation's logo from its website and keeps it; true when it was read. */
  async #read(b) {
    try {
      const logo = await this.#fetch(b);
      // Removed while its website was being read: nothing to keep.
      if (this.#get(b.id) !== b) return false;
      await this.#store(b, logo);
      return true;
    } catch (error) {
      b.status = b.logo ? "ready" : "unavailable";
      b.error = String(error.message).slice(0, 160);
      return false;
    }
  }

  /** Reads one organisation's logo now: up to READ_WAIT_MS here, then in the background (saved when it is there). */
  async #readSoon(b) {
    b.status = "reading";
    b.error = null;
    const reading = this.#read(b)
      .then(() => this.#save())
      .catch((error) => console.warn("[brands]", error.message));
    await Promise.race([reading, wait(READ_WAIT_MS)]);
  }

  /** Other names as typed (a list, or separated by commas): each once, none that names another organisation. */
  #aliases(input, name, selfId = null) {
    const typed = (Array.isArray(input) ? input : String(input ?? "").split(/[,;\n]/)).map((a) => line(a, 80)).filter(Boolean);
    const seen = new Set([norm(name)]);
    const list = typed.filter((a) => norm(a) && !seen.has(norm(a)) && seen.add(norm(a))).slice(0, MAX_ALIASES);
    const taken = list.map((a) => [a, this.find(a)]).filter(([, b]) => b && b.id !== selfId);
    if (taken.length) throw fail(409, taken.map(([a, b]) => `“${a}” already names ${b.name}`).join(" · "));
    return list;
  }

  /** A new organisation's ID from its name ("Al Rayyan TV" is al-rayyan-tv), unique and never a route's own word. */
  #newId(name) {
    const stem = norm(name).replace(/ /g, "-").slice(0, 36).replace(/-+$/, "");
    const base = stem.length >= 2 ? stem : `org${stem ? `-${stem}` : ""}`;
    let id = base;
    for (let n = 2; this.#get(id) || RESERVED.has(id); n++) id = `${base}-${n}`;
    return id;
  }

  /** Reads the logos again: those missing (or older than `olderThanMs`), or one organisation's. */
  refresh({ missingOnly = true, olderThanMs = null, id = null } = {}) {
    this.#running ??= (async () => {
      let done = 0;
      for (const b of Object.values(this.#state.brands)) {
        if (id && b.id !== id) continue;
        if (!b.site || b.logo?.uploaded) continue;
        if (!id && missingOnly && b.logo) continue;
        if (!id && olderThanMs && b.logo && Date.now() - Date.parse(b.logo.fetchedAt) < olderThanMs) continue;
        if (await this.#read(b)) done++;
      }
      await this.#save();
      if (done) console.log(`[brands] ${done} organisation logo${done === 1 ? "" : "s"} read from their websites`);
      return this.view();
    })().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  /**
   * An administrator adds an organisation: its name (a client from the records, or typed), its website (the logo is read
   * from it) or an uploaded logo, and the other names screens know it by (a short name, the client ID).
   */
  async add(input = {}, by = null) {
    const name = line(input.name, 80);
    if (name.length < 2) throw fail(400, "Give the organisation's name");
    const same = this.find(name);
    if (same) throw fail(409, same.name === name ? `${name} is already in the list` : `“${name}” is already in the list, as ${same.name}`);
    const aliases = this.#aliases(input.aliases, name);
    const site = siteOf(input.site);
    const upload = input.content ? logoOf(input.content) : null;
    if (!site && !upload) throw fail(400, "Give its website (the logo is read from it) or upload its logo");
    const b = { id: this.#newId(name), name, site, aliases, logo: null, status: "new", custom: true, added: { at: new Date().toISOString(), by: line(by?.name, 80) || null, from: line(input.from, 60) || null } };
    this.#state.brands[b.id] = b;
    if (upload) await this.#store(b, { ...upload, source: "Uploaded in Admin", uploaded: true });
    else await this.#readSoon(b);
    await this.#save();
    return this.#view(b);
  }

  /** An administrator removes an organisation they added (with its logo); the ones that come with the app stay. */
  async remove(id) {
    const b = this.#get(id);
    if (!b) throw fail(404, "No such organisation");
    if (SEEDED.has(id)) throw fail(409, `${b.name} comes with the app: correct its website, other names or logo instead`);
    delete this.#state.brands[id];
    await this.#dropFiles(id);
    await this.#save();
    return { removed: id, name: b.name };
  }

  /** Of these organisations (each a name and other names), the ones no organisation here is known by, each once. */
  unlisted(candidates = []) {
    const seen = new Set();
    return candidates.filter((c) => {
      const names = [c.name, ...(c.aliases ?? [])].filter((n) => norm(n));
      if (!names.length || names.some((n) => seen.has(norm(n)) || this.find(n))) return false;
      for (const n of names) seen.add(norm(n));
      return true;
    });
  }

  /** An administrator corrects an organisation's website (its logo is read again) or its other names. */
  async update(id, input) {
    const b = this.#get(id);
    if (!b) throw fail(404, "No such organisation");
    const site = input?.site != null ? siteOf(input.site) : undefined;
    if (site === null) throw fail(400, "Give the website's address, for example https://www.example.qa/");
    const aliases = Array.isArray(input?.aliases) ? this.#aliases(input.aliases, b.name, b.id) : null;
    if (aliases) Object.assign(b, { aliases, custom: true });
    if (site) {
      b.site = site;
      b.custom = true;
      if (!b.logo?.uploaded) await this.#readSoon(b);
    }
    await this.#save();
    return this.#view(b);
  }

  /** An administrator uploads the organisation's logo (PNG, JPEG, WebP or SVG up to 1 MB). */
  async upload(id, { content } = {}) {
    const b = this.#get(id);
    if (!b) throw fail(404, "No such organisation");
    await this.#store(b, { ...logoOf(content), source: "Uploaded in Admin", uploaded: true });
    b.custom = true;
    await this.#save();
    return this.#view(b);
  }
}

export const brands = new Brands();
export { iconsOf, imageType };
