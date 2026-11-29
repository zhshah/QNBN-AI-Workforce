// The Designer's business data: the vendors and their ranking, the Dynamics 365 lists' filters, the new steps' validation,
// the ready-made processes, and the AI studio's review and rehearsal without the AI. Nothing here reaches Azure or
// Dynamics 365: the vendors come from the registry and the lists from the app's own records.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;

const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { capturedLabels, checkScenario } = await import("../server/designer.js");
const { industry } = await import("../server/industry.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { blockersOf, builtInVendors, complianceOf, rankVendors } = await import("../server/vendors.js");
const { cleanFilters, describeQuery, designerData, formatValue, passes, recordValue, sourcesFor } = await import("../server/designer-data.js");
const { templatesFor } = await import("../server/designer-templates.js");
const { reviewScenario, simulateScenario, stepDiff } = await import("../server/designer-ai.js");
const { dohaDay } = await import("../server/qnbn-data.js");
const { newWorkOrderId } = await import("../server/qnbn-d365-vendors.js");
const { resolveContact } = await import("../server/workflows.js");
const { default: custom, callKeyForTests, runVendorForTests } = await import("../server/playbooks/custom.js");
const { vendorDirectory } = await import("../server/vendor-directory.js");

const DAY = 86_400_000;
const day = (n) => dohaDay(Date.now() + n * DAY);

/** Runs `fn` in an edition, with the telecom pack's people and specialists known as an installed pack would make them. */
async function inEdition(edition, fn) {
  const added = { agents: [], contacts: [] };
  for (const sp of TELECOM.specialists)
    if (!AGENTS[sp.ref]) {
      AGENTS[sp.ref] = { key: sp.ref, name: sp.name, title: sp.title, custom: true };
      added.agents.push(sp.ref);
    }
  for (const c of TELECOM.contacts)
    if (!CONTACTS[c.key]) {
      CONTACTS[c.key] = { key: c.key, name: c.name, role: c.role };
      added.contacts.push(c.key);
    }
  industry.active = () => industry.pack(edition);
  try {
    return await fn();
  } finally {
    delete industry.active;
    for (const k of added.agents) delete AGENTS[k];
    for (const k of added.contacts) delete CONTACTS[k];
  }
}

test("vendors: each edition's registry, compliance in one word, and the ranking with what stops a vendor", () => {
  const telecom = builtInVendors("telecom");
  const hotel = builtInVendors("hospitality");
  assert.equal(telecom.length, 14);
  assert.equal(hotel.length, 13);
  assert.equal(new Set([...telecom, ...hotel].map((v) => v.id)).size, 27, "every vendor has its own id");
  for (const v of [...telecom, ...hotel]) assert.ok(v.contacts.length > 0 && v.category && v.status, `${v.name} has people, a category and a status`);

  const scored = telecom.map((v) => ({ ...v, performance: { rating: v.stats?.rating ?? 4.2, onTimePct: v.stats?.onTime ?? 85, avgResponseMin: v.responseMin } }));
  const ranked = rankVendors(scored, { category: "Fibre splicing & restoration", strategy: "fastest", allDay: true });
  assert.ok(ranked.length >= 2 && ranked[0].eligible, "a splicing vendor can be dispatched");
  for (let i = 1; i < ranked.length; i++) assert.ok(Number(ranked[i - 1].eligible) > Number(ranked[i].eligible) || (ranked[i - 1].eligible === ranked[i].eligible && ranked[i - 1].score >= ranked[i].score), "eligible first, then by score");
  const again = rankVendors(scored, { category: "Fibre splicing & restoration", strategy: "fastest", allDay: true, exclude: [ranked[0].id] });
  assert.ok(again.find((r) => r.id === ranked[0].id).blockers.includes("Already tried in this run"));
  assert.notEqual(again.find((r) => r.eligible)?.id, ranked[0].id, "going back to the step picks the next vendor");
  const held = scored.find((v) => v.status === "On hold");
  assert.ok(held && blockersOf(held).length > 0, "a vendor on hold is never dispatched");

  assert.equal(complianceOf({ insuranceExpiry: null, licenceExpiry: day(300), contract: null }).state, "lapsed");
  assert.equal(complianceOf({ insuranceExpiry: day(20), licenceExpiry: day(300), contract: null }).state, "due");
  assert.equal(complianceOf({ insuranceExpiry: day(200), licenceExpiry: day(300), contract: { end: day(400) } }).state, "ok");

  // A vendor added in Dynamics 365 without its people: nobody to call, so never chosen.
  const nobody = { ...scored.find((v) => v.id === ranked[0].id), contacts: [] };
  assert.ok(blockersOf(nobody).includes("No contact on file"));
  assert.ok(!rankVendors([nobody], { category: nobody.category })[0].eligible);
});

test("work order numbers never repeat in a burst, and wrap within six digits", () => {
  const now = Date.parse("2026-10-30T09:00:00Z");
  const ids = Array.from({ length: 6 }, () => newWorkOrderId(now));
  assert.equal(new Set(ids).size, 6, "six work orders raised in the same instant get six numbers");
  for (const id of ids) assert.match(id, /^VWO-26-\d{6}$/);
  assert.notEqual(newWorkOrderId(now + 100), ids[0]);
});

test("the people a step reaches by a CRM key are found when the call is placed", () =>
  inEdition("telecom", () => {
    const vendor = builtInVendors("telecom").find((v) => v.contacts.some((c) => !c.directory));
    const person = vendor.contacts.find((c) => !c.directory);
    const found = resolveContact(`vcon:${person.id}`);
    assert.equal(found?.name, person.name, "a vendor's person by their contact key");
    assert.equal(found?.organisation, vendor.name);
    assert.ok(resolveContact(`vendor:${vendor.id}`)?.name, "a vendor's primary contact");
    const lead = builtInVendors("telecom").find((v) => v.contacts.some((c) => c.directory))?.contacts.find((c) => c.directory);
    if (lead && CONTACTS[lead.directory]) assert.equal(resolveContact(`vcon:${lead.id}`), CONTACTS[lead.directory], "a vendor's person the directory holds is that contact (voice, persona and call settings)");
    assert.equal(resolveContact("vcon:VC-NOPE-9"), undefined);

    // A call to the vendor a step chose, and to the run's record: queued to a key the call system resolves on its own,
    // with a stand-in for rehearsals.
    const steps = [
      { id: "s1", type: "vendor", agent: "transport", capture: "Crew" },
      { id: "s2", type: "call", agent: "transport", contact: "pick:Crew", goal: "Send a crew to the fault", facts: "", script: "", behaviour: "", outcomes: [{ key: "yes", label: "Coming", next: "" }], capture: [], noAnswer: "" },
      { id: "s3", type: "call", agent: "transport", contact: "record", goal: "Tell them the crew is coming", facts: "", script: "", behaviour: "", outcomes: [{ key: "ok", label: "Thanked", next: "" }], capture: [], noAnswer: "" },
    ];
    const w = { id: "WF-TEST01", guestId: null, guestName: vendor.name, data: { scenario: { name: "Test", steps }, picked: { crew: { vendor: vendor.id, contact: `vcon:${person.id}`, workOrder: null } }, record: { source: "vendors", id: vendor.id, name: vendor.name, recipient: `vendor:${vendor.id}`, values: { name: vendor.name } }, log: [] } };
    assert.equal(callKeyForTests(w, "pick:Crew"), `vcon:${person.id}`);
    assert.equal(resolveContact(callKeyForTests(w, "pick:Crew"))?.name, person.name);
    const primary = vendor.contacts.find((c) => c.primary) ?? vendor.contacts[0];
    const viaRecord = callKeyForTests(w, "record");
    assert.ok(viaRecord === `vendor:${vendor.id}` || CONTACTS[viaRecord] === CONTACTS[primary.directory], "the record's contact: by the vendor's key, or as the directory contact they are");
    assert.equal(resolveContact(viaRecord)?.name, CONTACTS[primary.directory]?.name ?? primary.name);
    const standIn = custom.calls.step.standIn(w, { data: { stepId: "s2" } });
    assert.match(standIn, new RegExp(person.name));
    assert.equal(callKeyForTests({ ...w, data: { ...w.data, picked: {} } }, "pick:Crew"), "pick:Crew", "no vendor chosen: nothing to resolve");
  }));

test("record triggers see every match, not only the first page a Find step keeps", () =>
  inEdition("telecom", async () => {
    const filters = [{ field: "status", op: "not_equals", value: "Paid" }];
    const all = await designerData.matches("invoices", filters);
    const page = await designerData.query({ source: "invoices", filters, limit: 50 });
    assert.equal(all.total, page.total);
    assert.ok(all.total > 50, `more invoices match (${all.total}) than a Find step keeps`);
    assert.equal(all.rows.length, all.total, "no limit");
    assert.ok(page.rows.length <= 50);
    assert.equal(all.fallback, false, "no Dynamics 365 here: the app's own records are the records");
    assert.ok(all.rows.every((r) => r.source === "invoices" && r.values.status !== "Paid"));
    assert.doesNotMatch(all.text, /up to/);
  }));

test("Dynamics 365 lists: filters keep known fields and operators; dates, money and choices compare as people expect", () => {
  assert.deepEqual(
    sourcesFor("telecom").map((s) => s.key),
    ["clients", "contracts", "cases", "orders", "invoices", "vendors", "workorders"],
  );
  assert.deepEqual(
    sourcesFor("hospitality").map((s) => s.key),
    ["vendors", "workorders", "guests"],
  );
  const clean = cleanFilters("contracts", [
    { field: "noticeBy", op: "within_next", value: " 120 " },
    { field: "nope", op: "equals", value: "x" },
    { field: "Monthly value (QAR)", op: "contains", value: "5" },
    { field: "status", op: "is_empty", value: "x" },
  ]);
  assert.deepEqual(clean, [
    { field: "noticeBy", op: "within_next", value: "120" },
    { field: "monthly", op: "greater", value: "5" },
    { field: "status", op: "is_empty", value: null },
  ]);
  assert.ok(passes(day(30), { op: "within_next", value: "120" }, "date"));
  assert.ok(!passes(day(130), { op: "within_next", value: "120" }, "date"));
  assert.ok(!passes(day(-1), { op: "within_next", value: "120" }, "date"), "a date already past is not in the next days");
  assert.ok(passes(day(-1), { op: "passed" }, "date"));
  assert.ok(passes("QAR 48,000", { op: "greater", value: "40000" }, "money"));
  assert.ok(passes("Strategic", { op: "in", value: "Key, strategic" }, "choice"));
  assert.ok(passes(null, { op: "not_equals", value: "Valid" }, "choice"), "an empty value is not Valid");
  assert.ok(passes(null, { op: "is_false" }, "bool"));
  assert.equal(describeQuery("contracts", clean.slice(0, 1), { field: "noticeBy", dir: "asc" }, 10), "Framework agreements where Notice by is within the next 120 days, by Notice by · up to 10");

  assert.equal(formatValue("money", 48000), "QAR 48,000");
  assert.equal(formatValue("date", "2026-11-11"), "11 November 2026");
  assert.equal(formatValue("bool", false), "no");
  assert.equal(formatValue("text", ""), null);
  const record = { source: "contracts", name: "MSFA-QCHEH · QCHEH", values: { name: "MSFA-QCHEH", monthly: 48000, noticeBy: "2026-11-11", clientRep: null } };
  assert.equal(recordValue(record, "Monthly value (QAR)"), "QAR 48,000");
  assert.equal(recordValue(record, "notice by"), "11 November 2026");
  assert.equal(recordValue(record, "Client representative"), null, "a missing value is not made up");
  assert.equal(recordValue(record, "name"), "MSFA-QCHEH");
});

test("ready-made processes: every template passes the designer's validation in its edition", async () => {
  for (const edition of ["telecom", "hospitality"])
    await inEdition(edition, () => {
      const list = templatesFor(edition);
      assert.ok(list.length >= 3, `${edition} has ready-made processes`);
      for (const t of list) {
        const { scenario } = checkScenario(t.scenario, "SC-000000");
        assert.equal(scenario.industry, edition, `${t.name} belongs to the ${edition} edition`);
        assert.ok(t.tags.length > 0 && t.complexity >= 1 && t.complexity <= 5 && t.steps === scenario.steps.length);
        assert.ok(!scenario.trigger.record?.armed, "a template never starts by itself until someone arms it");
      }
    });
});

test("new steps: what a Find, For each, vendor and decision step must say, and who they may reach", () =>
  inEdition("telecom", () => {
    const lead = "finance";
    const base = (steps, extra = {}) => ({ name: "Test", leadAgent: lead, trigger: { type: "manual" }, subject: { type: "none" }, steps, ...extra });
    const fails = (scenario, pattern) => assert.throws(() => checkScenario(scenario, "SC-000001"), pattern);
    fails(base([{ id: "s1", type: "crm", agent: lead, source: "nope", filters: [] }]), /which Dynamics 365 list/);
    fails(base([{ id: "s1", type: "each", agent: lead, list: "Missing", channel: "email", subject: "x", message: "y" }]), /choose the records to go through/);
    fails(base([{ id: "s1", type: "vendor", agent: lead, category: "Not a category", service: "" }]), /choose the kind of vendor/);
    fails(base([{ id: "s1", type: "decide", agent: lead, question: "Should we go ahead?", routes: [{ label: "Yes", next: "" }] }]), /at least two routes/);
    fails(base([{ id: "s1", type: "email", agent: lead, to: "pick:Crew", subject: "Hi", message: "Hello" }]), /no "Choose a vendor" step keeps/);
    fails(base([{ id: "s1", type: "email", agent: lead, to: "record", subject: "Hi", message: "Hello" }]), /set "About" to a record/);
    fails(base([{ id: "s1", type: "end", status: "completed" }], { trigger: { type: "record", record: { source: "vendors", filters: [] } } }), /at least one condition/);
    fails(base([{ id: "s1", type: "end", status: "completed" }], { trigger: { type: "clock", at: "08:00" }, subject: { type: "record", source: "invoices", recordId: null } }), /needs its record chosen/);
    assert.doesNotThrow(() => checkScenario(base([{ id: "s1", type: "end", status: "completed" }], { trigger: { type: "clock", at: "08:00" }, subject: { type: "record", source: "invoices", recordId: "INV-2607-0008" } }), "SC-000004"));

    const ok = checkScenario(
      base([
        { id: "s1", type: "crm", agent: lead, source: "invoices", filters: [{ field: "daysOverdue", op: "greater", value: "30" }], sort: { field: "Balance (QAR)", dir: "desc" }, limit: 99, capture: "Overdue", next: "s2" },
        { id: "s2", type: "each", agent: lead, list: "overdue", channel: "task", subject: "Collect {record.Balance (QAR)}", message: "Call them", max: 99, next: "s3" },
        { id: "s3", type: "vendor", agent: "transport", category: "Fibre splicing & restoration", strategy: "nope", workOrder: true, capture: "Crew", next: "s4", otherwise: "s5" },
        { id: "s4", type: "email", agent: lead, to: "pick:Crew", subject: "Job", message: "Please come", next: "s5" },
        { id: "s5", type: "end", status: "completed", summary: "{Crew work order}" },
      ]),
      "SC-000002",
    ).scenario;
    assert.equal(ok.industry, "telecom", "a process on an edition's lists belongs to it");
    assert.deepEqual(ok.steps[0].sort, { field: "balance", dir: "desc" });
    assert.equal(ok.steps[0].limit, 50);
    assert.equal(ok.steps[1].max, 25);
    assert.equal(ok.steps[1].capture, "overdue reached");
    assert.equal(ok.steps[2].strategy, "best");
    assert.deepEqual(capturedLabels(ok.steps[2]), ["Crew", "Crew contact", "Crew phone", "Crew rating", "Crew ETA", "Crew work order"]);
    assert.deepEqual(capturedLabels(ok.steps[0]), ["Overdue", "Overdue count"]);
  }));

test("the AI studio without the AI: findings and scores, what a change touched, and a rehearsal that contacts nobody", () =>
  inEdition("telecom", async () => {
    const { scenario } = checkScenario(templatesFor("telecom").find((t) => t.key === "dispatch").scenario, "SC-000003");
    const review = await reviewScenario(scenario, { ai: false });
    assert.ok(review.findings.some((f) => f.title === "Spend without an approval"));
    assert.ok(!review.findings.some((f) => f.title.startsWith("No fallback to the next vendor")), "declines and no answer go back to the vendor step");
    for (const v of [review.overall, ...Object.values(review.scores)]) assert.ok(v >= 0 && v <= 100);

    const noFallback = structuredClone(scenario);
    noFallback.steps[1].outcomes = noFallback.steps[1].outcomes.map((o) => ({ ...o, next: "s3" }));
    noFallback.steps[1].noAnswer = "s3";
    assert.ok((await reviewScenario(noFallback, { ai: false })).findings.some((f) => f.title.startsWith("No fallback to the next vendor")));
    assert.deepEqual(stepDiff(scenario, noFallback), { added: [], changed: ["s2"], removed: [] });

    const sim = await simulateScenario({ ...scenario, subject: { type: "none", guestId: null } }, { ai: false });
    assert.equal(sim.trace[0].type, "vendor");
    assert.equal(sim.trace[0].data.kind, "ranking");
    assert.match(sim.trace[0].outcome, /chosen/);
    assert.equal(sim.trace.at(-1).type, "end");
    assert.doesNotMatch(sim.trace.at(-1).detail, /\{Splicing crew/, "the chosen vendor fills the summary");
    assert.equal(sim.kpis.calls, 1);
    assert.equal(sim.kpis.messages, 2);
    assert.equal(sim.kpis.writes, 1, "the work order");
    assert.equal(sim.kpis.vendors.length, 1);
    assert.ok(sim.kpis.savedMinutes > 0);
  }));

test("a vendor step's work order names the case or order the run is about, and a refused one shows on the step", () =>
  inEdition("telecom", async () => {
    const gfw = builtInVendors("telecom").find((v) => v.id === "VND-GFW");
    const keep = { rank: vendorDirectory.rank, vendor: vendorDirectory.vendor, raiseWorkOrder: vendorDirectory.raiseWorkOrder };
    const raised = [];
    let refuse = false;
    vendorDirectory.rank = async () => ({ source: "dynamics", ranked: [{ id: gfw.id, name: gfw.name, score: 86, eligible: true, blockers: [], rating: 4.5, onTimePct: 78, responseMin: 47 }] });
    vendorDirectory.vendor = (id) => (id === gfw.id ? gfw : null);
    vendorDirectory.raiseWorkOrder = async (input) => {
      raised.push(input);
      if (refuse) throw Object.assign(new Error("POST /qnbn_vendorworkorders: HTTP 403 missing privilege"), { status: 403 });
      return { id: "VWO-26-000001", status: "done", url: "https://org.example/wo", detail: "raised" };
    };
    const missions = new Map();
    const engine = {
      get: (id) => missions.get(id),
      update: async (id, fn) => (fn(missions.get(id)), missions.get(id)),
      step: (x, key, patch) => Object.assign(x.steps.find((s) => s.key === key), patch),
      permitted: async () => ({ ok: true }),
    };
    const step = { id: "s1", type: "vendor", agent: "transport", title: "Choose the splicing vendor", category: "Fibre splicing & restoration", service: "", area: "", strategy: "fastest", workOrder: true, capture: "Splicing crew", next: "s2", otherwise: "s6" };
    const mission = (id, record) => ({ id, status: "working", steps: [], data: { scenario: { name: "Dispatch", steps: [step] }, record, visits: [], log: [] } });
    try {
      missions.set("WF-CASE01", mission("WF-CASE01", { source: "cases", id: "TT-26-30029", name: "TT-26-30029 · Fibre cut", recipient: "client:ACC-QE", values: {} }));
      assert.equal(await runVendorForTests(engine, "WF-CASE01", step), "s2");
      assert.deepEqual([raised[0].ticket, raised[0].order, raised[0].client], ["TT-26-30029", null, "ACC-QE"]);
      assert.equal(raised[0].title, "Gulf FiberWorks · Fibre splicing & restoration · TT-26-30029");
      assert.match(missions.get("WF-CASE01").steps[0].detail, /work order VWO-26-000001/);

      missions.set("WF-ORDR01", mission("WF-ORDR01", { source: "orders", id: "SO-26-4100", name: "SO-26-4100", recipient: "client:ACC-QE", values: {} }));
      await runVendorForTests(engine, "WF-ORDR01", step);
      assert.deepEqual([raised[1].ticket, raised[1].order], [null, "SO-26-4100"]);

      refuse = true;
      missions.set("WF-FAIL01", mission("WF-FAIL01", { source: "cases", id: "TT-26-30030", name: "TT-26-30030", recipient: "client:ACC-GN", values: {} }));
      assert.equal(await runVendorForTests(engine, "WF-FAIL01", step), "s2", "the vendor is still called: a person sees the work order is missing");
      const failed = missions.get("WF-FAIL01").steps[0];
      assert.equal(failed.status, "done");
      assert.match(failed.detail, /the work order could not be raised in Dynamics 365 \(POST \/qnbn_vendorworkorders: HTTP 403 missing privilege\)/);
    } finally {
      Object.assign(vendorDirectory, keep);
    }
  }));
