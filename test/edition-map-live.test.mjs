// Live Operations on an edition's map (server/edition-map.js): a site takes the colour of the live alarm on its record;
// when the alarm's agent sends someone, a responder leaves the nearest depot, arrives while the work goes on and drives
// back once the alarm cleared, and the site shows green for a while. Road routes follow QNBN's segments. First a synthetic
// map on the banking edition, then every edition's own map (server/editions/map/<id>.js) over a whole day.
// Nothing here reaches Azure.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { BUILT_IN_PACKS } = await import("../server/industry-packs.js");
const { EDITION_MAPS } = await import("../server/editions/index.js");
const { modelOf } = await import("../server/edition-kit.js");
const { liveOf } = await import("../server/edition-live.js");
const { mapEditions, mapOf, sendsSomeone } = await import("../server/edition-map.js");
const { NETWORK } = await import("../server/network-twin.js");

const MIN = 60_000;
const DAY = Date.parse("2026-11-09T00:00:00+03:00");
const banking = BUILT_IN_PACKS.banking;
const m = modelOf(banking);
const atms = m.records.find((t) => t.id === "atms").rows;
const [seg1, seg2] = NETWORK.segments;
const swap = (points) => points.map(([lat, lon]) => [lon, lat]);

const SYNTHETIC = {
  views: [{ id: "qatar", label: "Qatar", center: [51.2, 25.3], zoom: 8, pitch: 40, bearing: -10 }],
  kinds: { atm: { label: "ATM", color: "#2ee6ff" }, depot: { label: "Engineer depot", color: "#ffd166", beam: true } },
  sites: [
    ...atms.map((r, i) => ({ id: r.id, name: r.name ?? r.id, kind: "atm", lat: 25.25 + (i % 7) * 0.012, lon: 51.42 + Math.floor(i / 7) * 0.015, where: "land", tab: "atms" })),
    { id: "DEP-IA", name: "Industrial Area depot", kind: "depot", lat: 25.2, lon: 51.43, where: "land", depot: true },
    { id: "DEP-LUS", name: "Lusail depot", kind: "depot", lat: 25.42, lon: 51.5, where: "land", depot: true },
  ],
  routes: [
    { id: "R-ROAD", name: "Two segments", kind: "road", where: "land", via: [seg1.id, seg2.id] },
    { id: "R-BACK", name: "One backwards", kind: "road", where: "land", via: [`-${seg1.id}`] },
    { id: "R-RUN", name: "Cash run", kind: "cash run", where: "land", flow: true, path: [[51.5, 25.3], [51.52, 25.31], [51.53, 25.33]] },
  ],
  movers: [
    { id: "VAN-1", label: "Cash van 1", kind: "cash-van", route: "R-RUN", minutes: 30, offset: 0.2, back: true },
    { id: "VAN-X", label: "Lost van", kind: "van", route: "NO-SUCH-ROUTE", minutes: 30, offset: 0 },
  ],
  zones: [],
};

/** Runs `fn` with the synthetic map in place of the banking edition's own (put back afterwards). */
function withSynthetic(fn) {
  const own = EDITION_MAPS.banking;
  EDITION_MAPS.banking = SYNTHETIC;
  try {
    return fn();
  } finally {
    EDITION_MAPS.banking = own;
  }
}

test("edition map: the map as drawn (road routes from QNBN's segments, the moving part on its own)", () =>
  withSynthetic(() => {
    const map = mapOf(banking, { now: DAY + 10 * 60 * MIN });
    assert.equal(map.id, "banking");
    assert.equal(map.kinds.atm.count, atms.length);
    assert.equal(map.sites.length, atms.length + 2);
    const road = map.routes.find((r) => r.id === "R-ROAD");
    assert.deepEqual(road.path.slice(0, seg1.points.length), swap(seg1.points), "the first segment, as [lon, lat]");
    assert.ok(road.path.length >= seg1.points.length + seg2.points.length - 1, "then the second");
    assert.deepEqual(map.routes.find((r) => r.id === "R-BACK").path, swap(seg1.points).reverse(), "a '-' runs a segment backwards");
    assert.deepEqual(map.movers.map((x) => x.id), ["VAN-1"], "a mover on a route that does not exist is left out");
    assert.equal(map.sites.find((s) => s.id === atms[0].id).record, atms[0].id, "a site that is a record keeps its id as the record");
    const live = mapOf(banking, { now: DAY + 10 * 60 * MIN, live: true });
    for (const key of ["sites", "routes", "views", "kinds", "movers", "zones"]) assert.equal(live[key], undefined, `the moving part leaves out ${key}`);
    assert.deepEqual(Object.keys(live.status).sort(), Object.keys(map.status).sort());
    assert.ok(live.counts.raisedToday > 0);
  }));

test("edition map: an alarm turns its site red, a responder goes, then the site is green and the van drives back", () =>
  withSynthetic(() => {
    const endOfDay = DAY + 24 * 60 * MIN - MIN;
    const day = liveOf(banking, m, endOfDay).today;
    const onAtm = day.filter((a) => a.tab === "atms" && ["critical", "major", "minor"].includes(a.severity) && sendsSomeone(m.alarms.find((t) => t.key === a.key)));
    assert.ok(onAtm.length >= 3, `alarms on ATMs that send someone (${onAtm.length})`);
    // One with its ATM quiet around it, cleared well before midnight.
    const alone = onAtm.find((a) => {
      const t0 = Date.parse(a.openedAt);
      const clear = Date.parse(a.clearedAt ?? a.expectedClearAt);
      return clear < endOfDay - 60 * MIN && !day.some((b) => b.id !== a.id && b.object === a.object && Date.parse(b.openedAt) < clear + 45 * MIN && Date.parse(b.clearedAt ?? b.expectedClearAt) > t0 - 60 * MIN);
    });
    assert.ok(alone, "an alarm alone on its ATM");
    const t0 = Date.parse(alone.openedAt);
    const clear = Date.parse(alone.clearedAt);

    const first = mapOf(banking, { now: t0 + MIN, live: true });
    assert.deepEqual({ state: first.status[alone.object].state, severity: first.status[alone.object].severity, alarmId: first.status[alone.object].alarmId }, { state: "alarm", severity: alone.severity, alarmId: alone.id });
    const trip = first.trips.find((x) => x.alarmId === alone.id);
    assert.ok(trip, "a responder is on it");
    assert.equal(trip.state, "preparing");
    assert.equal(trip.vehicle, "van");
    assert.equal(trip.site, alone.object);
    const near = (d) => Math.hypot(d.lat - 25.25, d.lon - 51.42);
    const site = SYNTHETIC.sites.find((s) => s.id === alone.object);
    const closest = SYNTHETIC.sites.filter((s) => s.depot).sort((a, b) => Math.hypot(a.lat - site.lat, a.lon - site.lon) - Math.hypot(b.lat - site.lat, b.lon - site.lon))[0];
    assert.equal(trip.depot, closest.id, "from the nearest depot");
    const r5 = ([a, b]) => [Math.round(a * 1e5) / 1e5, Math.round(b * 1e5) / 1e5];
    assert.deepEqual(trip.path[0], r5([closest.lon, closest.lat]));
    assert.deepEqual(trip.path.at(-1), r5([site.lon, site.lat]));
    assert.ok(near(site) >= 0);
    const departAt = Date.parse(trip.departAt);
    const arriveAt = Date.parse(trip.arriveAt);
    assert.ok(departAt > t0 && arriveAt > departAt && arriveAt < clear, "it leaves after the alarm and arrives before the repair is done");
    assert.equal(mapOf(banking, { now: departAt + 30_000, live: true }).trips.find((x) => x.alarmId === alone.id).state, "en_route");
    assert.equal(mapOf(banking, { now: arriveAt + 30_000, live: true }).trips.find((x) => x.alarmId === alone.id).state, "on_site");
    const alarm = mapOf(banking, { now: t0 + MIN, live: true }).alarms.find((a) => a.id === alone.id);
    assert.equal(alarm.site, alone.object, "the panel's alarm points at its site");

    const after = mapOf(banking, { now: clear + MIN, live: true });
    assert.equal(after.status[alone.object].state, "restored", "green once it cleared");
    const back = after.trips.find((x) => x.alarmId === alone.id);
    assert.equal(back.state, "returning");
    assert.deepEqual(back.path, trip.path, "back the way it came");
    const later = mapOf(banking, { now: clear + 50 * MIN, live: true });
    assert.equal(later.status[alone.object], undefined, "and back to normal");
    assert.equal(later.trips.find((x) => x.alarmId === alone.id), undefined);
  }));

test("edition map: an edition without a map, or without the kit, has none", () => {
  const own = EDITION_MAPS.banking;
  EDITION_MAPS.banking = null;
  try {
    assert.equal(mapOf(banking), null);
  } finally {
    EDITION_MAPS.banking = own;
  }
  assert.equal(mapOf({ id: "telecom", name: "Telecommunications" }), null);
  assert.equal(mapOf({ id: "hospitality", name: "Hospitality" }), null);
});

// Every edition's own map: drawn, and its live operation on it through the day.
const ids = Object.keys(EDITION_MAPS).filter((id) => EDITION_MAPS[id] && BUILT_IN_PACKS[id]);
for (const id of ids) {
  test(`${id}: the live map through a day`, (t) => {
    const pack = BUILT_IN_PACKS[id];
    const map = mapOf(pack, { now: DAY + 9 * 60 * MIN });
    assert.ok(map, "it has a map");
    for (const r of map.routes) assert.ok(r.path.length >= 2, `${r.id}: a path`);
    assert.equal(map.routes.length, EDITION_MAPS[id].routes.length, "every route resolves");
    assert.equal(map.movers.length, EDITION_MAPS[id].movers.length, "every mover is on a route");
    const seen = new Set();
    const onMap = new Set();
    const trips = new Set();
    for (let at = DAY; at < DAY + 24 * 60 * MIN; at += 10 * MIN) {
      const live = mapOf(pack, { now: at, live: true });
      for (const a of live.alarms) {
        seen.add(a.id);
        if (a.site || a.mover) onMap.add(a.id);
      }
      for (const x of live.trips) trips.add(x.alarmId);
    }
    const share = onMap.size / Math.max(1, seen.size);
    t.diagnostic(`${onMap.size} of ${seen.size} alarms on the map (${Math.round(share * 100)}%), ${trips.size} responders sent`);
    assert.ok(share >= 0.3, `at least 30% of the day's alarms happen somewhere on the map (${Math.round(share * 100)}%)`);
    assert.ok(trips.size >= 3, `responders go out during the day (${trips.size})`);
  });
}

test("edition map: the editions with a map, for the tour", () => {
  const list = mapEditions((id) => BUILT_IN_PACKS[id] ?? null);
  assert.deepEqual(list.map((e) => e.id).sort(), [...ids].sort());
  for (const e of list) assert.ok(e.name && e.organisation && e.views >= 3, `${e.id}: name, organisation and views`);
});
