// QNBN's own processes, customized in Admin › Processes (server/qnbn-data.js, server/noc/order-journey.js, capacity.js,
// rollout.js and resilience.js): the published rules until a Global Administrator saves, a public holiday in the
// working-day arithmetic, the service levels, the order journey's stages and gates, the capacity thresholds, the
// rollout targets and the audit's failure rates, each checked across its fields, the live caches following a save, and
// the texts that quote the rules (the board pack, the shift handover, the service lines, the AI's capacity view and the
// planning summary). Every file is a temporary one; nothing reaches Azure or the AI model.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
const SCRATCH = path.join(import.meta.dirname, `.process-settings-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
Object.assign(process.env, { NOC_DATA_DIR: SCRATCH, QNBN_FILE: path.join(SCRATCH, "qnbn.json"), SETTINGS_FILE: path.join(SCRATCH, "settings.json") });
const cleanUp = () => fs.rmSync(SCRATCH, { recursive: true, force: true });
process.on("exit", cleanUp);
after(cleanUp);

const { settings } = await import("../server/settings.js");
const D = await import("../server/qnbn-data.js");
const { NETWORK } = await import("../server/network-twin.js");
const { qnbn } = await import("../server/qnbn.js");
const J = await import("../server/noc/order-journey.js");
const Cap = await import("../server/noc/capacity.js");
const Ro = await import("../server/noc/rollout.js");
const Res = await import("../server/noc/resilience.js");
const BP = await import("../server/noc/board-pack.js");
const HO = await import("../server/noc/handover.js");
const { SERVICE_LINES } = await import("../server/noc/services.js");
const { views: capacityViews } = await import("../server/noc/capacity-views.js");
const { planningSummary } = await import("../server/noc/planning-routes.js");
await settings.load();
await qnbn.load();

const { DAY, H } = D;
const SUN = D.dohaMidnight("2026-11-01") + 8 * H; // Sunday 1 November 2026, 08:00 in Doha
const THU = D.dohaMidnight("2026-11-05") + 20 * H; // Thursday 5 November, 20:00
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);
const save = (id, values) => settings.save(id, values, { name: "Test administrator" });
const refused = (id, values, pattern) => assert.rejects(save(id, values), (e) => e.status === 400 && pattern.test(e.message));
const resetting = (t, id) => t.after(() => settings.reset(id));
const newOrder = () => qnbn.createOrder({ client: "ACC-MOI", product: "P2P-2", from: "CO-WB", to: "CO-MS", by: "Test" });
/** A ready-for-service order West Bay CO → Msheireb CO at the survey, ordered on a Sunday. */
const order = (over = {}) => ({
  id: "SO-26-9101",
  title: "MoI: 1 × End to End Point to Point, West Bay CO ↔ Msheireb CO",
  client: "ACC-MOI",
  product: "P2P-2",
  connections: 1,
  aEnd: "CO-WB",
  bEnd: "CO-MS",
  status: "open",
  stage: "Survey",
  rfsBuilding: true,
  atRisk: false,
  orderedAt: SUN,
  committedAt: D.addWorkingDays(SUN, 10),
  mrc: 8500,
  stages: [
    { stage: "Received", at: SUN },
    { stage: "Feasibility", at: SUN + 2 * H },
    { stage: "Quoted", at: SUN + 4 * H },
    { stage: "Approved", at: D.addWorkingDays(SUN, 1) },
    { stage: "Survey", at: D.addWorkingDays(SUN, 2) },
  ],
  ...over,
});
/** Every cable empty but one 288-fibre cable with 240 fibres lit (83% committed), none growing. */
const HOT = NETWORK.segments.find((s) => s.fibres === 288);
const fixtureModel = () => Cap.capacityModel({ now: Date.UTC(2026, 2, 1, 6), segments: NETWORK.segments.map((s) => ({ id: s.id, lit: s.id === HOT.id ? 240 : 0, status: "ok", faultKm: null })), demand: [], services: [] }, { plans: [] });
const hotCable = () => fixtureModel().cables.find((c) => c.id === HOT.id);

test("with nothing saved, every process works out as published", () => {
  assert.equal(D.addWorkingDays(SUN, 10), SUN + 14 * DAY, "R5: ten working days, Sunday to Thursday");
  assert.equal(D.addWorkingHours(THU, 24), D.dohaMidnight("2026-11-08") + 20 * H, "R6: Friday and Saturday do not count");
  assert.deepEqual([D.serviceCredit(10_000, 3), D.supplyCompensationDays(7)], [{ share: 0.1, amount: 1_000 }, 30]);
  assert.equal(D.frtDue(THU, "Enhanced"), THU + 12 * H, "a sub-frame agreement counts calendar hours");
  const q = qnbn.qos();
  assert.equal(q.r5.rule, "Connections to a ready-for-service building supplied within 10 working days (95%) and within a further 5 (99%)");
  assert.equal(q.r6.rule, "Faults repaired in under 24 working hours (90%) and 48 working hours (99%)");
  assert.deepEqual([q.r5.target, q.r5.target2, q.r6.target, q.r6.target2], [0.95, 0.99, 0.9, 0.99]);
  assert.equal(`${D.r5Rule()}; late supply earns ${D.lateSupplyRange()} free days.`, "R5: 95% of orders within 10 working days of a valid order to a ready-for-service building (Sunday to Thursday); late supply earns 5 to 30 free days.");
  const j = J.journeyOf(order(), { now: D.addWorkingDays(SUN, 2) + 4 * H });
  assert.deepEqual(j.gates.map((g) => [g.label, g.owner.name]).slice(5, 7), [["Splicing", "Gulf FiberWorks"], ["OTDR acceptance", "Khalid Al-Marri"]]);
  assert.equal(j.clock.label, "R5 · 10 working days");
  assert.deepEqual([hotCable().hot, hotCable().severity, Cap.heldFor(288)], [true, "medium", 12]);
  assert.deepEqual([Ro.TARGETS.urban, Ro.TARGETS.rural, Ro.TARGETS.takeup, Ro.TARGETS.by], [0.95, 0.85, 0.7, "end of 2027"]);
  const m = Res.failureModel({ incidents: [] });
  assert.deepEqual([m.cutsPer100KmYear, m.mttrHours, m.days], [1.6, 8, 90]);
});

test("a public holiday moves an R5 due date and a repair clock; the generated history keeps the published calendar", async (t) => {
  resetting(t, "process.calendar");
  const now = Date.now();
  const holiday = D.addWorkingDays(now, 1);
  const midnight = D.dohaMidnight(D.dohaDay(holiday));
  const published = D.addWorkingDays(now, 10);
  const oneLater = D.addWorkingDays(now, 11);
  await save("process.calendar", { holidays: [{ date: D.dohaDay(holiday), days: 1, name: "Test holiday" }] });
  assert.equal(D.isWorkingDay(holiday), false);
  assert.equal(D.addWorkingDays(now, 10), oneLater, "R5's ten working days skip the holiday");
  assert.equal(D.workingHoursBetween(midnight, midnight + DAY), 0, "nor does the holiday count for a repair in working hours");
  assert.equal(D.onDefaultRules(() => D.addWorkingDays(now, 10)), published, "the history is generated on the published calendar");
  const o = await newOrder();
  assert.equal(o.rfsBuilding, true);
  assert.equal(D.dohaDay(Date.parse(o.committedAt)), D.dohaDay(oneLater), "a new order's committed date moves with it");

  await save("process.calendar", { workingDays: ["mon", "tue", "wed", "thu", "fri"], holidays: [] });
  assert.deepEqual([D.isWorkingDay(SUN), D.isWorkingDay(SUN + 5 * DAY)], [false, true]);
  assert.equal(D.workingWeek(), "Monday to Friday");
  assert.match(D.r5Rule(), /\(Monday to Friday\)$/);
  await refused("process.calendar", { workingDays: [] }, /Working days: keep at least one/);
  await refused("process.calendar", { holidays: [{ date: "2026-02-30", days: 1, name: "No such day" }] }, /Public holidays row 1: a date that exists/);
});

test("the service levels: R5 and R6, the repair time by profile and the credits follow what is saved, checked across fields", async (t) => {
  resetting(t, "process.sla");
  await save("process.sla", { r5Days: 12, r5Days2: 17, r5Target: 97 });
  assert.deepEqual([D.SLA.supplyWorkingDays, D.SLA.supplyTarget, D.SLA.supplyWorkingDays2], [12, 0.97, 17]);
  assert.match(qnbn.qos().r5.rule, /within 12 working days \(97%\) and within a further 5 \(99%\)$/);
  assert.equal(J.supplyClock(order({ committedAt: D.addWorkingDays(SUN, 12) }), SUN + 7 * DAY).label, "R5 · 12 working days");
  assert.equal((await newOrder()).targetDays, 12, "a new order is committed for R5's supply time");

  const profiles = [
    { profile: "Standard", label: "Standard (licence SLA)", hours: 24, clock: "working" },
    { profile: "Enhanced", label: "Enhanced (premium)", hours: 8, clock: "working" },
    { profile: "Critical", label: "Critical (UGN, health and security)", hours: 6, clock: "calendar" },
  ];
  await save("process.sla", { profiles, credits: [{ upToHours: 1, sharePct: 10 }, { upToHours: 4, sharePct: 15 }], creditBeyondPct: 25 });
  assert.equal(D.frtDue(THU, "Enhanced"), D.dohaMidnight("2026-11-08") + 4 * H, "eight working hours from Thursday 20:00: Sunday 04:00");
  assert.equal(D.SLA_PROFILES.Enhanced.label, "Enhanced (premium)");
  assert.deepEqual([D.serviceCredit(10_000, 3), D.serviceCredit(10_000, 9)], [{ share: 0.15, amount: 1_500 }, { share: 0.25, amount: 2_500 }]);
  assert.deepEqual(D.creditBands(), { shares: "10, 15 or 25%", hours: "1, 4 or more" });

  await refused("process.sla", { r5Days2: 12 }, /R5 second threshold: more working days than the R5 supply time \(12\)/);
  await refused("process.sla", { r6Target2: 80 }, /R6 second target: at least the R6 target \(90%\)/);
  await refused("process.sla", { profiles: profiles.map((p) => (p.profile === "Standard" ? { ...p, clock: "calendar" } : p)) }, /Standard is the licence SLA, counted in working hours/);
  await refused("process.sla", { profiles: profiles.map((p) => (p.profile === "Critical" ? { ...p, profile: "Gold" } : p)) }, /QNBN's profiles Standard, Enhanced and Critical, each once/);
  await refused("process.sla", { credits: [{ upToHours: 2, sharePct: 10 }, { upToHours: 4, sharePct: 5 }] }, /a later repair never earns a smaller credit/);
  assert.equal(D.SLA.supplyWorkingDays, 12, "nothing of a refused save is kept");
});

test("the order journey: stage names and typical days, gate names and who has the move; the stages stay the records' own", async (t) => {
  resetting(t, "process.orders");
  const now = D.addWorkingDays(SUN, 2) + 4 * H;
  const before = J.journeyOf(order(), { now });
  const { stages, gates } = J.orderSettings.get();
  const longer = stages.map((s) => (s.stage === "Survey" ? { ...s, label: "Joint survey", readyDays: 3 } : s));
  await save("process.orders", { stages: longer, gates: gates.map((g) => (g.gate === "splicing" ? { ...g, label: "Fusion splicing", owner: "ziad" } : g)) });
  const j = J.journeyOf(order(), { now });
  const splicing = j.gates.find((g) => g.key === "splicing");
  assert.deepEqual([splicing.label, splicing.owner.name], ["Fusion splicing", "Ziad"]);
  assert.ok(Date.parse(j.predictedAt) > Date.parse(before.predictedAt), "a longer survey moves the predicted delivery");
  assert.ok(j.timeline.some((x) => x.label === "Stage: Joint survey"));
  assert.equal(J.GATES.find((g) => g.key === "splicing").label, "Fusion splicing");
  assert.equal(j.stage, "Survey", "the records keep their stage");

  await refused("process.orders", { stages: longer.map((s) => (s.stage === "Survey" ? { ...s, stage: "Site visit" } : s)) }, /Stages: the records' own 10, Received to Handover, each once/);
  await refused("process.orders", { stages: longer.map((s) => (s.stage === "Permits" ? { ...s, readyDays: 2 } : s)) }, /Permits: a building that is ready for service skips it/);
  await refused("process.orders", { gates: gates.slice(1) }, /Gates: at least 9 rows/);
});

test("capacity: a new threshold changes a cable's status and the totals; the reserve, the horizon and the costs follow", async (t) => {
  resetting(t, "process.planning");
  resetting(t, "process.planning.costs");
  const live = Cap.liveCapacity();
  await save("process.planning", { amberPct: 85 });
  assert.deepEqual([hotCable().hot, hotCable().severity, fixtureModel().totals.above80], [false, null, 0]);
  await save("process.planning", { amberPct: 70, redPct: 80 });
  assert.deepEqual([hotCable().hot, hotCable().severity, fixtureModel().totals.above90], [true, "high", 1]);
  assert.ok(hotCable().reasons.some((r) => r.includes("83% of its 288 fibres committed")));
  assert.notEqual(Cap.liveCapacity(), live, "the live model is worked out again");
  assert.equal(Cap.liveCapacity().totals.above80, Cap.liveCapacity().cables.filter((c) => c.fibres.utilisation >= 0.7).length);

  await save("process.planning", { reservePct: 10, forecastMonths: 24 });
  assert.equal(Cap.heldFor(288), 30);
  assert.equal(Cap.cableDetail(fixtureModel(), HOT.id).forecast.months.length, 25);
  await refused("process.planning", { amberPct: 90 }, /Hot from: below the urgent share \(80%\)/);
  await refused("process.planning", { highMonths: 18 }, /Urgent when it runs out within: at most the hot window \(12 months\)/);

  const duct = Cap.ductCost(HOT.points).qar;
  await save("process.planning.costs", { ductUrban: 1_080_000, ductSuburban: 730_000, ductRural: 430_000, designPct: 10 });
  assert.equal(Math.round(Cap.ductCost(HOT.points).qar), Math.round(duct * 2));
  assert.equal(Cap.withOverheads([{ label: "Works", qar: 1_000 }]).lines[1].label, "Survey, design, wayleaves and project management (10%)");
  assert.match(Cap.capacityOverview(fixtureModel()).assumptions.at(-1), /QAR 1,080,000 per km of new duct in the city, 730,000 in the suburbs and 430,000 in open country/);
});

test("rollout: a new target changes every municipality's target and gap; a later target year counts the developments handing over by then", async (t) => {
  resetting(t, "process.rollout");
  const base = Ro.rolloutModel({});
  const live = Ro.liveRollout();
  const row = (year, urbanPct) => ({ year, urbanPct, ruralPct: 85, takeupPct: 70, towersPct: 100 });
  await save("process.rollout", { targets: [row(2027, 99)] });
  const next = Ro.rolloutModel({});
  assert.ok(next.municipalities.filter((m) => m.kind === "urban").every((m) => m.target === 0.99));
  assert.ok(next.national.gapHomes > base.national.gapHomes && next.national.target > base.national.target);
  assert.equal(Ro.liveRollout().targets.urban, 0.99, "the live rollout follows at once");
  assert.notEqual(Ro.liveRollout(), live);

  await save("process.rollout", { targets: [row(2028, 95)] });
  const later = Ro.rolloutModel({});
  assert.equal(later.targets.by, "end of 2028");
  assert.equal(later.national.households2027 - later.national.households, sum(Ro.DEVELOPMENTS, (d) => d.homes), "every development hands over by the end of 2028");
  await save("process.rollout", { targets: [row(2020, 90), row(2099, 99)] });
  assert.deepEqual([Ro.TARGETS.year, Ro.TARGETS.urban], [2099, 0.99], "the next target year not yet passed");
  await refused("process.rollout", { targets: [row(2027, 95), row(2027, 99)] }, /“2027” appears twice/);
});

test("resilience: the failure rates it falls back on and the bounds it reads within follow what is saved, the live audit at once", async (t) => {
  resetting(t, "process.resilience");
  const before = Res.liveAudit();
  assert.ok(before.model.cutsPer100KmYear >= 0.8);
  await save("process.resilience", { mttrHours: 12, cutsPer100Km: 2.4 });
  const m = Res.failureModel({ incidents: [] });
  assert.deepEqual([m.mttrHours, m.cutsPer100KmYear], [12, 2.4]);
  await save("process.resilience", { cutsPer100Km: 0.3, cutsMin: 0.1, cutsMax: 0.5 });
  assert.ok(Res.liveAudit().model.cutsPer100KmYear <= 0.5, "the cached audit is worked out again");
  await refused("process.resilience", { cutsMin: 0.6 }, /Lowest cut rate: below the highest \(0.5\)/);
});

test("a changed service level reaches the texts that quote it: the board pack, the shift handover and the service lines", async (t) => {
  resetting(t, "process.sla");
  const twin = { downSegments: () => [] };
  const highlight = async () => BP.ruleNarrative(await BP.collectFacts({ modules: false, twin })).highlights[0];
  assert.match(await highlight(), /within 24 working hours and .+ within 48 \(targets 90% and 99%\)$/);
  const profiles = [
    { profile: "Standard", label: "Standard (licence SLA)", hours: 20, clock: "working" },
    { profile: "Enhanced", label: "Enhanced (sub-frame agreement)", hours: 12, clock: "calendar" },
    { profile: "Critical", label: "Critical (UGN, health and security)", hours: 4, clock: "calendar" },
  ];
  await save("process.sla", { r5Days: 12, r5Days2: 17, r6Hours: 20, r6Hours2: 40, r6Target: 92, profiles });

  const f = await BP.collectFacts({ modules: false, twin });
  const n = BP.ruleNarrative(f);
  assert.match(n.highlights[0], /within 20 working hours and .+ within 40 \(targets 92% and 99%\)$/);
  const html = BP.renderHtml(f, n, { id: "BP-2026-11-98" });
  assert.ok(html.includes("Connections to a ready-for-service building supplied within 12 working days (95%) and within a further 5 (99%). Working days are Sunday to Thursday."), "the appendix's R5 definition");
  assert.ok(html.includes("Faults repaired in under 20 working hours (92%) and 40 (99%)."), "the appendix's R6 definition");

  const quiet = { view: () => ({}), live: () => ({ sensors: {} }) };
  const notes = HO.handoverFacts({ twin: quiet, records: { qos: () => ({ r6: { value: 0.93, target: D.SLA.frtTarget, faults: 12 } }) } }).notes;
  assert.ok(notes.includes("R6 this quarter: 93.0% of faults repaired within 20 working hours (target 92%, 12 faults)."), notes.join(" | "));

  const promise = (id) => SERVICE_LINES.find((l) => l.id === id).promise;
  assert.match(promise("ugn"), /new sites in 12 working days, critical circuits repaired within 4 hours,/);
  assert.match(promise("enterprise"), /supply within 12 working days to a ready building and repairs within 20 working hours,/);
});

test("a changed hot share reaches the AI's capacity view and the planning summary", async (t) => {
  resetting(t, "process.planning");
  await save("process.planning", { amberPct: 75 });
  const cites = [];
  const out = await capacityViews.capacity.run({}, { cite: (ref) => (cites.push(ref), `[${cites.length}]`), data: (x) => x });
  assert.match(cites[0].title, /cables above 75%$/);
  assert.deepEqual(out.visuals.find((v) => v.type === "map").legend.map((l) => l.label), ["90% or more", "75-90%", "55-75%", "Under 55%"]);
  assert.match(planningSummary().headline, /cables? above 75%/);
});
