// QNBN's clients as full CRM records (server/qnbn-profiles.js, server/qnbn-d365-crm.js, server/qnbn-d365-forms.js): every
// client has a complete company profile, the account and contact rows fill Dynamics 365's fields within their limits,
// the figures agree with the records, and every form places only columns its table has. Nothing here reaches Azure.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { CLIENT_REACH, CLIENTS, PRODUCTS, QNBN_ANCHOR, dohaDay, dohaMidnight } = await import("../server/qnbn-data.js");
const { NETWORK, networkAlong, networkRoute } = await import("../server/network-twin.js");
const { buildQnbnRecords, SHIFTED_TYPES, shiftDeep, addYears } = await import("../server/qnbn-commercial.js");
const { profileOf, profiles, INDUSTRIES, accountNumberOf } = await import("../server/qnbn-profiles.js");
const crm = await import("../server/qnbn-d365-crm.js");
const forms = await import("../server/qnbn-d365-forms.js");
const schema = await import("../server/qnbn-d365-schema.js");
const commercial = await import("../server/qnbn-d365-commercial.js");
const vendorsD365 = await import("../server/qnbn-d365-vendors.js");
const inventoryD365 = await import("../server/qnbn-d365-inventory.js");

const raw = buildQnbnRecords({ net: NETWORK, route: networkRoute, along: networkAlong, anchor: QNBN_ANCHOR });
const shift = dohaMidnight(dohaDay(Date.now())) - raw.end;
const TIMES = ["activatedOn", "ceasedOn", "orderedAt", "committedAt", "rfsAt", "cancelledAt", "openedAt", "frtDueAt", "restoredAt", "expectedRestoreAt"];
const move = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, TIMES.includes(k) && typeof v === "number" ? v + shift : v]));
const data = { ...raw, services: raw.services.map(move), orders: raw.orders.map(move), tickets: raw.tickets.map(move), opportunities: raw.opportunities.map(move), ...Object.fromEntries(SHIFTED_TYPES.map((k) => [k, raw[k].map((r) => shiftDeep(r, shift))])) };
const NOW = Date.now();
const columnsOf = (list) => new Map(list.map((c) => [c.schema.toLowerCase(), c]));

test("every client and QNBN itself has a complete company profile", () => {
  const all = profiles();
  assert.equal(all.length, CLIENTS.length + 1);
  const numbers = new Set();
  for (const p of all) {
    assert.ok(p.legalName && p.about && p.headOffice?.line1, `${p.id} has a legal name, a description and a head office`);
    assert.ok(INDUSTRIES.includes(p.industry), `${p.id} industry ${p.industry} is one of QNBN's`);
    assert.ok(p.headOffice.lat > 24.4 && p.headOffice.lat < 26.3 && p.headOffice.lon > 50.7 && p.headOffice.lon < 51.7, `${p.id} head office is in Qatar`);
    assert.match(p.accountNumber, /^CA-1\d{4}$/);
    assert.ok(!numbers.has(p.accountNumber), `${p.accountNumber} is unique`);
    numbers.add(p.accountNumber);
    assert.ok(p.website == null || /^https:\/\/[^/]+\.[a-z]{2,}/.test(p.website), `${p.id} website is a real https address`);
    assert.ok(!/\.example\b/.test(p.website ?? ""), `${p.id} has no placeholder domain`);
    if (p.ticker) assert.ok(p.ticker.length <= 10 && p.exchange && p.exchange.length <= 20, `${p.id} listing fits Dynamics 365`);
    if (p.international) assert.ok(p.groupHeadquarters, `${p.id} names its group headquarters`);
    if (p.revenueQar) assert.ok(p.revenueYear, `${p.id} says which year its revenue is`);
  }
  assert.equal(accountNumberOf("ACC-QNBN"), "CA-10000");
  assert.equal(profileOf("ACC-NOPE"), null);
  // Security bodies keep only what is public.
  for (const id of ["ACC-ISF", "ACC-QAG"]) assert.equal(profileOf(id).website, null);
});

test("the account figures agree with the records: services, charges, latest order and the agreement's term", () => {
  const c = CLIENTS.find((x) => x.id === "ACC-OOREDOO");
  const f = crm.accountFigures(c, data, NOW);
  const active = data.services.filter((s) => s.client === c.id && s.status === "active");
  assert.equal(f.services, active.length);
  assert.ok(Math.abs(f.mrcQar - active.reduce((s, x) => s + x.mrc, 0)) < 1);
  const newest = data.orders.filter((o) => o.client === c.id && o.orderedAt <= NOW).sort((a, b) => b.orderedAt - a.orderedAt)[0];
  assert.equal(f.lastOrder.id, newest.id);
  assert.match(f.lastOrder.id, /^SO-\d{2}-\d{4}$/);
  assert.ok(f.msfa.termStartAt <= NOW && NOW < f.msfa.termEndAt, "the current term contains today");
  assert.equal(f.msfa.noticeByAt, addYears(f.msfa.termEndAt, -1));
  assert.ok(f.availability30 > 90 && f.availability30 <= 100);
  for (const client of CLIENTS) assert.ok(crm.accountFigures(client, data, NOW).msfa, `${client.id} has a framework agreement`);
});

test("the account row fills Dynamics 365's fields within their limits, with the presenter's email and phone", () => {
  const cols = columnsOf([...schema.ACCOUNT_COLUMNS, ...crm.ACCOUNT_360_COLUMNS]);
  const industries = new Set(crm.INDUSTRY_OPTIONS.map((o) => o.value));
  for (const c of CLIENTS) {
    const f = crm.accountFigures(c, data, NOW);
    const body = crm.account360Body(c, f, { people: data.contacts, now: NOW });
    for (const k of ["accountnumber", "websiteurl", "industrycode", "address1_name", "address1_city", "address1_country", "description", "qnbn_legalname", "qnbn_tier", "qnbn_accountmanager", "qnbn_msfa", "qnbn_contractstart", "qnbn_termstart", "qnbn_contractend", "qnbn_renewalnoticeby", "qnbn_monthlyrecurring", "qnbn_lastordernumber", "qnbn_escalationmatrix"]) {
      if (k === "websiteurl" && ["ACC-ISF", "ACC-QAG"].includes(c.id)) continue;
      assert.ok(body[k] != null && body[k] !== "", `${c.id} ${k} is filled`);
    }
    assert.ok(industries.has(body.industrycode), `${c.id} industry is a QNBN option`);
    const hq = profileOf(c.id).headOffice;
    if (hq.line1 !== hq.city) assert.equal(body.address1_line1, hq.line1, `${c.id} street`);
    else assert.equal(body.address1_line1, null, `${c.id} has no street that just repeats the city`);
    assert.notEqual(body.address1_stateorprovince, body.address1_city, `${c.id} address does not repeat the city`);
    assert.match(body.qnbn_clientsinceyear, /^(19|20)\d{2}$/, `${c.id} client since is a year as text`);
    assert.equal(body.emailaddress1, CLIENT_REACH.email);
    assert.equal(body.telephone1, CLIENT_REACH.phone);
    assert.ok(body.qnbn_contractstart <= body.qnbn_termstart && body.qnbn_termstart < body.qnbn_contractend && body.qnbn_renewalnoticeby < body.qnbn_contractend);
    for (const [k, v] of Object.entries(body)) {
      const col = cols.get(k);
      if (!col) continue;
      if (typeof v === "string" && col.maxLength) assert.ok(v.length <= col.maxLength, `${c.id} ${k} fits ${col.maxLength} characters`);
      if (col.kind === "Money" && v != null) assert.ok(v >= 0 && v <= 1_000_000_000, `${c.id} ${k} is within the money column's range`);
    }
    assert.ok(body.description.length <= 2000 && (body.address1_postofficebox ?? "").length <= 20 && (body.stockexchange ?? "").length <= 20);
  }
  const own = crm.account360Body(schema.QNBN_ACCOUNT, null, {});
  assert.equal(own.accountnumber, "CA-10000");
  assert.equal(own.emailaddress1, undefined, "QNBN's own account has no client email");
});

test("contacts carry their role, department, escalation level and the presenter's reach", () => {
  const roles = new Set(Object.values(crm.CRM_CHOICES.contactRole).map((o) => o.value));
  const levels = new Set(Object.values(crm.CRM_CHOICES.escalation).map((o) => o.value));
  for (const p of data.contacts) {
    const b = crm.contact360Body(p);
    assert.ok(roles.has(b.qnbn_contactrole) && levels.has(b.qnbn_escalationlevel), `${p.id} role and level are options`);
    assert.ok(b.department && b.jobtitle && b.description, `${p.id} has a department, job title and description`);
    assert.equal(b.emailaddress1, CLIENT_REACH.email);
    assert.equal(b.mobilephone, CLIENT_REACH.phone);
    if (p.primary) assert.equal(b.qnbn_contactrole, crm.CRM_CHOICES.contactRole["Primary contact"].value);
  }
});

test("each client's timeline, entitlement and the product catalogue are complete and re-runnable", () => {
  let total = 0;
  for (const c of CLIENTS) {
    const f = crm.accountFigures(c, data, NOW);
    const plan = crm.activityPlan(c, f, { people: data.contacts, opportunities: data.opportunities, now: NOW });
    total += plan.length;
    const keys = plan.filter((a) => a.type !== "note").map((a) => a.key);
    assert.equal(new Set(keys).size, keys.length, `${c.id} activity keys are unique`);
    assert.ok(plan.some((a) => a.type === "note" && /^Account plan/.test(a.subject)) && plan.some((a) => a.type === "phonecall"), `${c.id} has an account plan and an account call`);
    for (const a of plan) assert.ok(a.subject.length <= 200 && (a.type === "note" || a.key.startsWith(`qnbn:${c.id}:`)));
    const e = crm.entitlementBody(c, f);
    assert.ok(e.name.length <= 100 && e.startdate < e.enddate, `${c.id} entitlement covers its term`);
  }
  assert.ok(total > CLIENTS.length * 3);
  const products = crm.catalogueProducts();
  assert.equal(products.length, Object.keys(PRODUCTS).length);
  assert.equal(new Set(products.map((p) => p.productnumber)).size, products.length);
  for (const p of products) assert.ok(p.price > 0 && p.description.includes("Set-up charge"), `${p.productnumber} has a price and its terms`);
  assert.match(products.find((p) => p.code === "C2NSE").description, /under 100 m/);
});

test("delivery orders give every client an order history: unique numbers, apart from the live ones, on its own services", () => {
  const live = new Set(data.orders.map((o) => o.id));
  const all = CLIENTS.flatMap((c) => crm.deliveryOrders(c, data));
  assert.equal(new Set(all.map((o) => o.id)).size, all.length, "delivery order numbers are unique across clients");
  for (const o of all) {
    assert.match(o.id, /^SO-\d{2}-[1-3]\d{3}$/);
    assert.ok(!live.has(o.id), `${o.id} is not a live order number`);
    const s = data.services.find((x) => x.id === o.service);
    assert.equal(s?.client, o.client, `${o.id} delivered a service of its own client`);
    assert.ok(o.orderedAt < o.rfsAt && o.status === "completed");
  }
  for (const c of CLIENTS) assert.ok(crm.accountFigures(c, data, NOW).lastOrder?.id, `${c.id} has a latest order`);
  assert.deepEqual(crm.deliveryOrders(CLIENTS[0], data).map((o) => o.id), crm.deliveryOrders(CLIENTS[0], data).map((o) => o.id), "the same records give the same numbers");
});

test("every form places only columns its table has, with grids on QNBN views, in well-formed XML", () => {
  const known = {
    account: columnsOf([...schema.ACCOUNT_COLUMNS, ...crm.ACCOUNT_360_COLUMNS, ...vendorsD365.VENDOR_COLUMNS]),
    contact: columnsOf([...schema.CONTACT_COLUMNS, ...crm.CONTACT_360_COLUMNS]),
    incident: columnsOf([...schema.CASE_COLUMNS, ...commercial.CASE_COLUMNS_B2B, { schema: "qnbn_FibreService" }]),
  };
  for (const t of [schema.FIBRE, schema.ORDER, ...commercial.B2B_TABLES, vendorsD365.WORK_ORDER, ...inventoryD365.INVENTORY_TABLES]) known[t.logical] = columnsOf([t.primary, ...t.columns, ...[...schema.LOOKUPS, ...commercial.B2B_LOOKUPS, ...vendorsD365.WORK_ORDER_LOOKUPS, ...inventoryD365.INVENTORY_LOOKUPS].filter((l) => l[2] === t.logical).map((l) => ({ schema: l[0] }))]);
  for (const layout of [...forms.NEW_FORMS, ...forms.TABLE_FORMS]) {
    const parts = forms.layoutParts(layout);
    for (const name of parts.fields) if (name.startsWith("qnbn_")) assert.ok(known[layout.entity]?.has(name), `${layout.entity} form ${layout.name}: ${name} is a column of the table`);
    for (const g of parts.grids) assert.ok(g.view.startsWith("QNBN · ") && g.relationship && g.entity, `${layout.name} grid ${g.id} names its view and relationship`);
    const xml = forms.buildFormXml(layout, { meta: (name) => ({ type: name.endsWith("on") ? "DateTime" : "String", label: name }), viewId: () => "00000000-0000-0000-0000-000000000001" });
    const stack = [];
    for (const m of xml.matchAll(/<(\/?)([A-Za-z]+)[^>]*?(\/?)>/g)) {
      if (m[3] === "/") continue;
      if (m[1] === "/") assert.equal(stack.pop(), m[2], `${layout.name}: </${m[2]}> closes its element`);
      else stack.push(m[2]);
    }
    assert.equal(stack.length, 0, `${layout.name}: every element is closed`);
    const ids = [...xml.matchAll(/<control id="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, `${layout.name}: control ids are unique`);
    assert.equal(forms.buildFormXml(layout, { meta: (name) => ({ type: "String", label: name }), viewId: () => "00000000-0000-0000-0000-000000000001" }).length, forms.buildFormXml(layout, { meta: (name) => ({ type: "String", label: name }), viewId: () => "00000000-0000-0000-0000-000000000001" }).length, "the same layout gives the same XML");
  }
  assert.throws(() => forms.buildFormXml(forms.NEW_FORMS[0], { meta: () => null, viewId: () => "x" }), /has no column/);
  assert.equal(forms.classOf({ type: "String", format: "Email" }), "{ADA2203E-B4CD-49be-9DDF-234642B43B52}");
  assert.equal(forms.classOf({ type: "Money" }), "{533B9E00-756B-4312-95A0-DC888637AC78}");
});
