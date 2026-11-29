// The About page and the Documentation describe the product as it is: the solution guide follows the edition running
// (QNBN's own guide in the Telecommunications edition, the hotel's presenter guide elsewhere, both with the shared
// "Set up in the app" sections), it explains every page that edition's rail shows, and every "Open …" button and link
// in the guide and the manual reaches a real page, Admin area, Integration Hub page or manual topic.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const { guideFor } = await import("../src/components/about/guides.js");
const { NAV_GROUPS, VIEWS, VIEW_ALIASES, HUB_TABS, FORESIGHT_TABS, HUMANLOOP_TABS, viewAllowed } = await import("../src/components/shell/nav.js");
const { SECTIONS } = await import("../src/components/docs/content.js");

// Admin's sections and settings areas, as Admin.jsx lists them (SECTIONS ids; AREA_META areas open as "area:<slug>").
const adminSource = fs.readFileSync(path.join(ROOT, "src", "components", "admin", "Admin.jsx"), "utf8");
const ADMIN_SECTIONS = new Set([
  ...[...adminSource.matchAll(/^\s+\{ id: "([a-z]+)", group: "/gm)].map((m) => m[1]),
  ...[...adminSource.matchAll(/^\s{2}"?([A-Z][A-Za-z &-]+?)"?: \{ group: "/gm)].map((m) => `area:${m[1].toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`),
]);
const PAGES_WITH_SECTIONS = { admin: ADMIN_SECTIONS, integrations: new Set(HUB_TABS.map((t) => t.id)), foresight: new Set(FORESIGHT_TABS.map((t) => t.id)), humanloop: new Set(HUMANLOOP_TABS.map((t) => t.id)), docs: new Set(SECTIONS.map((s) => s.id)) };

/** Why a [view, section] link would not open what it says ("" when it does); a former view opens where it lives now. */
function broken(view, section) {
  if (VIEW_ALIASES[view]) [view, section] = [VIEW_ALIASES[view][0], section ?? VIEW_ALIASES[view][1]];
  if (!VIEWS[view]) return `no page "${view}"`;
  const known = PAGES_WITH_SECTIONS[view];
  if (section && known && !known.has(String(section).split(":")[0] === "area" ? section : String(section).split(":")[0])) return `no ${view} section "${section}"`;
  return "";
}

const config = (edition) => ({
  hotelName: edition ? "Qatar National Broadband Network" : "Al Thuraya Grand Hotel & Resorts",
  hotelBrand: edition ? "QNBN" : "Al Thuraya",
  productName: edition ? "QNBN AI Workforce" : "Al Thuraya AI Workforce",
  industry: edition ? { id: edition, name: "Telecommunications" } : { id: "hospitality", name: "Hospitality" },
  timeZone: "Asia/Qatar",
  playbooks: { airport_transfer: { label: "Luxury airport transfer" } },
  transport: { vendorName: "Pearl Luxury Limousines" },
  finance: { managerName: "Noura Al-Hajri", approvalThreshold: 500 },
  email: { demoInbox: "demo@example.com", mailbox: null, sender: "concierge@example.com", limitPerMinute: 30, limitPerHour: 100 },
  models: { voice: "gpt-realtime-1.5", transcribe: "gpt-4o-transcribe", notes: "gpt-5.6-luna", embeddings: "text-embedding-3-small" },
  avatar: { character: "lisa", style: "casual-sitting" },
  searchIndex: "concierge-index",
  callerId: null,
  dynamics: { enabled: true },
  user: { signedIn: true },
});
const QNBN_AGENTS = [
  ["concierge", "Layla", "Service Desk Agent"],
  ["frontoffice", "Reem", "Service Delivery Agent"],
  ["transport", "Karim", "Field Dispatch Agent"],
  ["operations", "Yousef", "NOC Incident Agent"],
  ["finance", "Amira", "SLA & Regulatory Agent"],
  ["hr", "Hana", "Workforce & On-call Agent"],
  ["it", "Sam", "Cyber & OSS Agent"],
  ["x_aya", "Aya", "Network Twin & AIOps Agent"],
  ["x_basel", "Basel", "Permits & Third-Party Damage Agent"],
  ["x_lina", "Lina", "Wholesale & Events Sales Agent"],
  ["x_rania", "Rania", "Major Incident Communications Agent"],
  ["x_ziad", "Ziad", "Supply Chain & Partner Agent"],
];
const team = (agents) => ({ agents: agents.map(([key, name, title]) => ({ key, name, title, department: "" })), contacts: [], staff: [] });
const qnbn = guideFor(config("telecom"), team(QNBN_AGENTS));
const hotel = guideFor(config(null), team(QNBN_AGENTS.slice(0, 7).map(([key], i) => [key, ["Layla", "Reem", "Karim", "Yousef", "Amira", "Hana", "Sam"][i], "Agent"])));

test("the Telecommunications edition has QNBN's own guide: every page its rail shows, in its own words, then Set up in the app", () => {
  assert.equal(qnbn.telecom, true);
  assert.ok(qnbn.sections.every((s) => s.raw), "the screen's vocabulary leaves QNBN's guide as written");
  const covered = new Set(qnbn.sections.map((s) => s.tab?.[0]).filter(Boolean));
  const rail = NAV_GROUPS.flatMap((g) => g.views).filter((v) => v !== "about" && viewAllowed(v, () => true, "telecom"));
  assert.deepEqual(rail.filter((v) => !covered.has(v)), [], "a section with an Open button for every page");
  assert.equal(qnbn.groups.at(0).id, "start");
  assert.ok(qnbn.groups.some((g) => g.id === "setup") && qnbn.sections.some((s) => s.id === "p-admin"));
  assert.ok(!qnbn.sections.some((s) => s.render === "storyline" || s.render === "missions"), "no hotel storyline or hotel missions");
  assert.match(qnbn.intro, /\S/);
  // Agents are named live: a rename in Admin › Agents shows in the guide.
  const renamed = guideFor(config("telecom"), team(QNBN_AGENTS.map(([k, name, t]) => [k, k === "operations" ? "Omar" : name, t])));
  assert.ok(JSON.stringify(renamed.sections.map(({ icon, ...s }) => s)).includes("Omar"));
});

test("the hotel keeps its presenter guide, with the shared set-up sections and the pages it didn't explain", () => {
  assert.equal(hotel.telecom, false);
  assert.deepEqual(hotel.groups.map((g) => g.id), ["start", "tabs", "setup", "how", "run", "why"]);
  for (const id of ["storyline", "missions", "tab-agentic", "p-admin", "p-access"]) assert.ok(hotel.sections.some((s) => s.id === id), id);
  assert.ok(hotel.sections.filter((s) => s.group === "setup").every((s) => s.raw) && !hotel.sections.find((s) => s.id === "storyline").raw);
});

test("every section is unique and every Open button and link in the guide reaches what it names", () => {
  for (const guide of [qnbn, hotel]) {
    const ids = guide.sections.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, "unique section ids");
    for (const s of guide.sections) {
      assert.ok(s.icon && s.title && s.lead, `${s.id}: an icon, a title and a lead`);
      if (s.tab) assert.equal(broken(s.tab[0], s.tab[2]), "", `${s.id}: Open ${s.tab[1]}`);
      for (const [view, section, label] of s.go ?? []) assert.equal(broken(view, section), "", `${s.id}: ${label}`);
      if (s.render === "table") assert.ok(s.table.rows.every((r) => r.length === s.table.cols.length), `${s.id}: table rows`);
    }
    for (const [, id] of guide.links) assert.ok(ids.includes(id), `hero link to ${id}`);
  }
});

test("the manual's topics are unique and its Open buttons and links reach real pages and topics", () => {
  const ids = SECTIONS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, "unique topic ids");
  assert.ok(ids.includes("adm-overview"), "the administrator's guide");
  for (const s of SECTIONS) {
    if (s.open) assert.equal(broken(s.open[0], s.open[1]), "", `${s.id}: Open ${s.open[2]}`);
    for (const b of s.blocks) if (b.t === "go") for (const g of b.items) assert.equal(broken(g.view, g.section), "", `${s.id}: ${g.label}`);
  }
});
