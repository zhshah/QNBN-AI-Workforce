import { EventEmitter } from "node:events";
import { WebSocket } from "ws";

// Audio to a console: one tag byte (0 = the AI agent, 1 = everyone else) and a pad byte, then 24 kHz PCM16.
const TRACK = { agent: Buffer.from([0, 0]), other: Buffer.from([1, 0]) };
// An ended call stays followable for a while, so a console that just opened it still sees how it ended.
const KEEP_ENDED_MS = 60_000;
const SPEAKING_TAIL_MS = 250;
const MAX_HISTORY = 4000;
// A console that cannot keep up with the audio skips some rather than fall further and further behind.
const MAX_BUFFERED = 1024 * 1024;
const TRANSIENT = new Set(["agent.speaking", "guest.speaking"]);

/**
 * Every call the app is running: the container app places, answers and records them all, with no browser involved.
 * A console follows a call: it gets what happened so far, then the call's events and both voices live.
 * Emits "change" when a call starts, changes or ends.
 */
class LiveCalls extends EventEmitter {
  #calls = new Map();

  add(session) {
    const entry = { session, history: [], partial: new Map(), watchers: new Set(), speakingUntil: 0, speaking: false };
    this.#calls.set(session.id, entry);
    session.on("ui", (event) => this.#event(entry, event));
    session.on("audio", (track, pcm) => this.#audio(entry, track, pcm));
    session.on("audio-clear", (track) => this.#clear(entry, track));
    session.on("summary", () => this.emit("change"));
    session.once("ended", () => {
      clearInterval(entry.timer);
      this.emit("change");
      setTimeout(() => {
        if (this.#calls.get(session.id) !== entry) return;
        this.#calls.delete(session.id);
        for (const socket of entry.watchers) socket.close(1000, "The call has ended");
      }, KEEP_ENDED_MS).unref();
    });
    entry.timer = setInterval(() => this.#speakingCheck(entry), 100);
    this.emit("change");
  }

  /** The calls in progress, as the consoles show them. */
  list() {
    return [...this.#calls.values()].filter((e) => !e.session.ended).map((e) => e.session.summary);
  }

  /** Agent calls of missions in progress on a voice line (simulated calls use none). */
  missionCalls() {
    return this.list().filter((s) => s.channel === "agent" && s.transport !== "simulated").length;
  }

  /** Background missions' simulated (text) calls in progress. */
  simulatedCalls() {
    return this.list().filter((s) => s.transport === "simulated").length;
  }

  /** Whether a phone number is already on a call with this app. */
  busy(phone) {
    return Boolean(phone) && this.list().some((s) => s.targetPhone === phone || s.callerPhone === phone);
  }

  async hangUp(id, reason) {
    const session = this.#calls.get(id)?.session;
    if (!session || session.ended) return false;
    await session.hangUp(reason);
    return true;
  }

  watch(socket, id) {
    const entry = this.#calls.get(id);
    if (!entry) return void socket.close(4404, "This call has ended");
    const send = (message) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));
    send({ type: "watch.start", call: entry.session.summary });
    for (const event of entry.history) send(event);
    for (const [itemId, text] of entry.partial) send({ type: "transcript.delta", id: itemId, delta: text });
    if (entry.speaking) send({ type: "agent.speaking", speaking: true });
    entry.watchers.add(socket);
    socket.on("close", () => entry.watchers.delete(socket));
  }

  #event(entry, event) {
    if (event.type === "transcript.delta") entry.partial.set(event.id, (entry.partial.get(event.id) ?? "") + event.delta);
    else if (!TRANSIENT.has(event.type)) {
      if (event.type === "transcript.done") entry.partial.delete(event.id);
      if (entry.history.length < MAX_HISTORY) entry.history.push(event);
    }
    this.#send(entry, JSON.stringify(event));
  }

  #audio(entry, track, pcm) {
    if (track === "agent") {
      entry.speakingUntil = Math.max(Date.now(), entry.speakingUntil) + pcm.length / 48;
      if (!entry.speaking) {
        entry.speaking = true;
        this.#event(entry, { type: "agent.speaking", speaking: true });
      }
    }
    if (!entry.watchers.size) return;
    const data = Buffer.concat([TRACK[track], pcm]);
    for (const socket of entry.watchers) if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < MAX_BUFFERED) socket.send(data);
  }

  #clear(entry, track) {
    if (track === "agent") entry.speakingUntil = Date.now();
    this.#send(entry, JSON.stringify({ type: "audio.clear", track }));
  }

  #speakingCheck(entry) {
    if (!entry.speaking || Date.now() < entry.speakingUntil + SPEAKING_TAIL_MS) return;
    entry.speaking = false;
    this.#event(entry, { type: "agent.speaking", speaking: false });
  }

  #send(entry, data) {
    for (const socket of entry.watchers) if (socket.readyState === WebSocket.OPEN) socket.send(data);
  }
}

export const liveCalls = new LiveCalls();
