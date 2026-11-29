import { accessHeaders, viewAsId } from "../components/access/accessStore.js";

const MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];

/**
 * Records a conversation in stereo from Web Audio nodes: left = AI agent, right = guest.
 * Stop it BEFORE closing the AudioContext, otherwise the last second is lost.
 */
export class ConversationRecorder {
  constructor(context) {
    this.context = context;
    this.merger = context.createChannelMerger(2);
    this.destination = context.createMediaStreamDestination();
    this.merger.connect(this.destination);
  }

  connectAgent(node) {
    node.connect(this.merger, 0, 0);
  }

  connectGuest(node) {
    node.connect(this.merger, 0, 1);
  }

  start() {
    if (this.recorder) return;
    const mimeType = MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    this.recorder = new MediaRecorder(this.destination.stream, { mimeType, audioBitsPerSecond: 96_000 });
    this.chunks = [];
    this.recorder.ondataavailable = ({ data }) => data.size && this.chunks.push(data);
    this.recorder.start(1000);
    this.startedAt = new Date();
  }

  get active() {
    return this.recorder?.state === "recording";
  }

  stop() {
    if (!this.recorder || this.recorder.state === "inactive") return Promise.resolve(null);
    this.durationSec = (Date.now() - this.startedAt.getTime()) / 1000;
    return new Promise((resolve) => {
      this.recorder.onstop = () => resolve(new Blob(this.chunks, { type: this.recorder.mimeType }));
      this.recorder.stop();
    });
  }

  async upload(conversationId, blob) {
    if (!blob || blob.size < 2048) return null;
    const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/recording`, {
      method: "POST",
      headers: {
        "Content-Type": blob.type.split(";")[0],
        "x-recording-started-at": this.startedAt.toISOString(),
        "x-recording-duration": String(this.durationSec),
        ...accessHeaders(),
      },
      body: blob,
    });
    if (!response.ok) throw new Error(`Recording upload failed (HTTP ${response.status})`);
    return response.json();
  }
}

/** RMS level (0..1) of any audio node, read on demand for animations. */
export function levelMeter(context, node) {
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.5;
  node.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return () => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const value of samples) sum += value * value;
    return Math.min(1, Math.sqrt(sum / samples.length) * 5);
  };
}

/** Opens /ws/agent and resolves once the server's AI session is ready. */
export function openAgentSocket(params, { onJson, onBinary, onClose }) {
  return new Promise((resolve, reject) => {
    // A WebSocket cannot carry headers: the person the console views as goes in the address.
    const as = viewAsId();
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/agent?${new URLSearchParams(as ? { ...params, as } : params)}`);
    ws.binaryType = "arraybuffer";
    let ready = false;
    ws.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer) return onBinary(data);
      const event = JSON.parse(data);
      if (event.type === "session.ready") {
        ready = true;
        return resolve({ ws, callId: event.callId });
      }
      if (event.type === "error" && !ready) return reject(new Error(event.message));
      onJson(event);
    };
    ws.onclose = () => {
      if (!ready) reject(new Error("The AI session could not be started."));
      else onClose?.();
    };
  });
}
