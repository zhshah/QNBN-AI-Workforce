import { EventEmitter } from "node:events";
import WebSocket from "ws";
import { config } from "./config.js";
import { getToken } from "./azure.js";
import { aiContext, aiControl, withAi } from "./ai-control.js";
import { aiUsage } from "./ai-usage.js";
import { telemetry } from "./telemetry.js";
import { RUNAWAY_NOTE, RUNAWAY_RETRIES, runaway, untangle } from "./runaway.js";

// On a gated rehearsal call the floor hands over each turn, so a shorter pause can close what was heard.
export const GATED_SILENCE_MS = 800;
const HANDOVER_FALLBACK_MS = 2000;
const STALL_MS = 10_000;
// A stand-in answers like a person on a call: its replies may be half as long as the agents' (300 tokens at the default
// 600). The cap counts text tokens only, and runaway() catches a reply stuck in a loop long before it.
const standInReplyTokens = (tuning) => Math.max(1, Math.round(tuning.maxReplyTokens / 2));

/**
 * Rehearsal counterpart: a Voice Live persona playing the person an agent calls (partner, engineer, manager, staff).
 * Emits "audio" (PCM16 24 kHz), "said" (the text of a reply), "committed" (it heard a turn end), "done" (it finished a reply)
 * and "clear" (a reply stuck in a loop was cut off: drop its audio still queued on the line; it is asked for again, and
 * "done" waits for that).
 * Barge-in is off so two AIs never cut each other off at a pause. In `manual` mode it only speaks when respond() is
 * called: the conference (three-way calls) or the rehearsal floor (bridged calls) decides whose turn it is.
 * Its session is the part of the app "Rehearsal stand-ins" (Admin › AI control center): refused when that part may not
 * use AI now, and metered; `agent` and `missionId` name the agent rehearsed and its mission.
 */
export class StandInSession extends EventEmitter {
  constructor({ instructions, voice, manual = false, silenceMs = 1100, agent = null, missionId = null }) {
    super();
    Object.assign(this, { instructions, voice, manual, silenceMs });
    this.worksFor = { agent, missionId };
  }

  #turnDetection() {
    return { type: "azure_semantic_vad", silence_duration_ms: this.silenceMs, interrupt_response: false, create_response: !this.manual };
  }

  async open() {
    const ambient = aiContext();
    this.meter = new VoiceMeter({ workload: "voice-standins", channel: "stand-in", agent: this.worksFor.agent ?? ambient.agent, user: ambient.user, userId: ambient.userId, missionId: this.worksFor.missionId ?? ambient.missionId });
    const refused = this.meter.check();
    if (refused) throw refused;
    const tuning = voiceTuning();
    const { endpoint, apiVersion, model } = config.voiceLive;
    this.meter.opening();
    try {
      await this.#connect(`${endpoint.replace(/^https/, "wss")}/voice-live/realtime?api-version=${apiVersion}&model=${model}`, tuning);
    } catch (error) {
      this.meter.failed(error);
      // A session that never confirmed (no answer in time) is not left open: the caller has no session to close.
      this.ws?.close();
      throw error;
    }
    // Closed while the token came (the call ended before it started): no session was opened.
    if (!this.ws) return void this.meter.end();
    this.meter.opened();
    telemetry.open("voicelive", 1);
    this.ws.once("close", (code) => {
      telemetry.open("voicelive", -1);
      if (!this.closed) this.meter.dropped(`Voice Live closed the stand-in's session unexpectedly (code ${code})`);
      this.meter.end();
    });
    // Closed while it was opening: it closes now.
    if (this.closed) this.close();
  }

  async #connect(url, tuning) {
    const token = await getToken();
    if (this.closed) return;
    this.ws = new WebSocket(url, { headers: { Authorization: `Bearer ${token}` } });
    this.ws.on("message", (raw) => {
      let event;
      try {
        event = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (event.type === "session.updated") this.emit("ready");
      if (event.type === "response.created") this.reply = { text: "", cut: false, itemId: null };
      if (event.type === "response.audio_transcript.delta" && this.reply && !this.reply.cut) this.#follow(event);
      if (event.type === "response.audio.delta" && !this.reply?.cut) this.emit("audio", Buffer.from(event.delta, "base64"));
      if (event.type === "response.audio_transcript.done" && !this.reply?.cut) this.emit("said", untangle((event.transcript ?? "").trim()));
      if (event.type === "input_audio_buffer.committed") this.emit("committed");
      if (event.type === "response.done") {
        telemetry.tokens("voicelive", event.response?.usage);
        this.meter.response(event.response?.usage);
        const cut = this.reply?.cut ? this.reply : null;
        this.reply = null;
        if (cut) {
          // A reply cut off for looping leaves the stand-in's memory, so it cannot pick the loop up again, and is asked
          // for again: its turn is not over (on a three-way call nobody else would speak).
          if (cut.itemId) this.#send({ type: "conversation.item.delete", item_id: cut.itemId });
          if (this.live && this.runaways <= RUNAWAY_RETRIES) {
            this.#send({ type: "conversation.item.create", item: { type: "message", role: "system", content: [{ type: "input_text", text: RUNAWAY_NOTE }] } });
            this.#send({ type: "response.create" });
            return;
          }
        }
        this.emit("done");
      }
      if (event.type === "error") console.error("[stand-in] Voice Live error:", event.error?.message);
    });
    const opening = performance.now();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Object.assign(new Error("The AI stand-in session did not start in time"), { name: "TimeoutError" })), 15_000);
      this.once("ready", () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      this.ws.once("open", () =>
        this.#send({
          type: "session.update",
          session: {
            instructions: this.instructions,
            voice: { name: this.voice, type: "azure-standard" },
            turn_detection: this.#turnDetection(),
            max_response_output_tokens: standInReplyTokens(tuning),
            temperature: tuning.temperature,
          },
        }),
      );
    }).then(
      () => telemetry.record("voicelive", { ok: true, ms: performance.now() - opening, op: "stand-in session" }),
      (error) => {
        telemetry.record("voicelive", { ok: false, ms: performance.now() - opening, op: "stand-in session", error: error.message });
        throw error;
      },
    );
  }

  /** The phone was picked up: the callee speaks first, like a real person answering. */
  answer() {
    this.live = true;
    this.meter?.connect();
    this.#send({ type: "response.create" });
  }

  /** The stand-in is the caller: it hears the line from the start and speaks when given the turn. */
  listen() {
    this.live = true;
    this.meter?.connect();
  }

  respond() {
    if (this.live) this.#send({ type: "response.create" });
  }

  sendAudio(pcm) {
    if (this.live) this.#send({ type: "input_audio_buffer.append", audio: pcm.toString("base64") });
  }

  /** Follows a reply's words as they arrive (well ahead of its audio): a reply stuck in a loop is cancelled at once. */
  #follow(event) {
    this.reply.text += event.delta ?? "";
    const loop = runaway(this.reply.text);
    if (!loop) return;
    Object.assign(this.reply, { cut: true, itemId: event.item_id });
    this.#send({ type: "response.cancel" });
    this.emit("clear");
    this.runaways = (this.runaways ?? 0) + 1;
    console.warn(`[stand-in] cut off a reply stuck repeating "${loop.unit}" (${loop.times} times; ${this.runaways} this call)`);
    // What was said before the loop ("" if nothing): listeners show only words, but also close the reply's timing.
    this.emit("said", loop.kept);
  }

  close() {
    this.live = false;
    this.closed = true;
    this.ws?.close();
    this.meter?.end();
  }

  #send(event) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(event));
  }
}

/** Real-time "phone line": replays bursty model audio as 40 ms frames, silence when idle. */
export class PcmLine {
  static FRAME_MS = 40;
  static FRAME_BYTES = 24000 * 2 * 0.04;

  constructor(sink) {
    this.sink = sink;
    this.queue = [];
    this.queued = 0;
    this.idleSince = Date.now();
  }

  start() {
    const startedAt = performance.now();
    let sent = 0;
    // Paced by elapsed time: Windows timers fire late (a 40 ms interval ticks every ~47 ms), which slowed the line by 16%.
    this.timer = setInterval(() => {
      const due = Math.floor((performance.now() - startedAt) / PcmLine.FRAME_MS);
      for (; sent < due; sent++) this.sink(this.#frame());
    }, PcmLine.FRAME_MS / 2);
  }

  #frame() {
    const frame = Buffer.alloc(PcmLine.FRAME_BYTES);
    const speaking = this.queued > 0;
    let offset = 0;
    while (offset < frame.length && this.queue.length) {
      const head = this.queue[0];
      const take = Math.min(head.length, frame.length - offset);
      head.copy(frame, offset, 0, take);
      offset += take;
      this.queued -= take;
      if (take === head.length) this.queue.shift();
      else this.queue[0] = head.subarray(take);
    }
    if (speaking && this.queued === 0) this.idleSince = Date.now();
    return frame;
  }

  push(pcm) {
    this.queue.push(pcm);
    this.queued += pcm.length;
  }

  get idle() {
    return this.queued === 0;
  }

  /** Drops what has not been played yet (a reply was cut off). */
  clear() {
    if (this.queued > 0) this.idleSince = Date.now();
    this.queue = [];
    this.queued = 0;
  }

  stop() {
    clearInterval(this.timer);
  }
}

/**
 * Turn-taking gate of a bridged rehearsal call: neither AI answers on its own. A side gets the turn once the other has
 * finished its whole turn (speech, tool calls and follow-up), its words have played out on the line and the listener
 * has closed what it heard (or, after a moment, anyway), so the two never talk over each other.
 */
export class RehearsalFloor {
  constructor({ agent, person, toAgent, toPerson, first = "person" }) {
    Object.assign(this, { agent, person, toAgent, toPerson });
    // The person picks up and answers first; on an incoming call the hotel (the agent) answers first.
    this.holder = first;
    this.phase = "speaking";
    this.done = { agent: false, person: false };
    this.heardAt = { agent: 0, person: 0 };
    this.personSpoke = false;
    agent.on("turn.done", () => (this.done.agent = true));
    agent.on("committed", () => (this.heardAt.agent = Date.now()));
    agent.on("audio", () => (this.activeAt = Date.now()));
    person.on("done", () => (this.done.person = true));
    person.on("committed", () => (this.heardAt.person = Date.now()));
    person.on("audio", () => {
      this.activeAt = Date.now();
      this.personSpoke = true;
    });
  }

  start() {
    this.turnAt = this.activeAt = Date.now();
    this.timer = setInterval(() => this.#tick(), 100);
  }

  stop() {
    clearInterval(this.timer);
  }

  #tick() {
    if (this.agent.ending || this.agent.finished) return;
    const now = Date.now();
    const agentTurn = this.holder === "agent";
    const line = agentTurn ? this.toPerson : this.toAgent;
    if (this.phase === "speaking") {
      const finished = agentTurn ? this.done.agent && !this.agent.busy : this.done.person;
      // A turn that produced nothing for a long while (a failed reply) passes to the other side.
      const stalled = now - Math.max(this.activeAt, this.turnAt) > STALL_MS && !(agentTurn && this.agent.busy);
      if ((finished || stalled) && line.idle) {
        this.phase = "handover";
        this.handoverAt = now;
      }
      return;
    }
    const listener = agentTurn ? "person" : "agent";
    if (this.heardAt[listener] <= line.idleSince && now - this.handoverAt < HANDOVER_FALLBACK_MS) return;
    Object.assign(this, { holder: listener, phase: "speaking", turnAt: now });
    this.done[listener] = false;
    if (listener === "person") this.person.respond();
    else this.agent.takeTurn({ opening: !this.personSpoke });
  }
}

// ---------- Voice Live sessions: their tuning and their meter ----------
// Every Voice Live session (the agents' in server/voice-agent.js, the stand-ins' above, Admin's test in
// server/voice-test.js) takes its tuning from Admin › AI control center › Voice when it starts, and is metered there.

/**
 * The tuning's defaults: what the sessions were measured with. Without filler-word filtering a caller's "yeah" or "mm"
 * cut the agent off mid-sentence, while real speech of a quarter of a second still interrupts it. Voice Live's reply
 * length is unlimited, so a reply stuck in a loop ("poverty. poverty. …", 5 Nov 2026) talked until the call was hung
 * up: the cap counts a reply's text tokens only (a 100-word, 40-second reply is about 120), so it never cuts a real turn,
 * and runaway() catches a loop long before it. 0.8 is Voice Live's own temperature.
 */
export const VOICE_DEFAULTS = Object.freeze({ maxReplyTokens: 600, temperature: 0.8, turnDetection: "azure_semantic_vad", removeFillerWords: true, speechMs: 240, agentSilenceMs: 1100, noiseSuppression: true, echoCancellation: true, agentCallSeconds: 300, conferenceSeconds: 480, avatarIdleSeconds: 120 });
const TURN_TYPES = new Set(["azure_semantic_vad", "azure_semantic_vad_multilingual", "server_vad"]);
/** The part of the app (Admin › AI control center › Workloads) each kind of agent conversation is. */
export const VOICE_WORKLOADS = Object.freeze({ phone: "voice-calls", inbound: "voice-calls", agent: "voice-agent-calls", concierge: "voice-avatar" });
/** How often a session records what it used while it lasts (figures only), so budgets and dashboards keep up. */
export const METER_EVERY_MS = 5 * 60_000;

/** The Voice Live tuning now (Admin › AI control center › Voice); a value missing or of the wrong kind is its default. */
export function voiceTuning(values = aiControl.voice()) {
  const tuning = {};
  for (const [key, fallback] of Object.entries(VOICE_DEFAULTS)) {
    const value = values?.[key];
    const valid = typeof fallback === "string" ? TURN_TYPES.has(value) : typeof value === typeof fallback && (typeof value !== "number" || Number.isFinite(value));
    tuning[key] = valid ? value : fallback;
  }
  return tuning;
}

/** How the end of a person's turn is heard: semantic (filler words ignored or not) or silence only, and the shortest speech that interrupts. */
export function voiceTurns(tuning) {
  return { type: tuning.turnDetection, ...(tuning.turnDetection === "server_vad" ? {} : { remove_filler_words: tuning.removeFillerWords }), speech_duration_ms: tuning.speechMs };
}

/** What the tuning sets on an agent's session: reply length, liveliness, noise suppression and echo cancellation. */
export function voiceSession(tuning) {
  return {
    max_response_output_tokens: tuning.maxReplyTokens,
    temperature: tuning.temperature,
    // null turns Voice Live's noise suppression off; echo cancellation is off unless it is asked for.
    input_audio_noise_reduction: tuning.noiseSuppression ? { type: "azure_deep_noise_suppression" } : null,
    ...(tuning.echoCancellation ? { input_audio_echo_cancellation: { type: "server_echo_cancellation" } } : {}),
  };
}

const count = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);

/**
 * A reply's usage (response.done) in the meter's terms: text in, cached text, cached audio, text out, audio in and
 * audio out (text and audio in include what came from the cache). Voice Live gives one cached count: the cached prefix
 * is the instructions and tools (text) first, then the conversation so far (mostly audio).
 */
export function responseUsage(usage) {
  const inDetail = usage?.input_token_details ?? {};
  const outDetail = usage?.output_token_details ?? {};
  const audioIn = count(inDetail.audio_tokens);
  const audioOut = count(outDetail.audio_tokens);
  const input = inDetail.text_tokens != null ? count(inDetail.text_tokens) : Math.max(0, count(usage?.input_tokens) - audioIn);
  const output = outDetail.text_tokens != null ? count(outDetail.text_tokens) : Math.max(0, count(usage?.output_tokens) - audioOut);
  const split = inDetail.cached_tokens_details;
  const cached = Math.min(input, split ? count(split.text_tokens) : count(inDetail.cached_tokens));
  const cachedAudio = Math.min(audioIn, split ? count(split.audio_tokens) : count(inDetail.cached_tokens) - cached);
  return { input, cached, cachedAudio, output, audioIn, audioOut };
}

/** A transcription's usage: tokens (gpt-4o-transcribe: audio in, its prompt as text in, text out) or seconds (whisper). */
export function transcriptionUsage(usage) {
  if (usage?.type === "duration") return { input: 0, audioIn: 0, output: 0, seconds: Math.max(0, Number(usage.seconds) || 0) };
  const detail = usage?.input_token_details ?? {};
  const input = count(detail.text_tokens);
  const audioIn = detail.audio_tokens != null ? count(detail.audio_tokens) : Math.max(0, count(usage?.input_tokens) - input);
  return { input, audioIn, output: count(usage?.output_tokens), seconds: 0 };
}

/**
 * What a Voice Live session's tokens cost in US dollars at the prices of Admin › AI control center › Prices: { cost,
 * priced }. Audio served from the cache costs the cached input price, as Azure prices Voice Live.
 */
export function voiceCost(model, { input = 0, cached = 0, cachedAudio = 0, output = 0, audioIn = 0, audioOut = 0 } = {}) {
  const { cost, priced } = aiControl.costOf({ model, input: input + cachedAudio, cached: cached + cachedAudio, output, audioIn: Math.max(0, audioIn - cachedAudio), audioOut });
  return { cost, priced };
}

const REPLY_FIGURES = ["input", "cached", "cachedAudio", "output", "audioIn", "audioOut", "responses"];
const HEARD_FIGURES = ["input", "audioIn", "output", "seconds", "items"];
const zeros = (keys) => Object.fromEntries(keys.map((k) => [k, 0]));
const minus = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] - b[k]]));

/**
 * What one Voice Live session used: its replies (response.done), its transcriptions (when Voice Live counts them) and
 * the minutes it was connected. take() hands over what was used since it was last called, so a long session is recorded
 * in parts and nothing is counted twice. The meter's arithmetic: no I/O.
 */
export class VoiceUsage {
  connectedAt = null;
  #total = { replies: zeros(REPLY_FIGURES), transcription: zeros(HEARD_FIGURES) };
  #taken = { replies: zeros(REPLY_FIGURES), transcription: zeros(HEARD_FIGURES), minutes: 0 };

  /** A reply's usage (response.done's response.usage); a reply without one still counts as a reply. */
  response(usage) {
    const used = responseUsage(usage);
    for (const k of Object.keys(used)) this.#total.replies[k] += used[k];
    this.#total.replies.responses += 1;
  }

  /** A transcription's usage (conversation.item.input_audio_transcription.completed), when it has one. */
  transcription(usage) {
    if (!usage || typeof usage !== "object") return;
    const used = transcriptionUsage(usage);
    for (const k of Object.keys(used)) this.#total.transcription[k] += used[k];
    this.#total.transcription.items += 1;
  }

  /** The conversation started (the call connected, the kiosk is ready): its minutes count from then. */
  connect(at = Date.now()) {
    this.connectedAt ??= at;
  }

  /** Everything used so far: { replies, transcription, minutes } (the connected minutes up to `now`). */
  totals(now = Date.now()) {
    return { replies: { ...this.#total.replies }, transcription: { ...this.#total.transcription }, minutes: this.connectedAt == null ? 0 : Math.max(0, now - this.connectedAt) / 60_000 };
  }

  /** What was used since the last take, now counted as taken: { replies, transcription, minutes }. */
  take(now = Date.now()) {
    const total = this.totals(now);
    const minutes = Math.max(this.#taken.minutes, total.minutes);
    const since = { replies: minus(total.replies, this.#taken.replies), transcription: minus(total.transcription, this.#taken.transcription), minutes: minutes - this.#taken.minutes };
    this.#taken = { ...total, minutes };
    return since;
  }
}

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};
const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;
// The HTTP status of a refused handshake: ours carry it, the ws library's say "Unexpected server response: 401".
const httpOf = (error) => error?.http ?? (Number(/Unexpected server response: (\d{3})/.exec(error?.message ?? "")?.[1]) || null);
const failedStatus = (error) => (error?.name === "TimeoutError" ? "timeout" : httpOf(error) === 429 ? "throttled" : "error");

/**
 * The meter of one Voice Live session (Admin › AI control center): whether it may start (a part switched off, paused,
 * over the budget or its daily tokens is refused, and the AI control center records and announces it), what it used
 * every METER_EVERY_MS while it lasts (figures only) and, when it ends, the rest as the session's one call with its
 * totals. A session that could not open is one failed call; one cancelled before it opened is nothing.
 */
export class VoiceMeter {
  constructor({ workload, channel, agent = null, user = null, userId = null, missionId = null }) {
    const { model, transcribeModel, endpoint } = config.voiceLive;
    Object.assign(this, { workload, channel, model, transcribeModel, endpoint: hostOf(endpoint) });
    this.who = { agent: agent ?? null, user: user ?? null, userId: userId ?? null, missionId: missionId ?? null, via: channel };
    this.usage = new VoiceUsage();
    this.spent = { replies: 0, transcription: 0 };
    this.state = "new";
  }

  /** null when the session may start; else the refusal to reject with (status 503), already recorded and announced. */
  check() {
    return withAi(this.who, () => aiControl.checkVoice(this.workload));
  }

  /** The session is being opened. */
  opening() {
    this.state = "opening";
    this.startedAt = performance.now();
  }

  /** Voice Live confirmed the session: what it uses is recorded from now on. */
  opened() {
    if (this.state !== "opening") return;
    this.state = "open";
    this.timer = setInterval(() => this.tick(), METER_EVERY_MS);
    this.timer.unref?.();
  }

  /** The session could not open (refused at the handshake, no answer in time, no token): one failed call. */
  failed(error) {
    if (this.state !== "opening") return;
    this.state = "ended";
    if (this.cancelled) return;
    this.#safely("a session that did not open", () =>
      aiUsage.record({ ...this.#call(), status: failedStatus(error), http: httpOf(error), error: String(error?.message ?? error ?? "failed"), ms: performance.now() - this.startedAt, detail: { channel: this.channel } }),
    );
  }

  /** Voice Live ended the session itself: the session's call is recorded as failed. */
  dropped(message) {
    this.error ??= message;
  }

  connect(at = Date.now()) {
    this.usage.connect(at);
  }

  response(usage) {
    this.usage.response(usage);
  }

  transcription(usage) {
    this.usage.transcription(usage);
  }

  /** What was used since the last record, as figures only (every METER_EVERY_MS while the session lasts). */
  tick(now = Date.now()) {
    if (this.state === "open") this.#safely("what a session used", () => this.#record(now, false));
  }

  /** The session ended: the rest, as the session's one call. Once; nothing for a session that never opened. */
  end(now = Date.now()) {
    if (this.state === "opening") this.cancelled = true;
    if (this.state !== "open") return;
    this.state = "ended";
    clearInterval(this.timer);
    this.#safely("a session's end", () => this.#record(now, true));
  }

  // The meter never breaks a conversation.
  #safely(what, record) {
    try {
      record();
    } catch (error) {
      console.warn(`[voice] the AI meter could not record ${what}: ${error.message}`);
    }
  }

  #call() {
    return { workload: this.workload, kind: "voice", model: this.model, deployment: this.model, modelRef: "voice", endpoint: this.endpoint, ...this.who };
  }

  #record(now, final) {
    const { replies, transcription, minutes } = this.usage.take(now);
    const heard = transcription.input + transcription.audioIn + transcription.output > 0;
    const replyCost = voiceCost(this.model, replies);
    const heardCost = heard ? aiControl.costOf({ model: this.transcribeModel, input: transcription.input, output: transcription.output, audioIn: transcription.audioIn }) : { cost: 0, priced: true };
    this.spent.replies += replyCost.cost;
    this.spent.transcription += heardCost.cost;
    const totals = this.usage.totals(now);
    if (final || minutes > 0 || REPLY_FIGURES.some((k) => replies[k] > 0)) {
      const all = totals.replies;
      const t = totals.transcription;
      aiUsage.record({
        ...this.#call(),
        status: final && this.error ? "error" : "ok",
        error: final ? (this.error ?? null) : null,
        reason: final ? (this.reason ?? null) : null,
        input: replies.input,
        cached: replies.cached,
        output: replies.output,
        audioIn: replies.audioIn,
        audioOut: replies.audioOut,
        minutes,
        ms: final ? performance.now() - this.startedAt : null,
        cost: replyCost.cost,
        priced: replyCost.priced,
        count: final ? 1 : 0,
        log: final,
        detail: {
          responses: all.responses,
          channel: this.channel,
          ...(final
            ? {
                totals: { input: all.input, cached: all.cached, cachedAudio: all.cachedAudio, output: all.output, audioIn: all.audioIn, audioOut: all.audioOut, minutes: round(totals.minutes, 3), cost: round(this.spent.replies, 8) },
                ...(t.items ? { transcription: { model: this.transcribeModel, input: t.input, audioIn: t.audioIn, output: t.output, seconds: round(t.seconds, 1), cost: round(this.spent.transcription, 8) } } : {}),
              }
            : {}),
        },
      });
    }
    // The live transcripts are another model's work: their own figures, under their model (the session is one call).
    if (heard) aiUsage.record({ ...this.#call(), model: this.transcribeModel, deployment: this.transcribeModel, input: transcription.input, audioIn: transcription.audioIn, output: transcription.output, cost: heardCost.cost, priced: heardCost.priced, count: 0, log: false, detail: { transcriptions: totals.transcription.items, channel: this.channel } });
  }
}
