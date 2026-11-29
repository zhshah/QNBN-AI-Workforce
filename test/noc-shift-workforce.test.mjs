// The AI workforce on the NOC's shift (V6): the NOC's playbooks (server/noc/noc-playbooks.js: "Let Yousef triage",
// "Fix it before it breaks", "Let the agents resolve it") built from the live facts of fixtures and checked with the
// Designer's checkScenario; the change calendar following a conflict mission (its own reschedule, the notices recorded);
// the board, the hand-offs and the shift's section of the handover (server/noc/handover-workforce.js) on mission cards;
// the alarm console's contexts and the AI view. Nothing here touches the live twin, the real data folder, email, Teams
// or the AI model, and no mission is started (the workflows' store has no test override).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "noc-shift-workforce-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_FILE = path.join(DIR, "qnbn.json");
process.env.NOC_DATA_DIR = DIR;
process.env.FORESIGHT_FILE = path.join(DIR, "foresight.json");
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const DATA = path.join(import.meta.dirname, "..", "data");
const LIVE_FILES = ["network-twin.json", "workflows.json", "noc-changes.json", "noc-handover.json", "qnbn.json", "emails.json"].map((f) => path.join(DATA, f));
const mtimes = () => LIVE_FILES.map((f) => (fs.existsSync(f) ? fs.statSync(f).mtimeMs : null));
const liveBefore = mtimes();

const { NETWORK } = await import("../server/network-twin.js");
const { qnbn } = await import("../server/qnbn.js");
const { config } = await import("../server/config.js");
const { checkScenario } = await import("../server/designer.js");
const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { alarmView, alarmConsole, groupContext } = await import("../server/noc/alarm-storm.js");
const { cablesView, locateBreak } = await import("../server/noc/otdr.js");
const { changeCalendar } = await import("../server/noc/changes.js");
const HO = await import("../server/noc/handover.js");
const P = await import("../server/noc/noc-playbooks.js");
const W = await import("../server/noc/handover-workforce.js");
const { views } = await import("../server/noc/handover-views.js");
await qnbn.load();
config.chat.deployment = "";

// The edition's people and specialists, as the telecom edition installs them (the Designer checks steps against them).
const added = { contacts: [], agents: [] };
for (const c of TELECOM.contacts) if (!CONTACTS[c.key]) (CONTACTS[c.key] = { key: c.key, name: c.name, role: c.role, organisation: c.organisation }), added.contacts.push(c.key);
for (const s of TELECOM.specialists) if (!AGENTS[`x_${s.ref}`]) (AGENTS[`x_${s.ref}`] = { key: `x_${s.ref}`, name: s.name, title: s.title, custom: true, industry: "telecom", skills: s.skills, autonomy: s.autonomy, portrait: s.portrait }), added.agents.push(`x_${s.ref}`);
process.on("exit", () => {
  for (const k of added.contacts) delete CONTACTS[k];
  for (const k of added.agents) delete AGENTS[k];
});
const CTX = { agentKey: (ref) => (AGENTS[ref] ? ref : `x_${ref}`), contactKey: (key) => key };
const check = (scenario) => checkScenario(scenario, "SC-0A0001");

const MIN = 60_000;
const H = 60 * MIN;
const DAY = 24 * H;
const at = (text) => Date.parse(`${text}:00+03:00`);
const iso = (ms) => new Date(ms).toISOString();
// Wednesday 25 November 2026, 10:00 in Doha: crew A's day shift (the console's duty NOC manager).
const NOW = at("2026-11-25T10:00");

// ---------- the twin's fixtures (as in the alarm console's tests: never the live twin) ----------
function circuitsWith(down) {
  return NETWORK.circuits.map((c) => {
    if (!c.path.some((s) => down.has(s))) return { ...c, status: "up" };
    return { ...c, status: c.protection && !c.protection.some((s) => down.has(s)) ? "rerouted" : "down" };
  });
}
function incident({ id, kind, target, km = null, at: t = NOW - 20 * MIN }) {
  const mine = kind === "cut" ? circuitsWith(new Set([target])).filter((c) => c.path.includes(target)) : [];
  const title = { cut: `Fibre cut on ${target} at ${km} km`, degrade: `Fibre degrading on ${target} at ${km} km`, dig: `Excavation next to ${target} at ${km} km`, water: `Water ingress in ${target}`, power: `Mains and generator failure at ${target}` }[kind];
  return { id, at: iso(t), status: "active", kind, target, km, title, impact: { down: mine.filter((c) => c.status === "down").map((c) => c.id), rerouted: mine.filter((c) => c.status === "rerouted").map((c) => c.id), clients: [...new Set(mine.map((c) => c.client))] }, missionId: `M-${id}`, runbook: `runbook-${kind}`, resolvedAt: null };
}
function twinView(incidents = []) {
  const of = (kind) => new Map(incidents.filter((i) => i.kind === kind).map((i) => [i.target, i.km]));
  const [cuts, degrades, digs, water, power] = ["cut", "degrade", "dig", "water", "power"].map(of);
  const down = new Set(cuts.keys());
  const circuits = circuitsWith(down);
  const byId = new Map(circuits.map((c) => [c.id, c]));
  return {
    sites: NETWORK.sites.map((s) => ({ ...s, status: power.has(s.id) ? "battery" : "ok", isolated: false })),
    segments: NETWORK.segments.map((s) => ({ id: s.id, from: s.from, to: s.to, status: cuts.has(s.id) ? "cut" : degrades.has(s.id) ? "degraded" : digs.has(s.id) ? "at_risk" : "ok", faultKm: cuts.get(s.id) ?? degrades.get(s.id) ?? digs.get(s.id) ?? null })),
    closures: NETWORK.closures.map((c) => ({ ...c, status: water.has(c.id) ? "water" : "ok" })),
    circuits: circuits.map(({ id, client, type, bandwidth, criticality, status, path: p, protection }) => ({ id, client, type, bandwidth, criticality, status, path: p, protection })),
    cells: NETWORK.cells.map((x) => ({ ...x, status: x.circuit ? (byId.get(x.circuit)?.status ?? "up") : power.has(x.hub) ? "battery" : "up" })),
    incidents,
  };
}
const WATER_CLOSURE = NETWORK.closures.find((c) => c.segment === "MS-RY-01") ?? NETWORK.closures[0];
const FIXTURES = {
  cut: incident({ id: "NI-T-CUT", kind: "cut", target: "LUS-WB-02", km: 7.2 }),
  degrade: incident({ id: "NI-T-DEG", kind: "degrade", target: "WB-MS-01", km: 2.4 }),
  dig: incident({ id: "NI-T-DIG", kind: "dig", target: "WB-MS-01", km: 2.4 }),
  water: incident({ id: "NI-T-WAT", kind: "water", target: WATER_CLOSURE.id, km: WATER_CLOSURE.km }),
  power: incident({ id: "NI-T-PWR", kind: "power", target: "CO-MS" }),
};
// QNBN's records as the triage reads them: the major incident a cut opens (a ticket per client) and the live services.
const records = (inc = null) => ({
  incidents: () => (inc && ["cut", "power"].includes(inc.kind) ? [{ id: "MI-26-0901", twinId: inc.id, status: "open", tickets: ["TT-26-9001", "TT-26-9002", "TT-26-9003"], clients: 3 }] : []),
  services: ({ segment } = {}) => ({ items: segment ? [{ id: `SVC-${segment}-1`, client: "ACC-MOI", clientName: "Ministry of Interior (MoI)", criticality: "critical", mrc: 42_300, aEnd: "CO-WB", bEnd: "CO-MS" }] : [{ id: "SVC-COLO-MS-1", client: "ACC-OOREDOO", clientName: "Ooredoo", criticality: "high", mrc: 18_000, aEnd: "CO-MS", bEnd: "CO-MS" }] }),
});
const factsOf = (inc) => {
  const state = twinView([inc]);
  const view = alarmView({ minutes: 60, state, now: NOW });
  const g = view.groups.find((x) => x.incident?.id === inc.id);
  assert.ok(g, `a root cause for the ${inc.kind}`);
  return { g, f: P.triageFacts({ group: g.id }, { view, state, records: records(inc), now: NOW }) };
};
const ofType = (s, type) => s.steps.filter((x) => x.type === type);

// ---------- the playbooks ----------
test("playbooks: the NOC's three, each with its words, its cast, its context, its value and its build", () => {
  assert.deepEqual(Object.keys(P.playbooks).sort(), ["noc.prevent", "noc.resolve-conflict", "noc.triage"]);
  for (const [id, p] of Object.entries(P.playbooks)) {
    assert.ok(p.label && p.describe.length > 40, `${id} says what it does`);
    assert.equal(p.area, "noc");
    assert.ok(Array.isArray(p.agents) && p.agents.length >= 2, `${id} names its agents`);
    for (const fn of ["context", "build", "value"]) assert.equal(typeof p[fn], "function", `${id}.${fn}`);
  }
  assert.equal(P.playbooks["noc.triage"].label, "Let Yousef triage");
  assert.equal(P.playbooks["noc.prevent"].label, "Fix it before it breaks");
  assert.equal(P.playbooks["noc.resolve-conflict"].label, "Let the agents resolve it");
  assert.deepEqual(P.playbooks["noc.triage"].context({ incident: "NI-1", key: "segment:LUS-WB-02", title: "Fibre cut" }), { kind: "incident", id: "NI-1", label: "Triage: Fibre cut" });
  assert.deepEqual(P.playbooks["noc.triage"].context({ key: "cell:CELL-0059", title: "Flapping" }).kind, "alarm-group");
  assert.deepEqual(P.playbooks["noc.prevent"].context({ segment: "wb-ms-01" }), { kind: "cable", id: "WB-MS-01", label: "Preventive repair on WB-MS-01" });
  assert.equal(P.playbooks["noc.resolve-conflict"].context({ conflict: "protection-path:A+B", title: "Both paths" }).kind, "change-conflict");
});

test("triage of a fibre cut: Yousef confirms and links the tickets, Karim and Basel work Gulf FiberWorks and Ashghal over A2A, Rania tells the clients, the duty NOC manager is told", () => {
  const { g, f } = factsOf(FIXTURES.cut);
  assert.equal(f.kind, "cut");
  assert.equal(f.cable.id, "LUS-WB-02");
  assert.ok(f.circuits.some((c) => c.state === "down") && f.circuits.some((c) => c.state === "rerouted"));
  assert.deepEqual(P.triageContext({ incident: g.incident.id }).kind, "incident");
  const { scenario, warnings } = check(P.triageScenario(f, CTX));
  assert.deepEqual(warnings, [], "every step is reached");
  assert.equal(scenario.leadAgent, "operations");
  assert.equal(scenario.steps[0].type, "task");
  assert.match(scenario.steps[0].detail, /alarms → 1 incident/);
  assert.match(scenario.steps[1].title, /Link the 3 trouble tickets of MI-26-0901/);
  const partners = ofType(scenario, "partner");
  assert.deepEqual(partners.map((s) => [s.partner, s.agent]), [["gulf-fiberworks", "transport"], ["ashghal-permits", "x_basel"]]);
  assert.match(partners[0].message, /LUS-WB-02.*7\.20 km/);
  const emails = ofType(scenario, "email");
  const clients = emails.filter((s) => s.agent === "x_rania");
  assert.ok(clients.length >= 1 && clients.length <= 3, "Rania tells up to three clients");
  for (const e of clients) assert.ok(TELECOM.contacts.some((c) => c.key === e.to), `${e.to} is a client's representative`);
  assert.match(clients[0].message, /\{Crew ETA\}/);
  const duty = emails.find((s) => s.to === P.DUTY_MANAGER);
  assert.ok(duty && duty.agent === "operations", "the duty NOC manager is told by Yousef");
  assert.equal(ofType(scenario, "d365").length, 1);
  assert.equal(scenario.steps.at(-1).type, "end");
  const v = P.triageValue(f);
  assert.ok(v.creditsAvoidedQar > 0 && v.revenueProtectedQar > v.creditsAvoidedQar && v.hoursReturned > 0);
});

test("triage of every other root cause: the right crew, partner or person, a ticket where QNBN's service is at stake, and a valid plan", () => {
  for (const kind of ["degrade", "dig", "water", "power"]) {
    const { f } = factsOf(FIXTURES[kind]);
    assert.equal(f.kind, kind);
    const { scenario } = check(P.triageScenario(f, CTX));
    const partners = ofType(scenario, "partner").map((s) => s.partner);
    if (kind === "degrade" || kind === "water") assert.deepEqual(partners, ["gulf-fiberworks"], kind);
    if (kind === "dig") assert.deepEqual(partners, ["ashghal-permits", "gulf-fiberworks"]);
    if (kind === "power") {
      assert.deepEqual(partners, ["kahramaa-grid"]);
      assert.ok(ofType(scenario, "email").some((s) => s.to === "c_mep_contractor"), "Gulf MEP Services is asked for a generator");
      assert.ok(ofType(scenario, "email").some((s) => s.agent === "x_rania" && s.to === "c_ooredoo"), "the colocated operators are told");
    }
    if (kind !== "power") assert.ok(ofType(scenario, "record").some((s) => s.record.action === "ticket.open" && s.record.service), `${kind}: a ticket on the most critical service`);
    assert.ok(ofType(scenario, "email").some((s) => s.to === P.DUTY_MANAGER), `${kind}: the duty NOC manager is told`);
    assert.equal(P.triageValue(f).creditsAvoidedQar, 0, `${kind}: no outage, no credits claimed`);
  }
  // The trickle of an ordinary day: a 5G site flapping, a warm hall, a door, a closure, drift and traffic.
  const quiet = alarmView({ minutes: 240, state: twinView([]), now: NOW });
  const seen = new Set();
  for (const g of quiet.groups) {
    const kind = P.triageKind(g);
    if (seen.has(kind)) continue;
    seen.add(kind);
    const f = P.triageFacts({ key: g.key, minutes: 240 }, { view: quiet, state: twinView([]), records: records(), now: NOW });
    const { scenario } = check(P.triageScenario(f, CTX));
    assert.deepEqual(groupContext(g), { kind: "alarm-group", id: g.key, label: `Triage: ${g.title}` });
    if (kind === "flap") assert.ok(ofType(scenario, "partner").some((s) => /-noc$/.test(s.partner)), "the operator's NOC is told over A2A");
    if (["hall", "door", "battery", "rectifier"].includes(kind)) assert.equal(ofType(scenario, "human")[0].to, "c_co_facilities");
    if (kind === "humidity") assert.equal(ofType(scenario, "human")[0].to, "c_duty_engineer");
    if (["drift", "traffic"].includes(kind)) assert.ok(!ofType(scenario, "email").length, "nothing to tell anyone");
  }
  assert.ok(seen.size >= 3, `several kinds of condition (${[...seen].join(", ")})`);
  assert.throws(() => P.triageFacts({ group: "RC-NONE" }, { view: quiet, state: twinView([]), records: records(), now: NOW }), (e) => e.status === 404);
});

test("fix it before it breaks: Aya, Basel over A2A, Ziad's purchase order within his limit, the duty manager's approval, Rania's notices and the case", () => {
  const inc = FIXTURES.degrade;
  const state = twinView([inc]);
  const cables = cablesView({ state, now: NOW }).cables;
  const f = P.preventFacts("WB-MS-01", { cables, locate: locateBreak("WB-MS-01", { state, now: NOW }), now: NOW });
  assert.equal(f.kind, "degrade");
  assert.ok(f.circuits.length > 0 && f.clients.length > 0);
  // Urgent preventive works: 48 hours' notice, the 01:00-04:00 window, outside every freeze on the cable.
  const start = Date.parse(f.window.start);
  assert.ok(start >= NOW + 48 * H, "48 hours' notice");
  assert.equal(((start + 3 * H) % DAY) / H, 1, "starts at 01:00 Doha");
  assert.equal(Date.parse(f.window.end) - start, 3 * H);
  assert.ok(f.quote.total > 0 && f.quote.total <= P.ZIAD_LIMIT, `the repair (${f.quote.total}) is within Ziad's limit`);
  const { scenario, warnings } = check(P.preventScenario(f, CTX));
  assert.deepEqual(warnings, []);
  assert.equal(scenario.leadAgent, "x_aya");
  const s = Object.fromEntries(scenario.steps.map((x) => [x.id, x]));
  assert.equal(s.s1.agent, "x_aya");
  assert.deepEqual([s.s2.partner, s.s2.agent], ["ashghal-permits", "x_basel"]);
  assert.deepEqual([s.s3.partner, s.s3.agent], ["gulf-fiberworks", "x_ziad"]);
  assert.deepEqual([s.s4.type, s.s4.agent, s.s4.op, s.s4.amount, s.s4.signOff], ["approval", "x_ziad", "po.approve", f.quote.total, false]);
  assert.deepEqual([s.s5.type, s.s5.agent, s.s5.op, s.s5.signOff], ["approval", "operations", "booking.change", true], "a person approves the planned works");
  const notices = ofType(scenario, "email");
  assert.ok(notices.length >= 1 && notices.every((e) => e.agent === "x_rania"), "Rania sends the notices to the clients");
  assert.ok(notices[0].subject.includes(`Planned works notice: preventive repair on WB-MS-01, ${f.window.window}`), notices[0].subject);
  assert.equal(s.s9.type, "d365");
  assert.equal(s.s10.status, "completed");
  assert.equal(s.sdeny.status, "needs_attention");
  const v = P.preventValue(f);
  assert.equal(v.revenueProtectedQar, f.monthlyAtRiskQar);
  // A closure taking water: the manhole is pumped out and the closure resealed.
  const wet = twinView([FIXTURES.water]);
  const fw = P.preventFacts(WATER_CLOSURE.segment, { cables: cablesView({ state: wet, now: NOW }).cables, locate: locateBreak(WATER_CLOSURE.segment, { state: wet, now: NOW }), now: NOW });
  assert.equal(fw.kind, "water");
  assert.match(fw.quote.text, /Pump out the manhole/);
  check(P.preventScenario(fw, CTX));
  // Not degrading, or no such cable: nothing to fix.
  assert.throws(() => P.preventFacts("LUS-WB-02", { cables, now: NOW }), (e) => e.status === 409);
  assert.throws(() => P.preventFacts("XX-YY-99", { cables, now: NOW }), (e) => e.status === 404);
});

// ---------- the change calendar and the conflict missions ----------
const CAL = changeCalendar.view({ days: 31, now: NOW });
const CONFLICT = CAL.conflicts.find((c) => c.rule === "protection-path" && (c.moves ?? []).some((m) => m.proposal)) ?? CAL.conflicts.find((c) => (c.moves ?? []).some((m) => m.proposal));

test("let the agents resolve it: Yousef proposes, the change owners agree, the duty manager approves, the works move, Rania tells the clients", () => {
  assert.ok(CONFLICT, "the calendar has a conflict with a proposed window");
  const f = P.conflictFacts(CONFLICT.id, { cal: CAL, now: NOW });
  assert.ok(f.moved.length >= 1 && f.moved.every((m) => m.to && m.start));
  assert.ok(f.owners.length >= 1 && new Set(f.owners.map((o) => o.contact)).size === f.owners.length, "one task per change owner");
  assert.ok(f.clients.length <= 3);
  const { scenario, warnings } = check(P.conflictScenario(f, CTX));
  assert.deepEqual(warnings, []);
  const humans = ofType(scenario, "human");
  assert.equal(humans.length, f.owners.length);
  for (const h of humans) assert.ok(TELECOM.contacts.some((c) => c.key === h.to), `${h.to} is one of QNBN's people`);
  const approval = ofType(scenario, "approval")[0];
  assert.deepEqual([approval.op, approval.signOff, approval.next, approval.otherwise], ["booking.change", true, "smove", "sdeny"]);
  const move = scenario.steps.find((x) => x.id === "smove");
  assert.ok(move && move.title.includes(f.moved[0].id));
  for (const e of ofType(scenario, "email")) assert.equal(e.agent, "x_rania");
  assert.equal(scenario.steps.find((x) => x.id === "srec").type, "d365");
  if (CONFLICT.rule === "protection-path") assert.ok(P.conflictValue(f).creditsAvoidedQar > 0);
  assert.throws(() => P.conflictFacts("protection-path:NONE", { cal: CAL, now: NOW }), (e) => e.status === 404);
});

test("the change calendar follows a conflict mission: the works move with its own reschedule at the move step, the notices are recorded once it completes, once", async () => {
  const f = P.conflictFacts(CONFLICT.id, { cal: CAL, now: NOW });
  const mover = f.moved[0];
  const mission = { id: "WF-T-0001", status: "working", data: { context: { kind: "change-conflict", id: CONFLICT.id, playbook: "noc.resolve-conflict" }, visits: [{ key: "s1", stepId: "s1" }] }, steps: [] };
  assert.deepEqual(await changeCalendar.followMission(mission, { now: NOW }), { conflict: CONFLICT.id, moved: null, noticed: null });
  assert.equal(changeCalendar.detail(mover.id, { now: NOW }).item.window, f.items.find((i) => i.id === mover.id).window, "nothing moves before the move step");
  mission.data.visits.push({ key: "smove", stepId: "smove" });
  const followed = await changeCalendar.followMission(mission, { now: NOW });
  assert.ok(followed.moved.length >= 1 && followed.moved[0].ok, followed.moved[0]?.message);
  const after = changeCalendar.detail(mover.id, { now: NOW });
  assert.notEqual(after.item.window, f.items.find((i) => i.id === mover.id).window, "the works moved");
  assert.ok(!changeCalendar.view({ days: 31, now: NOW }).conflicts.some((c) => c.id === CONFLICT.id), "the conflict is resolved");
  assert.equal((await changeCalendar.followMission(mission, { now: NOW })).moved.length, followed.moved.length, "moved once");
  const done = { ...mission, status: "completed", steps: [{ key: "sn1", title: "Email MoI: Planned works moved", status: "done" }, { key: "sn2", title: "Email HMC: Planned works moved", status: "done" }] };
  const noticed = await changeCalendar.followMission(done, { now: NOW });
  assert.equal(noticed.noticed.sent, 2);
  const notice = changeCalendar.detail(mover.id, { now: NOW }).notices;
  assert.equal(notice.missionId, "WF-T-0001");
  assert.equal(notice.by, "Rania, AI workforce");
  assert.ok(changeCalendar.view({ days: 2, now: NOW }).log.some((l) => l.id === mover.id && /AI workforce/.test(`${l.by} ${l.text}`)), "the calendar's log says who moved it");
  assert.equal(changeCalendar.missionOf("WF-T-0001").noticed.sent, 2);
  // Another playbook's mission is none of the calendar's business.
  assert.equal(await changeCalendar.followMission({ id: "WF-T-0002", status: "working", data: { context: { kind: "cable", id: "WB-MS-01", playbook: "noc.prevent" }, visits: [{ key: "smove", stepId: "smove" }] } }), null);
});

// ---------- the board, the hand-offs and the shift ----------
const agent = (key, name, title = "") => ({ key, name, title, portrait: null });
const YOUSEF = agent("operations", "Yousef", "NOC Incident Agent");
const KARIM = agent("transport", "Karim", "Field Dispatch Agent");
const RANIA = agent("x_rania", "Rania", "Major Incident Communications Agent");
const ZIAD = agent("x_ziad", "Ziad", "Supply Chain & Partner Agent");
const card = (id, { lead, status = "working", startedAt = NOW - 2 * H, updatedAt = NOW - 10 * MIN, steps = [], cast = {}, waiting = [], value = null, outcome = null, title = `Mission ${id}` }) => ({ id, title, status, statusText: outcome ?? `${lead.name} is working`, context: null, startedAt: iso(startedAt), updatedAt: iso(updatedAt), outcome, lead, steps, cast: { agents: [lead], people: [], partners: [], customers: [], ...cast }, waiting, value });
const step = (key, title, actor, status = "done", t = NOW - 30 * MIN) => ({ key, title, type: "task", status, actor, detail: null, at: iso(t) });
const CARDS = [
  card("WF-1", {
    lead: YOUSEF,
    title: "Triage: Fibre cut on LUS-WB-02 at 7.2 km",
    steps: [
      step("s1", "Correlate the alarms and confirm the root cause", { kind: "agent", name: "Yousef", key: "operations" }, "done", NOW - 60 * MIN),
      step("s2", "Dispatch the nearest splicing crew", { kind: "partner", name: "Gulf FiberWorks Dispatch Agent", org: "Gulf FiberWorks", via: { key: "transport", name: "Karim" } }, "done", NOW - 55 * MIN),
      step("s3", "Email Ali Al-Hajri: Fibre cut on LUS-WB-02", { kind: "customer", name: "Ali Al-Hajri", org: "Ministry of Interior (MoI)", via: { key: "x_rania", name: "Rania" } }, "running", NOW - 50 * MIN),
      { ...step("plan-s4", "Dynamics 365: Triage", { kind: "agent", name: "Yousef", key: "operations" }, "pending", null), planned: true },
    ],
    cast: { agents: [YOUSEF, KARIM, RANIA], partners: [{ name: "Gulf FiberWorks Dispatch Agent", org: "Gulf FiberWorks" }], customers: [{ name: "Ali Al-Hajri", org: "Ministry of Interior (MoI)" }] },
  }),
  card("WF-2", {
    lead: ZIAD,
    status: "awaiting_approval",
    title: "Fix it before it breaks: WB-MS-01",
    steps: [step("s4", "Approval: Purchase order to Gulf FiberWorks", { kind: "person", name: "Mariam Al-Sulaiti", org: "QNBN", via: { key: "x_ziad", name: "Ziad" } }, "waiting", NOW - 20 * MIN)],
    cast: { agents: [ZIAD], people: [{ name: "Mariam Al-Sulaiti", role: "Duty NOC Manager" }] },
    waiting: [{ stepKey: "s4", kind: "approval", title: "Ziad asks to approve the purchase order", who: "Mariam Al-Sulaiti", actions: { approve: "approve", decline: "reject" } }],
  }),
  card("WF-3", { lead: YOUSEF, status: "completed", title: "Resolve the conflict: Both paths of UGN-MOI-P01", outcome: "Resolved: CR-26-1987 to Thu 10 Dec 00:30–04:30", updatedAt: NOW - 90 * MIN, value: { revenueProtectedQar: 431_000, revenueRecoveredQar: 0, creditsAvoidedQar: 86_200, daysSaved: 0, hoursReturned: 2 }, cast: { people: [{ name: "Khalid Al-Marri", role: "Duty Field Engineer" }], customers: [{ name: "Ali Al-Hajri", org: "Ministry of Interior (MoI)" }] } }),
  card("WF-OLD", { lead: KARIM, status: "completed", startedAt: NOW - 3 * DAY, updatedAt: NOW - 3 * DAY, outcome: "An old dispatch" }),
];
const CREW = W.crewOf(AGENTS);

test("the board: one card per agent the NOC works with: its work now, its missions, who is in the loop, what waits and what it delivered", () => {
  assert.deepEqual(CREW.map((m) => m.name), ["Yousef", "Karim", "Layla", "Rania", "Amira", "Sam", "Aya", "Basel", "Ziad", "Hana"]);
  assert.ok(CREW.filter((m) => m.specialist).every((m) => m.portrait?.startsWith("/agents/")));
  const board = W.crewBoard(CARDS, { crew: CREW, now: NOW, watch: { aya: "Watching the twin: 56 cables, 0 degrading" } });
  const by = Object.fromEntries(board.map((a) => [a.name, a]));
  assert.equal(by.Yousef.running, 1);
  assert.equal(by.Yousef.completed, 1);
  assert.equal(by.Yousef.outcomes[0].text, "Resolved: CR-26-1987 to Thu 10 Dec 00:30–04:30");
  assert.equal(by.Yousef.value.creditsAvoidedQar, 86_200);
  assert.equal(by.Rania.now.text, "Email Ali Al-Hajri: Fibre cut on LUS-WB-02", "Rania's own step under way");
  assert.equal(by.Rania.now.missionId, "WF-1");
  assert.deepEqual(by.Rania.customers.map((c) => c.name), ["Ali Al-Hajri"]);
  assert.equal(by.Ziad.waiting.length, 1);
  assert.equal(by.Ziad.waiting[0].missionId, "WF-2");
  assert.deepEqual(by.Ziad.waiting[0].actions, { approve: "approve", decline: "reject" });
  assert.equal(by.Ziad.people[0].name, "Mariam Al-Sulaiti");
  assert.equal(by.Karim.completed, 0, "a mission from three days ago is not today's");
  assert.equal(by.Aya.now.status, "watching");
  assert.equal(by.Aya.now.text, "Watching the twin: 56 cables, 0 degrading");
  assert.equal(by.Hana.now.text, W.NOC_CREW.find((m) => m.ref === "hr").watching);
});

test("the hand-offs: agent to partner, agent to client and agent to agent, newest first, nothing planned", () => {
  const list = W.handoffsOf(CARDS, { limit: 10 });
  const one = list.filter((h) => h.missionId === "WF-1");
  assert.deepEqual(one.map((h) => [h.from.name, h.to.name]), [["Rania", "Ali Al-Hajri"], ["Karim", "Gulf FiberWorks Dispatch Agent"]]);
  assert.equal(one[0].to.kind, "customer");
  assert.equal(one[1].to.kind, "partner");
  assert.equal(one[1].after?.name, "Yousef", "Yousef handed the dispatch to Karim (agent to agent)");
  assert.equal(one[0].after?.name, "Karim", "then Karim to Rania");
  assert.ok(!list.some((h) => /Dynamics 365/.test(h.text)), "planned steps have not happened");
  assert.ok(list.every((h, i) => i === 0 || Date.parse(list[i - 1].at) >= Date.parse(h.at)));
  assert.ok(list.some((h) => h.missionId === "WF-2" && h.to.name === "Mariam Al-Sulaiti"), "Ziad hands the purchase order to the duty manager");
});

test("what the AI workforce did this shift: the missions in the window, their outcomes, the hours, the people and what waits for the incoming manager", () => {
  const shift = HO.shiftAt(NOW);
  const s = W.shiftSummary(CARDS, { from: shift.start, to: NOW, now: NOW });
  assert.deepEqual(s.counts, { missions: 3, completed: 1, running: 2, attention: 0 });
  assert.ok(!s.missions.some((m) => m.id === "WF-OLD"), "only the shift's missions");
  assert.equal(s.hoursReturned, 2);
  assert.equal(s.value.creditsAvoidedQar, 86_200);
  assert.deepEqual(s.waiting.map((w) => w.missionId), ["WF-2"]);
  assert.ok(s.cast.partners.includes("Gulf FiberWorks Dispatch Agent") && s.cast.people.includes("Mariam Al-Sulaiti") && s.cast.customers.includes("Ali Al-Hajri"));
  assert.equal(s.outcomes[0].text, "Resolved: CR-26-1987 to Thu 10 Dec 00:30–04:30");
  const sentence = W.shiftSentence(s);
  assert.match(sentence, /^3 missions \(1 completed, 2 under way\)/);
  assert.match(sentence, /2 hours returned/);
  assert.match(sentence, /QAR 86,200 of service credits avoided/);
  assert.match(sentence, /1 approval waiting for you/);
  assert.equal(W.shiftSentence(W.shiftSummary([], { from: shift.start, to: NOW, now: NOW })), "The AI workforce ran no mission in this shift.");
});

test("the AI workforce tab and the video wall's panel, from the same mission cards", () => {
  const b = W.boardOf(CARDS, { crew: CREW, now: NOW, sentenceOf: (c) => `Sentence: ${c.title}` });
  assert.equal(b.shift.manager.name, HO.shiftAt(NOW).manager.name, "the duty NOC manager from the rota");
  assert.ok(b.shift.roster.length >= 2 && b.shift.nextHandover.incoming);
  assert.equal(b.crew.length, 10);
  assert.deepEqual(b.totals, { running: 2, completed: 1, needsAttention: 0, waitingOnPeople: 1, agentsWorking: 4, people: 2, partners: 1, customers: 1 });
  assert.equal(b.value.creditsAvoidedQar, 86_200);
  assert.deepEqual(b.waiting.map((w) => [w.missionId, w.agent]), [["WF-2", "Ziad"]]);
  assert.equal(b.outcomes[0].text, "Sentence: Resolve the conflict: Both paths of UGN-MOI-P01");
  assert.ok(b.handoffs.length >= 3);
  const p = W.wallPanelOf(CARDS, { crew: CREW, now: NOW });
  assert.deepEqual(p.working.map((a) => a.name), ["Yousef", "Karim", "Rania", "Ziad"], "the agents working, in the crew's order");
  assert.equal(p.working.find((a) => a.name === "Rania").now, "Email Ali Al-Hajri: Fibre cut on LUS-WB-02");
  assert.deepEqual(p.waiting.map((w) => w.who), ["Mariam Al-Sulaiti"], "the people waiting");
  assert.deepEqual(p.partners, ["Gulf FiberWorks Dispatch Agent"], "the partners engaged");
  assert.deepEqual([p.completed, p.running, p.hoursReturned], [1, 2, 2]);
  assert.equal(p.latest.missionId, "WF-3");
});

// ---------- the handover's section ----------
function handoverTwin() {
  const segments = NETWORK.segments.map((s) => ({ id: s.id, name: s.name, tier: s.tier, status: "ok", faultKm: null, circuits: 4, critical: 1 }));
  const sensors = Object.fromEntries(NETWORK.sites.map((s) => [s.id, { temperature: 23, mains: true, battery: 100, load: 50 }]));
  return { view: () => ({ segments, sites: NETWORK.sites.map((s) => ({ id: s.id, status: "ok" })), closures: [], incidents: [], kpis: { cables: segments.length, down: 0, rerouted: 0 }, reroutes: [] }), live: () => ({ sensors }) };
}
const HANDOVER_RECORDS = { tickets: () => ({ items: [] }), jobs: () => [], incidents: () => [], permits: () => [], qos: () => ({ r6: { value: 0.94, target: 0.9, faults: 120 } }) };

test("the handover: \"What the AI workforce did this shift\" is written into it, its print view, its email and its Teams card", async () => {
  const sources = { twin: handoverTwin(), records: HANDOVER_RECORDS, works: { items: [], conflicts: [], freezes: [] }, approvals: [], missions: [], cards: CARDS };
  const h = await HO.shiftHandover.generate({ now: NOW, sources, trigger: "on demand", by: "Test" });
  assert.ok(h.workforce, "the section is written");
  assert.equal(h.workforce.counts.missions, 3);
  assert.equal(h.workforce.from, iso(HO.nextSlot(NOW).outgoing.start));
  assert.match(h.workforce.sentence, /3 missions/);
  const html = HO.shiftHandover.printHtml(h.id);
  assert.match(html, /What the AI workforce did this shift/);
  assert.match(html, /Resolve the conflict: Both paths of UGN-MOI-P01/);
  assert.match(html, /Waiting for you \(1\)/);
  const email = HO.handoverEmail(h);
  const block = email.blocks.find((b) => b.title === "What the AI workforce did this shift");
  assert.ok(block && block.items[0] === h.workforce.sentence);
  assert.ok(email.blocks.some((b) => b.type === "callout" && /waiting for you/.test(b.title)));
  assert.ok(HO.handoverNotice(h).facts.some(([k, v]) => k === "AI workforce this shift" && /3 missions/.test(v)));
  // Without the missions (the tests' sources without cards): no section, the handover as before.
  const plain = await HO.shiftHandover.generate({ now: NOW + MIN, sources: { ...sources, cards: undefined }, trigger: "on demand" });
  assert.equal(plain.workforce, null);
  assert.doesNotMatch(HO.shiftHandover.printHtml(plain.id), /What the AI workforce did this shift/);
});

// ---------- the consoles' views ----------
test("the alarm console: every root cause carries its context and the AI workforce's missions on it", async () => {
  const v = await alarmConsole({ minutes: 60, now: NOW, state: twinView([FIXTURES.cut]) });
  assert.ok(v.groups.length > 0);
  for (const g of v.groups) {
    assert.deepEqual(g.context, groupContext(g));
    assert.ok(Array.isArray(g.missions));
    assert.equal(g.triage, null);
  }
  const cut = v.groups.find((g) => g.incident?.id === FIXTURES.cut.id);
  assert.deepEqual([cut.context.kind, cut.context.id], ["incident", FIXTURES.cut.id], "a cut shares its context with its war room");
});

test("Ask: noc_workforce says what the AI workforce is doing in the NOC, and what it did this shift", async () => {
  const ctx = { cite: (ref) => ({ id: "S1", ...ref }) };
  const out = await views.noc_workforce.run({}, ctx);
  assert.equal(out.output.agents.length, 10);
  assert.ok(out.output.shift.dutyNocManager);
  assert.ok(out.output.agents.every((a) => a.now));
  assert.equal(out.visuals[0].type, "kpis");
  const yousef = await views.noc_workforce.run({ search: "yousef" }, ctx);
  assert.equal(yousef.output.agents.length, 1);
  const shift = await views.noc_workforce.run({ status: "shift" }, ctx);
  assert.match(shift.output.summary, /mission/);
  assert.match(views.noc_workforce.describe, /^noc_workforce: /);
});

test("nothing touched the live twin or the real data folder", () => {
  assert.deepEqual(mtimes(), liveBefore);
  assert.ok(fs.readdirSync(DIR).some((f) => f.startsWith("noc-changes")), "the calendar's state is in the test's folder");
});
