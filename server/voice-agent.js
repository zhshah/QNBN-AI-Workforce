import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { config } from "./config.js";
import { getToken, chatJson } from "./azure.js";
import { aiContext } from "./ai-control.js";
import { crm, fullName } from "./crm.js";
import { PURPOSES, buildInstructions, runConciergeTool, toolsFor, voiceFor } from "./agent.js";
import { passportCheckIn, runStaffTool, staffInstructions, staffTools } from "./live-studio.js";
import { AGENTS } from "./personas.js";
import { workflows } from "./workflows.js";
import { GATED_SILENCE_MS, VOICE_WORKLOADS, VoiceMeter, voiceSession, voiceTuning, voiceTurns } from "./standin.js";
import { RUNAWAY_NOTE, RUNAWAY_RETRIES, runaway, untangle } from "./runaway.js";
import { telemetry } from "./telemetry.js";
import { toolDoing } from "./tool-phrases.js";
import { say, wordingNote } from "./vocabulary.js";

const GREETING_DELAY_MS = 1200;
// On agent-to-person calls the callee usually answers first ("Pearl Luxury Limousines, how can I help?").
const AGENT_CALL_GREETING_DELAY_MS = 2500;
// An AI stand-in always answers first: the agent opens on its own only if nothing is heard for this long.
const REHEARSAL_GREETING_FALLBACK_MS = 8000;
// A requested reply that Voice Live never started stops counting as pending after this long.
const REPLY_REQUEST_MS = 5000;
const AVATAR_GOODBYE_FALLBACK_MS = 15_000;
const INTERRUPTED = "This tool call was cut off before it ran, so nothing was done. If it is still needed, call it again with the complete details.";
const QUIET_LINE = "The call is connected, but they have not said anything yet. Say only your one-sentence introduction now, then stop and wait for them to answer before you explain why you are calling.";
// Measured on Voice Live: with a bare "Hello?" as the first thing it hears, the model often speaks stage directions ("ANSWER:", "Let's begin.") before its greeting.
const CONNECTED_NOTE = "The call has just connected: they are picking up the phone.";
const ANSWER_NOTE = "An incoming call has just connected: the caller is waiting for the hotel to answer.";
// Callers expect the hotel to speak first.
const ANSWER_DELAY_MS = 300;
// The opening reaches the listener after the console's playback cushion and the phone network.
const OPENING_PLAYOUT_MS = 700;
const PCM_BYTES_PER_MS = 48;
// Voice Live transcripts sometimes start with a U+FFFD replacement character; a line that repeats itself is cut down.
const clean = (text) => untangle((text ?? "").replace(/\uFFFD/g, "").trim());

/**
 * One AI conversation: owns the Voice Live session for a guest call, a walk-up avatar session, or an agent calling
 * a colleague or partner for a workflow (channel "agent").
 * Emits: "audio" (PCM16 24 kHz mono Buffer, phone), "video" (fMP4 Buffer, concierge avatar),
 * "ui" (console event), "clear-audio", "hangup".
 * Its session is a part of the app's in Admin › AI control center (calls, agents' calls, the avatar): tuned there when it
 * starts, refused when that part may not use AI now, and metered.
 */
export class VoiceAgentCall extends EventEmitter {
  constructor({ guestId = null, purpose, channel = "phone", simulated = false, workflowId = null, taskId = null, counterpart = null, caller = null, greenScreen = false, openingNote = null, staff = null }) {
    super();
    this.id = randomUUID();
    this.channel = channel;
    this.guestId = guestId;
    this.purpose = purpose;
    this.simulated = simulated;
    // The walk-up avatar as staff's assistant (server/live-studio.js): the colleague signed in at the console.
    this.staff = channel === "concierge" ? staff : null;
    // The console keys out a pure green avatar backdrop, so the hotel's branded stage shows behind the avatar.
    this.greenScreen = greenScreen;
    // What happened just before the conversation (a passport self check-in at the kiosk): the avatar opens with it.
    this.openingNote = openingNote;
    this.workflowId = workflowId;
    this.taskId = taskId;
    this.counterpart = counterpart;
    // Incoming calls: the caller's number, and whether the guest was only matched by it (not yet confirmed).
    this.caller = caller;
    this.callerMatched = channel === "inbound" && Boolean(guestId);
    if (this.isAgentCall) {
      this.session = workflows.callSession(workflowId, taskId);
      this.guestId = this.session.workflow.guestId;
    }
    this.startedAt = new Date();
    this.transcript = new Map();
    this.speechStarts = new Map();
    this.speechSpeakers = new Map();
    this.actions = new Map();
    this.functionNames = new Map();
    this.toolResults = new Map();
    this.ending = null;
    this.finished = false;
    this.avatarSpeaking = false;
    // Set by the transport when a partner can be added to this call (three-way call over ACS).
    this.conference = null;
    // Set by the transport on bridged rehearsals: a turn-taking gate decides when this agent speaks.
    this.floorManaged = false;
    // Set by the transport when an AI stand-in's own words (standInSaid) are the transcript of what this agent hears.
    this.standInWords = false;
    // The agent's first reply cannot be interrupted: on a real call the callee's "Hello?" over its first words cut it off
    // and it started again. What they say is still heard and answered next.
    this.openingGuard = this.bargeIn && !this.isAvatar;
  }

  get isAvatar() {
    return this.channel === "concierge";
  }

  get isAgentCall() {
    return this.channel === "agent";
  }

  get isInbound() {
    return this.channel === "inbound";
  }

  // Two AIs on one line cut each other off at every pause, so rehearsal calls disable barge-in.
  get bargeIn() {
    return this.counterpart !== "ai";
  }

  // The tuning (Admin › AI control center › Voice) the conversation keeps from start to end: a change saved meanwhile
  // applies to the next one.
  get #tuning() {
    return (this.tuning ??= voiceTuning());
  }

  #turnDetection({ autoReply = true } = {}) {
    // Filler-word filtering is for people on the phone; between two AIs a short "Yes." is an answer.
    const turn = this.bargeIn ? { ...voiceTurns(this.#tuning), ...(this.openingGuard ? { interrupt_response: false } : {}) } : { type: "azure_semantic_vad", interrupt_response: false };
    if (!this.isAgentCall && !this.floorManaged) return turn;
    return { ...turn, silence_duration_ms: this.floorManaged ? GATED_SILENCE_MS : this.#tuning.agentSilenceMs, create_response: autoReply && !this.floorManaged };
  }

  /** A reply is being generated, a tool is running or a reply was just requested. */
  get busy() {
    return Boolean(this.responding || this.toolsRunning || (this.replyRequestedAt && Date.now() - this.replyRequestedAt < REPLY_REQUEST_MS));
  }

  /** Rehearsal floor: it is this agent's turn to speak. */
  takeTurn({ opening = false } = {}) {
    if (opening) this.note(QUIET_LINE, { respond: true });
    else this.#send({ type: "response.create" });
  }

  #sessionConfig(guest) {
    const session = {
      instructions: this.isAgentCall ? this.session.instructions : this.staff ? staffInstructions(this.staff) : buildInstructions(guest, this.purpose, this.channel, this.#callerContext()),
      tools: this.isAgentCall ? this.session.tools : this.staff ? staffTools() : toolsFor(this.channel).filter((tool) => tool.name !== "start_self_check_in" || passportCheckIn()),
      tool_choice: "auto",
      voice: { name: this.isAgentCall ? this.session.agent.voice : voiceFor(guest, this.channel), type: "azure-standard" },
      turn_detection: this.#turnDetection(),
      // Reply length, liveliness, noise suppression and echo cancellation.
      ...voiceSession(this.#tuning),
      // Calls with staff and partners are in English: pinning it stops accented English being transcribed as another
      // language. Guests keep auto-detection (English or Arabic).
      input_audio_transcription:
        this.isAgentCall && !this.session.call.contact.startsWith("guest:")
          ? { model: config.voiceLive.transcribeModel, language: "en", prompt: `${config.hotel.name}. ${this.session.agent.name} speaking with ${this.session.contact.name}, ${this.session.contact.role}.` }
          : { model: config.voiceLive.transcribeModel },
    };
    if (this.isAvatar) {
      const { avatarCharacter, avatarStyle, avatarBackground } = config.voiceLive;
      session.avatar = {
        character: avatarCharacter,
        ...(avatarStyle ? { style: avatarStyle } : {}),
        customized: false,
        output_protocol: "websocket",
        video: { codec: "h264", resolution: { width: 1280, height: 720 }, background: { color: this.greenScreen ? "#00FF00FF" : avatarBackground } },
      };
    }
    return session;
  }

  async open() {
    const guest = this.guestId ? crm.get(this.guestId) : null;
    this.meter = new VoiceMeter(this.#worksFor());
    // A part of the app switched off, paused, or over the budget or its tokens for the day opens no session.
    this.refused = this.meter.check();
    if (this.refused) throw this.refused;
    this.tuning = voiceTuning();
    const { endpoint, apiVersion, model } = config.voiceLive;
    const url = `${endpoint.replace(/^https/, "wss")}/voice-live/realtime?api-version=${apiVersion}&model=${model}`;
    const opening = performance.now();
    this.meter.opening();
    try {
      const token = await getToken();
      // Aborted while the token came (the other side of a rehearsal could not start): no session is opened.
      if (this.finished) return void this.meter.end();
      this.ws = new WebSocket(url, { headers: { Authorization: `Bearer ${token}` } });
      this.ws.on("message", (raw) => {
        try {
          this.onServerEvent(JSON.parse(raw.toString()));
        } catch (error) {
          console.error("[voice] could not handle a Voice Live event:", error.message);
        }
      });

      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Object.assign(new Error("Voice Live did not confirm the session in time"), { name: "TimeoutError" })), 15_000);
        this.once("ready", () => {
          clearTimeout(timer);
          resolve();
        });
        this.ws.once("unexpected-response", (_request, response) => reject(Object.assign(new Error(`Voice Live handshake HTTP ${response.statusCode}`), { http: response.statusCode })));
        this.ws.on("error", (error) => {
          console.error("[voice] Voice Live socket error:", error.message);
          clearTimeout(timer);
          reject(error);
        });
        this.ws.once("open", () => this.#send({ type: "session.update", session: this.#sessionConfig(guest) }));
      }).then(
        () => telemetry.record("voicelive", { ok: true, ms: performance.now() - opening, op: "session" }),
        (error) => {
          telemetry.record("voicelive", { ok: false, ms: performance.now() - opening, op: "session", error: error.message });
          throw error;
        },
      );
    } catch (error) {
      this.meter.failed(error);
      throw error;
    }
    this.meter.opened();
    telemetry.open("voicelive", 1);
    this.ws.once("close", () => telemetry.open("voicelive", -1));

    // Aborted while it was opening (the console left, or the other AI's session failed): close quietly.
    if (this.finished) {
      this.meter.end();
      return void this.ws.close();
    }
    this.ws.on("close", (code) => {
      if (!this.finished) {
        this.meter.dropped(`Voice Live closed the session unexpectedly (code ${code})`);
        this.emit("ui", { type: "error", message: `AI voice session closed unexpectedly (code ${code}).` });
        this.emit("hangup");
      }
      this.meter.end();
    });
    await crm.saveConversation(this.#record({ status: "live" }));
    if (this.isAgentCall) await workflows.callStarted(this.workflowId, this.taskId, this.id);
  }

  /** Who and what this conversation works for (Admin › AI control center): its part of the app, agent, person and mission. */
  #worksFor() {
    const ambient = aiContext();
    // The colleague signed in at the staff kiosk; otherwise whoever started the call, when it is known.
    const staff = this.staff && this.staff.kind !== "anonymous" ? this.staff : null;
    return {
      workload: VOICE_WORKLOADS[this.channel] ?? "voice-calls",
      channel: this.channel,
      agent: this.isAgentCall ? this.session.agent.key : AGENTS.concierge.key,
      user: staff ? (staff.name ?? staff.upn) : ambient.user,
      userId: staff ? (staff.oid ?? staff.id) : ambient.userId,
      missionId: this.workflowId ?? ambient.missionId,
    };
  }

  sendAudio(pcm) {
    if (this.connectedAt && this.ws?.readyState === WebSocket.OPEN) {
      this.#send({ type: "input_audio_buffer.append", audio: pcm.toString("base64") });
    }
  }

  /** Phone: the callee answered. Concierge: the kiosk media pipeline is ready. */
  begin() {
    if (this.connectedAt) return;
    this.connectedAt = new Date();
    this.meter?.connect(this.connectedAt.getTime());
    if (!this.isAvatar) this.note(this.isInbound ? ANSWER_NOTE : CONNECTED_NOTE);
    else if (this.openingNote) this.note(this.openingNote);
    // On the phone, let the guest say "hello" first; at the kiosk the avatar greets straight away. An agent whose callee
    // stays quiet opens with its introduction only, so the details are not lost while the other side settles in.
    const greet = () => (this.isAgentCall ? this.note(QUIET_LINE, { respond: true }) : this.#send({ type: "response.create" }));
    const delay = this.isAvatar ? 0 : this.isInbound ? ANSWER_DELAY_MS : !this.isAgentCall ? GREETING_DELAY_MS : this.bargeIn ? AGENT_CALL_GREETING_DELAY_MS : REHEARSAL_GREETING_FALLBACK_MS;
    if (!this.floorManaged) this.greetingTimer = setTimeout(greet, delay);
    const { agentCallSeconds, conferenceSeconds } = this.#tuning;
    this.maxDurationTimer = setTimeout(() => {
      this.emit("ui", { type: "notice", message: "Maximum conversation length reached; ending." });
      this.emit("hangup");
    }, (this.isAgentCall ? (this.session.conference ? conferenceSeconds : agentCallSeconds) : config.maxCallSeconds) * 1000);
    this.#touch();
    crm.updateConversation(this.id, (c) => (c.connectedAt = this.connectedAt.toISOString())).catch(() => {});
  }

  // Walk-up visitors who leave without saying goodbye end the session after a quiet period.
  #touch() {
    if (!this.isAvatar) return;
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      // Admin › AI control center's advisor counts the avatar's sessions that ended in silence.
      if (this.meter) this.meter.reason = "idle";
      this.emit("ui", { type: "notice", message: "No one has spoken for a while; closing the session." });
      this.emit("hangup");
    }, this.#tuning.avatarIdleSeconds * 1000);
  }

  async #bindGuest(guestId) {
    this.guestId = guestId;
    this.callerMatched = false;
    const guest = crm.get(guestId);
    this.#send({ type: "session.update", session: { instructions: buildInstructions(guest, this.purpose, this.channel, this.#callerContext()) } });
    this.emit("ui", { type: "guest.identified", guestId, name: fullName(guest) });
    await crm.updateConversation(this.id, (c) => Object.assign(c, { guestId, guestName: fullName(guest) }));
  }

  #callerContext() {
    return { caller: this.caller, callerMatched: this.callerMatched, passport: passportCheckIn() };
  }

  /** The visitor was identified outside the conversation (a passport scan at the kiosk): the agent now has their record. */
  async identify(guestId) {
    if (this.finished || !crm.get(guestId)) return;
    if (this.guestId !== guestId) await this.#bindGuest(guestId);
  }

  #send(event) {
    if (event.type === "response.create") this.replyRequestedAt = Date.now();
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(event));
  }

  /** Tells the agent what happened on the call (someone joined, left or did not answer); optionally asks it to react. */
  note(text, { respond = false } = {}) {
    this.#send({ type: "conversation.item.create", item: { type: "message", role: "system", content: [{ type: "input_text", text }] } });
    if (!respond) return;
    if (this.responding) this.nudgeAfterResponse = true;
    else this.#send({ type: "response.create" });
  }

  /** A third person is joining: pin English transcription (a partner's accent is otherwise transcribed as another language). */
  useThreeWayTranscription() {
    const guest = this.guestId ? crm.get(this.guestId) : null;
    if (guest?.language !== "en") return;
    const partner = this.conference.parties.partner;
    const names = [this.session.agent.name, this.session.contact.name, partner.name, partner.organisation, config.hotel.name].join(", ");
    this.#send({ type: "session.update", session: { input_audio_transcription: { model: config.voiceLive.transcribeModel, language: "en", prompt: `A phone call between ${names}.` } } });
  }

  #entry(id, role) {
    if (!this.transcript.has(id)) {
      const at = (role === "guest" && this.speechStarts.get(id)) || new Date();
      const partner = role === "guest" && this.speechSpeakers.get(id) === "partner";
      const entry = { id, role: partner ? "participant" : role, text: "", at: at.toISOString(), ...(partner ? { speaker: this.conference.nameOf("partner") } : {}) };
      this.transcript.set(id, entry);
      this.emit("ui", { type: "transcript.start", id, role: entry.role, at: entry.at, speaker: entry.speaker ?? null });
    }
    return this.transcript.get(id);
  }

  // In rehearsals every voice on the line is an AI stand-in whose own words are exact (standInSaid); this agent's
  // transcription of them over a lossy ACS line is not, so it is not shown.
  get #standInsOnly() {
    return this.standInWords || Boolean(this.conference?.rehearsal);
  }

  /** A line spoken by an AI stand-in on this call, as the stand-in said it. */
  standInSaid(slot, text, startedAt) {
    const partner = slot === "partner";
    const id = `standin-${(this.standInLines = (this.standInLines ?? 0) + 1)}`;
    const entry = { id, role: partner ? "participant" : "guest", text: clean(text), at: new Date(startedAt).toISOString(), ...(partner ? { speaker: this.conference.nameOf("partner") } : {}) };
    if (!entry.text) return;
    this.transcript.set(id, entry);
    this.emit("ui", { type: "transcript.start", id, role: entry.role, at: entry.at, speaker: entry.speaker ?? null });
    this.emit("ui", { type: "transcript.done", id, role: entry.role, text, speaker: entry.speaker ?? null });
  }

  /** One Voice Live server event (each message on the session's socket). */
  onServerEvent(event) {
    switch (event.type) {
      case "session.updated":
        this.emit("ready");
        break;
      case "input_audio_buffer.speech_started": {
        clearTimeout(this.greetingTimer);
        this.hearing = true;
        const who = this.conference?.speakerAt(Date.now()) ?? null;
        if (event.item_id) {
          this.speechStarts.set(event.item_id, new Date());
          if (who) this.speechSpeakers.set(event.item_id, who);
        }
        this.#touch();
        if (!this.isAvatar && this.bargeIn && !this.openingGuard) this.emit("clear-audio");
        this.emit("ui", { type: "guest.speaking", speaking: true, who });
        break;
      }
      case "input_audio_buffer.speech_stopped":
        this.hearing = false;
        this.emit("ui", { type: "guest.speaking", speaking: false });
        break;
      case "input_audio_buffer.committed":
        this.emit("committed");
        break;
      case "conversation.item.created":
        if (event.item?.role === "user" && event.item.type === "message" && !this.#standInsOnly) this.#entry(event.item.id, "guest");
        break;
      case "conversation.item.input_audio_transcription.completed": {
        this.meter?.transcription(event.usage);
        const text = (event.transcript ?? "").trim();
        if (text) this.heardAt = Date.now();
        if (this.#standInsOnly) break;
        const entry = this.#entry(event.item_id, "guest");
        entry.text = text;
        this.emit("ui", { type: "transcript.done", id: entry.id, role: entry.role, text: entry.text, speaker: entry.speaker ?? null });
        break;
      }
      case "conversation.item.input_audio_transcription.failed": {
        // Close the line (an empty line is not shown or saved) rather than leave it "speaking" for the rest of the call.
        console.warn("[voice] transcription failed:", event.error?.message ?? "unknown error");
        if (this.#standInsOnly || !this.transcript.has(event.item_id)) break;
        const entry = this.transcript.get(event.item_id);
        this.emit("ui", { type: "transcript.done", id: entry.id, role: entry.role, text: entry.text, speaker: entry.speaker ?? null });
        break;
      }
      case "response.created":
        this.responding = true;
        this.replyRequestedAt = 0;
        this.replyAudio = { firstAt: null, ms: 0 };
        this.reply = { text: "", cut: false, itemId: null };
        break;
      case "response.output_item.added":
        if (event.item?.type === "message") this.#entry(event.item.id, "agent");
        if (event.item?.type === "function_call") this.functionNames.set(event.item.call_id, event.item.name);
        break;
      case "response.audio_transcript.delta": {
        if (this.reply?.cut) break;
        const delta = (event.delta ?? "").replace(/\uFFFD/g, "");
        if (this.reply) {
          this.reply.text += delta;
          const loop = runaway(this.reply.text);
          if (loop) {
            this.#cutReply(event.item_id, loop);
            break;
          }
        }
        this.emit("ui", { type: "transcript.delta", id: event.item_id, delta });
        break;
      }
      case "response.audio_transcript.done": {
        // A reply cut off for looping already has its line (#cutReply).
        if (this.reply?.cut && this.reply.itemId === event.item_id) break;
        const entry = this.#entry(event.item_id, "agent");
        entry.text = clean(event.transcript);
        this.emit("ui", { type: "transcript.done", id: entry.id, role: "agent", text: entry.text });
        this.conference?.onAgentTurn(entry.text);
        break;
      }
      case "response.audio.delta": {
        if (this.reply?.cut) break;
        const pcm = Buffer.from(event.delta, "base64");
        if (this.replyAudio) {
          this.replyAudio.firstAt ??= Date.now();
          this.replyAudio.ms += pcm.length / PCM_BYTES_PER_MS;
        }
        this.conference?.agentAudio(pcm.length);
        this.emit("audio", pcm);
        break;
      }
      case "response.video.delta":
        this.emit("video", Buffer.from(event.delta, "base64"));
        break;
      case "session.avatar.switch_to_speaking":
        this.avatarSpeaking = true;
        this.emit("ui", { type: "agent.speaking", speaking: true });
        break;
      case "session.avatar.switch_to_idle":
        if (!this.avatarSpeaking) break;
        this.avatarSpeaking = false;
        this.emit("ui", { type: "agent.speaking", speaking: false });
        this.#touch();
        // The avatar finishes speaking well after response.done; only now is the goodbye complete.
        if (this.hangupWhenIdle) this.emit("hangup");
        break;
      case "response.function_call_arguments.done":
        this.#runTool(event.call_id, event.name ?? this.functionNames.get(event.call_id), event.arguments);
        break;
      case "response.done":
        telemetry.tokens("voicelive", event.response?.usage);
        this.meter?.response(event.response?.usage);
        this.#onResponseDone(event.response).catch((error) => console.error("[voice] response handling failed:", error.message));
        break;
      case "error":
        // A response.create that raced a reply Voice Live had already started: harmless, the agent is answering anyway.
        if (event.error?.code === "conversation_already_has_active_response" || /already has an active response/i.test(event.error?.message ?? "")) {
          this.replyRequestedAt = 0;
          console.log("[voice] response request skipped: a reply is already in progress");
          break;
        }
        // A loop caught on a reply's last words: the reply had already ended when its cancel arrived.
        if (event.error?.code === "response_cancel_not_active") break;
        console.error("[voice] Voice Live error:", event.error?.message);
        this.emit("ui", { type: "error", message: event.error?.message ?? "Voice Live error" });
        break;
    }
  }

  /**
   * The reply is stuck in a loop: cancel it (Voice Live stops its words and audio at once), drop what is still queued
   * on the line, show what was said before the loop, and ask for the reply again (the loop is forgotten when the
   * response ends, #onResponseDone).
   */
  #cutReply(itemId, loop) {
    Object.assign(this.reply, { cut: true, itemId });
    this.#send({ type: "response.cancel" });
    if (!this.isAvatar) this.emit("clear-audio");
    this.conference?.agentCut();
    this.runaways = (this.runaways ?? 0) + 1;
    console.warn(`[voice] call ${this.id.slice(0, 8)}: cut off a reply stuck repeating "${loop.unit}" (${loop.times} times; ${this.runaways} this call)`);
    const entry = this.#entry(itemId, "agent");
    entry.text = loop.kept;
    this.emit("ui", { type: "transcript.done", id: entry.id, role: "agent", text: entry.text });
    if (this.runaways <= RUNAWAY_RETRIES && !this.ending) this.note(RUNAWAY_NOTE, { respond: true });
    else this.conference?.onAgentTurn(entry.text, { cut: true });
  }

  #runTool(callId, name, rawArguments) {
    if (this.toolResults.has(callId)) return;
    const uiId = `tool-${callId}`;
    const action = { id: uiId, name, status: "running", label: toolDoing(name, rawArguments), at: new Date().toISOString() };
    this.actions.set(uiId, action);
    this.emit("ui", { type: "tool", ...action });
    const ctx = { guestId: this.guestId, callId: this.id, channel: this.channel, workflowId: this.workflowId, caller: this.caller, bindGuest: (id) => this.#bindGuest(id), heard: () => [...this.transcript.values()].filter((entry) => entry.role === "guest") };
    const run = (async () => {
      let args;
      try {
        args = rawArguments ? JSON.parse(rawArguments) : {};
      } catch {
        return { output: { error: INTERRUPTED }, label: `${name} was cut off; retrying`, failed: true };
      }
      // Agent calls run the workflow's own tools; end_call is shared by every conversation, and adding or removing a
      // participant is call control on this live call.
      if (this.isAgentCall && ["add_to_call", "remove_from_call"].includes(name)) {
        const refused = name === "add_to_call" ? await workflows.conferenceGate(this.workflowId, this.taskId) : null;
        if (refused) return refused;
        return this.conference ? this.conference.tool(name, args) : { output: { error: "No one can be added to this call." }, label: `${name} is not available on this call`, failed: true };
      }
      if (this.isAgentCall && name !== "end_call") return workflows.runTool(this.workflowId, this.taskId, name, args);
      if (this.staff && name !== "end_call") return runStaffTool(name, this.staff, args);
      return runConciergeTool(name, ctx, args);
    })()
      .catch((error) => {
        console.error(`[voice] tool ${name} failed:`, error.message);
        return { output: { error: "The system could not complete this. Apologise and offer help from the front desk." }, label: `${name} failed`, failed: true };
      })
      .then((result) => {
        Object.assign(action, { status: result.failed ? "error" : "done", label: result.label, detail: result.detail ?? null, crm: Boolean(result.crm), handoff: Boolean(result.handoff) });
        this.emit("ui", { type: "tool", ...action });
        // A tool can ask the kiosk's screen to do something (open the passport scanner).
        if (result.ui) this.emit("ui", result.ui);
        if (result.end) this.ending = result.end;
        return result.output;
      });
    this.toolResults.set(callId, run);
  }

  // Answer every function call of a response together, then continue once (see memory notes on Voice Live).
  async #onResponseDone(response) {
    this.responding = false;
    // A reply cut off for looping leaves the model's memory, so it cannot pick the loop up again.
    if (this.reply?.cut && this.reply.itemId) this.#send({ type: "conversation.item.delete", item_id: this.reply.itemId });
    this.reply = null;
    const items = response?.output ?? [];
    const spoke = items.some((item) => item.type === "message");
    // The opening has been generated; once it has also been heard, the caller can interrupt. (Voice Live creates audio
    // faster than it plays, and a "Hello?" said over the opening is only reported after it.)
    if (this.openingGuard && spoke && !this.openingTimer) {
      const heardAt = (this.replyAudio?.firstAt ?? Date.now()) + (this.replyAudio?.ms ?? 0) + OPENING_PLAYOUT_MS;
      this.openingTimer = setTimeout(() => {
        if (this.finished) return;
        this.openingGuard = false;
        this.#send({ type: "session.update", session: { turn_detection: this.#turnDetection() } });
      }, Math.max(0, heardAt - Date.now()));
    }
    // When the caller talks over a reply, the response is cancelled and can end half-way through a function call.
    // Only calls whose arguments completed may run; the model is told the others did nothing, so it can call again.
    const calls = [];
    for (const item of items.filter((i) => i.type === "function_call")) {
      if (this.toolResults.has(item.call_id) || item.status === "completed") calls.push(item);
      else this.#send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: item.call_id, output: JSON.stringify({ error: INTERRUPTED }) } });
    }
    if (calls.length) {
      for (const call of calls) this.#runTool(call.call_id, call.name, call.arguments);
      this.toolsRunning = true;
      // On calls that can become three-way calls a tool can take a while (removing a partner waits for their goodbye).
      // Speech meanwhile is still heard, but must not start a reply before the results are in: the model would repeat
      // the call.
      if (this.conference) this.#send({ type: "session.update", session: { turn_detection: this.#turnDetection({ autoReply: false }) } });
      const outputs = await Promise.all(calls.map((call) => this.toolResults.get(call.call_id)));
      this.toolsRunning = false;
      if (this.conference) this.#send({ type: "session.update", session: { turn_detection: this.#turnDetection() } });
      calls.forEach((call, i) =>
        this.#send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: call.call_id, output: JSON.stringify(outputs[i]) } }),
      );
    }

    if (this.ending) {
      if (spoke || this.saidGoodbye) {
        if (!this.isAvatar) return void this.emit("hangup");
        this.hangupWhenIdle = true;
        this.goodbyeTimer ??= setTimeout(() => this.emit("hangup"), AVATAR_GOODBYE_FALLBACK_MS);
      } else {
        this.saidGoodbye = true;
        this.#send({
          type: "response.create",
          response: { instructions: "The guest is still here. Say one short, warm goodbye sentence. Do not mention ending the conversation.", tool_choice: "none" },
        });
      }
      return;
    }
    const continues = calls.length && response.status === "completed";
    if (continues) this.#send({ type: "response.create" });
    // A call-system note arrived while the agent was speaking: let it react now.
    if (this.nudgeAfterResponse) {
      this.nudgeAfterResponse = false;
      if (!continues) this.#send({ type: "response.create" });
      return;
    }
    if (!continues) this.emit("turn.done");
  }

  #stopTimers() {
    for (const timer of [this.greetingTimer, this.maxDurationTimer, this.idleTimer, this.goodbyeTimer, this.openingTimer]) clearTimeout(timer);
  }

  #record(extra = {}) {
    const guest = this.guestId ? crm.get(this.guestId) : null;
    return {
      id: this.id,
      channel: this.channel,
      status: "live",
      guestId: this.guestId,
      guestName: guest ? fullName(guest) : null,
      purpose: this.purpose,
      purposeLabel: this.isAgentCall ? this.session.call.title : PURPOSES[this.purpose].label,
      simulated: this.simulated,
      // A demo scenario rehearsed with an AI voice playing the guest.
      aiGuest: !this.isAgentCall && this.counterpart === "ai",
      agentName: this.isAgentCall ? this.session.agent.name : AGENTS.concierge.name,
      agentKey: this.isAgentCall ? this.session.agent.key : "concierge",
      counterpart: this.isAgentCall ? `${this.session.contact.name}${this.counterpart === "ai" ? " (AI stand-in)" : ""}` : null,
      counterpartRole: this.isAgentCall ? this.session.contact.role : null,
      caller: this.isInbound ? this.caller : null,
      workflowId: this.workflowId,
      models: { voice: config.voiceLive.model, notes: config.chat.deployment || null, avatar: this.isAvatar ? config.voiceLive.avatarCharacter : null },
      startedAt: this.startedAt.toISOString(),
      connectedAt: this.connectedAt?.toISOString() ?? null,
      endedAt: null,
      durationSec: 0,
      outcome: null,
      summary: "",
      endReason: null,
      transcript: [],
      actions: [],
      recording: null,
      conference: null,
      aiNotes: null,
      ...extra,
    };
  }

  abort() {
    this.finished = true;
    this.#stopTimers();
    this.ws?.close();
    this.meter?.end();
    crm.updateConversation(this.id, (c) => Object.assign(c, { status: "failed", endedAt: new Date().toISOString(), outcome: "not_connected" })).catch(() => {});
    // The AI session never started (e.g. the Azure sign-in expired, or AI was switched off for agents' calls): that is
    // not the callee failing to answer. A refusal says why.
    if (this.isAgentCall) workflows.callNotStarted(this.workflowId, this.taskId, this.refused?.message ?? null).catch(() => {});
  }

  async finish({ endReason } = {}) {
    if (this.finished) return;
    this.finished = true;
    this.#stopTimers();
    this.ws?.close();
    this.meter?.end();

    const endedAt = new Date();
    const transcript = [...this.transcript.values()].filter((entry) => entry.text).sort((a, b) => a.at.localeCompare(b.at));
    const guest = this.guestId ? crm.get(this.guestId) : null;
    const fallbackOutcome = this.connectedAt ? "ended_by_guest" : "not_connected";
    const final = {
      status: "completed",
      guestId: this.guestId,
      guestName: guest ? fullName(guest) : null,
      endedAt: endedAt.toISOString(),
      durationSec: this.connectedAt ? Math.round((endedAt - this.connectedAt) / 1000) : 0,
      outcome: this.ending?.outcome ?? fallbackOutcome,
      summary: this.ending?.summary ?? (this.connectedAt ? "" : `Did not connect${endReason ? ` (${endReason})` : ""}.`),
      endReason: endReason ?? null,
      transcript,
      actions: [...this.actions.values()],
    };
    let record;
    try {
      // Merge, so a recording uploaded while the session was closing is kept.
      record = await crm.updateConversation(this.id, (c) => Object.assign(c, final));
    } catch (error) {
      console.error("[voice] could not save the conversation:", error.message);
      return;
    }

    // Multi-agent hand-offs: missions created during this conversation start now; an agent call also moves its own mission on.
    const next = this.isAgentCall ? workflows.callFinished(this.workflowId, this.taskId, record).then(() => workflows.releaseHandoffs(this.id)) : workflows.releaseHandoffs(this.id);
    next.catch((error) => console.error("[workflow] hand-off failed:", error.message));

    if (record && config.chat.deployment && transcript.length > 1) {
      writeConversationNotes(record).catch((error) => console.error("[voice] AI summary failed:", error.message));
    }
  }
}

/** The AI brief of a finished call or avatar session (headline, summary, sentiment, next actions), saved on its record. */
export async function writeConversationNotes(record) {
  const speaker = (entry) => (entry.role === "agent" ? record.agentName : (entry.speaker ?? record.counterpart ?? record.guestName ?? "Visitor"));
  const dialogue = record.transcript.map((entry) => `${speaker(entry)}: ${entry.text}`).join("\n");
  const actions = record.actions.filter((a) => a.status === "done").map((a) => `- ${a.label}${a.detail ? ` (${a.detail})` : ""}`).join("\n");
  const partner = record.conference?.partner;
  const threeWay = partner?.joinedClock ? `; ${record.agentName} added ${partner.name} (${partner.role}, ${partner.organisation}) to make it a three-way call` : "";
  const channel = { concierge: "walk-up avatar concierge in the lobby", inbound: "incoming phone call to the hotel", agent: `outbound call from the hotel's AI agent ${record.agentName} to ${record.counterpart} (${record.counterpartRole})${threeWay}` }[record.channel] ?? "outbound phone call";
  const note = wordingNote(config.hotel.vocab, config.hotel.name);
  const notes = await chatJson([
    {
      role: "system",
      content: `${say('You write the post-conversation brief for a luxury hotel team, from an AI concierge conversation. Return JSON: {"headline": string (max 8 words), "summary": string (2-3 sentences), "sentiment": "positive"|"neutral"|"negative", "languages": string[], "topics": string[] (max 5, 1-3 words each), "keyPoints": string[] (max 4), "commitments": string[] (what the AI arranged or promised, max 4), "nextActions": string[] (max 3, concrete tasks for hotel staff)}. Write in English. Be factual; only use what is in the transcript and the system actions.')}${note ? `\n\n${note}` : ""}`,
    },
    {
      role: "user",
      content: `Channel: ${channel}. Guest: ${record.guestName ?? "not identified"}. Purpose: ${record.purposeLabel}.\nSystem actions:\n${actions || "- none"}\nTranscript:\n${dialogue}`,
    },
  ]);
  await crm.updateConversation(record.id, (c) => (c.aiNotes = { ...notes, model: config.chat.deployment, createdAt: new Date().toISOString() }));
}
