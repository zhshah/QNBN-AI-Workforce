// 16-bit PCM at 24 kHz: 20 ms = 960 bytes.
export const FRAME_MS = 20;
export const FRAME_BYTES = 960;
// A real-time source (the phone line) never queues more than this: old audio is dropped rather than heard late.
const MAX_LIVE_BYTES = FRAME_BYTES * 10;

function take(party) {
  const frame = Buffer.alloc(FRAME_BYTES);
  let offset = 0;
  while (offset < FRAME_BYTES && party.queue.length) {
    const head = party.queue[0];
    const count = Math.min(head.length, FRAME_BYTES - offset);
    head.copy(frame, offset, 0, count);
    offset += count;
    party.queued -= count;
    if (count === head.length) party.queue.shift();
    else party.queue[0] = head.subarray(count);
  }
  return offset ? frame : null;
}

/** The sum of every frame except `skip`'s own: silence when nobody else is speaking. */
export function mix(frames, skip = null) {
  const out = Buffer.alloc(FRAME_BYTES);
  for (const [name, frame] of frames) {
    if (name === skip || !frame) continue;
    for (let i = 0; i < FRAME_BYTES; i += 2) out.writeInt16LE(Math.max(-32768, Math.min(32767, out.readInt16LE(i) + frame.readInt16LE(i))), i);
  }
  return out;
}

/**
 * The app's own conference bridge for calls with AI voices: every 20 ms each party hears the mix of everyone else.
 * AI voices arrive in bursts, faster than real time, and play out at real-time pace; the phone line arrives in real
 * time. onFrame sees each tick's frames (null = silent), for the recording and the consoles.
 */
export class Mixer {
  #parties = new Map();

  constructor(onFrame = null) {
    this.onFrame = onFrame;
  }

  /** `sink` receives what this party hears; `live` marks a real-time source (the phone line). */
  add(name, { sink = null, live = false } = {}) {
    this.#parties.set(name, { sink, live, queue: [], queued: 0 });
  }

  remove(name) {
    this.#parties.delete(name);
  }

  push(name, pcm) {
    const party = this.#parties.get(name);
    if (!party) return;
    party.queue.push(pcm);
    party.queued += pcm.length;
    while (party.live && party.queued > MAX_LIVE_BYTES) party.queued -= party.queue.shift().length;
  }

  /** Drops what has not been played yet (the speaker was interrupted). */
  clear(name) {
    const party = this.#parties.get(name);
    if (party) Object.assign(party, { queue: [], queued: 0 });
  }

  idle(name) {
    return !(this.#parties.get(name)?.queued > 0);
  }

  start() {
    const startedAt = performance.now();
    let ticks = 0;
    // Paced by elapsed time: timers fire late, and a late tick must not slow the line down.
    this.timer = setInterval(() => {
      const due = Math.floor((performance.now() - startedAt) / FRAME_MS);
      for (; ticks < due; ticks++) this.#tick();
    }, FRAME_MS / 2);
  }

  stop() {
    clearInterval(this.timer);
  }

  #tick() {
    const frames = new Map();
    for (const [name, party] of this.#parties) frames.set(name, take(party));
    for (const [name, party] of this.#parties) party.sink?.(mix(frames, name));
    this.onFrame?.(frames);
  }
}
