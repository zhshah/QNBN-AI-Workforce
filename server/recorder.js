import fs from "node:fs/promises";
import path from "node:path";
import { crm, RECORDINGS_DIR } from "./crm.js";

// Voice Live and ACS media streaming both use 16-bit PCM, 24 kHz, mono.
const SAMPLE_RATE = 24_000;
// Audio from the line arrives every 20 ms; a later chunk within this margin continues the track instead of opening a gap.
const JITTER_MS = 120;

/** A stereo recording made in the app: left = the AI agent as it was heard on the call, right = everyone else. */
export class StereoRecorder {
  #start = 0;
  #other = [];
  #otherSamples = 0;
  #agent = [];

  #at(ms) {
    this.#start ||= ms;
    return Math.max(0, Math.round(((ms - this.#start) * SAMPLE_RATE) / 1000));
  }

  other(pcm, ms) {
    const position = Math.max(this.#otherSamples, this.#at(ms) - (JITTER_MS * SAMPLE_RATE) / 1000);
    this.#other.push({ position, pcm });
    this.#otherSamples = position + pcm.length / 2;
  }

  agent(pcm, ms) {
    this.#agent.push({ position: this.#at(ms), pcm });
  }

  /** The agent was interrupted: what had not been played yet was never heard. */
  cutAgent(ms) {
    const cut = this.#at(ms);
    this.#agent = this.#agent.filter((s) => s.position < cut).map((s) => (s.position + s.pcm.length / 2 > cut ? { position: s.position, pcm: s.pcm.subarray(0, (cut - s.position) * 2) } : s));
  }

  toWav() {
    const end = (segments) => segments.reduce((max, s) => Math.max(max, s.position + s.pcm.length / 2), 0);
    const samples = Math.max(end(this.#other), end(this.#agent));
    if (!samples) return null;
    const wav = Buffer.alloc(44 + samples * 4);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + samples * 4, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(2, 22);
    wav.writeUInt32LE(SAMPLE_RATE, 24);
    wav.writeUInt32LE(SAMPLE_RATE * 4, 28);
    wav.writeUInt16LE(4, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(samples * 4, 40);
    for (const [channel, segments] of [[0, this.#agent], [1, this.#other]]) {
      for (const { position, pcm } of segments) {
        for (let i = 0; i + 1 < pcm.length && position + i / 2 < samples; i += 2) wav.writeInt16LE(pcm.readInt16LE(i), 44 + (position + i / 2) * 4 + channel * 2);
      }
    }
    return { wav, durationSec: samples / SAMPLE_RATE };
  }
}

/** Saves a conversation's recording (WAV) and links it to the conversation. Returns whether there was one to save. */
export async function saveRecording(conversationId, recorder, channels) {
  const recording = recorder.toWav();
  if (!recording) return false;
  const file = `${conversationId}.wav`;
  await fs.mkdir(RECORDINGS_DIR, { recursive: true });
  await fs.writeFile(path.join(RECORDINGS_DIR, file), recording.wav);
  await crm.updateConversation(conversationId, (c) => {
    c.recording = {
      url: `/api/recordings/${file}`,
      mimeType: "audio/wav",
      bytes: recording.wav.length,
      startedAt: c.connectedAt,
      durationSec: Math.round(recording.durationSec * 10) / 10,
      channels,
    };
  });
  return true;
}
