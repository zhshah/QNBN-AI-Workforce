import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import path from "node:path";
import { chatJson, chatText } from "./azure.js";
import { config, HOTEL_DEFAULTS } from "./config.js";
import { AGENTS, CONTACTS, setHotelEdition, setOtherEditionContacts } from "./personas.js";
import { readJson, writeQueue } from "./store.js";
import { BUILT_IN_PACKS } from "./industry-packs.js";
import { HOTEL_KNOWLEDGE } from "./seed-data.js";
import { indexIndustryKnowledge, industryDocumentCount, searchKnowledge } from "./knowledge.js";
import { compileVocabulary, GENERIC_ICONS, GENERIC_LABELS, GENERIC_TERMS, GENERIC_WORDS, HOTEL_LABELS, HOTEL_TERMS, HOTEL_WORDS, ICON_NAMES, wordingChanges } from "./vocabulary.js";
import { KIT_ICONS, modelOf, modelProblems } from "./edition-kit.js";

/**
 * The Industry Accelerator: the hotel's platform re-targeted at another industry in one click. Applying a pack recasts
 * the seven agents (names, titles, departments, personas), switches the knowledge the agents answer from (the pack's
 * documents in Azure AI Search), installs the industry's business processes in the designer (Azure SQL) with the
 * people they involve, and re-brands the console: its names, theme and vocabulary, which every screen, message and
 * prompt then speaks. The hotel itself is a pack too: "Back to Hospitality" restores the agents exactly as saved and
 * every word as written. The data (CRM, Fabric, bookings) is never changed. Packs can be generated with AI.
 */

// INDUSTRY_FILE: a different file for the running edition and the industry lock (the tests use a temporary one).
const FILE = process.env.INDUSTRY_FILE || path.join(import.meta.dirname, "..", "data", "industry.json");
const ROLE_KEYS = ["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it"];
const OVERLAY = ["name", "title", "department", "summary", "persona"];
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const slug = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "industry";
// The hotel's own agents as the designer saved them, kept while another pack recasts them.
const HOTEL_AGENTS = {};
// The guest-request categories and fault types the playbooks route by (playbooks/guestRequest.js, maintenance.js).
const REQUEST_CATEGORY_KEYS = ["valet_parking", "housekeeping", "luggage", "laundry", "in_room_dining", "celebration", "transport", "wake_up_call", "other"];
const ISSUE_KEYS = ["air_conditioning", "plumbing", "electrical", "tv", "door_lock", "other_maintenance"];
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
// Drafting a pack runs in the background (startGeneration): each AI call may take its time.
const GENERATE_MS = 170_000;

/** The Oil & Gas model, shortened: the example a generated industry's model follows. */
function exampleModel() {
  const m = BUILT_IN_PACKS.oilgas?.model;
  if (!m) return null;
  const cut = (value, n) => (Array.isArray(value) ? value.slice(0, n) : value);
  // The edition's data module adds live alarms and Showcase stories to its model: not part of what a draft writes.
  const { alarms: _alarms, showcase: _showcase, ...rest } = m;
  return {
    ...rest,
    queue: { ...m.queue, items: cut(m.queue.items, 3) },
    causes: { ...m.causes, items: cut(m.causes.items, 3) },
    accounts: { ...m.accounts, items: cut(m.accounts.items, 2) },
    case: { serves: cut(m.case.serves, 2), pain: cut(m.case.pain, 2), success: cut(m.case.success, 2) },
    ask: { ...m.ask, questions: cut(m.ask.questions, 2) },
    board: cut(m.board, 2).map((b) => ({ ...b, rows: cut(b.rows, 2) })),
    records: m.records.filter((r) => r.id === "accounts" || r.id === "inventory").map((r) => ({ ...r, rows: cut(r.rows, 2) })),
    acronyms: cut(m.acronyms, 4),
  };
}

/** A generated pack's vocabulary: the AI's words where it gave them, generic ones otherwise (never the hotel's). */
function vocabularyOf(drafted, terms) {
  const words = {};
  for (const key of HOTEL_WORDS) {
    const value = clip(drafted?.words?.[key], 40);
    if (value && !/\b(hotel|guest|concierge)s?\b/i.test(value)) words[key] = value;
  }
  const fallback = { airport_transfer: "Transport arrangement", maintenance: `${capital(terms.site)} maintenance`, it_incident: "Wi-Fi incident", staff_cover: "Shift cover", late_arrival: "Missed appointment", waitlist_offer: "Waitlist offer", late_checkout: "Overdue follow-up", guest_request: `${capital(terms.customer)} request` };
  const labels = { ...GENERIC_LABELS };
  for (const key of HOTEL_LABELS) {
    const value = clip(drafted?.labels?.[key], 200);
    if (value && !/\b(hotel|guest|concierge)s?\b/i.test(value)) labels[key] = value;
  }
  const stay = capital(terms.stay ?? "stay");
  if (stay !== "Stay") Object.assign(labels, { Stay: stay, "Stay value": `${stay} value`, "Stay status": `${stay} status` });
  return {
    views: { dashboard: clip(drafted?.views?.dashboard, 30) || terms.today, twin: clip(drafted?.views?.twin, 30) || `Live ${terms.site}` },
    missions: Object.fromEntries(Object.entries(fallback).map(([type, label]) => [type, clip(drafted?.missions?.[type], 40) || label])),
    icons: Object.fromEntries(Object.entries(GENERIC_ICONS).map(([hotel, icon]) => [hotel, ICON_NAMES.includes(drafted?.icons?.[hotel]) ? drafted.icons[hotel] : icon])),
    words: { ...GENERIC_WORDS, ...words },
    labels,
  };
}

/** A generated pack's everyday signals for the autopilot (null: the hotel's, worded in the edition's vocabulary). */
function signalsOf(drafted) {
  const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);
  const requests = list(drafted?.requests, 16)
    .map((r) => ({ owner: ROLE_KEYS.includes(r?.owner) ? r.owner : "concierge", title: clip(r?.title, 50), category: REQUEST_CATEGORY_KEYS.includes(r?.category) ? r.category : "other", details: clip(r?.details, 200), when: clip(r?.when, 30) || "today", ...(r?.urgency === "urgent" ? { urgency: "urgent" } : {}) }))
    .filter((r) => r.title && r.details);
  if (requests.length < 4) return null;
  const issues = list(drafted.issues, 6).map((i) => [ISSUE_KEYS.includes(i?.[0]) ? i[0] : "other_maintenance", clip(i?.[1], 160), i?.[2] === "urgent" ? "urgent" : "normal"]).filter((i) => i[1]);
  const texts = (value) => list(value, 4).map((t) => clip(t, 160)).filter(Boolean);
  return { requests, issues: issues.length ? issues : null, wifi: texts(drafted.wifi).length ? texts(drafted.wifi) : null, sick: texts(drafted.sick).length ? texts(drafted.sick) : null };
}

function hospitalityPack() {
  return {
    id: "hospitality",
    name: "Hospitality",
    icon: "hotel",
    builtIn: true,
    brand: { name: HOTEL_DEFAULTS.name, short: HOTEL_DEFAULTS.brand, tagline: HOTEL_DEFAULTS.tagline, description: HOTEL_DEFAULTS.description },
    terms: { ...HOTEL_TERMS },
    vocab: {},
    agents: Object.fromEntries(ROLE_KEYS.map((k) => { const a = HOTEL_AGENTS[k] ?? AGENTS[k]; return [k, { name: a?.name, title: a?.title, department: a?.department, summary: a?.summary }]; })),
    contacts: [],
    knowledge: HOTEL_KNOWLEDGE.map(({ id, category, title }) => ({ id, category, title })),
    processes: [],
    assets: [
      { name: "Central plant: chillers, towers, boilers, pumps", watch: "Bearing wear, refrigerant leaks, scaling" },
      { name: "Kitchens and cold rooms", watch: "Compressor duty and temperature drift (HACCP)" },
      { name: "Lifts, UPS, switchboards", watch: "Door operators, levelling, battery strings, hot joints" },
      { name: "300 guest rooms", watch: "Fan coils, door-lock batteries, minibars, climate" },
    ],
    mapping: { d365: "Contacts = guests · GuestBooking = bookings · Cases = missions and hand-offs · Sales = AI upsells", fabric: "HotelOps Eventhouse: telemetry, missions, conversations, bookings, decisions, value", acs: "Phone line, WhatsApp, SMS and email for guests and partners" },
    kpis: ["Revenue protected", "Upsells", "Failures avoided", "Self check-ins", "Staff hours returned"],
  };
}

class Industry extends EventEmitter {
  #state = { active: "hospitality", custom: {}, installed: {}, indexedVersions: {} };
  #write = writeQueue(FILE, "industry");
  // Each pack's documents this server has made sure of in Azure AI Search, by version of their text.
  #indexed = new Map();
  // Industry packs being drafted by the AI (startGeneration), by job id.
  #jobs = new Map();
  // The switch in progress ({ id, name, since }): one at a time, so two consoles never leave an edition half-applied.
  #applying = null;
  // The edition a new deployment started in this time (INDUSTRY_EDITION), for the startup's audit entry; null otherwise.
  #startedAs = null;

  /** The switch in progress, or null. */
  applying() {
    return this.#applying;
  }

  async load() {
    this.#startedAs = null;
    const data = await readJson(FILE);
    if (data?.version === 1) this.#state = { active: data.active ?? "hospitality", custom: data.custom ?? {}, installed: data.installed ?? {}, indexedVersions: data.indexedVersions ?? {}, appliedAt: data.appliedAt ?? null, change: data.change ?? null, switching: data.switching ?? null };
    else await this.#startAs(process.env.INDUSTRY_EDITION);
    // Packs generated before editions had a vocabulary speak the generic one (with their own terms on top).
    for (const pack of Object.values(this.#state.custom)) pack.vocab ??= vocabularyOf({}, { ...GENERIC_TERMS, ...pack.terms });
    if (!this.pack(this.#state.active)) this.#state.active = "hospitality";
    this.#scopeContacts();
  }

  /**
   * A new deployment (nothing saved yet) starts in the edition its deployment names (INDUSTRY_EDITION, e.g. telecom): its
   * agents, branding and words from the first start. The Designer installs its processes once Azure SQL answers and its
   * documents go into Azure AI Search with the new index (server/index.js). Later starts keep what is saved, and industry
   * changes stay off until a Global Administrator turns them on.
   */
  async #startAs(value) {
    const id = String(value ?? "")
      .trim()
      .toLowerCase();
    if (!id || id === "hospitality") return;
    const pack = BUILT_IN_PACKS[id];
    if (!pack) {
      console.warn(`[industry] INDUSTRY_EDITION "${id.slice(0, 40)}" is not an edition (${["hospitality", ...Object.keys(BUILT_IN_PACKS)].join(", ")}): starting as Hospitality`);
      return;
    }
    this.#state.active = id;
    this.#state.appliedAt = new Date().toISOString();
    await this.#save();
    this.#startedAs = { id, name: pack.name };
    console.log(`[industry] a new deployment starts as ${pack.name} (INDUSTRY_EDITION)`);
  }

  /** The edition this new deployment started in on this start ({ id, name }), or null. */
  startedAs() {
    return this.#startedAs;
  }

  // ---- changing the industry: turned off for the deployment until a Global Administrator turns it on (with a typed
  // confirmation); then off until they allow it (Admin › Industry), for a while at a time ----

  /**
   * Whether this deployment may change its industry at all. Off by default: a production deployment runs one industry,
   * and nothing (the Industry studio, the switch, drafting or installing editions) changes it until a Global
   * Administrator turns industry changes on.
   */
  switchingStatus() {
    const s = this.#state.switching ?? {};
    return { enabled: s.enabled === true, by: s.by ?? null, at: s.at ?? null };
  }

  /** Turns industry changes on or off for the deployment; off also locks the window a change was allowed for. */
  async setSwitching(enabled, { by = null } = {}) {
    const now = new Date().toISOString();
    this.#state.switching = { enabled: enabled === true, by, at: now };
    if (!enabled) this.#state.change = { allowed: false, until: null, by: null, at: now, last: { at: now, reason: "Industry changes turned off for the deployment", by } };
    await this.#save();
    this.emit("lock", this.changeStatus());
    return this.changeStatus();
  }

  /**
   * Whether the industry may be changed now: turned on for the deployment, then allowed by a Global Administrator, for
   * `minutes` at most (30 by default), and only until the next switch, which locks it again. So changing it always takes
   * two steps: allow it, then switch and confirm with the edition's name.
   */
  changeStatus() {
    const c = this.#state.change ?? {};
    const switching = this.switchingStatus();
    const open = Boolean(switching.enabled && c.allowed && c.until && Date.parse(c.until) > Date.now());
    return { enabled: switching.enabled, enabledBy: switching.by, enabledAt: switching.at, allowed: open, until: open ? c.until : null, by: open ? (c.by ?? null) : null, at: c.at ?? null, last: c.last ?? null };
  }

  /** Allows (for `minutes`, 5 to 120) or locks industry changes; `reason` says why it locked (after a switch, by hand). */
  async allowChange(allowed, { minutes = 30, by = null, reason = null } = {}) {
    if (allowed && !this.switchingStatus().enabled) throw Object.assign(new Error("Industry changes are turned off for this deployment: a Global Administrator turns them on first (Admin › Industry)"), { status: 423, switching: false });
    const span = Math.round(Number(minutes));
    if (allowed && !(Number.isFinite(span) && span >= 5 && span <= 120)) throw Object.assign(new Error("Allow it for 5 to 120 minutes"), { status: 400 });
    const now = new Date().toISOString();
    const last = this.#state.change?.last ?? null;
    this.#state.change = allowed ? { allowed: true, until: new Date(Date.now() + span * 60_000).toISOString(), by, at: now, last } : { allowed: false, until: null, by: null, at: now, last: reason ? { at: now, reason, by } : last };
    await this.#save();
    this.emit("lock", this.changeStatus());
    return this.changeStatus();
  }

  /** Whether `text` confirms switching to `pack`: its name or its ID, typed in full (any case). */
  confirms(pack, text) {
    const typed = String(text ?? "").trim().toLowerCase();
    return Boolean(typed) && [pack?.name, pack?.id].filter(Boolean).some((v) => String(v).trim().toLowerCase() === typed);
  }

  /** The people other editions' packs installed stay out of this edition's routing and matching (personas.js). */
  #scopeContacts() {
    const active = this.#state.active;
    setHotelEdition(active === "hospitality");
    const own = new Set((this.pack(active)?.contacts ?? []).map((c) => `${c.name}|${c.organisation}`));
    const others = Object.values(BUILT_IN_PACKS)
      .filter((p) => p.id !== active)
      .flatMap((p) => (p.contacts ?? []).map((c) => `${c.name}|${c.organisation}`))
      .filter((person) => !own.has(person));
    setOtherEditionContacts(Object.entries(this.#state.installed).filter(([id]) => id !== active).flatMap(([, record]) => Object.values(record?.contacts ?? {})), others);
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, ...this.#state }, null, 2));
  }

  pack(id) {
    if (id === "hospitality") return hospitalityPack();
    return BUILT_IN_PACKS[id] ?? this.#state.custom[id] ?? null;
  }

  packs() {
    // A generated pack whose id a built-in edition now has (an AI "Media" drafted before Media was built in) is not listed twice.
    return [hospitalityPack(), ...Object.values(BUILT_IN_PACKS).map((p) => ({ ...p, builtIn: true })), ...Object.values(this.#state.custom).filter((p) => !BUILT_IN_PACKS[p.id])];
  }

  active() {
    return this.pack(this.#state.active) ?? hospitalityPack();
  }

  /** The designer key of a contact the active pack installed (a pack names its people by its own keys). */
  contactKey(key) {
    return this.#state.installed[this.#state.active]?.contacts?.[key] ?? key;
  }

  /** The designer keys of the contacts any installed pack added: the hotel's own contacts are the others. */
  packContactKeys() {
    return new Set(Object.values(this.#state.installed).flatMap((r) => Object.values(r?.contacts ?? {})));
  }

  /**
   * Who takes over what an AI agent hands to a person (a reply or call-back it promised, a complaint to follow up): the
   * active pack's `handoff` contact once installed, else the hotel's front office manager.
   */
  handoffContact() {
    const key = this.active().handoff;
    return (key && CONTACTS[this.contactKey(key)]) || CONTACTS.front_office_manager;
  }

  /** How the organisation is introduced in the agents' instructions (its Admin branding wins over the pack's). */
  orgLine() {
    const p = this.active();
    return p.id === "hospitality" ? `${config.hotel.name}, a five-star hotel in Doha, Qatar` : `${config.hotel.name}, ${config.hotel.description}`;
  }

  /** The active pack's names for the seven agents, on top of what the designer saved (called after every designer change). */
  overlayAgents() {
    for (const key of ROLE_KEYS) if (AGENTS[key] && !AGENTS[key].industry) HOTEL_AGENTS[key] = { name: AGENTS[key].name, title: AGENTS[key].title, department: AGENTS[key].department, summary: AGENTS[key].summary };
    const p = this.active();
    // An edition's specialists show their studio portraits (the pack names them; installed, they are Agent Studio agents).
    for (const agent of Object.values(AGENTS)) {
      if (!agent.custom || !agent.industry) continue;
      const portrait = this.pack(agent.industry)?.specialists?.find((sp) => sp.name === agent.name)?.portrait;
      if (portrait) agent.portrait = portrait;
      else delete agent.portrait;
    }
    if (p.id === "hospitality") return;
    for (const key of ROLE_KEYS) {
      const recast = p.agents?.[key];
      if (!recast || !AGENTS[key]) continue;
      for (const field of OVERLAY) if (recast[field]) AGENTS[key][field] = recast[field];
      AGENTS[key].industry = p.id;
    }
  }

  /** The editions people pick from (the console's industry picker), light enough for every console's first load. */
  editions() {
    return {
      active: this.active().id,
      // When someone last switched the platform (everyone on the link sees the same edition), and a switch in progress.
      appliedAt: this.#state.appliedAt ?? null,
      applying: this.#applying,
      // Whether a Global Administrator allowed changing the industry now (Admin › Industry), and until when.
      change: this.changeStatus(),
      editions: this.packs().map((p) => ({
        id: p.id,
        name: p.name,
        icon: p.icon,
        organisation: p.brand?.name ?? p.name,
        tagline: p.brand?.tagline ?? "",
        builtIn: p.id === "hospitality" || Boolean(p.builtIn),
        generated: Boolean(p.generated),
      })),
    };
  }

  view() {
    const active = this.active();
    const hotel = compileVocabulary(hospitalityPack(), HOTEL_TERMS, HOTEL_TERMS);
    return {
      active: active.id,
      change: this.changeStatus(),
      packs: this.packs().map((p) => ({
        id: p.id,
        name: p.name,
        icon: p.icon,
        builtIn: Boolean(p.builtIn),
        generated: Boolean(p.generated),
        brand: p.brand,
        terms: p.terms,
        agents: p.agents,
        contacts: (p.contacts ?? []).map(({ key, name, role, organisation }) => ({ key, name, role, organisation })),
        knowledge: (p.knowledge ?? []).map(({ id, category, title }) => ({ id, category, title })),
        processes: (p.processes ?? []).map((x) => ({ name: x.name, description: x.description, trigger: x.trigger, steps: x.steps.length, leadAgent: x.leadAgent, group: x.group ?? null, alarm: x.alarm ?? null, calls: x.steps.filter((s) => s.type === "call").length, threeWay: x.steps.some((s) => s.partner) })),
        specialists: (p.specialists ?? []).map(({ ref, name, title, department, summary }) => ({ ref, name, title, department, summary })),
        alarms: p.alarms ?? null,
        assets: p.assets ?? [],
        mapping: p.mapping ?? {},
        kpis: p.kpis ?? [],
        // Built on the edition kit: QNBN's home page and records on its own data (its own model, or one derived from the pack).
        kit: modelOf(p) ? { own: Boolean(p.model), records: modelOf(p).records.reduce((s, t) => s + t.rows.length, 0), acronyms: modelOf(p).acronyms.length, partners: (p.partners ?? []).length } : null,
        // How the hotel's screens, missions and words read in this edition (empty for the hotel itself).
        vocabulary: { words: Object.keys(p.vocab?.words ?? {}).length, icons: p.vocab?.icons ?? {}, signals: Boolean(p.signals), preview: wordingChanges(hotel, compileVocabulary(p, p.terms, p.terms)) },
        installed: this.#state.installed[p.id] ?? null,
      })),
    };
  }

  /** What the app looks like right now: for the switch's before-and-after summary. */
  snapshot() {
    const p = this.active();
    return {
      id: p.id,
      name: p.name,
      icon: p.icon,
      organisation: config.hotel.name,
      palette: { ...config.hotel.palette },
      vocab: config.hotel.vocab ?? {},
      agents: Object.fromEntries(ROLE_KEYS.filter((k) => AGENTS[k]).map((k) => [k, { name: AGENTS[k].name, title: AGENTS[k].title }])),
    };
  }

  /** What a switch changed, as before → after samples: pages, agents, missions, words and KPI captions, and the theme. */
  compare(before, after) {
    const edition = ({ id, name, icon, organisation, palette }) => ({ id, name, icon, organisation, palette });
    return {
      from: edition(before),
      to: edition(after),
      ...wordingChanges(before.vocab, after.vocab),
      agents: ROLE_KEYS.filter((k) => before.agents[k] && after.agents[k]).map((k) => [`${before.agents[k].name}, ${before.agents[k].title}`, `${after.agents[k].name}, ${after.agents[k].title}`]).filter(([a, b]) => a !== b),
    };
  }

  /**
   * The industry's people and processes, in the designer (Azure SQL); idempotent. Returns what was installed. The record
   * keeps what the pack brought in by the pack's own keys and names (`offered`) and each process's designer id, so a
   * process renamed in the designer is never installed twice. `onlyNew` (the check at every start) adds only what was
   * never installed here: what people deleted stays deleted; installing the pack again brings everything back.
   */
  async install(id, designer, { onlyNew = false } = {}) {
    const pack = this.pack(id);
    if (!pack || id === "hospitality") throw Object.assign(new Error("Choose an industry pack"), { status: 400 });
    const record = this.#state.installed[id] ?? { contacts: {}, scenarios: [], at: null, skipped: [] };
    const view = designer.view();
    // A record from before `offered` counts what it mapped; its processes are checked below.
    const offered = {
      contacts: new Set(record.offered?.contacts ?? Object.keys(record.contacts)),
      specialists: new Set(record.offered?.specialists ?? Object.keys(record.agents ?? {})),
      processes: new Set(record.offered?.processes ?? []),
    };
    for (const c of pack.contacts ?? []) {
      const existing = record.contacts[c.key] && view.contacts.find((x) => x.key === record.contacts[c.key]);
      // Another copy of the app on the same Azure SQL may have added this person already: reuse them, never a twin.
      const same = !existing && view.contacts.find((x) => !x.builtIn && x.name === c.name && x.role === c.role);
      if (same) record.contacts[c.key] = same.key;
      if (existing || same) {
        offered.contacts.add(c.key);
        continue;
      }
      if (onlyNew && offered.contacts.has(c.key)) continue;
      const saved = await designer.saveContact(null, { ...c, phone: c.reach?.phone ?? "", email: c.reach?.email ?? c.email ?? `${slug(c.name)}@${slug(pack.brand.short)}.example`, deliverTo: c.reach?.deliverTo ?? "" });
      record.contacts[c.key] = saved.key;
      offered.contacts.add(c.key);
    }
    // What the pack says each person must have on file (QNBN: every client representative's email and phone), filled where
    // it is blank or still a placeholder address: never over what someone typed.
    for (const c of (pack.contacts ?? []).filter((x) => x.reach)) {
      const row = designer.view().contacts.find((x) => x.key === record.contacts[c.key]);
      if (!row) continue;
      const placeholder = (value) => !value || /\.example$/i.test(value);
      const next = { phone: row.phone || c.reach.phone || "", email: placeholder(row.email) ? (c.reach.email ?? row.email) : row.email, deliverTo: row.deliverTo || c.reach.deliverTo || "" };
      if (next.phone === row.phone && next.email === row.email && next.deliverTo === row.deliverTo) continue;
      try {
        await designer.saveContact(row.key, { ...row, ...next });
      } catch (error) {
        console.warn(`[industry] could not complete ${row.name}'s contact details: ${error.message}`);
      }
    }
    const remap = (key) => record.contacts[key] ?? key;
    // The pack's own specialist agents (Agent Studio agents of this edition only); processes name them by their `ref`.
    record.agents ??= {};
    const rows = designer.agentRows();
    for (const sp of pack.specialists ?? []) {
      const existing = record.agents[sp.ref] && rows.some((r) => r.key === record.agents[sp.ref]);
      const found = !existing && rows.find((r) => r.custom && r.industry === id && r.name === sp.name);
      if (found) record.agents[sp.ref] = found.key;
      if (existing || found) {
        offered.specialists.add(sp.ref);
        continue;
      }
      if (onlyNew && offered.specialists.has(sp.ref)) continue;
      const { ref, ...profile } = sp;
      const saved = await designer.createAgent({ ...profile, industry: id, origin: "pack", memory: true });
      record.agents[ref] = saved.key;
      offered.specialists.add(ref);
    }
    const agentOf = (key) => record.agents[key] ?? key;
    const mine = view.scenarios.filter((s) => s.industry === id);
    const ids = new Set(mine.map((s) => s.id));
    // A record from before `offered` can't tell a process people removed or renamed from one new in the pack: when all it
    // installed is still there under the pack's names, what is missing is new; otherwise a start adds none of them.
    if (record.at && !record.offered) {
      const names = new Set((pack.processes ?? []).map((p) => p.name));
      const intact = (record.scenarios ?? []).every((sid) => mine.some((s) => s.id === sid && names.has(s.name)));
      if (!intact) for (const name of names) offered.processes.add(name);
    }
    // The edition's specialists join the team only while it runs: their processes are added when it is switched on.
    const refs = new Set((pack.specialists ?? []).map((sp) => sp.ref));
    const needsSpecialist = (p) => id !== this.#state.active && [p.leadAgent, ...p.steps.map((s) => s.agent)].some((k) => refs.has(k));
    record.processes ??= {};
    record.skipped = [];
    for (const p of pack.processes ?? []) {
      if (!ids.has(record.processes[p.name])) {
        const same = mine.find((s) => s.name === p.name);
        if (same) record.processes[p.name] = same.id;
        else delete record.processes[p.name];
      }
      if (record.processes[p.name]) {
        offered.processes.add(p.name);
        continue;
      }
      if (onlyNew && offered.processes.has(p.name)) continue;
      if (needsSpecialist(p)) {
        record.skipped.push(`${p.name}: added when ${pack.name} is switched on (its specialist agents work in their own edition)`);
        continue;
      }
      const steps = p.steps.map((s) => ({ ...s, ...(s.agent ? { agent: agentOf(s.agent) } : {}), ...(s.contact ? { contact: remap(s.contact) } : {}), ...(s.to ? { to: remap(s.to) } : {}), ...(s.partner && typeof s.partner === "object" ? { partner: { ...s.partner, contact: remap(s.partner.contact) } } : {}) }));
      try {
        const { scenario } = await designer.saveScenario(null, { ...p, leadAgent: agentOf(p.leadAgent), steps, industry: id });
        record.scenarios.push(scenario.id);
        record.processes[p.name] = scenario.id;
        offered.processes.add(p.name);
      } catch (error) {
        if (error.status === 503) throw error;
        record.skipped.push(`${p.name}: ${error.message}`);
      }
    }
    record.offered = { contacts: [...offered.contacts], specialists: [...offered.specialists], processes: [...offered.processes] };
    record.at = new Date().toISOString();
    this.#state.installed[id] = record;
    this.#scopeContacts();
    await this.#save();
    return record;
  }

  /**
   * Switches the app to an industry pack (hospitality restores the hotel). `step(id, detail)` reports each part as it
   * is done: workflows, knowledge, agents, then (Admin → branding follows the edition) branding, terminology, menus
   * and the agents' prompts, which all speak the edition's vocabulary from then on.
   */
  async apply(id, designer, { step = () => {} } = {}) {
    const pack = this.pack(id);
    if (!pack) throw Object.assign(new Error("Unknown industry pack"), { status: 404 });
    if (this.#applying) throw Object.assign(new Error(`The console is switching to ${this.#applying.name} right now: try again when it has finished.`), { status: 409, applying: this.#applying });
    this.#applying = { id, name: pack.name, since: new Date().toISOString() };
    try {
      return await this.#apply(id, pack, designer, step);
    } finally {
      this.#applying = null;
    }
  }

  async #apply(id, pack, designer, step) {
    let installed = null;
    let indexed = 0;
    // The edition counts from here: its specialist agents join the team as they are installed, and its processes use them.
    const previous = this.#state.active;
    this.#state.active = id;
    try {
      if (id !== "hospitality") {
        if (designer.status.source === "sql") installed = await this.install(id, designer).catch((error) => ({ error: error.message }));
        const missions = Object.keys(pack.vocab?.missions ?? {}).length;
        const specialists = Object.keys(installed?.agents ?? {}).length;
        step("workflows", [installed?.scenarios ? `${installed.scenarios.length} ${pack.name.toLowerCase()} processes in the designer` : null, specialists ? `${specialists} specialist agents` : null, missions ? `${missions} built-in missions renamed` : null].filter(Boolean).join(" · ") || "Built-in missions follow the edition");
        indexed = await this.ensureIndexed(pack).catch((error) => (console.error("[industry] knowledge not indexed:", error.message), 0));
        step("knowledge", indexed ? `${indexed} ${pack.name.toLowerCase()} documents in Azure AI Search` : "Knowledge could not be indexed: the agents use what is indexed");
      } else {
        step("workflows", "The hotel's built-in missions");
        step("knowledge", "The hotel's knowledge base");
      }
    } catch (error) {
      this.#state.active = previous;
      throw error;
    }
    this.#scopeContacts();
    this.#state.appliedAt = new Date().toISOString();
    await this.#save();
    designer.reapply();
    this.overlayAgents();
    const team = Object.keys(AGENTS).length;
    step("agents", `${ROLE_KEYS.filter((k) => AGENTS[k]).length} agents ${id === "hospitality" ? "restored" : "recast"}${team > ROLE_KEYS.length ? ` · ${team} in the team` : ""}`);
    // Branding follows the edition (its names, terms, vocabulary and suggested theme) before consoles refetch.
    this.emit("applied", pack);
    this.emit("change");
    console.log(`[industry] the app now runs as ${pack.name}${installed?.scenarios ? ` (${installed.scenarios.length} processes installed)` : ""}`);
    return { active: id, installed, indexed };
  }

  /** The pack's documents in Azure AI Search (once per index and version of the documents; a demo reset rebuilds the index without them). */
  async ensureIndexed(pack) {
    const version = createHash("sha256").update(JSON.stringify(pack.knowledge ?? [])).digest("hex").slice(0, 16);
    if (this.#indexed.get(pack.id) === version) return pack.knowledge?.length ?? 0;
    const count = await industryDocumentCount(pack.id);
    // Documents missing, or edited since this app last indexed them, are uploaded (same ids: they replace the old text).
    if (count < (pack.knowledge?.length ?? 0) || this.#state.indexedVersions[pack.id] !== version) {
      await indexIndustryKnowledge(pack);
      // New documents become searchable within a second or two: wait, so the first question already finds them.
      for (let i = 0; i < 12 && (await industryDocumentCount(pack.id)) < pack.knowledge.length; i++) await new Promise((resolve) => setTimeout(resolve, 500));
      this.#state.indexedVersions[pack.id] = version;
      await this.#save();
    }
    this.#indexed.set(pack.id, version);
    return pack.knowledge?.length ?? 0;
  }

  forgetIndex() {
    this.#indexed.clear();
  }

  /** The industry's front-door agent answers from the pack's knowledge (Azure AI Search), as in production. */
  async chat(id, messages) {
    const pack = this.pack(id);
    if (!pack) throw Object.assign(new Error("Unknown industry pack"), { status: 404 });
    const history = (Array.isArray(messages) ? messages : [])
      .slice(-10)
      .map((m) => ({ role: m?.role === "assistant" ? "assistant" : "user", content: clip(m?.content, 600) }))
      .filter((m) => m.content);
    if (!history.length || history.at(-1).role !== "user") throw Object.assign(new Error("Write a message"), { status: 400 });
    const agent = pack.id === "hospitality" ? (HOTEL_AGENTS.concierge ?? AGENTS.concierge) : pack.agents.concierge;
    let hits = [];
    if (pack.id !== "hospitality") {
      await this.ensureIndexed(pack).catch(() => {});
      hits = await searchKnowledge(history.at(-1).content, null, { industry: pack.id }).catch(() => []);
    } else hits = await searchKnowledge(history.at(-1).content, null).catch(() => []);
    const live = pack.id === this.active().id;
    const system = `You are ${agent.name}, the ${agent.title} of ${live ? config.hotel.name : pack.brand.name} (${pack.brand.description}). You are an AI agent; this is a live test of the ${pack.name} edition of the platform.
${agent.persona ? `${agent.persona}\n` : ""}Answer in 2-4 sentences from the knowledge below. If it is not covered, say you will hand the question to a colleague (name the right team). Never invent ${pack.terms?.customer ?? "customer"} data: you have no access to records in this test. Reply in the language the person writes in.

# Knowledge (Azure AI Search)
${hits.map((h) => `## ${h.title}\n${h.content}`).join("\n\n") || "(nothing relevant found)"}`;
    const reply = await chatText([{ role: "system", content: system }, ...history], { maxTokens: 2000 });
    return { reply: reply.trim() || "(no answer)", agent: agent.name, sources: hits.map((h) => h.title) };
  }

  /** A new industry pack drafted by the AI from its name and a description (saved, not applied). `step` reports progress. */
  async generate({ industry, description = "" }, step = () => {}) {
    const name = clip(industry, 40);
    if (name.length < 3) throw Object.assign(new Error("Name the industry, e.g. Airline or Telecom"), { status: 400 });
    const id = slug(name);
    if (id === "hospitality" || BUILT_IN_PACKS[id]) throw Object.assign(new Error(`${name} already has a pack`), { status: 409 });
    const { vocab: _vocab, signals: _signals, model: _model, ...example } = BUILT_IN_PACKS.retail;
    const result = await chatJson(
      [
        {
          role: "system",
          content: `You create an industry pack for an AI-agent platform running on Microsoft Azure (Azure Communication Services for phone, WhatsApp, SMS and email; Azure AI Voice Live; Azure OpenAI; Azure AI Search; Dynamics 365; Microsoft Fabric; IoT predictive maintenance). The organisation is part of the Al Thuraya group in Doha, Qatar.
The seven agent roles keep their keys and recast their job for the industry: concierge (front door to customers), frontoffice (scheduling and experience), transport (logistics), operations (facilities and equipment), finance (approvals and money), hr (staffing), it (systems and security).
Return JSON with exactly the shape of this example (same keys; 2 contacts; 6 knowledge documents with real, specific, plausible policies; 2 processes whose steps use only the contact keys you define, the agent keys above and "guest" for the customer; 4 assets): ${JSON.stringify({ ...example, id: undefined, partners: undefined, alarms: undefined, contacts: example.contacts.slice(0, 2), processes: example.processes.slice(0, 2), knowledge: example.knowledge.slice(0, 6) })}`,
        },
        { role: "user", content: `Industry: ${name}. ${clip(description, 600)}` },
      ],
      { maxTokens: 12000, timeoutMs: GENERATE_MS },
    );
    const terms = Object.fromEntries(Object.keys(HOTEL_TERMS).map((k) => [k, clip(result.terms?.[k], 30) || GENERIC_TERMS[k]]));
    const agents = Object.fromEntries(ROLE_KEYS.map((k) => [k, { name: clip(result.agents?.[k]?.name, 40) || AGENTS[k].name, title: clip(result.agents?.[k]?.title, 80) || AGENTS[k].title, department: clip(result.agents?.[k]?.department, 80) || AGENTS[k].department, summary: clip(result.agents?.[k]?.summary, 300), ...(result.agents?.[k]?.persona ? { persona: String(result.agents[k].persona).slice(0, 1200) } : {}) }]));
    const brand = { name: clip(result.brand?.name, 60) || `Al Thuraya ${name}`, short: clip(result.brand?.short, 30) || `Al Thuraya ${name}`, tagline: clip(result.brand?.tagline, 80), description: clip(result.brand?.description, 200) || `a ${name.toLowerCase()} business in Doha, Qatar` };
    const contacts = (Array.isArray(result.contacts) ? result.contacts : []).slice(0, 4).map((c, i) => ({ key: /^c_[a-z0-9_]{2,30}$/.test(c?.key ?? "") ? c.key : `c_${id}_${i + 1}`, name: clip(c?.name, 80) || `Contact ${i + 1}`, role: clip(c?.role, 80) || "Manager", organisation: clip(c?.organisation, 100), department: clip(c?.department, 80), standInName: clip(c?.standInName, 80), standInVoice: "en-GB-RyanNeural", persona: clip(c?.persona, 600) }));
    const assets = (Array.isArray(result.assets) ? result.assets : []).slice(0, 6).map((x) => ({ name: clip(x?.name, 80), watch: clip(x?.watch, 160) })).filter((x) => x.name);
    // Its vocabulary, everyday signals and home page model, drafted together from the pack's own terms; generic words
    // fill what the AI leaves out, and a model derived from the pack stands in for one the AI could not draft.
    step("Writing its vocabulary and drafting its home page and records");
    const [drafted, model] = await Promise.all([
      this.#draftVocabulary(name, brand, terms, agents).catch((error) => (console.error("[industry] vocabulary not drafted:", error.message), {})),
      this.#draftModel(name, brand, terms, agents, contacts, assets).catch((error) => (console.error("[industry] home page model not drafted:", error.message), null)),
    ]);
    step("Saving the pack");
    const pack = {
      id,
      name,
      icon: "sparkles",
      generated: true,
      brand,
      terms,
      agents,
      contacts,
      knowledge: (Array.isArray(result.knowledge) ? result.knowledge : []).slice(0, 10).map((k, i) => ({ id: slug(k?.id ?? k?.title ?? `doc-${i}`), category: clip(k?.category, 40) || "General", title: clip(k?.title, 100) || `Document ${i + 1}`, content: clip(k?.content, 1500) })).filter((k) => k.content.length > 40),
      processes: (Array.isArray(result.processes) ? result.processes : []).slice(0, 3).filter((p) => p?.name && Array.isArray(p.steps) && p.steps.length),
      assets,
      mapping: { d365: clip(result.mapping?.d365, 240), fabric: clip(result.mapping?.fabric, 240), acs: clip(result.mapping?.acs, 240) },
      kpis: (Array.isArray(result.kpis) ? result.kpis : []).slice(0, 6).map((k) => clip(k, 60)).filter(Boolean),
      vocab: vocabularyOf(drafted, terms),
      signals: signalsOf(drafted.signals),
      // Kept when it is usable: the kit fills what it leaves out from the pack.
      ...(model && modelProblems(model).length <= 8 ? { model } : {}),
      createdAt: new Date().toISOString(),
    };
    if (pack.knowledge.length < 3) throw Object.assign(new Error("The AI's pack was too thin; try again with a short description"), { status: 422 });
    this.#state.custom[id] = pack;
    await this.#save();
    this.emit("change");
    return pack;
  }

  /** The AI's words for a new industry: page and mission names, icons, every hotel word, and its everyday signals. */
  #draftVocabulary(name, brand, terms, agents) {
    const { words, ...retail } = BUILT_IN_PACKS.retail.vocab;
    const signals = BUILT_IN_PACKS.retail.signals;
    const example = { ...retail, words: Object.fromEntries(Object.entries(words).filter(([k, v]) => k !== v).slice(0, 24)), signals: { requests: signals.requests.slice(0, 2), issues: signals.issues.slice(0, 2), wifi: signals.wifi.slice(0, 1), sick: signals.sick.slice(0, 1) } };
    return chatJson(
      [
        {
          role: "system",
          content: `An AI-agent platform built for a five-star hotel now runs as ${brand.name}, ${brand.description} (${name}). Every screen, message and prompt is worded in that industry's language; the data underneath stays the hotel's.
Its terms: ${JSON.stringify(terms)}. Its agents: ${ROLE_KEYS.map((k) => `${k} = ${agents[k].name}, ${agents[k].title}`).join("; ")}.
Return JSON with:
- "views": the home page (the hotel's "Hotel today") and the live 3D view ("Live hotel") in this industry, e.g. "Bank today", "Live branch".
- "missions": what this industry calls each of the hotel's missions: late_arrival (a booked customer is two hours late), late_checkout (a customer has not finished or left when due), airport_transfer (transport or delivery booked with a partner company), waitlist_offer (freed capacity offered to a waitlisted customer), guest_request (anything a customer asks a colleague to arrange), maintenance (a fault a customer reported), it_incident (a connectivity problem), staff_cover (a shift gap filled).
- "icons": for each hotel icon (${Object.keys(GENERIC_ICONS).join(", ")}) one of: ${ICON_NAMES.join(", ")}.
- "words": this industry's word for EVERY one of these hotel words or phrases, same number and part of speech, lower case unless the hotel word is capitalised: ${JSON.stringify(HOTEL_WORDS)}. Never use the words hotel, guest, room, stay, check-in, check-out or concierge in an answer.
- "labels": this industry's version of each of these hotel sentences, with the same purpose and about the same length: ${JSON.stringify(HOTEL_LABELS)}.
- "signals": 12 "requests" customers make each day ({owner: agent key, title, category: one of ${REQUEST_CATEGORY_KEYS.join(", ")}, details, when}), 6 "issues" customers report ([${ISSUE_KEYS.join("|")}, description, "urgent" or "normal"]), 4 "wifi" connectivity complaints and 4 "sick" calls, each naming the frontline role your word for "room attendant" gives.
Example (retail, shortened): ${JSON.stringify(example)}`,
        },
        { role: "user", content: `Industry: ${name}.` },
      ],
      { maxTokens: 9000, timeoutMs: GENERATE_MS },
    );
  }

  /** The AI's home page model for a new industry (the edition kit's shape, after a shortened example), or null. */
  async #draftModel(name, brand, terms, agents, contacts, assets) {
    const example = exampleModel();
    if (!example) return null;
    const result = await chatJson(
      [
        {
          role: "system",
          content: `You design the live operational model behind the home page of an AI-agent platform's industry edition: ${brand.name}, ${brand.description} (${name}), in Doha, Qatar. It drives the executive overview (headline figures, the open work on its SLA clocks, charts, the operations board), its Dynamics 365 records and its acronyms.
Its terms: ${JSON.stringify(terms)}. Its agents (role keys): ${ROLE_KEYS.map((k) => `${k} = ${agents[k].name}, ${agents[k].title}`).join("; ")}. Its people: ${contacts.map((c) => `${c.name} (${c.role}, ${c.organisation})`).join("; ")}. Its assets: ${assets.map((a) => a.name).join("; ")}.
Return JSON with exactly the keys and shapes of the example below (an LNG producer's, shortened), written for ${name}: realistic, Qatar-specific operations; plausible QAR figures and IDs; fictional private companies (real Qatari authorities may be named). headline: 2 figures. rings: 2 targets (value and target are fractions 0-1). queue: 10 items (priority P1-P4; agent one of the role keys; age in hours; accounts and IDs that also appear in the records). causes: 6 with shares. accounts: 6 (QAR a month). revenue: base is a month in QAR. pipeline: 6 or 7 stages. incident: the P1 item, or null. case: 5, 5 and 6 rows. ask: 6 questions the records answer. board: 4 sections, every row as many cells as columns, a status cell as {"t": text, "tone": "ok"|"warn"|"bad"|"info"}. records: 5 tabs ("accounts", 3 of the industry's own and "inventory" with name, warehouse, bin, onHand, reserved, minimum, unitCost, status), 7 rows each with unique ids; column formats: text, qar, int, num1, pct, date, badge, priority. acronyms: 20 [term, meaning, note]. Icons only from: ${KIT_ICONS.join(", ")}.
Example: ${JSON.stringify(example)}`,
        },
        { role: "user", content: `Industry: ${name}.` },
      ],
      { maxTokens: 14000, timeoutMs: GENERATE_MS },
    );
    return result && typeof result === "object" ? result : null;
  }

  /** Starts drafting a new industry pack in the background (generation takes a minute or two): the job to follow. */
  startGeneration({ industry: name, description = "" }) {
    const clean = clip(name, 40);
    if (clean.length < 3) throw Object.assign(new Error("Name the industry, e.g. Airline or Telecom"), { status: 400 });
    const id = slug(clean);
    if (id === "hospitality" || BUILT_IN_PACKS[id]) throw Object.assign(new Error(`${clean} already has an edition: choose it in the gallery`), { status: 409 });
    const running = [...this.#jobs.values()].find((j) => j.status === "running" && j.packId === id);
    if (running) return this.#jobView(running);
    for (const [key, j] of this.#jobs) if (Date.now() - j.startedAt > 30 * 60_000) this.#jobs.delete(key);
    const job = { id: `IG-${createHash("sha256").update(`${id}:${Date.now()}`).digest("hex").slice(0, 8).toUpperCase()}`, packId: id, industry: clean, status: "running", step: "Designing the agents, people, knowledge and processes", startedAt: Date.now(), finishedAt: null, error: null };
    this.#jobs.set(job.id, job);
    this.generate({ industry: clean, description }, (step) => (job.step = step))
      .then(
        (pack) => Object.assign(job, { status: "done", step: "Ready", pack: { id: pack.id, name: pack.name } }),
        (error) => {
          console.error(`[industry] the ${clean} pack could not be generated:`, error.message);
          Object.assign(job, { status: "failed", error: error.status ? error.message : `The AI could not draft the pack: ${clip(error.message, 160)}` });
        },
      )
      .finally(() => (job.finishedAt = Date.now()));
    return this.#jobView(job);
  }

  /** A generation job as the console follows it. */
  generation(id) {
    const job = this.#jobs.get(id);
    if (!job) throw Object.assign(new Error("That generation is not known here (it may have finished long ago)"), { status: 404 });
    return this.#jobView(job);
  }

  #jobView(j) {
    return { id: j.id, industry: j.industry, packId: j.packId, status: j.status, step: j.step, seconds: Math.round(((j.finishedAt ?? Date.now()) - j.startedAt) / 1000), pack: j.pack ?? null, error: j.error };
  }

  async remove(id) {
    if (!this.#state.custom[id]) throw Object.assign(new Error("Only generated packs can be deleted"), { status: 400 });
    if (this.#state.active === id) throw Object.assign(new Error("Switch back to Hospitality first"), { status: 409 });
    delete this.#state.custom[id];
    await this.#save();
    this.emit("change");
  }
}

export const industry = new Industry();
