// The agents' one-off writes to Dynamics 365 that it did not answer for (a task or note on an account, a vendor's work
// order and its progress): kept here, oldest first, in data/d365-outbox.json (a restart keeps them), and written as soon
// as Dynamics 365 answers again (server/d365-health.js says when). The agent goes on at once: its step says the record
// waits to sync. Each kind of write is made by the module that owns it (handle()); a write Dynamics 365 refuses three
// times is dropped with one line in the log.
import path from "node:path";
import { auditLog } from "./audit-log.js";
import { dynamicsHealth, offline } from "./d365-health.js";
import { readJson, writeQueue } from "./store.js";

const FILE = process.env.D365_OUTBOX_FILE || path.join(import.meta.dirname, "..", "data", "d365-outbox.json");
const MAX = 500;
const REFUSALS = 3;

/** A change that waits, is written later or is dropped, in the audit log (what it is, never what it holds). */
const audit = (item, action, outcome, detail) => auditLog.record({ category: "integration", action, outcome, severity: outcome === "failure" ? "medium" : undefined, actor: { kind: "system", name: "Dynamics 365 outbox" }, target: item.label, detail, source: "d365-outbox", data: { outboxId: item.id, kind: item.kind, tries: item.tries } });

class Outbox {
  #items = [];
  #handlers = new Map();
  #loaded = null;
  #flushing = null;
  #seq = 0;
  #write = writeQueue(FILE, "dynamics");

  constructor() {
    dynamicsHealth.track("outbox", () => this.#items.length);
    dynamicsHealth.on("up", () => this.flush().catch((error) => console.error("[dynamics] outbox:", error.message)));
    this.load().catch(() => {});
  }

  /** What waited before a restart. */
  load() {
    this.#loaded ??= readJson(FILE).then((data) => {
      if (Array.isArray(data?.items)) this.#items = [...data.items, ...this.#items].slice(-MAX);
    });
    return this.#loaded;
  }

  /** How a kind of write is made: `write(item)` resolves when Dynamics 365 has it. */
  handle(kind, write) {
    this.#handlers.set(kind, write);
  }

  /** Keeps a write until Dynamics 365 answers: `label` says what it is in the log and on the screens. */
  hold(kind, label, payload) {
    const item = { id: `D365-${Date.now().toString(36)}-${(++this.#seq).toString(36)}`, kind, label, at: new Date().toISOString(), tries: 0, ...payload };
    this.#items.push(item);
    if (this.#items.length > MAX) this.#items.splice(0, this.#items.length - MAX);
    this.#save();
    audit(item, "Kept a change for Dynamics 365 until it answers", "info", "Dynamics 365 does not answer: it is written as soon as it does");
    return item;
  }

  get size() {
    return this.#items.length;
  }

  /** The writes waiting, oldest first (what they are and since when). */
  list() {
    return this.#items.map(({ id, kind, label, at, tries, error = null }) => ({ id, kind, label, at, tries, error }));
  }

  /** Writes what waits, oldest first; stops at the first one Dynamics 365 does not answer for (it is still away). */
  flush() {
    this.#flushing ??= (async () => {
      await this.load();
      let written = 0;
      for (const item of [...this.#items]) {
        const write = this.#handlers.get(item.kind);
        if (!write) continue;
        try {
          await write(item);
          written += 1;
          this.#drop(item);
          audit(item, "Wrote a change that waited to Dynamics 365", "success", `it waited since ${item.at.slice(0, 16).replace("T", " ")} UTC`);
        } catch (error) {
          if (offline(error)) break;
          item.tries += 1;
          item.error = String(error?.message ?? error).slice(0, 200);
          if (item.tries >= REFUSALS) {
            console.warn(`[dynamics] ${item.label}: refused ${item.tries} times, not written (${item.error})`);
            this.#drop(item);
            audit(item, `Dropped a change Dynamics 365 refused ${item.tries} times`, "failure", item.error);
          }
        }
      }
      this.#save();
      if (written) console.log(`[dynamics] ${written} change${written === 1 ? "" : "s"} that waited written to Dynamics 365${this.#items.length ? ` · ${this.#items.length} still waiting` : ""}`);
      return written;
    })().finally(() => (this.#flushing = null));
    return this.#flushing;
  }

  #drop(item) {
    this.#items = this.#items.filter((x) => x !== item);
  }

  #save() {
    this.#write(JSON.stringify({ version: 1, items: this.#items }, null, 2)).catch(() => {});
  }

  /** Empty (tests). */
  clear() {
    this.#items = [];
    this.#save();
  }
}

export const outbox = new Outbox();
