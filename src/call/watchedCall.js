import { levelMeter } from "./media.js";
import { accessHeaders } from "../components/access/accessStore.js";

const TRACKS = ["agent", "other"];
const RETRY_MS = 2000;

/**
 * A call the app runs (the container app places, answers and records every call), followed in this console: what
 * happened so far, then the transcript, actions and both voices live. Closing the console changes nothing for the call;
 * ending it asks the app to hang up. onEvent receives live-reducer events.
 */
export class WatchedCall {
  constructor({ id, onEvent }) {
    Object.assign(this, { id, onEvent });
    this.levels = () => ({ agent: this.agentLevel?.() ?? 0, guest: this.otherLevel?.() ?? 0 });
  }

  async start() {
    // The call is followed even without sound (no audio device, or the browser blocks it).
    await this.#openAudio().catch(() => {});
    if (!this.stopped) this.#connect();
  }

  hangUp() {
    return fetch(`/api/calls/${encodeURIComponent(this.id)}/hangup`, { method: "POST", headers: accessHeaders() }).catch(() => {});
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.ws?.close();
    this.context?.close().catch(() => {});
  }

  #connect() {
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/agent?${new URLSearchParams({ channel: "watch", id: this.id })}`);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer) return this.#play(data);
      const event = JSON.parse(data);
      if (event.type === "watch.start") {
        // Back after a lost connection: the app replays the whole call.
        if (this.followed) this.onEvent({ type: "watch.reset" });
        this.followed = true;
        return this.onEvent({ type: "session.ready", callId: this.id });
      }
      if (event.type === "audio.clear") return this.players?.[event.track]?.port.postMessage("clear");
      if (event.type === "status" && event.status === "Disconnected") this.ended = true;
      this.onEvent(event);
    };
    ws.onclose = ({ code }) => {
      if (this.stopped || this.ended) return;
      // The call ended while this console was away.
      if (code === 4404) {
        this.ended = true;
        return this.onEvent({ type: "status", status: "Disconnected" });
      }
      this.retry = setTimeout(() => this.#connect(), RETRY_MS);
    };
  }

  // Only the visible console plays the call, so two open consoles in one room don't echo.
  #play(data) {
    if (!this.players || document.visibilityState !== "visible") return;
    const pcm = data.slice(2);
    this.players[TRACKS[new Uint8Array(data, 0, 1)[0]]]?.port.postMessage(pcm, [pcm]);
  }

  async #openAudio() {
    const context = new AudioContext({ sampleRate: 24000 });
    this.context = context;
    await context.audioWorklet.addModule("/audio-worklets.js");
    const players = {};
    for (const track of TRACKS) {
      players[track] = new AudioWorkletNode(context, "pcm-player");
      players[track].connect(context.destination);
    }
    this.players = players;
    this.agentLevel = levelMeter(context, players.agent);
    this.otherLevel = levelMeter(context, players.other);
    // Browsers only start sound once the page has been used: the next click turns it on.
    if (context.state === "suspended") {
      context.resume().catch(() => {});
      window.addEventListener("pointerdown", () => context.resume().catch(() => {}), { once: true });
    }
  }
}
