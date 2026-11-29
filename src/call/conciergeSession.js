import { ConversationRecorder, levelMeter, openAgentSocket } from "./media.js";
import { GreenScreen } from "./greenScreen.js";

const AVATAR_CODEC = 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';
const MAX_QUEUED_FRAGMENTS = 120;
const LIVE_EDGE_LAG_SEC = 1.5;
const HARD_JUMP_LAG_SEC = 8;
const GOODBYE_TAIL_MS = 1200;

export const avatarSupported = () => typeof MediaSource !== "undefined" && MediaSource.isTypeSupported(AVATAR_CODEC);

/**
 * Walk-up concierge: the visitor talks to the Voice Live avatar through this computer's microphone.
 * Avatar video (fMP4 with the agent's voice inside) streams over /ws/agent into a MediaSource.
 * onEvent receives the live reducer's events, including: live, ended, guest.identified.
 */
export class ConciergeSession {
  constructor({ guestId = null, checkinId = null, container, onEvent }) {
    Object.assign(this, { guestId, checkinId, onEvent });
    // A media element can feed Web Audio only once, so every session gets a fresh <video>.
    this.video = document.createElement("video");
    this.video.playsInline = true;
    // With WebGL the avatar is drawn without its backdrop, in front of the hotel's branded stage.
    const canvas = document.createElement("canvas");
    this.keyer = GreenScreen.create(canvas);
    if (this.keyer) {
      canvas.className = "avatar-video";
      this.video.className = "avatar-source";
      container.replaceChildren(this.video, canvas);
    } else {
      this.video.className = "avatar-video";
      container.replaceChildren(this.video);
    }
    this.queue = [];
    this.handsFree = true;
    this.talking = false;
    this.muted = false;
    this.levels = () => ({ agent: this.agentLevel?.() ?? 0, guest: this.guestLevel?.() ?? 0 });
  }

  async start() {
    this.onEvent({ type: "status", status: "Preparing" });
    try {
      if (!avatarSupported()) throw new Error("This browser cannot play the avatar video (H.264 MediaSource).");
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      this.mic = mic;
      await this.#openAudio(mic);
      this.#openVideo();
      const { ws, callId } = await openAgentSocket(
        { channel: "concierge", ...(this.guestId ? { guestId: this.guestId } : {}), ...(this.checkinId ? { checkin: this.checkinId } : {}), ...(this.keyer ? { keyed: "1" } : {}) },
        {
          onBinary: (data) => this.#queueVideo(data),
          onJson: (event) => (event.type === "agent.hangup" ? this.#endAfterGoodbye() : this.onEvent(event)),
          onClose: () => this.end("connection closed"),
        },
      );
      this.ws = ws;
      this.callId = callId;
      this.onEvent({ type: "session.ready", callId });
      this.ws.send(JSON.stringify({ type: "conversation.start" }));
      this.recorder.start();
      this.onEvent({ type: "live" });
      this.onEvent({ type: "recording", status: "recording" });
    } catch (error) {
      this.onEvent({ type: "error", message: error.name === "NotAllowedError" ? "Microphone access was blocked." : error.message });
      this.onEvent({ type: "ended" });
      this.#cleanup();
    }
  }

  /** Hands-free listens continuously; push-to-talk only sends audio while talking is held. */
  setHandsFree(handsFree) {
    this.handsFree = handsFree;
    this.#applyGate();
  }

  setTalking(talking) {
    this.talking = talking;
    this.#applyGate();
  }

  setMuted(muted) {
    this.muted = muted;
    this.#applyGate();
  }

  async end(reason = "ended at the kiosk") {
    if (this.ending) return;
    this.ending = true;
    clearTimeout(this.goodbyeTimer);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "conversation.end", endReason: reason }));
    this.onEvent({ type: "ended", endReason: reason });
    const blob = await this.recorder?.stop().catch(() => null);
    this.#cleanup();
    if (!blob || !this.callId) return;
    this.onEvent({ type: "recording", status: "uploading" });
    try {
      await this.recorder.upload(this.callId, blob);
      this.onEvent({ type: "recording", status: "saved" });
    } catch (error) {
      this.onEvent({ type: "recording", status: "failed" });
      this.onEvent({ type: "error", message: error.message });
    }
  }

  async #openAudio(mic) {
    const context = new AudioContext({ sampleRate: 24000 });
    this.context = context;
    await context.audioWorklet.addModule("/audio-worklets.js");
    this.recorder = new ConversationRecorder(context);

    // Visitor microphone -> gate (push-to-talk / mute) -> 24 kHz PCM frames -> AI session.
    this.gate = context.createGain();
    context.createMediaStreamSource(mic).connect(this.gate);
    const capture = new AudioWorkletNode(context, "pcm-capture");
    capture.port.onmessage = ({ data }) => this.ws?.readyState === WebSocket.OPEN && this.ws.send(data);
    const silent = context.createGain();
    silent.gain.value = 0;
    this.gate.connect(capture).connect(silent).connect(context.destination);
    this.recorder.connectGuest(this.gate);
    this.guestLevel = levelMeter(context, this.gate);
    this.#applyGate();

    // The avatar's voice is inside the video: route it through Web Audio to the speakers and the recorder.
    const avatarAudio = context.createMediaElementSource(this.video);
    avatarAudio.connect(context.destination);
    this.recorder.connectAgent(avatarAudio);
    this.agentLevel = levelMeter(context, avatarAudio);
    if (context.state === "suspended") await context.resume();
  }

  #applyGate() {
    if (!this.gate) return;
    const open = !this.muted && (this.handsFree || this.talking);
    this.gate.gain.setTargetAtTime(open ? 1 : 0, this.context.currentTime, 0.015);
  }

  #openVideo() {
    const source = new MediaSource();
    this.mediaSource = source;
    this.videoUrl = URL.createObjectURL(source);
    this.video.src = this.videoUrl;
    this.video.muted = false;
    this.video.oncanplay = () => this.video.play().catch(() => this.onEvent({ type: "notice", message: "Click the stage to allow avatar playback." }));
    this.video.addEventListener("playing", () => this.onEvent({ type: "avatar.ready" }), { once: true });
    this.keyer?.play(this.video);
    source.addEventListener(
      "sourceopen",
      () => {
        this.buffer = source.addSourceBuffer(AVATAR_CODEC);
        this.buffer.mode = "segments";
        this.buffer.addEventListener("updateend", () => this.#drainVideo());
        this.#drainVideo();
      },
      { once: true },
    );
  }

  #queueVideo(data) {
    if (this.queue.length >= MAX_QUEUED_FRAGMENTS) {
      this.onEvent({ type: "error", message: "Avatar video cannot keep up with the stream." });
      return void this.end("video overload");
    }
    this.queue.push(data);
    this.#drainVideo();
  }

  #drainVideo() {
    const { buffer, video } = this;
    if (!buffer || buffer.updating || this.mediaSource?.readyState !== "open") return;
    const ranges = buffer.buffered;
    if (ranges.length) {
      const start = ranges.start(0);
      const end = ranges.end(ranges.length - 1);
      this.#skipGap(ranges);
      // Catch up after a network hiccup by playing slightly faster (pitch preserved) instead of
      // skipping; after a long burst, jump but keep the last seconds so a new sentence is not lost.
      const lag = end - video.currentTime;
      if (lag > HARD_JUMP_LAG_SEC) video.currentTime = end - 2.5;
      else video.playbackRate = lag > 4 ? 1.3 : lag > LIVE_EDGE_LAG_SEC ? 1.15 : lag < 0.6 ? 1 : video.playbackRate;
      if (video.currentTime - start > 30) {
        buffer.remove(start, video.currentTime - 10);
        return;
      }
    }
    const next = this.queue.shift();
    if (!next) return;
    try {
      buffer.appendBuffer(next);
    } catch (error) {
      if (error.name !== "QuotaExceededError") throw error;
      this.queue.unshift(next);
    }
  }

  // Timestamp discontinuities leave gaps between buffered ranges; playback would stall at the gap.
  #skipGap(ranges) {
    const t = this.video.currentTime;
    for (let i = 0; i < ranges.length; i++) {
      if (t < ranges.start(i) - 0.05) {
        this.video.currentTime = ranges.start(i);
        return;
      }
      if (t < ranges.end(i) - 0.15) return;
      if (i + 1 < ranges.length) {
        this.video.currentTime = ranges.start(i + 1);
        return;
      }
    }
  }

  // The server signals hang-up once the avatar finished its goodbye; let the last frames play out.
  #endAfterGoodbye() {
    this.onEvent({ type: "notice", message: "The concierge is closing the conversation." });
    this.goodbyeTimer = setTimeout(() => this.end("concierge said goodbye"), GOODBYE_TAIL_MS);
  }

  #cleanup() {
    if (this.cleaned) return;
    this.cleaned = true;
    setTimeout(() => this.ws?.close(), 400);
    for (const track of this.mic?.getTracks() ?? []) track.stop();
    this.video.oncanplay = null;
    this.video.pause();
    this.keyer?.stop();
    if (this.videoUrl) URL.revokeObjectURL(this.videoUrl);
    this.context?.close().catch(() => {});
  }
}
