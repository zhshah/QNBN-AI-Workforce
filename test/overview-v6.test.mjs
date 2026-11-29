// The Executive overview's words (src/components/qnbn/overviewWords.js): each headline tile and chart says what QNBN's
// AI workforce delivered and who did it, the agents on shift come busiest first, the cast reads in either shape, and
// without the workforce's day the console's own missions stand in. Pure client helpers: nothing here reaches the
// server, Azure or the model; the usual temporary folders are set all the same.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "overview-v6-"));
process.env.NOC_DATA_DIR = scratch;
process.env.QNBN_FILE = path.join(scratch, "qnbn.json");
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const W = await import("../src/components/qnbn/overviewWords.js");

const AGENTS = [
  { key: "concierge", name: "Layla", title: "Service Desk Agent" },
  { key: "frontoffice", name: "Reem", title: "Service Delivery Agent" },
  { key: "transport", name: "Karim", title: "Field Dispatch Agent" },
  { key: "operations", name: "Yousef", title: "NOC Incident Agent" },
  { key: "finance", name: "Amira", title: "SLA & Regulatory Agent" },
  { key: "x_aya", name: "Aya", title: "Network Twin & AIOps", portrait: "/agents/aya.webp" },
  { key: "x_basel", name: "Basel", title: "Permits & Third-Party Damage", portrait: "/agents/basel.webp" },
];
const O = {
  services: { active: 2168, protected: 272, critical: 140 },
  tickets: { open: 15, byPriority: { P1: 1, P2: 6, P3: 6, P4: 2 }, overdue: 0 },
  qos: { r6: { value: 0.914, target: 0.9, faults: 266 }, r5: { value: 0.953, target: 0.95 } },
  orders: { open: 56, atRisk: 6, pipelineQar: 14_592_500, delivered90: 114 },
  permits: { active: 58, highRisk: 5 },
};
const HIST = { totals: { faults: 114, repaired: 89, majors: 2, alarms24h: 32 }, averages: { withinSlaPct: 96.6 } };
const MONTHS = [{ month: "2026-10", services: 2160, mrc: 39_500_000, credits: 12_300 }, { month: "2026-11", services: 2173, mrc: 39_871_542, credits: 6_548 }];
const TODAY = {
  totals: { running: 6, completed: 23, needsAttention: 1, waitingOnPeople: 2 },
  value: { revenueProtectedQar: 1_840_000, revenueRecoveredQar: 96_000, creditsAvoidedQar: 41_500, daysSaved: 14, hoursReturned: 37.5 },
  byAgent: [
    { key: "x_aya", name: "Aya", running: 0, completed: 2, now: null, missionId: "WF-3" },
    { key: "operations", name: "Yousef", title: "NOC Incident Agent", running: 2, completed: 5, now: "Restoring LUS-WB-02", missionId: "WF-1" },
    { key: "finance", name: "Amira", running: 1, completed: 2, now: "Credits waiting for approval", missionId: "WF-2" },
    { key: "hr", name: "Hana", running: 0, completed: 0, now: null, missionId: null },
  ],
  cast: { people: 9, partners: 5, customers: 7 },
};

test("numbers read as the headlines show them", () => {
  assert.equal(W.qar(4200), "QAR 4,200");
  assert.equal(W.qar(96_000), "QAR 96.0K");
  assert.equal(W.qar(184_000), "QAR 184K");
  assert.equal(W.qar(1_840_000), "QAR 1.84M");
  assert.equal(W.qar(39_871_542), "QAR 39.9M");
  assert.equal(W.qar(-12_000), "−QAR 12.0K");
  assert.equal(W.qar(null), "—");
  assert.equal(W.plural(1, "mission"), "1 mission");
  assert.equal(W.plural(23, "mission"), "23 missions");
  assert.equal(W.plural(2, "major incident"), "2 major incidents");
  assert.equal(W.pct(0.914), "91.4%");
  assert.equal(W.hoursText(37.5), "38 h");
  assert.equal(W.hoursText(3.5), "3.5 h");
  assert.equal(W.hoursText(4), "4 h");
});

test("agents are found by key, specialist ref, name or object, and named as a sentence", () => {
  assert.equal(W.agentKey("aya"), "x_aya");
  assert.equal(W.agentKey("operations"), "operations");
  assert.equal(W.findAgent(AGENTS, "aya").key, "x_aya");
  assert.equal(W.findAgent(AGENTS, "Yousef").key, "operations");
  assert.equal(W.findAgent(AGENTS, { key: "finance", name: "Amira" }).name, "Amira");
  // One of QNBN's agents the team does not list is known by the name it ships with.
  assert.deepEqual(W.findAgent(AGENTS, "x_rania"), { key: "x_rania", name: "Rania" });
  assert.equal(W.findAgent(AGENTS, "Nobody"), null);
  assert.equal(W.nameOf([], "transport"), "Karim");
  assert.equal(W.nameOf([{ key: "transport", name: "Khalifa" }], "transport"), "Khalifa");
  assert.equal(W.joinNames([]), "");
  assert.equal(W.joinNames(["Yousef"]), "Yousef");
  assert.equal(W.joinNames(["Yousef", "Karim"]), "Yousef and Karim");
  assert.equal(W.joinNames(["Yousef", "Karim", "Aya", "Karim"]), "Yousef, Karim and Aya");
});

test("each headline tile says what the workforce delivered, and who", () => {
  const s = W.tileStories({ o: O, hist: HIST, months: MONTHS, today: TODAY, agents: AGENTS });
  assert.equal(s.repairs.text, "Yousef and Karim with Gulf FiberWorks");
  assert.deepEqual(s.repairs.agents, ["operations", "transport"]);
  assert.equal(s.orders.text, "Reem delivering 50 on track");
  assert.equal(s.availability.text, "Yousef and Aya restored 2 major incidents");
  assert.equal(s.services.text, "Reem delivered 114 new in 90 days");
  assert.equal(s.faults.text, "Yousef on 7 urgent · Layla on 8");
  assert.equal(s.supply.text, "Reem and Basel, with Ashghal permits");
  assert.equal(s.revenue.text, "Amira billed 2,173 services");
  assert.equal(s.value.text, "23 missions done · 38 h back to people");
  // The ledger's hours (as "Success, measured" says them) win over the day's own estimate once they are read.
  assert.equal(W.tileStories({ o: O, hist: HIST, months: MONTHS, today: TODAY, staffHours: 35.04, agents: AGENTS }).value.text, "23 missions done · 35 h back to people");
  // The busiest agents of the day are the faces behind the value.
  assert.deepEqual(s.value.agents, ["operations", "finance", "x_aya"]);
  for (const [tile, x] of Object.entries(s)) assert.doesNotMatch(x.text, /Fabric|KQL|Dynamics|Foundry|token|Azure|undefined|NaN/, tile);
});

test("tiles read well on a quiet network and before the workforce's day is known", () => {
  const quiet = { ...O, tickets: { open: 0, byPriority: { P1: 0, P2: 0, P3: 0, P4: 0 } } };
  const s = W.tileStories({ o: quiet, hist: { totals: { majors: 0 } }, months: [], today: null, missions: { done: 4, running: 1 }, staffHours: 0, agents: [] });
  assert.equal(s.faults.text, "Yousef and Layla: every service is up");
  assert.equal(s.availability.text, "Yousef and Aya on every cable, around the clock");
  assert.equal(s.revenue.text, "Amira bills every service");
  assert.equal(s.value.text, "4 missions done");
  assert.equal(W.tileStories({ o: { ...O, tickets: { open: 3, byPriority: { P1: 0, P2: 0, P3: 3, P4: 0 } } }, agents: AGENTS }).faults.text, "Layla on 3 · none urgent");
  assert.equal(W.tileStories({ o: { ...O, tickets: { open: 2, byPriority: { P1: 2, P2: 0, P3: 0, P4: 0 } } }, agents: AGENTS }).faults.text, "Yousef on 2 urgent");
  assert.equal(W.tileStories({ o: O, agents: AGENTS }).value.text, "Counting the day's missions…");
});

test("the charts say what the agents did with them, without system names", () => {
  const c = W.chartStories({ o: O, hist: { ...HIST, averages: { withinSlaPct: 96.6 } }, months: MONTHS, agents: AGENTS });
  assert.equal(c.days.text, "Yousef and Karim: 89 repairs, 96.6% inside the SLA");
  assert.equal(c.hours.text, "Aya reads every cable each minute · 32 alarms triaged");
  assert.equal(c.causes.text, "90 days · Basel tracks 58 digs near the fibre today");
  assert.equal(c.revenue.text, "QAR 39.9M billed this month by Amira");
  assert.equal(c.orders.text, "Reem moves 56 orders to handover · 114 delivered in 90 days");
  assert.equal(c.queue.text, "15 open · Yousef and Karim on every repair clock");
  assert.equal(W.chartStories({ o: O, agents: AGENTS }).days.text, "last 30 days");
  for (const [chart, x] of Object.entries(c)) assert.doesNotMatch(x.text, /Fabric|KQL|Dynamics|RFTS|Azure|undefined|NaN/, chart);
});

test("on shift: the workforce's day, busiest first, with the team's faces", () => {
  const rows = W.onShift({ today: TODAY, agents: AGENTS });
  assert.deepEqual(rows.map((r) => r.key), ["operations", "finance", "x_aya", "hr"]);
  assert.equal(rows[0].title, "NOC Incident Agent");
  assert.equal(rows[0].missionId, "WF-1");
  assert.equal(rows[2].portrait, "/agents/aya.webp");
  assert.equal(rows[3].name, "Hana");
});

test("on shift without the workforce's day: the console's own missions", () => {
  const work = [
    { agent: AGENTS[0], running: 0, completed: 3, now: null, missionId: "WF-5" },
    { agent: AGENTS[2], running: 1, completed: 0, now: "Splicing crew to MH-114", missionId: "WF-6" },
    { agent: AGENTS[1], running: 0, completed: 0, now: null, missionId: null, onCall: true },
  ];
  const rows = W.onShift({ today: null, agents: AGENTS, work });
  assert.deepEqual(rows.map((r) => r.key), ["transport", "frontoffice", "concierge"]);
  assert.equal(rows[1].now, "On a call");
  assert.equal(W.onShift({ today: { byAgent: [] }, agents: AGENTS, work }).length, 3);
});

test("the cast reads as counts or as lists", () => {
  assert.deepEqual(W.castOf({ people: 9, partners: 5, customers: 7 }), { people: { count: 9, names: [] }, partners: { count: 5, names: [] }, customers: { count: 7, names: [] } });
  const lists = W.castOf({
    people: [{ name: "Mariam Al-Sulaiti", role: "Duty NOC Manager" }],
    partners: [{ name: "Dispatch agent", org: "Gulf FiberWorks" }, { name: "Crew agent", org: "Gulf FiberWorks" }, "Ashghal permits"],
    customers: [{ name: "Noor Al-Thani", org: "Ooredoo" }],
  });
  assert.equal(lists.people.count, 1);
  assert.deepEqual(lists.people.names, ["Mariam Al-Sulaiti, Duty NOC Manager"]);
  // Partners and clients are known by their organisation: two agents of one partner count once.
  assert.deepEqual(lists.partners, { count: 2, names: ["Gulf FiberWorks", "Ashghal permits"] });
  assert.deepEqual(lists.customers, { count: 1, names: ["Ooredoo"] });
  assert.equal(W.castOf({ customers: [] }).customers.count, 0);
  assert.equal(W.castOf(null).people.count, 0);
});

test("the day in one line, from the workforce's day or the console's own count", () => {
  assert.equal(W.dayLine(TODAY), "23 missions done · 6 running · 2 waiting on people · 1 needs attention");
  assert.equal(W.dayLine({ totals: { running: 0, completed: 1 } }), "1 mission done · 0 running");
  assert.equal(W.dayLine(null, { done: 3, running: 2 }), "3 missions done · 2 running");
  assert.equal(W.dayLine(null), "");
});
