// Admin › Organisation logos: any organisation can be added (a client from the records the app knows, or by name) with its
// website (the logo is read from it) or an uploaded logo and its other names; administrators remove the ones they added,
// and the organisations that come with the app are corrected, never removed. Dynamics 365 is stubbed and read only;
// websites are stubbed too, and every file is a temporary one.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "organisation-logos-"));
const file = (name) => path.join(scratch, name);
Object.assign(process.env, { BRANDS_FILE: file("brands.json"), BRANDS_DIR: file("brands"), ACCESS_FILE: file("access.json"), INDUSTRY_FILE: file("industry.json"), QNBN_FILE: file("qnbn.json"), D365_OUTBOX_FILE: file("outbox.json"), D365_SERVICE_URL: "", D365_SALES_URL: "", D365_READ_URL: "" });
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const { industry } = await import("../server/industry.js");
const { brands } = await import("../server/brands.js");
const { readRuleFor, ruleFor } = await import("../server/access.js");
const { qnbnDynamics } = await import("../server/qnbn-dynamics.js");
const { candidates } = await import("../server/routes/organisation-logos.js");
industry.active = () => industry.pack("telecom");
await brands.load();

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(160, 7)]);
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
});

test("a client without a logo is offered, added with an uploaded logo and found by its client ID; only what was added can be removed", async () => {
  const before = (await candidates({ fresh: true })).candidates;
  const artv = before.find((c) => c.name === "Al Rayyan TV");
  assert.deepEqual(artv, { name: "Al Rayyan TV", aliases: ["ACC-ARTV"], site: null, kind: "client", source: "QNBN client", detail: "ACC-ARTV · Media & broadcast" });
  assert.ok(!before.some((c) => ["Ooredoo", "Government Network (GN)"].includes(c.name)), "clients with a logo entry (by name or other name) are not offered");
  assert.ok(before.some((c) => c.kind === "partner" && c.name === "Gulf FiberWorks"), "the partner agents' organisations are suggested too");

  const added = await brands.add({ name: "Al Rayyan TV", aliases: [...artv.aliases, "Al Rayyan TV", "ARTV"], content: png.toString("base64"), from: artv.source }, { name: "Adam Admin" });
  assert.equal(added.id, "al-rayyan-tv");
  assert.deepEqual([added.aliases, added.uploaded, added.removable, added.added.by, added.added.from], [["ACC-ARTV", "ARTV"], true, true, "Adam Admin", "QNBN client"]);
  assert.equal(brands.find("ACC-ARTV").id, "al-rayyan-tv");
  assert.ok(fs.existsSync(brands.logoFile("al-rayyan-tv").file));
  assert.ok(!(await candidates({ fresh: true })).candidates.some((c) => c.name === "Al Rayyan TV"));

  await assert.rejects(brands.add({ name: "al rayyan tv", content: png.toString("base64") }), { status: 409, message: "“al rayyan tv” is already in the list, as Al Rayyan TV" });
  await assert.rejects(brands.add({ name: "Ooredoo Wholesale", aliases: "ACC-OOREDOO, Wholesale", content: png.toString("base64") }), { status: 409, message: "“ACC-OOREDOO” already names Ooredoo" });
  await assert.rejects(brands.add({ name: "QAG" }), { status: 400, message: "Give its website (the logo is read from it) or upload its logo" });
  await assert.rejects(brands.remove("ooredoo"), { status: 409 });
  assert.equal(brands.view().brands.find((b) => b.id === "ooredoo").removable, false);

  const file = brands.logoFile("al-rayyan-tv").file;
  assert.deepEqual(await brands.remove("al-rayyan-tv"), { removed: "al-rayyan-tv", name: "Al Rayyan TV" });
  assert.equal(brands.find("ACC-ARTV"), null);
  assert.equal(fs.existsSync(file), false, "its logo goes with it");
  await assert.rejects(brands.remove("constructor"), { status: 404 });
});

test("an organisation added with its website has its logo read from it (the address typed without https://)", async () => {
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    if (new URL(url).pathname === "/") return new Response('<html><head><link rel="apple-touch-icon" href="/touch.png"></head></html>', { status: 200, headers: { "content-type": "text/html" } });
    if (new URL(url).pathname === "/touch.png") return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
    return new Response("", { status: 404 });
  };
  const added = await brands.add({ name: "QAG", site: "203.0.113.7", aliases: ["ACC-QAG"] }, { name: "Adam Admin" });
  globalThis.fetch = realFetch;
  assert.deepEqual([added.id, added.site, added.status, added.uploaded, added.source], ["qag", "https://203.0.113.7/", "ready", false, "https://203.0.113.7/touch.png"]);
  assert.deepEqual(asked, ["https://203.0.113.7/", "https://203.0.113.7/touch.png"]);
  await assert.rejects(brands.update("qag", { aliases: ["ACC-OOREDOO"] }), { status: 409 });
  assert.deepEqual((await brands.update("qag", { aliases: ["ACC-QAG", "Qatar Armed Forces Group"] })).aliases, ["ACC-QAG", "Qatar Armed Forces Group"]);
  await brands.remove("qag");
});

test("Dynamics 365's accounts are the client records when it is connected (read only, with their website); Branding and Admin is needed", async () => {
  const paths = [];
  const accounts = [
    { accountid: "a1", name: "Al Rayyan Television", accountnumber: "AC-1009", websiteurl: "https://www.alrayyan.tv", qnbn_clientid: "ACC-ARTV" },
    { accountid: "a2", name: "Ooredoo Qatar", accountnumber: "AC-1001", websiteurl: "https://www.ooredoo.qa", qnbn_clientid: "ACC-OOREDOO" },
  ];
  process.env.D365_READ_URL = "https://crm.example.invalid";
  qnbnDynamics.read = async (p) => {
    paths.push(p);
    return { value: accounts };
  };
  const { candidates: list, dynamics } = await candidates({ fresh: true });
  assert.deepEqual(dynamics, { connected: true, read: true, accounts: 2, note: null });
  const artv = list.filter((c) => /Al Rayyan/.test(c.name));
  assert.deepEqual(artv, [{ name: "Al Rayyan Television", aliases: ["ACC-ARTV", "AC-1009", "Al Rayyan TV"], site: "https://www.alrayyan.tv", kind: "client", source: "Dynamics 365 account", detail: "ACC-ARTV" }], "one record: the account, with the client's name as another name");
  assert.ok(!list.some((c) => c.name === "Ooredoo Qatar"), "an account whose organisation has a logo is not offered");
  assert.match(paths[0], /^accounts\?\$select=accountid,name,accountnumber,websiteurl,qnbn_clientid&\$filter=statecode%20eq%200/);

  // An environment without QNBN's columns: its active accounts.
  paths.length = 0;
  qnbnDynamics.read = async (p) => {
    paths.push(p);
    if (p.includes("qnbn_clientid")) throw new Error("Could not find a property named 'qnbn_clientid' on type 'Microsoft.Dynamics.CRM.account'.");
    return { value: [{ accountid: "a3", name: "Lusail Holdings", accountnumber: "AC-2001", websiteurl: null }] };
  };
  const plain = await candidates({ fresh: true });
  assert.equal(paths.length, 2);
  assert.ok(plain.candidates.some((c) => c.name === "Lusail Holdings" && c.source === "Dynamics 365 account" && c.detail === "AC-2001"));
  qnbnDynamics.read = async () => {
    throw new Error("ECONNRESET");
  };
  const down = await candidates({ fresh: true });
  assert.match(down.dynamics.note, /^Dynamics 365 could not be read just now \(ECONNRESET\)/);
  assert.ok(down.candidates.some((c) => c.name === "Al Rayyan TV" && c.source === "QNBN client"), "QNBN's own client records stand in");
  process.env.D365_READ_URL = "";

  assert.equal(ruleFor("POST", "/api/brands").permission, "admin.branding");
  assert.equal(ruleFor("DELETE", "/api/brands/al-rayyan-tv").permission, "admin.branding");
  assert.equal(ruleFor("PUT", "/api/brands/al-rayyan-tv").permission, "admin.branding");
  assert.equal(readRuleFor("/api/brands/candidates").permission, "admin.branding");
  assert.equal(readRuleFor("/api/brands").permission, "role", "every console still reads the logos");
});
