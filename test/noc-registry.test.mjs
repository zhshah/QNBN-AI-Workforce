// The NOC features' registry (server/noc/registry.js): every server/noc/*-routes.js file is found and mounted on an
// Express app with the app's error handling; JSON routes answer JSON, documents answer HTML; changing routes get the
// permission they declare from Access management (nocRule); the AI views are found. Nothing here reaches Azure or the
// model, and the features' state goes to a temporary folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "noc-registry-"));
process.env.NOC_DATA_DIR = scratch;
process.env.QNBN_FILE = path.join(scratch, "qnbn.json");
process.env.FORESIGHT_FILE = path.join(scratch, "foresight.json");
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const express = (await import("express")).default;
const { qnbn } = await import("../server/qnbn.js");
const { loadNoc, mountNoc, nocRoutes, nocRule, nocServices, nocViews } = await import("../server/noc/registry.js");
await qnbn.load();

const errorRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req, res));
  } catch (error) {
    res.status(error.status ?? 500).json({ error: error.message });
  }
};

test("noc registry: every feature's routes, services and AI views are found", async () => {
  const summary = await loadNoc();
  assert.ok(summary.routes >= 20, `${summary.routes} routes`);
  assert.ok(summary.views >= 10, `${summary.views} views`);
  for (const r of nocRoutes()) {
    assert.match(r.path, /^\/api\/noc\//, r.path);
    assert.equal(typeof r.handler, "function", r.path);
    assert.ok(r.label, `${r.method} ${r.path} has a label`);
    if (r.method !== "GET") assert.ok(r.permission, `${r.method} ${r.path} declares its permission`);
    assert.ok(r.file === undefined || r.file === true, `${r.path}: the route's own file flag is kept`);
  }
  for (const [name, v] of Object.entries(nocViews())) {
    assert.equal(typeof v.run, "function", name);
    assert.ok(v.describe, `${name} describes itself for the AI tool`);
  }
  assert.ok(nocServices().every((s) => typeof s.name === "string"));
});

test("noc registry: a changing route gets the permission it declares; an unknown one needs a Global Administrator", async () => {
  await loadNoc();
  const post = nocRoutes().find((r) => r.method === "POST" && r.permission);
  const sample = post.path.replace(/:([A-Za-z_]\w*)/g, "X-1");
  assert.equal(nocRule("POST", sample).permission, post.permission);
  assert.equal(nocRule("POST", "/api/noc/no-such-feature/do").permission, "*");
});

test("noc registry: mounted on an app, JSON routes answer JSON and documents HTML", async () => {
  const app = express();
  app.use(express.json());
  const broadcasts = [];
  await mountNoc(app, { errorRoute, operatorOf: () => ({ name: "Test presenter" }), asOperator: (_req, fn) => fn(), broadcast: (m) => broadcasts.push(m) });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const gets = nocRoutes().filter((r) => r.method === "GET" && !/:/.test(r.path));
    assert.ok(gets.length >= 8, `${gets.length} GET routes without parameters`);
    for (const r of gets) {
      const res = await fetch(`${base}${r.path}`);
      const type = res.headers.get("content-type") ?? "";
      if (r.html) {
        assert.equal(res.status, 200, `${r.path} answers`);
        assert.match(type, /html/, `${r.path} is a page`);
        assert.match(await res.text(), /<html|<!doctype/i);
      } else if (!r.file) {
        assert.ok(res.status < 500, `${r.path} answers without a server error (${res.status})`);
        assert.match(type, /json/, `${r.path} is JSON`);
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    for (const s of nocServices()) s.stop?.();
  }
});
