// V12 unit tests: the edition kit. Every industry edition built on it (server/editions) is complete and consistent: its
// pack (agents, people, knowledge, runnable processes, partner agents), its vocabulary and signals, and its model (the
// QNBN-style home page, operations board, Dynamics 365 records and acronyms). The kit's figures are the same for every
// console within a day; a pack without a model gets one derived from the pack. Nothing here reaches Azure.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { EDITION_ERRORS, EDITION_MODULES } = await import("../server/editions/index.js");
const { BUILT_IN_PACKS } = await import("../server/industry-packs.js");
const { checkScenario, VOICES } = await import("../server/designer.js");
const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { ICON_NAMES, HOTEL_TERMS } = await import("../server/vocabulary.js");
const kit = await import("../server/edition-kit.js");

const ROLES = ["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it"];
const CATEGORIES = ["valet_parking", "housekeeping", "luggage", "laundry", "in_room_dining", "celebration", "transport", "wake_up_call", "other"];
const ISSUES = ["air_conditioning", "plumbing", "electrical", "tv", "door_lock", "other_maintenance"];
const MISSIONS = ["airport_transfer", "maintenance", "it_incident", "staff_cover", "late_arrival", "waitlist_offer", "late_checkout", "guest_request"];
const PACK_ICONS = ["hotel", "landmark", "shopping-bag", "stethoscope", "radio-tower", "sparkles", "flame", "zap", "plane", "factory", "hard-hat", "clapperboard"];
const ALARM = /^(?:critical|major|minor|warning|alarm|alert)\b/i;
const VOICE_IDS = new Set(VOICES.map((v) => v.id));
// EDITION=<id> checks one edition module only (while others are being written). Each module is checked as the pack the
// app runs (a module for a pack defined in industry-packs.js adds to it).
const ONLY = process.env.EDITION?.trim() || null;
const full = Object.entries(EDITION_MODULES)
  .filter(([id, m]) => m && (!ONLY || id === ONLY))
  .map(([id, m]) => [id, { pack: BUILT_IN_PACKS[id], vocab: m.vocab ?? BUILT_IN_PACKS[id]?.vocab, signals: m.signals ?? BUILT_IN_PACKS[id]?.signals, model: m.model, own: m }]);

test("edition kit: every edition module is registered and its pack is in the Industry Accelerator", () => {
  assert.deepEqual(EDITION_ERRORS.filter((e) => !ONLY || e.startsWith(`${ONLY}:`)), [], "every edition module loads");
  if (ONLY) assert.ok(EDITION_MODULES[ONLY], `${ONLY} is written (not the placeholder)`);
  for (const [id, mod] of Object.entries(EDITION_MODULES)) {
    if (!mod) continue;
    assert.ok(BUILT_IN_PACKS[id], `${id} is a built-in pack`);
    if (mod.model) assert.ok(BUILT_IN_PACKS[id].model, `${id} carries its model`);
  }
  const ids = Object.keys(BUILT_IN_PACKS);
  assert.equal(ids[0], "telecom", "Telecommunications is listed first after Hospitality");
  assert.equal(new Set(ids).size, ids.length);
});

for (const [id, mod] of full) {
  const p = mod.pack;
  test(`${id}: the pack is complete (brand, terms, the seven agents, people, knowledge, assets, mapping)`, () => {
    assert.equal(p.id, id);
    assert.ok(PACK_ICONS.includes(p.icon), `icon ${p.icon}`);
    for (const k of ["name", "short", "tagline", "description"]) assert.ok(p.brand?.[k], `brand.${k}`);
    for (const k of Object.keys(HOTEL_TERMS)) assert.ok(typeof p.terms?.[k] === "string" && p.terms[k], `terms.${k}`);
    for (const role of ROLES) for (const k of ["name", "title", "department", "summary"]) assert.ok(p.agents?.[role]?.[k], `agents.${role}.${k}`);
    assert.ok(p.contacts.length >= 6, "at least 6 people");
    const keys = p.contacts.map((c) => c.key);
    assert.equal(new Set(keys).size, keys.length, "contact keys are unique");
    for (const c of p.contacts) {
      assert.match(c.key, /^c_[a-z0-9_]{2,30}$/, c.key);
      for (const k of ["name", "role", "organisation", "persona"]) assert.ok(c[k], `${c.key}.${k}`);
      if (c.standInVoice) assert.ok(VOICE_IDS.has(c.standInVoice), `${c.key} voice ${c.standInVoice}`);
    }
    if (p.handoff) assert.ok(keys.includes(p.handoff), "hands off to one of its own people");
    assert.ok(p.knowledge.length >= 6, "at least 6 documents");
    assert.equal(new Set(p.knowledge.map((k) => k.id)).size, p.knowledge.length, "document ids are unique");
    for (const k of p.knowledge) assert.ok(k.content.length > 120 && k.title && k.category, k.id);
    assert.ok(p.assets.length >= 4, "at least 4 asset groups");
    for (const k of ["d365", "fabric", "acs"]) assert.ok(p.mapping?.[k], `mapping.${k}`);
    assert.ok(p.kpis.length >= 4, "at least 4 KPIs");
  });

  test(`${id}: every process passes the designer's validation, and every alarm starts its own runbook`, () => {
    const added = [];
    for (const c of p.contacts) if (!CONTACTS[c.key]) (CONTACTS[c.key] = { key: c.key, name: c.name, role: c.role }), added.push(c.key);
    try {
      assert.ok(p.processes.length >= 4, "at least 4 processes");
      assert.equal(new Set(p.processes.map((x) => x.name)).size, p.processes.length, "process names are unique");
      for (const proc of p.processes) {
        assert.doesNotThrow(() => checkScenario(proc, "SC-000000"), proc.name);
        for (const s of proc.steps) if (s.type === "partner") assert.ok((p.partners ?? []).some((x) => x.id === s.partner), `${proc.name}: partner ${s.partner} is one of the pack's partners`);
        if (proc.alarm) {
          assert.ok(p.alarms?.source, `${proc.name}: the pack declares its alarm source`);
          assert.match(proc.alarm, ALARM, `${proc.name}: the alarm opens with its severity`);
          assert.equal(proc.trigger?.type, "signal", `${proc.name}: an alarm runbook starts on a signal`);
          const words = proc.trigger.signal.match.toLowerCase().split(/\s*,\s*/).filter(Boolean);
          assert.ok(words.some((w) => proc.alarm.toLowerCase().includes(w)), `${proc.name}: its sample alarm holds one of its signal words`);
        }
      }
      assert.ok(p.processes.filter((x) => x.alarm).length >= 2, "at least 2 alarm runbooks");
    } finally {
      for (const key of added) delete CONTACTS[key];
    }
  });

  test(`${id}: partner agents are complete and their facts are data`, () => {
    for (const x of p.partners ?? []) {
      for (const k of ["id", "organisation", "name", "role", "kind", "persona"]) assert.ok(x[k], `${x.id}.${k}`);
      assert.match(x.id, /^[a-z][a-z0-9-]{2,40}$/);
      assert.ok(x.facts && typeof x.facts === "object", `${x.id} has facts`);
      assert.ok(Array.isArray(x.skills) && x.skills.length, `${x.id} has skills`);
    }
  });

  test(`${id}: vocabulary and everyday signals`, () => {
    const v = mod.vocab;
    assert.ok(v.views?.dashboard && v.views?.twin);
    for (const k of MISSIONS) assert.ok(v.missions?.[k], `missions.${k}`);
    for (const [, icon] of Object.entries(v.icons ?? {})) assert.ok(ICON_NAMES.includes(icon), `icon ${icon}`);
    assert.ok(Object.keys(v.words ?? {}).length >= 30, "at least 30 words");
    const s = mod.signals;
    assert.ok(s.requests.length >= 8);
    for (const r of s.requests) {
      assert.ok(ROLES.includes(r.owner), `${r.title} owner`);
      assert.ok(CATEGORIES.includes(r.category), `${r.title} category ${r.category}`);
      assert.ok(r.title && r.details && r.when);
    }
    for (const i of s.issues) assert.ok(ISSUES.includes(i[0]) && i[1], `issue ${i[0]}`);
    assert.ok(s.wifi.length >= 4 && s.sick.length >= 4);
  });
}

for (const [id, mod] of Object.entries(EDITION_MODULES).filter(([eid, m]) => m?.model && (!ONLY || eid === ONLY))) {
  test(`${id}: the model is complete and draws a home page, a board and records`, () => {
    assert.deepEqual(kit.modelProblems(mod.model), []);
    const pack = BUILT_IN_PACKS[id];
    const at = Date.parse("2026-11-01T10:00:00+03:00");
    const o = kit.overview(pack, at);
    assert.equal(o.headline.length, 2);
    assert.equal(o.rings.length, 2);
    assert.equal(o.daily.days.length, 30);
    assert.equal(o.hourly.hours.length, 24);
    assert.equal(o.revenue.months.length, 12);
    assert.ok(o.queue.open >= 6);
    assert.ok(o.causes.items.every((c) => c.value > 0));
    const tabs = kit.recordTabs(pack);
    assert.ok(tabs.length >= 6);
    // At a set moment of a working day: just after midnight "Alarms today" can still be empty.
    for (const t of tabs) assert.ok(kit.records(pack, t.id, { now: at }).rows.length > 0, `${t.id} has rows`);
    assert.ok(kit.board(pack).sections.length >= 3);
    // Agents in the queue are the pack's roles.
    for (const x of o.queue.items) assert.ok(ROLES.includes(x.agent));
  });
}

test("edition kit: the figures are the same within a day, and the queue ages with the clock", () => {
  const pack = BUILT_IN_PACKS.oilgas;
  const at = Date.parse("2026-11-01T11:00:00+03:00");
  const a = kit.overview(pack, at);
  const b = kit.overview(pack, at + 20 * 60_000);
  assert.deepEqual(a.daily.days, b.daily.days);
  // The model's own cases stay all day; those the live operation's alarms open come and go as the alarms do (the same
  // case keeps its number and opening time while its alarm is on).
  const own = (o) => o.queue.items.filter((x) => !x.alarmId);
  assert.deepEqual(own(a).map((x) => x.id), own(b).map((x) => x.id));
  assert.equal(own(a)[0].openedAt, own(b)[0].openedAt, "an item keeps its opening time");
  for (const x of a.queue.items.filter((y) => y.alarmId)) {
    const same = b.queue.items.find((y) => y.alarmId === x.alarmId);
    if (same) assert.deepEqual([same.id, same.openedAt], [x.id, x.openedAt], `the case of ${x.alarmId} is the same 20 minutes later`);
  }
  assert.ok(a.queue.byPriority.P1 >= 1);
  const later = kit.overview(pack, at + 30 * 3_600_000);
  assert.ok(later.queue.overdue >= a.queue.overdue, "the next day more clocks have run out");
});

test("edition kit: a generated pack without a model gets a full one derived from the pack", () => {
  const pack = { id: "airline-x", name: "Airline", generated: true, createdAt: "2026-11-01T08:00:00Z", brand: { name: "Al Thuraya Airways", short: "Al Thuraya Air", description: "an airline in Doha" }, terms: { customer: "passenger", customers: "passengers", booking: "flight booking", bookings: "flight bookings", site: "airport" }, agents: Object.fromEntries(ROLES.map((r) => [r, { name: r, title: r }])), contacts: [{ key: "c_ops", name: "Ops", role: "Duty manager", organisation: "Hamad International" }], processes: [{ name: "Delay", leadAgent: "operations", steps: [{ id: "s1" }] }], assets: [{ name: "Aircraft fleet", watch: "Engine health" }, { name: "Ground equipment", watch: "Battery health" }], kpis: ["On-time performance", "Bags delivered", "NPS"] };
  const o = kit.overview(pack);
  assert.equal(o.edition.derived, true);
  assert.equal(o.headline[0].label, "On-time performance");
  assert.ok(o.queue.items.length >= 6);
  assert.ok(kit.recordTabs(pack).some((t) => t.id === "assets"));
  assert.equal(kit.overview({ id: "hospitality" }), null, "the hotel has its own home page");
  assert.equal(kit.overview({ id: "telecom" }), null, "so has QNBN");
});

test("edition kit: the AI reads the records with citations (query_records)", () => {
  const pack = BUILT_IN_PACKS.oilgas;
  const refs = [];
  const ctx = { cite: (x) => (refs.push(x), refs.length), data: (t) => t };
  const helpers = { table: (title, rows) => ({ type: "table", title, rows }), kpiTiles: (title, items) => ({ type: "kpis", title, items }), barsOf: () => null, donutOf: (title) => ({ type: "donut", title }) };
  const tool = kit.recordsTool(pack);
  assert.equal(tool.function.name, "query_records");
  assert.ok(tool.function.parameters.properties.view.enum.includes("inventory"));
  const stock = kit.queryRecords(pack, { view: "inventory", search: "seal cartridge" }, ctx, helpers);
  assert.equal(stock.output.rows.length, 1);
  assert.equal(stock.output.rows[0].Bin, "RL-CW-14-03");
  const one = kit.queryRecords(pack, { view: "assets", id: "K-401" }, ctx, helpers);
  assert.equal(one.output.record.id, "K-401");
  assert.ok(one.output.related.length >= 1, "the asset's work order and spares relate to it");
  const all = kit.queryRecords(pack, { view: "overview" }, ctx, helpers);
  assert.ok(all.output.figures.length === 4 && refs.length >= 3);
});
