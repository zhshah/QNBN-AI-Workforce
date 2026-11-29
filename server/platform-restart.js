import { config } from "./config.js";
import { liveCalls } from "./live-calls.js";
import { settle } from "./store.js";

/**
 * Restarting the hosted app to apply saved settings its services build on as they start (Admin: "Applies when the app
 * restarts"): it finishes its writes and exits, and Container Apps starts it again within a minute (every console
 * reconnects by itself). A phone call or an avatar conversation in progress would be cut off, so the restart waits until
 * none is in progress, and can be called off while it waits. A copy on a laptop is restarted by whoever runs it
 * (PLATFORM_RESTART=on lets it restart itself, under a process manager).
 */
const POLL_MS = 5000;
const DELAY_MS = 1500;
const bad = (message, status) => Object.assign(new Error(message), { status });
const plural = (n) => (n === 1 ? "the call in progress has" : `the ${n} calls in progress have`);

class AppRestart {
  #count = null;
  #state = null;
  #timer = null;
  #listeners = new Set();
  // Replaced by the tests.
  exit = (code) => process.exit(code);
  hosted = () => config.hosted || process.env.PLATFORM_RESTART?.trim().toLowerCase() === "on";
  pollMs = POLL_MS;
  delayMs = DELAY_MS;

  /** server/index.js hands in its count of the phone calls and avatar conversations in progress (not practice calls). */
  countCallsWith(count) {
    this.#count = count;
  }

  /** The calls a restart would cut off now (without index.js's count: the phone calls only). */
  calls() {
    return this.#count ? this.#count() : liveCalls.list().filter((c) => c.transport !== "simulated").length;
  }

  /** Runs `listener(view)` when a restart is asked for, waits, starts or is called off. */
  onChange(listener) {
    this.#listeners.add(listener);
  }

  view() {
    const s = this.#state;
    return { automatic: this.hosted(), requested: Boolean(s), ...(s ? { requestedAt: s.requestedAt, by: s.by, waiting: !s.at, calls: this.calls(), at: s.at } : {}) };
  }

  /** Restarts now, or as soon as no call is in progress. `by` is who asked; `what` what it applies (for the log). */
  request({ by = null, what = "the settings saved in Admin" } = {}) {
    if (!this.hosted()) return { restarting: false, ...this.view(), message: "Saved. Restart the app on this computer to apply it." };
    if (this.#state) return { restarting: true, ...this.view(), message: this.#state.at ? "The app is already restarting." : `The app already restarts as soon as ${plural(this.calls())} ended.` };
    this.#state = { requestedAt: new Date().toISOString(), by, what, at: null };
    this.#tick();
    const calls = this.calls();
    return { restarting: true, ...this.view(), message: calls ? `The app restarts as soon as ${plural(calls)} ended: restarting now would cut ${calls === 1 ? "it" : "them"} off.` : "The app restarts now: every console reconnects by itself in about a minute." };
  }

  /** Calls off a restart that is still waiting for calls to end. */
  cancel() {
    if (!this.#state) throw bad("No restart is waiting", 409);
    if (this.#state.at) throw bad("The app is restarting already", 409);
    clearTimeout(this.#timer);
    this.#state = null;
    this.#emit();
    return { restarting: false, ...this.view(), message: "Called off: the saved settings apply at the next restart." };
  }

  #emit() {
    const view = this.view();
    for (const listener of this.#listeners) listener(view);
  }

  #tick() {
    clearTimeout(this.#timer);
    if (this.calls()) {
      this.#timer = setTimeout(() => this.#tick(), this.pollMs);
      this.#timer.unref?.();
      this.#emit();
      return;
    }
    this.#state.at = new Date(Date.now() + this.delayMs).toISOString();
    this.#emit();
    this.#timer = setTimeout(async () => {
      // A call that started in the meantime is not cut off either.
      if (this.calls()) {
        this.#state.at = null;
        return this.#tick();
      }
      console.log(`[platform] restarting to apply ${this.#state.what}${this.#state.by ? ` (asked by ${this.#state.by})` : ""}`);
      await settle().catch(() => {});
      this.exit(0);
    }, this.delayMs);
    this.#timer.unref?.();
  }
}

export const appRestart = new AppRestart();
