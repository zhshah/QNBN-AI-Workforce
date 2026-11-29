// The major-incident war room (server/noc/war-room.js) and its reason-for-outage report and damage claim
// (server/noc/rfo.js): impact by restoration priority on a fixture of the network twin, the SLA annex's credit maths,
// the runbook's stages with their timers and the agents' accelerated clock, and the documents. Nothing here touches the
// live twin, the real data folder, email, the alarms or the AI model: every side effect goes to a fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "noc-war-room-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_FILE = path.join(DIR, "qnbn.json");
process.env.NOC_DATA_DIR = DIR;
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const LIVE_TWIN_FILE = path.join(import.meta.dirname, "..", "data", "network-twin.json");
const liveTwinMtime = fs.existsSync(LIVE_TWIN_FILE) ? fs.statSync(LIVE_TWIN_FILE).mtimeMs : null;
const LIVE_STATE_FILE = path.join(import.meta.dirname, "..", "data", "noc-war-room.json");
const liveStateMtime = fs.existsSync(LIVE_STATE_FILE) ? fs.statSync(LIVE_STATE_FILE).mtimeMs : null;

const { NETWORK, networkAlong, networkRoute, networkTwin } = await import("../server/network-twin.js");
const liveIncidents = () => JSON.stringify(networkTwin.view().incidents.map((i) => [i.id, i.status, i.target]));
const liveBefore = liveIncidents();
const { qnbn } = await import("../server/qnbn.js");
await qnbn.load();
const W = await import("../server/noc/war-room.js");
const R = await import("../server/noc/rfo.js");
const { serviceCredit } = await import("../server/qnbn-data.js");

const H = 3_600_000;
const MIN = 60_000;
const CIRCUIT = Object.fromEntries(NETWORK.circuits.map((c) => [c.id, c]));
const SEGMENT = Object.fromEntries(NETWORK.segments.map((s) => [s.id, s]));
const toRad = (d) => (d * Math.PI) / 180;
const km = ([a, b], [c, d]) => 6371 * 2 * Math.asin(Math.sqrt(Math.sin(toRad(c - a) / 2) ** 2 + Math.cos(toRad(a)) * Math.cos(toRad(c)) * Math.sin(toRad(d - b) / 2) ** 2));

/** The twin's view() with `cut` cut at `at` km, built from NETWORK the way the twin works it out (never the live twin). */
function fixture({ cut = null, at = null, openedAt = Date.parse("2026-11-23T12:24:00Z"), resolved = false } = {}) {
  const down = new Set(cut && !resolved ? [cut] : []);
  const circuits = NETWORK.circuits.map((c) => {
    if (!c.path.some((s) => down.has(s))) return { ...c, status: "up" };
    return { ...c, status: c.protection && !c.protection.some((s) => down.has(s)) ? "rerouted" : "down" };
  });
  const seen = new Set(["CO-WB", "CO-MS"]);
  const queue = [...seen];
  while (queue.length) {
    const here = queue.shift();
    for (const s of NETWORK.segments) {
      if (down.has(s.id) || (s.from !== here && s.to !== here)) continue;
      const next = s.from === here ? s.to : s.from;
      if (!seen.has(next)) seen.add(next) && queue.push(next);
    }
  }
  const byId = new Map(circuits.map((c) => [c.id, c]));
  const cells = NETWORK.cells.map((x) => {
    const circuit = x.circuit ? byId.get(x.circuit) : null;
    return { ...x, status: circuit ? circuit.status : !seen.has(x.hub) ? "down" : "up" };
  });
  const seg = cut ? SEGMENT[cut] : null;
  const point = seg ? networkAlong(seg.points, at).point : null;
  const coverage = { radiusKm: 1.5, cells: NETWORK.hexes.map((h) => [h.lat, h.lon, h.homes, h.takeup, down.size && (!seen.has(h.hub) || km([h.lat, h.lon], point) < 1.5) ? 1 : 0]) };
  const reroute = seg ? networkRoute(seg.from, seg.to, new Set([cut])) : null;
  const mine = circuits.filter((c) => seg && c.path.includes(cut));
  const incident = seg
    ? {
        id: `NI-${cut.replace(/-/g, "").slice(0, 6)}`,
        at: new Date(openedAt).toISOString(),
        status: resolved ? "resolved" : "active",
        kind: "cut",
        label: "Fibre cut",
        target: cut,
        lat: point[0],
        lon: point[1],
        km: at,
        title: `Fibre cut on ${cut} at ${at} km`,
        reroute: reroute ? { segments: reroute.segments, km: reroute.km, points: reroute.points } : null,
        impact: { down: mine.filter((c) => c.status === "down").map((c) => c.id), rerouted: mine.filter((c) => c.status === "rerouted").map((c) => c.id), clients: [...new Set(mine.map((c) => c.client))] },
        alarm: `CRITICAL ALARM · RFTS/OTDR (Live Operations): LOS on trunk ${cut}, ${seg.fibres} fibres. OTDR break at ${at} km.`,
      }
    : null;
  return {
    incidents: incident ? [incident] : [],
    circuits: circuits.map(({ id, client, type, bandwidth, criticality, status, path: p, protection }) => ({ id, client, type, bandwidth, criticality, status, path: p, protection })),
    segments: NETWORK.segments.map((s) => ({ id: s.id, status: down.has(s.id) ? "cut" : "ok", faultKm: s.id === cut ? at : null })),
    cells,
    coverage,
  };
}

/** A twin that only ever lives in this test: its view is a fixture; restore() records the call and resolves the cut. */
class FakeTwin extends EventEmitter {
  restored = [];
  constructor(state) {
    super();
    this.state = state;
  }
  view() {
    return this.state;
  }
  async restore(target) {
    this.restored.push(target);
    const incident = this.state.incidents.find((i) => i.target === target);
    this.state = { ...fixture({ cut: target, at: incident.km, openedAt: Date.parse(incident.at), resolved: true }) };
    this.emit("incident", { type: "resolved", incident: { ...incident, status: "resolved" } });
    return { restored: target, incidents: [incident.id] };
  }
}

function harness({ cut = "LUS-WB-02", at = 7.05, openedAt = Date.parse("2026-11-23T12:24:00Z") } = {}) {
  let clock = openedAt + 40_000;
  const twin = new FakeTwin(fixture({ cut, at, openedAt }));
  const sent = [];
  const raised = [];
  const operators = [];
  const wr = new W.WarRoom({
    now: () => clock,
    twin,
    snapshot: () => twin.view(),
    file: path.join(DIR, `war-room-${cut}-${Math.round(Math.random() * 1e9)}.json`),
    mailer: { send: async (spec) => (sent.push(spec), { id: `M-${sent.length}`, status: "preview", reason: "No sending mailbox is set up" }) },
    alarms: { raise: async (alarm) => (raised.push(alarm), { id: "ALM-TEST01", missionId: "WF-TEST01", statusText: "Yousef started the runbook (mission WF-TEST01)" }) },
    workflows: { get: () => null },
    mesh: null,
    otdr: null,
    storm: null,
    representatives: (clientId) => [{ id: `CT-${clientId}`, name: "Duty Representative", role: "NOC duty engineer", kind: "technical", primary: true, email: "rep@example.invalid" }],
    person: () => null,
    agentKey: () => "concierge",
    publicBase: null,
    scenarioOf: () => null,
    ai: false,
  });
  return {
    wr,
    twin,
    sent,
    raised,
    operators,
    asOperator: (fn) => (operators.push("as"), fn()),
    advance: (ms) => (clock += ms),
    now: () => clock,
  };
}

test("impact: a Lusail trunk cut, grouped by restoration priority with each circuit's backup state", () => {
  const snap = fixture({ cut: "LUS-WB-02", at: 7.05 });
  const impact = W.incidentImpact(snap.incidents[0], snap);
  assert.deepEqual(impact.groups.map((g) => g.key), ["life-safety", "backhaul", "enterprise"]);
  const group = (key) => impact.groups.find((g) => g.key === key).circuits.map((c) => c.id).sort();
  assert.deepEqual(group("life-safety"), ["ASH-ITS-2", "HMC-LUS-HC"]);
  assert.deepEqual(group("backhaul"), ["OOR-5G-LUS", "VFQ-LUS-06"]);
  assert.deepEqual(group("enterprise"), ["MOEHE-SCH-N1", "QE-RL-01", "SC-ABS-01"]);
  const row = (id) => impact.circuits.find((c) => c.id === id);
  assert.equal(row("ASH-ITS-2").state, "down");
  assert.match(row("ASH-ITS-2").backup, /no diverse route/);
  assert.equal(row("HMC-LUS-HC").state, "rerouted");
  assert.match(row("HMC-LUS-HC").backup, /LUS-RY-01 → RY-WB-01/);
  assert.equal(impact.totals.down, 3);
  assert.equal(impact.totals.rerouted, 4);
  assert.equal(impact.totals.clients, new Set(NETWORK.circuits.filter((c) => c.path.includes("LUS-WB-02")).map((c) => c.client)).size);
  // Down circuits first in every group; the life-safety group leads the clients.
  assert.equal(impact.groups[0].circuits[0].state, "down");
  assert.equal(impact.clients[0].group, "life-safety");
  // 5G sites: the ones each backhaul circuit carries; homes: the fibre-to-the-home cells cut off around the break.
  assert.equal(impact.cells.offAir, NETWORK.cells.filter((c) => c.circuit === "VFQ-LUS-06").length);
  assert.equal(impact.cells.rerouted, NETWORK.cells.filter((c) => c.circuit === "OOR-5G-LUS").length);
  assert.ok(impact.cells.byOperator.some((o) => o.operator === "Vodafone Qatar" && o.offAir > 0));
  const homes = snap.coverage.cells.filter((h) => h[4] === 1 && km([h[0], h[1]], [snap.incidents[0].lat, snap.incidents[0].lon]) < 1.5).reduce((s, h) => s + h[2], 0);
  assert.equal(impact.homes, homes);
  assert.ok(impact.homes > 0, "homes behind the break");
  // A cable with every circuit protected: nothing down, the life-safety circuits on their diverse route.
  const core = fixture({ cut: "WB-MS-01", at: 2.6 });
  const coreImpact = W.incidentImpact(core.incidents[0], core);
  assert.deepEqual(coreImpact.circuits.filter((c) => c.state === "down").map((c) => c.id).sort(), ["MSH-SMART-02", "QM-MIA-01"]);
  assert.ok(coreImpact.groups.find((g) => g.key === "life-safety").circuits.every((c) => c.state === "rerouted"));
});

test("credits: the SLA annex's 5/10/15/20% bands against each circuit's repair target", () => {
  assert.equal(W.slaProfileOf(CIRCUIT["QE-RL-01"]), "Critical");
  assert.equal(W.slaProfileOf(CIRCUIT["VFQ-LUS-06"]), "Enhanced");
  assert.equal(W.slaProfileOf(CIRCUIT["QIIB-DR-01"]), "Enhanced");
  assert.equal(W.slaProfileOf(CIRCUIT["QM-MIA-01"]), "Standard");
  const qe = CIRCUIT["QE-RL-01"];
  const t0 = Date.parse("2026-11-23T12:00:00Z");
  const at = (hours) => W.circuitCredit(qe, t0, t0 + hours * H);
  assert.equal(at(6).amount, 0, "repaired inside its 6-hour Critical target");
  assert.equal(at(6 + 1 / 60).amount, Math.round(qe.monthlyQar * 0.05));
  assert.equal(at(8).share, 0.05, "2 hours late is still the 5% band");
  assert.equal(at(8 + 1 / 60).share, 0.1);
  assert.equal(at(10 + 1 / 60).share, 0.15);
  assert.equal(at(14 + 1 / 60).amount, Math.round(qe.monthlyQar * 0.2));
  for (const h of [6.5, 9, 11, 20]) assert.equal(at(h).amount, serviceCredit(qe.monthlyQar, h - 6).amount, `matches the annex's own rule at ${h} h`);
  // Enhanced: 12 calendar hours.
  const vf = CIRCUIT["VFQ-LUS-06"];
  assert.equal(W.circuitCredit(vf, t0, t0 + 12 * H).amount, 0);
  assert.equal(W.circuitCredit(vf, t0, t0 + 15 * H).amount, Math.round(vf.monthlyQar * 0.1));
  // Standard: 24 working hours, Sunday to Thursday. A fault on Thursday at 10:00 in Doha is due on Sunday at 10:00.
  const qm = CIRCUIT["QM-MIA-01"];
  const thursday = Date.parse("2026-11-26T07:00:00Z");
  const sunday10 = Date.parse("2026-11-29T07:00:00Z");
  assert.equal(W.creditSteps(qm, thursday)[0].at, sunday10, "the weekend does not count");
  assert.equal(W.circuitCredit(qm, thursday, sunday10 - MIN).amount, 0);
  assert.equal(W.circuitCredit(qm, thursday, sunday10 + 1.5 * H).amount, Math.round(qm.monthlyQar * 0.05));
  assert.equal(W.circuitCredit(qm, thursday, sunday10 + 6 * H).amount, Math.round(qm.monthlyQar * 0.15));
  const steps = W.creditSteps(qe, t0);
  assert.deepEqual(steps.map((s) => (s.at - t0) / H), [6, 8, 10, 14]);
  assert.deepEqual(steps.map((s) => s.share), [0.05, 0.1, 0.15, 0.2]);
});

test("room: credits now and at the ETA tick on the room's clock", () => {
  const snap = fixture({ cut: "LUS-WB-02", at: 7.05 });
  const room = W.newRoom(snap.incidents[0], { snapshot: snap });
  const opened = Date.parse(room.openedAt);
  const fresh = W.roomView(room, snap, { now: opened + 5 * MIN });
  assert.equal(fresh.credits.now, 0);
  assert.deepEqual(fresh.credits.circuits.map((c) => c.id).sort(), ["ASH-ITS-2", "QE-RL-01", "VFQ-LUS-06"]);
  assert.equal(fresh.credits.cap, ["ASH-ITS-2", "QE-RL-01", "VFQ-LUS-06"].reduce((s, id) => s + Math.round(CIRCUIT[id].monthlyQar * 0.2), 0));
  assert.equal(fresh.credits.next.share, 0.05, "the next step is the first band");
  assert.equal(Date.parse(fresh.credits.next.at), opened + 6 * H, "a Critical circuit's 6-hour target comes first");
  // Seven hours on with nothing done: the critical circuits are an hour late; the ETA keeps moving out.
  const late = W.roomView(room, snap, { now: opened + 7 * H });
  const ash = late.credits.circuits.find((c) => c.id === "ASH-ITS-2");
  assert.equal(ash.now.amount, Math.round(CIRCUIT["ASH-ITS-2"].monthlyQar * 0.05));
  assert.ok(late.credits.atEta >= late.credits.now, "the ETA is later than now: its credits are at least today's");
  assert.equal(late.stage.key, "acknowledged");
  assert.ok(late.stages.find((s) => s.key === "acknowledged").late, "acknowledgement far past its 15 minutes");
});

test("stages, timers and the agents' clock: the whole runbook, the twin restored once", async () => {
  const h = harness();
  const list = await h.wr.list();
  assert.equal(list.active.length, 1);
  const id = list.active[0].id;
  assert.equal(list.active[0].stage.key, "acknowledged");
  assert.equal(list.quick.length, 3);
  assert.ok(list.quick.find((q) => q.target === "LUS-WB-02").permit, "the Lusail cut has a dig permit at the break");
  // A person acknowledges after 3 minutes, then locates it 20 minutes later (over its 15-minute target).
  h.advance(3 * MIN);
  let v = await h.wr.stage(id, { by: "Dr. Mariam Al-Sulaiti" });
  const ack = v.stages.find((s) => s.key === "acknowledged");
  assert.equal(ack.state, "done");
  assert.ok(Math.abs(ack.durationMin - (3 * MIN + 40_000) / MIN) < 0.05, `took ${ack.durationMin} min`);
  assert.equal(ack.late, false);
  assert.equal(ack.dueMet, true, "P1 response within 15 minutes");
  h.advance(20 * MIN);
  v = await h.wr.stage(id, { by: "Yousef" });
  assert.equal(v.stages.find((s) => s.key === "located").late, true);
  assert.equal(v.stage.key, "dispatched");
  await assert.rejects(h.wr.stage(id, { stage: "rfo" }), /reason-for-outage/);
  // "Let the agents run it": no mission is running, so the alarm is raised again, as the person who asked.
  v = await h.wr.autopilot(id, { on: true, by: "Dr. Mariam Al-Sulaiti", asOperator: h.asOperator });
  assert.equal(h.raised.length, 1);
  assert.equal(h.operators.length, 1);
  assert.match(h.raised[0].text, /LOS on trunk LUS-WB-02/);
  assert.equal(v.mission.id, "WF-TEST01");
  assert.ok(v.autopilot.on && v.clock.speed >= 12 && v.clock.speed <= 150, `speed ×${v.clock.speed}`);
  const realStart = h.now();
  let ticks = 0;
  while ((await h.wr.get(id)).status === "active" && ticks < 600) {
    h.advance(2000);
    await h.wr.tick();
    ticks++;
  }
  await h.wr.idle();
  v = await h.wr.get(id);
  assert.equal(v.status, "restored");
  assert.deepEqual(h.twin.restored, ["LUS-WB-02"], "the twin is restored once, at the restored stage");
  const realMin = (h.now() - realStart) / MIN;
  assert.ok(realMin >= 3 && realMin <= 7, `the agents took ${realMin.toFixed(1)} real minutes`);
  const repMin = (Date.parse(v.restoredAt) - Date.parse(v.openedAt)) / MIN;
  assert.ok(repMin >= 180 && repMin <= 420, `the restoration stands for ${Math.round(repMin)} minutes`);
  const done = v.stages.filter((s) => s.key !== "rfo");
  assert.ok(done.every((s) => s.at), "every stage up to the restoration is recorded");
  for (let i = 1; i < done.length; i++) assert.ok(Date.parse(done[i].at) >= Date.parse(done[i - 1].at), `${done[i].key} after ${done[i - 1].key}`);
  assert.equal(v.stage.key, "rfo", "the report is the stage left");
  assert.equal(v.splicing.done, v.splicing.total);
  assert.equal(v.splicing.total, 288);
  // Splicing in criticality order: life-safety, then mobile backhaul, then enterprise.
  const order = ["Life-safety & critical government", "Operators' mobile backhaul", "Enterprise & other clients"].map((label) => v.events.findIndex((e) => e.text.startsWith(`${label} spliced`)));
  assert.ok(order.every((i) => i >= 0) && order[0] < order[1] && order[1] < order[2], `group events ${order}`);
  const backAt = (cid) => Date.parse(v.impact.circuits.find((c) => c.id === cid).backAt);
  assert.ok(backAt("ASH-ITS-2") < backAt("VFQ-LUS-06") && backAt("VFQ-LUS-06") < backAt("QE-RL-01"));
  // Comms: the first notice and the restoration notice by email, the 30-minute updates on the trouble tickets, the CRA.
  const updates = v.comms.updates;
  assert.equal(updates[0].channel, "email");
  assert.ok(updates.filter((u) => u.channel === "portal").length >= 4, "P1 updates every 30 minutes");
  assert.ok(updates.at(-1).final && updates.at(-1).channel === "email");
  for (let i = 1; i < updates.length; i++) assert.ok(Date.parse(updates[i].at) - Date.parse(updates[i - 1].at) <= 30 * MIN + 1000, "no gap over 30 minutes");
  assert.equal(v.comms.cra.length, 1, "UGN and life-safety circuits: the CRA is told");
  const clients = v.impact.clients.length;
  assert.equal(h.sent.filter((m) => m.kind === "incident-update").length, clients * 2);
  assert.equal(h.sent.filter((m) => m.kind === "regulatory").length, 1);
  assert.ok(h.sent.every((m) => m.subject && m.blocks?.length));
  assert.ok(v.events.some((e) => /Director of Operations/.test(e.text)) && v.events.some((e) => /CEO office/.test(e.text)), "P1 escalations at 1 and 2 hours");
  assert.ok(v.a2a.some((x) => x.direction === "in" && /EXC-\d{2}-\d{4}/.test(x.reference)), "Ashghal's emergency permit");
  assert.ok(v.rfo && v.rfo.number.startsWith("RFO-"), "the agents drafted the RFO");
  // Credits: nothing late (the critical circuits came back in about two hours).
  assert.equal(v.credits.now, 0);
  assert.ok(v.credits.circuits.every((c) => c.restoredAt));
  // Nothing is left for the agents; the state is in the test's folder only.
  await assert.rejects(h.wr.autopilot(id, { on: true }), /restored/);
});

test("RFO and damage claim: the documents carry the incident, the root cause and the credits", async () => {
  const h = harness();
  const id = (await h.wr.list()).active[0].id;
  await assert.rejects(h.wr.prepareRfo(id), /follows the restoration/);
  const draft = await h.wr.rfoDocument(id);
  assert.match(draft, /DRAFT/);
  // A slow manual restoration (8 h 30 min): the critical circuits are late and earn credits.
  h.advance(8.5 * H);
  const v = await h.wr.stage(id, { stage: "restored", by: "Dr. Mariam Al-Sulaiti" });
  assert.equal(v.status, "restored");
  assert.deepEqual(h.twin.restored, ["LUS-WB-02"]);
  const qe = v.credits.circuits.find((c) => c.id === "QE-RL-01");
  assert.equal(qe.now.share, 0.1, "2 h 31 min late on a 6-hour target: 10%");
  assert.equal(qe.now.amount, Math.round(CIRCUIT["QE-RL-01"].monthlyQar * 0.1));
  const model = await h.wr.rfoData(id);
  assert.equal(model.ref, id);
  assert.equal(model.rootCause.permit.id, "DP-26-4644");
  assert.equal(model.rootCause.contractor, "Lusail Infra Contractors");
  assert.match(model.rootCause.manhole.manhole, /^MH-/);
  assert.equal(model.totals.creditsQar, v.credits.now);
  assert.ok(model.totals.creditsQar > 0);
  assert.equal(model.clients.length, v.impact.clients.length);
  const html = await h.wr.rfoDocument(id);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<\/html>$/);
  for (const text of [id, "DP-26-4644", "Lusail Infra Contractors", model.rootCause.manhole.manhole, "Service credits", "QE-RL-01", "Dr. Mariam Al-Sulaiti", "Corrective actions", "Preventive actions", "<svg class=\"otdr\"", "Print or save as PDF", "/brand/qnbn-wordmark.png", "@media print"]) assert.ok(html.includes(text), `the report shows ${text}`);
  assert.ok(html.includes(R.esc(`QAR ${model.totals.creditsQar.toLocaleString("en-US")}`)), "the credits total");
  const mine = await h.wr.rfoDocument(id, { client: "ACC-VODAFONE" });
  assert.ok(mine.includes("VFQ-LUS-06") && !mine.includes("OOR-5G-LUS"), "a client's own report shows only its circuits");
  // The claim: numbered after QNBN's claims, the repair at the framework rates plus the credits paid.
  const before = qnbn.claims().items.map((c) => Number(c.id.split("-")[2]));
  const { claim, href } = await h.wr.raiseClaim(id, { by: "Basel" });
  assert.match(claim.id, /^DC-\d{2}-\d{3}$/);
  assert.ok(Number(claim.id.split("-")[2]) > Math.max(0, ...before));
  assert.equal(claim.claimQar, claim.repairQar + claim.creditsQar + claim.investigationQar);
  assert.equal(claim.creditsQar, model.totals.creditsQar);
  assert.equal(claim.repairQar, claim.lines.reduce((s, l) => s + l.amount, 0));
  assert.ok(claim.lines.some((l) => l.code === "SP-02" && l.quantity === 576), "288 fibres at two joints");
  assert.equal(href, `/api/noc/warroom/${id}/claim`);
  const sample = qnbn.claims().items[0];
  for (const key of Object.keys(sample).filter((k) => !["status", "ownerName"].includes(k))) assert.ok(key in claim.record, `the claim record has ${key}`);
  assert.deepEqual(h.wr.claims().items.map((c) => c.id), [claim.id]);
  const letter = await h.wr.claimDocument(id);
  for (const text of [claim.id, "Lusail Infra Contractors", "DP-26-4644", R.esc(`QAR ${claim.claimQar.toLocaleString("en-US")}`), "Yours faithfully", "Latifa Al-Mohannadi"]) assert.ok(letter.includes(text), `the letter shows ${text}`);
  // Sending the RFO closes the incident: every client gets its report.
  const before2 = h.sent.length;
  const sent = await h.wr.sendRfo(id, { by: "Dr. Mariam Al-Sulaiti" });
  assert.equal(sent.view.status, "closed");
  assert.equal(sent.rfo.approvedBy, "Dr. Mariam Al-Sulaiti");
  assert.equal(h.sent.length - before2, v.impact.clients.length);
  assert.ok(h.sent.slice(before2).every((m) => m.kind === "rfo" && m.subject.includes(sent.rfo.number)));
  await assert.rejects(h.wr.sendRfo(id), /was sent/);
});

test("records: a past major incident's RFO from QNBN's records, and the AI's views", async () => {
  const h = harness({ cut: "KH-RL-01", at: 14 });
  const past = qnbn.incidents().find((i) => i.status !== "open" && i.segment);
  assert.ok(past, "QNBN's records hold past major incidents");
  const html = await h.wr.rfoDocument(past.id);
  assert.ok(html.includes(past.id) && html.includes(`RFO-${past.id.slice(3)}`));
  const list = await h.wr.list();
  assert.ok(list.recent.some((r) => r.mi === past.id || r.source === "records"));
  const cited = [];
  const ctx = { cite: (x) => (cited.push(x), `[${cited.length}]`) };
  const answer = await h.wr.aiView({}, ctx);
  assert.equal(answer.output.open.length, 1);
  assert.equal(answer.output.open[0].cable, "KH-RL-01");
  assert.ok(answer.visuals.some((x) => x.type === "map") && answer.visuals.some((x) => x.type === "kpis"));
  const one = await h.wr.aiView({ id: list.active[0].id }, ctx);
  assert.ok(one.output.incident.circuitsDown >= 2, "QatarEnergy and Qatargas down");
  const rfo = await h.wr.aiRfo({ id: past.id }, ctx);
  assert.equal(rfo.output.incident, past.id);
  assert.ok(cited.length >= 3);
});

test("no live twin mutation, and the state stays in the test's folder", () => {
  assert.equal(liveIncidents(), liveBefore, "the live twin's incidents are untouched");
  assert.equal(fs.existsSync(LIVE_TWIN_FILE) ? fs.statSync(LIVE_TWIN_FILE).mtimeMs : null, liveTwinMtime);
  assert.equal(fs.existsSync(LIVE_STATE_FILE) ? fs.statSync(LIVE_STATE_FILE).mtimeMs : null, liveStateMtime);
  assert.ok(fs.readdirSync(DIR).some((f) => f.startsWith("war-room-")), "the rooms were saved in the temporary folder");
});
