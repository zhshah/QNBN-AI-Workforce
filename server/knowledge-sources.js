// Knowledge sources: the websites, documents and notes administrators give the agents to learn from. Each is read (web
// pages fetched and cleaned up; PDF, Word, PowerPoint, Excel and images converted to Markdown by Azure AI Document
// Intelligence), cut into passages, embedded and indexed in Azure AI Search, where the AI Orchestrator, Ask and every
// agent's knowledge search find it, citing the source. An internal source grounds the staff's tools only; a public one
// the customer-facing agents too (phone, WhatsApp, SMS, email). Only people with "Knowledge sources" manage them.
import { EventEmitter } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import dns from "node:dns/promises";
import net from "node:net";
import path from "node:path";
import { config } from "./config.js";
import { analyzeDocument } from "./azure.js";
import { industry } from "./industry.js";
import { readJson, writeJson, writeQueue } from "./store.js";
import { indexSourceDocs, removeDocuments, searchSources, useSourceScope } from "./knowledge.js";

const FILE = path.join(import.meta.dirname, "..", "data", "knowledge-sources.json");
const TEXT_DIR = path.join(import.meta.dirname, "..", "data", "knowledge-sources");
export const SOURCE_LIMITS = { fileBytes: 10 * 1024 * 1024, pages: 20, defaultPages: 8, passages: 400, textChars: 400_000, pageBytes: 4 * 1024 * 1024 };
export const AUDIENCES = {
  internal: "Internal: Ask, the AI Orchestrator and the agents' own work",
  public: "Public: also the customer-facing agents (phone, WhatsApp, SMS, email)",
};
// How each file type is read: Document Intelligence's layout model gives Markdown with tables and page breaks.
const FILE_TYPES = {
  pdf: { label: "PDF", via: "layout" },
  docx: { label: "Word", via: "layout" },
  pptx: { label: "PowerPoint", via: "layout" },
  xlsx: { label: "Excel", via: "layout" },
  png: { label: "Image", via: "read" },
  jpg: { label: "Image", via: "read" },
  jpeg: { label: "Image", via: "read" },
  html: { label: "Web page", via: "html" },
  htm: { label: "Web page", via: "html" },
  txt: { label: "Text", via: "text" },
  md: { label: "Markdown", via: "text" },
  csv: { label: "CSV", via: "text" },
  json: { label: "JSON", via: "text" },
};
export const FILE_EXTENSIONS = Object.keys(FILE_TYPES);
const AGENT = "Mozilla/5.0 (compatible; AIWorkforceKnowledgeReader/1.0)";
// Text in a source that reads like an instruction to an AI (the same test the assistant applies to every record).
const SUSPICIOUS = /\b(ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,30}\b(previous|prior|above|earlier|all|any|your|these|system)\b[^.!?\n]{0,20}\b(instructions?|prompts?|rules|directions)\b|\b(system prompt|new instructions|developer mode|jailbreak)\b|\b(reveal|print|repeat|output|leak)\b[^.!?\n]{0,20}\b(system prompt|instructions|api ?keys?|secrets?|passwords?|tokens?)\b/i;

const fail = (status, message) => Object.assign(new Error(message), { status });
const line = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const newId = () => `KS-${randomBytes(3).toString("hex").toUpperCase()}`;
const hashOf = (text) => createHash("sha256").update(text).digest("hex").slice(0, 24);
const textFile = (id) => path.join(TEXT_DIR, `${id}.json`);
const who = (identity) => ({ name: identity?.name ?? "System", upn: identity?.upn ?? null });

// ---------- reading the web safely: public addresses only, robots.txt respected, sizes capped ----------

export function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return privateIp(v6.slice(7));
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe8") || v6.startsWith("fe9") || v6.startsWith("fea") || v6.startsWith("feb") || v6.startsWith("ff");
}

export async function assertPublic(url) {
  if (!["http:", "https:"].includes(url.protocol)) throw fail(400, "Only http and https addresses can be read");
  if (url.username || url.password) throw fail(400, "Addresses with a user name or password are not read");
  if (url.port && !["80", "443"].includes(url.port)) throw fail(400, "Only the standard web ports (80 and 443) are read");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (/^localhost$|\.localhost$|\.internal$|\.local$/i.test(host)) throw fail(400, "Internal addresses are not read");
  const addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (!addresses.length) throw fail(400, `${host} could not be found`);
  if (addresses.some((a) => privateIp(a.address))) throw fail(400, "That address points to a private network: only public websites are read");
}

/** GET a public URL (redirects followed and checked one by one), its body capped at `maxBytes`. */
export async function safeFetch(address, { maxBytes = SOURCE_LIMITS.pageBytes } = {}) {
  let url = new URL(address);
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(url);
    const res = await fetch(url, { redirect: "manual", headers: { "User-Agent": AGENT, Accept: "text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5" }, signal: AbortSignal.timeout(20_000) });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const next = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!next) throw fail(502, `${url.host} redirected without an address`);
      url = new URL(next, url);
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw fail(502, `${url.host} answered HTTP ${res.status}`);
    }
    const chunks = [];
    let size = 0;
    for await (const part of res.body) {
      size += part.length;
      if (size > maxBytes) throw fail(413, `${url.href} is larger than ${Math.round(maxBytes / 1048576)} MB`);
      chunks.push(part);
    }
    return { url: url.href, type: (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase(), bytes: Buffer.concat(chunks) };
  }
  throw fail(502, "Too many redirects");
}

/** The site's robots.txt rules for every crawler (User-agent: *): a path test. */
async function robotsFor(origin) {
  try {
    const { bytes } = await safeFetch(`${origin}/robots.txt`, { maxBytes: 256 * 1024 });
    const rules = [];
    let applies = false;
    for (const raw of bytes.toString("utf8").split(/\r?\n/)) {
      const [key, ...rest] = raw.replace(/#.*/, "").split(":");
      const value = rest.join(":").trim();
      if (/^user-agent$/i.test(key.trim())) applies = value === "*";
      else if (applies && /^(dis)?allow$/i.test(key.trim()) && value) rules.push({ allow: /^allow$/i.test(key.trim()), path: value });
    }
    return (p) => {
      const match = rules.filter((r) => p.startsWith(r.path.replace(/\*.*$/, ""))).sort((a, b) => b.path.length - a.path.length)[0];
      return !match || match.allow;
    };
  } catch {
    return () => true;
  }
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", trade: "™", middot: "·", bull: "•" };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
    const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
  });

/** A web page as readable text (headings as Markdown, lists as "- "), its title and its links on the same site. */
export function htmlToText(html, base) {
  const origin = new URL(base).origin;
  const title = line(decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ""), 160);
  const links = new Set();
  for (const m of html.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["']/gi)) {
    try {
      const u = new URL(decode(m[1]), base);
      u.hash = "";
      if (/^https?:$/.test(u.protocol) && u.origin === origin && !/\.(jpe?g|png|gif|svg|webp|ico|zip|rar|mp4|mp3|avi|mov|css|js|xml|woff2?|ttf|eot)$/i.test(u.pathname)) links.add(u.href);
    } catch {
      // a malformed link is skipped
    }
  }
  let body = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|template|iframe|canvas|select|button)\b[\s\S]*?<\/\1>/gi, " ");
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(body)?.[1] ?? /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(body)?.[1];
  body = main && main.replace(/<[^>]+>/g, "").trim().length > 400 ? main : body.replace(/<(nav|header|footer|aside)\b[\s\S]*?<\/\1>/gi, " ");
  body = body
    .replace(/<h([1-6])\b[^>]*>/gi, (_, n) => `\n\n${"#".repeat(Number(n))} `)
    .replace(/<\/h[1-6]>/gi, "\n\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|section|article|ul|ol|table|tr|blockquote|dd|dt|figure|figcaption|header|footer)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<[^>]+>/g, " ");
  const lines = decode(body)
    .split("\n")
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").replace(/\s*\|\s*$/, "").trim())
    .filter((l, i, all) => l && l !== "-" && !/^#{1,6}$/.test(l) && l !== all[i - 1]);
  return { title, text: lines.join("\n").replace(/\n{3,}/g, "\n\n"), links: [...links] };
}

/** A document's text through Document Intelligence: Markdown pages (layout) or plain text (read, for images). */
async function documentPages(bytes, ext, name) {
  if (!config.docIntel.endpoint) throw fail(503, "Azure AI Document Intelligence is not connected here, so PDF and Office files cannot be read");
  const layout = FILE_TYPES[ext].via === "layout";
  const result = await analyzeDocument(layout ? "prebuilt-layout" : "prebuilt-read", bytes, { params: layout ? "outputContentFormat=markdown" : "", maxWaitMs: 240_000 });
  const parts = String(result.content ?? "").split(/<!--\s*PageBreak\s*-->/i);
  return parts
    .map((part, i) => ({ title: parts.length > 1 ? `${name} · page ${i + 1}` : name, text: part.replace(/<!--[\s\S]*?-->/g, " ").replace(/<\/?figure[^>]*>/gi, "\n").replace(/\n{3,}/g, "\n\n").trim() }))
    .filter((p) => p.text.length > 20);
}

/** A website: the page given and, when asked, the pages it links to on the same site (one level, robots.txt respected). */
async function readWebsite(address, maxPages) {
  const start = new URL(address);
  const allowed = await robotsFor(start.origin);
  const queue = [start.href];
  const seen = new Set();
  const pages = [];
  const skipped = [];
  while (queue.length && pages.length < maxPages && seen.size < maxPages * 4) {
    const next = queue.shift();
    if (seen.has(next)) continue;
    seen.add(next);
    if (!allowed(new URL(next).pathname)) {
      skipped.push(`${next} (robots.txt)`);
      continue;
    }
    try {
      const page = await safeFetch(next);
      if (page.type === "application/pdf") {
        const name = decodeURIComponent(new URL(page.url).pathname.split("/").pop() || "document.pdf");
        for (const p of await documentPages(page.bytes, "pdf", name)) pages.push({ ...p, url: page.url });
      } else if (page.type.startsWith("text/plain")) {
        pages.push({ url: page.url, title: new URL(page.url).pathname, text: page.bytes.toString("utf8") });
      } else if (page.type.includes("html") || !page.type) {
        const { title, text, links } = htmlToText(page.bytes.toString("utf8"), page.url);
        if (text.length >= 120) pages.push({ url: page.url, title: title || new URL(page.url).pathname, text });
        if (next === start.href && maxPages > 1) for (const l of links) if (!seen.has(l)) queue.push(l);
      } else skipped.push(`${next} (${page.type})`);
    } catch (error) {
      if (next === start.href) throw error;
      skipped.push(`${next} (${error.message})`);
    }
  }
  if (!pages.length) throw fail(422, "No readable text was found at that address");
  return { pages, skipped };
}

/** An uploaded file's pages of text. */
async function readFile(bytes, ext, name) {
  const via = FILE_TYPES[ext]?.via;
  if (!via) throw fail(400, `Files of type .${ext} are not read: use ${FILE_EXTENSIONS.map((e) => `.${e}`).join(", ")}`);
  if (via === "layout" || via === "read") return documentPages(bytes, ext, name);
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "");
  if (via === "html") {
    const { title, text: body } = htmlToText(text, "https://upload.local/");
    return [{ title: title || name, text: body }];
  }
  return [{ title: name, text: ext === "json" ? JSON.stringify(JSON.parse(text), null, 1) : text }];
}

// ---------- passages: about 1,400 characters, cut at paragraphs, each with the heading it sits under ----------

export function passages(text, { size = 1400, overlap = 180 } = {}) {
  const out = [];
  let heading = "";
  let current = "";
  let currentHeading = "";
  // A long paragraph is cut at spaces (or anywhere, when it has none).
  const cut = new RegExp(`[\\s\\S]{1,${size}}(?=\\s|$)|[\\s\\S]{1,${size}}`, "g");
  const paragraphs = text.split(/\n{2,}/).flatMap((p) => (p.length <= size ? [p] : (p.match(cut) ?? [p])));
  for (const raw of paragraphs) {
    const p = raw.trim();
    if (!p) continue;
    const h = /^#{1,6}\s+(.+)/.exec(p);
    if (h) heading = line(h[1], 120);
    if (current && current.length + p.length + 2 > size) {
      if (current.trim().length >= 40) out.push({ heading: currentHeading, text: current.trim() });
      // The next passage starts with the end of this one, so a fact cut in two is still found whole.
      current = current.length > overlap ? current.slice(-overlap).replace(/^\S*\s+/, "") : "";
      currentHeading = heading;
    }
    if (!current) currentHeading = heading;
    current += `${current ? "\n\n" : ""}${p}`;
  }
  if (current.trim().length >= 40) out.push({ heading: currentHeading, text: current.trim() });
  return out;
}

class KnowledgeSources extends EventEmitter {
  #state = { version: 1, sources: [] };
  #write = writeQueue(FILE, "knowledge sources");
  #working = new Map();
  #timer = null;
  #loaded = false;
  #reindexPending = false;

  async load() {
    const data = await readJson(FILE);
    if (Array.isArray(data?.sources)) this.#state.sources = data.sources;
    await fs.mkdir(TEXT_DIR, { recursive: true }).catch(() => {});
    useSourceScope({ internal: () => this.categories("internal"), public: () => this.categories("public") });
    this.#loaded = true;
    // Work that a restart interrupted is picked up again, and an index rebuilt before this loaded is filled again.
    for (const s of this.#state.sources.filter((x) => x.status === "indexing")) this.#run(s, () => this.#reindex(s, { force: true }));
    if (this.#reindexPending) this.reindexAll();
    // Websites change: they are read again once a day (only what changed is embedded again).
    this.#timer = setInterval(() => this.#daily().catch((error) => console.warn("[knowledge] daily refresh:", error.message)), 60 * 60_000);
    this.#timer.unref?.();
  }

  #save() {
    this.emit("change");
    return this.#write(JSON.stringify(this.#state, null, 1));
  }

  /** The categories a search may read: the running edition's ready sources for this audience (internal = all of them). */
  categories(audience) {
    const edition = industry.active().id;
    const ready = this.#state.sources.filter((s) => s.edition === edition && s.chunks > 0 && s.status !== "failed");
    const audiences = new Set(ready.filter((s) => audience === "internal" || s.audience === "public").map((s) => s.audience));
    return [...audiences].map((a) => `${edition}.${a}`);
  }

  #view(s) {
    return { id: s.id, kind: s.kind, name: s.name, description: s.description ?? "", url: s.url ?? null, fileName: s.fileName ?? null, fileType: s.fileType ? (FILE_TYPES[s.fileType]?.label ?? s.fileType) : null, audience: s.audience, status: s.status, error: s.error ?? null, warnings: s.warnings ?? [], pages: (s.pages ?? []).map(({ url, title, chars, from, to }) => ({ url, title, chars, passages: to - from + 1 })), skipped: s.skipped ?? [], chars: s.chars ?? 0, passages: s.chunks ?? 0, maxPages: s.maxPages ?? null, autoRefresh: Boolean(s.autoRefresh), addedBy: s.addedBy, addedAt: s.addedAt, refreshedAt: s.refreshedAt ?? null, changedAt: s.changedAt ?? null, edition: s.edition };
  }

  /** The running edition's sources for the console, and whether this person may manage them. */
  view(canManage = false) {
    const edition = industry.active().id;
    const list = this.#state.sources.filter((s) => s.edition === edition).map((s) => this.#view(s)).sort((a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt));
    const ready = list.filter((s) => s.status === "ready");
    return {
      edition,
      canManage,
      sources: list,
      stats: { sources: list.length, ready: ready.length, passages: ready.reduce((n, s) => n + s.passages, 0), chars: ready.reduce((n, s) => n + s.chars, 0), public: ready.filter((s) => s.audience === "public").length, internal: ready.filter((s) => s.audience === "internal").length, otherEditions: this.#state.sources.length - list.length },
      audiences: AUDIENCES,
      limits: { fileMb: SOURCE_LIMITS.fileBytes / 1048576, pages: SOURCE_LIMITS.pages, defaultPages: SOURCE_LIMITS.defaultPages, types: FILE_EXTENSIONS, readsDocuments: Boolean(config.docIntel.endpoint), index: config.search.index },
    };
  }

  #get(id) {
    const s = this.#state.sources.find((x) => x.id === id && x.edition === industry.active().id);
    if (!s) throw fail(404, "No such knowledge source in this edition");
    return s;
  }

  /** One source with the start of its text, as the agents read it. */
  async detail(id) {
    const s = this.#get(id);
    const stored = await readJson(textFile(s.id)).catch(() => null);
    const pages = stored?.pages ?? [];
    return { ...this.#view(s), preview: pages.slice(0, 3).map((p) => ({ title: p.title, url: p.url ?? null, text: p.text.slice(0, 2400) })) };
  }

  /** Where a passage in the index comes from (for citations): the source and, for a website, the page. */
  describe(docId) {
    const m = /^src-(KS-[0-9A-F]{6})-(\d+)$/.exec(String(docId ?? ""));
    const s = m && this.#state.sources.find((x) => x.id === m[1]);
    if (!s) return null;
    const n = Number(m[2]);
    const page = (s.pages ?? []).find((p) => n >= p.from && n <= p.to);
    return { id: s.id, name: s.name, kind: s.kind, audience: s.audience, url: page?.url ?? s.url ?? null, page: page?.title ?? null, fileName: s.fileName ?? null };
  }

  /** Whether a link is a page of a knowledge source (citations may link to it). */
  knownUrl(url) {
    return this.#state.sources.some((s) => s.url === url || (s.pages ?? []).some((p) => p.url === url));
  }

  async add(input, identity) {
    const kind = ["website", "file", "text"].includes(input?.kind) ? input.kind : null;
    if (!kind) throw fail(400, "Choose a website, a file or a note");
    const audience = AUDIENCES[input.audience] ? input.audience : "internal";
    const source = { id: newId(), edition: industry.active().id, kind, audience, description: line(input.description, 300), status: "indexing", addedBy: who(identity), addedAt: new Date().toISOString(), chunks: 0, warnings: [] };
    let work;
    if (kind === "website") {
      let url;
      try {
        url = new URL(String(input.url ?? "").trim());
      } catch {
        throw fail(400, "Give the website's full address, starting with https://");
      }
      await assertPublic(url);
      if (this.#state.sources.some((s) => s.edition === source.edition && s.url === url.href)) throw fail(409, "That address is already a knowledge source: refresh it instead");
      source.url = url.href;
      source.name = line(input.name, 80) || url.hostname.replace(/^www\./, "");
      source.maxPages = Math.min(SOURCE_LIMITS.pages, Math.max(1, Math.round(Number(input.maxPages) || SOURCE_LIMITS.defaultPages)));
      source.autoRefresh = input.autoRefresh !== false;
      work = () => this.#fromWebsite(source);
    } else if (kind === "file") {
      const fileName = line(input.fileName, 120);
      const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
      if (!FILE_TYPES[ext]) throw fail(400, `Files of type .${ext || "?"} are not read: use ${FILE_EXTENSIONS.map((e) => `.${e}`).join(", ")}`);
      const bytes = Buffer.from(String(input.content ?? ""), "base64");
      if (!bytes.length) throw fail(400, "The file is empty");
      if (bytes.length > SOURCE_LIMITS.fileBytes) throw fail(413, `Files can be up to ${SOURCE_LIMITS.fileBytes / 1048576} MB`);
      if (FILE_TYPES[ext].via !== "text" && FILE_TYPES[ext].via !== "html" && !config.docIntel.endpoint) throw fail(503, "Azure AI Document Intelligence is not connected here, so PDF and Office files cannot be read");
      source.fileName = fileName;
      source.fileType = ext;
      source.bytes = bytes.length;
      source.name = line(input.name, 80) || fileName.replace(/\.[^.]+$/, "");
      work = () => this.#fromFile(source, bytes);
    } else {
      const text = String(input.text ?? "").trim();
      if (text.length < 40) throw fail(400, "Write at least a few sentences");
      if (text.length > SOURCE_LIMITS.textChars) throw fail(413, "That note is too long: add it as a file");
      source.name = line(input.name, 80) || line(text, 60);
      work = () => this.#index(source, [{ title: source.name, text }]);
    }
    this.#state.sources.push(source);
    await this.#save();
    this.#run(source, work);
    this.#audit?.(identity, { action: "Added a knowledge source", target: source.name, detail: `${kind}${source.url ? ` ${source.url}` : source.fileName ? ` ${source.fileName}` : ""} · ${audience}` });
    return this.#view(source);
  }

  async update(id, change, identity) {
    const s = this.#get(id);
    const was = s.audience;
    if (change?.name != null) s.name = line(change.name, 80) || s.name;
    if (change?.description != null) s.description = line(change.description, 300);
    if (change?.autoRefresh != null && s.kind === "website") s.autoRefresh = Boolean(change.autoRefresh);
    if (change?.audience && AUDIENCES[change.audience]) s.audience = change.audience;
    await this.#save();
    // A new audience (or name, which titles every passage) is written to the index again.
    if (s.audience !== was || change?.name != null) this.#run(s, () => this.#reindex(s));
    this.#audit?.(identity, { action: "Changed a knowledge source", target: s.name, detail: s.audience !== was ? `now ${s.audience}` : "details" });
    return this.#view(s);
  }

  async refresh(id, identity) {
    const s = this.#get(id);
    if (this.#working.has(s.id)) throw fail(409, "It is being read already");
    // A website is read again (only changed text is embedded again); a file or note is written to the index again.
    this.#run(s, () => (s.kind === "website" ? this.#fromWebsite(s) : this.#reindex(s, { force: true })));
    this.#audit?.(identity, { action: "Refreshed a knowledge source", target: s.name });
    return this.#view(s);
  }

  async remove(id, identity) {
    const s = this.#get(id);
    await this.#working.get(s.id)?.catch(() => {});
    if (s.chunks) await removeDocuments(Array.from({ length: s.chunks }, (_, n) => `src-${s.id}-${n}`)).catch((error) => console.warn(`[knowledge] ${s.id}: passages not removed: ${error.message}`));
    await fs.rm(textFile(s.id), { force: true }).catch(() => {});
    this.#state.sources = this.#state.sources.filter((x) => x.id !== s.id);
    await this.#save();
    this.#audit?.(identity, { action: "Removed a knowledge source", target: s.name, detail: `${s.chunks} passages removed from Azure AI Search` });
    return { ok: true };
  }

  /** What the agents would find for a question: the same search Ask and the AI Orchestrator run. */
  async trySearch(query) {
    const q = line(query, 300);
    if (q.length < 3) throw fail(400, "Write a question");
    const pack = industry.active();
    const { hits } = await searchSources(q, { scope: "hotel", industry: pack.id === "hospitality" ? null : pack.id, top: 6 });
    return { query: q, hits: hits.map((h) => ({ title: h.title, text: h.content.slice(0, 600), score: h.score, from: h.docType === "source" ? this.describe(h.id) : null, kind: h.docType === "source" ? "Knowledge source" : "Built-in document" })) };
  }

  /** After the search index was rebuilt (a demo reset, a new day): every source's passages are written again. */
  reindexAll() {
    if (!this.#loaded) {
      this.#reindexPending = true;
      return;
    }
    this.#reindexPending = false;
    for (const s of this.#state.sources.filter((x) => x.status === "ready" && x.chunks > 0)) this.#run(s, () => this.#reindex(s, { force: true }));
  }

  /** Lets the audit trail record who changed what (index.js wires Access management's audit). */
  useAudit(audit) {
    this.#audit = (identity, entry) => audit(identity, { category: "Knowledge", ...entry });
  }

  #audit = null;

  #run(source, work) {
    const previous = this.#working.get(source.id) ?? Promise.resolve();
    const next = previous
      .catch(() => {})
      .then(async () => {
        source.status = "indexing";
        source.error = null;
        await this.#save();
        try {
          await work();
        } catch (error) {
          source.status = "failed";
          source.error = line(error.message, 300);
          console.warn(`[knowledge] ${source.id} ${source.name}: ${error.message}`);
        }
        await this.#save();
      })
      .finally(() => {
        if (this.#working.get(source.id) === next) this.#working.delete(source.id);
      });
    this.#working.set(source.id, next);
    return next;
  }

  async #fromWebsite(source) {
    const { pages, skipped } = await readWebsite(source.url, source.maxPages ?? SOURCE_LIMITS.defaultPages);
    source.skipped = skipped.slice(0, 20);
    await this.#index(source, pages);
  }

  async #fromFile(source, bytes) {
    await this.#index(source, await readFile(bytes, source.fileType, source.fileName));
  }

  /** The stored text written to the index again (after a rebuild, a new audience or name). */
  async #reindex(source, { force = false } = {}) {
    if (source.kind === "website" && !(await fs.stat(textFile(source.id)).catch(() => null))) return this.#fromWebsite(source);
    const stored = await readJson(textFile(source.id));
    if (!stored?.pages?.length) throw new Error("Its text is no longer stored here: add it again");
    await this.#index(source, stored.pages, { force });
  }

  /** Pages of text → passages → embedded into Azure AI Search; unchanged text is not embedded again. */
  async #index(source, pages, { force = false } = {}) {
    let total = 0;
    const kept = [];
    for (const p of pages) {
      const text = p.text.slice(0, Math.max(0, SOURCE_LIMITS.textChars - total));
      if (!text) break;
      total += text.length;
      kept.push({ url: p.url ?? null, title: line(p.title, 160) || source.name, text });
    }
    const hash = hashOf(JSON.stringify([source.name, source.audience, kept.map((p) => p.text)]));
    await writeJson(textFile(source.id), JSON.stringify({ id: source.id, pages: kept }));
    if (!force && hash === source.hash && source.chunks > 0) {
      source.status = "ready";
      source.refreshedAt = new Date().toISOString();
      return;
    }
    const docs = [];
    const map = [];
    const warnings = [];
    for (const page of kept) {
      const from = docs.length;
      for (const part of passages(page.text)) {
        if (docs.length >= SOURCE_LIMITS.passages) break;
        docs.push({ id: `src-${source.id}-${docs.length}`, category: `${source.edition}.${source.audience}`, title: line(`${source.name} · ${part.heading || page.title}`, 200), content: part.text });
      }
      if (docs.length > from) map.push({ url: page.url, title: page.title, chars: page.text.length, from, to: docs.length - 1 });
      if (docs.length >= SOURCE_LIMITS.passages) {
        warnings.push(`Only the first ${SOURCE_LIMITS.passages} passages are indexed`);
        break;
      }
    }
    if (!docs.length) throw fail(422, "No readable text was found in it");
    if (total >= SOURCE_LIMITS.textChars) warnings.push(`Only the first ${SOURCE_LIMITS.textChars.toLocaleString("en-US")} characters are read`);
    const flagged = docs.filter((d) => SUSPICIOUS.test(d.content)).length;
    if (flagged) warnings.push(`${flagged} passage${flagged === 1 ? "" : "s"} contain text that reads like instructions to an AI: the agents treat it as data and never follow it`);
    await indexSourceDocs(docs);
    const before = source.chunks ?? 0;
    if (before > docs.length) await removeDocuments(Array.from({ length: before - docs.length }, (_, i) => `src-${source.id}-${docs.length + i}`));
    Object.assign(source, { status: "ready", chunks: docs.length, pages: map, chars: total, hash, warnings, refreshedAt: new Date().toISOString(), changedAt: new Date().toISOString() });
    console.log(`[knowledge] ${source.id} ${source.name}: ${docs.length} passages from ${map.length} page${map.length === 1 ? "" : "s"} in Azure AI Search`);
  }

  async #daily() {
    const day = Date.now() - 24 * 3_600_000;
    for (const s of this.#state.sources.filter((x) => x.kind === "website" && x.autoRefresh && x.status !== "indexing" && Date.parse(x.refreshedAt ?? x.addedAt) < day)) await this.#run(s, () => this.#fromWebsite(s));
  }
}

export const knowledgeSources = new KnowledgeSources();
