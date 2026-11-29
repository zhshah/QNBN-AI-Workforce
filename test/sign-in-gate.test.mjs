// The console's own sign-in page in front of everything (server/sign-in-gate.js): with sign-in required, someone who is
// not signed in reaches only the sign-in page and the routes other services call (Container Apps authentication's
// excluded paths, kept the same as the app's list); a page leads to the sign-in page, anything else is refused with 401.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { config } = await import("../server/config.js");
const { isPublic, nextPath, PUBLIC_PATHS, SERVICE_PATHS, signInGate, signInUrl } = await import("../server/sign-in-gate.js");

const principal = Buffer.from(JSON.stringify({ claims: [{ typ: "name", val: "Hamad" }] })).toString("base64");
function run(method, url, headers = {}) {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const req = { method, path: url.split("?")[0], originalUrl: url, get: (name) => lower[name.toLowerCase()] };
  const out = { next: false, status: null, location: null, body: null };
  const res = {
    status(code) {
      out.status = code;
      return this;
    },
    set() {
      return this;
    },
    json(body) {
      out.body = body;
      return this;
    },
    redirect(code, location) {
      out.status = code;
      out.location = location;
    },
  };
  signInGate(req, res, () => (out.next = true));
  return out;
}

test("the paths open without signing in are Container Apps authentication's excluded paths, plus the sign-in page", () => {
  const bicep = fs.readFileSync(path.join(import.meta.dirname, "..", "infra", "modules", "app-auth.bicep"), "utf8");
  const block = bicep.slice(bicep.indexOf("excludedPaths: ["), bicep.indexOf("]", bicep.indexOf("excludedPaths: [")));
  const excluded = block
    .split(/\r?\n/)
    .map((l) => l.replace(/\/\/.*$/, ""))
    .flatMap((l) => [...l.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  assert.deepEqual(excluded, SERVICE_PATHS);
  assert.match(bicep, /unauthenticatedClientAction: 'AllowAnonymous'/, "the app decides, with its own sign-in page");
  for (const p of ["/", "/brand/emblem.webp", "/brand-assets/0123abcd.png", "/agents/concierge.webp", "/fonts/inter-latin-wght.woff2", "/ms-icons/teams.svg", "/api/acs/callbacks", "/api/public/leads", "/.well-known/agent-card.json", "/tmf-api", "/signed-out"]) assert.equal(isPublic(p), true, p);
  for (const p of ["/private/presenter-passport.jpg", "/brand/../private/presenter.jpg", "/brand/%2e%2e/private/x", "/assets/index-abc.js", "/api/settings", "/api/access/me", "/API/acs/callbacks", "/brand/", "/ws/agent", "/ws/events", "/a2a/partners/permits"]) assert.equal(isPublic(p), false, p);
  assert.ok(PUBLIC_PATHS.every((p) => p.startsWith("/")));
});

test("with sign-in required, a page goes to the sign-in page, the API answers 401, and a signed-in person passes", () => {
  const saved = { publicHost: config.publicHost, signIn: config.access.signIn };
  Object.assign(config, { publicHost: "console.example.test" });
  config.access.signIn = "required";
  try {
    assert.deepEqual(run("GET", "/noc?tab=alarms", { accept: "text/html,application/xhtml+xml" }), { next: false, status: 303, location: "/?next=%2Fnoc%3Ftab%3Dalarms", body: null });
    const api = run("GET", "/api/settings", { accept: "text/html" });
    assert.equal(api.status, 401, "an API never redirects");
    assert.equal(api.body.signedOut, true);
    assert.equal(run("POST", "/api/workflows").status, 401);
    assert.equal(run("GET", "/assets/index-abc.js", { accept: "*/*" }).status, 401, "the console's code needs signing in too");
    assert.equal(run("GET", "/private/presenter-passport.jpg", { accept: "text/html" }).status, 303);
    assert.equal(run("GET", "/").next, true, "the sign-in page itself");
    assert.equal(run("POST", "/api/acs/callbacks").next, true, "ACS proves itself");
    assert.equal(run("GET", "/api/settings", { "x-ms-client-principal-name": "hamad@contoso.test", "x-ms-client-principal": principal }).next, true);
    config.access.signIn = "open";
    assert.equal(run("GET", "/api/settings").next, true, "an open demo link lets everyone in");
    config.access.signIn = "required";
    config.publicHost = "";
    assert.equal(run("GET", "/api/settings").next, true, "a copy on a laptop has no Easy Auth in front");
  } finally {
    config.publicHost = saved.publicHost;
    config.access.signIn = saved.signIn;
  }
});

test("after signing in, only a path of this app: never another site or the sign-in machinery", () => {
  assert.equal(nextPath("/noc?tab=alarms#x"), "/noc?tab=alarms#x");
  for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example/", "javascript:alert(1)", "/.auth/logout", "", null, `/${"a".repeat(600)}`, "/ space"]) assert.equal(nextPath(bad), "/", String(bad).slice(0, 30));
  // Back through /signed-in (which records the sign-in in the audit log), then to the page asked for.
  assert.equal(signInUrl("/noc"), "/.auth/login/aad?post_login_redirect_uri=%2Fsigned-in%3Fnext%3D%252Fnoc");
  assert.equal(signInUrl("//evil.example"), "/.auth/login/aad?post_login_redirect_uri=%2Fsigned-in%3Fnext%3D%252F");
  assert.equal(decodeURIComponent(signInUrl("/noc").split("post_login_redirect_uri=")[1]), "/signed-in?next=%2Fnoc");
});
