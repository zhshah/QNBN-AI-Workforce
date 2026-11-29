// Human in the loop: the people an escalation names are found by typing, in Microsoft Entra ID: the app's copy of the
// directory first, then Microsoft Graph for anyone who joined since its last sync (they join the copy at once, so a rule
// can name them). Graph is stubbed and every file is a temporary one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const tmp = (name) => path.join(os.tmpdir(), `people-search-${process.pid}-${name}.json`);
const FILES = { SETTINGS_FILE: tmp("settings"), ACCESS_FILE: tmp("access"), DIRECTORY_FILE: tmp("directory"), DIRECTORY_SNAPSHOT_FILE: tmp("snapshot"), HUMAN_LOOP_FILE: tmp("human-loop") };
Object.assign(process.env, FILES);
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

const id = (n) => `dddddddd-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = (n, name, upn, extra = {}) => ({ id: id(n), displayName: name, userPrincipalName: upn, mail: upn, jobTitle: null, department: null, accountEnabled: true, userType: "Member", ...extra });
fs.writeFileSync(
  FILES.DIRECTORY_SNAPSHOT_FILE,
  JSON.stringify({
    version: 1,
    source: "snapshot",
    syncedAt: "2026-11-01T00:00:00.000Z",
    users: [user(1, "Aisha Al-Thani", "aisha@contoso.test", { jobTitle: "NOC Duty Manager", department: "Network Operations" }), user(2, "Mohammed Aisha Rahman", "mrahman@contoso.test"), user(3, "Hamad Saleh", "hamad@contoso.test", { department: "Network Operations" }), user(4, "Old Account", "old@contoso.test", { accountEnabled: false }), user(5, "Visiting Partner", "partner_contoso#EXT#@contoso.test", { userType: "Guest" })],
    groups: [],
  }),
);

const { directory } = await import("../server/directory.js");
const { people } = await import("../server/entra-people.js");
const { readRuleFor } = await import("../server/access.js");
const { findPeople } = await import("../server/routes/people-search.js");
await directory.load();

test("the directory finds colleagues by any word of their name, account, job title or department; names that start with it first", () => {
  assert.deepEqual(directory.search("aisha").map((u) => u.displayName), ["Aisha Al-Thani", "Mohammed Aisha Rahman"]);
  assert.deepEqual(directory.search("network operations").map((u) => u.displayName), ["Aisha Al-Thani", "Hamad Saleh"]);
  assert.deepEqual(directory.search("duty aisha").map((u) => u.displayName), ["Aisha Al-Thani"], "every word must match");
  assert.deepEqual(directory.search("old"), [], "disabled accounts are not offered");
  assert.deepEqual(directory.search("partner"), [], "nor guests");
});

test("someone who joined after the last sync is found in Microsoft Graph and can be named at once", async () => {
  const calls = [];
  people.fetch = async (url) => {
    calls.push(decodeURIComponent(url));
    return new Response(JSON.stringify({ value: [{ id: id(9), displayName: "Noora Al-Kuwari", userPrincipalName: "noora@contoso.test", mail: "noora@contoso.test", jobTitle: "Field Engineer", department: "Fibre", accountEnabled: true, userType: "Member" }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  people.token = async () => "token";
  const result = await findPeople("Noora");
  assert.equal(result.graph, "ok");
  assert.match(calls[0], /startswith\(displayName,'Noora'\)/);
  assert.deepEqual(result.people.map((p) => [p.ref, p.name, p.role, p.department]), [[`user:${id(9)}`, "Noora Al-Kuwari", "Field Engineer", "Fibre"]]);
  assert.equal(directory.user(id(9))?.displayName, "Noora Al-Kuwari", "the app's copy of the directory has her now");
  // Quotes can't break out of Graph's filter.
  await findPeople("O'Brien");
  assert.match(calls.at(-1), /startswith\(displayName,'O''Brien'\)/);
  // Plenty found in the directory: Graph isn't asked.
  const before = calls.length;
  people.fetch = async () => {
    throw new Error("not called");
  };
  assert.equal((await findPeople("a")).graph, "idle", "two letters at least");
  directory.search("o");
  assert.equal(calls.length, before);
});

test("Graph refusing the app's identity still finds the directory's people; the search is the escalation managers' alone", async () => {
  people.clear();
  people.fetch = async () => new Response(JSON.stringify({ error: { code: "Authorization_RequestDenied" } }), { status: 403, headers: { "content-type": "application/json" } });
  const result = await findPeople("hamad");
  assert.equal(result.graph, "unavailable");
  assert.deepEqual(result.people.map((p) => p.name), ["Hamad Saleh"]);
  assert.equal(readRuleFor("/api/human-loop/people/search").permission, "humanloop.manage");
});
