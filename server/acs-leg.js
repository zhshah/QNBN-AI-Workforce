import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { CallAutomationClient } from "@azure/communication-call-automation";
import { acsMissing, config } from "./config.js";
import { credential } from "./azure.js";
import { telemetry } from "./telemetry.js";

// ACS media streaming: 16-bit PCM, 24 kHz, mono, in 20 ms frames until ACS announces its frame size.
const FRAME_BYTES = 960;
// ACS opens the media stream as the call connects; a call whose stream never arrives is hung up.
const MEDIA_TIMEOUT_MS = 15_000;
// ACS opens the media stream only once the call is answered: when its CallConnected event has not come this long after
// the stream did (a webhook lost on the way), the stream itself shows the call is up and the agent starts.
const CONNECT_GRACE_MS = 3_000;
// How long a participant being added to a call is rung.
const INVITE_TIMEOUT_S = 45;

const legs = new Map();
// Made again for another endpoint (Admin › Communications): a call in progress keeps the connection it has.
let client = null;
const automation = () => {
  if (!config.acs.endpoint) throw Object.assign(new Error(`No phone call: ${acsMissing()}`), { status: 409 });
  if (client?.endpoint !== config.acs.endpoint) client = { endpoint: config.acs.endpoint, sdk: new CallAutomationClient(config.acs.endpoint, credential) };
  return client.sdk;
};
const digits = (value) => String(value ?? "").replace(/[^\d]/g, "");
// A participant in a Call Automation event: { phoneNumber: { value } }, or "4:+14255550123" as its raw ID.
const phoneOf = (identifier) => digits(identifier?.phoneNumber?.value ?? (String(identifier?.rawId ?? "").startsWith("4:") ? identifier.rawId.slice(2) : ""));

/** Declines a call to the organisation's number (an IncomingCall event) instead of answering it: the caller hears busy. */
export function rejectIncoming(incomingCallContext, reason = "busy") {
  return telemetry.time("acs-calls", "reject", () => automation().rejectCall(incomingCallContext, { callRejectReason: reason }));
}

/**
 * One call of this app over Azure Communication Services (Call Automation): a call to the hotel it answered, or a call
 * it placed from the hotel's number. ACS streams the call's audio both ways over a WebSocket to this app.
 * Emits "media" (the stream connected), "connected" (the call connected), "audio" (pcm, silent), "disconnected",
 * "failed" (reason), "participant" ({ phone, state, reason }) and "participants" (phone digits of everyone on the call).
 */
export class AcsLeg extends EventEmitter {
  constructor(label) {
    super();
    this.id = randomUUID();
    this.label = label;
    this.frameBytes = FRAME_BYTES;
    legs.set(this.id, this);
  }

  get #callbackUrl() {
    return `https://${config.callbackHost}/api/acs/callbacks?leg=${this.id}`;
  }

  get #media() {
    return {
      transportType: "websocket",
      transportUrl: `wss://${config.callbackHost}/ws/acs-media?leg=${this.id}`,
      contentType: "audio",
      audioChannelType: "mixed",
      startMediaStreaming: true,
      enableBidirectional: true,
      audioFormat: "pcm24KMono",
    };
  }

  /** Answers a call to the hotel's number (an IncomingCall event). */
  async answer(incomingCallContext) {
    this.#expectMedia();
    const result = await telemetry.time("acs-calls", "answer", () => automation().answerCall(incomingCallContext, this.#callbackUrl, { mediaStreamingOptions: this.#media, operationContext: this.id }));
    this.connection = result.callConnection;
  }

  /** Calls a phone number from the hotel's number. */
  async dial(phone) {
    if (!config.acs.callerId) throw Object.assign(new Error("No phone number to call from yet: choose one in Admin › Communications › Phone numbers"), { status: 409 });
    const invite = { targetParticipant: { phoneNumber: phone }, sourceCallIdNumber: { phoneNumber: config.acs.callerId } };
    const result = await telemetry.time("acs-calls", "dial", () => automation().createCall(invite, this.#callbackUrl, { mediaStreamingOptions: this.#media, operationContext: this.id }));
    this.connection = result.callConnection;
  }

  /** Brings another phone into the call (a three-way call). */
  addParticipant(phone) {
    return telemetry.time("acs-calls", "add participant", () => this.connection.addParticipant({ targetParticipant: { phoneNumber: phone }, sourceCallIdNumber: { phoneNumber: config.acs.callerId } }, { invitationTimeoutInSeconds: INVITE_TIMEOUT_S, operationContext: `${this.id}:partner` }));
  }

  removeParticipant(phone) {
    return telemetry.time("acs-calls", "remove participant", () => this.connection.removeParticipant({ phoneNumber: phone }));
  }

  async hangUp() {
    if (this.hungUp || !this.connection) return;
    this.hungUp = true;
    // A call that already ended cannot be hung up again: nothing to report.
    await this.connection.hangUp(true).catch((error) => console.warn(`${this.label} hang-up: ${error.message}`));
  }

  send(pcm) {
    this.#send({ Kind: "AudioData", AudioData: { Data: pcm.toString("base64") }, StopAudio: null });
  }

  /** Drops what ACS has buffered but not yet played (the caller talked over the agent). */
  stopAudio() {
    this.#send({ Kind: "StopAudio", AudioData: null, StopAudio: {} });
  }

  attach(socket) {
    clearTimeout(this.mediaTimer);
    this.socket = socket;
    socket.on("message", (data) => this.#onMedia(data));
    socket.on("close", () => this.emit("media-closed"));
    this.emit("media");
    if (this.connected) return;
    this.connectTimer = setTimeout(() => {
      if (this.connected || this.closed) return;
      console.warn(`${this.label} no CallConnected event from ACS: the call's audio stream shows it is up, so the agent starts`);
      this.connected = true;
      this.emit("connected");
    }, CONNECT_GRACE_MS);
  }

  onEvents(events) {
    for (const event of Array.isArray(events) ? events : [events]) {
      const type = String(event?.type ?? "").replace("Microsoft.Communication.", "");
      const data = event?.data ?? {};
      const reason = data.resultInformation?.message ?? null;
      if (type === "CallConnected") {
        clearTimeout(this.connectTimer);
        this.connected = true;
        this.#expectMedia();
        this.emit("connected");
      } else if (type === "CallDisconnected") this.emit("disconnected", reason);
      else if (["CreateCallFailed", "AnswerFailed", "MediaStreamingFailed"].includes(type)) this.emit("failed", `${type}${reason ? `: ${reason}` : ""}`);
      else if (type === "AddParticipantSucceeded") this.emit("participant", { phone: phoneOf(data.participant), state: "Connected" });
      else if (type === "AddParticipantFailed") this.emit("participant", { phone: phoneOf(data.participant), state: "Disconnected", reason: reason ?? "did not answer" });
      else if (type === "RemoveParticipantSucceeded") this.emit("participant", { phone: phoneOf(data.participant), state: "Disconnected" });
      else if (type === "ParticipantsUpdated") this.emit("participants", (data.participants ?? []).map((p) => phoneOf(p.identifier ?? p)).filter(Boolean));
    }
  }

  close() {
    this.closed = true;
    clearTimeout(this.mediaTimer);
    clearTimeout(this.connectTimer);
    legs.delete(this.id);
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.close();
  }

  #expectMedia() {
    if (this.socket || this.mediaTimer) return;
    this.mediaTimer = setTimeout(() => this.emit("failed", "the call's audio stream did not connect"), MEDIA_TIMEOUT_MS);
  }

  #send(message) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  #onMedia(data) {
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }
    const kind = message.kind ?? message.Kind;
    if (kind === "AudioMetadata") {
      const length = Number((message.audioMetadata ?? message.AudioMetadata)?.length);
      if (length > 0 && length <= 48_000) this.frameBytes = length;
      return;
    }
    const audio = kind === "AudioData" ? (message.audioData ?? message.AudioData) : null;
    if (!audio) return;
    const base64 = audio.data ?? audio.Data;
    const silent = Boolean(audio.silent ?? audio.Silent);
    // Silence still reaches the AI: its turn detection hears the caller stop talking in it.
    const pcm = base64 ? Buffer.from(base64, "base64") : silent ? Buffer.alloc(this.frameBytes) : null;
    if (pcm?.length) this.emit("audio", pcm, silent && !base64);
  }
}

/** The media WebSocket ACS opened for a call of this app (its token is already verified). */
export function connectLegMedia(socket, url) {
  const leg = legs.get(url.searchParams.get("leg") ?? "");
  if (!leg || leg.socket || leg.closed) return void socket.close(1008, "Unknown call");
  leg.attach(socket);
}

/** Mid-call events from ACS (the token is already verified). */
export function legEvents(legId, events) {
  legs.get(legId ?? "")?.onEvents(events);
}
