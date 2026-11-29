// The ATM's customer screen, painted on a canvas (1280 × 800, 16:10) for each moment of a transaction: welcome, PIN,
// amount, counting, "please take your cash", the card back, thank you; and the out-of-service, card-less and dark
// screens an alarm brings. The ATM's own name and location run along the bottom.
import { ARABIC, BRAND, SANS, SERIF, clip, drawEmblem, goldGradient, make, roundRect, spaced, texture } from "./textures.js";

export const SCREEN_W = 1280;
export const SCREEN_H = 800;
export const AMOUNTS = ["QAR 500", "QAR 1,000", "QAR 1,500", "QAR 2,000", "QAR 3,000", "Other amount"];

function background(g, dim = 1) {
  const bg = g.createLinearGradient(0, 0, SCREEN_W, SCREEN_H);
  bg.addColorStop(0, "#132b4d");
  bg.addColorStop(0.55, "#0b1a31");
  bg.addColorStop(1, "#060e1b");
  g.fillStyle = bg;
  g.fillRect(0, 0, SCREEN_W, SCREEN_H);
  const glow = g.createRadialGradient(SCREEN_W * 0.82, SCREEN_H * 0.18, 20, SCREEN_W * 0.82, SCREEN_H * 0.18, SCREEN_W * 0.6);
  glow.addColorStop(0, `rgba(61,97,146,${0.42 * dim})`);
  glow.addColorStop(1, "rgba(61,97,146,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, SCREEN_W, SCREEN_H);
  // A faint lattice of eight-pointed stars, the Gulf's geometric pattern, fading to the left.
  g.save();
  g.strokeStyle = "rgba(233,207,143,0.06)";
  g.lineWidth = 1.5;
  for (let y = 60; y < SCREEN_H; y += 96) {
    for (let x = 620 + ((y / 96) % 2) * 48; x < SCREEN_W + 60; x += 96) {
      g.globalAlpha = Math.min(1, (x - 600) / 500);
      const r = 30;
      g.beginPath();
      g.rect(x - r * 0.7, y - r * 0.7, r * 1.4, r * 1.4);
      g.stroke();
      g.save();
      g.translate(x, y);
      g.rotate(Math.PI / 4);
      g.strokeRect(-r * 0.7, -r * 0.7, r * 1.4, r * 1.4);
      g.restore();
    }
  }
  g.restore();
}

function header(g, s) {
  const gold = goldGradient(g, 0, 20, 0, 90);
  drawEmblem(g, 44, 22, 62, gold);
  g.fillStyle = gold;
  g.textBaseline = "alphabetic";
  g.font = `600 40px ${SERIF}`;
  spaced(g, 6);
  g.fillText("AL THURAYA", 128, 62);
  g.font = `600 13px ${SANS}`;
  spaced(g, 6);
  g.fillStyle = "#cdb98f";
  g.fillText("PRIVATE BANK", 131, 86);
  spaced(g, 0);
  // Clock, date and the language switch.
  g.textAlign = "right";
  g.fillStyle = "#ffffff";
  g.font = `300 40px ${SANS}`;
  g.fillText(s.time ?? "", 1120, 64);
  g.font = `500 16px ${SANS}`;
  g.fillStyle = "#9fb3cf";
  g.fillText(s.date ?? "", 1120, 88);
  g.textAlign = "left";
  roundRect(g, 1146, 34, 96, 44, 22);
  g.strokeStyle = "rgba(233,207,143,0.8)";
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = "#f3e4bf";
  g.font = `600 24px ${ARABIC}`;
  g.textAlign = "center";
  g.fillText("عربي", 1194, 64);
  g.textAlign = "left";
  const line = g.createLinearGradient(40, 0, SCREEN_W - 40, 0);
  line.addColorStop(0, "rgba(233,207,143,0)");
  line.addColorStop(0.2, "rgba(233,207,143,0.55)");
  line.addColorStop(0.8, "rgba(233,207,143,0.55)");
  line.addColorStop(1, "rgba(233,207,143,0)");
  g.fillStyle = line;
  g.fillRect(40, 112, SCREEN_W - 80, 2);
}

function footer(g, s) {
  g.fillStyle = "rgba(3,8,16,0.72)";
  g.fillRect(0, 712, SCREEN_W, 88);
  g.fillStyle = "rgba(233,207,143,0.35)";
  g.fillRect(0, 712, SCREEN_W, 1.5);
  // Location pin.
  g.fillStyle = "#e9cf8f";
  g.beginPath();
  g.arc(58, 748, 13, Math.PI, 0);
  g.lineTo(58, 774);
  g.closePath();
  g.fill();
  g.fillStyle = "#0b1a31";
  g.beginPath();
  g.arc(58, 748, 5, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#ffffff";
  g.font = `600 26px ${SANS}`;
  const name = clip(g, s.name ?? "", 560);
  g.fillText(name, 86, 757);
  const nw = g.measureText(name).width;
  g.fillStyle = "#93a7c4";
  g.font = `400 21px ${SANS}`;
  g.fillText(clip(g, s.location ? `·  ${s.location}` : "", 900 - nw), 100 + nw, 756);
  // Service chips.
  const chips = s.chips ?? [];
  let x = SCREEN_W - 40;
  g.font = `600 17px ${SANS}`;
  for (let i = chips.length - 1; i >= 0; i--) {
    const c = chips[i];
    const w = g.measureText(c.text).width + 46;
    x -= w;
    roundRect(g, x, 736, w, 36, 18);
    g.fillStyle = c.off ? "rgba(120,130,146,0.18)" : "rgba(233,207,143,0.12)";
    g.fill();
    g.strokeStyle = c.off ? "rgba(150,160,176,0.45)" : c.tone ?? "rgba(233,207,143,0.6)";
    g.lineWidth = 1.5;
    g.stroke();
    g.fillStyle = c.off ? "#7f8a9b" : c.tone ?? "#4fd18b";
    g.beginPath();
    g.arc(x + 18, 754, 5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = c.off ? "#8a94a4" : "#f1ead8";
    g.fillText(c.text, x + 30, 760);
    x -= 10;
  }
}

function title(g, text, arabic, y = 236, size = 62) {
  g.fillStyle = "#ffffff";
  g.font = `600 ${size}px ${SERIF}`;
  g.fillText(text, 80, y);
  if (arabic) {
    g.fillStyle = "#e9cf8f";
    g.font = `500 34px ${ARABIC}`;
    g.fillText(arabic, 82, y + 52);
  }
}

function sub(g, text, y, color = "#b7c6db", size = 26) {
  g.fillStyle = color;
  g.font = `400 ${size}px ${SANS}`;
  g.fillText(text, 82, y);
}

function cardIcon(g, x, y, w, color = "#e9cf8f") {
  const h = w * 0.63;
  roundRect(g, x, y, w, h, w * 0.08);
  g.strokeStyle = color;
  g.lineWidth = Math.max(2, w * 0.04);
  g.stroke();
  g.fillStyle = color;
  roundRect(g, x + w * 0.12, y + h * 0.36, w * 0.2, h * 0.26, 3);
  g.fill();
  g.fillRect(x + w * 0.12, y + h * 0.74, w * 0.5, Math.max(2, h * 0.06));
}

function waves(g, x, y, r, color, t = 0) {
  g.strokeStyle = color;
  g.lineCap = "round";
  for (let i = 0; i < 4; i++) {
    const pulse = 0.55 + 0.45 * Math.max(0, Math.sin(t * 4 - i * 0.9));
    g.globalAlpha = pulse;
    g.lineWidth = Math.max(3, r * 0.1);
    g.beginPath();
    g.arc(x, y, r * (0.3 + i * 0.27), -Math.PI / 4.2, Math.PI / 4.2);
    g.stroke();
  }
  g.globalAlpha = 1;
}

function phoneIcon(g, x, y, h, color) {
  const w = h * 0.52;
  roundRect(g, x, y, w, h, w * 0.18);
  g.strokeStyle = color;
  g.lineWidth = 4;
  g.stroke();
  g.fillStyle = color;
  g.fillRect(x + w * 0.38, y + h * 0.06, w * 0.24, 4);
}

function spinner(g, x, y, r, t, color = "#e9cf8f") {
  g.strokeStyle = "rgba(255,255,255,0.12)";
  g.lineWidth = 10;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = color;
  g.lineCap = "round";
  g.beginPath();
  g.arc(x, y, r, t * 5, t * 5 + Math.PI * 0.75);
  g.stroke();
  g.lineCap = "butt";
}

function promo(g) {
  const x = 820;
  const y = 170;
  const w = 400;
  const h = 470;
  roundRect(g, x, y, w, h, 26);
  const bg = g.createLinearGradient(x, y, x + w, y + h);
  bg.addColorStop(0, "#21416e");
  bg.addColorStop(1, "#0e1f38");
  g.fillStyle = bg;
  g.fill();
  g.strokeStyle = "rgba(233,207,143,0.45)";
  g.lineWidth = 2;
  g.stroke();
  // A small skyline at the bottom of the card: home finance.
  g.save();
  roundRect(g, x, y, w, h, 26);
  g.clip();
  const sky = g.createLinearGradient(0, y + h - 190, 0, y + h);
  sky.addColorStop(0, "rgba(233,207,143,0)");
  sky.addColorStop(1, "rgba(233,207,143,0.28)");
  g.fillStyle = sky;
  g.fillRect(x, y + h - 190, w, 190);
  g.fillStyle = "rgba(233,207,143,0.55)";
  const blocks = [
    [20, 70],
    [60, 120],
    [100, 90],
    [150, 170],
    [200, 110],
    [245, 140],
    [290, 80],
    [330, 105],
  ];
  for (const [bx, bh] of blocks) g.fillRect(x + bx, y + h - bh, 34, bh);
  g.restore();
  g.fillStyle = "#e9cf8f";
  g.font = `600 17px ${SANS}`;
  spaced(g, 4);
  g.fillText("IJARA HOME FINANCE", x + 34, y + 62);
  spaced(g, 0);
  g.fillStyle = "#ffffff";
  g.font = `600 44px ${SERIF}`;
  g.fillText("Your home,", x + 34, y + 124);
  g.fillText("sooner.", x + 34, y + 172);
  g.font = `400 22px ${SANS}`;
  g.fillStyle = "#c5d2e4";
  g.fillText("Profit rates from 3.99%", x + 34, y + 220);
  g.fillText("Ask your banker in the app", x + 34, y + 252);
}

const IDLE_CHIPS = (n) => [
  { text: "Cash", off: n.noCash },
  { text: "Deposits", off: n.depositsPaused },
  { text: "Card-less", off: false },
];

/**
 * Paints the screen for `s`: { phase, t (seconds into the phase), dots, pick, name, location, time, date, notices, out }.
 * Phases: welcome, reading, pin, amount, counting, takecash, takecard, thanks, cardless, deposit, out, dark.
 */
export function paintScreen(g, s) {
  const n = s.notices ?? {};
  if (s.phase === "dark") {
    g.fillStyle = "#020304";
    g.fillRect(0, 0, SCREEN_W, SCREEN_H);
    return;
  }
  background(g, s.phase === "out" ? 0.5 : 1);
  header(g, s);
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  const t = s.t ?? 0;
  switch (s.phase) {
    case "welcome": {
      title(g, "Welcome", "أهلاً وسهلاً", 250, 92);
      sub(g, n.cardlessOnly ? "Card-less withdrawals only: tap your phone" : "Insert your card or tap your phone to begin", 356);
      const tile = (x, label, icon) => {
        roundRect(g, x, 420, 320, 210, 24);
        g.fillStyle = "rgba(255,255,255,0.06)";
        g.fill();
        g.strokeStyle = "rgba(233,207,143,0.55)";
        g.lineWidth = 2;
        g.stroke();
        icon(x);
        g.fillStyle = "#ffffff";
        g.font = `600 26px ${SANS}`;
        g.fillText(label, x + 32, 600);
      };
      tile(80, n.cardlessOnly ? "Card reader paused" : "Insert card", (x) => cardIcon(g, x + 32, 452, 120, n.cardlessOnly ? "#6f7c90" : "#e9cf8f"));
      tile(424, "Tap card or phone", (x) => waves(g, x + 50, 512, 110, "#e9cf8f", t));
      promo(g);
      if (n.limitedCash) banner(g, "Limited cash today: up to QAR 1,000 per withdrawal");
      break;
    }
    case "reading": {
      title(g, "Reading your card", "جارٍ قراءة البطاقة", 250);
      spinner(g, 640, 500, 84, t);
      cardIcon(g, 590, 468, 100);
      break;
    }
    case "cardless": {
      title(g, "Card-less withdrawal", "سحب بدون بطاقة", 250);
      sub(g, "Open the Al Thuraya app and hold your phone to the reader", 356);
      phoneIcon(g, 200, 420, 210, "#e9cf8f");
      waves(g, 330, 525, 160, "#e9cf8f", t);
      break;
    }
    case "pin": {
      title(g, "Enter your PIN", "أدخل الرقم السري", 250);
      sub(g, "Cover the keypad with your other hand", 356);
      for (let i = 0; i < 4; i++) {
        const x = 82 + i * 136;
        roundRect(g, x, 410, 112, 124, 18);
        g.fillStyle = "rgba(255,255,255,0.07)";
        g.fill();
        g.strokeStyle = i === (s.dots ?? 0) ? "#e9cf8f" : "rgba(233,207,143,0.4)";
        g.lineWidth = i === (s.dots ?? 0) ? 4 : 2;
        g.stroke();
        if (i < (s.dots ?? 0)) {
          g.fillStyle = "#ffffff";
          g.beginPath();
          g.arc(x + 56, 472, 18, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.fillStyle = "#b7c6db";
      g.font = `400 24px ${SANS}`;
      g.fillText("Then press", 82, 610);
      roundRect(g, 214, 584, 120, 38, 8);
      g.fillStyle = "#1f9d55";
      g.fill();
      g.fillStyle = "#ffffff";
      g.font = `700 18px ${SANS}`;
      g.fillText("ENTER", 243, 610);
      promo(g);
      break;
    }
    case "amount": {
      title(g, "How much would you like?", "اختر المبلغ", 230, 56);
      for (let i = 0; i < AMOUNTS.length; i++) {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const x = 80 + col * 380;
        const y = 330 + row * 120;
        const on = s.pick === i;
        roundRect(g, x, y, 350, 96, 18);
        g.fillStyle = on ? goldGradient(g, x, y, x, y + 96) : "rgba(255,255,255,0.07)";
        g.fill();
        g.strokeStyle = on ? "#f6e2a8" : "rgba(233,207,143,0.45)";
        g.lineWidth = 2;
        g.stroke();
        g.fillStyle = on ? "#0c192d" : "#ffffff";
        g.font = `600 34px ${SANS}`;
        g.fillText(AMOUNTS[i], x + 32, y + 60);
      }
      g.fillStyle = "#93a7c4";
      g.font = `400 22px ${SANS}`;
      g.fillText(n.noReceipts ? "Receipts are unavailable: your balance shows on screen" : "Receipt: yes   ·   Balance: hidden", 860, 640);
      break;
    }
    case "counting": {
      title(g, "Counting your notes", "جارٍ عدّ النقود", 250);
      sub(g, "QAR 1,500  ·  2 × 500,  2 × 200,  1 × 100", 356, "#e9cf8f", 30);
      // Notes fanning out.
      for (let i = 0; i < 5; i++) {
        g.save();
        g.translate(900, 640);
        g.rotate(-0.5 + i * 0.25 + Math.sin(t * 6 + i) * 0.02);
        roundRect(g, -20, -190, 150, 70, 8);
        g.fillStyle = ["#6b4a9b", "#7d5bb0", "#9a5a32", "#ad6b40", "#2c8a6c"][i];
        g.globalAlpha = Math.min(1, Math.max(0.15, (t * 2.4 - i * 0.4)));
        g.fill();
        g.strokeStyle = "rgba(255,255,255,0.4)";
        g.stroke();
        g.restore();
      }
      g.globalAlpha = 1;
      roundRect(g, 82, 640, 520, 14, 7);
      g.fillStyle = "rgba(255,255,255,0.1)";
      g.fill();
      roundRect(g, 82, 640, 520 * Math.min(1, t / 2.4), 14, 7);
      g.fillStyle = "#e9cf8f";
      g.fill();
      break;
    }
    case "takecash": {
      title(g, "Please take your cash", "يرجى أخذ النقود", 250, 70);
      g.fillStyle = "#e9cf8f";
      g.font = `600 84px ${SERIF}`;
      g.fillText("QAR 1,500", 82, 460);
      const bob = Math.sin(t * 5) * 10;
      g.strokeStyle = "#ffffff";
      g.lineWidth = 10;
      g.lineCap = "round";
      for (let k = 0; k < 2; k++) {
        g.globalAlpha = k ? 0.45 : 1;
        g.beginPath();
        g.moveTo(560, 560 + bob + k * 44);
        g.lineTo(640, 620 + bob + k * 44);
        g.lineTo(720, 560 + bob + k * 44);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.lineCap = "butt";
      sub(g, "Your notes are in the tray below", 560);
      break;
    }
    case "takecard": {
      title(g, "Please take your card", "يرجى أخذ البطاقة", 250, 70);
      cardIcon(g, 860, 420, 220);
      const bob = Math.sin(t * 5) * 8;
      g.strokeStyle = "#e9cf8f";
      g.lineWidth = 9;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(1000, 600 + bob);
      g.lineTo(1080, 660 + bob);
      g.moveTo(1080, 660 + bob);
      g.lineTo(1080, 610 + bob);
      g.moveTo(1080, 660 + bob);
      g.lineTo(1030, 660 + bob);
      g.stroke();
      g.lineCap = "butt";
      sub(g, "Your card is in the reader on the right", 356);
      break;
    }
    case "thanks": {
      title(g, "Thank you", "شكراً لك", 250, 92);
      sub(g, n.noReceipts ? "Receipts are unavailable today. Available balance: QAR 18,240.50" : "Your receipt is printing", 356);
      g.strokeStyle = "#4fd18b";
      g.lineWidth = 10;
      g.beginPath();
      g.arc(240, 520, 84, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(198, 522);
      g.lineTo(232, 556);
      g.lineTo(290, 488);
      g.stroke();
      promo(g);
      break;
    }
    case "deposit": {
      title(g, "Cash deposit", "إيداع نقدي", 250);
      sub(g, s.depositText ?? "Place your notes in the deposit slot, face up", 356);
      roundRect(g, 82, 420, 520, 190, 22);
      g.fillStyle = "rgba(255,255,255,0.06)";
      g.fill();
      g.strokeStyle = "rgba(233,207,143,0.5)";
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = "#ffffff";
      g.font = `600 30px ${SANS}`;
      g.fillText(s.depositCount ?? "Counting…", 116, 500);
      g.fillStyle = "#93a7c4";
      g.font = `400 22px ${SANS}`;
      g.fillText(s.depositSub ?? "Notes are checked by the validator", 116, 556);
      promo(g);
      break;
    }
    case "out": {
      const o = s.out ?? {};
      g.strokeStyle = o.tone ?? "#f0a646";
      g.lineWidth = 12;
      g.beginPath();
      g.arc(200, 420, 92, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.moveTo(135, 485);
      g.lineTo(265, 355);
      g.stroke();
      g.fillStyle = "#ffffff";
      g.font = `600 58px ${SERIF}`;
      g.fillText(o.title ?? "Temporarily out of service", 340, 380);
      g.fillStyle = "#e9cf8f";
      g.font = `500 34px ${ARABIC}`;
      g.fillText("خارج الخدمة مؤقتاً", 342, 432);
      g.fillStyle = "#b7c6db";
      g.font = `400 25px ${SANS}`;
      g.fillText(clip(g, o.detail ?? "We are sorry for the inconvenience.", 880), 342, 500);
      if (o.nearest) {
        roundRect(g, 340, 548, 860, 100, 20);
        g.fillStyle = "rgba(255,255,255,0.07)";
        g.fill();
        g.strokeStyle = "rgba(233,207,143,0.5)";
        g.lineWidth = 2;
        g.stroke();
        g.fillStyle = "#e9cf8f";
        g.font = `600 17px ${SANS}`;
        spaced(g, 3);
        g.fillText("NEAREST WORKING ATM", 372, 586);
        spaced(g, 0);
        g.fillStyle = "#ffffff";
        g.font = `600 28px ${SANS}`;
        g.fillText(clip(g, o.nearest, 800), 372, 626);
      }
      break;
    }
    default:
      break;
  }
  footer(g, { ...s, chips: s.chips ?? IDLE_CHIPS(n) });
}

function banner(g, text) {
  roundRect(g, 80, 650, 700, 46, 23);
  g.fillStyle = "rgba(240,166,70,0.16)";
  g.fill();
  g.strokeStyle = "rgba(240,166,70,0.7)";
  g.lineWidth = 2;
  g.stroke();
  g.fillStyle = "#f6c27a";
  g.font = `600 20px ${SANS}`;
  g.fillText(text, 104, 680);
}

/** A screen canvas and its texture; `paint(state)` repaints it (callers decide when). */
export function makeScreen() {
  const [c, g] = make(SCREEN_W, SCREEN_H);
  const t = texture(c, { aniso: 8 });
  return {
    texture: t,
    paint(state) {
      g.save();
      paintScreen(g, state);
      g.restore();
      t.needsUpdate = true;
    },
  };
}

export { BRAND };
