// The AI shift handover (server/noc/handover.js): the duty rota and the schedule's next runs (07:00 and 19:00 Doha), the
// facts and the rules-written narrative on fixture data (the network twin, QNBN's records, the change calendar), and the
// live handover: written on demand and on schedule, sent through fakes, acknowledged once, printed QNBN-branded and kept
// (the last 30). Nothing here touches the live twin, the real data folder, email, Teams or the AI model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "noc-handover-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_FILE = path.join(DIR, "qnbn.json");
process.env.NOC_DATA_DIR = DIR;
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const DATA = path.join(import.meta.dirname, "..", "data");
const LIVE_FILES = ["noc-handover.json", "network-twin.json", "emails.json", "qnbn.json"].map((f) => path.join(DATA, f));
const mtimes = () => LIVE_FILES.map((f) => (fs.existsSync(f) ? fs.statSync(f).mtimeMs : null));
const liveBefore = mtimes();

const { NETWORK } = await import("../server/network-twin.js");
const { CLIENTS } = await import("../server/qnbn-data.js");
const { config } = await import("../server/config.js");
const HO = await import("../server/noc/handover.js");
const { nocFile } = await import("../server/noc/files.js");
// No AI on this run, whatever the shell has: the narrative must come from the rules.
config.chat.deployment = "";

const MIN = 60_000;
const H = 60 * MIN;
const DAY = 24 * H;
const at = (text) => Date.parse(`${text}:00+03:00`);
const iso = (ms) => new Date(ms).toISOString();
// Wednesday 25 November 2026, 10:00 in Doha: crew A's day shift (the console's duty NOC manager).
const NOW = at("2026-11-25T10:00");
const [A, B, C_, D] = HO.DUTY_MANAGERS;
const CUT = NETWORK.segments.find((s) => s.id === "LUS-WB-02") ?? NETWORK.segments.find((s) => s.tier === "trunk");
const DEGRADED = NETWORK.segments.find((s) => s.tier === "long-haul" && s.id !== CUT.id) ?? NETWORK.segments.find((s) => s.id !== CUT.id);
const DIG = NETWORK.segments.find((s) => ["trunk", "long-haul"].includes(s.tier) && ![CUT.id, DEGRADED.id].includes(s.id));
const PLANT = NETWORK.sites.filter((s) => ["co", "landing", "dc"].includes(s.kind));
const WARM = PLANT.find((s) => s.kind === "co");
const [C1, C2, C3] = CLIENTS;

/** The twin's view() and live() for the handover, built from NETWORK (never the live twin). */
function twin({ cut = true } = {}) {
  const segments = NETWORK.segments.map((s) => ({ id: s.id, name: s.name, tier: s.tier, status: cut && s.id === CUT.id ? "cut" : s.id === DEGRADED.id ? "degraded" : "ok", faultKm: s.id === DEGRADED.id ? 7.2 : cut && s.id === CUT.id ? 12.4 : null, circuits: 14, critical: 3 }));
  const sensors = { [DEGRADED.id]: { lossDbPerKm: 0.41, das: 9 } };
  for (const s of PLANT) sensors[s.id] = { temperature: s.id === WARM.id ? 26.4 : 23.1, mains: true, battery: 100, load: 52 };
  const incidents = cut ? [{ id: "INC-T-1", kind: "cut", label: "Fibre cut", title: `Fibre cut on ${CUT.id}`, target: CUT.id, km: 12.4, status: "open", at: iso(NOW - 70 * MIN), missionId: "WF-7001", impact: { down: ["UGN-MOI-P01", "OOR-5G-LUS"], rerouted: ["VFQ-LUS-06"], clients: [C1.name, C2.name] } }] : [];
  return { view: () => ({ segments, sites: NETWORK.sites.map((s) => ({ id: s.id, status: "ok" })), closures: [], incidents, kpis: { cables: segments.length, down: cut ? 2 : 0, rerouted: cut ? 1 : 0 }, reroutes: [] }), live: () => ({ sensors }) };
}

/** QNBN's records as the handover reads them: open tickets, field jobs, the major incident, dig permits and R6. */
function records({ tickets = true } = {}) {
  const t = (id, priority, opened, due, extra = {}) => ({ id, priority, status: "open", outage: true, incident: null, openedAt: iso(NOW + opened), frtDueAt: iso(NOW + due), client: C1.id, clientName: C1.name, title: `Link down on ${id}`, segment: "WB-MS-01", slaProfile: "Enhanced", excused: false, ...extra });
  const open = tickets
    ? [
        t("TT-T-0001", "P1", -5 * H, -40 * MIN, { client: C2.id, clientName: C2.name, slaProfile: "Premium", title: "Link down <img src=x onerror=alert(1)>", expectedRestoreAt: iso(NOW + H) }),
        t("TT-T-0002", "P2", -2 * H, 3 * H, { expectedRestoreAt: iso(NOW + 5 * H) }),
        t("TT-T-0003", "P2", -1 * H, 6 * H, { client: C3.id, clientName: C3.name, expectedRestoreAt: iso(NOW + 2 * H) }),
        t("TT-T-0004", "P3", -3 * H, 20 * H, { outage: false }),
        t("TT-T-0005", "P2", 2 * H, 8 * H),
      ]
    : [];
  return {
    tickets: ({ status } = {}) => ({ items: status === "open" ? open : [] }),
    jobs: () =>
      tickets
        ? [
            { id: "JOB-T-1", ticket: "TT-T-0002", crew: "QNBN field team 1 (Doha)", type: "ODF repatch", dispatchedAt: iso(NOW - 90 * MIN), arrivedAt: iso(NOW - 30 * MIN), completedAt: null, segment: "WB-MS-01", region: "Doha" },
            { id: "JOB-T-2", ticket: "TT-T-0003", crew: "Gulf FiberWorks splicing crew A", type: "Closure re-entry and splicing", dispatchedAt: iso(NOW - 20 * MIN), arrivedAt: iso(NOW + 15 * MIN), completedAt: null, travelMin: 35 },
          ]
        : [],
    incidents: () => (tickets ? [{ id: "MI-26-0007", twinId: "INC-T-1", status: "open", tickets: ["TT-T-0006"], missionId: "WF-7001" }] : []),
    permits: () => (tickets ? [{ id: "DP-26-4644", holder: "Ashghal · Lusail Expressway lane works", project: "Lusail Expressway lane works", segment: DIG.id, distanceM: 7, km: 7.2, risk: 0.92, endsAt: iso(NOW + 40 * DAY) }] : []),
    qos: () => ({ r6: { value: 0.943, target: 0.9, faults: 140 } }),
  };
}

/** The next shift's works from the change calendar: tonight's clash of both paths of a critical circuit, and a freeze. */
function works({ clash = true } = {}) {
  const items = clash
    ? [
        { id: "CR-26-1987", source: "cab", type: "Splice closure re-entry", title: "Splice closure re-entry on WB-MS-01", where: "WB-MS-01", window: "Thu 26 Nov 00:30–04:30", status: "Approved", notice: { given: 10 }, worst: "critical", implementer: "Gulf FiberWorks splicing crew B" },
        { id: "CR-26-1989", source: "cab", type: "Splice closure re-entry", title: "Splice closure re-entry on RY-WB-01", where: "RY-WB-01", window: "Thu 26 Nov 01:00–05:00", status: "Approved", notice: { given: 10 }, worst: "critical" },
        { id: "PW-26-0370", source: "qnbn", type: "Duct repair", title: "Duct repair on MS-RY-01", where: "MS-RY-01", window: "Thu 26 Nov 01:00–05:00", status: "Planned", notice: { given: null }, worst: "high", crew: "QNBN field team 2" },
      ]
    : [];
  const conflicts = clash ? [{ id: "protection-path:CR-26-1987+CR-26-1989", severity: "critical", label: "Both paths of a critical circuit", title: "Both paths of UGN-MOI-P01 and 6 more critical circuits", reason: "UGN-MOI-P01 runs on WB-MS-01 and its protection path on RY-WB-01: both are open at the same time.", advice: "Keep CR-26-1989; move CR-26-1987 to Thu 10 Dec 00:30–04:30", items: ["CR-26-1987", "CR-26-1989"] }] : [];
  const freezes = clash ? [{ id: "FZ-F1-2026", title: "Formula 1 Qatar Grand Prix 2026", start: iso(at("2026-11-26T00:00")), end: iso(at("2026-11-30T06:00")), window: "Thu 26 Nov 00:00 → Mon 30 Nov 06:00", detail: "Race weekend at Lusail", scope: "routes" }] : [];
  return { items, conflicts, freezes };
}
const APPROVALS = [{ id: "APR-T-1", kind: "approval", what: "Approve QAR 18,400 emergency splicing call-out for LUS-WB-02", who: "Karim, Field Dispatch Agent", since: iso(NOW - 50 * MIN), missionId: "WF-7001" }];
const MISSIONS = [{ id: "WF-7001", label: "Fibre cut runbook", title: "Fibre cut on LUS-WB-02", lead: "Yousef", status: "running" }];
const SOURCES = { twin: twin(), records: records(), works: works(), approvals: APPROVALS, missions: MISSIONS };
const hourOf = (v) => ((Date.parse(v) + 3 * H) % DAY) / H;

test("the duty rota: four crews, two days, two nights and four off, crew A on days on 24-25 November", () => {
  assert.equal(HO.ROTA_ANCHOR, "2026-11-24");
  assert.equal(HO.crewsOn("2026-11-24").day.crew, "A");
  assert.equal(HO.crewsOn("2026-11-25").day.name, A.name);
  assert.equal(HO.crewsOn("2026-11-25").night.name, D.name);
  assert.equal(HO.crewsOn("2026-11-26").day.crew, "B");
  assert.equal(HO.crewsOn("2026-11-26").night.crew, "A");
  assert.equal(HO.crewsOn("2026-11-23").night.name, C_.name);
  for (const crew of ["A", "B", "C", "D"]) {
    let days = 0;
    let nights = 0;
    for (let i = 0; i < 8; i++) {
      const day = new Date(Date.parse(`${HO.ROTA_ANCHOR}T12:00:00Z`) + i * DAY).toISOString().slice(0, 10);
      if (HO.crewsOn(day).day.crew === crew) days++;
      if (HO.crewsOn(day).night.crew === crew) nights++;
    }
    assert.deepEqual([days, nights], [2, 2], `crew ${crew} over the 8-day cycle`);
  }
  assert.equal(A.key, "c_noc_manager");
  assert.ok(A.upn && A.email, "crew A's duty manager has her own mailbox and Teams");
  assert.equal(HO.onCallRoster("night").find((r) => r.key === "c_duty_engineer").status, "On call");
  assert.equal(HO.onCallRoster("day").find((r) => r.key === "c_duty_engineer").status, "On duty");
});

test("the schedule's next runs are at 07:00 and 19:00 Doha, strictly after the moment asked", () => {
  const early = HO.nextRuns(at("2026-11-25T05:30"));
  assert.deepEqual(early.map((r) => r.at), [iso(at("2026-11-25T07:00")), iso(at("2026-11-25T19:00"))]);
  assert.deepEqual(early.map((r) => r.key), ["2026-11-25T07", "2026-11-25T19"]);
  assert.equal(early[0].incoming, A.name);
  assert.equal(early[0].outgoing, D.name);
  assert.equal(early[1].incoming, D.name);
  assert.equal(early[0].label, "Wed 25 Nov 07:00");
  // On the dot: that one is now, the next is 19:00.
  assert.deepEqual(HO.nextRuns(at("2026-11-25T07:00")).map((r) => r.at), [iso(at("2026-11-25T19:00")), iso(at("2026-11-26T07:00"))]);
  const evening = HO.nextRuns(at("2026-11-25T19:30"), 3);
  assert.deepEqual(evening.map((r) => r.at), [iso(at("2026-11-26T07:00")), iso(at("2026-11-26T19:00")), iso(at("2026-11-27T07:00"))]);
  assert.equal(evening[0].incoming, B.name);
  assert.equal(evening[1].incoming, A.name);
  for (const r of HO.nextRuns(at("2026-11-28T13:17"), 6)) assert.ok([7, 19].includes(hourOf(r.at)), r.at);

  // The shift a moment is in, the handover that has just been and the next one.
  const s = HO.shiftAt(NOW);
  assert.equal(s.kind, "day");
  assert.equal(s.manager.name, A.name);
  assert.deepEqual([s.start, s.end], [at("2026-11-25T07:00"), at("2026-11-25T19:00")]);
  const night = HO.shiftAt(at("2026-11-26T03:00"));
  assert.deepEqual([night.kind, night.date, night.manager.name], ["night", "2026-11-25", D.name]);
  const last = HO.slotAt(NOW);
  assert.deepEqual([last.at, last.outgoing.manager.name, last.incoming.manager.name], [at("2026-11-25T07:00"), D.name, A.name]);
  const next = HO.nextSlot(NOW);
  assert.deepEqual([next.at, next.key, next.outgoing.manager.name, next.incoming.manager.name], [at("2026-11-25T19:00"), "2026-11-25T19", A.name, D.name]);
});

test("the facts of a handover on fixture data: incidents with their next actions, deadlines, risks, works, crews", () => {
  const f = HO.handoverFacts({ now: NOW, ...SOURCES });
  assert.equal(f.slot.key, "2026-11-25T19");
  assert.equal(f.slot.label, "19:00 handover · Wed 25 Nov");
  assert.deepEqual([f.outgoing.manager.name, f.outgoing.crew, f.incoming.manager.name, f.incoming.crew], [A.name, "A", D.name, "D"]);
  assert.equal(f.incoming.kind, "night");

  // The twin's cut first, with QNBN's major incident and its runbook; then the P1/P2 faults in the queue.
  const [cut, ...faults] = f.incidents;
  assert.deepEqual([cut.id, cut.ref, cut.source, cut.missionId, cut.severity], ["INC-T-1", "MI-26-0007", "twin", "WF-7001", "critical"]);
  assert.match(cut.next, /splicing crew at the break on/);
  assert.match(cut.impact, /2 circuits down, 1 circuit on their diverse route/);
  assert.deepEqual(faults.map((x) => x.id), ["TT-T-0001", "TT-T-0002", "TT-T-0003"], "P1 first, then by deadline; no P3, no ticket not yet opened");
  assert.match(faults[0].next, /dispatch the duty field engineer/);
  assert.match(faults[1].next, /on site since/);
  assert.match(faults[2].next, /on the way/);

  // Repair deadlines in the incoming shift: the client's SLA or R6, whichever comes first.
  assert.deepEqual(f.deadlines.map((d) => [d.id, d.status]), [["TT-T-0001", "late"], ["TT-T-0002", "likely to miss"], ["TT-T-0003", "on track"]]);
  assert.ok(f.deadlines[0].late);
  assert.match(f.deadlines[0].due, /late$/);
  assert.equal(f.deadlines[1].crew, "QNBN field team 1 (Doha)");

  // Risks: the degrading fibre and the digging near a trunk first, then the warm central office.
  const kinds = f.risks.map((r) => `${r.kind}:${r.severity}`);
  assert.ok(kinds.includes("fibre:high") && kinds.includes("dig:high") && kinds.includes("cooling:medium"), kinds.join(", "));
  assert.ok(f.risks.findIndex((r) => r.severity === "medium") > f.risks.findLastIndex((r) => r.severity === "high"));
  assert.ok(f.risks.some((r) => r.title === `${DEGRADED.id} losing light at 7.2 km`));
  assert.ok(f.risks.some((r) => r.title.startsWith("DP-26-4644")));

  assert.deepEqual(f.works.items.map((w) => w.id), ["CR-26-1987", "CR-26-1989", "PW-26-0370"]);
  assert.equal(f.works.items[2].notice, "clients not told yet");
  assert.equal(f.works.conflicts[0].rule, "Both paths of a critical circuit");
  assert.equal(f.crews.roster.length, 6);
  assert.equal(f.crews.roster.find((r) => r.key === "c_duty_engineer").status, "On call");
  assert.deepEqual(f.crews.field.map((j) => j.state), ["on site", "travelling"]);
  assert.equal(f.approvals.length, 1);
  assert.deepEqual([f.kpis.openTickets, f.kpis.byPriority.P1, f.kpis.byPriority.P2, f.kpis.byPriority.P3], [4, 1, 2, 1]);
  assert.equal(f.kpis.r6, 0.943);
  for (const re of [/Formula 1 Qatar Grand Prix 2026: change freeze/, /^Central offices/, /^R6 this quarter: 94\.3%/, /^AI agents: 1 mission running/]) assert.ok(f.notes.some((n) => re.test(n)), String(re));
});

test("the narrative written by rules: the same shape as the AI's, the most urgent thing first", async () => {
  const f = HO.handoverFacts({ now: NOW, ...SOURCES });
  const r = HO.rulesNarrative(f);
  assert.equal(r.source, "rules");
  assert.deepEqual(Object.keys(r).sort(), ["headline", "next", "notes", "priorities", "source", "summary"]);
  assert.match(r.headline, new RegExp(`^Fibre cut on ${CUT.id} still open: 2 circuits down`));
  assert.ok(r.headline.length <= 160 && r.summary.length <= 900);
  assert.ok(r.priorities.length >= 3 && r.priorities.length <= 5);
  assert.match(r.priorities[0], /^MI-26-0007: /);
  assert.ok(r.priorities.some((p) => p.startsWith("Both paths of UGN-MOI-P01") && /move CR-26-1987/.test(p)));
  assert.ok(r.priorities.some((p) => p.startsWith("TT-T-0001")));
  assert.deepEqual(Object.keys(r.next).sort(), ["INC-T-1", "TT-T-0001", "TT-T-0002", "TT-T-0003"]);
  assert.match(r.summary, /1 incident open on the network/);
  assert.match(r.summary, /1 conflict \(1 critical: both paths of a critical circuit open at once\)/);
  assert.match(r.summary, /freeze in force: Formula 1 Qatar Grand Prix 2026/);

  // Without the cut, tonight's clash leads; with nothing at all, a quiet handover.
  const clash = HO.rulesNarrative(HO.handoverFacts({ now: NOW, twin: twin({ cut: false }), records: records({ tickets: false }), works: works() }));
  assert.equal(clash.headline, "Tonight's works open both paths of UGN-MOI-P01 and 6 more critical circuits at once: one must move");
  const quiet = HO.rulesNarrative(HO.handoverFacts({ now: NOW, twin: twin({ cut: false }), records: records({ tickets: false }), works: works({ clash: false }) }));
  assert.equal(quiet.headline, "Quiet handover: no major incident, 0 planned jobs tonight");
  assert.equal(quiet.priorities.length <= 5, true);

  // No AI on this copy: the narrative is the rules' (and nothing is sent to a model).
  const n = await HO.narrativeFor(f);
  assert.equal(n.source, "rules");
  assert.deepEqual(n, r);
});

test("a handover written on demand, sent by email and Teams (fakes), acknowledged once and printed QNBN-branded", async () => {
  await HO.shiftHandover.load();
  let changes = 0;
  HO.shiftHandover.on("change", () => changes++);
  const h = await HO.shiftHandover.generate({ trigger: "on demand", by: "Test operator", now: NOW, sources: SOURCES });
  assert.equal(h.id, "HO-261125-1900");
  assert.equal(h.trigger, "on demand");
  assert.equal(h.ai.source, "rules");
  assert.equal(h.incoming.manager.name, D.name);
  assert.equal(h.delivery, null);
  assert.equal(h.ack, null);
  assert.equal(h.incidents[0].next, HO.rulesNarrative(HO.handoverFacts({ now: NOW, ...SOURCES })).next["INC-T-1"]);
  const again = await HO.shiftHandover.generate({ trigger: "on demand", by: "Test operator", now: NOW, sources: SOURCES });
  assert.equal(again.id, "HO-261125-1900-2");
  assert.equal(HO.shiftHandover.latest().id, again.id);
  assert.equal(HO.shiftHandover.get(h.id).id, h.id);
  assert.equal(HO.shiftHandover.get("constructor"), null);

  // Sent to the incoming duty manager: the email and the Teams card go to the fakes.
  const emails = [];
  const cards = [];
  const deliver = {
    email: async (spec) => (emails.push(spec), { status: "sent", to: spec.to.name, detail: `Emailed to ${spec.to.email}` }),
    teams: async (notice, person) => (cards.push({ notice, person }), { status: "not-reachable", detail: `${person.name} has no Microsoft 365 account in this tenant` }),
  };
  const sent = await HO.shiftHandover.send(h.id, { by: "Test operator", deliver });
  assert.equal(sent.delivery.email.status, "sent");
  assert.equal(sent.delivery.teams.status, "not-reachable");
  assert.equal(sent.delivery.to.name, D.name);
  assert.equal(emails.length, 1);
  const [mail] = emails;
  assert.equal(mail.agentKey, "operations");
  assert.equal(mail.to.email, D.email);
  assert.match(mail.subject, /^Shift handover · 19:00 handover · Wed 25 Nov: /);
  assert.deepEqual(mail.blocks.find((b) => b.title === "First things for your shift").items, h.priorities);
  assert.ok(mail.blocks.some((b) => b.type === "callout" && b.title === "Acknowledge the handover" && b.text.includes(`/api/noc/handover/${h.id}/print`)));
  assert.equal(cards.length, 1);
  assert.equal(cards[0].notice.title, h.headline);
  assert.equal(cards[0].notice.status, "To acknowledge");
  assert.equal(cards[0].notice.tone, "Attention");
  assert.ok(cards[0].notice.links.some(([, url]) => url.endsWith(`/api/noc/handover/${h.id}/print`)));
  assert.equal(cards[0].person.upn, null);
  // A failing channel says so; the other still goes.
  const broken = await HO.shiftHandover.send(again.id, { deliver: { email: async () => Promise.reject(new Error("SMTP down")), teams: deliver.teams } });
  assert.equal(broken.delivery.email.status, "failed");
  assert.match(broken.delivery.email.detail, /SMTP down/);
  assert.equal(broken.delivery.teams.status, "not-reachable");
  await assert.rejects(HO.shiftHandover.send("HO-NOPE"), (e) => e.status === 404);

  // The incoming manager acknowledges it, once.
  const ack = await HO.shiftHandover.acknowledge(h.id, { by: D.name, note: "Took over the LUS-WB-02 splice" });
  assert.deepEqual([ack.ack.by, ack.ack.note, ack.ack.forManager], [D.name, "Took over the LUS-WB-02 splice", D.name]);
  const second = await HO.shiftHandover.acknowledge(h.id, { by: "Someone else" });
  assert.equal(second.ack.by, D.name);
  assert.equal(second.ack.at, ack.ack.at);

  // The print view: QNBN-branded, escaped, with the acknowledgement.
  const html = HO.shiftHandover.printHtml(h.id);
  assert.match(html, /^<!doctype html>/);
  for (const text of ["QNBN", "SHIFT HANDOVER", h.id, "Network Operations Centre", "Acknowledged", D.name, "Both paths of UGN-MOI-P01"]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes("<img src=x onerror"), "record text is escaped");
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
  assert.match(HO.shiftHandover.printHtml(again.id), /Signature/);
  assert.throws(() => HO.shiftHandover.printHtml("HO-NOPE"), (e) => e.status === 404);

  // Kept in the test folder.
  const file = nocFile("handover");
  assert.ok(file.startsWith(DIR));
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(saved.version, 1);
  assert.deepEqual(saved.handovers.map((x) => x.id), [again.id, h.id]);
  assert.equal(saved.handovers[1].ack.by, D.name);
  assert.ok(changes >= 5, "the consoles are told");
  const summary = HO.shiftHandover.list()[1];
  assert.deepEqual([summary.id, summary.outgoing, summary.incoming, summary.ack.by, summary.delivery.email], [h.id, A.name, D.name, D.name, "sent"]);
});

test("the schedule writes the handover of the slot just passed once (on time or caught up), never one more than 6 hours late", async () => {
  const on = await HO.shiftHandover.tick(at("2026-11-26T07:03"), { sources: SOURCES });
  assert.equal(on.id, "HO-261126-0700");
  assert.equal(on.trigger, "schedule");
  assert.equal(on.incoming.manager.name, B.name);
  assert.equal(on.outgoing.manager.name, D.name);
  assert.equal(on.delivery, null, "a test run sends nothing");
  assert.equal(await HO.shiftHandover.tick(at("2026-11-26T07:05"), { sources: SOURCES }), null);
  const caught = await HO.shiftHandover.tick(at("2026-11-26T19:40"), { sources: SOURCES });
  assert.equal(caught.id, "HO-261126-1900");
  assert.equal(caught.trigger, "catch-up");
  assert.equal(caught.incoming.manager.name, A.name);
  assert.equal(await HO.shiftHandover.tick(at("2026-11-27T13:30"), { sources: SOURCES }), null);
  assert.equal(HO.shiftHandover.list().filter((x) => x.slot.key === "2026-11-27T07").length, 0);
});

test("only the last 30 handovers are kept, and the demo reset clears them", async () => {
  for (let i = 0; i < 31; i++) await HO.shiftHandover.generate({ trigger: "on demand", now: NOW + i * 12 * H, sources: SOURCES });
  const list = HO.shiftHandover.list();
  assert.equal(list.length, 30);
  assert.equal(new Set(list.map((x) => x.id)).size, 30);
  assert.equal(JSON.parse(fs.readFileSync(nocFile("handover"), "utf8")).handovers.length, 30);
  await HO.shiftHandover.reset();
  assert.equal(HO.shiftHandover.list().length, 0);
  assert.equal(HO.shiftHandover.latest(), null);
});

test("nothing touched the live data", () => {
  assert.deepEqual(mtimes(), liveBefore);
});
