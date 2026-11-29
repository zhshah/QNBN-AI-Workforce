// Open access (AUTH_SIGN_IN=open, server/access.js): anyone with the demo link runs the whole demo as the presenter without
// signing in, Access management, Guardrails, the Integration Hub and Admin included. What outlasts the demo is limited: a
// connector key made without signing in works for a week (server/copilot.js), and the booth leads need a signed-in account
// (server/index.js). Without Container Apps authentication in front of the app there are no visitors.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.ACCESS_FILE = path.join(os.tmpdir(), `access-open-test-${process.pid}.json`);
process.env.COPILOT_FILE = path.join(os.tmpdir(), `copilot-open-test-${process.pid}.json`);
process.env.AUTH_SIGN_IN = "open";
process.env.PUBLIC_HOSTNAME = "demo.example.test";
process.env.ACCESS_REQUIRE_SIGN_IN = "off";
process.on("exit", () => {
  for (const f of [process.env.ACCESS_FILE, process.env.COPILOT_FILE]) fs.rmSync(f, { force: true });
});

const { config } = await import("../server/config.js");
const { access, PERMISSIONS } = await import("../server/access.js");
const { copilot, keyUsable, OPEN_LINK_KEY_DAYS } = await import("../server/copilot.js");
const { industry } = await import("../server/industry.js");
await access.load();

/** A request as Express hands it on: Easy Auth's principal headers only when someone signed in. */
const request = (headers = {}) => {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { headers: h, get: (name) => h[name.toLowerCase()] };
};
const bearer = (secret) => ({ headers: { authorization: `Bearer ${secret}` } });
const DAY = 86_400_000;

test("open access: everyone on the link runs the whole demo as the presenter, every permission included", () => {
  assert.equal(config.access.signIn, "open");
  const visitor = access.identity(request());
  assert.equal(visitor.kind, "presenter");
  assert.equal(visitor.visitor, true, "marked as not signed in (for what outlasts the demo)");
  const me = access.me(visitor);
  assert.equal(me.all, true, "nothing in the console shows as denied");
  for (const p of PERMISSIONS) assert.equal(access.check(visitor, p.key).ok, true, p.key);
  assert.equal(access.check(visitor, "*").ok, true, "routes without a permission of their own");
});

test("open access: a connector key made without signing in works for a week; one made after signing in has no end", () => {
  const visitor = access.identity(request());
  const made = copilot.createKey(visitor, { name: "Open link demo", client: "automate" });
  assert.equal(made.key.status, "active");
  const ends = Date.parse(made.key.expiresAt);
  assert.ok(Math.abs(ends - (Date.now() + OPEN_LINK_KEY_DAYS * DAY)) < 60_000, "ends a week from now");
  assert.equal(copilot.authenticate(bearer(made.secret))?.id, made.key.id, "works now");

  const signedIn = access.identity(request({ "x-ms-client-principal-name": "colleague@example.test" }));
  assert.equal(signedIn.visitor, undefined);
  const lasting = copilot.createKey(signedIn, { name: "Signed-in demo", client: "automate" });
  assert.equal(lasting.key.expiresAt, null);

  mock.timers.enable({ apis: ["Date"], now: Date.now() + (OPEN_LINK_KEY_DAYS + 1) * DAY });
  try {
    assert.equal(copilot.authenticate(bearer(made.secret)), null, "past its end it opens nothing");
    assert.equal(copilot.authenticate(bearer(lasting.secret))?.id, lasting.key.id, "a key without an end still works");
  } finally {
    mock.timers.reset();
  }
  assert.equal(keyUsable({ status: "active", expiresAt: new Date(Date.now() - 1000).toISOString() }), false);
  assert.equal(keyUsable({ status: "revoked" }), false);
  assert.equal(keyUsable({ status: "active" }), true);
});

test("open access: View as keeps the open-link mark; without Container Apps authentication there are no visitors", () => {
  assert.equal(access.effective({ kind: "view-as", id: access.presenter().id, visitor: true }).all, true);
  const before = config.access.signIn;
  try {
    config.access.signIn = "";
    const someone = access.identity(request());
    assert.equal(someone.visitor, undefined);
    assert.equal(access.check(someone, "access.manage").ok, true);
  } finally {
    config.access.signIn = before;
  }
});

test("industry picker: no switch is in progress until one starts", () => {
  assert.equal(industry.applying(), null);
  assert.equal(industry.editions().applying, null);
});
