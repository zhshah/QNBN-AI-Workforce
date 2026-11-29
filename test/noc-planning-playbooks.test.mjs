// Network planning's AI workforce playbooks (server/noc/planning-playbooks.js): each action a planning page hands to the
// agents (prepare a cable's upgrade, offer or build a circuit's diverse route, turn an area's demand into orders, run a
// batch programme, deliver a blocked or late order, offer GBI's spare capacity) builds a scenario from the live records
// that the Designer's own validation accepts, with the right agents, people, partners' agents and clients; plus the
// planning_work view and the context the connection designer's delivery mission is tagged with. No mission is started
// (the mission engine writes data/workflows.json); nothing reaches Azure, the AI model, A2A or email; state files go to a
// scratch folder next to this file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
const SCRATCH = path.join(import.meta.dirname, `.noc-planning-playbooks-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
process.env.NOC_DATA_DIR = SCRATCH;
process.env.QNBN_FILE = path.join(SCRATCH, "qnbn.json");
process.env.FORESIGHT_FILE = path.join(SCRATCH, "foresight.json");
const cleanUp = () => fs.rmSync(SCRATCH, { recursive: true, force: true });
process.on("exit", cleanUp);
after(cleanUp);

const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { checkScenario } = await import("../server/designer.js");
const { agentMesh } = await import("../server/agent-mesh.js");
const { CLIENTS, PRODUCTS } = await import("../server/qnbn-data.js");
const { qnbn } = await import("../server/qnbn.js");
const P = await import("../server/noc/planning-playbooks.js");
const { planningWork, views } = await import("../server/noc/planning-views.js");
const Cap = await import("../server/noc/capacity.js");
const Res = await import("../server/noc/resilience.js");
const Ro = await import("../server/noc/rollout.js");
const Pg = await import("../server/noc/programmes.js");
const { orderJourney } = await import("../server/noc/order-journey.js");
const Gbi = await import("../server/noc/international.js");
await qnbn.load();

// The edition's specialists and people, as the telecom pack installs them (v2.test.mjs does the same).
for (const sp of TELECOM.specialists) AGENTS[sp.ref] ??= { key: sp.ref, name: sp.name, title: sp.title, custom: true };
for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { key: c.key, name: c.name, role: c.role };
after(() => {
  for (const sp of TELECOM.specialists) if (AGENTS[sp.ref]?.custom && !AGENTS[sp.ref].voice) delete AGENTS[sp.ref];
});

const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
const IDS = ["planning.upgrade", "planning.offer-fix", "planning.build-fix", "planning.demand", "planning.batch", "planning.deliver", "planning.offer-capacity"];
const TEXT = ["title", "detail", "message", "subject", "summary", "question"];

/** Builds a playbook's scenario and checks it as the Designer does: valid, every step reached, nothing cut short. */
async function built(id, args) {
  const s = await P.playbooks[id].build(args, {});
  const { scenario, warnings } = checkScenario(s, "SC-000000");
  assert.deepEqual(warnings, [], `${id} ${JSON.stringify(args)}: ${warnings.join("; ")}`);
  assert.equal(scenario.steps.length, s.steps.length);
  s.steps.forEach((step, i) => {
    for (const k of TEXT) if (typeof step[k] === "string") assert.equal(scenario.steps[i][k], step[k], `${id} ${JSON.stringify(args)} step ${step.id}: its ${k} is not cut short`);
  });
  for (const step of scenario.steps) {
    if (step.to) assert.ok(CONTACTS[step.to], `${id}: ${step.to} is a contact`);
    if (step.type === "partner") assert.ok(agentMesh.known(step.partner), `${id}: ${step.partner} is a partner agent`);
  }
  assert.ok(scenario.steps.some((x) => x.type === "end" && x.status === "completed"), `${id}: it ends completed`);
  return { raw: s, scenario };
}
const of = (s, type) => s.steps.filter((x) => x.type === type);
const record = (s) => s.steps.find((x) => x.type === "d365record" || (x.type === "d365" && /^(Sales opportunity|Work order):/.test(x.title)));

test("the planning playbooks: seven, each with its words, the planning area, its agents, its context, its value and its build", () => {
  assert.deepEqual(Object.keys(P.playbooks).sort(), [...IDS].sort());
  for (const id of IDS) {
    const p = P.playbooks[id];
    assert.ok(p.label && p.describe.length > 40, id);
    assert.equal(p.area, "planning", id);
    assert.ok(Array.isArray(p.agents) && p.agents.length >= 2, id);
    for (const a of p.agents) assert.ok(AGENTS[a], `${id}: ${a} is an agent or a specialist's ref`);
    assert.equal(typeof p.context, "function");
    assert.equal(typeof p.build, "function");
    assert.equal(typeof p.value, "function");
  }
  assert.deepEqual(IDS.map((id) => P.playbooks[id].label), ["Prepare the upgrade", "Offer the fix", "Build it", "Turn demand into orders", "Run the batch with the agents", "Let the agents deliver it", "Offer spare capacity"]);
});

test("Prepare the upgrade: Amira's business case, Reem's design, the CTO's approval of the capex, Ziad's purchase order and Gulf FiberWorks over A2A, Lina's emails to the clients waiting, and a work order", async () => {
  const hot = Cap.capacityOverview().hot;
  assert.ok(hot.length >= 3, `${hot.length} hot cables`);
  for (const c of hot) {
    const f = P.upgradeFacts(c.id);
    const { raw, scenario } = await built("planning.upgrade", { segment: c.id });
    assert.equal(scenario.leadAgent, "finance");
    assert.match(raw.steps[0].title, /business case/);
    assert.equal(raw.steps[0].agent, "finance");
    assert.match(raw.steps[0].detail, new RegExp(`Capex QAR ${Math.round(f.option.capex.totalQar).toLocaleString("en-US")}`));
    assert.equal(raw.steps[1].agent, "frontoffice");
    const ok = of(scenario, "approval")[0];
    assert.equal(ok.amount, Math.round(f.option.capex.totalQar), "the CTO approves the capex");
    assert.ok(ok.signOff);
    assert.match(ok.title, /^Approve the upgrade of .+: the CTO's sign-off$/);
    assert.equal(scenario.steps.find((x) => x.id === ok.otherwise).status, "needs_attention");
    const ziad = scenario.steps.filter((x) => x.agent === "ziad");
    assert.ok(ziad.some((x) => x.type === "task" && /purchase order PO-\d{2}-\d{4}/.test(x.title)));
    assert.ok(ziad.some((x) => x.type === "partner" && x.partner === "gulf-fiberworks"));
    const told = of(scenario, "email");
    assert.ok(told.every((x) => x.agent === "lina"));
    const waiting = new Set([...f.clients, ...f.operators].map((x) => CLIENT[x.id]?.contact).filter(Boolean));
    for (const e of told) assert.ok(waiting.has(e.to), `${c.id}: ${e.to} has an order or a plan on the cable`);
    if (waiting.size) assert.ok(told.length >= 1, `${c.id}: the clients waiting are told`);
    assert.ok(record(scenario), `${c.id}: a work order goes into Dynamics 365`);
  }
});

test("Offer the fix and Build it: the account manager's review, the proposal to the client at the tariff, the opportunity; the survey, Ashghal's permit, the contractor, the OTDR acceptance and the work order", async () => {
  const fixable = Res.resilienceOverview().circuits.filter((c) => c.fix?.capexQar).slice(0, 8);
  assert.ok(fixable.length >= 4);
  for (const c of fixable) {
    const f = P.fixFacts(c.id);
    const offer = (await built("planning.offer-fix", { circuit: c.id })).scenario;
    assert.equal(offer.leadAgent, "lina");
    assert.equal(offer.steps[0].agent, "aya");
    const noor = of(offer, "human")[0];
    assert.equal(noor.to, "c_account_manager", "the key account manager reviews it");
    const mail = of(offer, "email")[0] ?? of(offer, "human")[1];
    assert.ok(mail, `${c.id}: the client is told`);
    if (mail.type === "email") {
      assert.equal(mail.to, f.contact);
      assert.match(mail.message, new RegExp(`QAR ${Math.round(f.price.mrc).toLocaleString("en-US")} a month`));
      assert.match(mail.message, /Ready in/);
      assert.match(mail.message, /tariff R-02/);
    }
    const opp = record(offer);
    assert.ok(opp, `${c.id}: an opportunity`);
    if (opp.type === "d365record") assert.equal(opp.table, "opportunity");
    const build = (await built("planning.build-fix", { circuit: c.id })).scenario;
    assert.equal(build.leadAgent, "frontoffice");
    assert.match(build.steps[0].title, /^Survey/);
    const permits = of(build, "partner").filter((x) => x.partner === "ashghal-permits");
    assert.equal(permits.length, f.build ? 1 : 0, `${c.id}: Ashghal's permit only for new build`);
    if (f.build) assert.equal(permits[0].agent, "basel");
    assert.ok(of(build, "partner").some((x) => x.partner === "gulf-fiberworks" && x.agent === "ziad"));
    const spend = of(build, "approval")[0];
    assert.equal(spend.amount, Math.round(f.option.capex.totalQar));
    assert.equal(spend.signOff, f.option.capex.totalQar > 25_000, "above Ziad's QAR 25,000 a person signs off");
    const witness = of(build, "human").find((x) => x.to === "c_duty_engineer");
    assert.ok(witness && /OTDR/.test(witness.title));
    assert.equal(build.steps.find((x) => x.id === witness.otherwise).status, "needs_attention");
  }
  await assert.rejects(P.playbooks["planning.offer-fix"].build({ circuit: "NO-SUCH-01" }), (e) => e.status === 404);
  const clean = Res.resilienceOverview().circuits.find((c) => c.severity === 0);
  if (clean) await assert.rejects(P.playbooks["planning.build-fix"].build({ circuit: clean.id }), (e) => e.status === 409);
});

test("Turn demand into orders: Lina qualifies each area's demand, offers the operators fibre for their towers over A2A, Karim books the surveys, the account manager meets the developer and the opportunities go into Dynamics 365", async () => {
  for (const m of Ro.MUNICIPALITIES) {
    const f = P.demandFacts(m.id);
    const { scenario } = await built("planning.demand", { area: m.id });
    assert.equal(scenario.leadAgent, "lina");
    assert.match(scenario.steps[0].title, new RegExp(`Qualify the demand in ${m.name}`));
    const ops = of(scenario, "partner").filter((x) => ["ooredoo-noc", "vodafone-noc"].includes(x.partner));
    assert.equal(ops.length, f.operators.length, `${m.name}: every operator with towers on microwave`);
    assert.ok(of(scenario, "partner").some((x) => x.partner === "gulf-fiberworks" && x.agent === "transport"), `${m.name}: Karim books the surveys`);
    const opps = scenario.steps.filter((x) => (x.type === "d365record" && x.table === "opportunity") || (x.type === "d365" && /^Sales opportunity/.test(x.title)));
    assert.equal(opps.length, f.operators.length + (f.devs.length ? 1 : 0), `${m.name}: an opportunity per operator and the development`);
    // A tower shared by both operators is offered to each, and its backhaul is counted once across their opportunities.
    const mbh = opps.filter((x) => x.type === "d365record" && x.fields.product === "MBH");
    if (mbh.length === f.operators.length && f.operators.length) {
      const siteYear = PRODUCTS.MBH.mrc.first[0] * 12 + PRODUCTS.MBH.nrc;
      assert.ok(Math.abs(mbh.reduce((s, x) => s + Number(x.fields.value), 0) - f.microwave.length * siteYear) <= 2, `${m.name}: every tower on microwave counted once`);
    }
    for (const o of f.operators) assert.equal(o.towers.length, o.own.length + o.shared.length);
    if (f.devs.length) assert.ok(of(scenario, "human").some((x) => x.to === "c_account_manager" && /developer/.test(x.title)));
  }
  const byName = P.playbooks["planning.demand"].context({ area: "Al Daayen" });
  assert.deepEqual([byName.kind, byName.id, byName.service], ["rollout", "daayen", "ftth"]);
  await assert.rejects(P.playbooks["planning.demand"].build({ area: "Atlantis" }), (e) => e.status === 404);
});

test("Run the batch with the agents: the sites left in waves, the operator's NOC over A2A, Ashghal's permits for the civil wave, Gulf FiberWorks' crews, the witness and the client's update", async () => {
  P.setEngineForTests("parallel", null);
  const parallel = await P.engineHas("parallel");
  for (const p of Pg.programmes().programmes) {
    let f;
    try {
      f = P.batchFacts(p.id);
    } catch (error) {
      assert.equal(error.status, 409);
      continue;
    }
    const { scenario } = await built("planning.batch", { programme: p.id });
    assert.equal(scenario.leadAgent, "frontoffice");
    assert.equal(f.waves.reduce((s, w) => s + w.sites.length, 0), f.left.length, `${p.id}: every site left is in a wave`);
    const civil = f.waves.some((w) => w.kind === "civil");
    assert.equal(of(scenario, "partner").some((x) => x.partner === "ashghal-permits" && x.agent === "basel"), civil, `${p.id}: Basel and Ashghal for the civil works`);
    assert.ok(of(scenario, "partner").some((x) => x.partner === "gulf-fiberworks" && x.agent === "transport"));
    if (f.partner) assert.ok(of(scenario, "partner").some((x) => x.partner === f.partner));
    const fork = of(scenario, "parallel")[0];
    if (parallel && f.waves.length > 1) {
      assert.ok(fork, `${p.id}: the waves run side by side`);
      assert.equal(fork.branches.length, f.waves.length);
      assert.equal(scenario.steps.filter((x) => x.next === "join").length, f.waves.length, "each branch ends at the join");
    } else assert.equal(fork, undefined);
    assert.ok(of(scenario, "human").some((x) => x.to === "c_duty_engineer"));
    assert.ok(of(scenario, "email").some((x) => x.to === f.contact) || of(scenario, "human").some((x) => x.to === "c_account_manager"), `${p.id}: the client is updated`);
  }
  await assert.rejects(P.playbooks["planning.batch"].build({ programme: "PG-NONE" }), (e) => e.status === 404);
});

test("Let the agents deliver it: Reem chases whoever blocks the order (a partner over A2A, a person's task, the client), the SLA risk goes to Amira and the client gets an honest update", async () => {
  const orders = orderJourney.board().orders.filter((o) => o.risk !== "on_track").slice(0, 40);
  assert.ok(orders.length >= 10);
  let partners = 0;
  let late = 0;
  for (const o of orders) {
    const f = P.deliverFacts(o.id);
    const { scenario } = await built("planning.deliver", { order: o.id });
    assert.equal(scenario.leadAgent, "frontoffice");
    for (const { plan } of f.chases) {
      if (plan.channel === "a2a" && plan.partner) {
        partners++;
        assert.ok(of(scenario, "partner").some((x) => x.partner === plan.partner), `${o.id}: ${plan.to} is chased over A2A`);
      }
    }
    const amira = scenario.steps.filter((x) => x.agent === "finance");
    assert.ok(amira.length >= 1, `${o.id}: Amira has the SLA risk`);
    if (f.late && f.freeDays) {
      late++;
      const ok = of(scenario, "approval")[0];
      assert.equal(ok.op, "fee.waive");
      assert.equal(ok.amount, Math.round(f.freeDaysQar));
    }
    const update = of(scenario, "email").find((x) => /honest update/.test(x.subject)) ?? of(scenario, "human").find((x) => /honest update/.test(x.title));
    assert.ok(update, `${o.id}: the client gets an honest update`);
    if (update.type === "email") assert.match(update.message, /honest forecast/);
  }
  assert.ok(partners >= 1, "some blockers are partners chased over A2A");
  assert.ok(late >= 1, "some late orders owe free days, which a person approves");
  const done = qnbn.orders({ status: "completed", limit: 1 }).items[0];
  if (done) await assert.rejects(P.playbooks["planning.deliver"].build({ order: done.id }), (e) => e.status === 409);
});

test("Offer spare capacity: GBI's spare wavelengths at the carrier rate, GBI's NOC confirms, Ooredoo and Vodafone over A2A, the customers on the route by email, Amira checks the quotes", async () => {
  const sold = Gbi.INTERNATIONAL.SEGMENTS.filter((s) => s.rateQar > 0);
  let offered = 0;
  for (const seg of sold) {
    let f;
    try {
      f = P.capacityFacts(seg.id);
    } catch (error) {
      assert.equal(error.status, 409, `${seg.id}: ${error.message}`);
      continue;
    }
    offered++;
    assert.ok(f.waves >= 1 && f.segment.spareGbps - f.waves * f.unit >= f.keep, `${seg.id}: restoration headroom kept`);
    assert.equal(f.monthly, seg.rateQar * f.unit);
    const { scenario } = await built("planning.offer-capacity", { segment: seg.id });
    assert.ok(of(scenario, "human").some((x) => x.to === "c_gbi_noc"));
    assert.deepEqual(of(scenario, "partner").map((x) => x.partner).sort(), ["ooredoo-noc", "vodafone-noc"]);
    for (const e of of(scenario, "email")) assert.ok(f.buyers.some((b) => b.contact === e.to));
    assert.ok(scenario.steps.some((x) => x.agent === "finance" && /rate card/.test(x.title)));
  }
  assert.ok(offered >= 5);
  await assert.rejects(P.playbooks["planning.offer-capacity"].build({ segment: "QB" }), (e) => e.status === 409);
  await assert.rejects(P.playbooks["planning.offer-capacity"].build({ segment: "S99" }), (e) => e.status === 404);
  // What the International page offers: every segment with capacity to sell, the biggest first, and why the others are held.
  const { routes } = await import("../server/noc/international-routes.js");
  const route = routes.find((x) => x.method === "GET" && x.path === "/api/noc/international/offers");
  assert.ok(route?.label);
  const out = await route.handler({}, {});
  assert.equal(out.offers.length, offered);
  assert.ok(out.held.some((h) => h.id === "QB" && /not sold/.test(h.reason)));
  for (const o of out.offers) {
    assert.equal(o.monthlyQar, o.ratePerGbpsQar * o.unit, o.id);
    assert.equal(o.offer, `${o.waves} × ${o.unit}G`);
    assert.ok(o.spareGbps - o.waves * o.unit >= o.keepGbps, `${o.id}: the restoration headroom is kept`);
  }
  assert.deepEqual(out.offers.map((o) => o.firstYearQar), out.offers.map((o) => o.firstYearQar).sort((a, b) => b - a));
});

test("each playbook's context names the work it is about, its service line and its value", () => {
  const cable = Cap.capacityOverview().hot[0].id;
  const circuit = Res.resilienceOverview().circuits.find((c) => c.fix?.capexQar).id;
  const order = orderJourney.board().orders.find((o) => o.risk === "late").id;
  const prog = Pg.programmes().programmes[0].id;
  const cases = [
    ["planning.upgrade", { segment: cable }, "capacity", cable],
    ["planning.offer-fix", { circuit }, "resilience-offer", circuit],
    ["planning.build-fix", { circuit }, "resilience-build", circuit],
    ["planning.demand", { area: "wakrah" }, "rollout", "wakrah"],
    ["planning.batch", { programme: prog }, "programme", prog],
    ["planning.deliver", { order }, "order", order],
    ["planning.offer-capacity", { segment: "S2" }, "gbi-capacity", "S2"],
  ];
  for (const [id, args, kind, key] of cases) {
    const c = P.playbooks[id].context(args);
    assert.equal(c.kind, kind, id);
    assert.equal(c.id, key, id);
    assert.ok(c.label.length > 8, id);
    if (c.service) assert.ok(["ugn", "operators", "enterprise", "private", "colocation", "ftth", "international"].includes(c.service), `${id}: ${c.service}`);
    const v = P.playbooks[id].value(args);
    assert.ok(v && Object.values(v).every((x) => Number.isFinite(x) && x >= 0), id);
  }
  assert.equal(P.playbooks["planning.offer-capacity"].context({ segment: "S2" }).service, "international");
  assert.equal(P.playbooks["planning.upgrade"].context({ segment: "NOPE" }).label, "Upgrade of NOPE");
  assert.equal(P.playbooks["planning.upgrade"].value({ segment: "NOPE" }), null);
  assert.ok(P.playbooks["planning.upgrade"].value({ segment: cable }).revenueProtectedQar > 0);
});

test("the Designer's new steps are used only when its engine runs them: a Dynamics 365 record or a task on the case, waves side by side or one after the other", async () => {
  const cable = Cap.capacityOverview().hot[0].id;
  try {
    P.setEngineForTests("d365record", false);
    P.setEngineForTests("parallel", false);
    const up = (await built("planning.upgrade", { segment: cable })).scenario;
    assert.equal(of(up, "d365record").length, 0);
    assert.match(of(up, "d365").at(-1).title, /^Work order: Relieve/);
    const batch = (await built("planning.batch", { programme: "PG-OOR-5G-DENS" })).scenario;
    assert.equal(of(batch, "parallel").length, 0);
    P.setEngineForTests("d365record", null);
    P.setEngineForTests("parallel", null);
    if (await P.engineHas("d365record")) {
      const s = (await built("planning.upgrade", { segment: cable })).scenario;
      const w = of(s, "d365record")[0];
      assert.equal(w.table, "workorder");
      assert.equal(w.fields.vendor, "Gulf FiberWorks");
      assert.equal(w.fields.site, cable);
    }
    if (await P.engineHas("parallel")) assert.equal(of((await built("planning.batch", { programme: "PG-OOR-5G-DENS" })).scenario, "parallel").length, 1);
  } finally {
    P.setEngineForTests("d365record", null);
    P.setEngineForTests("parallel", null);
  }
});

test("the steps' plumbing: numbered and linked, a person's task carries on when it can't be done, and long words are cut at a sentence", () => {
  const steps = P.numbered([{ type: "task", title: "A" }, null, { type: "human", title: "B", to: "c_x" }, { type: "approval", title: "C", otherwise: "@no" }, { type: "end", summary: "Done" }, { type: "end", summary: "No", name: "no" }]);
  assert.deepEqual(steps.map((s) => s.id), ["s1", "s2", "s3", "s4", "s5"]);
  assert.deepEqual([steps[0].next, steps[1].next, steps[1].otherwise, steps[2].next, steps[2].otherwise], ["s2", "s3", "s3", "s4", "s5"]);
  assert.equal(steps[3].next, undefined);
  assert.ok(steps.every((s) => !("name" in s)));
  const long = "One sentence that says a little. Another sentence that goes on and on about the cable and the duct and the closures.";
  assert.equal(P.fit(long, 45), "One sentence that says a little.");
  assert.equal(P.fit(long, 60), "One sentence that says a little. Another sentence that…", "a short first sentence: cut at a word instead");
  assert.ok(P.fit("word ".repeat(40), 50).length <= 50);
});

test("the connection designer's delivery mission is tagged with its order, and planning_work reads the agents' planning missions for Ask", async () => {
  const ctx = P.deliveryContext({ client: { id: "ACC-OOREDOO", short: "Ooredoo" }, product: "P2P-2" }, { id: "SO-26-9001", client: "ACC-OOREDOO" });
  assert.deepEqual([ctx.kind, ctx.id, ctx.playbook, ctx.area, ctx.service], ["order", "SO-26-9001", "connection.delivery", "planning", "operators"]);
  assert.match(ctx.label, /Delivery of SO-26-9001 \(Ooredoo\)/);
  const card = (id, kind, key, status, waiting = []) => ({ id, title: `Mission ${id}`, status, statusText: status, context: { kind, id: key, label: `${kind} ${key}`, playbook: "planning.x" }, lead: { name: "Reem" }, current: null, progress: { done: 1, total: 4 }, waiting, cast: { agents: [{ name: "Reem" }], people: [{ name: "Noor Al-Jaber" }], partners: [{ org: "Gulf FiberWorks" }], customers: [{ org: "Ooredoo" }] }, value: status === "completed" ? { revenueProtectedQar: 1000, revenueRecoveredQar: 0, creditsAvoidedQar: 500, daysSaved: 0, hoursReturned: 2 } : null, startedAt: "2026-11-23T10:00:00.000Z" });
  const cards = [card("WF-1", "capacity", "LUS-WB-02", "awaiting_approval", [{ kind: "approval", who: "A designated approver", title: "Amira asks to approve the upgrade of LUS-WB-02", actions: { approve: "approve", decline: "reject" } }]), card("WF-2", "order", "SO-26-4224", "completed"), card("WF-3", "order", "SO-26-4225", "working", [{ kind: "partner", who: "Ashghal", title: "Road-opening permit for SO-26-4225", actions: null }])];
  const all = planningWork(cards);
  assert.equal(all.totals.missions, 3);
  assert.equal(all.totals.decisionsWaiting, 1, "a partner's answer is awaited, not a decision");
  assert.equal(all.totals.awaitingPartnersOrClients, 1);
  assert.equal(all.totals.completed, 1);
  assert.equal(all.totals.valueDeliveredQar, 1500);
  assert.equal(all.decisions[0].what, "Amira asks to approve the upgrade of LUS-WB-02");
  assert.equal(planningWork(cards, { id: "lus-wb-02" }).missions.length, 1);
  assert.deepEqual(planningWork(cards, { status: "waiting" }).missions.map((m) => m.mission), ["WF-1", "WF-3"]);
  assert.equal(planningWork(cards, { status: "running" }).missions.length, 2);
  assert.deepEqual(planningWork(cards, { search: "ooredoo" }).missions.map((m) => m.mission), ["WF-1", "WF-2", "WF-3"]);
  const cites = [];
  const out = await views.planning_work.run({}, { cite: (r) => (cites.push(r), `[${cites.length}]`) });
  assert.ok(out.output?.ref || out.error, "the view answers (no missions in this test run)");
  if (out.output) assert.equal(out.output.totals.missions, 0);
});
