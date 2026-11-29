// Edition data (server/editions/more/<id>.js): what each industry edition adds to its model so it shows a full, living
// operation. More records in every tab, more work on the SLA clock and more rows on the operations board, the alarms its
// monitoring systems raise through the day (each on one of its own records), and its Showcase stories in every category.
// Everything must fit the edition: its record tabs and columns, its causes, its seven agents, its own people and partners,
// and its runbooks (a monitoring alarm story starts one). Run one edition with: $env:EDITION="banking"; node --test test/edition-more.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { EDITION_ERRORS, EDITION_MODULES, EDITION_MORE } = await import("../server/editions/index.js");
const { BUILT_IN_PACKS } = await import("../server/industry-packs.js");
const { bestRunbook } = await import("../server/network-alarms.js");
const kit = await import("../server/edition-kit.js");

const ROLES = kit.ROLE_KEYS;
const ONLY = process.env.EDITION?.trim() || null;
const ALARM_HEAD = /^(?:critical|major|minor|warning)\b/i;
const ID = /^[a-z0-9][a-z0-9-]{1,40}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SYSTEM_WORDS = ["Dynamics 365", "Microsoft Teams", "Microsoft Fabric", "Email", "Phone call", "WhatsApp", "SMS", "Azure AI Search", "A2A · JSON-RPC", "Guardrails", "Webhook", "Model Context Protocol", "Microsoft Entra ID", "AI voice"];

const editions = Object.keys(EDITION_MODULES).filter((id) => (ONLY ? id === ONLY : EDITION_MORE[id]));

test("edition data: every data module loads", () => {
  assert.deepEqual(EDITION_ERRORS.filter((e) => !ONLY || e.startsWith(`${ONLY}`)), []);
  if (ONLY) assert.ok(EDITION_MORE[ONLY], `server/editions/more/${ONLY}.js exists and exports its data`);
});

const text = (v, max, what) => {
  assert.equal(typeof v, "string", `${what} is text`);
  assert.ok(v.trim().length > 0, `${what} is not empty`);
  assert.ok(v.length <= max, `${what} is at most ${max} characters (has ${v.length}): ${v.slice(0, 80)}`);
};

for (const id of editions) {
  const more = EDITION_MORE[id];
  const pack = BUILT_IN_PACKS[id];
  const raw = EDITION_MODULES[id]?.model;
  if (!more || !pack || !raw) continue;
  const model = kit.modelOf(pack);
  const contacts = new Set((pack.contacts ?? []).map((c) => c.key));
  const partners = new Set((pack.partners ?? []).map((p) => p.id));
  const causes = new Set(raw.causes.items.map((c) => c.key));
  const tabs = Object.fromEntries(raw.records.map((t) => [t.id, t]));
  const runbooks = (pack.processes ?? []).filter((p) => p.trigger?.type === "signal" && p.trigger.signal?.match);

  test(`${id}: every record tab holds 36 to 60 rows, each complete in the tab's columns`, () => {
    for (const tab of Object.keys(more.records ?? {})) assert.ok(tabs[tab], `records.${tab} is one of the model's tabs (${Object.keys(tabs).join(", ")})`);
    for (const t of raw.records) {
      assert.ok(t.rows.length >= 36 && t.rows.length <= kit.MAX_RECORD_ROWS, `${t.id}: ${t.rows.length} rows (36 to ${kit.MAX_RECORD_ROWS} with the model's own)`);
      const ids = new Set();
      for (const r of t.rows) {
        assert.ok(r.id && !ids.has(r.id), `${t.id}: row id ${r.id} is unique`);
        ids.add(r.id);
        assert.ok(Object.keys(r).length <= 16, `${t.id} ${r.id}: at most 16 fields`);
        for (const [key, label, format] of t.columns) {
          const v = r[key];
          assert.ok(v !== undefined && v !== null && v !== "", `${t.id} ${r.id}: ${key} (${label}) is filled`);
          if (["qar", "int", "num1", "pct"].includes(format)) assert.equal(typeof v, "number", `${t.id} ${r.id}: ${key} is a number`);
          if (format === "pct") assert.ok(v >= 0 && v <= 3, `${t.id} ${r.id}: ${key} is a fraction (1 is 100%; above 1 only for a rate beating its plan)`);
          if (format === "int") assert.ok(Number.isInteger(v), `${t.id} ${r.id}: ${key} is a whole number`);
          if (format === "date") assert.match(String(v), DATE, `${t.id} ${r.id}: ${key} is YYYY-MM-DD`);
          if (format === "priority") assert.match(String(v), /^P[1-4]$/, `${t.id} ${r.id}: ${key} is P1-P4`);
          if (!["qar", "int", "num1", "pct"].includes(format)) assert.ok(String(v).length <= 400, `${t.id} ${r.id}: ${key} is at most 400 characters`);
        }
      }
    }
    for (const t of model.records) assert.equal(t.rows.length, tabs[t.id].rows.length, `${t.id}: the kit keeps every row`);
  });

  test(`${id}: the work queue has 18 to 24 items on the clock, by the model's causes and agents`, () => {
    const items = raw.queue.items;
    assert.ok(items.length >= 18 && items.length <= kit.MAX_QUEUE, `${items.length} queue items`);
    assert.equal(model.queue.items.length, items.length, "the kit keeps every item");
    const titles = new Set();
    for (const x of more.queue ?? []) {
      assert.match(x.priority, /^P[1-4]$/, `${x.title}: priority`);
      assert.ok(ROLES.includes(x.agent), `${x.title}: agent is one of ${ROLES.join(", ")}`);
      assert.ok(causes.has(x.cause), `${x.title}: cause ${x.cause} is one of ${[...causes].join(", ")}`);
      assert.ok(typeof x.age === "number" && x.age >= 0.05 && x.age <= 720, `${x.title}: age in hours`);
      text(x.title, 140, "queue title");
      text(x.account, 60, "queue account");
      assert.ok(!titles.has(x.title), `${x.title}: titles are unique`);
      titles.add(x.title);
    }
    const p1 = items.filter((x) => x.priority === "P1").length;
    assert.ok(p1 >= 1 && p1 <= 4, `1 to 4 P1 items (${p1})`);
  });

  test(`${id}: every board panel has 8 to 16 rows, as many cells as columns`, () => {
    for (const title of Object.keys(more.board ?? {})) assert.ok(raw.board.some((b) => b.title === title), `board "${title}" is one of the model's panels (${raw.board.map((b) => b.title).join(" | ")})`);
    for (const b of raw.board) {
      assert.ok(b.rows.length >= 8 && b.rows.length <= kit.MAX_BOARD_ROWS, `${b.title}: ${b.rows.length} rows`);
      for (const r of b.rows) {
        assert.equal(r.length, b.columns.length, `${b.title}: ${JSON.stringify(r).slice(0, 80)} has ${b.columns.length} cells`);
        for (const c of r) assert.ok(typeof c === "number" || typeof c === "string" || (c && typeof c === "object" && typeof c.t === "string" && ["ok", "warn", "bad", "info"].includes(c.tone)), `${b.title}: a cell is text, a number or { t, tone }`);
      }
    }
  });

  test(`${id}: 24 to 36 alarms, each on the edition's own records, with what the agent does and how it ends`, () => {
    const alarms = more.alarms ?? [];
    assert.ok(alarms.length >= 24 && alarms.length <= 36, `${alarms.length} alarms`);
    const keys = new Set();
    const objects = new Set();
    for (const a of alarms) {
      assert.match(a.key, ID, `alarm key ${a.key}`);
      assert.ok(!keys.has(a.key), `alarm key ${a.key} is unique`);
      keys.add(a.key);
      assert.ok(kit.ALARM_SEVERITIES.includes(a.severity), `${a.key}: severity is ${kit.ALARM_SEVERITIES.join(", ")}`);
      text(a.source, 70, `${a.key}.source`);
      assert.ok(tabs[a.tab], `${a.key}: tab ${a.tab} is one of ${Object.keys(tabs).join(", ")}`);
      assert.ok(Array.isArray(a.objects) && a.objects.length >= 1 && a.objects.length <= 8, `${a.key}: 1 to 8 objects`);
      for (const o of a.objects) {
        assert.ok(tabs[a.tab].rows.some((r) => r.id === o), `${a.key}: object ${o} is a row of ${a.tab}`);
        objects.add(o);
      }
      text(a.title, 120, `${a.key}.title`);
      text(a.detail, 260, `${a.key}.detail`);
      text(a.status, 30, `${a.key}.status`);
      text(a.account, 60, `${a.key}.account`);
      assert.ok(causes.has(a.cause), `${a.key}: cause ${a.cause} is one of ${[...causes].join(", ")}`);
      assert.ok(ROLES.includes(a.agent), `${a.key}: agent is one of ${ROLES.join(", ")}`);
      assert.ok(Array.isArray(a.actions) && a.actions.length >= 2 && a.actions.length <= 4, `${a.key}: 2 to 4 actions`);
      for (const x of a.actions) text(x, 140, `${a.key} action`);
      if (a.approval != null) text(a.approval, 160, `${a.key}.approval`);
      text(a.resolve, 160, `${a.key}.resolve`);
      assert.ok(Array.isArray(a.minutes) && a.minutes[0] >= 5 && a.minutes[1] > a.minutes[0] && a.minutes[1] <= 720, `${a.key}: minutes [min, max] within 5-720`);
    }
    const count = (s) => alarms.filter((a) => a.severity === s).length;
    assert.ok(count("critical") >= 3 && count("critical") <= 6, `3 to 6 critical (${count("critical")})`);
    assert.ok(count("major") >= 7, `at least 7 major (${count("major")})`);
    assert.ok(count("minor") >= 5 && count("warning") >= 4, `minor ${count("minor")} and warning ${count("warning")}`);
    assert.ok(alarms.filter((a) => a.approval).length >= 5, "at least 5 wait for a person's approval");
    assert.ok(new Set(alarms.map((a) => a.tab)).size >= 3, "alarms on at least 3 tabs");
    assert.ok(objects.size >= 20, `alarms on at least 20 different records (${objects.size})`);
    assert.equal(model.alarms.length, alarms.length, "the kit keeps every alarm");
  });

  test(`${id}: Showcase stories in every category, with the edition's own people, partners and runbooks`, () => {
    const s = more.showcase;
    assert.ok(s, "showcase");
    const ids = new Set(["orc-today", "mcp-status"]);
    const story = (x, what) => {
      assert.match(x.id, ID, `${what}: id`);
      assert.ok(!ids.has(x.id), `${what}: id ${x.id} is unique`);
      ids.add(x.id);
      text(x.title, 90, `${x.id}.title`);
      text(x.pitch, 400, `${x.id}.pitch`);
      assert.ok(Array.isArray(x.steps) && x.steps.length >= 3 && x.steps.length <= 5, `${x.id}: 3 to 5 steps`);
      for (const st of x.steps) text(st, 200, `${x.id} step`);
      text(x.outcome, 160, `${x.id}.outcome`);
      for (const a of x.agents ?? []) assert.ok(ROLES.includes(a), `${x.id}: agent ${a} is one of ${ROLES.join(", ")}`);
      for (const k of x.people ?? []) assert.ok(contacts.has(k), `${x.id}: person ${k} is one of the pack's contacts (${[...contacts].join(", ")})`);
      if (x.systems) for (const sys of x.systems) text(sys, 40, `${x.id} system`);
      if (x.minutes) assert.match(x.minutes, /^(< 1|\d–\d)$/, `${x.id}: minutes like "< 1" or "3–6"`);
    };
    assert.ok(Array.isArray(s.requests) && s.requests.length >= 3 && s.requests.length <= 4, "3 or 4 requests");
    for (const x of s.requests) {
      story(x, "request");
      text(x.who, 60, `${x.id}.who`);
      text(x.text, 900, `${x.id}.text`);
      assert.ok(/Plan it now, do not ask me questions\.$/.test(x.text), `${x.id}: the request ends with "Plan it now, do not ask me questions."`);
      assert.ok((x.people ?? []).length >= 1 && (x.agents ?? []).length >= 2, `${x.id}: names at least one person and two agents`);
    }
    story(s.question, "question");
    text(s.question.who, 60, "question.who");
    text(s.question.text, 300, "question.text");
    assert.ok(Array.isArray(s.customers) && s.customers.length >= 2 && s.customers.length <= 3, "2 or 3 customer stories");
    for (const x of s.customers) {
      story(x, "customer");
      for (const k of ["who", "role", "organisation"]) text(x[k], 70, `${x.id}.${k}`);
      assert.ok(["Email", "WhatsApp", "Portal", "Phone"].includes(x.channel), `${x.id}: channel is Email, WhatsApp, Portal or Phone`);
      text(x.text, 900, `${x.id}.text`);
    }
    assert.ok(Array.isArray(s.partners) && s.partners.length === partners.size, `one A2A story per partner (${[...partners].join(", ")})`);
    for (const x of s.partners) {
      story(x, "partner");
      assert.ok(partners.has(x.partner), `${x.id}: partner ${x.partner} is one of ${[...partners].join(", ")}`);
      text(x.text, 700, `${x.id}.text`);
    }
    assert.ok(Array.isArray(s.alarms) && s.alarms.length >= 2 && s.alarms.length <= 3, "2 or 3 monitoring alarm stories");
    const started = new Set();
    for (const x of s.alarms) {
      story(x, "alarm");
      const p = x.payload ?? {};
      for (const k of ["source", "object", "problem"]) text(p[k], k === "problem" ? 400 : 70, `${x.id}.payload.${k}`);
      assert.ok(kit.ALARM_SEVERITIES.includes(p.severity), `${x.id}: payload.severity`);
      const head = `${p.severity} alarm on ${p.object}: ${p.problem}`;
      assert.match(head, ALARM_HEAD);
      const found = bestRunbook(head, runbooks);
      assert.ok(found, `${x.id}: the alarm matches one of the runbooks' signal words (${runbooks.map((r) => `${r.name}: ${r.trigger.signal.match}`).join(" | ")})`);
      started.add(found.scenario.name);
    }
    assert.equal(started.size, s.alarms.length, "each monitoring alarm story starts a different runbook");
    story(s.incident, "incident");
    for (const k of ["number", "caller", "short_description", "priority"]) text(s.incident.payload?.[k], 200, `incident.payload.${k}`);
    text(s.incident.who, 70, "incident.who");
    text(s.incident.organisation, 70, "incident.organisation");
    story(s.copilot, "copilot");
    text(s.copilot.text, 600, "copilot.text");
    for (const x of [...s.requests, s.question, ...s.customers, ...s.partners, ...s.alarms, s.incident, s.copilot]) {
      for (const sys of x.systems ?? []) assert.ok(sys.length <= 40, `${x.id}: system ${sys}`);
    }
    void SYSTEM_WORDS;
  });
}
