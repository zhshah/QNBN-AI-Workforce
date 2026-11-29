// INDUSTRY_EDITION (server/industry.js): a new deployment (nothing saved yet) starts in the edition its deployment names,
// so a customer's copy is the Telecommunications edition from its first start, with no industry switch. Later starts keep
// what is saved; an unknown name starts as Hospitality with a warning. Each start is a fresh Node, as in the container.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "industry-edition-"));
process.on("exit", () => fs.rmSync(SCRATCH, { recursive: true, force: true }));
const BASE = { ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", SETTINGS_FILE: path.join(SCRATCH, "settings.json"), AUDIT_LOG_FILE: path.join(SCRATCH, "audit.jsonl"), ACCESS_FILE: path.join(SCRATCH, "access.json") };
let fresh = 0;
const newFile = () => path.join(SCRATCH, `industry-${++fresh}.json`);

/** One start of the app's industry state from `file`, with INDUSTRY_EDITION = `edition` (undefined: not set). */
function start(file, edition) {
  const url = pathToFileURL(path.resolve("server/industry.js")).href;
  const script = `const { industry } = await import(${JSON.stringify(url)}); await industry.load(); console.log(JSON.stringify({ active: industry.active().id, startedAs: industry.startedAs() }));`;
  const env = { ...process.env, ...BASE, INDUSTRY_FILE: file };
  delete env.INDUSTRY_EDITION;
  if (edition !== undefined) env.INDUSTRY_EDITION = edition;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  return { ...JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1)), warnings: run.stderr };
}

test("a new deployment starts in its INDUSTRY_EDITION; later starts keep what is saved, whatever the variable says", () => {
  const file = newFile();
  const first = start(file, " Telecom ");
  assert.equal(first.active, "telecom");
  assert.deepEqual(first.startedAs, { id: "telecom", name: "Telecommunications" });
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(saved.version, 1);
  assert.equal(saved.active, "telecom");

  const again = start(file, "telecom");
  assert.equal(again.active, "telecom");
  assert.equal(again.startedAs, null, "only the first start records it");
  const other = start(file, "banking");
  assert.equal(other.active, "telecom", "the saved edition wins: the variable never switches a running deployment");
  assert.equal(other.startedAs, null);
});

test("without INDUSTRY_EDITION, or as Hospitality, a new deployment is Hospitality; an unknown name says so and changes nothing", () => {
  for (const edition of [undefined, "", "hospitality"]) {
    const file = newFile();
    const run = start(file, edition);
    assert.equal(run.active, "hospitality", String(edition));
    assert.equal(run.startedAs, null);
    assert.equal(fs.existsSync(file), false, "nothing to save");
  }
  const file = newFile();
  const unknown = start(file, "spaceflight");
  assert.equal(unknown.active, "hospitality");
  assert.equal(unknown.startedAs, null);
  assert.match(unknown.warnings, /INDUSTRY_EDITION "spaceflight" is not an edition \(hospitality, telecom, banking/);
  assert.equal(fs.existsSync(file), false);
});
