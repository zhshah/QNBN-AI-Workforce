import { EventEmitter } from "node:events";
import path from "node:path";
import { communications, onCommunications } from "./config.js";
import { readJson, writeQueue } from "./store.js";

const FILE = path.join(import.meta.dirname, "..", "data", "calls.json");
const delayOf = () => communications.voice.value("callDelaySec");

/**
 * How the agents' mission calls are placed, the same for every console: who answers ("ai" = AI stand-ins rehearse the
 * call, "phone" = the contact's real phone rings; a contact can be fixed to one of them), and whether this app places
 * queued calls by itself, `delaySec` after they are ready (so the consoles can show what comes next). The pause is a
 * Global Administrator's (Admin › Communications › Voice calls); every console and the dialer follow a change at once.
 */
class CallSettings extends EventEmitter {
  #state = { mode: "ai", auto: true };
  #delaySec = delayOf();
  #write = writeQueue(FILE, "calls");

  constructor() {
    super();
    onCommunications(({ channel }) => {
      if (channel !== "voice" || delayOf() === this.#delaySec) return;
      this.#delaySec = delayOf();
      this.emit("change", this.view());
    });
  }

  async load() {
    Object.assign(this.#state, (await readJson(FILE)) ?? {});
    // Saved before the pause was an administrator's setting.
    delete this.#state.delaySec;
  }

  view() {
    return { ...this.#state, delaySec: delayOf() };
  }

  async update({ mode, auto }) {
    if (["ai", "phone"].includes(mode)) this.#state.mode = mode;
    if (typeof auto === "boolean") this.#state.auto = auto;
    await this.#write(JSON.stringify(this.#state));
    this.emit("change", this.view());
    return this.view();
  }
}

export const callSettings = new CallSettings();
