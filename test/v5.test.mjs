// V5 unit tests: visual answers. The tools attach visuals built from the systems' own data (KPI tiles, maps, impact
// graphs, timelines, charts); the AI Orchestrator's answer places them with [[V1]] tags and ends with follow-up questions
// and jobs it could plan; a new conversation opens on a situation brief. Nothing here reaches Azure or the model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_FILE = path.join(os.tmpdir(), `qnbn-v5-${process.pid}.json`);
process.on("exit", () => fs.rmSync(process.env.QNBN_FILE, { force: true }));

const V = await import("../server/visuals.js");
const N = await import("../server/visuals-network.js");
const { NETWORK } = await import("../server/network-twin.js");
const { qnbn } = await import("../server/qnbn.js");
const { industry } = await import("../server/industry.js");
const { runReadTool } = await import("../server/assistant.js");
const { briefing } = await import("../server/orchestrator-briefing.js");
await qnbn.load();

const telecom = async (fn) => {
  industry.active = () => industry.pack("telecom");
  try {
    return await fn();
  } finally {
    delete industry.active;
  }
};
const inside = (bbox, [lat, lon]) => lon >= bbox[0] - 1e-6 && lat >= bbox[1] - 1e-6 && lon <= bbox[2] + 1e-6 && lat <= bbox[3] + 1e-6;
const tiles = V.kpiTiles("Tiles", [
  { label: "A", value: 3 },
  { label: "B", value: 0.42, format: "ratio" },
]);
const donut = V.donutOf("Shares", [
  ["x", 2],
  ["y", 1],
]);
const table = { type: "table", title: "Rows", columns: [{ name: "A", type: "string" }], rows: [{ A: "1" }] };

test("layout: [[V1]] places a visual where the answer put it, once; unknown ids and repeats are dropped", () => {
  const available = [
    { id: "V1", visual: tiles },
    { id: "V2", visual: donut },
  ];
  const r = V.layoutAnswer("**Seven complaints this week.**\n[[V1]]\nMost are about repair time [1].\n[[V9]]\n[[v2]]\n[[V1]]\nDone.", available);
  assert.deepEqual(
    r.blocks.map((b) => b.type),
    ["text", "visual", "text", "visual", "text"],
  );
  assert.deepEqual(r.placed, ["V1", "V2"]);
  assert.equal(r.blocks[1].visual.type, "kpis");
  assert.ok(!/\[\[/.test(r.text), "no tag left in the text");
  assert.match(r.text, /repair time \[1\]/, "citations stay");
});

test("layout: follow-ups and actions are read from [[next: …]] and [[act: …]], three at most, never shown as text", () => {
  const r = V.layoutAnswer('Answer.\n[[next: Which clients are hit? | "Show the permits" | Which clients are hit? | What about Lusail? | One more?]]\n[[act: Draft a patrol plan | Notify MoI]]', []);
  assert.deepEqual(r.followups, ["Which clients are hit?", "Show the permits", "What about Lusail?"]);
  assert.deepEqual(r.actions, ["Draft a patrol plan", "Notify MoI"]);
  assert.equal(r.text, "Answer.");
  assert.equal(V.stripTags("A [[V1]] b\n[[next: c]]"), "A  b");
});

test("layout: an answer that placed nothing gets the most telling visuals after its opening paragraph (none for a plan)", () => {
  const available = [
    { id: "V1", visual: table },
    { id: "V2", visual: donut },
    { id: "V3", visual: tiles },
    { id: "V4", visual: V.kpiTiles("Again", [{ label: "C", value: 1 }]) },
  ];
  const r = V.layoutAnswer("Headline.\n\nThe rest.", available);
  assert.deepEqual(
    r.blocks.map((b) => (b.type === "text" ? b.text : b.id)),
    ["Headline.", "V3", "V2", "The rest."],
    "KPI tiles first, then a chart; one of each kind, and no plain table when a chart was read",
  );
  assert.equal(V.layoutAnswer("Here is the plan.", available, { auto: 0 }).placed.length, 0);
  assert.equal(V.layoutAnswer("[[V1]][[V2]][[V3]][[V4]]", available, { max: 2 }).placed.length, 2);
});

test("layout: one map, tile set, impact graph or timeline per answer; a lone visual gets the best chart beside it", () => {
  const map = { type: "map", title: "M", bbox: [51, 25, 51.1, 25.1], lines: [], points: [], rings: [], legend: [] };
  const available = [
    { id: "V1", step: 0, visual: tiles },
    { id: "V2", step: 0, visual: donut },
    { id: "V3", step: 0, visual: table },
    { id: "V4", step: 1, visual: V.kpiTiles("Other", [{ label: "Z", value: 9 }]) },
    { id: "V5", step: 1, visual: map },
    { id: "V6", step: 2, visual: { ...map, title: "Second map" } },
  ];
  assert.deepEqual(V.layoutAnswer("A\n[[V1]]\n[[V4]]\n[[V5]]\n[[V6]]", available).placed, ["V1", "V5"], "a second tile set or map is left out");
  const lone = V.layoutAnswer("Headline.\n[[V1]]\nMore.", available);
  assert.deepEqual(
    lone.blocks.map((b) => b.id ?? b.text),
    ["Headline.", "V1", "V2", "More."],
    "the donut from the same tool joins the tiles; never a plain table",
  );
  assert.deepEqual(V.layoutAnswer("Plan.\n[[V1]]", available, { auto: 0 }).placed, ["V1"], "a plan shows only what it asked for");
});

test("builders: tiles without a value are dropped; donuts need two slices; timelines sort by time and keep now", () => {
  const t = V.kpiTiles("T", [{ label: "Empty", value: null }, { label: "NaN", value: Number.NaN }, { label: "Ok", value: 0, tone: "ok" }, { label: "Text", value: "Healthy", tone: "nope" }]);
  assert.deepEqual(
    t.items.map((i) => [i.label, i.format, i.tone]),
    [
      ["Ok", "int", "ok"],
      ["Text", "text", null],
    ],
  );
  assert.equal(V.kpiTiles("None", [{ label: "x", value: undefined }]), null);
  assert.equal(V.donutOf("One", [["a", 3]]), null);
  const tl = V.timelineOf("T", [
    { label: "later", start: "2026-11-02T10:00:00Z" },
    { label: "earlier", start: "2026-11-01T10:00:00Z", end: "2026-11-01T09:00:00Z" },
    { label: "bad date", start: "soon" },
  ]);
  assert.deepEqual(
    tl.items.map((i) => i.label),
    ["earlier", "later"],
  );
  assert.equal(tl.items[0].end, undefined, "an end before the start is dropped");
  assert.ok(Date.parse(tl.now));
});

test("timelines keep the twelve items nearest to now, so what is coming is never crowded out by the past", () => {
  const now = Date.parse("2026-10-28T12:00:00Z");
  const day = 86_400_000;
  const past = Array.from({ length: 20 }, (_, i) => ({ label: `past ${i}`, start: new Date(now - (i + 2) * day).toISOString() }));
  const coming = Array.from({ length: 4 }, (_, i) => ({ label: `coming ${i}`, start: new Date(now + (i + 1) * day).toISOString() }));
  const ongoing = { label: "ongoing", start: new Date(now - 40 * day).toISOString(), end: new Date(now + 40 * day).toISOString() };
  const tl = V.timelineOf("T", [...past, ongoing, ...coming], { now });
  const labels = tl.items.map((i) => i.label);
  assert.equal(labels.length, 12);
  assert.ok(["ongoing", "coming 0", "coming 1", "coming 2", "coming 3"].every((l) => labels.includes(l)), "under way and coming items stay");
  assert.ok(!labels.includes("past 19"), "the oldest go first");
  assert.deepEqual(labels, [...labels].sort((a, b) => Date.parse(tl.items.find((i) => i.label === a).start) - Date.parse(tl.items.find((i) => i.label === b).start)), "shown in time order");
});

test("network_status figures: what the tiles and the impact graph show is in the data the model reads", () => {
  const brief = N.entityBrief("segment:LUS-WB-02");
  const real = qnbn.impactOf(["LUS-WB-02"]);
  const facts = brief.facts.ifCut ?? brief.facts.cutNow;
  assert.equal(facts.servicesDown, real.services.down);
  assert.equal(facts.clientsHit, real.clients.length);
  assert.equal(brief.facts.servicesOnIt, real.services.down + real.services.rerouted);
  const tiles = brief.visuals.find((v) => v.type === "kpis");
  assert.equal(tiles.items.find((x) => x.label === "Dig permits on the route").value, qnbn.permits().filter((p) => p.segment === "LUS-WB-02" && p.state !== "closed").length);
  assert.ok(brief.facts.digPermits.every((p) => p.id && p.riskPct >= 0));
  assert.ok(N.entityBrief("CO-WB").facts.ifItWentDark.servicesDown >= 0);
  assert.equal(N.entityBrief("UGN-MOI-P01").facts, null, "a circuit's tiles come from the twin's own data");
  assert.ok(Array.isArray(N.networkBrief().facts.digPermitsToWatch));
});

test("telecom tools: the ticket tiles' totals are in the model's output", async () => {
  await telecom(async () => {
    const call = { id: "c2", function: { name: "query_network", arguments: JSON.stringify({ view: "tickets", status: "resolved" }) } };
    const run = { deadline: Date.now() + 30_000, steps: [], sources: [], outputs: [], visuals: new Map(), visualList: [], placeVisuals: true, emit: () => {} };
    const out = JSON.parse(await runReadTool(call, run));
    const tiles = run.visualList.find((x) => x.visual.type === "kpis").visual.items;
    assert.equal(out.totals.serviceCreditsQar, tiles.find((x) => x.label === "Service credits").value);
    assert.equal(out.totals.p1AndP2, tiles.find((x) => x.label === "P1 and P2").value);
    assert.equal(out.totals.slaBreaches, tiles.find((x) => x.label === "SLA breaches").value);
  });
});

test("network visuals: a cable gets its KPI tiles, a map framed on it, what a cut would take out and its timeline", async () => {
  const list = N.entityVisuals("segment:LUS-WB-02");
  assert.deepEqual(
    list.map((v) => v.type),
    ["kpis", "map", "impact", "timeline"],
  );
  const [k, map, impact] = list;
  const seg = NETWORK.segments.find((s) => s.id === "LUS-WB-02");
  assert.ok(seg.points.every((p) => inside(map.bbox, p)), "the frame holds the whole cable");
  assert.equal(map.lines[0].id, "LUS-WB-02");
  assert.equal(map.open, "segment:LUS-WB-02");
  const real = qnbn.impactOf(["LUS-WB-02"]);
  assert.equal(impact.totals.find((x) => x.label === "Services down").value, real.services.down, "the impact is QNBN's own");
  assert.equal(impact.nodes.length + impact.more, real.clients.length);
  assert.equal(k.items.find((x) => x.label === "Down if cut").value, real.services.down);
});

test("network visuals: sites, circuits and closures too; the whole network on Qatar's frame; unknown ids give none", () => {
  assert.deepEqual(
    N.entityVisuals("CO-WB").map((v) => v.type),
    ["kpis", "map", "impact"],
  );
  const circuit = N.entityVisuals("UGN-MOI-P01");
  assert.deepEqual(
    circuit.map((v) => v.type),
    ["kpis", "map"],
  );
  assert.ok(circuit[1].lines.some((l) => l.tone === "reroute"), "its diverse route is drawn");
  assert.equal(N.entityVisuals("SC-WBMS-01")[1].type, "map");
  assert.deepEqual(N.entityVisuals("NOPE-1"), []);
  const whole = N.networkVisuals();
  assert.deepEqual(
    whole.map((v) => v.type),
    ["kpis", "map"],
  );
  assert.deepEqual(whole[1].bbox, N.QATAR_BBOX);
  const base = N.basemap();
  assert.equal(base.hexes.length, NETWORK.hexes.length);
  assert.equal(base.cables.length, NETWORK.segments.length);
  assert.ok(base.cables.every((c) => c.points.length >= 2));
});

test("telecom tools: complaints come with tiles and a donut that add up to the list; the orchestrator's model gets their ids", async () => {
  await telecom(async () => {
    const call = { id: "c1", function: { name: "query_network", arguments: JSON.stringify({ view: "complaints", days: 7 }) } };
    const run = { deadline: Date.now() + 30_000, steps: [], sources: [], outputs: [], visuals: new Map(), visualList: [], placeVisuals: true, emit: () => {} };
    const out = JSON.parse(await runReadTool(call, run));
    assert.deepEqual(
      out.visuals.map((v) => v.id),
      ["V1", "V2", "V3"],
    );
    assert.equal(Object.keys(out)[0], "visuals", "listed first, so a long output never cuts them off");
    const [k, d] = run.visualList.map((x) => x.visual);
    assert.equal(k.type, "kpis");
    assert.equal(k.items[0].value, out.total);
    assert.equal(
      d.rows.reduce((s, r) => s + r.Complaints, 0),
      out.total,
    );
    assert.ok(run.visualList.every((x) => x.visual.kind === "qnbn"), "each visual knows its system");
    // Ask's runs do not list ids to its model.
    const ask = { deadline: Date.now() + 30_000, steps: [], sources: [], outputs: [], visuals: new Map(), emit: () => {} };
    const plain = JSON.parse(await runReadTool(call, ask));
    assert.equal(plain.visuals, undefined);
    assert.equal(ask.visuals.get(0).visual.type, "donut", "Ask's single visual stays a chart");
  });
});

test("briefing: the telecom brief reads the network and QNBN's records; every attention item asks a question", async () => {
  await telecom(() => {
    const b = briefing({ name: "Zahir Hussain Shah" });
    assert.equal(b.edition, "telecom");
    assert.match(b.headline, /^Good (morning|afternoon|evening), Zahir\./);
    assert.deepEqual(
      b.visuals.map((v) => v.type),
      ["kpis", "map"],
    );
    assert.ok(b.attention.length >= 1 && b.attention.length <= 4);
    assert.ok(b.attention.every((a) => a.title && a.ask?.length > 10));
    assert.match(briefing({ name: "System Administrator" }).headline, /^Good (morning|afternoon|evening)\. /, "a role account is greeted without a name");
  });
  const hotel = briefing({ name: "Aisha Al-Thani" });
  assert.equal(hotel.edition, "hospitality");
  assert.equal(hotel.visuals[0].type, "kpis");
  assert.ok(!/QNBN|cable/i.test(JSON.stringify(hotel)), "the hotel's brief speaks the hotel's words");
});

test("briefing: a decision the Decision Room prepared comes first and opens the room, in every edition", async () => {
  const decisions = [{ id: "DR-ABC123", title: "LUS-WB-02 cut at Lusail Expressway", recommendation: "B", confidence: 0.82 }];
  await telecom(() => {
    const b = briefing({ name: "Zahir Hussain Shah" }, { decisions });
    assert.equal(b.attention[0].kind, "decision");
    assert.deepEqual(b.attention[0].open, { view: "decisions", section: "DR-ABC123" });
    assert.match(b.attention[0].detail, /option B \(82% confident\)/);
    assert.ok(b.attention[0].ask.length > 10, "it still has a question for the Orchestrator");
    assert.ok(b.attention.length <= 4);
    assert.equal(briefing({ name: "Zahir Hussain Shah" }).attention.some((a) => a.kind === "decision"), false, "none without a decision waiting");
  });
  const hotel = briefing({ name: "Aisha Al-Thani" }, { decisions });
  assert.equal(hotel.attention[0].kind, "decision");
  // The headline counts only what is shown (at most four items).
  const many = [1, 2].map((n) => ({ id: `DR-00000${n}`, title: `Decision ${n}`, recommendation: "A", confidence: 0.7 }));
  const busy = briefing({ name: "Aisha Al-Thani" }, { decisions: many });
  const said = Number(/; (\d+) things? needs? your attention/.exec(busy.headline)?.[1] ?? busy.attention.length);
  assert.equal(said, busy.attention.length);
});
