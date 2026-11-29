// The Deployment page (src/components/deploy/deployContent.js) describes the real deployment: the paths it publishes
// through Front Door are the ones the app's sign-in gate leaves open, the kit's parameter file names it uses are the
// file's, the enterprise script command the kit runs uses the script's own parameters, the DNS zones it says the script
// handles are the script's, and its links open Admin's real areas.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const ROOT = path.join(import.meta.dirname, "..");
const { isPublic } = await import("../server/sign-in-gate.js");
const { CONFIGURE, DNS_ZONES, PUBLISHED, STEPS } = await import("../src/components/deploy/deployContent.js");
const script = fs.readFileSync(path.join(ROOT, "scripts", "deploy-enterprise.ps1"), "utf8");
const template = fs.readFileSync(path.join(ROOT, "Deployment", "deployment.parameters.psd1"), "utf8");
const step = (id) => STEPS.find((s) => s.id === id);
// A path pattern's example: /api/public/* → /api/public/x.
const example = (pattern) => (pattern.endsWith("/*") ? `${pattern.slice(0, -1)}x` : pattern);

test("every path the page publishes through Front Door is open in the app's sign-in gate", () => {
  const listed = PUBLISHED.flatMap((row) => row.path.split(", "));
  assert.ok(listed.includes("/api/acs/callbacks") && listed.includes("/ws/acs-media") && listed.includes("/api/public/alerts/*"));
  for (const pattern of listed) assert.ok(isPublic(example(pattern)), `${pattern} is not open in server/sign-in-gate.js`);
  const route = step("front-door").blocks.map((b) => b.code).join("\n").match(/--patterns-to-match (.+)$/m)?.[1];
  assert.ok(route, "the Front Door route's patterns");
  for (const pattern of route.split(/\s+/).map((p) => p.replace(/"/g, ""))) assert.ok(isPublic(example(pattern)), `${pattern} (route) is not open`);
  assert.equal(isPublic("/"), true, "the sign-in page itself");
  assert.equal(isPublic("/api/noc/alerts"), false, "the console's own API is never published");
});

test("the page names the kit's parameter file values and the enterprise script's own parameters", () => {
  const block = step("preview").blocks.find((b) => b.code.includes("$deploy = @{")).code;
  const used = [...block.matchAll(/^\s{2}(\w+)\s*=/gm)].map((m) => m[1]);
  assert.ok(used.length >= 15);
  const params = script.slice(script.indexOf("param("), script.indexOf("# PowerShell 7.4+"));
  for (const name of used) assert.match(params, new RegExp(`\\$${name}\\b`), `-${name} is not a parameter of scripts/deploy-enterprise.ps1`);
  // Each value the page explains is in the parameter file's section of that name ("Network.Ingress").
  const section = (name) => {
    const start = template.search(new RegExp(`^ {4}${name}\\s*=\\s*@\\{`, "m"));
    assert.ok(start >= 0, `no section ${name} in Deployment/deployment.parameters.psd1`);
    return template.slice(start, template.indexOf("\n    }", start));
  };
  for (const [label] of step("preview").params) {
    for (const name of label.split(", ")) {
      const [area, key] = name.split(".");
      assert.match(section(area), new RegExp(`^ {8}${key}\\s*=`, "m"), `${name} is not in Deployment/deployment.parameters.psd1`);
    }
  }
});

test("the DNS zones the page says the script handles are the script's", () => {
  const zones = [...script.matchAll(/"(privatelink\.[a-z.]+)"/g)].map((m) => m[1]);
  const marked = DNS_ZONES.filter((z) => z.script).map((z) => z.zone);
  assert.deepEqual([...new Set(zones)].sort(), [...marked].sort());
});

test("the page's links into Admin name its real settings areas", () => {
  const admin = fs.readFileSync(path.join(ROOT, "src", "components", "admin", "Admin.jsx"), "utf8");
  const meta = admin.slice(admin.indexOf("const AREA_META"), admin.indexOf("const NAV_GROUPS"));
  const areas = [...meta.matchAll(/^\s+(?:"([^"]+)"|([A-Za-z]+)):\s*\{/gm)].map((m) => m[1] ?? m[2]);
  for (const item of CONFIGURE.flatMap((phase) => phase.items)) if (item.area) assert.ok(areas.includes(item.area), `${item.title}: no Admin area named ${item.area}`);
});
