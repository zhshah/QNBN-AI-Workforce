// Human in the loop › Escalation rules in plain words (src/components/humanloop/ruleWords.js): the one-sentence summary a
// manager reads at the top of a rule, the timeline's lines, what keeps a step from reaching its person (with the fix next
// to it), what stops a rule from being saved and whose Entra photo is asked for. Pure functions: no server, no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { draftOf, isDirty, nomineesOf, peopleFrom, photoOf, problems, reachNotes, stepLine, stepNotes, summary } from "../src/components/humanloop/ruleWords.js";

const people = [
  { ref: "user:1", kind: "user", name: "Zahir Hussain Shah", role: "NOC Engineer", teams: true, email: true, phone: false, call: false },
  { ref: "contact:noor", kind: "contact", name: "Noor Al-Jaber", role: "Key Account Manager", teams: true, email: true, phone: true, call: true },
  { ref: "contact:mariam", kind: "contact", name: "Eng. Mariam Al-Sulaiti", role: "Duty NOC Manager", teams: false, email: true, phone: true, call: true },
];
const channels = ["teams", "email", "sms", "whatsapp", "call"].map((key) => ({ key, label: key, on: key !== "whatsapp" }));
const ctx = { people, channels };
const rule = {
  kind: "email",
  label: "Emails that need a person",
  enabled: true,
  people: { owner: { ref: "user:1" }, backup: { ref: "contact:noor" }, manager: { ref: "contact:mariam" } },
  steps: [
    { after: 0, to: "owner", channels: ["teams", "email"] },
    { after: 10, to: "owner", channels: ["sms", "call"] },
    { after: 10, to: "backup", channels: ["teams", "email", "call"] },
    { after: 15, to: "manager", channels: ["teams", "email", "call"] },
  ],
  repeat: 30,
  remind: 60,
};

test("a rule reads as one sentence: who, how and when, a second step to the same person is a reminder", () => {
  assert.equal(
    summary(rule, draftOf(rule), ctx),
    "When an email needs a person, Zahir (first responder) is alerted at once by Teams and email; if nobody takes it, Zahir is reminded after 10 min by SMS and a phone call, then Noor (backup) is alerted after 20 min by Teams, email and a phone call, then Mariam (manager) is alerted after 35 min by Teams, email and a phone call; the last step repeats every 30 min until someone takes it, and whoever takes it is reminded after 1 h if it is still open.",
  );
  assert.deepEqual(stepLine(1, draftOf(rule), ctx), { when: "After 10 min", condition: "if nobody has taken it", action: "Remind Zahir (first responder)", how: "by SMS and a phone call", reminder: true });
  const off = { ...draftOf(rule), enabled: false };
  assert.equal(summary(rule, off, ctx), "When an email needs a person, nobody is alerted: this rule is off, so it only waits in the queue.");
});

test("what won't reach a person is said on the step, with the fix; a switched-off channel is skipped", () => {
  const draft = draftOf(rule);
  assert.deepEqual(stepNotes(1, draft, ctx), [{ tone: "warn", fix: "phone", text: "Zahir Hussain Shah has no mobile number, so SMS and a phone call won't reach them" }]);
  assert.deepEqual(stepNotes(3, draft, ctx), [{ tone: "warn", text: "Eng. Mariam Al-Sulaiti doesn't have the Teams app yet, so the Teams card won't reach them" }]);
  draft.steps[2].channels = ["whatsapp", "call"];
  assert.deepEqual(stepNotes(2, draft, ctx), [{ tone: "warn", text: "WhatsApp is switched off on the Channels page: this step skips it" }]);
  assert.match(summary(rule, draft, ctx), /Noor \(backup\) is alerted after 20 min by WhatsApp and a phone call \(WhatsApp off in Channels\)/);
  assert.deepEqual(reachNotes({ approver: true }, ["sms"]), [], "the designated approver is whoever Access management names");
});

test("a draft the server would refuse cannot be saved, and says why on the step", () => {
  const draft = { ...draftOf(rule), people: { ...draftOf(rule).people, backup: "" }, repeat: "1.5" };
  draft.steps[0].channels = [];
  assert.deepEqual(problems(draft), ["Step 1: choose at least one channel", "Step 3: choose the backup first", "Repeat the last step: a whole number of minutes from 0 (never) to 1440"]);
  assert.equal(stepNotes(2, draft, ctx)[0].text, "Nobody is chosen as backup yet: choose someone under Who, or alert someone else at this step");
  assert.equal(stepNotes(2, draft, ctx)[0].tone, "bad");
  assert.deepEqual(problems(draftOf(rule)), []);
});

test("unsaved changes: typed numbers and channel order are not changes; the designated approver stays with approvals", () => {
  const saved = draftOf(rule);
  assert.equal(isDirty({ ...saved, repeat: "30", steps: saved.steps.map((s) => ({ ...s, after: String(s.after), channels: [...s.channels].reverse() })) }, saved), false);
  assert.equal(isDirty({ ...saved, repeat: "31" }, saved), true);
  const approvals = { ...rule, kind: "approval", label: "Approvals waiting for a decision", people: { ...rule.people, owner: { ref: "approver" } } };
  assert.match(summary(approvals, draftOf(approvals), ctx), /^When an approval needs a person, the designated approver is alerted at once/);
  assert.deepEqual(peopleFrom(approvals, "email"), { people: { backup: "contact:noor", manager: "contact:mariam" }, kept: ["owner"] });
  assert.deepEqual(peopleFrom(rule, "approval").people, { owner: "user:1", backup: "contact:noor", manager: "contact:mariam" });
});

test("photos are asked for by Entra object ID only, never for a contact; the designated approvers once each, with their kinds", () => {
  const id = "6F1D2C3B-0000-4000-8000-00000000000A";
  assert.equal(photoOf(`user:${id}`), "/api/people/6f1d2c3b-0000-4000-8000-00000000000a/photo");
  assert.equal(photoOf(id.toLowerCase()), "/api/people/6f1d2c3b-0000-4000-8000-00000000000a/photo", "an approver is named by object ID");
  for (const ref of ["contact:c_noc_manager", `contact:${id}`, "approver", "user:presenter", "", null]) assert.equal(photoOf(ref), null, String(ref));
  const view = {
    types: [
      { key: "purchases", label: "Purchase orders", people: [{ id, name: "Noor Al-Jaber", inDirectory: true, enabled: true }] },
      { key: "other", label: "Anything else", people: [{ id, name: "Noor Al-Jaber", inDirectory: true, enabled: true }, { id: "b", name: "Left the company", inDirectory: false, enabled: true }] },
      { key: "rates", label: "Rate changes", people: [] },
    ],
  };
  assert.deepEqual(nomineesOf(view), [{ ref: id, name: "Noor Al-Jaber", kinds: ["Purchase orders", "Anything else"] }]);
  assert.deepEqual(nomineesOf(null), []);
});
