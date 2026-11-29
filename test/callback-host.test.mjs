// The callback host (CALLBACK_HOSTNAME, server/addresses.js): with Azure Front Door in front of a private console, the
// services and people outside the network (Communication Services, Teams, monitoring tools, TM Forum listeners, a case's
// parties) reach the app at Front Door's address, while the organisation's people keep opening the console at its own.
// Without it, nothing changes: everything uses PUBLIC_HOSTNAME. Nothing here reaches Azure: stores are temporary files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid" })) process.env[key] ??= value;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "callback-host-"));
const scratch = (name) => path.join(SCRATCH, name);
const STORES = { SETTINGS_FILE: scratch("settings.json"), NOC_SOURCES_FILE: scratch("sources.json"), TMF_FILE: scratch("tmf.json"), AUDIT_LOG_FILE: scratch("audit.jsonl"), ACCESS_FILE: scratch("access.json"), INDUSTRY_FILE: scratch("industry.json") };
Object.assign(process.env, STORES);
delete process.env.CALLBACK_HOSTNAME;
process.on("exit", () => fs.rmSync(SCRATCH, { recursive: true, force: true }));

const { config } = await import("../server/config.js");
const { callbackBase, callbackDiffers, callbackUrl, consoleBase, consoleUrl } = await import("../server/addresses.js");
const { buildManifest } = await import("../server/teams-package.js");
const { expectedEndpoint } = await import("../server/teams-setup.js");
const { alertSources } = await import("../server/noc/alert-sources.js");
const { tmf } = await import("../server/tmf.js");

const CONSOLE = "workforce.internal.example.test";
const EDGE = "ep-workforce-abc123.z01.azurefd.net";
const SOURCE = { id: "SRC-ABC123", name: "Azure Monitor", kind: "azure-monitor", tokenHint: "…wxyz", createdAt: "2026-11-28T10:00:00Z" };
const manifest = (fields) => buildManifest({ appId: "00000000-0000-4000-8000-000000000001", botId: "00000000-0000-4000-8000-000000000002", version: "1.0.1", product: "AI Workforce", organisation: "QNBN", shortName: "QNBN", edition: "Telecommunications", accentColor: "#0C192D", ...fields });

/** Runs `fn` with the app at these addresses, then puts them back (the tests start without CALLBACK_HOSTNAME). */
async function at(publicHost, callbackHost, fn) {
  const saved = config.publicHost;
  config.publicHost = publicHost;
  config.callbackHost = callbackHost;
  try {
    await fn();
  } finally {
    config.publicHost = saved;
    config.callbackHost = "";
  }
}

test("without CALLBACK_HOSTNAME everything stays on the public host name; a copy that isn't hosted stays on localhost", async () => {
  await at(CONSOLE, "", () => {
    assert.equal(config.callbackHost, CONSOLE);
    assert.equal(callbackDiffers(), false);
    assert.equal(consoleBase(), `https://${CONSOLE}`);
    assert.equal(callbackBase(), `https://${CONSOLE}`);
    assert.equal(expectedEndpoint(), `https://${CONSOLE}/api/teams/messages`);
    const view = alertSources.sourceView(SOURCE);
    assert.equal(view.endpoint, `https://${CONSOLE}/api/public/alerts/SRC-ABC123`);
    assert.equal("internalEndpoint" in view, false, "one address: nothing more to show");
    assert.deepEqual(manifest({ host: CONSOLE, callbackHost: config.callbackHost }).validDomains, [CONSOLE]);
  });
  await at("", "", () => {
    assert.equal(config.callbackHost, "");
    assert.equal(callbackBase(), `http://localhost:${config.port}`);
    assert.equal(consoleUrl("/?view=noc"), `http://localhost:${config.port}/?view=noc`);
    assert.equal(expectedEndpoint(), null);
    assert.deepEqual(manifest({ host: "", callbackHost: "" }).validDomains, []);
  });
});

test("with Front Door's address, the services and people outside the network get it; the organisation's people keep the console's", async () => {
  await at(CONSOLE, EDGE, () => {
    assert.equal(config.callbackHost, EDGE);
    assert.equal(config.publicHost, CONSOLE);
    assert.equal(callbackDiffers(), true);
    assert.equal(callbackUrl("/api/acs/callbacks"), `https://${EDGE}/api/acs/callbacks`);
    assert.equal(consoleUrl("/?view=noc&section=alerts"), `https://${CONSOLE}/?view=noc&section=alerts`, "links people open stay on the console");
    assert.equal(expectedEndpoint(), `https://${EDGE}/api/teams/messages`, "the Azure Bot sends Teams messages through Front Door");
    // Teams loads the cards' pictures from Front Door, and the console's links open inside the network: both are valid.
    assert.deepEqual(manifest({ host: CONSOLE, callbackHost: EDGE }).validDomains, [CONSOLE, EDGE]);
    // A monitoring tool outside the network posts to Front Door; one inside may use the console's own address.
    const view = alertSources.sourceView(SOURCE);
    assert.equal(view.endpoint, `https://${EDGE}/api/public/alerts/SRC-ABC123`);
    assert.equal(view.internalEndpoint, `https://${CONSOLE}/api/public/alerts/SRC-ABC123`);
    // TM Forum listeners are public systems (their callbacks must be): the links in what they get point at Front Door.
    const apis = tmf.directory().apis;
    assert.ok(apis.length > 0);
    for (const api of apis) assert.ok(api.href.startsWith(`https://${EDGE}/tmf-api/`), api.href);
  });
});

/** Starts a fresh Node with these variables and returns what config.js made of CALLBACK_HOSTNAME, and its warnings. */
function startWith(env) {
  const configUrl = pathToFileURL(path.resolve("server/config.js")).href;
  const script = `const { config } = await import(${JSON.stringify(configUrl)}); console.log(JSON.stringify({ callbackHost: config.callbackHost, publicHost: config.publicHost }));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ...STORES, ...env }, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return { ...JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1)), warnings: run.stderr };
}

test("CALLBACK_HOSTNAME is a bare host name, lower-cased; anything else is ignored with a warning and the public host name is used", () => {
  const good = startWith({ PUBLIC_HOSTNAME: CONSOLE, CALLBACK_HOSTNAME: " EP-Workforce-ABC123.z01.AzureFD.net " });
  assert.equal(good.callbackHost, EDGE);
  assert.equal(good.publicHost, CONSOLE);
  assert.doesNotMatch(good.warnings, /CALLBACK_HOSTNAME/);
  for (const bad of ["https://ep-workforce-abc123.z01.azurefd.net", "ep-workforce-abc123.z01.azurefd.net/api", "ep-workforce-abc123.z01.azurefd.net:443", "not a host"]) {
    const run = startWith({ PUBLIC_HOSTNAME: CONSOLE, CALLBACK_HOSTNAME: bad });
    assert.equal(run.callbackHost, CONSOLE, bad);
    assert.match(run.warnings, /CALLBACK_HOSTNAME .* is not a host name/, bad);
  }
  assert.equal(startWith({ PUBLIC_HOSTNAME: CONSOLE, CALLBACK_HOSTNAME: "" }).callbackHost, CONSOLE);
});
