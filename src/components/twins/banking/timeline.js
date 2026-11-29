// The life of the ATM: a transaction every 20 s, as a pure function of time. Each moving part (the card, the PIN pad,
// the shutter and the notes, the receipt, the screen, the rollers and the notes inside) reads the same state, so the
// outside and the X-ray stay in step.
export const CYCLE = 20;
// The withdrawal: QAR 1,500 as 2 × 500, 2 × 200 and 1 × 100, picked from three cassettes (index into CASSETTE.values).
export const PICKS = [
  { at: 8.05, cassette: 0 },
  { at: 8.4, cassette: 0 },
  { at: 8.75, cassette: 1 },
  { at: 9.1, cassette: 1 },
  { at: 9.45, cassette: 2 },
];
export const NOTE_TRAVEL = 0.95;
// The PIN (row-major key index on the 4 × 4 pad) and when each key goes down; then Enter.
const PIN = [
  { at: 3.5, key: 1 },
  { at: 4.1, key: 8 },
  { at: 4.7, key: 4 },
  { at: 5.3, key: 10 },
  { at: 5.85, key: 11 },
];

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const seg = (t, a, b) => clamp01((t - a) / (b - a));
export const smooth = (x) => x * x * (3 - 2 * x);

/**
 * The state at `time` (seconds) for `mode`: "card" (insert a card), "cardless" (tap a phone), "out" (out of service,
 * nothing moves) or "dark" (no power).
 */
export function transaction(time, mode = "card") {
  const t = ((time % CYCLE) + CYCLE) % CYCLE;
  const s = {
    t,
    cycle: Math.floor(time / CYCLE),
    phase: "welcome",
    phaseT: t,
    dots: 0,
    pick: -1,
    key: -1,
    keyDown: 0,
    cardIn: 0, // 0 held in front of the slot … 1 fully in
    cardOpacity: 0,
    cardVisible: false,
    tap: 0,
    shutter: 0,
    notesOut: 0, // 0 inside, 1 presented, 2 taken away
    notesOpacity: 1,
    notesVisible: false,
    receipt: 0,
    receiptOpacity: 1,
    picking: 0,
    presenterCount: 0,
    cardLed: "ready",
    cashLed: "idle",
    receiptLed: "idle",
  };
  if (mode === "out" || mode === "dark") {
    s.phase = mode;
    s.cardLed = "off";
    return s;
  }
  const cardless = mode === "cardless";
  const at = (name, a) => {
    s.phase = name;
    s.phaseT = t - a;
  };
  if (t < 0.4) at("welcome", 0);
  else if (t < 2.9) {
    if (cardless) {
      at("cardless", 0.4);
      s.tap = seg(t, 1.0, 2.3);
    } else {
      at(t < 1.9 ? "welcome" : "reading", t < 1.9 ? 0 : 1.9);
      s.cardVisible = true;
      s.cardOpacity = smooth(seg(t, 0.4, 0.9));
      s.cardIn = smooth(seg(t, 1.0, 1.9));
      s.cardLed = t >= 1.9 ? "busy" : "ready";
    }
  } else if (t < 6.1) {
    at("pin", 2.9);
    s.dots = PIN.slice(0, 4).filter((p) => t >= p.at).length;
    for (const p of PIN) {
      if (t >= p.at && t < p.at + 0.2) {
        s.key = p.key;
        s.keyDown = Math.sin(((t - p.at) / 0.2) * Math.PI);
      }
    }
  } else if (t < 7.9) {
    at("amount", 6.1);
    if (t >= 7.1) s.pick = 2;
  } else if (t < 10.4) {
    at("counting", 7.9);
    s.pick = 2;
    s.picking = t < 9.9 ? 1 : 1 - seg(t, 9.9, 10.4);
  } else if (t < 14.4) {
    at("takecash", 10.4);
    s.shutter = smooth(seg(t, 10.4, 10.9)) * (1 - smooth(seg(t, 13.9, 14.4)));
    s.notesVisible = t < 13.95;
    s.notesOut = smooth(seg(t, 10.9, 11.5)) + smooth(seg(t, 13.3, 13.9));
    s.notesOpacity = 1 - seg(t, 13.6, 13.95);
    s.cashLed = t < 13.9 ? "present" : "idle";
  } else if (!cardless && t < 17) {
    at("takecard", 14.4);
    s.cardVisible = t < 16.8;
    s.cardIn = 1 - 0.55 * smooth(seg(t, 14.5, 15.1)) - 0.7 * smooth(seg(t, 16.2, 16.8));
    s.cardOpacity = 1 - seg(t, 16.55, 16.8);
    s.cardLed = "present";
  } else if (t < 19.2) {
    const a = cardless ? 14.4 : 17;
    at("thanks", a);
    s.receipt = smooth(seg(t, a, a + 0.8));
    s.receiptOpacity = 1 - seg(t, a + 1.7, a + 2.1);
    s.receiptLed = t < a + 1.7 ? "present" : "idle";
  } else at("welcome", 19.2);
  // Notes picked so far sit in the presenter until they are pushed out.
  s.presenterCount = t >= 7.9 && t < 10.95 ? PICKS.filter((p) => t >= p.at + NOTE_TRAVEL).length : 0;
  return s;
}

/** Where each picked note is on its way to the presenter at `t` (0 … 1), or null. */
export function notesInFlight(t) {
  return PICKS.map((p) => {
    const k = (t - p.at) / NOTE_TRAVEL;
    return k >= 0 && k <= 1 ? { cassette: p.cassette, k } : null;
  });
}
