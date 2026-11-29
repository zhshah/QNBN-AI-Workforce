// V7 unit tests: the AI Orchestrator works on anything. Outside partners and suppliers are reachable in every edition,
// a plan can add or change a contact (a number the person gave), and an approval can name the one person who decides,
// with the amount read from an answer a call captured. Nothing here reaches Azure: every check is in memory.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { CONTACTS } = await import("../server/personas.js");
const { checkScenario, designer } = await import("../server/designer.js");
const { access } = await import("../server/access.js");
const { industry } = await import("../server/industry.js");
const { approvers } = await import("../server/approvers.js");
const { amountIn } = await import("../server/playbooks/custom.js");
const { cleanPlan, compile, evaluate, mentionables, phoneOf } = await import("../server/orchestrator.js");

// A person with exactly these permissions (Access management is stubbed: no files are read or written).
const person = (permissions, limit = null) => ({ kind: "signed-in", id: `test-${permissions.join("-")}`, name: "Test Person", upn: "test@example.invalid", user: null, permissions, limit });
access.effective = (identity) => ({ roles: [], permissions: new Set(identity.permissions ?? []), all: false, approvalLimit: identity.limit ?? null });
access.check = (identity, permission, { amount = null } = {}) => {
  if (permission === null) return { ok: true };
  if (!identity.permissions?.includes(permission)) return { ok: false, reason: "missing", message: `missing ${permission}` };
  if (permission === "missions.approve" && identity.limit != null && amount != null && amount > identity.limit) return { ok: false, reason: "limit", limit: identity.limit, message: "over the limit" };
  return { ok: true };
};

const plan = (steps, extra = {}) => cleanPlan({ title: "Limousine to the airport", summary: "A test", lead_agent: "transport", steps, ...extra });
const EVERYTHING = ["missions.start", "calls.place", "messages.send", "missions.approve", "designer.processes"];
const hotel = industry.active;
const telecom = () => industry.pack("telecom");
/** Runs `fn` as if the Designer's database were connected (contacts can be saved). */
function withSql(fn) {
  const before = designer.status.source;
  designer.status.source = "sql";
  try {
    return fn();
  } finally {
    designer.status.source = before;
  }
}

test("phone numbers: Qatar numbers without a country code get +974; 00 becomes +; spaces and dashes go", () => {
  assert.equal(phoneOf("5557 2293"), "+97455572293");
  assert.equal(phoneOf("4444-1234"), "+97444441234");
  assert.equal(phoneOf("0097455512345"), "+97455512345");
  assert.equal(phoneOf("+1 (555) 458-1775"), "+15554581775");
  assert.equal(phoneOf(""), "");
});

test("captured amounts: the figure next to the currency, else the only figure; never a guess between several", () => {
  assert.equal(amountIn("QAR 1,250"), 1250);
  assert.equal(amountIn("4 passengers, QAR 650 one way"), 650);
  assert.equal(amountIn("4 passengers, 650 QAR"), 650);
  assert.equal(amountIn("650 riyals"), 650);
  assert.equal(amountIn("9500"), 9500);
  assert.equal(amountIn("about 1.2k"), 1200);
  // Several figures and no currency: which one is the price is a person's call, not a guess.
  assert.equal(amountIn("S-Class, 2 hours, 9500"), null);
  assert.equal(amountIn("for 4 passengers: 650"), null);
  assert.equal(amountIn("fifty thousand riyals"), null);
  assert.equal(amountIn("(not recorded)"), null);
});

test("new:<ref> names the same new contact or agent however the model writes it", () => {
  const p = plan([
    { type: "contact", title: "Add the driver", contact: { ref: "Zarak_Khan", name: "Zarak Khan", role: "Chauffeur", organisation: "Pearl Luxury Limousines", phone: "+97455512345" } },
    { type: "create_agent", title: "A travel desk agent", new_agent: { ref: "Travel-Desk", name: "Noor", title: "Travel Desk Agent", skills: ["sms"] } },
    { type: "sms", agent: "new:TRAVEL_DESK", to: "new:Zarak-Khan", title: "Text the pickup", message: "Pickup at 12:00" },
  ]);
  assert.equal(p.steps[0].contact.ref, "zarakkhan");
  assert.equal(p.steps[1].newAgent.ref, "traveldesk");
  assert.equal(p.steps[2].to, "new:zarakkhan");
  assert.equal(p.steps[2].agent, "new:traveldesk");
  withSql(() => {
    const v = evaluate(p, person([...EVERYTHING, "designer.agents"]));
    assert.equal(v.steps[2].verdict.status, "ok", JSON.stringify(v.steps[2].verdict));
  });
});

test("contacts: outside the hotel every outside partner and supplier is offered; the hotel's own staff are not", () => {
  const ids = () => new Set(mentionables().map((m) => m.id));
  try {
    industry.active = telecom;
    const there = ids();
    assert.ok(there.has("contact:transport_vendor"), "the limousine company");
    assert.ok(there.has("contact:chauffeur"), "its chauffeur");
    assert.ok(there.has("contact:travel_partner"), "the corporate travel desk");
    assert.ok(!there.has("contact:duty_engineer"), "the hotel's duty engineer is not QNBN's");
    assert.equal(mentionables().find((m) => m.id === "contact:transport_vendor").group, "Partners & suppliers");
    // A plan in Telecommunications may call the limousine company; the hotel's own staff are refused by name, never by key.
    const p = plan([
      { type: "call", agent: "transport", to: "transport_vendor", title: "Get the best rate", goal: "Best rate", capture: ["Quote"] },
      { type: "email", agent: "transport", to: "duty_engineer", title: "Tell them", subject: "Hi", message: "Hello" },
    ]);
    const v = evaluate(p, person(EVERYTHING));
    assert.equal(v.steps[0].verdict.status, "ok");
    assert.equal(v.steps[1].verdict.status, "blocked");
    assert.match(v.steps[1].verdict.reasons[0], /Rajesh Menon is not in the contacts here yet/);
  } finally {
    industry.active = hotel;
  }
  assert.ok(ids().has("contact:duty_engineer"), "in the hotel, its own staff are contacts");
});

test("contact steps: a number the person gives changes the contact when they confirm; it needs the Designer permission and its database", () => {
  const p = plan([
    { type: "contact", title: "Use the number Zahir gave", contact: { key: "transport_vendor", phone: "5557 2293" } },
    { type: "call", agent: "transport", to: "transport_vendor", title: "Get the best rate", goal: "Best rate", capture: ["Quote"] },
  ]);
  assert.equal(p.steps[0].contact.phone, "+97455572293");
  // Without the database, nothing can be saved: blocked, and why.
  const offline = evaluate(p, person(EVERYTHING));
  assert.equal(offline.steps[0].verdict.status, "blocked");
  assert.match(offline.steps[0].verdict.reasons[0], /Azure SQL/);
  withSql(() => {
    // Someone whose roles cannot edit contacts cannot have the AI do it either.
    const viewer = evaluate(p, person(["missions.start", "calls.place"]));
    assert.equal(viewer.steps[0].verdict.status, "blocked");
    assert.match(viewer.steps[0].verdict.reasons[0], /saving contacts needs/);
    const v = evaluate(p, person(EVERYTHING));
    assert.equal(v.verdict.ok, true);
    assert.equal(v.steps[0].verdict.status, "ok");
    assert.match(v.steps[0].verdict.reasons[0], /Updates Pearl Luxury Limousines' phone when you confirm/);
    assert.deepEqual(v.steps[0].contactView, { name: "Pearl Luxury Limousines", organisation: "Pearl Luxury Limousines", update: true, fields: ["phone"], phone: "+974 ···· 2293", email: null });
  });
  // The contact step is preparation: the mission itself is only the call.
  assert.deepEqual(
    compile(p, (key) => key).steps.map((s) => s.type),
    ["call", "end"],
  );
});

test("contact steps: someone new is reached as new:<ref>; a twin of an existing contact changes that contact instead", () => {
  const p = plan([
    { type: "contact", title: "Add the driver", contact: { ref: "zarak", name: "Zarak Khan", role: "Chauffeur", organisation: "Pearl Luxury Limousines", phone: "+97455512345" } },
    { type: "call", agent: "transport", to: "transport_vendor", partner: "new:zarak", title: "Book it with the driver on the line", goal: "Confirm the booking", capture: ["Booking reference"] },
    { type: "sms", agent: "transport", to: "new:zarak", title: "Text the pickup", message: "Pickup at 12:00" },
  ]);
  withSql(() => {
    const v = evaluate(p, person(EVERYTHING));
    assert.equal(v.verdict.ok, true, JSON.stringify(v.steps.map((s) => s.verdict)));
    assert.match(v.steps[0].verdict.reasons[0], /Adds Zarak Khan \(Pearl Luxury Limousines\) to the contacts when you confirm/);
    assert.equal(v.steps[0].contactView.update, false);
  });
  // The engine reaches the contact the confirm saved; without it the plan cannot compile.
  const s = compile(p, (key) => key, (key) => (key === "new:zarak" ? "chauffeur" : key));
  assert.equal(s.steps[0].partner.contact, "chauffeur");
  assert.equal(s.steps[1].to, "chauffeur");
  assert.throws(() => compile(p, (key) => key), /contacts/);
  // Someone the plan never adds is refused.
  const ghost = evaluate(plan([{ type: "email", agent: "transport", to: "new:ghost", title: "Email", subject: "Hi", message: "Hello" }]), person(EVERYTHING));
  assert.equal(ghost.steps[0].verdict.status, "blocked");
  assert.match(ghost.steps[0].verdict.reasons[0], /not in the contacts here yet/);
  // "Adding" the limousine company again finds it: its new email changes the contact, no twin is made.
  const twin = plan([{ type: "contact", title: "Their bookings desk", contact: { ref: "pearl", name: "Pearl Luxury Limousines", organisation: "Pearl Luxury Limousines", email: "Bookings@Pearl-Limo.example.com" } }]);
  withSql(() => {
    const t = evaluate(twin, person(EVERYTHING));
    assert.equal(t.steps[0].contactView.update, true);
    assert.deepEqual(t.steps[0].contactView.fields, ["email"]);
    assert.equal(t.steps[0].contactView.email, "b···@pearl-limo.example.com");
  });
  // A bad number is refused with the Designer's own words.
  const bad = plan([{ type: "contact", title: "Add", contact: { ref: "x", name: "Someone", role: "Driver", phone: "12" } }]);
  withSql(() => assert.match(evaluate(bad, person(EVERYTHING)).steps[0].verdict.reasons.join(" "), /international format/));
});

test("named approvers: resolved, checked like any approver, and they alone decide; the amount can come from a captured quote", () => {
  const p = plan([
    { type: "call", agent: "transport", to: "transport_vendor", title: "Get the best rate", goal: "Best rate", capture: ["Quote"] },
    { type: "approval", agent: "finance", title: "Approve the limousine at {Quote}", op: "po.approve", approver: "me", amount_from: "{Quote}", sign_off: false },
  ]);
  assert.equal(p.steps[1].signOff, true, "a named approver always decides");
  assert.equal(p.steps[1].amountFrom, "Quote");
  const me = person(["missions.start", "calls.place", "missions.approve"]);
  const v = evaluate(p, me);
  assert.equal(v.steps[1].verdict.status, "approval");
  assert.match(v.steps[1].verdict.reasons[0], /^You approve the “Quote” once it is captured \(in the app\)/);
  assert.deepEqual(v.steps[1].approverPerson, { id: me.id, upn: me.upn, name: "Test Person" });
  // The mission's approval step carries who decides and where the amount comes from.
  const step = compile(v, (key) => key).steps.find((s) => s.type === "approval");
  assert.deepEqual(step.approver, { id: me.id, upn: "test@example.invalid", name: "Test Person" });
  assert.equal(step.amountFrom, "Quote");
  assert.equal(step.signOff, true);
  // Someone who may not approve cannot be named; nor can someone nobody can find.
  const cannot = evaluate(p, person(["missions.start", "calls.place"]));
  assert.equal(cannot.steps[1].verdict.status, "blocked");
  assert.match(cannot.steps[1].verdict.reasons[0], /You can't approve it: approving is not in your roles/);
  const limited = evaluate(plan([{ type: "approval", agent: "finance", title: "Approve", op: "po.approve", amount: 9000, approver: "me" }]), person(["missions.start", "missions.approve"], 2000));
  assert.match(limited.steps[0].verdict.reasons[0], /approval limit is QAR 2,000/);
  const nobody = evaluate(plan([{ type: "approval", agent: "finance", title: "Approve", op: "po.approve", approver: "nobody@nowhere.invalid" }]), me);
  assert.equal(nobody.steps[0].verdict.status, "blocked");
  assert.match(nobody.steps[0].verdict.reasons[0], /can't find nobody@nowhere.invalid/);
  // Only the named person decides, wherever the card is (Teams, the app): the designated approvers step aside.
  const nominee = { id: me.id, upn: me.upn, name: me.name };
  assert.equal(approvers.mayDecide(me, { type: "purchases", nominee }).ok, true);
  const other = approvers.mayDecide({ id: "someone-else", upn: "else@example.invalid", name: "Someone Else" }, { type: "purchases", nominee });
  assert.equal(other.ok, false);
  assert.match(other.message, /sent to Test Person/);
  const route = approvers.route("purchases", { nominee });
  assert.equal(route.named, true);
  assert.deepEqual(
    route.people.map((x) => x.name),
    ["Test Person"],
  );
  // An approval whose amount is only known during the work always goes to a person, whatever the plan said.
  const later = plan([
    { type: "call", agent: "transport", to: "transport_vendor", title: "Get the best rate", goal: "Best rate", capture: ["Quote"] },
    { type: "approval", agent: "finance", title: "Approve {Quote}", op: "po.approve", amount_from: "Quote", sign_off: false },
  ]);
  assert.equal(later.steps[1].signOff, true);
  // Access management › Approvers names people for purchase orders: a named approver must be one of them, when the plan is
  // checked and again when the step runs; a made-up nominee with a designated approver's ID and another account decides nothing.
  const alice = { id: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b", upn: "alice@example.com", name: "Alice Approver" };
  approvers.nominees = (type) => (type === "purchases" ? [{ ...alice, note: null }] : []);
  try {
    const blocked = evaluate(p, me);
    assert.equal(blocked.steps[1].verdict.status, "blocked");
    assert.match(blocked.steps[1].verdict.reasons[0], /Purchase orders are approved by Alice Approver/);
    assert.equal(approvers.named("purchases", nominee).person, null);
    assert.deepEqual(
      approvers.route("purchases", { nominee }).people.map((x) => x.name),
      ["Alice Approver"],
    );
    assert.equal(approvers.mayDecide(me, { type: "purchases", nominee }).ok, false);
    const spoof = { id: alice.id, upn: "mallory@example.com", name: "Alice Approver" };
    const mallory = { id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", upn: "mallory@example.com", name: "Mallory" };
    assert.equal(approvers.mayDecide(mallory, { type: "purchases", nominee: spoof }).ok, false);
    assert.equal(approvers.mayDecide(alice, { type: "purchases", nominee: spoof }).ok, true);
    assert.deepEqual(approvers.route("purchases", { nominee: spoof }).people, [{ id: alice.id, upn: null, name: "Alice Approver", note: "named in the plan" }]);
  } finally {
    delete approvers.nominees;
  }
});

test("the Designer keeps a named approver and a captured amount on an approval step, and refuses a nameless approver", () => {
  const lead = "finance";
  const s = checkScenario(
    {
      name: "Approve a quote",
      leadAgent: lead,
      steps: [
        { id: "s0", type: "call", agent: "transport", contact: "transport_vendor", goal: "Best rate", outcomes: [{ label: "Quoted", next: "s1" }], capture: ["Quote"] },
        { id: "s1", type: "approval", agent: lead, title: "Approve {Quote}", op: "po.approve", signOff: false, approver: { id: "0d3a1c52-2b8e-4b47-9e61-5a7f2c1d9e10", upn: "Admin@Example.com", name: "Zahir Shah" }, amountFrom: "{Quote}", next: "s2", otherwise: "s2" },
        { id: "s2", type: "end", status: "completed" },
      ],
    },
    "SC-000009",
  ).scenario;
  assert.deepEqual(s.steps[1].approver, { id: "0d3a1c52-2b8e-4b47-9e61-5a7f2c1d9e10", upn: "admin@example.com", name: "Zahir Shah" });
  assert.equal(s.steps[1].amountFrom, "Quote");
  assert.equal(s.steps[1].signOff, true);
  assert.throws(() => checkScenario({ name: "Bad", leadAgent: lead, steps: [{ id: "s1", type: "approval", agent: lead, title: "Approve", op: "po.approve", approver: { name: "No account" } }] }, "SC-00000A"), /approver needs/);
  // The amount has to come from an answer some step captures.
  assert.throws(() => checkScenario({ name: "Bad", leadAgent: lead, steps: [{ id: "s1", type: "approval", agent: lead, title: "Approve", op: "po.approve", amountFrom: "Quote" }] }, "SC-00000B"), /no step captures “Quote”/);
  assert.equal(CONTACTS.transport_vendor.phone !== "+97455572293", true, "nothing here saved a contact");
});

test("the mission asks the named approver with the amount the call captured; no quote, no approval; an unclear one goes to a person", async () => {
  const { default: custom } = await import("../server/playbooks/custom.js");
  const approver = { id: "0d3a1c52-2b8e-4b47-9e61-5a7f2c1d9e10", upn: "zahir@example.com", name: "Zahir Shah" };
  // The named approver's own approval limit, as Access management would answer for them.
  const check = access.check;
  let limit = null;
  access.check = (identity, permission, opts = {}) => (identity.id === approver.id ? (limit != null && opts.amount > limit ? { ok: false, reason: "limit", limit } : { ok: true }) : check(identity, permission, opts));
  const run = async (decision, answers = { Quote: "QAR 650 one way, 4 passengers" }) => {
    const asked = [];
    const w = {
      id: "WF-7E57A1",
      lead: "transport",
      status: "working",
      statusText: "",
      steps: [],
      calls: [],
      guestId: null,
      data: {
        scenario: {
          name: "Limousine to the airport",
          steps: [
            { id: "s1", type: "approval", agent: "finance", title: "Approve the limousine at {Quote}", op: "po.approve", amount: null, signOff: true, approver, amountFrom: "Quote", next: "s2", otherwise: "s3" },
            { id: "s2", type: "end", status: "completed", summary: "Booked at {Quote}" },
            { id: "s3", type: "end", status: "needs_attention", summary: "Not approved" },
          ],
        },
        visits: [],
        // What the call before it captured: the partner's best rate (none when nobody answered).
        log: answers ? [{ type: "call", outcome: "quoted", label: "Quote given", title: "Get the best rate", answers }] : [],
      },
    };
    const engine = {
      get: (id) => (id === w.id ? w : null),
      update: async (_id, fn) => (fn(w), w),
      step: (x, key, patch) => Object.assign(x.steps.find((s) => s.key === key), patch),
      permitted: async (_id, args) => (asked.push(args), decision),
      pause: async () => {},
    };
    await custom.onRelease(engine, w);
    return { w, asked };
  };
  try {
    const yes = await run({ ok: true });
    assert.equal(yes.asked.length, 1);
    // The person as the directory knows them, by object ID (no account name from the plan to mix up).
    assert.deepEqual(yes.asked[0].nominee, { id: approver.id, upn: null, name: "Zahir Shah" });
    assert.equal(yes.asked[0].amount, 650);
    assert.equal(yes.asked[0].signOff, true);
    assert.match(yes.asked[0].what, /approve the limousine at QAR 650 one way/);
    assert.equal(yes.w.status, "completed");
    assert.match(yes.w.steps[0].detail, /QAR 650/);
    const no = await run({ ok: false, text: "Blocked by policy: a person declined it" });
    assert.equal(no.w.status, "needs_attention");
    assert.equal(no.w.statusText, "Not approved");
    // Nobody gave a quote: nothing is approved, and a person decides what happens next.
    const none = await run({ ok: true }, null);
    assert.equal(none.asked.length, 0);
    assert.equal(none.w.status, "needs_attention");
    assert.match(none.w.steps[0].detail, /Nothing to approve: no “Quote” was captured/);
    // A quote whose price is unclear goes to a person, who sees it, with no amount the policy could wave through.
    const unclear = await run({ ok: true }, { Quote: "S-Class, 2 hours, 9500" });
    assert.equal(unclear.asked[0].amount, null);
    assert.equal(unclear.asked[0].signOff, true);
    assert.match(unclear.asked[0].what, /could not be read from “S-Class, 2 hours, 9500”: check it before approving/);
    // A quote above what the named approver may approve goes to the designated approvers instead of waiting forever.
    limit = 500;
    const over = await run({ ok: true });
    assert.equal(over.asked[0].nominee, null);
    assert.equal(over.asked[0].amount, 650);
    assert.equal(over.asked[0].signOff, true);
    // Someone Access management no longer designates for purchase orders: the designated approvers decide.
    limit = null;
    approvers.nominees = (type) => (type === "purchases" ? [{ id: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b", upn: "alice@example.com", name: "Alice Approver", note: null }] : []);
    const moved = await run({ ok: true });
    assert.equal(moved.asked[0].nominee, null);
  } finally {
    access.check = check;
    delete approvers.nominees;
  }
});
