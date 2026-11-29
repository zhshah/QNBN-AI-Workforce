// Dynamics 365 records the AI workforce writes (server/d365-records.js): opportunities, vendor work orders, cases, tasks,
// notes and accounts, from plain field names or the standard column names, written where the environment keeps them
// (the standard tables with the Dynamics 365 apps, QNBN's stand-in tables in Dataverse-only mode), related records found
// by their QNBN numbers, a client's ID or name, or a vendor's. While Dynamics 365 does not answer a write waits in the
// outbox; a copy without Dynamics 365 keeps it here; nothing ever throws into a mission. Nothing here reaches Dynamics
// 365 or Azure: the app's Dataverse client is stubbed, and every store goes to a temporary folder.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "d365-records-"));
Object.assign(process.env, {
  D365_SERVICE_URL: "",
  D365_SALES_URL: "",
  D365_CONTACT_CENTER_URL: "",
  D365_READ_URL: "",
  D365_FLAVOUR: "",
  D365_OUTBOX_FILE: path.join(scratch, "outbox.json"),
  D365_RECORDS_FILE: path.join(scratch, "records.json"),
  NOC_DATA_DIR: scratch,
  QNBN_FILE: path.join(scratch, "qnbn.json"),
  QNBN_INVENTORY_FILE: path.join(scratch, "inventory.json"),
});
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const { Dataverse, DataverseError } = await import("../server/dataverse.js");
const { DynamicsOffline } = await import("../server/d365-health.js");
// Every request the records module (and the vendor register it raises work orders with) makes lands here.
const calls = [];
let respond = () => ({ value: [] });
const realRequest = Dataverse.prototype.request;
Dataverse.prototype.request = async function (method, p, options = {}) {
  const call = { url: this.url, method, path: p, body: options.body };
  calls.push(call);
  return respond(call);
};
after(() => {
  Dataverse.prototype.request = realRequest;
});

const { config } = await import("../server/config.js");
const { industry } = await import("../server/industry.js");
const { FLAVOUR, rememberFlavour } = await import("../server/dataverse-only.js");
const { outbox } = await import("../server/d365-outbox.js");
const records = await import("../server/d365-records.js");
const { approvalFor, clientOf, createRecord, dayOf, localRecords, moneyOf, previewRecord, regardingOf, tableMap, tableOfId, updateRecord, writeRecord } = records;

// QNBN's edition is the running one (its vendors and clients).
const telecom = industry.pack("telecom");
industry.active = () => telecom;
const NOW = Date.UTC(2026, 10, 23, 9, 0);
const GUID = "11111111-2222-4333-8444-555555555555";
const ACCOUNT = "aaaaaaaa-2222-4333-8444-555555555555";
const CURRENCY = "cccccccc-2222-4333-8444-555555555555";
const D365 = "https://org0qnbn.crm4.dynamics.com";
const PLAIN = "https://org0plain.crm4.dynamics.com";
const DEAD = "https://org0away.crm4.dynamics.com";
const useEnvironment = (url) => Object.assign(config.dynamics, { service: url, sales: "" });
const mine = (url) => calls.filter((c) => c.url === url && !/qnbn_vendorid ne null|systemforms|appmodules|savedqueries|startswith\(qnbn_contactkey/.test(c.path));

test("tables: each record goes where the environment keeps it, with the Dynamics 365 apps or Dataverse only", () => {
  const dyn = Object.fromEntries(records.RECORD_TABLES.map((t) => [t, tableMap(t, FLAVOUR.dynamics)]));
  assert.deepEqual(
    Object.fromEntries(Object.entries(dyn).map(([t, m]) => [t, [m.set, m.id, m.key, m.env]])),
    {
      opportunity: ["opportunities", "opportunityid", "qnbn_opportunitynumber", "sales"],
      workorder: ["qnbn_vendorworkorders", "qnbn_vendorworkorderid", "qnbn_name", "service"],
      case: ["incidents", "incidentid", "qnbn_ticketnumber", "service"],
      task: ["tasks", "activityid", null, "service"],
      note: ["annotations", "annotationid", null, "service"],
      account: ["accounts", "accountid", "qnbn_clientid", "service"],
    },
  );
  const dv = Object.fromEntries(records.RECORD_TABLES.map((t) => [t, tableMap(t, FLAVOUR.dataverse)]));
  assert.deepEqual([dv.opportunity.logical, dv.opportunity.set, dv.opportunity.id], ["qnbn_opportunity", "qnbn_opportunities", "qnbn_opportunityid"]);
  assert.deepEqual([dv.case.logical, dv.case.set, dv.case.id], ["qnbn_case", "qnbn_cases", "qnbn_caseid"]);
  for (const t of ["workorder", "task", "note", "account"]) assert.deepEqual(dv[t], dyn[t], `${t} is the same table in both`);
  assert.deepEqual(["OP-26-0213", "VWO-26-104512", "TT-26-30001", "CMP-26-0410", "ACC-HMC", "VND-GFW", GUID].map(tableOfId), ["opportunity", "workorder", "case", "case", "account", "account", null]);
  assert.deepEqual(regardingOf("case:TT-26-30001"), { table: "case", id: "TT-26-30001" });
  assert.deepEqual(regardingOf("OP-26-0213"), { table: "opportunity", id: "OP-26-0213" });
  assert.deepEqual(regardingOf("Ooredoo"), { table: "account", id: "Ooredoo" });
  assert.deepEqual(regardingOf({ table: "workorder", id: "VWO-26-104512" }), { table: "workorder", id: "VWO-26-104512" });
  // A {Label} filled in during the work: its table from its words, and from the number it is filled in with.
  assert.deepEqual(["{Opportunity}", "{Fibre case}", "{Work order}", "{Client}", "{Anything}"].map((x) => regardingOf(x)?.table), ["opportunity", "case", "workorder", "account", "account"]);
  assert.deepEqual(regardingOf({ table: "account", id: "SR-26-123456" }), { table: "case", id: "SR-26-123456" });
  assert.deepEqual(regardingOf({ table: "case", id: "{Case}" }), { table: "case", id: "{Case}" });
  assert.equal(clientOf("HMC").id, "ACC-HMC");
  assert.equal(clientOf("Hamad Medical Corporation").id, "ACC-HMC");
  assert.equal(clientOf("Ooredoo Qatar").id, "ACC-OOREDOO");
  assert.equal(clientOf("ACC-QE").id, "ACC-QE");
  assert.equal(clientOf("nobody we know"), null);
});

test("an opportunity: the standard columns with the Dynamics 365 apps, QNBN Opportunity's without them", async () => {
  const fields = { name: "Diverse route for HMC", client: "Hamad Medical Corporation", estimatedvalue: "QAR 186,000", estimatedclosedate: "2027-01-31", stepname: "Propose", probability: "60%" };
  const d = await previewRecord({ table: "opportunity", fields });
  assert.ok(d.ok, d.summary);
  assert.equal(d.summary, "Opportunity “Diverse route for HMC” created for Hamad Medical Corporation, QAR 186,000");
  assert.equal(d.request.env, "sales");
  assert.equal(d.request.method, "POST");
  assert.equal(d.request.path, "opportunities?$select=opportunityid,name");
  assert.deepEqual(
    { ...d.request.body, description: undefined },
    { name: "Diverse route for HMC", qnbn_opportunitynumber: "(new number)", isrevenuesystemcalculated: false, estimatedvalue: 186000, closeprobability: 60, estimatedclosedate: "2027-01-31", stepname: "Propose", "customerid_account@odata.bind": "/accounts(qnbn_clientid='ACC-HMC')", description: undefined },
  );
  const v = await previewRecord({ table: "opportunity", fields, flavour: FLAVOUR.dataverse });
  assert.equal(v.request.path, "qnbn_opportunities?$select=qnbn_opportunityid,qnbn_name");
  assert.equal(v.request.body.qnbn_name, "Diverse route for HMC");
  assert.equal(v.request.body.qnbn_estimatedvalue, 186000);
  assert.equal(v.request.body.qnbn_closeprobability, 60);
  assert.equal(v.request.body.qnbn_estimatedclosedate, "2027-01-31");
  assert.equal(v.request.body.qnbn_salesstage, "Propose");
  assert.equal(v.request.body["qnbn_Account@odata.bind"], "/accounts(qnbn_clientid='ACC-HMC')");
  assert.equal(v.request.body.qnbn_opportunitynumber, "(new number)");
  assert.ok(!("isrevenuesystemcalculated" in v.request.body) && !("estimatedvalue" in v.request.body), "no standard column reaches the stand-in");
});

test("a case, a task and a note: the stand-ins in Dataverse-only mode, and a task about a case goes on its client's account", async () => {
  const c = await previewRecord({ table: "case", fields: { title: "12 new 5G tower links in Lusail", client: "Ooredoo", prioritycode: "High", description: "By January" } });
  assert.equal(c.request.path, "incidents?$select=incidentid,title");
  assert.equal(c.request.body["customerid_account@odata.bind"], "/accounts(qnbn_clientid='ACC-OOREDOO')");
  assert.deepEqual([c.request.body.prioritycode, c.request.body.caseorigincode], [1, 3]);
  assert.match(c.request.body.title, /12 new 5G tower links in Lusail$/);
  assert.match(c.summary, /^Case \(new number\) opened for Ooredoo: 12 new 5G tower links in Lusail$/);
  const cv = await previewRecord({ table: "case", fields: { title: "12 new 5G tower links in Lusail", client: "Ooredoo", prioritycode: "High" }, flavour: FLAVOUR.dataverse });
  assert.equal(cv.request.path, "qnbn_cases?$select=qnbn_caseid,qnbn_title");
  assert.deepEqual([cv.request.body.qnbn_casepriority, cv.request.body.qnbn_origin], [736400000, 736400002]);
  assert.equal(cv.request.body["qnbn_Account@odata.bind"], "/accounts(qnbn_clientid='ACC-OOREDOO')");
  // Without a client a case goes on QNBN's own account (a case needs a customer).
  const own = await previewRecord({ table: "case", fields: { title: "Check the spare OLT cards" } });
  assert.equal(own.request.body["customerid_account@odata.bind"], "/accounts(qnbn_clientid='ACC-QNBN')");

  const task = { table: "task", fields: { subject: "Weekly update to Ooredoo", scheduledend: "2027-01-07", description: "Progress on the 12 links" }, regarding: "case:TT-26-30001" };
  const t = await previewRecord(task);
  assert.equal(t.request.path, "tasks?$select=activityid,subject");
  assert.equal(t.request.body["regardingobjectid_incident@odata.bind"], "/incidents(qnbn_ticketnumber='TT-26-30001')");
  assert.equal(t.request.body.scheduledend, "2027-01-07T14:00:00.000Z", "due at 17:00 in Doha");
  const tv = await previewRecord({ ...task, flavour: FLAVOUR.dataverse });
  assert.ok(!Object.keys(tv.request.body).some((k) => /^regardingobjectid_(incident|qnbn_case)/.test(k)), "QNBN Case takes no activities");
  assert.equal(tv.request.body.subject, "TT-26-30001 · Weekly update to Ooredoo", "the task names its case");

  const note = { table: "note", fields: { subject: "Feasibility", notetext: "All 12 sites within 350 m of the Lusail ring" }, regarding: "OP-26-0213" };
  const n = await previewRecord(note);
  assert.equal(n.request.env, "sales", "a note about an opportunity goes where the opportunity is");
  assert.equal(n.request.body["objectid_opportunity@odata.bind"], "/opportunities(qnbn_opportunitynumber='OP-26-0213')");
  assert.equal(n.request.body.notetext.split("\n")[0], "All 12 sites within 350 m of the Lusail ring");
  const nv = await previewRecord({ ...note, flavour: FLAVOUR.dataverse });
  assert.equal(nv.request.body["objectid_qnbn_opportunity@odata.bind"], "/qnbn_opportunities(qnbn_opportunitynumber='OP-26-0213')");
  const onCase = await previewRecord({ table: "note", fields: { subject: "RFO", text: "Splice restored" }, regarding: { table: "case", id: "TT-26-30001" }, flavour: FLAVOUR.dataverse });
  assert.equal(onCase.request.body["objectid_qnbn_case@odata.bind"], "/qnbn_cases(qnbn_ticketnumber='TT-26-30001')");
  const onJob = await previewRecord({ table: "note", fields: { subject: "Crew", text: "Two crews" }, regarding: "VWO-26-104512" });
  assert.equal(onJob.request.body["objectid_qnbn_vendorworkorder@odata.bind"], "/qnbn_vendorworkorders(qnbn_name='VWO-26-104512')");

  const job = await previewRecord({ table: "workorder", fields: { title: "Splice 12 tower links in Lusail", vendor: "Gulf FiberWorks", client: "Ooredoo", cost: "QAR 96,000", site: "Lusail" } });
  assert.equal(job.request.path, "qnbn_vendorworkorders");
  assert.equal(job.request.body["qnbn_Vendor@odata.bind"], "/accounts(qnbn_vendorid='VND-GFW')");
  assert.equal(job.request.body["qnbn_Client@odata.bind"], "/accounts(qnbn_clientid='ACC-OOREDOO')");
  assert.equal(job.request.body.qnbn_cost, 96000);
  assert.match(job.summary, /^Work order \(new number\) raised for Gulf FiberWorks: Splice 12 tower links in Lusail$/);
  // No vendor named: the preferred vendor for the kind of work.
  const civil = await previewRecord({ table: "workorder", fields: { title: "Trench and duct to the new tower", worktype: "Civil works" } });
  assert.ok(civil.ok, civil.summary);
  assert.match(civil.summary, /raised for /);
  assert.notEqual(civil.request.body["qnbn_Vendor@odata.bind"], "/accounts(qnbn_vendorid='VND-GFW')", "civil works go to a civil works vendor");

  const acc = await previewRecord({ op: "update", table: "account", id: "ACC-OOREDOO", fields: { telephone1: "+974 4499 0000", description: "Weekly updates on Sundays" } });
  assert.equal(acc.request.method, "PATCH");
  assert.equal(acc.request.path, "accounts(qnbn_clientid='ACC-OOREDOO')");
  assert.deepEqual(acc.request.body, { telephone1: "+974 4499 0000", description: "Weekly updates on Sundays" });
  assert.match(acc.summary, /^Account ACC-OOREDOO updated: phone, description$/);
});

test("fields: plain names and the standard column names; free text is read or kept in the description, never refused", async () => {
  assert.deepEqual(["QAR 186,000", "186000", "450k", "1.2m riyals", "12 links at QAR 15,500", "12 links, 15500", 250000, "a lot"].map(moneyOf), [186000, 186000, 450000, 1200000, 15500, null, 250000, null]);
  const days = ["2027-01-31", "31 Jan 2027", "January", "by January 2027", "in 3 days", "next week", "Q1 2027", "end of month", "sometime soon"].map((d) => dayOf(d, NOW));
  assert.deepEqual(days, ["2027-01-31", "2027-01-31", "2027-01-31", "2027-01-31", "2026-11-26", "2026-11-30", "2027-03-31", "2026-11-30", null]);
  const p = await previewRecord({ table: "opportunity", fields: { Name: "Lusail towers", "Close date": "after the Ashghal permits", value: "to be quoted", "Account manager": "Khalid Al-Marri" } });
  assert.ok(p.ok);
  assert.equal(p.request.body.name, "Lusail towers");
  assert.equal(p.request.body.estimatedclosedate, undefined);
  assert.equal(p.request.body.estimatedvalue, undefined);
  assert.match(p.request.body.description, /Value: to be quoted/);
  assert.match(p.request.body.description, /Expected close: after the Ashghal permits/);
  assert.match(p.request.body.description, /Account manager: Khalid Al-Marri/);
  // An unfilled placeholder or "(not recorded)" counts as nothing.
  const q = await previewRecord({ table: "opportunity", fields: { name: "Lusail towers", estimatedvalue: "{Quote}", stepname: "(not recorded)" } });
  assert.equal(q.request.body.estimatedvalue, undefined);
  assert.equal(q.request.body.stepname, undefined);
});

test("approvals: a person approves opportunities over QAR 500,000 and work orders over QAR 150,000; a figure only known later always", () => {
  assert.equal(approvalFor({ table: "opportunity", fields: { estimatedvalue: "QAR 186,000" } }), null);
  const big = approvalFor({ table: "opportunity", fields: { value: "QAR 1,250,000" } });
  assert.deepEqual([big.amount, big.amountFrom, big.over], [1_250_000, null, 500_000]);
  assert.match(big.reason, /over QAR 500,000/);
  const later = approvalFor({ table: "opportunity", fields: { value: "{Quote}" } });
  assert.deepEqual([later.amount, later.amountFrom], [null, "Quote"]);
  assert.equal(approvalFor({ table: "workorder", fields: { cost: 96000 } }), null);
  assert.equal(approvalFor({ table: "Work order", fields: { cost: "QAR 240,000" } }).amount, 240_000);
  assert.equal(approvalFor({ table: "task", fields: { subject: "x" } }), null);
  assert.equal(approvalFor({ table: "case", fields: { title: "x" } }), null);
});

test("without Dynamics 365 in this copy, the record is kept here and the result says so; nothing throws", async () => {
  useEnvironment("");
  const made = await createRecord({ table: "opportunity", fields: { name: "Diverse route for HMC", client: "HMC", estimatedvalue: "QAR 186,000" }, by: "Lina, Wholesale & Events Sales (AI agent)" });
  assert.equal(made.ok, true);
  assert.equal(made.local, true);
  assert.equal(made.pending, false);
  assert.match(made.id, /^OP-\d{2}-\d{6}$/);
  assert.equal(made.link, null);
  assert.match(made.summary, /^Opportunity “Diverse route for HMC” created for Hamad Medical Corporation, QAR 186,000 · kept in the app: Dynamics 365 is not connected$/);
  const changed = await updateRecord({ table: "opportunity", match: { field: "name", value: "Diverse route for HMC" }, fields: { stepname: "Propose", estimatedvalue: "QAR 220,000" } });
  assert.equal(changed.local, true);
  assert.equal(changed.id, made.id, "the update finds the record kept here");
  assert.match(changed.summary, new RegExp(`^Opportunity ${made.id} updated: value QAR 220,000, stage Propose`));
  const job = await writeRecord({ op: "create", table: "workorder", fields: { title: "Splice the Lusail tower links", vendor: "VND-GFW", cost: 48000 } });
  assert.equal(job.local, true);
  assert.match(job.id, /^VWO-\d{2}-\d{6}$/);
  assert.match(job.summary, /^Work order VWO-\S+ raised for Gulf FiberWorks: Splice the Lusail tower links/);
  const kept = await localRecords({ limit: 10 });
  assert.deepEqual(kept.slice(0, 3).map((r) => [r.table, r.op]), [["workorder", "create"], ["opportunity", "update"], ["opportunity", "create"]]);
  // A write that cannot be done says why, and never throws.
  const nowhere = await createRecord({ table: "note", fields: { text: "No record given" } });
  assert.deepEqual([nowhere.ok, nowhere.pending], [false, false]);
  assert.match(nowhere.summary, /A note goes on a record/);
  assert.equal((await createRecord({ table: "spaceship", fields: { name: "x" } })).ok, false);
  assert.equal((await updateRecord({ table: "case", fields: { title: "x" } })).ok, false);
  assert.equal((await createRecord({ table: "workorder", fields: { title: "x", vendor: "Nobody & Sons" } })).ok, false);
  assert.equal(calls.length, 0, "nothing reaches Dynamics 365");
});

test("with Dynamics 365: written with the app's own client, the account found by name, QAR on the row and a link to the record", async () => {
  useEnvironment(D365);
  rememberFlavour(D365, FLAVOUR.dynamics);
  respond = ({ method, path: p }) => {
    if (method === "GET" && p.startsWith("accounts?") && p.includes(encodeURIComponent("name eq 'Lusail Real Estate'"))) return { value: [] };
    if (method === "GET" && p.startsWith("accounts?") && p.includes(encodeURIComponent("contains(name,'Lusail Real Estate')"))) return { value: [{ accountid: ACCOUNT, name: "Lusail Real Estate Development Company", qnbn_clientid: null }] };
    if (method === "GET" && p.startsWith("transactioncurrencies")) return { value: [{ transactioncurrencyid: CURRENCY }] };
    if (method === "POST" && p.startsWith("opportunities")) return { opportunityid: GUID, name: "Smart district backbone" };
    return { value: [] };
  };
  const made = await createRecord({ table: "opportunity", fields: { name: "Smart district backbone", customer: "Lusail Real Estate", value: "QAR 420,000", close: "Q1 2027" }, by: "Lina (AI agent)" });
  assert.equal(made.ok, true, made.summary);
  assert.deepEqual([made.pending, made.local], [false, false]);
  assert.equal(made.link, `${D365}/main.aspx?pagetype=entityrecord&etn=opportunity&id=${GUID}`);
  assert.match(made.summary, /^Opportunity “Smart district backbone” created for Lusail Real Estate Development Company, QAR 420,000$/);
  const post = mine(D365).find((c) => c.method === "POST");
  assert.equal(post.path, "opportunities?$select=opportunityid,name");
  assert.equal(post.body["customerid_account@odata.bind"], `/accounts(${ACCOUNT})`, "the account the lookup found");
  assert.equal(post.body["transactioncurrencyid@odata.bind"], `/transactioncurrencies(${CURRENCY})`);
  assert.equal(post.body.estimatedvalue, 420000);
  assert.match(post.body.estimatedclosedate, /^2027-03-31$/);
  assert.match(post.body.description, /Raised by Lina \(AI agent\)/);
  // A known client needs no lookup: its QNBN ID is an alternate key.
  calls.length = 0;
  respond = ({ method, path: p }) => (method === "POST" && p.startsWith("tasks") ? { activityid: GUID } : { value: [] });
  const task = await createRecord({ table: "task", fields: { subject: "Weekly update to Ooredoo", client: "Ooredoo", due: "in 7 days" } });
  assert.equal(task.ok, true, task.summary);
  assert.match(task.summary, /^Task “Weekly update to Ooredoo” added on Ooredoo's account, due /);
  assert.deepEqual(mine(D365).map((c) => `${c.method} ${c.path.split("?")[0]}`), ["POST tasks"]);
  assert.equal(mine(D365)[0].body["regardingobjectid_account@odata.bind"], "/accounts(qnbn_clientid='ACC-OOREDOO')");
  assert.equal(task.link, `${D365}/main.aspx?pagetype=entityrecord&etn=task&id=${GUID}`);
});

test("Dataverse only: QNBN's stand-in tables, and a task about a case goes on the case's client account", async () => {
  useEnvironment(PLAIN);
  rememberFlavour(PLAIN, FLAVOUR.dataverse, { qnbn_case: "qnbn_cases", qnbn_opportunity: "qnbn_opportunities" });
  calls.length = 0;
  respond = ({ method, path: p }) => {
    if (method === "POST" && p.startsWith("qnbn_cases")) return { qnbn_caseid: GUID, qnbn_title: "SR" };
    if (method === "GET" && p.startsWith("qnbn_cases?")) return { value: [{ _qnbn_account_value: ACCOUNT }] };
    if (method === "POST" && p.startsWith("tasks")) return { activityid: GUID };
    return { value: [] };
  };
  const made = await createRecord({ table: "case", fields: { title: "Diverse route survey for HMC", client: "ACC-HMC", priority: "P2" } });
  assert.equal(made.ok, true, made.summary);
  assert.equal(made.link, `${PLAIN}/main.aspx?pagetype=entityrecord&etn=qnbn_case&id=${GUID}`);
  const post = mine(PLAIN).find((c) => c.method === "POST");
  assert.equal(post.path, "qnbn_cases?$select=qnbn_caseid,qnbn_title");
  assert.equal(post.body["qnbn_Account@odata.bind"], "/accounts(qnbn_clientid='ACC-HMC')");
  assert.equal(post.body.qnbn_ticketnumber, made.id);
  assert.equal(post.body.qnbn_casepriority, 736400000, "P2 is High");
  assert.equal(post.body.qnbn_priority, 736400001);
  calls.length = 0;
  const task = await createRecord({ table: "task", fields: { subject: "Book the survey" }, regarding: { table: "case", id: made.id } });
  assert.equal(task.ok, true, task.summary);
  const [lookup, write] = mine(PLAIN);
  assert.match(lookup.path, /^qnbn_cases\?\$select=_qnbn_account_value&\$filter=/);
  assert.equal(write.path, "tasks?$select=activityid,subject");
  assert.equal(write.body["regardingobjectid_account@odata.bind"], `/accounts(${ACCOUNT})`);
  assert.equal(write.body.subject, `${made.id} · Book the survey`);
});

test("while Dynamics 365 is away a write waits in the outbox, nothing throws, and it is written once when it answers", async () => {
  useEnvironment(DEAD);
  rememberFlavour(DEAD, FLAVOUR.dynamics);
  let down = true;
  calls.length = 0;
  respond = ({ method, path: p }) => {
    if (down) throw new DynamicsOffline("org0away.crm4.dynamics.com", "ENOTFOUND");
    if (method === "GET" && p.startsWith("transactioncurrencies")) return { value: [] };
    if (method === "GET" && p.startsWith("opportunities?")) return { value: [{ opportunityid: GUID, qnbn_opportunitynumber: "OP-26-0213" }] };
    if (method === "POST") return { opportunityid: GUID, incidentid: GUID };
    return {};
  };
  outbox.clear();
  const before = outbox.size;
  const made = await createRecord({ table: "opportunity", fields: { name: "Dark fibre for MWC Doha", client: "QCHEH", value: 96000 } });
  assert.deepEqual([made.ok, made.pending, made.local], [true, true, false]);
  assert.match(made.id, /^OP-\d{2}-\d{6}$/);
  assert.match(made.summary, /created for QCHEH, QAR 96,000 · waits to sync/);
  const moved = await updateRecord({ table: "opportunity", id: "OP-26-0213", fields: { stepname: "Negotiate" } });
  assert.deepEqual([moved.ok, moved.pending], [true, true]);
  assert.match(moved.summary, /^Opportunity OP-26-0213 updated: stage Negotiate · waits to sync/);
  assert.equal(outbox.size, before + 2);
  assert.match(outbox.list().at(-2).label, /^Opportunity “Dark fibre for MWC Doha” \(new\)$/);
  // Back: what waited is written in the order it happened, with the number it was given.
  down = false;
  calls.length = 0;
  assert.equal(await outbox.flush(), 2);
  assert.equal(outbox.size, before);
  const writes = calls.filter((c) => c.method !== "GET");
  assert.deepEqual(writes.map((c) => `${c.method} ${c.path.split("?")[0]}`), ["POST opportunities", "PATCH opportunities(qnbn_opportunitynumber='OP-26-0213')"]);
  assert.equal(writes[0].body.qnbn_opportunitynumber, made.id);
  assert.deepEqual(writes[1].body, { stepname: "Negotiate" });
});

test("a refusal is said in plain words; a record an update names that is not there is said too", async () => {
  useEnvironment(D365);
  respond = ({ method, path: p }) => {
    if (method === "POST" && p.startsWith("incidents")) throw new DataverseError(403, null, "POST /incidents: HTTP 403 Principal user is missing prvCreateIncident privilege");
    if (method === "GET" && p.startsWith("tasks?")) return { value: [] };
    return { value: [] };
  };
  const refused = await createRecord({ table: "case", fields: { title: "Permit for the Lusail ducts", client: "Ashghal" } });
  assert.deepEqual([refused.ok, refused.pending], [false, false]);
  assert.match(refused.summary, /^Dynamics 365 refused the case: Principal user is missing prvCreateIncident privilege/);
  const missing = await updateRecord({ table: "task", match: { field: "subject", value: "No such task" }, fields: { status: "Completed" } });
  assert.equal(missing.ok, false);
  assert.match(missing.summary, /There is no task “No such task” in Dynamics 365/);
  useEnvironment("");
  respond = () => ({ value: [] });
});
