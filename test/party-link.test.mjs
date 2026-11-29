// A party's update link (server/party-links.js, server/routes-service/party.js): a customer, partner or supplier answers
// what a case asks without signing in. The token is shown once and kept only as its hash, works for one party of one
// case until it expires or is revoked; the page is served under its own nonce and the answer posts from the same
// origin, at most a few times per link and per address. Nothing here reaches Azure or a phone: stores are temporary
// files and the channels are stubs.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
delete process.env.SQL_SERVER;
delete process.env.SQL_DATABASE;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "party-link-"));
const scratch = (name) => path.join(SCRATCH, name);
Object.assign(process.env, { CASES_FILE: scratch("cases.json"), CASES_ARCHIVE_FILE: scratch("cases-archive.json"), SETTINGS_FILE: scratch("settings.json"), PLATFORM_EVENTS_FILE: scratch("platform-events.json"), AUDIT_LOG_FILE: scratch("audit.jsonl"), ACCESS_FILE: scratch("access.json") });
process.on("exit", () => fs.rmSync(SCRATCH, { recursive: true, force: true }));

const express = (await import("express")).default;
const { findLink, hashToken, issueLink, liveLinks, TOKEN } = await import("../server/party-links.js");
const { cases } = await import("../server/cases.js");
const { useChannels } = await import("../server/case-channels.js");
const { default: registerParty } = await import("../server/routes-service/party.js");

const sent = [];
useChannels({
  email: async (spec) => (sent.push(spec), { id: "M-1", status: "sent", deliveredTo: spec.to?.realEmail }),
  whatsapp: async (spec) => (sent.push(spec), { id: "W-1", status: "sent", phone: spec.to }),
  sms: async (spec) => (sent.push(spec), { id: "S-1", status: "sent", phone: spec.to }),
  a2a: async () => ({ reply: "", state: "completed", exchange: { id: "A2A-1" } }),
  teams: async () => ({ ok: true, copy: {} }),
  may: () => "allow",
  person: () => null,
  owner: () => null,
});
const me = { kind: "signed-in", id: "u-1", name: "Hamad Saleh", upn: "hamad@example.invalid" };

test("a link's token is random, shown once and kept only as its hash; it expires and can be revoked", () => {
  const now = Date.parse("2026-11-27T10:00:00Z");
  const { token, record } = issueLink({ caseId: "CS-ABC123", partyId: "PT-ABC123", days: 14, by: "Hamad Saleh", now });
  assert.match(token, TOKEN);
  assert.equal(Buffer.from(token, "base64url").length, 32);
  assert.equal(record.hash, createHash("sha256").update(token).digest("hex"));
  assert.equal(record.hash, hashToken(token));
  assert.equal(JSON.stringify(record).includes(token), false, "the token itself is never kept");
  assert.equal(record.expiresAt, "2026-12-11T10:00:00.000Z");
  const records = [record];
  assert.equal(findLink(records, token, now).state, "ok");
  assert.equal(findLink(records, token, Date.parse("2026-12-11T10:00:00Z")).state, "expired");
  // Another token: the same but its last character (changed for sure, whatever it was).
  assert.equal(findLink(records, `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`, now), null, "another token proves nothing");
  assert.equal(findLink(records, "short", now), null);
  assert.equal(liveLinks(records, "CS-ABC123", "PT-ABC123", now).length, 1);
  record.revokedAt = new Date(now).toISOString();
  assert.equal(findLink(records, token, now).state, "revoked");
  assert.equal(liveLinks(records, "CS-ABC123", "PT-ABC123", now).length, 0);
});

const ORIGIN = "https://x.test";
const app = express();
let ip = "198.51.100.7";
registerParty(app, { visitorIp: () => ip, allowedOrigins: new Set([ORIGIN]), broadcast: () => {} });
const server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const post = (token, body, { origin = ORIGIN, raw = null } = {}) => fetch(`${base}/api/public/party/${token}`, { method: "POST", headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) }, body: raw ?? JSON.stringify(body) });

async function caseWithLink() {
  cases.resetForTests();
  let c = await cases.create({ title: "Ooredoo: tower links in Lusail", kind: "service-order", customer: { id: "ACC-OOREDOO", name: "Ooredoo" }, parties: [{ role: "supplier", kind: "external", name: "Salma Haddad", org: "Doha Cables", contact: { email: "salma@dohacables.example" } }] }, me);
  const supplier = c.parties.find((p) => p.org === "Doha Cables");
  c = await cases.request(c.id, { partyId: supplier.id, what: "Deliver 2 km of 96-core cable to the Lusail yard", channel: "email", dueAt: new Date(Date.now() + 8 * 3_600_000).toISOString(), send: false }, me);
  const { url, expiresAt } = await cases.link(c.id, supplier.id, me);
  assert.ok(Date.parse(expiresAt) > Date.now());
  return { c, supplier, token: url.split("/").at(-1) };
}

test("the page: the request as this party may see it, under a nonce; an unknown token is not found", async () => {
  const { c, token } = await caseWithLink();
  const res = await fetch(`${base}/api/public/party/${token}`);
  assert.equal(res.status, 200);
  const csp = res.headers.get("content-security-policy");
  const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1];
  assert.ok(nonce, csp);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const html = await res.text();
  assert.ok(html.includes(`nonce="${nonce}"`));
  assert.ok(html.includes("Deliver 2 km of 96-core cable to the Lusail yard"));
  assert.ok(html.includes(c.commitments[0].ref));
  assert.equal(html.includes("Ooredoo"), false, "a supplier never sees the customer's business");
  assert.ok(html.includes(`/api/public/party/${token}`), "it posts back to its own address");
  assert.equal((await fetch(`${base}/api/public/party/${"A".repeat(43)}`)).status, 404);
  assert.equal((await fetch(`${base}/api/public/party/short`)).status, 404);
});

test("the answer: same origin only, at most 8 KB, read like a reply; then the link is limited per token", async () => {
  const { c, token } = await caseWithLink();
  assert.equal((await post(token, { status: "done" }, { origin: null })).status, 403, "no Origin: refused");
  assert.equal((await post(token, { status: "done" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post(token, null, { raw: "{not json" })).status, 400);
  assert.equal((await post(token, null, { raw: JSON.stringify({ status: "done", note: "x".repeat(9000) }) })).status, 400, "larger than 8 KB");
  const wrong = await post(token, { status: "maybe" });
  assert.equal(wrong.status, 400);
  assert.match((await wrong.json()).error, /Choose where it stands/);
  const ok = await post(token, { status: "in-progress", eta: "2026-12-01T09:30:00.000Z", note: "Truck leaves the yard at 08:00" });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.ok, true);
  assert.equal(body.ref, c.commitments[0].ref);
  const view = cases.get(c.id);
  const cm = view.commitments[0];
  assert.equal(cm.status, "in-progress");
  assert.equal(cm.reply.via, "link");
  assert.equal(cm.reply.fields.eta, "2026-12-01T09:30:00.000Z");
  assert.equal(cm.reply.fields.note, "Truck leaves the yard at 08:00");
  assert.ok(view.timeline.some((e) => e.kind === "reply" && e.via === "link"));
  // Ten answers per link in ten minutes (four were sent above, the unreadable ones included), then 429.
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await post(token, { status: "in-progress", note: `update ${i}` })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429]);
});

test("an expired or revoked link no longer takes answers (and says so); a closed case's neither", async (t) => {
  ip = "198.51.100.8";
  const { c, supplier, token } = await caseWithLink();
  await cases.revokeLinks(c.id, supplier.id, me);
  const revoked = await post(token, { status: "done" });
  assert.equal(revoked.status, 410);
  assert.equal((await revoked.json()).expired, true);
  const page = await (await fetch(`${base}/api/public/party/${token}`)).text();
  assert.match(page, /This link has expired/);

  ip = "198.51.100.9";
  const fresh = await caseWithLink();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 15 * 86_400_000 });
  assert.equal((await post(fresh.token, { status: "done" })).status, 410, "fourteen days by default");
  t.mock.timers.reset();

  ip = "198.51.100.10";
  const other = await caseWithLink();
  await cases.close(other.c.id, { outcome: "Cancelled order", override: "The client withdrew the order" }, me);
  assert.equal((await post(other.token, { status: "done" })).status, 410);
});

test("a link is only made for a party that was asked for something", async () => {
  cases.resetForTests();
  const c = await cases.create({ title: "Spare parts", kind: "request", parties: [{ role: "supplier", kind: "external", name: "Salma Haddad", org: "Doha Cables", contact: { phone: "+97455509999" } }] }, me);
  await assert.rejects(cases.link(c.id, c.parties[0].id, me), (error) => error.status === 409 && /has not been asked for anything yet/.test(error.message));
});
