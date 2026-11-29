// Admin › Brand & look in the audit trail: a branding save, reset or imported kit is recorded with the parts of Admin it
// changed and their fields, so "who changed the theme, and when" has an answer like every other setting.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid" })) process.env[key] ??= value;
const { brandingChanges } = await import("../server/branding.js");

const view = {
  identity: { productName: "QNBN AI Workforce", tagline: "Qatar's fibre backbone" },
  logos: { emblem: "/brand/qnbn-emblem.png", wordmark: "" },
  imagery: { watermark: "" },
  theme: { preset: "telecom", colors: { brand: "#5b2a86" } },
  terms: { customer: "client" },
  footer: { text: "" },
  agents: {},
  homePage: { overview: ["kpis", "cloud"], board: ["arrivals"] },
  updatedAt: "2026-11-27T10:00:00.000Z",
};

test("a branding change is described by Admin's sections and the fields that changed; nothing changed, nothing to record", () => {
  const after = structuredClone(view);
  after.identity.tagline = "Fibre for Qatar";
  after.theme.colors.brand = "#004b87";
  after.logos.wordmark = "/brand-assets/0123456789abcdef0123456789abcdef.png";
  after.imagery.watermark = "/brand-assets/fedcba9876543210fedcba9876543210.webp";
  after.agents.operations = { photo: "/agents/operations.webp" };
  after.homePage.overview = ["cloud", "kpis"];
  after.updatedAt = "2026-11-27T11:00:00.000Z";
  assert.deepEqual(brandingChanges(view, after), ["Brand identity (tagline)", "Logos & imagery (wordmark, watermark)", "Theme & colors (colors)", "Agents' pictures (operations)", "Home page (overview)"]);
  assert.deepEqual(brandingChanges(view, { ...structuredClone(view), updatedAt: "later" }), [], "a save that changes nothing (only its time) is not recorded");
});
