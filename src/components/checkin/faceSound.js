// The scanner's sounds, synthesised with Web Audio (no files): soft blips, a lock, data chatter and the match chord.
const KEY = "kiosk-faceid-sound";

export const soundOn = () => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
};

export function rememberSound(on) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {}
}

export function createSound() {
  let ctx = null;
  let muted = !soundOn();
  const audio = () => {
    if (muted) return null;
    try {
      ctx ??= new AudioContext();
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return ctx;
    } catch {
      return null;
    }
  };
  const tone = (freq, { at = 0, dur = 0.1, type = "sine", gain = 0.05, to = null } = {}) => {
    const a = audio();
    if (!a) return;
    const start = a.currentTime + at;
    const osc = a.createOscillator();
    const amp = a.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, start + dur);
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(gain, start + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(amp).connect(a.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  };
  return {
    setMuted(value) {
      muted = value;
      if (muted) ctx?.suspend().catch(() => {});
    },
    blip: () => tone(1320, { dur: 0.05, type: "square", gain: 0.018 }),
    lock: () => {
      tone(660, { dur: 0.08, type: "triangle", gain: 0.05 });
      tone(990, { at: 0.09, dur: 0.12, type: "triangle", gain: 0.05 });
    },
    tick: () => tone(2400 + Math.random() * 600, { dur: 0.025, type: "square", gain: 0.012 }),
    chatter: () => {
      for (let i = 0; i < 6; i++) tone(900 + Math.random() * 1800, { at: i * 0.045, dur: 0.03, type: "square", gain: 0.012 });
    },
    match: () => {
      tone(140, { dur: 0.5, type: "sine", gain: 0.12, to: 70 });
      for (const [f, at] of [[880, 0], [1108.7, 0.05], [1318.5, 0.1], [1760, 0.16]]) tone(f, { at, dur: 0.9, type: "triangle", gain: 0.045 });
    },
    nomatch: () => {
      tone(330, { dur: 0.22, type: "sawtooth", gain: 0.035 });
      tone(247, { at: 0.24, dur: 0.38, type: "sawtooth", gain: 0.035 });
    },
    close: () => ctx?.close().catch(() => {}),
  };
}
