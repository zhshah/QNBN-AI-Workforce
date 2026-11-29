import { EventEmitter } from "node:events";
import path from "node:path";
import { readJson, writeQueue } from "./store.js";

/**
 * The platform's switches a Global Administrator sets in the app (Admin › Platform), so going live needs no code change.
 * Demo tools: what only a demonstration needs: the booth (its QR code, visitor form and stories), simulated network
 * faults, the autopilot's simulated day of signals and the demo guide. A real deployment turns them off; they start on
 * unless DEMO_TOOLS=off. There is no "reset the demo": a production system never wipes its records.
 */

// PLATFORM_FILE: a different file for the switches (the tests use a temporary one).
const FILE = process.env.PLATFORM_FILE || path.join(import.meta.dirname, "..", "data", "platform.json");
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

class PlatformSettings extends EventEmitter {
  #stored = { demoTools: null, updatedAt: null, updatedBy: null };
  #write = writeQueue(FILE, "platform");

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) this.#stored = { demoTools: typeof data.demoTools === "boolean" ? data.demoTools : null, updatedAt: data.updatedAt ?? null, updatedBy: data.updatedBy ?? null };
  }

  /** The deployment's default for the demo tools (DEMO_TOOLS=off for a customer's own deployment). */
  #demoDefault() {
    return String(process.env.DEMO_TOOLS ?? "").trim().toLowerCase() !== "off";
  }

  /** Whether the demo tools are on: the saved switch, else the deployment's default. */
  demoTools() {
    return this.#stored.demoTools ?? this.#demoDefault();
  }

  view() {
    return { demoTools: this.demoTools(), demoToolsSource: this.#stored.demoTools === null ? "deployment" : "admin", demoToolsDefault: this.#demoDefault(), updatedAt: this.#stored.updatedAt, updatedBy: this.#stored.updatedBy };
  }

  /** Saves the switches ({ demoTools: boolean }); returns the view and what changed. */
  async save(input, identity) {
    if (typeof input?.demoTools !== "boolean") throw bad("demoTools must be true or false");
    const before = this.demoTools();
    this.#stored = { demoTools: input.demoTools, updatedAt: new Date().toISOString(), updatedBy: identity?.name ?? null };
    await this.#write(JSON.stringify({ version: 1, ...this.#stored }, null, 1));
    const changed = before !== this.demoTools();
    if (changed) this.emit("change", this.view());
    return { view: this.view(), changed };
  }
}

export const platformSettings = new PlatformSettings();

/** Changing requests that are demo tools: refused while they are off (server/index.js). */
export const DEMO_ROUTES = [
  /^\/api\/booth\//,
  /^\/api\/network\/(simulate|reset)$/,
  /^\/api\/checkin\/face\/reset$/,
  // Test emails into the agents' inbox (a copy that is not hosted, or INBOX_TEST=on): never while the demo tools are off.
  /^\/api\/inbox\/test$/,
];
