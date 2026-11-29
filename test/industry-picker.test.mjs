// The industry picker (src/components/industry/IndustryPicker.jsx): every console shows the editions as picture tiles on
// its first visit and from Industry in the top bar. The list it reads (industry.editions()) names each edition's
// organisation, the one running for everyone and when it was switched; every built-in edition has its tile picture.
// The Telecommunications edition's organisation is QNBN, Qatar National Broadband Network: nothing in its pack has the
// Al Thuraya Broadband name it had for a while (server/rebrand.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { industry } = await import("../server/industry.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { rebrand } = await import("../server/rebrand.js");

test("industry picker: the editions, the one running and when it was switched", () => {
  const view = industry.editions();
  const ids = view.editions.map((e) => e.id);
  assert.ok(ids.includes(view.active), "the running edition is one of them");
  assert.ok(view.appliedAt === null || !Number.isNaN(Date.parse(view.appliedAt)), "when it was switched, if it was");
  for (const id of ["hospitality", "telecom", "banking", "healthcare", "oilgas", "aviation", "energy", "manufacturing", "construction", "retail", "media"]) assert.ok(ids.includes(id), `${id} is offered`);
  for (const e of view.editions) {
    assert.ok(e.name && e.icon && e.organisation, `${e.id}: a name, an icon and an organisation`);
    assert.equal(typeof e.tagline, "string");
  }
  assert.equal(view.editions.find((e) => e.id === "telecom").organisation, "Qatar National Broadband Network");
  assert.doesNotMatch(JSON.stringify(view), /Al Thuraya Broadband|AlThurayaBroadband|althuraya-broadband/i, "the picker names QNBN, never the name it had for a while");
});

test("industry picker: every built-in edition has its tile picture", () => {
  for (const e of industry.editions().editions.filter((x) => x.builtIn)) {
    assert.ok(existsSync(path.join(import.meta.dirname, "..", "public", "industries", `${e.id}.webp`)), `public/industries/${e.id}.webp`);
  }
});

test("rebrand: the Telecommunications pack has nothing left to rename", () => {
  const left = [];
  const walk = (value, at) => {
    if (typeof value === "string") {
      if (rebrand(value) !== value) left.push(`${at}: ${value.slice(0, 120)}`);
    } else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${at}[${i}]`));
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, `${at}.${k}`);
  };
  walk(TELECOM, "TELECOM");
  assert.deepEqual(left, []);
});
