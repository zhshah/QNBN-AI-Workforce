// Knowledge sources and the records index: the guards and text handling that run before anything reaches Azure AI Search.
// Nothing here reaches Azure or the network: the settings below only let the server modules load.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { assertPublic, htmlToText, passages, privateIp } = await import("../server/knowledge-sources.js");
const { inEdition, setOtherEditionContacts } = await import("../server/personas.js");

test("Private, loopback, link-local and cloud metadata addresses are never read", () => {
  for (const ip of ["10.0.0.1", "172.16.4.2", "172.31.255.1", "192.168.1.10", "127.0.0.1", "169.254.169.254", "100.64.0.9", "0.0.0.0", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) assert.equal(privateIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "20.42.65.92", "172.32.0.1", "2606:4700::1111"]) assert.equal(privateIp(ip), false, ip);
});

test("Only public web addresses on the standard ports are accepted (checked before any request)", async () => {
  for (const address of ["http://localhost/", "http://api.internal/", "http://169.254.169.254/metadata/instance", "http://10.1.2.3/", "http://[::1]/", "ftp://example.com/file", "https://user:secret@example.com/", "https://example.com:8443/"]) {
    await assert.rejects(assertPublic(new URL(address)), (error) => error.status === 400, address);
  }
});

test("A web page becomes readable text: scripts, styles and navigation out, headings and lists kept, links on the same site", () => {
  const html = `<html><head><title>Fibre &amp; Ducts | QNBN</title><style>.x{color:red}</style><script>alert("x")</script></head><body>
    <nav><a href="/about">About</a></nav>
    <main><h1>Dark fibre</h1><h2></h2><p>Point-to-point links&nbsp;for operators.</p><ul><li>P2P-2</li><li>CO-CO</li></ul>
    <p>${"Wholesale fibre across Qatar. ".repeat(20)}</p>
    <a href="/services/p2p">P2P</a><a href="https://other.example/x">Elsewhere</a><a href="/logo.png">Logo</a></main></body></html>`;
  const { title, text, links } = htmlToText(html, "https://qnbn.qa/");
  assert.equal(title, "Fibre & Ducts | QNBN");
  assert.match(text, /^# Dark fibre$/m);
  assert.match(text, /^- P2P-2$/m);
  assert.match(text, /Point-to-point links for operators\./);
  assert.doesNotMatch(text, /alert|color:red|^#+$/m);
  assert.deepEqual(links, ["https://qnbn.qa/about", "https://qnbn.qa/services/p2p"]);
});

test("Passages: about 1,400 characters, cut at paragraphs, each under its heading, nothing lost", () => {
  const sections = Array.from({ length: 6 }, (_, i) => `## Section ${i + 1}\n\n${Array.from({ length: 5 }, (_, j) => `Fact ${i + 1}.${j + 1}: ${"fibre ".repeat(30)}end.`).join("\n\n")}`);
  const parts = passages(sections.join("\n\n"));
  assert.ok(parts.length > 3);
  for (const p of parts) assert.ok(p.text.length <= 1400 + 400, `passage of ${p.text.length}`);
  for (let i = 1; i <= 6; i++) for (let j = 1; j <= 5; j++) assert.ok(parts.some((p) => p.text.includes(`Fact ${i}.${j}:`)), `Fact ${i}.${j} kept`);
  const last = parts.at(-1);
  assert.equal(last.heading, "Section 6");
  // One unbroken run of text is still cut, not dropped.
  const run = passages("x".repeat(5000));
  assert.equal(run.map((p) => p.text).join("").replace(/\s/g, "").length >= 5000, true);
});

test("Another edition's people stay out, by key or (installed by another copy of the app) by name and organisation", () => {
  setOtherEditionContacts(["c_installed_elsewhere"], ["Grace Mathew|Al Thuraya Medical Centre"]);
  try {
    assert.equal(inEdition({ key: "c_installed_elsewhere", name: "Anyone", organisation: "Anywhere" }), false);
    assert.equal(inEdition({ key: "c_123abc", name: "Grace Mathew", organisation: "Al Thuraya Medical Centre" }), false);
    assert.equal(inEdition({ key: "c_456def", name: "Grace Mathew", organisation: "Qatar National Broadband Network" }), true);
  } finally {
    setOtherEditionContacts([], []);
  }
});

const { iconsOf, imageType } = await import("../server/brands.js");

test("An organisation's logo is an image by its own bytes; an SVG that carries anything active is refused", () => {
  assert.equal(imageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])), "image/png");
  assert.equal(imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>')), "image/svg+xml");
  assert.equal(imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.equal(imageType(Buffer.from('<svg onload="alert(1)"></svg>')), null);
  assert.equal(imageType(Buffer.from("<html><body>Not found</body></html>")), null);
});

test("Logos come from what the site declares, best first: an SVG icon, the touch icon, the largest icon, then the page's logo and /favicon.ico", () => {
  const html = `<link rel="icon" href="/favicon-32.png" sizes="32x32"><link rel="apple-touch-icon" href="/touch.png"><link rel="icon" sizes="192x192" href="/icon-192.png"><link rel="mask-icon" href="/mask.svg"><img class="site-logo" src="/img/logo.png">`;
  assert.deepEqual(iconsOf(html, "https://www.example.qa/en").map((c) => c.url), ["https://www.example.qa/icon-192.png", "https://www.example.qa/touch.png", "https://www.example.qa/favicon-32.png", "https://www.example.qa/img/logo.png", "https://www.example.qa/favicon.ico"]);
});