// QNBN's services delivered end to end by the AI workforce (server/noc/services-routes.js and services-playbooks.js): one
// "Run it now" story per service line, each a real mission filled with the live records that passes the Designer's
// checks and involves agents, QNBN's people, partners' agents, the client and the CRM; the Services routes' shapes; every
// line's live KPIs; and two stories run end to end as real missions. Nothing here reaches Azure, the AI model, a phone or
// an inbox: the mission engine and the agents' access requests keep their state in data/ without an override, so every
// file under data/ is redirected to a temporary folder before the app is loaded.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
for (const key of Object.keys(process.env)) if (/^D365_/.test(key)) delete process.env[key];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "noc-services-"));
const temp = (name) => path.join(scratch, name);
Object.assign(process.env, { NOC_DATA_DIR: scratch, QNBN_FILE: temp("qnbn.json"), FORESIGHT_FILE: temp("foresight.json"), HUMAN_LOOP_FILE: temp("human-loop.json"), ACCESS_FILE: temp("access.json"), GUARDRAILS_FILE: temp("guardrails.json"), QNBN_INVENTORY_FILE: temp("qnbn-inventory.json"), SIGNAL_HUB_FILE: temp("signal-hub.json"), TMF_FILE: temp("tmf.json"), BTWIN_FILE: temp("business-twin.json"), COPILOT_FILE: temp("copilot.json"), LEADS_FILE: temp("leads.json") });

// ---- every read and write under data/ goes to the scratch folder (the engine has no store override) ----
const DATA = path.resolve(import.meta.dirname, "..", "data");
const SHADOW = temp("data");
fs.mkdirSync(SHADOW, { recursive: true });
const shadowOf = (p) => {
  if (typeof p !== "string" && !(p instanceof URL)) return p;
  const abs = path.resolve(p instanceof URL ? fileURLToPath(p) : p);
  if (abs.toLowerCase() === DATA.toLowerCase()) return SHADOW;
  const rel = path.relative(DATA, abs);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? path.join(SHADOW, rel) : p;
};
const ONE = ["readFile", "writeFile", "appendFile", "mkdir", "rm", "rmdir", "unlink", "readdir", "stat", "lstat", "access", "open", "utimes", "truncate"];
const TWO = ["rename", "copyFile", "link"];
const wrap = (target, names, two) => {
  for (const name of names) {
    const original = target[name];
    if (typeof original !== "function") continue;
    target[name] = two ? (a, b, ...rest) => original.call(target, shadowOf(a), shadowOf(b), ...rest) : (p, ...rest) => original.call(target, shadowOf(p), ...rest);
  }
};
wrap(fsp, ONE, false);
wrap(fsp, TWO, true);
wrap(fs, [...ONE, ...ONE.map((n) => `${n}Sync`), "existsSync", "exists", "createReadStream", "createWriteStream"], false);
wrap(fs, [...TWO, ...TWO.map((n) => `${n}Sync`)], true);
syncBuiltinESMExports();
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const express = (await import("express")).default;
const { qnbn } = await import("../server/qnbn.js");
const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { industry } = await import("../server/industry.js");
const { workflows } = await import("../server/workflows.js");
const { mailer } = await import("../server/mailer.js");
const { whatsapp } = await import("../server/whatsapp.js");
const { sms } = await import("../server/sms.js");
const { agentMesh } = await import("../server/agent-mesh.js");
const { checkScenario } = await import("../server/designer.js");
const { CLIENTS, ORDER_STAGES } = await import("../server/qnbn-data.js");
const { NETWORK } = await import("../server/network-twin.js");
const { loadNoc, mountNoc, nocPlaybooks, nocRoutes, nocServices } = await import("../server/noc/registry.js");
const W = await import("../server/noc/workforce.js");
const S = await import("../server/noc/services.js");
const P = await import("../server/noc/services-playbooks.js");
const R = await import("../server/noc/services-routes.js");
await qnbn.load();

// The telecom edition running, with its specialists and people known as an installed pack makes them (no phones).
industry.active = () => industry.pack("telecom");
for (const sp of TELECOM.specialists) AGENTS[sp.ref] ??= { key: sp.ref, name: sp.name, title: sp.title, custom: true, industry: "telecom", portrait: sp.portrait, skills: sp.skills, autonomy: sp.autonomy };
for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { ...c, phone: "" };
// The channels and the partners' agents, recorded.
const sent = [];
mailer.send = async (spec) => (sent.push(["email", spec.to?.name ?? spec.to]), { id: `M-${sent.length}`, status: "simulated", deliveredTo: null, to: spec.to });
whatsapp.send = async (spec) => (sent.push(["whatsapp", spec.name]), { id: `WA-${sent.length}`, status: "simulated", phone: spec.to });
sms.send = async (spec) => (sent.push(["sms", spec.name]), { id: `S-${sent.length}`, status: "simulated", phone: spec.to });
agentMesh.send = async ({ partner }) => (sent.push(["partner", partner]), { state: "completed", reply: `${partner}: confirmed, reference GFW-WO-264512`, exchange: { id: "A2A-TEST", removed: [] } });

const until = async (check, what, timeout = 40_000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
// A person decides a moment after the mission shows it waits (as in the app): the engine says "waiting" just before it
// starts listening for the decision.
const decide = async (id, by, comment) => {
  await new Promise((resolve) => setTimeout(resolve, 300));
  await workflows.act(id, "approve", { by, comment, via: "app" });
};
const LINES = ["ugn", "operators", "enterprise", "private", "colocation", "ftth", "international"];
const STORY_IDS = { ugn: "services.ugn.new-site", operators: "services.operators.tower-batch", enterprise: "services.enterprise.new-link", private: "services.private.campus", colocation: "services.colocation.access", ftth: "services.ftth.building", international: "services.international.capacity" };
// Other arguments each story takes, as the Services page or Ask could give them.
const VARIANTS = { "services.operators.tower-batch": [{ operator: "Ooredoo" }], "services.private.campus": [{ campus: "education" }, { campus: "energy" }], "services.colocation.access": [{ client: "ACC-OOREDOO", racks: 4 }], "services.ftth.building": [{ development: "DEV-MINA" }], "services.international.capacity": [{ carrier: "ACC-GOOGLE", to: "EU" }, { carrier: "ACC-OOREDOO", to: "KW" }] };
const STAFF = new Set(TELECOM.contacts.filter((c) => c.organisation === "Qatar National Broadband Network").map((c) => c.key));
const CLIENT_CONTACTS = new Set(CLIENTS.map((c) => c.contact).filter(Boolean));
const norm = (t) => String(t ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();

const errorRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req, res));
  } catch (error) {
    res.status(error.status ?? 500).json({ error: error.message });
  }
};
async function withServer(fn) {
  const app = express();
  app.use(express.json());
  await mountNoc(app, { errorRoute, operatorOf: () => ({ name: "Test presenter" }), asOperator: (_req, fn2) => fn2(), broadcast: () => {} });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    for (const s of nocServices()) s.stop?.();
  }
}

test("registry: one services story per service line, each with the playbook contract's shape", async () => {
  await loadNoc();
  assert.deepEqual(Object.keys(P.LINE_STORIES).sort(), [...LINES].sort(), "a story for every line");
  assert.deepEqual(S.SERVICE_LINES.map((l) => l.id).sort(), [...LINES].sort());
  for (const [line, id] of Object.entries(STORY_IDS)) {
    assert.equal(P.LINE_STORIES[line], id);
    const p = nocPlaybooks()[id];
    assert.ok(p, `${id} is registered`);
    assert.equal(p.service, line);
    assert.equal(p.area, "services");
    assert.ok(p.label && p.describe.length > 40, `${id} says what it does`);
    assert.doesNotMatch(p.describe, /A2A|Dynamics 365|Dataverse/, "business words, no product or protocol names");
    assert.ok(p.agents.length >= 4 && p.agents.every((a) => W.isAgent(a)), `${id}: its agents are the workforce's`);
    assert.equal(typeof p.build, "function");
    const ctx = p.context({});
    assert.deepEqual(Object.keys(ctx).sort(), ["id", "kind", "label", "service"]);
    assert.equal(ctx.kind, "service");
    assert.equal(ctx.id, line);
    assert.ok(ctx.label.length > 8);
    const v = p.value({});
    assert.deepEqual(Object.keys(v).sort(), ["creditsAvoidedQar", "daysSaved", "hoursReturned", "revenueProtectedQar", "revenueRecoveredQar"]);
    assert.ok(v.daysSaved > 0 && v.hoursReturned > 0);
    assert.ok(S.SERVICE_LINES.find((l) => l.id === line).playbooks.includes(id), `${line} lists its story`);
  }
  assert.ok(W.playbookList({ area: "services" }).length >= 7);
});

test("every story is a real mission that passes the Designer's checks, with and without parallel branches and CRM records", async () => {
  for (const [id, p] of Object.entries(P.playbooks)) {
    for (const args of [{}, ...(VARIANTS[id] ?? [])]) {
      for (const caps of [{ parallel: false, d365record: false }, { parallel: true, d365record: true }]) {
        const where = `${id} ${JSON.stringify(args)} ${caps.parallel ? "with" : "without"} the V6 steps`;
        const raw = await p.build(args, { caps });
        let checked;
        assert.doesNotThrow(() => (checked = checkScenario(raw, "SC-000000")), where);
        assert.deepEqual(checked.warnings, [], `${where}: every step is reached`);
        // Nothing is cut short by the Designer's limits.
        assert.equal(norm(checked.scenario.name), norm(raw.name), `${where}: name`);
        assert.equal(norm(checked.scenario.description), norm(raw.description), `${where}: description`);
        for (const s of raw.steps) {
          const n = checked.scenario.steps.find((x) => x.id === s.id);
          for (const key of ["title", "detail", "message", "question", "subject", "summary"]) if (s[key]) assert.equal(norm(n[key]), norm(s[key]), `${where}: ${s.id}.${key} is not clipped`);
        }
        const steps = raw.steps;
        const agents = new Set(steps.map((s) => s.agent).filter(Boolean));
        assert.ok(agents.size >= 4, `${where}: at least four agents`);
        assert.ok(steps.some((s) => s.type === "approval" && s.signOff) || steps.some((s) => s.type === "human" && STAFF.has(s.to)), `${where}: QNBN's people decide or act`);
        assert.ok(steps.some((s) => s.type === "partner"), `${where}: a partner's agent`);
        assert.ok(steps.some((s) => ["email", "whatsapp", "sms"].includes(s.type) && (CLIENT_CONTACTS.has(s.to) || String(s.to).startsWith("client:"))), `${where}: the client hears from QNBN`);
        assert.ok(steps.some((s) => s.type === "d365"), `${where}: the work lands on the case`);
        assert.equal(steps.some((s) => s.type === "d365record"), caps.d365record, `${where}: a CRM record where the Designer has the step`);
        assert.equal(steps.some((s) => s.type === "parallel"), caps.parallel && steps.filter((s) => s.next === "join").length >= 2, `${where}: side by side where the Designer runs branches`);
        assert.ok(steps.some((s) => s.type === "end" && s.status === "completed"), `${where}: it can complete`);
        assert.ok(steps.filter((s) => s.otherwise).every((s) => steps.some((x) => x.id === s.otherwise && x.type === "end" && x.status === "needs_attention")), `${where}: a declined approval or an undone task goes to a person`);
        // The same records give the same story.
        assert.deepEqual(await p.build(args, { caps }), raw, `${where}: deterministic`);
      }
    }
  }
  assert.ok((await P.designerCaps()).parallel !== undefined, "the Designer's capabilities are read");
});

test("each story takes its facts from the live records", () => {
  const open = qnbn.orders({ status: "open", limit: 2000 }).items;
  const segment = new Set(NETWORK.segments.map((s) => s.id));
  const ugn = P.ugnFacts({});
  const o = open.find((x) => x.id === ugn.order);
  assert.ok(o, "the UGN story delivers an open order");
  assert.equal(S.serviceOf({ client: o.client, product: o.product }), "ugn");
  assert.ok(ORDER_STAGES.indexOf(o.stage) < ORDER_STAGES.indexOf("Splicing"));
  assert.ok(ugn.route.segments.length && ugn.route.segments.every((s) => segment.has(s)), "its route is on the network");
  assert.equal(P.ugnFacts({ order: ugn.order }).order, ugn.order, "the order it is given");
  const towers = P.towerFacts({ operator: "Ooredoo" });
  assert.equal(towers.operator, "ACC-OOREDOO");
  assert.ok(towers.sites.length >= 1 && towers.sites.length <= 6);
  for (const s of towers.sites.filter((x) => x.order)) assert.equal(open.find((x) => x.id === s.order)?.product, "MBH");
  assert.equal(towers.plan.length, towers.sites.length);
  const ent = P.enterpriseFacts({});
  const eo = open.find((x) => x.id === ent.order);
  assert.ok(eo, "the enterprise story delivers an open order");
  assert.equal(S.serviceOf({ client: eo.client, product: eo.product }), "enterprise");
  const colo = P.colocationFacts({});
  assert.ok(colo.has.racks + colo.has.xcs + colo.has.links > 0, "the client already has equipment in that central office (QNBN's access rule)");
  assert.equal(new Set(colo.positions).size, colo.racks);
  const campus = P.campusFacts({ campus: "hmc" });
  assert.equal(campus.client, "ACC-HMC");
  assert.notEqual(campus.first, campus.second, "two uplinks to different sites");
  const ftth = P.ftthFacts({});
  assert.match(ftth.building, /^Building \d+, /);
  assert.ok(ftth.homes > 0 && ftth.floors > 0 && ftth.leadM >= 60 && ftth.leadM <= 400);
  const intl = P.internationalFacts({});
  assert.ok(intl.km > 1000 && intl.spare > 100, "a route on GBI's cables with room for 100G");
  assert.ok(intl.price > 50_000 && intl.price < intl.list);
});

test("GET /api/noc/services: every line with its promise, KPIs, today's work, the stages and who acts, and its story", async () => {
  await withServer(async (base) => {
    const route = nocRoutes().find((r) => r.path === "/api/noc/services");
    assert.ok(route && route.method === "GET" && route.label);
    const res = await fetch(`${base}/api/noc/services`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Date.parse(body.at));
    assert.deepEqual(body.lines.map((l) => l.id), S.SERVICE_LINES.map((l) => l.id));
    const h = body.hero;
    for (const k of ["running", "completed", "needsAttention", "waitingOnPeople"]) assert.equal(typeof h.totals[k], "number", k);
    assert.equal(typeof h.valueQar, "number");
    assert.ok(h.cast.agents >= 8 && h.cast.people >= 3 && h.cast.partners >= 5 && h.cast.customers === CLIENTS.length, "agents, people, partners and clients deliver QNBN's services");
    assert.ok(h.faces.length === h.cast.agents && h.faces.every((a) => a.name && a.key));
    assert.ok(h.portfolio.mrcQar > 0 && h.portfolio.activeServices > 0);
    for (const l of body.lines) {
      assert.ok(l.name && l.short && l.promise.length > 40, l.id);
      for (const k of ["clients", "activeServices", "mrcQar", "ordersInFlight", "ordersLate", "ticketsOpen", "availability30", "r5", "r6", "atRiskQar"]) assert.ok(k in l.kpis, `${l.id} KPI ${k}`);
      assert.ok(l.stages.length >= 5, `${l.id} has its value stream`);
      for (const s of l.stages) {
        assert.ok(s.name && s.duration && s.actors.length, `${l.id}/${s.id}`);
        assert.ok(s.actors.every((a) => ["agent", "person", "partner", "customer"].includes(a.kind) && a.name));
        for (const a of s.actors.filter((x) => x.kind === "agent")) assert.ok(a.key && a.title, `${l.id}/${s.id}: ${a.name} is an agent card`);
        assert.ok(s.automated.hoursReturned <= s.automated.hoursManual);
      }
      assert.ok(l.cast.agents.length >= 3);
      assert.equal(typeof l.today.totals.running, "number");
      assert.ok(Array.isArray(l.today.notable) && Array.isArray(l.recent));
      assert.equal(l.run.playbook, STORY_IDS[l.id]);
      assert.ok(l.run.title && l.run.facts.length === 3 && l.run.cast.length >= 4, `${l.id}: its "Run it now" story`);
      assert.equal(typeof l.run.args, "object");
      // Who the story involves besides its agents: a person decides, a partner's agent, the client told, CRM records.
      assert.ok(l.run.people.some((p) => p.decides && p.name === "Mariam Al-Sulaiti"), `${l.id}: a person signs off`);
      assert.ok(l.run.partners.length >= 1 && l.run.partners.every((p) => p.kind === "partner" && p.name && p.org), `${l.id}: partners`);
      assert.ok(l.run.customers.length >= 1 && l.run.customers.every((c) => c.kind === "customer" && CLIENTS.some((x) => x.id === c.ref)), `${l.id}: the client`);
      assert.ok(l.run.records >= 1, `${l.id}: CRM records`);
      assert.ok(l.clients.list.length >= 1 && l.clients.list.length <= l.clients.total);
      assert.ok(l.playbooks.some((p) => p.id === STORY_IDS[l.id]));
      assert.ok(l.hoursReturnedPerOrder > 0);
    }
    // GBI's subsea NOC reserves the wavelength: a partner's person in the international story, not its client.
    const intl = body.lines.find((l) => l.id === "international").run;
    assert.ok(intl.partners.some((p) => p.name === "Lars Henriksen" && /GBI/.test(p.org)));
    assert.ok(!intl.customers.some((c) => /GBI|Gulf Bridge/.test(c.org)));
  });
});

test("every step of every story sits on a stage of its service line", () => {
  for (const [line, id] of Object.entries(STORY_IDS)) {
    const stages = new Set(S.serviceLine(line).stages.map((s) => s.id));
    for (const args of [{}, ...(VARIANTS[id] ?? [])]) {
      const plan = P.storyPlan(id, P.playbooks[id].preview(args).args);
      for (const s of plan.steps.filter((x) => !["end", "whatsapp"].includes(x.type))) {
        const title = s.title || s.subject;
        const stage = P.storyStage(id, s.type === "email" ? `Email someone: ${title}` : title);
        assert.ok(stage && stages.has(stage), `${id} ${JSON.stringify(args)} ${s.id} “${title}” → ${stage}`);
      }
    }
  }
  assert.equal(P.storyStage("services.ugn.new-site", "Khalid Al-Marri: Witness the acceptance test at building 030 (Madinat Khalifa)"), "accept");
  assert.equal(P.storyStage("services.ugn.new-site", "Read the route: permits, planned works and spare fibres"), "design");
  assert.equal(P.storyStage("services.colocation.access", "Allocate racks 2B-05 and 2B-06 at Msheireb CO to Google"), "quote");
  assert.equal(P.storyStage("no.such.story", "Anything"), null);
  assert.equal(P.storyStage("services.ftth.building", ""), null);
});

test("GET /api/noc/services/:id: one line end to end; an unknown line is a 404", async () => {
  await withServer(async (base) => {
    for (const id of LINES) {
      const res = await fetch(`${base}/api/noc/services/${id}`);
      assert.equal(res.status, 200, id);
      const d = await res.json();
      assert.equal(d.id, id);
      assert.ok(d.clients.length > 0 && d.clients.every((c) => c.id && c.name));
      assert.ok(d.stages.length >= 5);
      for (const s of d.stages) {
        assert.ok(s.duration && typeof s.automated.hoursReturned === "number" && typeof s.automated.share === "number");
        if (s.actors.some((a) => a.kind === "agent")) assert.ok(s.automated.what && s.automated.share > 0);
      }
      for (const k of ["agents", "people", "partners", "customers"]) assert.ok(Array.isArray(d.cast[k]), k);
      assert.ok(d.flow.hoursReturnedPerOrder > 0 && d.flow.hoursReturnedPerOrder <= d.flow.hoursManual);
      assert.ok(d.flow.share > 0 && d.flow.share < 1);
      assert.equal(d.flow.qarReturnedMonth, Math.round(d.flow.hoursReturnedPerOrder * d.flow.ordersMonth * d.flow.staffRateQar));
      assert.ok(Array.isArray(d.flow.decisions));
      assert.ok(Array.isArray(d.missions));
      for (const k of ["missions", "running", "completed", "valueQar", "valueInFlightQar", "hoursReturned", "daysSaved"]) assert.equal(typeof d.outcomes[k], "number", k);
      assert.equal(d.run.playbook, STORY_IDS[id]);
    }
    assert.ok((await (await fetch(`${base}/api/noc/services/ugn`)).json()).flow.decisions.some((x) => x.name === "Mariam Al-Sulaiti"), "the duty NOC manager decides on the UGN");
    const missing = await fetch(`${base}/api/noc/services/no-such-line`);
    assert.equal(missing.status, 404);
    assert.match((await missing.json()).error, /no service line/);
  });
});

test("every line's live KPIs, from QNBN's records", () => {
  const now = Date.now();
  const services = qnbn.services({ limit: 1_000_000 }).items.filter((s) => s.status === "active");
  let total = 0;
  for (const id of LINES) {
    const k = S.serviceKpis(id, { now });
    assert.ok(k, id);
    assert.ok(k.clients >= 1 && k.activeServices >= 1 && k.mrcQar > 0, `${id}: clients, services and revenue`);
    assert.ok(k.ordersLate <= k.ordersInFlight && k.ticketsOpen >= 0 && k.atRiskQar >= 0);
    assert.ok(k.availability30 === null || (k.availability30 > 95 && k.availability30 <= 100), `${id}: availability ${k.availability30}`);
    for (const r of [k.r5, k.r6]) assert.ok(r === null || (r >= 0 && r <= 1), `${id}: R5 and R6 are shares`);
    assert.equal(k.activeServices, services.filter((s) => S.serviceOf({ client: s.client, product: s.product }) === id).length, `${id}: every active service counted once`);
    total += k.activeServices;
  }
  assert.equal(total, services.length, "the seven lines cover every active service");
  const overview = R.servicesOverview({ now });
  assert.equal(overview.hero.portfolio.activeServices, total);
  assert.equal(overview.lines.find((l) => l.id === "ugn").kpis.mrcQar, S.serviceKpis("ugn", { now }).mrcQar);
});

test("Run it now: the enterprise story runs as a real mission, a person approves the offer and the order moves on", async () => {
  const story = P.playbooks["services.enterprise.new-link"];
  const preview = story.preview({});
  const before = qnbn.order(preview.args.order);
  assert.ok(before && ORDER_STAGES.indexOf(before.stage) < ORDER_STAGES.indexOf("Approved"));
  const started = await W.startForContext({ playbook: "services.enterprise.new-link", args: preview.args, by: { name: "Test Presenter", roles: [] } });
  assert.match(started.missionId, /^WF-/);
  assert.deepEqual({ kind: started.context.kind, id: started.context.id, service: started.context.service, area: started.context.area, playbook: started.context.playbook }, { kind: "service", id: "enterprise", service: "enterprise", area: "services", playbook: "services.enterprise.new-link" });
  assert.ok(started.context.value.daysSaved > 0, "the value it promises travels with the mission");
  await until(() => workflows.get(started.missionId)?.status === "awaiting_approval", "the term offer's approval");
  let [card] = W.missionsFor("service", "enterprise");
  assert.equal(card.id, started.missionId);
  assert.equal(card.waiting[0]?.kind, "approval");
  assert.deepEqual(card.waiting[0].actions, { approve: "approve", decline: "reject" });
  assert.ok(card.cast.partners.some((p) => /Ashghal/.test(p.org ?? p.name)), "Ashghal's agent is in the cast");
  assert.ok(sent.some(([kind, who]) => kind === "partner" && who === "ashghal-permits"));
  await decide(started.missionId, "Mariam Al-Sulaiti", "Go ahead");
  await until(() => ["completed", "needs_attention"].includes(workflows.get(started.missionId)?.status), "the mission to finish");
  [card] = W.missionsFor("service", "enterprise");
  assert.equal(card.status, "completed", card.statusText);
  assert.equal(qnbn.order(preview.args.order).stage, "Approved", "the order moved on in QNBN's records");
  assert.ok(sent.some(([kind, who]) => kind === "partner" && who === "gulf-fiberworks"), "Gulf FiberWorks' agent booked the splicing");
  assert.ok(sent.some(([kind]) => kind === "email"), "the client got the quote");
  const blocked = workflows.get(started.missionId).steps.filter((s) => /Blocked by (policy|the guardrail)/.test(String(s.detail ?? "")));
  assert.deepEqual(blocked.map((s) => s.title), [], "no agent was stopped by its access policy");
  assert.ok(card.cast.agents.length >= 5 && card.cast.customers.length >= 1);
  assert.ok(card.value.daysSaved > 0 && card.value.estimate === false);
  // The Services page shows it: the line's missions and the day's totals.
  const line = R.servicesOverview().lines.find((l) => l.id === "enterprise");
  assert.equal(line.recent[0].id, started.missionId);
  assert.ok(line.today.totals.completed >= 1);
  assert.ok(R.serviceDetail("enterprise").outcomes.completed >= 1);
});

test("Run it now: the colocation story requests the visit, the facilities manager prepares the racks and the visit is approved", async () => {
  const preview = P.playbooks["services.colocation.access"].preview({});
  const started = await W.startForContext({ playbook: "services.colocation.access", args: preview.args, by: { name: "Test Presenter", roles: [] } });
  await until(() => workflows.get(started.missionId)?.status === "awaiting_approval", "the space to be signed off");
  await decide(started.missionId, "Mariam Al-Sulaiti", "Allocate them");
  // The visit is requested in QNBN's records, then the facilities manager's task waits for him.
  await until(() => workflows.get(started.missionId)?.status === "awaiting_approval" && W.missionsFor("mission", started.missionId)[0]?.waiting.some((x) => x.kind === "person"), "the facilities manager's task");
  const requests = qnbn.accessRequests({ client: preview.args.client, days: 30, limit: 100 }).items.filter((a) => a.site === preview.args.site && a.createdBy);
  assert.ok(requests.length >= 1, "an escorted visit was requested");
  const visit = requests.at(-1);
  assert.equal(visit.status, "Requested");
  await decide(started.missionId, "Peter Mwangi", "Racks ready, escort booked");
  await until(() => ["completed", "needs_attention"].includes(workflows.get(started.missionId)?.status), "the mission to finish");
  const card = W.missionsFor("mission", started.missionId)[0];
  assert.equal(card.status, "completed", card.statusText);
  assert.equal(qnbn.accessRequest(visit.id).decision, "Approved", "the visit is approved in QNBN's records");
  assert.ok(card.cast.people.some((p) => p.name === "Peter Mwangi"), "the facilities manager is in the cast");
  assert.ok(card.cast.partners.some((p) => /Kahramaa/.test(p.org ?? p.name)), "Kahramaa's agent is in the cast");
  const blocked = workflows.get(started.missionId).steps.filter((s) => /Blocked by (policy|the guardrail)/.test(String(s.detail ?? "")));
  assert.deepEqual(blocked.map((s) => s.title), [], "no agent was stopped by its access policy");
});
