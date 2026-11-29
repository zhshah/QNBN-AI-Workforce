// The AI Orchestrator's collaboration view: who is waiting on whom in an orchestrated run, from the plan, its execution
// and the live missions (src/components/orchestrator/collabModel.js, pure: no React, no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { collaboration, liveSteps } from "../src/components/orchestrator/collabModel.js";

const NOW = Date.parse("2026-01-12T10:00:00Z");
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();

const plan = {
  title: "12 new 5G tower links in Lusail for Ooredoo",
  lead: "frontoffice",
  steps: [
    { n: 1, type: "data", agent: "operations", title: "Check the feasibility", stream: "Feasibility" },
    { n: 2, type: "partner", agent: "operations", partnerAgent: "gfw", title: "Book Gulf FiberWorks' splicing crews", stream: "Feasibility" },
    { n: 3, type: "human", agent: "operations", assigneePerson: { name: "Fatima Al-Kuwari" }, title: "Confirm the Ashghal permits", stream: "Feasibility" },
    { n: 4, type: "email", agent: "frontoffice", to: "c_ooredoo", title: "Tell Ooredoo the plan", stream: "Commercial" },
    { n: 5, type: "d365record", agent: "frontoffice", title: "Put the opportunity in Dynamics 365", d365: { op: "create", table: "opportunity", fields: { name: "12 5G tower links" } }, gate: { amount: 1_250_000 }, recordView: { op: "create", table: "opportunity", label: "Opportunity", text: "the opportunity" }, stream: "Commercial" },
    { n: 6, type: "run_playbook", agent: "operations", playbook: "test.links", playbookView: { label: "Build the tower links", agents: [{ key: "x_reem", name: "Reem" }] }, title: "Build the links", stream: "Build" },
    { n: 7, type: "approval", agent: "finance", title: "Approve the crews' purchase order", amount: 90_000, stream: "Build" },
  ],
  streams: [
    { label: "Feasibility", steps: [1, 2, 3], after: null },
    { label: "Commercial", steps: [4, 5], after: null },
    { label: "Build", steps: [6, 7], after: 2 },
  ],
};
const execution = {
  version: 1,
  startedAt: ago(80),
  streams: [
    { label: "Feasibility", lead: "operations", steps: [1, 2, 3], after: null, mission: "WF-A" },
    { label: "Commercial", lead: "frontoffice", steps: [4, 5], after: null, mission: "WF-B" },
    { label: "Build", lead: "operations", steps: [6, 7], after: 2, mission: null },
  ],
  missions: [
    { id: "WF-A", kind: "plan", stream: 0 },
    { id: "WF-B", kind: "plan", stream: 1 },
  ],
  pending: [
    { kind: "stream", stream: 2, title: "Build", afterN: 2 },
    { kind: "process", n: 6, title: "Build the tower links", stream: 2, afterN: 2 },
  ],
};
const workflows = [
  {
    id: "WF-A",
    status: "working",
    steps: [
      { key: "s1", status: "done", actor: "operations", title: "Check the feasibility", detail: "11 of 12 sites are within 350 m of the ring", at: ago(40) },
      { key: "s2", status: "running", actor: "operations", title: "Book Gulf FiberWorks' splicing crews", detail: "Asking Gulf FiberWorks over A2A…", at: ago(20) },
      { key: "s3", status: "pending", actor: "operations", title: "Confirm the Ashghal permits", at: null },
    ],
    access: { pending: [] },
  },
  {
    id: "WF-B",
    status: "awaiting_approval",
    steps: [
      { key: "s1", status: "done", actor: "frontoffice", title: "Tell Ooredoo the plan", detail: "Sent", at: ago(78), emailId: "E-1" },
      { key: "reply_IN-1", status: "done", actor: "human:c_ooredoo", title: "Ooredoo confirmed it by email", detail: "Yes, go ahead with the 12 links", at: ago(60) },
      { key: "s2", status: "waiting", actor: "frontoffice", title: "Put the opportunity in Dynamics 365", detail: "Waiting for Fatima Al-Kuwari's approval", at: ago(75) },
    ],
    access: { pending: [{ id: "AR-1", step: "s2", nominee: "Fatima Al-Kuwari", amount: 1_250_000, at: ago(75) }] },
  },
];
const people = new Map([["c_ooredoo", { type: "customer", label: "Ooredoo", detail: "Wholesale" }]]);
const partners = [{ id: "gfw", name: "FiberWorks agent", organisation: "Gulf FiberWorks (GFW)" }];

test("live steps: each workstream's mission keys skip the steps run outside it (processes and playbooks)", () => {
  const live = liveSteps(plan, execution, workflows);
  assert.deepEqual([live.get(1).key, live.get(2).key, live.get(3).key, live.get(4).key, live.get(5).key], ["s1", "s2", "s3", "s1", "s2"]);
  assert.equal(live.get(6).status, "queued", "a playbook waiting for its workstream");
  assert.equal(live.get(7).status, "queued");
  // Once its workstream runs, the approval after the playbook is that mission's first step.
  const started = { ...execution, streams: execution.streams.map((s, i) => (i === 2 ? { ...s, mission: "WF-C" } : s)), missions: [...execution.missions, { id: "WF-P", kind: "process", n: 6, playbook: "test.links" }] };
  const more = [...workflows, { id: "WF-C", status: "working", steps: [{ key: "s1", status: "pending" }] }, { id: "WF-P", status: "working", steps: [] }];
  const again = liveSteps(plan, started, more);
  assert.equal(again.get(7).key, "s1");
  assert.equal(again.get(6).status, "running");
  assert.equal(again.get(6).mission.id, "WF-P");
});

test("who is waiting on whom: a person's approval, a partner's agent, a workstream; the replies that came back", () => {
  const c = collaboration(plan, execution, workflows, { people, partners, now: NOW });
  assert.equal(c.lanes.length, 3);
  const [a, b, build] = c.lanes;
  assert.deepEqual([a.letter, a.label, a.state, b.state, build.state], ["A", "Feasibility", "active", "waiting", "queued"]);
  assert.deepEqual(build.handoff, { n: 2, from: 0, title: "Book Gulf FiberWorks' splicing crews", state: "waiting", answers: null, since: execution.startedAt });

  const crews = a.items.find((it) => it.n === 2);
  assert.deepEqual([crews.holder, crews.party.kind, crews.party.name, crews.minutes], ["them", "a2a", "Gulf FiberWorks", 20]);
  assert.deepEqual(crews.handsTo, [{ lane: 2, letter: "C", label: "Build", state: "waiting" }]);
  const data = a.items.find((it) => it.n === 1);
  assert.deepEqual([data.state, data.holder, data.party.kind], ["done", null, "system"]);

  const write = b.items.find((it) => it.n === 5);
  assert.deepEqual([write.holder, write.party.kind, write.party.name, write.amount, write.pending.id, write.minutes], ["them", "approver", "Fatima Al-Kuwari", 1_250_000, "AR-1", 75]);
  const email = b.items.find((it) => it.n === 4);
  assert.deepEqual(
    email.replies.map((r) => [r.kind, r.name, r.text]),
    [["customer", "Ooredoo", "Yes, go ahead with the 12 links"]],
  );

  // Longest first: the Build workstream (80 min), the opportunity's approval (75), the partner's agent (20).
  assert.deepEqual(
    c.waits.map((w) => [w.kind, w.n, w.minutes]),
    [
      ["workstream", 2, 80],
      ["approver", 5, 75],
      ["a2a", 2, 20],
    ],
  );
  assert.deepEqual([c.waits[0].party.name, c.waits[0].party.letter], ["Feasibility", "A"]);
  assert.equal(c.waits[0].detail, null, "the step it waits for is with a partner's agent, running");
  assert.deepEqual([c.counts.people, c.counts.partners, c.counts.customers, c.counts.workstreams, c.counts.handoffsDone], [1, 1, 0, 1, 1]);
  assert.equal(c.counts.replies, 1);
  assert.equal(c.headline, "3 hand-offs open: waiting on 1 person, 1 partner and 1 workstream");
});

test("a person's task and a partner's answer come back on their steps; a finished run waits on nobody", () => {
  const done = [
    { ...workflows[0], status: "completed", steps: [{ ...workflows[0].steps[0] }, { key: "s2", status: "done", actor: "operations", title: "Book the crews", detail: "Gulf FiberWorks: “Two crews from Monday”", a2a: "X-7", at: ago(10) }, { key: "s3", status: "done", actor: "operations", title: "Confirm the permits", detail: "Done by Fatima Al-Kuwari: permits filed with Ashghal", at: ago(5) }] },
    { ...workflows[1], status: "completed", steps: workflows[1].steps.map((s) => ({ ...s, status: "done" })), access: { pending: [] } },
  ];
  const c = collaboration(plan, { ...execution, finishedAt: ago(1) }, done, { people, partners, now: NOW });
  assert.equal(c.finished, true);
  assert.deepEqual(c.waits, []);
  const [a] = c.lanes;
  assert.deepEqual(
    a.items.map((it) => [it.n, it.state, it.holder]),
    [
      [1, "done", null],
      [2, "done", null],
      [3, "done", null],
    ],
  );
  assert.deepEqual(a.items[1].replies[0], { kind: "a2a", name: "Gulf FiberWorks", title: "Answered over A2A", text: "Two crews from Monday", ok: true, at: ago(10), clock: null });
  assert.deepEqual([a.items[2].replies[0].kind, a.items[2].replies[0].name, a.items[2].replies[0].text], ["colleague", "Fatima Al-Kuwari", "permits filed with Ashghal"]);
  assert.equal(c.lanes[2].handoff.state, "stopped", "the Build workstream never started");
  assert.match(c.headline, /^Delivered: \d+ hand-offs between agents, people and partners, 3 replies back$/);
  // Who took part: Fatima and the opportunity's approver, Gulf FiberWorks' agent, Ooredoo; not the steps that never ran.
  assert.deepEqual(c.involved, { people: 2, partners: 1, customers: 1, workstreams: 0, workforce: 0 });
  // An approval names who gave it.
  const approved = collaboration({ ...plan, steps: plan.steps.map((s) => (s.n === 3 ? { ...s, type: "approval", assigneePerson: null } : s)) }, { ...execution, finishedAt: ago(1) }, [{ ...done[0], steps: [done[0].steps[0], done[0].steps[1], { key: "s3", status: "done", actor: "operations", title: "Approve", detail: "Approved by Dr. Mariam Al-Sulaiti in Microsoft Teams (QAR 90,000)", at: ago(5) }] }, done[1]], { people, partners, now: NOW });
  assert.deepEqual(approved.lanes[0].items[2].party, { kind: "approver", name: "Dr. Mariam Al-Sulaiti", sub: "approves" });
});

test("no plan or no run: nothing to draw; one line of work is one lane, its call live with the customer", () => {
  assert.equal(collaboration(null, execution, workflows), null);
  const single = { title: "Call Ooredoo", lead: "frontoffice", steps: [{ n: 1, type: "call", agent: "frontoffice", to: "c_ooredoo", title: "Call Ooredoo about the links" }] };
  const ex = { version: 1, startedAt: ago(3), missions: [{ id: "WF-1", kind: "plan" }] };
  const w = [{ id: "WF-1", status: "working", steps: [{ key: "s1", status: "running", actor: "frontoffice", title: "Call Ooredoo about the links", at: ago(2) }] }];
  const c = collaboration(single, ex, w, { people, now: NOW });
  assert.deepEqual([c.lanes.length, c.lanes[0].label, c.lanes[0].lead], [1, "The work", "frontoffice"]);
  assert.deepEqual(c.waits.map((x) => [x.kind, x.party.kind, x.party.name, x.minutes]), [["live", "customer", "Ooredoo", 2]]);
  assert.equal(c.headline, "Nobody is waiting: an agent is on the call now");
});
