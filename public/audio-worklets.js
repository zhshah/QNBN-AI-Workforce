// Runs on the audio thread. Both processors expect a 24 kHz AudioContext (Voice Live's PCM16 rate).

const FRAME_SAMPLES = 960; // 40 ms
// Playback starts once 150 ms of speech has arrived (or after waiting that long), so chunks that arrive a little late
// (network, or a busy page) don't play as clipped, stuttering speech.
const START_CUSHION = 3600;

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(FRAME_SAMPLES);
    this.offset = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        const sample = Math.max(-1, Math.min(1, channel[i]));
        this.frame[this.offset++] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        if (this.offset === FRAME_SAMPLES) {
          this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
          this.frame = new Int16Array(FRAME_SAMPLES);
          this.offset = 0;
        }
      }
    }
    return true;
  }
}

class PcmPlayerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.queued = 0;
    this.current = null;
    this.position = 0;
    this.primed = false;
    this.waited = 0;
    this.speaking = false;
    this.silentBlocks = 0;
    this.port.onmessage = ({ data }) => {
      if (data === "clear") {
        this.queue = [];
        this.queued = 0;
        this.current = null;
        this.primed = false;
        this.waited = 0;
      } else {
        const chunk = new Int16Array(data);
        this.queue.push(chunk);
        this.queued += chunk.length;
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0][0];
    if (!this.primed && !this.current) {
      if (this.queued === 0) this.waited = 0;
      else if (this.queued >= START_CUSHION || (this.waited += output.length) >= START_CUSHION) this.primed = true;
    }
    let written = 0;
    while (this.primed && written < output.length) {
      if (!this.current) {
        this.current = this.queue.shift() ?? null;
        this.position = 0;
        if (!this.current) {
          // Ran dry: gather a new cushion before playing on.
          this.primed = false;
          this.waited = 0;
          break;
        }
        this.queued -= this.current.length;
      }
      const count = Math.min(output.length - written, this.current.length - this.position);
      for (let i = 0; i < count; i++) output[written + i] = this.current[this.position + i] / 0x8000;
      written += count;
      this.position += count;
      if (this.position >= this.current.length) this.current = null;
    }
    output.fill(0, written);

    // ~200 ms of silence before reporting "stopped speaking" avoids flicker between chunks.
    this.silentBlocks = written ? 0 : this.silentBlocks + 1;
    const speaking = written > 0 || this.silentBlocks < 38;
    if (speaking !== this.speaking) {
      this.speaking = speaking;
      this.port.postMessage({ speaking });
    }
    return true;
  }
}

registerProcessor("pcm-capture", PcmCaptureProcessor);
registerProcessor("pcm-player", PcmPlayerProcessor);
