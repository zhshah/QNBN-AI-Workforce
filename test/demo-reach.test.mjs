// The starting records' test contacts outside the demo's tenant (server/qnbn-data.js, Admin › Organisation): a customer's
// deployment starts with none, so no starting client, partner, vendor or QNBN person is emailed, called or written into
// Dynamics 365 with the demonstration's addresses (they are the demo tenant's alone: server/demo-tenant.js). Without a
// test contact a person has no address or number on file, and Dynamics 365 gets no email or phone column for them. A
// test contact saved in Admin applies when the app restarts. Every file is the test's own; nothing reaches Azure.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const DIR = path.join(import.meta.dirname, `.demo-reach-${process.pid}`);
fs.mkdirSync(DIR, { recursive: true });
const FILES = Object.fromEntries(["SETTINGS", "ACCESS", "DIRECTORY", "DIRECTORY_SNAPSHOT", "INDUSTRY", "PLATFORM", "INTEGRATIONS", "QNBN", "DESIGNER_CACHE"].map((name) => [`${name}_FILE`, path.join(DIR, `${name.toLowerCase()}.json`)]));
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
for (const key of ["DEMO_INBOX", "PUBLIC_HOSTNAME", "M365_MAILBOX"]) delete process.env[key];
// A customer's own tenant: not the demo's.
Object.assign(process.env, FILES, { AZURE_TENANT_ID: "aaaaaaaa-1111-4222-8333-444444444444" });

const { isDemoTenant } = await import("../server/demo-tenant.js");
const { CLIENT_REACH, CLIENTS, QNBN_ANCHOR, STAFF_REACH } = await import("../server/qnbn-data.js");
const { settings } = await import("../server/settings.js");
const { platform } = await import("../server/platform-config.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { NETWORK, networkAlong, networkRoute } = await import("../server/network-twin.js");
const { buildQnbnRecords } = await import("../server/qnbn-commercial.js");
const crm = await import("../server/qnbn-d365-crm.js");
const vendorsD365 = await import("../server/qnbn-d365-vendors.js");
const { builtInVendors } = await import("../server/vendors.js");
const { industry } = await import("../server/industry.js");
const { crmPerson, representativesOf } = await import("../server/crm-people.js");
const desk = await import("../server/service-desk.js");
const { vendorDirectory } = await import("../server/vendor-directory.js");
const { DUTY_MANAGERS } = await import("../server/noc/handover.js");
await settings.load();

const DEMO = /demo\.example|55572293/i;
// Every Dynamics 365 column the test contacts' email or phone would fill.
const REACH_COLUMNS = ["emailaddress1", "emailaddress2", "telephone1", "telephone2", "mobilephone", "address1_telephone1"];
const asTelecom = (fn) => {
  industry.active = () => industry.pack("telecom");
  try {
    return fn();
  } finally {
    delete industry.active;
  }
};

test("outside the demo's tenant the starting records start with no test contact at all", () => {
  assert.equal(isDemoTenant(), false);
  assert.deepEqual(CLIENT_REACH, { email: "", phone: "" });
  assert.ok(Object.values(STAFF_REACH).length === 8 && Object.values(STAFF_REACH).every((mailbox) => mailbox === ""));
  const group = settings.group("organisation.reach");
  assert.deepEqual([group.area, group.apply, group.read], ["Organisation", "restart", "admin"]);
  assert.ok(group.fields.every((f) => f.default === ""), "every default is empty");
  // The edition's people carry none of the demo's addresses into the Designer when the edition is installed.
  assert.ok(TELECOM.contacts.every((c) => !c.reach) && !DEMO.test(JSON.stringify(TELECOM.contacts)));
  assert.equal(DUTY_MANAGERS[0].upn, null, "crew A's duty manager has no Microsoft 365 account to reach");
  assert.match(DUTY_MANAGERS[0].email, /\.example$/);
});

test("the starting records' people have no address or number on file: nothing to send to or dial", () =>
  asTelecom(() => {
    const reps = representativesOf("ACC-OOREDOO");
    assert.ok(reps.length >= 2);
    assert.ok(reps.every((r) => r.email === null && r.phone === null));
    const primary = crmPerson("client:ACC-OOREDOO");
    assert.deepEqual([primary.realEmail, primary.phone], [null, null], "an email to them is a preview, a call an AI rehearsal");
    const record = desk.representative(`rep:${reps[0].id}`);
    assert.deepEqual([record.email, record.phone], [null, null]);
    const vendor = builtInVendors("telecom")[0];
    assert.ok(vendor.contacts.every((c) => c.email === null && c.phone === null));
    const person = vendorDirectory.person(`vendor:${vendor.id}`);
    assert.deepEqual([person.realEmail, person.phone], [null, null]);
    assert.ok(!DEMO.test(JSON.stringify([reps, primary, record, person])));
  }));

test("Dynamics 365 gets no empty email or phone column, and none of the demo's", () => {
  const data = buildQnbnRecords({ net: NETWORK, route: networkRoute, along: networkAlong, anchor: QNBN_ANCHOR });
  assert.ok(data.contacts.filter((p) => !p.fromPack).every((p) => p.email === null && p.phone === null));
  const bodies = [];
  for (const c of CLIENTS) {
    const account = crm.account360Body(c, null, { people: data.contacts });
    assert.ok(REACH_COLUMNS.every((k) => !(k in account)), `${c.id}: no email or phone column`);
    bodies.push(account);
  }
  for (const p of data.contacts) {
    const contact = crm.contact360Body(p);
    assert.ok(["telephone1", "telephone2", "mobilephone"].every((k) => !(k in contact)), `${p.id}: no phone column`);
    assert.match(contact.emailaddress1, /@[a-z0-9-]+\.example$/, `${p.id}: a placeholder address that reaches nobody`);
    bodies.push(contact);
  }
  for (const edition of ["telecom", "hospitality"]) {
    for (const v of builtInVendors(edition)) {
      const account = vendorsD365.vendorAccountBody(v, null);
      assert.ok(REACH_COLUMNS.every((k) => !(k in account)), `${v.id}: no email or phone column`);
      for (const c of v.contacts) {
        const contact = vendorsD365.vendorContactBody(c, v);
        assert.ok(REACH_COLUMNS.every((k) => !(k in contact)), `${c.id}: no email or phone column`);
        bodies.push(contact);
      }
      bodies.push(account);
    }
  }
  assert.ok(!DEMO.test(JSON.stringify(bodies)), "nothing of the demo's");
  assert.ok(!JSON.stringify(bodies).includes('""'), "nothing empty");
});

test("a test contact saved in Admin is checked and applies when the app restarts", async () => {
  const error = await settings.save("organisation.reach", { clientEmail: "not an address" }).then(() => null, (e) => e);
  assert.equal(error?.status, 400);
  await settings.save("organisation.reach", { clientEmail: "test.contacts@contoso.com", c_noc_manager: "noc.manager@contoso.com" });
  assert.deepEqual(CLIENT_REACH, { email: "", phone: "" }, "nothing changes until the app restarts");
  const waiting = platform.pendingRestart().find((p) => p.id === "organisation.reach");
  assert.deepEqual(waiting.changes.map((c) => [c.label, c.from, c.to]), [
    ["Test email for clients, partners and vendors", "empty", "test.contacts@contoso.com"],
    ["Duty NOC manager's mailbox", "empty", "noc.manager@contoso.com"],
  ]);
  await settings.reset("organisation.reach");
  assert.equal(platform.pendingRestart().find((p) => p.id === "organisation.reach"), undefined);
});
