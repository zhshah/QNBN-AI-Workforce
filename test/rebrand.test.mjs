// The Telecommunications edition's organisation renamed (server/rebrand.js): QNBN, Al Thuraya Broadband Network for a
// while, QNBN again. The words change both ways, codes and keys never do, and the saved data takes the code's name once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const { BRAND, LEGACY_PREFIX, migrateDataDir, namesOther, rebrand, rebrandDeep, rebrandName, savedBrand } = await import("../server/rebrand.js");

test("rebrand: the code names QNBN; a text with the Al Thuraya name reads QNBN again", () => {
  assert.equal(BRAND, "qnbn");
  assert.equal(LEGACY_PREFIX, "Al Thuraya Broadband");
  assert.equal(rebrand("Al Thuraya Broadband Network leases dark fibre"), "Qatar National Broadband Network leases dark fibre");
  assert.equal(rebrand("Al Thuraya Broadband's NOC calls an Al Thuraya Broadband engineer"), "QNBN's NOC calls a QNBN engineer");
  assert.equal(rebrand("Facts:\\nAl Thuraya Broadband's duct"), "Facts:\\nQNBN's duct");
  assert.equal(rebrand("Open it in the Al Thuraya Broadband Network Operations app"), "Open it in the QNBN Network Operations app");
  assert.equal(rebrand("AL THURAYA BROADBAND NETWORK · AL THURAYA BROADBAND"), "QATAR NATIONAL BROADBAND NETWORK · QNBN");
  assert.equal(rebrand("Call the desk on 800 2848 or write to info@althuraya-broadband.example (https://althuraya-broadband.example/contact)"), "Call the desk on 800 7626 or write to info@qnbn.qa (https://qnbn.qa/contact)");
  assert.equal(rebrand("AlThurayaBroadband-Karim Identity in ext_AlThurayaBroadbandAIWorkforce"), "QNBN-Karim Identity in ext_QNBNAIWorkforce");
  // The other editions' organisations keep their names; codes stay.
  for (const text of ["Al Thuraya Bank", "Al Thuraya Medical Centre", "AlThurayaBank-Karim", "ACC-QNBN", "QNBN-CS-RY", "QNBN's NOC"]) assert.equal(rebrand(text), text);
  assert.equal(rebrand(42), 42);
  assert.equal(rebrandName(null), null);
  assert.equal(rebrandName("Al Thuraya Broadband · Clients"), "QNBN · Clients");
  assert.equal(rebrandName("QNBN · Clients"), "QNBN · Clients");
  assert.deepEqual(rebrandDeep({ AlThurayaBroadband: ["an Al Thuraya Broadband cable", 3, null], note: { by: "Al Thuraya Broadband" } }), { AlThurayaBroadband: ["a QNBN cable", 3, null], note: { by: "QNBN" } });
  assert.equal(namesOther("Al Thuraya Broadband's duct"), true);
  assert.equal(namesOther("QNBN's duct"), false);
  assert.throws(() => rebrand("QNBN", "contoso"), /qnbn or althuraya/);
});

test("rebrand: to Al Thuraya, the organisation's name and short name change; codes, keys and file names do not", () => {
  const to = "althuraya";
  assert.equal(rebrand("Qatar National Broadband Network (QNBN) leases dark fibre", to), "Al Thuraya Broadband Network leases dark fibre");
  assert.equal(rebrand("QNBN's NOC calls a QNBN engineer", to), "Al Thuraya Broadband's NOC calls an Al Thuraya Broadband engineer");
  assert.equal(rebrand("Facts:\\nQNBN's duct", to), "Facts:\\nAl Thuraya Broadband's duct");
  assert.equal(rebrand("Call the desk on 800 7626 or write to info@qnbn.qa (https://qnbn.qa/contact)", to), "Call the desk on 800 2848 or write to info@althuraya-broadband.example (https://althuraya-broadband.example/contact)");
  for (const code of ["ACC-QNBN", "QNBN-CS-RY", "QNBN_FILE", "qnbn_clientid", "QNBN-", "MQNBN"]) assert.equal(rebrand(code, to), code);
  assert.equal(rebrand("QNBN-Karim Identity", to), "AlThurayaBroadband-Karim Identity");
  assert.equal(rebrand("/brand/qnbn-emblem.png", to), "/brand/emblem.webp");
  assert.equal(rebrandName("QNBN · Clients", to), "Al Thuraya Broadband · Clients");
  assert.deepEqual(rebrandDeep({ QNBN: ["a QNBN cable", 3, null], note: { by: "QNBN" } }, undefined, to), { QNBN: ["an Al Thuraya Broadband cable", 3, null], note: { by: "Al Thuraya Broadband" } });
});

test("rebrand: there and back gives QNBN's own words", () => {
  for (const text of [
    "QNBN's NOC calls a QNBN engineer",
    "A QNBN splicing crew is on site",
    "Qatar National Broadband Network leases dark fibre to operators",
    "Open the case in the QNBN Network Operations app",
    "QNBN Service Desk (24/7) · 800 7626, info@qnbn.qa, https://qnbn.qa",
    "QNBN-Layla Blueprint and ext_QNBNAIWorkforce",
    "QNBN · Vendors and partners",
    "Facts:\\nQNBN's duct",
  ]) assert.equal(rebrand(rebrand(text, "althuraya"), "qnbn"), text);
});

test("rebrand: data saved with the Al Thuraya name reads QNBN again, once; the edition's logos are its own", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "rebrand-"));
  writeFileSync(path.join(dir, ".rebrand-atbn"), JSON.stringify({ at: "2026-11-06T11:06:54.988Z", files: 20, strings: 1442, failed: [] }));
  writeFileSync(path.join(dir, "missions.json"), JSON.stringify({ version: 1, items: [{ id: "M-1", title: "Ashghal asks Al Thuraya Broadband to divert its fibre", store: "QNBN-CS-RY" }] }, null, 1));
  writeFileSync(path.join(dir, "clock.json"), JSON.stringify({ mode: "live" }));
  writeFileSync(path.join(dir, "branding.json"), JSON.stringify({ version: 1, editions: { telecom: { logos: { emblem: "/brand/emblem.webp", wordmark: "" }, imagery: { watermark: "" }, theme: { preset: "telecom" } }, banking: { logos: { emblem: "/brand/emblem.webp" } } } }, null, 1));
  const clock = readFileSync(path.join(dir, "clock.json"), "utf8");
  assert.equal(savedBrand(dir), "althuraya", "the first rename's mark");
  const done = migrateDataDir(dir, { log: () => {} });
  assert.deepEqual([done.files, done.strings, done.failed], [2, 1, []]);
  const missions = JSON.parse(readFileSync(path.join(dir, "missions.json"), "utf8"));
  assert.equal(missions.items[0].title, "Ashghal asks QNBN to divert its fibre");
  assert.equal(missions.items[0].store, "QNBN-CS-RY");
  const branding = JSON.parse(readFileSync(path.join(dir, "branding.json"), "utf8"));
  assert.deepEqual(branding.editions.telecom, { theme: { preset: "telecom" } }, "the group's emblem chosen for Al Thuraya goes; other choices stay");
  assert.deepEqual(branding.editions.banking, { logos: { emblem: "/brand/emblem.webp" } }, "another edition's choices stay");
  assert.equal(readFileSync(path.join(dir, "clock.json"), "utf8"), clock, "a file without the name is left as it is");
  assert.equal(existsSync(path.join(dir, ".rebrand-atbn")), false);
  assert.equal(savedBrand(dir), "qnbn");
  assert.equal(migrateDataDir(dir, { log: () => {} }), null, "once only");
});

test("rebrand: data that never left QNBN is not touched; to Al Thuraya and back again", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "rebrand-"));
  mkdirSync(path.join(dir, "brands"));
  writeFileSync(path.join(dir, "missions.json"), JSON.stringify({ version: 1, items: [{ id: "M-1", title: "Ashghal asks QNBN to divert its fibre" }] }, null, 1));
  writeFileSync(path.join(dir, "brands.json"), JSON.stringify({ version: 1, brands: { qnbn: { id: "qnbn", name: "Qatar National Broadband Network" }, ooredoo: { id: "ooredoo", name: "Ooredoo" } } }, null, 1));
  writeFileSync(path.join(dir, "brands", "qnbn.png"), "png");
  assert.equal(migrateDataDir(dir, { log: () => {} }), null, "QNBN data with QNBN code");
  const away = migrateDataDir(dir, { to: "althuraya", log: () => {} });
  assert.equal(away.files, 2);
  assert.equal(JSON.parse(readFileSync(path.join(dir, "missions.json"), "utf8")).items[0].title, "Ashghal asks Al Thuraya Broadband to divert its fibre");
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(path.join(dir, "brands.json"), "utf8")).brands), ["ooredoo"]);
  assert.equal(existsSync(path.join(dir, "brands", "qnbn.png")), false);
  assert.equal(savedBrand(dir), "althuraya");
  assert.equal(migrateDataDir(dir, { log: () => {} }).files, 1);
  assert.equal(JSON.parse(readFileSync(path.join(dir, "missions.json"), "utf8")).items[0].title, "Ashghal asks QNBN to divert its fibre");
  assert.equal(savedBrand(dir), "qnbn");
});
