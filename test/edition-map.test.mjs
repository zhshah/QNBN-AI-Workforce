// Edition maps (server/editions/map/<id>.js): each industry edition's live map, its value chain on Azure Maps as QNBN's
// Live Operations shows the fibre network. Places on Qatar's real coastline (offshore at sea, plants on land), routes
// that stay where they belong, things moving along them, and the edition's own records on the map, so its live alarms
// light up where they happen. Run one edition with: $env:EDITION="oilgas"; node --test test/edition-map.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { EDITION_ERRORS, EDITION_MODULES, EDITION_MAPS } = await import("../server/editions/index.js");
const { onLand } = await import("../server/network-geo.js");
const { NETWORK } = await import("../server/network-twin.js");

const ONLY = process.env.EDITION?.trim() || null;
// Qatar and its waters (with room for the shipping lanes out to the Gulf).
const BOX = { lon: [50.4, 53.2], lat: [24.3, 27.0] };
const ID = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,40}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const SEGMENTS = new Set(NETWORK.segments.map((s) => s.id));
const inBox = ([lon, lat]) => lon >= BOX.lon[0] && lon <= BOX.lon[1] && lat >= BOX.lat[0] && lat <= BOX.lat[1];
const editions = Object.keys(EDITION_MODULES).filter((id) => (ONLY ? id === ONLY : EDITION_MAPS[id]));

test("edition maps: every map module loads", () => {
  assert.deepEqual(EDITION_ERRORS.filter((e) => !ONLY || e.startsWith(ONLY)), []);
  if (ONLY) assert.ok(EDITION_MAPS[ONLY], `server/editions/map/${ONLY}.js exists and exports its map`);
});

for (const id of editions) {
  const map = EDITION_MAPS[id];
  const model = EDITION_MODULES[id]?.model;
  if (!map || !model) continue;
  const tabs = Object.fromEntries(model.records.map((t) => [t.id, new Set(t.rows.map((r) => r.id))]));

  test(`${id}: camera views and the legend`, () => {
    assert.ok(Array.isArray(map.views) && map.views.length >= 3 && map.views.length <= 6, "3 to 6 views");
    const ids = new Set();
    for (const v of map.views) {
      assert.ok(v.id && !ids.has(v.id), `view ${v.id} is unique`);
      ids.add(v.id);
      assert.ok(v.label && v.label.length <= 30, `${v.id}: label`);
      assert.ok(Array.isArray(v.center) && inBox(v.center), `${v.id}: center is [lon, lat] in Qatar`);
      assert.ok(v.zoom >= 7 && v.zoom <= 17, `${v.id}: zoom 7-17`);
      assert.ok((v.pitch ?? 0) >= 0 && (v.pitch ?? 0) <= 65, `${v.id}: pitch 0-65`);
      assert.ok(Math.abs(v.bearing ?? 0) <= 60, `${v.id}: bearing -60 to 60`);
    }
    assert.ok(map.views[0].zoom <= 9, "the first view shows the whole chain");
    const kinds = Object.entries(map.kinds ?? {});
    assert.ok(kinds.length >= 5 && kinds.length <= 12, "5 to 12 kinds");
    for (const [k, v] of kinds) {
      assert.ok(v.label && v.label.length <= 30, `kind ${k}: label`);
      assert.match(v.color, COLOR, `kind ${k}: colour #rrggbb`);
    }
  });

  test(`${id}: sites on Qatar's real coastline, the edition's records among them`, () => {
    const sites = map.sites ?? [];
    assert.ok(sites.length >= 35 && sites.length <= 80, `${sites.length} sites (35-80)`);
    const ids = new Set();
    for (const s of sites) {
      assert.match(String(s.id), ID, `site id ${s.id}`);
      assert.ok(!ids.has(s.id), `site ${s.id} is unique`);
      ids.add(s.id);
      assert.ok(s.name && s.name.length <= 70, `${s.id}: name`);
      assert.ok(map.kinds[s.kind], `${s.id}: kind ${s.kind} is in the legend`);
      assert.ok(inBox([s.lon, s.lat]), `${s.id}: in Qatar (${s.lat}, ${s.lon})`);
      assert.ok(["land", "sea"].includes(s.where), `${s.id}: where is land or sea`);
      assert.equal(onLand(s.lat, s.lon), s.where === "land", `${s.id} (${s.name}) is on ${s.where} at ${s.lat}, ${s.lon}`);
      if (s.tab) {
        assert.ok(tabs[s.tab], `${s.id}: tab ${s.tab} is one of ${Object.keys(tabs).join(", ")}`);
        assert.ok(tabs[s.tab].has(s.record ?? s.id), `${s.id}: record ${s.record ?? s.id} is in ${s.tab}`);
      }
      if (s.detail) assert.ok(s.detail.length <= 120, `${s.id}: detail at most 120 characters`);
    }
    const depots = sites.filter((s) => s.depot);
    assert.ok(depots.length >= 2 && depots.length <= 6, `2 to 6 depots (${depots.length})`);
    const onMap = new Set(sites.filter((s) => s.tab).map((s) => `${s.tab}:${s.record ?? s.id}`));
    const alarmed = new Set((model.alarms ?? []).flatMap((a) => a.objects.map((o) => `${a.tab}:${o}`)));
    const shown = [...alarmed].filter((k) => onMap.has(k)).length;
    assert.ok(shown >= 18, `${shown} of the alarms' records are on the map (at least 18)`);
  });

  test(`${id}: routes stay where they belong, things move along them`, () => {
    const routes = map.routes ?? [];
    assert.ok(routes.length >= 8 && routes.length <= 30, `${routes.length} routes (8-30)`);
    const ids = new Set();
    for (const r of routes) {
      assert.match(String(r.id), ID, `route id ${r.id}`);
      assert.ok(!ids.has(r.id), `route ${r.id} is unique`);
      ids.add(r.id);
      assert.ok(r.name && r.kind, `${r.id}: name and kind`);
      assert.ok(["land", "sea", "air"].includes(r.where), `${r.id}: where is land, sea or air`);
      assert.ok(Boolean(r.path) !== Boolean(r.via), `${r.id}: path or via (one of them)`);
      if (r.via) for (const seg of r.via) assert.ok(SEGMENTS.has(String(seg).replace(/^-/, "")), `${r.id}: ${seg} is a QNBN road segment`);
      if (r.path) {
        assert.ok(r.path.length >= 2 && r.path.length <= 60, `${r.id}: 2 to 60 points`);
        for (const p of r.path) assert.ok(Array.isArray(p) && inBox(p), `${r.id}: [lon, lat] in Qatar`);
        const inner = r.path.slice(2, -2);
        if (r.where === "sea") for (const [lon, lat] of inner) assert.ok(!onLand(lat, lon), `${r.id} (${r.name}) crosses land at ${lat}, ${lon}`);
        if (r.where === "land") assert.ok(r.path.filter(([lon, lat]) => onLand(lat, lon)).length >= r.path.length * 0.8, `${r.id} (${r.name}) is mostly on land`);
      }
    }
    const movers = map.movers ?? [];
    assert.ok(movers.length >= 10 && movers.length <= 40, `${movers.length} movers (10-40)`);
    const mids = new Set();
    for (const m of movers) {
      assert.ok(m.id && !mids.has(m.id), `mover ${m.id} is unique`);
      mids.add(m.id);
      assert.ok(ids.has(m.route), `${m.id}: route ${m.route} exists`);
      assert.ok(m.kind && m.label && m.label.length <= 30, `${m.id}: kind and a label of at most 30 characters`);
      assert.ok(m.minutes >= 1 && m.minutes <= 240, `${m.id}: minutes 1-240`);
      assert.ok(m.offset >= 0 && m.offset <= 1, `${m.id}: offset 0-1`);
      if (m.record) assert.ok(tabs[m.tab]?.has(m.record), `${m.id}: record ${m.record} is in ${m.tab}`);
    }
    for (const z of map.zones ?? []) {
      assert.ok(z.id && z.name && COLOR.test(z.color ?? ""), `zone ${z.id}: id, name, colour`);
      assert.ok(z.ring.length >= 4 && z.ring.length <= 40 && z.ring.every(inBox), `zone ${z.id}: 4 to 40 points in Qatar`);
      assert.deepEqual(z.ring[0], z.ring.at(-1), `zone ${z.id}: the ring is closed`);
    }
  });
}
