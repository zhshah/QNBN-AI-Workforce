// The sign-in page (server/sign-in-page.js): what anyone who is not signed in sees. It must hold under the strict CSP the
// server sends with it (nonce'd styles and scripts only, no inline handlers or style attributes, images from this site),
// escape everything it is given and load nothing from elsewhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SIGN_IN_ASSETS, signInPage } from "../server/sign-in-page.js";

const NONCE = "r4nd0m+N0nce/==";
const TENANT = "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3";
const LOGOUT = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/logout`;
const page = (opts = {}) =>
  signInPage({
    nonce: NONCE,
    product: "QNBN AI Workforce",
    organisation: "Qatar National Broadband Network",
    shortName: "QNBN",
    tagline: "Qatar's fibre backbone, run with an AI workforce.",
    logos: { wordmark: "/brand/qnbn-wordmark.png", wordmarkOnDark: "", emblem: "/brand/qnbn-emblem.png" },
    edition: "telecom",
    agents: [
      { name: "Layla", title: "Service Desk Agent", portrait: "/agents/face-01.webp" },
      { name: "Yousef", title: "NOC Incident Agent", portrait: null },
    ],
    signInUrl: "/.auth/login/aad?post_login_redirect_uri=/",
    notice: null,
    tenantId: TENANT,
    year: 2026,
    ...opts,
  });
// The markup without the contents of its style and script elements.
const markup = (html) => html.replace(/(<(style|script)\b[^>]*>)[\s\S]*?(<\/\2>)/gi, "$1$3");

test("every style and script carries the nonce, and the markup has no inline handlers or style attributes", () => {
  const html = page({ notice: "signed-out" });
  const tags = html.match(/<(style|script)\b[^>]*>/gi);
  assert.ok(tags.length >= 3);
  for (const tag of tags) assert.match(tag, new RegExp(`nonce="${NONCE.replace(/[+/=]/g, "\\$&")}"`), tag);
  assert.doesNotMatch(markup(html), /\sstyle\s*=/i);
  assert.doesNotMatch(markup(html), /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, / style=| on[a-z]+=/);
  assert.doesNotMatch(html, /javascript:|fetch\(|XMLHttpRequest|WebSocket|sendBeacon/);
});

test("everything it is given is escaped", () => {
  const html = page({ organisation: "<script>alert(1)</script>", product: `"><img src=x onerror=alert(1)>`, tagline: "Fibre & light", agents: [{ name: "<b>Eve</b>", title: '"><svg/onload=1>', portrait: null }] });
  assert.equal(html.match(/<script\b/gi).length, 2);
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"));
  assert.ok(html.includes("Fibre &amp; light"));
  assert.doesNotMatch(html, /<img src=x|<b>Eve|<svg\/onload/);
});

test("images load only from this site's brand, agents and icon folders", () => {
  const hostile = ["https://evil.example/logo.png", "//evil.example/logo.png", "/brand/../private/presenter.jpg", "javascript:alert(1)", "/private/presenter.jpg", "/brand/logo.png?x=1", "data:image/png;base64,AAAA", "/agents/sub/face.webp"];
  const html = page({
    logos: { wordmarkOnDark: hostile[0], emblem: hostile[1], wordmark: hostile[7], favicon: hostile[6] },
    agents: [{ name: "Ok", title: "Field Dispatch Agent", portrait: "/brand-assets/0123456789abcdef0123456789abcdef.webp" }].concat(hostile.slice(0, 6).map((portrait, i) => ({ name: `Agent ${i}`, title: "Service Desk Agent", portrait }))),
  });
  for (const url of hostile) assert.ok(!html.includes(url), url);
  const sources = [...markup(html).matchAll(/\ssrc="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(sources.includes("/brand-assets/0123456789abcdef0123456789abcdef.webp"));
  for (const src of sources) assert.match(src, /^\/(brand|brand-assets|agents|ms-icons)\/[\w.-]+$/, src);
  // No logo it may load: the name's initials instead.
  assert.match(html, /<span class="monogram" aria-hidden="true">QN<\/span>/);
  for (const asset of SIGN_IN_ASSETS) assert.match(asset, /^\/(fonts|ms-icons)\//);
});

test("no address on another site but Microsoft's sign-out", () => {
  const urls = (html) => [...new Set(html.match(/https?:\/\/[^\s"'<>)]+/g) ?? [])];
  assert.deepEqual(urls(page()), []);
  assert.deepEqual(urls(page({ notice: "signed-out" })), [LOGOUT]);
  assert.deepEqual(urls(page({ notice: "signed-out", tenantId: "contoso.example" })), ["https://login.microsoftonline.com/common/oauth2/v2.0/logout"]);
  assert.doesNotMatch(page(), /url\(\s*["']?(https?:)?\/\//);
});

test("Sign in with Microsoft goes to the sign-in path; anything off this site falls back to Easy Auth's", () => {
  assert.match(page(), /<a class="ms" href="\/\.auth\/login\/aad\?post_login_redirect_uri=\/">[\s\S]*?Sign in with Microsoft<\/span><\/a>/);
  for (const signInUrl of ["https://evil.example/", "//evil.example/", "/\\evil.example", "javascript:alert(1)", undefined]) {
    assert.match(page({ signInUrl }), /<a class="ms" href="\/\.auth\/login\/aad\?post_login_redirect_uri=\/">/, String(signInUrl));
  }
  assert.match(page(), /Use your <b>Qatar National Broadband Network<\/b> work account/);
  assert.match(page(), /<ul class="trust">[\s\S]*?Microsoft Entra ID single sign-on[\s\S]*?Your organisation's own Azure[\s\S]*?Every action audited[\s\S]*?<\/ul>/);
});

test("the signed-out and expired notices are announced politely", () => {
  const live = (html) => html.match(/<div class="notices" role="status" aria-live="polite">([\s\S]*?)<\/div>\n/)[1];
  assert.equal(live(page()), "");
  const out = live(page({ notice: "signed-out" }));
  assert.match(out, /You've signed out/);
  assert.match(out, new RegExp(`<a href="${LOGOUT.replace(/[.?/]/g, "\\$&")}">Also sign out of your Microsoft account</a>`));
  assert.match(out, /shared computer/);
  const expired = live(page({ notice: "expired" }));
  assert.match(expired, /Your session ended/);
  assert.match(expired, /Sign in again to carry on\./);
  assert.equal(live(page({ notice: "<b>" })), "");
});

test("motion stops for people who prefer less of it, and the page is one accessible document", () => {
  const html = page();
  assert.match(html, /@media \(prefers-reduced-motion:\s*reduce\)\{[^}]*animation:none!important/);
  assert.match(html, /matchMedia\("\(prefers-reduced-motion: reduce\)"\)/);
  assert.match(html, /<canvas class="fx" aria-hidden="true"><\/canvas>/);
  assert.equal(html.match(/<h1\b/g).length, 1);
  // The tiles only tell: the links are the only stops for the keyboard.
  assert.doesNotMatch(markup(html), /\stabindex=/);
  assert.match(html, /<main\b/);
  assert.match(html, /<footer\b/);
  assert.match(html, /<title>QNBN AI Workforce · Sign in<\/title>/);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /Solution developed by Zahir Hussain Shah/);
  assert.match(html, /© 2026 Qatar National Broadband Network/);
});

test("colours must be hex (else the telecom theme's), and the cards speak the edition's language", () => {
  const html = page({ colors: { brand: "red;}body{display:none", accent: "#123", accent2: "url(//evil)", highlight: "#E8A33D" } });
  assert.doesNotMatch(html, /body\{display:none|url\(\/\/evil/);
  assert.match(html, /--night:#21102a;/);
  assert.match(html, /--accent-rgb:17 34 51;/);
  assert.match(html, /--accent2-rgb:171 32 107;/);
  assert.match(html, /--hl-rgb:232 163 61;/);
  const titles = (edition) => [...page({ edition }).matchAll(/<h2 id="feature-\d">([^<]*)<\/h2>/g)].map((m) => m[1]);
  assert.deepEqual(titles("telecom"), ["AI workforce", "AI Orchestrator", "Network operations", "3D Digital Twin &amp; Live Operations", "Human in the loop &amp; guardrails", "Connected to the Microsoft Cloud"]);
  assert.ok(titles("hospitality").includes("Every channel"));
  assert.ok(titles("banking").includes("Processes without code"));
  assert.match(page(), /2 AI agents on shift: service desk and NOC incident\./);
  const twelve = Array.from({ length: 12 }, (_, i) => ({ name: `Agent ${i}`, title: ["Service Desk Agent", "Service Delivery Agent", "Field Dispatch Agent", "NOC Incident Agent", "SLA & Regulatory Agent"][i % 5] }));
  assert.match(page({ agents: twelve }), /12 AI agents on shift: service desk, service delivery, field dispatch, NOC incident and 8 more\./);
});
