// The monthly board pack (server/noc/board-pack.js): the month's facts from QNBN's records (and through the executive
// summary, client health and revenue assurance views when they are installed), the rules narrative and the AI fallback,
// the QNBN-branded 16:9 PowerPoint (a real .pptx: a zip with 12 slides, native charts, the logo, the source footers and
// speaker notes), its print version with the KPIs, the packs kept on file, the email to the CEO's office with links (the
// mailer stubbed), the routes and the AI view. Nothing here reaches Azure or the AI model; the records and the packs go to
// a scratch folder next to this file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
delete process.env.CONTACT_CEO_OFFICE_EMAIL;
const SCRATCH = path.join(import.meta.dirname, `.noc-board-pack-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
process.env.NOC_DATA_DIR = SCRATCH;
process.env.QNBN_FILE = path.join(SCRATCH, "qnbn.json");
const cleanUp = () => fs.rmSync(SCRATCH, { recursive: true, force: true });
process.on("exit", cleanUp);
after(cleanUp);

const { qnbn } = await import("../server/qnbn.js");
const { dohaDay } = await import("../server/qnbn-data.js");
const { nocFile } = await import("../server/noc/files.js");
const BP = await import("../server/noc/board-pack.js");
const R = await import("../server/noc/board-pack-routes.js");
const { views } = await import("../server/noc/board-pack-views.js");
const JSZip = (await import("jszip")).default;

await qnbn.load();
const twin = { downSegments: () => [] };
const facts = await BP.collectFacts({ modules: false, twin });
const narrative = BP.ruleNarrative(facts);
const META = { id: "BP-2026-11-99" };
const stubMailer = (sent, result = { id: "M-TEST-1", status: "preview", reason: "No sending mailbox is set up", deliveredTo: null }) => async (message) => {
  sent.push(message);
  return result;
};
const slideFiles = (zip) => Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
const allXml = async (zip, pattern) => (await Promise.all(Object.keys(zip.files).filter((f) => pattern.test(f)).map((f) => zip.file(f).async("string")))).join("\n");

test("the month's facts from QNBN's records: revenue by segment, the CRA's targets, GBI, the risks and the decisions", () => {
  assert.equal(facts.period.month, dohaDay(Date.now()).slice(0, 7));
  assert.match(facts.period.label, /^[A-Z][a-z]+ \d{4}$/);
  const k = facts.kpis;
  assert.ok(k.mrcQar > 1_000_000 && k.activeServices > 100 && k.clients > 10);
  assert.ok(k.availability30 > 99 && k.availability30 <= 100);
  assert.equal(k.groupQar, facts.revenue.groupQar);
  const segments = facts.revenue.segments;
  assert.ok(segments.some((s) => s.segment === "International (GBI)" && s.mrcQar === k.internationalQar));
  assert.ok(Math.abs(segments.reduce((x, s) => x + s.mrcQar, 0) - k.groupQar) <= segments.length);
  assert.ok(segments.every((s, i) => i === 0 || segments[i - 1].mrcQar >= s.mrcQar));
  // QNBN's own spend with GBI is inside the group: it is not counted twice.
  assert.equal(k.groupQar, Math.round(k.mrcQar - facts.revenue.intraGroupQar + k.internationalQar));
  assert.equal(facts.network.r5.target, 0.95);
  assert.equal(facts.network.r6.target, 0.9);
  assert.equal(facts.international.exit.litTbps, 8.2);
  assert.equal(facts.customers.bands.Healthy + facts.customers.bands.Watch + facts.customers.bands["At risk"], facts.customers.total);
  assert.ok(facts.customers.top.every((c) => c.band !== "Healthy"));
  assert.ok(facts.assurance.findings.length > 0 && facts.assurance.findings.every((x) => x.area && x.finding));
  assert.ok(facts.programmes.rows.length >= 3);
  assert.ok(facts.decisions.length >= 1 && facts.decisions.length <= 4 && facts.decisions.every((d) => d.title && d.ask && d.value));
  assert.ok(facts.risks.length >= 1 && facts.risks.length <= 5);
  assert.ok(facts.sources.some((s) => s.name === "Microsoft Fabric") && facts.sources.some((s) => s.name === "Dynamics 365"));
  for (const i of facts.incidents) assert.ok(Date.parse(i.opened) >= Date.parse(facts.period.from));
});

test("the narrative by rules, and the AI narrative falls back to it when no model is configured", async () => {
  assert.equal(narrative.source, "rules");
  assert.ok(narrative.headline.length <= 120 && narrative.headline.startsWith(facts.period.label));
  assert.ok(narrative.summary.includes(BP.qarShort(facts.kpis.mrcQar)));
  assert.ok(narrative.highlights.length >= 2 && narrative.concerns.length >= 1);
  for (const key of ["kpis", "revenue", "network", "incidents", "customers", "assurance", "international", "programmes", "decisions"]) assert.ok(typeof narrative.slides[key] === "string" && narrative.slides[key].length > 20, key);
  assert.deepEqual(BP.ruleNarrative(facts), narrative);
  assert.deepEqual(await BP.writeNarrative(facts), narrative);
  assert.deepEqual(await BP.writeNarrative(facts, { ai: false }), narrative);
  assert.equal(BP.qarShort(39_850_000), "QAR 39.85M");
  assert.equal(BP.qarShort(812_400), "QAR 812k");
  assert.equal(BP.qarShort(6548), "QAR 6,548");
});

test("a QNBN-branded 16:9 PowerPoint: a real .pptx with 12 slides, native charts, the logo, the source footers and notes", async () => {
  const buffer = await BP.buildPptx(facts, narrative, META);
  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.length > 50_000, `${buffer.length} bytes`);
  assert.equal(buffer.subarray(0, 2).toString("latin1"), "PK");
  const zip = await JSZip.loadAsync(buffer);
  assert.equal(slideFiles(zip).length, BP.SLIDES.length);
  assert.equal(BP.SLIDES.length, 12);
  const presentation = await zip.file("ppt/presentation.xml").async("string");
  assert.match(presentation, /<p:sldSz cx="12192000" cy="6858000"/);
  assert.ok(Object.keys(zip.files).filter((f) => /^ppt\/charts\/chart\d+\.xml$/.test(f)).length >= 4, "native charts");
  assert.ok(Object.keys(zip.files).some((f) => /^ppt\/media\/image[^/]*\.png$/.test(f)), "the logo");
  assert.ok(Object.keys(zip.files).filter((f) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(f)).length >= 10, "speaker notes");
  const layouts = await allXml(zip, /^ppt\/(slideLayouts\/slideLayout\d+|slides\/slide\d+)\.xml$/);
  assert.ok(layouts.includes("From QNBN&apos;s own records and the live network") || layouts.includes("From QNBN's own records and the live network"), "the source footer");
  const slide = (n) => zip.file(`ppt/slides/slide${n}.xml`).async("string");
  assert.ok((await slide(1)).includes("Monthly board pack"));
  const kpis = await slide(3);
  assert.ok(kpis.includes(BP.qarShort(facts.kpis.mrcQar)) && kpis.includes(`${facts.kpis.availability30.toFixed(3)}%`));
  assert.ok((await slide(9)).includes("Gulf Bridge International"));
  // Edge cases: a quiet month and a subsea fault being worked still build the same 12 slides.
  const quiet = { ...facts, incidents: [], customers: { ...facts.customers, top: [] }, kpis: { ...facts.kpis, majorIncidents: 0, rfosSent: 0, p1Open: 0 } };
  const faulty = { ...facts, international: { ...facts.international, fault: { id: "GF-TEST", segment: "S2", segmentName: "Gulf Ring north", kindLabel: "Shunt fault", at: new Date().toISOString(), impact: { gbps: { affected: 601, restored: 200, waiting: 200, protection: 101, bgp: 100 }, circuits: { affected: 7, waiting: 2 }, capacityLostTbps: 3.2, revenueWaitingQar: 230000, creditsAtRiskQar: 81000 }, etaDays: 6.4, restoredAt: new Date(Date.now() + 6.4 * 86_400_000).toISOString(), missionId: null } } };
  for (const f of [quiet, faulty]) {
    const z = await JSZip.loadAsync(await BP.buildPptx(f, BP.ruleNarrative(f), META));
    assert.equal(slideFiles(z).length, 12);
  }
});

test("the print version: one 16:9 page per slide, with the KPIs, the logo and the source line", () => {
  const html = BP.renderHtml(facts, narrative, META);
  assert.match(html, /^<!doctype html>/i);
  assert.equal((html.match(/<section class="slide/g) ?? []).length, 12);
  assert.ok(html.includes("@page{size:13.333in 7.5in;margin:0}"));
  assert.ok(html.includes(BP.qarShort(facts.kpis.mrcQar)));
  assert.ok(html.includes(`${facts.kpis.availability30.toFixed(3)}%`));
  assert.ok(html.includes(`${(facts.network.r5.value * 100).toFixed(1)}%`));
  assert.ok(html.includes("/brand/qnbn-logo.png"));
  assert.ok(html.includes("own records and the live network"));
  assert.ok(html.includes(META.id));
  assert.ok(html.includes("window.print()"));
  assert.ok(!/<script[^>]+src=/i.test(html), "no outside scripts");
});

test("prepare keeps the pack: its files and record, the steps while it builds, one at a time, and the downloads", async () => {
  await BP.load();
  await BP.reset();
  const seen = [];
  const listen = () => seen.push(BP.progress()?.step ?? null);
  BP.events.on("change", listen);
  const first = BP.prepare({ by: "Test operator", facts, ai: false });
  await assert.rejects(BP.prepare({ facts, ai: false }), (e) => e.status === 409);
  const pack = await first;
  BP.events.off("change", listen);
  assert.deepEqual([...new Set(seen.filter((s) => s !== null))], [0, 1, 2, 3, 4]);
  assert.equal(BP.progress(), null);
  const month = dohaDay(Date.now()).slice(0, 7);
  assert.equal(pack.id, `BP-${month}-01`);
  assert.equal(pack.status, "ready");
  assert.equal(pack.by, "Test operator");
  assert.equal(pack.slides.length, 12);
  assert.equal(pack.kpis.length, 8);
  assert.equal(pack.narrative.source, "rules");
  assert.equal(pack.headline, narrative.headline);
  assert.ok(pack.decisions.length >= 1 && pack.files.pptx.bytes > 50_000);
  const dir = path.join(SCRATCH, "noc-board-packs");
  for (const ext of ["pptx", "html", "json"]) assert.ok(fs.existsSync(path.join(dir, `${pack.id}.${ext}`)), ext);
  assert.equal(path.dirname(nocFile("board-packs")), SCRATCH);
  assert.equal(JSON.parse(fs.readFileSync(nocFile("board-packs"), "utf8")).packs[0].id, pack.id);
  const file = await BP.pptxFile(pack.id);
  assert.equal(file.buffer.subarray(0, 2).toString("latin1"), "PK");
  assert.equal(file.contentType, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  assert.match(file.filename, /\.pptx$/);
  const html = await BP.htmlFile(pack.id);
  assert.ok(html.includes(BP.qarShort(facts.kpis.mrcQar)));
  await assert.rejects(BP.pptxFile("BP-2026-11-77"), (e) => e.status === 404);
  await assert.rejects(BP.htmlFile("../../package.json"), (e) => e.status === 404);
  const second = await BP.prepare({ facts, ai: false });
  assert.equal(second.id, `BP-${month}-02`);
  const o = BP.overview();
  assert.equal(o.building, null);
  assert.equal(o.latest.id, second.id);
  assert.deepEqual(o.packs.map((p) => p.id), [second.id, pack.id]);
  assert.equal(o.slides.length, 12);
  assert.equal(o.steps.length, 5);
  assert.equal(o.ai, false);
  // Packs survive a restart.
  await BP.load();
  assert.equal(BP.list().length, 2);
});

test("email to the CEO's office: links to the downloads (the mailer sends no attachments), the result kept with the pack", async () => {
  const pack = BP.list()[0];
  const sent = [];
  const r = await BP.sendPack(pack.id, { by: "Test operator", send: stubMailer(sent) });
  assert.equal(sent.length, 1);
  const m = sent[0];
  assert.equal(m.agentKey, "finance");
  assert.equal(m.to.name, "Office of the CEO");
  assert.equal(m.to.realEmail, null);
  assert.ok(m.subject.includes(pack.id));
  assert.equal(m.attachments, undefined);
  const text = JSON.stringify(m.blocks);
  assert.ok(text.includes(`/api/noc/boardpack/${pack.id}/pptx`) && text.includes(`/api/noc/boardpack/${pack.id}/html`));
  assert.equal(r.status, "preview");
  assert.match(r.message, /^Kept as a preview/);
  assert.ok(r.links.pptx.startsWith(BP.publicBase()) && r.links.pptx.endsWith(`/api/noc/boardpack/${pack.id}/pptx`));
  assert.match(BP.publicBase(), /^https?:\/\/[^/]+$/);
  assert.equal(BP.get(pack.id).sent[0].status, "preview");
  const failed = await BP.sendPack(pack.id, { send: async () => Promise.reject(new Error("mail service down")) });
  assert.equal(failed.status, "not_sent");
  assert.match(failed.message, /^Not sent: mail service down/);
  assert.equal(BP.get(pack.id).sent.length, 2);
  assert.equal(BP.packEmail(pack, "https://console.example").links.html, `https://console.example/api/noc/boardpack/${pack.id}/html`);
  await assert.rejects(BP.sendPack("BP-1999-01-01", { send: stubMailer([]) }), (e) => e.status === 404);
});

test("the facts through the executive summary, client health and revenue assurance views when they are installed", async () => {
  const withViews = await BP.collectFacts({ twin });
  assert.deepEqual(Object.keys(withViews).sort(), Object.keys(facts).sort());
  assert.equal(withViews.kpis.mrcQar, facts.kpis.mrcQar);
  assert.ok(withViews.programmes.rows.length >= 3 && withViews.programmes.rows.every((p) => p.name && p.status && p.status.length <= 24));
  assert.ok(withViews.customers.top.every((c) => c.name && typeof c.score === "number" && c.reason));
  const zip = await JSZip.loadAsync(await BP.buildPptx(withViews, BP.ruleNarrative(withViews), META));
  assert.equal(slideFiles(zip).length, 12);
});

test("the routes and the AI view", async () => {
  assert.equal(R.service.name, "boardpack");
  assert.equal(R.service.events, BP.events);
  const route = (method, p) => R.routes.find((r) => r.method === method && r.path === p);
  assert.ok(route("GET", "/api/noc/boardpack"));
  // The board pack is the CEO dashboard's: its permission while Admin › Dashboards restricts it (the default).
  assert.equal(route("POST", "/api/noc/boardpack").permission(), "dashboard.executive");
  assert.equal(route("GET", "/api/noc/boardpack").permission(), "dashboard.executive");
  assert.equal(route("POST", "/api/noc/boardpack/:id/send").permission, "messages.send");
  assert.equal(route("GET", "/api/noc/boardpack/:id/pptx").file, true);
  assert.equal(route("GET", "/api/noc/boardpack/:id/html").html, true);
  const id = BP.list()[0].id;
  const f = await route("GET", "/api/noc/boardpack/:id/pptx").handler({ params: { id } });
  assert.equal(f.buffer.subarray(0, 2).toString("latin1"), "PK");
  assert.match(await route("GET", "/api/noc/boardpack/:id/html").handler({ params: { id } }), /<section class="slide/);
  assert.equal(route("GET", "/api/noc/boardpack").handler().latest.id, id);
  const cites = [];
  const ctx = { cite: (ref) => (cites.push(ref), { ...ref, n: cites.length }) };
  assert.match(views.board_pack.describe, /^board_pack: /);
  const out = await views.board_pack.run({}, ctx);
  assert.equal(out.output.id, id);
  assert.equal(out.output.downloads.powerpoint, `/api/noc/boardpack/${id}/pptx`);
  assert.equal(out.output.slides.length, 12);
  assert.ok(out.visuals.some((v) => v.type === "kpis") && out.visuals.some((v) => v.type === "table"));
  assert.match(cites[0].label, new RegExp(id));
  await BP.reset();
  const before = await views.board_pack.run({}, ctx);
  assert.equal(before.output.prepared, false);
  assert.equal(before.output.slides.length, 12);
  assert.ok(before.output.headline.length > 10);
});
