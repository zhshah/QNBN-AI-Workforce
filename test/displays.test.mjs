// What the 3D Digital Twin and Live Operations show (Admin › Displays, server/customize/displays.js): the groups' defaults
// are what the displays showed before anyone set them, and the same as the displays' own fallback
// (src/components/displays/defaults.js); every choice is one of the display's own; a start must be among what is offered;
// and a person's own choice is kept only while it was made from the start an administrator sets. Every file is a
// temporary one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const FILE = path.join(os.tmpdir(), `displays-${process.pid}-settings.json`);
process.env.SETTINGS_FILE = FILE;
process.on("exit", () => fs.rmSync(FILE, { force: true }));

const { settings } = await import("../server/settings.js");
const { MAP_EDITIONS } = await import("../server/customize/displays.js");
const { DISPLAY_DEFAULTS, remembered } = await import("../src/components/displays/defaults.js");
await settings.load();

const ROOT = path.join(import.meta.dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
/** A top-level list in a file, from `const NAME = [` (or `{`) to its closing line. */
function block(file, name, open = "[") {
  const text = read(file);
  const start = text.search(new RegExp(`(export )?const ${name} = \\${open}`));
  assert.ok(start >= 0, `${name} in ${file}`);
  return text.slice(start, text.indexOf(`\n${open === "[" ? "]" : "}"};`, start));
}
const pairs = (text, pattern) => [...text.matchAll(pattern)].map((m) => [m[1], m[2]]);
const tuples = (text) => pairs(text, /^\s*\["([^"]+)", "([^"]+)"/gm);
const objects = (text) => pairs(text, /\{ id: "([^"]+)", label: "([^"]+)"/g);
const inline = (file, name) => JSON.parse(read(file).match(new RegExp(`const ${name} = (\\[[^\\]]*\\]);`))[1]);
const options = (id, key) => settings.group(id).fields.find((f) => f.key === key).options.map((o) => [o.value, o.label]);
const ids = (list) => list.map(([id]) => id);
const GROUPS = { "display.network": ["telecom"], "display.industry-map": MAP_EDITIONS, "display.twin-telecom": ["telecom"], "display.twin-oilgas": ["oilgas"], "display.twin-healthcare": ["healthcare"], "display.twin-banking": ["banking"], "display.twin-hotel": ["hospitality"] };
const EDITION_TWINS = ["oilgas", "healthcare", "banking"];

test("every display has its group in Admin › Displays, read by anyone with a role, applied at once, for its own editions", () => {
  const groups = settings.view().groups.filter((g) => g.area === "Displays");
  assert.deepEqual(groups.map((g) => g.id).sort(), Object.keys(GROUPS).sort());
  for (const g of groups) {
    assert.deepEqual(g.editions, GROUPS[g.id], g.id);
    assert.equal(g.apply, "live", g.id);
    assert.equal(settings.group(g.id).read, "role", g.id);
  }
  // The industry editions with a Live Operations map, and the ones with their own 3D twin, are the console's.
  assert.deepEqual(MAP_EDITIONS, inline("src/components/shell/nav.js", "KIT_EDITIONS"));
  assert.deepEqual(EDITION_TWINS, inline("src/components/shell/nav.js", "TWIN_EDITIONS"));
  for (const id of EDITION_TWINS) assert.ok(fs.existsSync(path.join(ROOT, "src/components/twins", id, "Scene.jsx")), `${id}'s scene`);
});

test("the defaults are what the displays showed before anyone set them, and the displays fall back to the same", () => {
  assert.deepEqual(Object.keys(DISPLAY_DEFAULTS).sort(), Object.keys(GROUPS).sort());
  for (const id of Object.keys(GROUPS)) assert.deepEqual(settings.get(id), DISPLAY_DEFAULTS[id], `${id}: server/customize/displays.js = src/components/displays/defaults.js`);
  for (const [id, values] of Object.entries(DISPLAY_DEFAULTS)) {
    // Everything offered is shown: every layer, view, style, figure, panel, fault and what-if.
    for (const f of settings.group(id).fields.filter((f) => f.type === "tags")) assert.deepEqual(values[f.key], ids(options(id, f.key)), `${id}.${f.key}: everything`);
    for (const f of settings.group(id).fields.filter((f) => f.type === "toggle")) assert.equal(values[f.key], true, `${id}.${f.key}: on`);
  }
  const network = DISPLAY_DEFAULTS["display.network"];
  assert.equal(network.style, "satellite");
  assert.equal(network.startView, "qatar", "all of Qatar, as the map has always opened");
  const map = DISPLAY_DEFAULTS["display.industry-map"];
  assert.deepEqual([map.style, map.startView, map.tourSeconds, map.refreshSeconds], ["satellite", "first", 8.5, 15]);
  const telecom = DISPLAY_DEFAULTS["display.twin-telecom"];
  assert.deepEqual([telecom.lens, telecom.startView, telecom.quality, telecom.idleSpin, telecom.refreshSeconds], ["ops", "district", "high", 0, 4]);
  // The industries' twins: their scene's first lens and view, and the canvas's own attract mode.
  const idle = Number(read("src/components/twins/TwinCanvas.jsx").match(/idleSpinMs = ([\d_]+)/)[1].replace(/_/g, ""));
  for (const edition of EDITION_TWINS) {
    const twin = DISPLAY_DEFAULTS[`display.twin-${edition}`];
    const scene = `src/components/twins/${edition}/Scene.jsx`;
    assert.equal(twin.lens, objects(block(scene, "LENSES"))[0][0], `${edition}: its first lens`);
    assert.equal(twin.startView, objects(block(scene, "VIEWS"))[0][0], `${edition}: its first view`);
    assert.deepEqual([twin.quality, twin.hotspots, twin.idleSpin * 1000, twin.tourSeconds, twin.refreshSeconds], ["high", "all", idle, 9, 4], edition);
  }
  const hotel = DISPLAY_DEFAULTS["display.twin-hotel"];
  assert.deepEqual([hotel.lens, hotel.quality, hotel.idleSpin], ["operations", "high", 0]);
});

test("every choice is one of the display's own: its layers, styles, views, figures, faults, lenses and what-ifs", () => {
  const network = "src/components/network/NetworkTwin.jsx";
  assert.deepEqual(options("display.network", "layers"), tuples(block(network, "LAYER_TOGGLES")));
  assert.deepEqual(options("display.network", "styles"), [...tuples(block(network, "MAP_STYLES")), ["schematic", "Schematic"]]);
  assert.deepEqual(options("display.network", "views"), tuples(block(network, "VIEWS")));
  assert.deepEqual(options("display.network", "faults"), [...block(network, "PRESETS").matchAll(/kind: "(\w+)", target: "([^"]+)",(?: at: [\d.]+,)? label: "([^"]+)"/g)].map((m) => [`${m[1]}:${m[2]}`, m[3]]));
  const kpis = (file) => tuples(read(file).match(/function Kpis\([\s\S]*?\]\.filter/)[0]);
  assert.deepEqual(options("display.network", "kpis"), kpis(network));

  const industry = "src/components/edition/IndustryTwin.jsx";
  assert.deepEqual(options("display.industry-map", "styles"), [...tuples(block(industry, "MAP_STYLES")), ["schematic", "Schematic"]]);
  assert.deepEqual(options("display.industry-map", "kpis"), kpis(industry));
  assert.deepEqual(ids(options("display.industry-map", "layers")).filter((id) => id !== "models"), [...block(industry, "LAYER_PARTS", "{").matchAll(/^ {2}(\w+): \[/gm)].map((m) => m[1]), "every layer the map can leave out (and its 3D models)");

  assert.deepEqual(options("display.twin-telecom", "lenses"), objects(block("src/components/btwin/BusinessTwin.jsx", "LENSES")));
  const scenarios = read("server/business-twin.js").match(/ {2}scenarios\(\) \{[\s\S]*?\n {2}\}/)[0];
  assert.deepEqual(ids(options("display.twin-telecom", "whatIfs")), ids(pairs(scenarios, /\{ id: "(\w+)", title: "([^"]+)"/g)), "the what-ifs the twin rehearses (server/business-twin.js)");

  for (const edition of EDITION_TWINS) {
    const scene = `src/components/twins/${edition}/Scene.jsx`;
    assert.deepEqual(options(`display.twin-${edition}`, "lenses"), objects(block(scene, "LENSES")), `${edition}'s lenses`);
    assert.deepEqual(options(`display.twin-${edition}`, "views"), objects(block(scene, "VIEWS")), `${edition}'s views`);
    assert.deepEqual(options(`display.twin-${edition}`, "startView"), objects(block(scene, "VIEWS")));
  }

  assert.deepEqual(options("display.twin-hotel", "lenses"), objects(block("src/components/twin/facilityModel.js", "LENSES")));
  assert.deepEqual(ids(options("display.twin-hotel", "lists")), inline("src/components/twin/Twin.jsx", "LIST_TABS"));
});

test("a start must be among what is offered, and with the layer switches off every layer people may see starts on", async () => {
  const refuse = async (id, values, pattern) => {
    const error = await settings.save(id, values).then(() => null, (e) => e);
    assert.ok(error, `refused: ${id} ${JSON.stringify(values)}`);
    assert.equal(error.status, 400);
    assert.match(error.message, pattern);
  };
  await refuse("display.network", { layers: ["coverage"], layersOn: ["coverage", "cells"] }, /Layers on when the page opens: 5G sites is not among the layers people may see/);
  await refuse("display.network", { styles: ["satellite", "schematic"], style: "night" }, /Map style when the page opens: Night is not among the map styles offered/);
  await refuse("display.network", { layers: ["coverage", "city"], layersOn: ["coverage"], layerSwitches: false }, /With the layer switches off, 3D city could never be seen/);
  await refuse("display.network", { layers: ["coverage", "sea"] }, /Layers people may see: sea not among the choices/);
  await refuse("display.industry-map", { styles: ["satellite"], style: "night" }, /Map style when the page opens: Night is not among the map styles offered/);
  await refuse("display.industry-map", { refreshSeconds: 2 }, /Live refresh every: at least 5 s/);
  await refuse("display.twin-telecom", { lenses: ["ops", "plant"], lens: "xray" }, /Lens when the page opens: Network X-ray is not among the lenses offered/);
  await refuse("display.twin-banking", { lenses: ["operations"], lens: "cash" }, /Lens when the page opens: Cash is not among the lenses offered/);
  await refuse("display.twin-hotel", { lists: [] }, /Live list tabs: choose at least one, or leave the live lists out of the panels/);
  for (const id of Object.keys(GROUPS)) assert.deepEqual(settings.get(id), DISPLAY_DEFAULTS[id], `${id}: nothing of a refused save is kept`);

  // A schematic-only wallboard: one layer, always on, no switches, no simulations; then back to the defaults.
  const { group, changes } = await settings.save("display.network", { layers: ["coverage"], layersOn: ["coverage"], layerSwitches: false, styles: ["schematic"], style: "schematic", faults: [], panels: ["impact"] }, { name: "Admin" });
  assert.deepEqual(group.changed.sort(), ["faults", "layerSwitches", "layers", "layersOn", "panels", "style", "styles"]);
  assert.ok(changes.includes("People may switch the layers: on → off"), changes.join(" | "));
  assert.deepEqual(settings.get("display.network").faults, []);
  await settings.save("display.twin-hotel", { lists: [], panels: ["kpis", "card"] });
  await settings.reset("display.network");
  await settings.reset("display.twin-hotel");
  assert.deepEqual(settings.get("display.network"), DISPLAY_DEFAULTS["display.network"]);
});

test("a person's own choice is kept while it was made from the start an administrator sets", () => {
  const style = { start: "satellite", code: "satellite" };
  assert.equal(remembered({ ...style, stored: "night", from: null }), "night", "chosen before starts were recorded: kept while the start is the code's own");
  assert.equal(remembered({ ...style, stored: null, from: null }), "satellite", "nothing chosen: the start");
  assert.equal(remembered({ stored: "night", from: null, start: "road", code: "satellite" }), "road", "the administrator moved the start: everyone begins there");
  assert.equal(remembered({ stored: "night", from: JSON.stringify("road"), start: "road", code: "satellite" }), "night", "chosen from the new start: kept");
  assert.equal(remembered({ ...style, stored: "night", from: null, valid: (s) => s !== "night" }), "satellite", "no longer offered: the start");
  const on = { coverage: true, cells: true, city: true, closures: true };
  assert.deepEqual(remembered({ start: on, code: on, stored: '{"city":false}', from: null, read: (raw) => ({ ...on, ...JSON.parse(raw) }) }), { ...on, city: false });
});
