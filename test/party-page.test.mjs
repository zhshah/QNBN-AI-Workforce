import { test } from "node:test";
import assert from "node:assert/strict";
import { partyPage } from "../server/party-page.js";

const base = {
  nonce: "n0nce-abc123",
  organisation: { name: "Al Thuraya Broadband Network", logo: "/brand/emblem.webp" },
  party: { name: "Arjun Nair", org: "Gulf FiberWorks", role: "partner" },
  case: { id: "CS-7F3A92", title: "Ooredoo: 12 new 5G tower links in Lusail" },
  commitment: { what: "Confirm the splicing crew for MH-114", dueAt: "2026-11-28T11:00:00.000Z", status: "requested", ref: "K7P3QA" },
  timeZone: "Asia/Qatar",
  postUrl: "/api/public/party/tok_123",
};

test("party page: every value it shows is escaped", () => {
  const html = partyPage({
    ...base,
    organisation: { name: "<script>alert(1)</script>" },
    party: { name: '"><img src=x onerror=alert(2)>', org: "A & B" },
    case: { id: "<i>", title: "</p><script>steal()</script>" },
    commitment: { ...base.commitment, what: "</h1><svg onload=alert(3)>", ref: '"><b>' },
  });
  for (const bad of ["<script>alert(1)", "<img src=x", "<script>steal()", "<svg onload", '"><b>']) assert.ok(!html.includes(bad), `unescaped: ${bad}`);
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("A &amp; B"));
});

test("party page: only its own nonced style and script, nothing loaded from elsewhere", () => {
  const html = partyPage(base);
  const tags = html.match(/<(script|style)\b[^>]*>/g);
  assert.equal(tags.length, 2);
  for (const tag of tags) assert.match(tag, /nonce="n0nce-abc123"/);
  assert.ok(!/(?:src|href)="(?:https?:)?\/\//i.test(html), "no external resource");
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
});

test("party page: what is asked, by when in the organisation's time zone, and the reference", () => {
  const html = partyPage(base);
  assert.match(html, /Confirm the splicing crew for MH-114/);
  assert.match(html, /, 14:00</);
  assert.match(html, /Qatar time/);
  assert.match(html, /K7P3QA/);
});

test("party page: a logo from another site is never loaded; the initials stand in", () => {
  const html = partyPage({ ...base, organisation: { name: "Gulf FiberWorks", logo: "https://elsewhere.example/logo.png" } });
  assert.ok(!html.includes("elsewhere.example"));
  assert.match(html, /<span class="logo"><span>GF<\/span><\/span>/);
});

test("party page: open, done, expired and withdrawn states; it posts only to its own address", () => {
  assert.match(partyPage(base), /class="page is-open"/);
  assert.match(partyPage({ ...base, done: true }), /class="page is-done"/);
  assert.match(partyPage({ ...base, expired: true }), /class="page is-expired"[\s\S]*This link has expired/);
  assert.match(partyPage({ ...base, commitment: { ...base.commitment, status: "cancelled" } }), /class="page is-expired"[\s\S]*This request was withdrawn/);
  assert.match(partyPage(base), /data-post="\/api\/public\/party\/tok_123"/);
  assert.match(partyPage({ ...base, postUrl: "https://elsewhere.example/x" }), /data-post=""/);
});
