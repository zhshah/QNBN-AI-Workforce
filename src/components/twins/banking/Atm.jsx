// The ATM, outside: a Nexa lobby recycler in brushed steel with a navy lacquer fascia and gold trim, the lit topper, the
// 19-inch screen in black glass, the PIN pad in its privacy shroud, the card reader bezel, the contactless pad, the cash
// shutter, the deposit and receipt slots, the camera dome and the privacy mirror. A transaction plays every 20 s; alarms
// show on it (card stuck, skimmer fitted, safe door ajar, dark screen, out-of-service screen).
import { Fragment, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { glow, hdr, useKit } from "./kit.js";
import { ATM, PROFILE, SCREEN_CENTRE, SCREEN_TILT, SHELF_CENTRE, SHELF_TILT, SLOT, TOPPER } from "./layout.js";
import { makeScreen } from "./screen.js";
import { plaqueTexture } from "./textures.js";
import OnLayer from "./OnLayer.jsx";
import Batch, { pickBox } from "./Batch.jsx";
import { BOXES } from "./layout.js";

const P = PROFILE;
const BEVEL = 0.003;
const BAND_Z = P.chamferZ + BEVEL;

function ringShape(ow, oh, or, iw, ih, ir) {
  const rr = (s, w, h, r, hole = false) => {
    const x = -w / 2;
    const y = -h / 2;
    const path = hole ? new THREE.Path() : s;
    path.moveTo(x + r, y);
    path.lineTo(x + w - r, y);
    path.quadraticCurveTo(x + w, y, x + w, y + r);
    path.lineTo(x + w, y + h - r);
    path.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    path.lineTo(x + r, y + h);
    path.quadraticCurveTo(x, y + h, x, y + h - r);
    path.lineTo(x, y + r);
    path.quadraticCurveTo(x, y, x + r, y);
    return path;
  };
  const s = new THREE.Shape();
  rr(s, ow, oh, or);
  s.holes.push(rr(null, iw, ih, ir, true));
  return s;
}

const ring = (ow, oh, or, iw, ih, ir, depth, bevel = 0.0012) =>
  new THREE.ExtrudeGeometry(ringShape(ow, oh, or, iw, ih, ir), { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });

/** All the shapes of one ATM, built once per ATM (disposed with it). */
export function buildAtmGeometry() {
  const side = new THREE.Shape();
  side.moveTo(-ATM.D, 0.075);
  side.lineTo(0.005, 0.075);
  side.lineTo(0.005, P.doorTop);
  side.lineTo(P.chamferZ + 0.004, P.chamferY);
  side.lineTo(P.chamferZ + 0.004, P.bandTop);
  side.lineTo(P.lipZ - 0.012, P.lipY0 - 0.002);
  side.quadraticCurveTo(P.lipZ + 0.006, P.lipY0, P.lipZ + 0.006, (P.lipY0 + P.lipY1) / 2);
  side.quadraticCurveTo(P.lipZ + 0.006, P.lipY1 + 0.002, P.lipZ - 0.012, P.lipY1 + 0.004);
  side.lineTo(P.shelfBackZ + 0.004, P.shelfBackY + 0.002);
  side.lineTo(P.shelfBackZ + 0.004, P.upperTop);
  side.lineTo(P.wingZ, ATM.H);
  side.lineTo(-ATM.D, ATM.H);
  side.closePath();
  const sideGeo = new THREE.ExtrudeGeometry(side, { depth: ATM.side - 0.006, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 3, curveSegments: 10 });

  const fascia = new THREE.Shape();
  fascia.moveTo(0.0, P.doorTop + 0.002);
  fascia.lineTo(P.chamferZ, P.chamferY);
  fascia.lineTo(P.chamferZ, P.bandTop);
  fascia.lineTo(P.lipZ - 0.016, P.lipY0);
  fascia.absarc(P.lipZ - 0.016, (P.lipY0 + P.lipY1) / 2, (P.lipY1 - P.lipY0) / 2, -Math.PI / 2, Math.PI / 2, false);
  fascia.lineTo(P.shelfBackZ, P.shelfBackY);
  fascia.lineTo(P.shelfBackZ, P.upperTop + 0.006);
  fascia.lineTo(0.02, P.upperTop + 0.006);
  fascia.lineTo(0.02, P.doorTop + 0.002);
  fascia.closePath();
  const fasciaGeo = new THREE.ExtrudeGeometry(fascia, { depth: ATM.inner * 2 - 0.008, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.003, bevelSegments: 3, curveSegments: 16 });

  const g = {
    side: sideGeo,
    fascia: fasciaGeo,
    door: new RoundedBoxGeometry(0.651, 0.699, 0.04, 2, 0.004),
    doorPanel: new RoundedBoxGeometry(0.5, 0.4, 0.006, 2, 0.0025),
    plinth: new THREE.BoxGeometry(0.66, 0.075, 0.72),
    back: new THREE.BoxGeometry(0.7, ATM.H - 0.075, 0.012),
    top: new THREE.BoxGeometry(0.656, 0.012, 0.66),
    topper: new RoundedBoxGeometry(TOPPER.s[0], TOPPER.s[1], TOPPER.s[2], 3, 0.014),
    surround: new RoundedBoxGeometry(0.656, 0.292, 0.03, 2, 0.004),
    screenFrame: ring(0.416, 0.266, 0.006, 0.402, 0.252, 0.003, 0.0012, 0.0004),
    plane: new THREE.PlaneGeometry(1, 1),
    bezel: new RoundedBoxGeometry(0.104, 0.068, 0.034, 3, 0.01),
    throat: new RoundedBoxGeometry(0.078, 0.017, 0.004, 2, 0.0016),
    slot: new THREE.BoxGeometry(0.064, 0.0042, 0.006),
    skimmer: new RoundedBoxGeometry(0.114, 0.078, 0.05, 3, 0.012),
    pad: new RoundedBoxGeometry(0.088, 0.066, 0.012, 3, 0.006),
    padLed: new THREE.BoxGeometry(0.008, 0.003, 0.002),
    key: new RoundedBoxGeometry(0.0195, 0.0065, 0.0175, 2, 0.0025),
    keyBase: new RoundedBoxGeometry(0.112, 0.004, 0.102, 2, 0.0015),
    shroudSide: new RoundedBoxGeometry(0.005, 0.054, 0.122, 2, 0.002),
    shroudBack: new RoundedBoxGeometry(0.134, 0.054, 0.005, 2, 0.002),
    shroudRoof: new RoundedBoxGeometry(0.134, 0.005, 0.07, 2, 0.002),
    cashFrame: ring(0.236, 0.058, 0.012, 0.204, 0.036, 0.006, 0.008),
    cashLed: ring(0.204, 0.036, 0.006, 0.194, 0.027, 0.004, 0.0015, 0),
    depFrame: ring(0.148, 0.058, 0.012, 0.118, 0.036, 0.006, 0.008),
    depLed: ring(0.118, 0.036, 0.006, 0.108, 0.027, 0.004, 0.0015, 0),
    rcpFrame: ring(0.094, 0.03, 0.008, 0.074, 0.009, 0.003, 0.007),
    dome: new THREE.SphereGeometry(0.028, 32, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    domeRing: new THREE.CylinderGeometry(0.034, 0.034, 0.006, 32),
    lens: new THREE.CylinderGeometry(0.008, 0.009, 0.014, 16),
    led: new THREE.SphereGeometry(0.0032, 12, 8),
    mirror: new RoundedBoxGeometry(0.44, 0.03, 0.004, 1, 0.0015),
    card: new THREE.BoxGeometry(0.0856, 0.0009, 0.054),
    bundle: new THREE.BoxGeometry(0.17, 0.005, 0.074),
    lock: new THREE.CylinderGeometry(0.011, 0.011, 0.006, 24),
    seam: new THREE.BoxGeometry(1, 1, 1),
  };
  const receipt = new THREE.PlaneGeometry(0.072, 0.12, 1, 10);
  const pos = receipt.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const v = pos.getY(i) + 0.06; // 0 at the slot … 0.12 at the tip
    pos.setXYZ(i, pos.getX(i), -0.9 * v * v, v);
  }
  receipt.computeVertexNormals();
  g.receipt = receipt;
  g.dispose = () => Object.values(g).forEach((x) => x?.isBufferGeometry && x.dispose());
  return g;
}

const select = (id, onSelect) =>
  onSelect
    ? {
        onClick: (e) => {
          e.stopPropagation();
          onSelect(id);
        },
        onPointerOver: (e) => {
          e.stopPropagation();
          document.body.style.cursor = "pointer";
        },
        onPointerOut: () => {
          document.body.style.cursor = "";
        },
      }
    : {};

// The parts on the outside a click can select (the merged meshes pick by where the click lands).
const OUTSIDE = ["touchscreen", "pin-pad", "card-reader", "anti-skimming", "contactless", "presenter", "camera", "validator", "receipt-printer"];

const LED = { green: "#2fe08a", red: "#ff3344", amber: "#ffae3d", white: "#eaf4ff", blue: "#4aa8ff", off: "#1a1d22" };

/**
 * One ATM. `main` is the twin's subject (its shell is cut by the X-ray scan, its parts are selectable and alarms show);
 * the neighbour is drawn with plain materials. `live` is a ref to the frame's transaction state, `flags` the alarms.
 */
export default function Atm({ main = true, live, flags = {}, info, onSelect, ghostOn = false, scan = null, screenOverride = null }) {
  const kit = useKit();
  const m = main ? kit.mat.main : kit.mat.plain;
  const geo = useMemo(() => buildAtmGeometry(), []);
  useEffect(() => () => geo.dispose(), [geo]);

  // Edges for the X-ray (main ATM only).
  const edges = useMemo(() => {
    if (!main) return null;
    const cache = new Map();
    const f = (g) => {
      if (!cache.has(g)) cache.set(g, new THREE.EdgesGeometry(g, 28));
      return cache.get(g);
    };
    f.material = kit.mat.edge;
    f.dispose = () => cache.forEach((e) => e.dispose());
    return f;
  }, [main, kit]);
  useEffect(() => () => edges?.dispose(), [edges]);

  // The screen, the plaque and the per-part LED materials.
  const screen = useMemo(() => makeScreen(), []);
  const screenMat = useMemo(() => new THREE.MeshBasicMaterial({ map: screen.texture, toneMapped: true, color: hdr("#ffffff", 1.18) }), [screen]);
  const plaque = useMemo(() => plaqueTexture(info), [info?.name, info?.location, info?.id, info?.model]); // eslint-disable-line react-hooks/exhaustive-deps
  const plaqueMat = useMemo(() => new THREE.MeshPhysicalMaterial({ map: plaque, metalness: 0.75, roughness: 0.32, ...(main ? { clippingPlanes: [kit.clip.above] } : {}) }), [plaque, main, kit]);
  const leds = useMemo(
    () => ({
      throat: glow(LED.green, 1.6),
      card: glow(LED.green, 4),
      cash: glow(LED.white, 0.6),
      deposit: glow(LED.blue, 0.8),
      receipt: glow(LED.white, 0.4),
      dome: glow(LED.red, 3),
      padLeds: new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false }),
      seam: new THREE.MeshBasicMaterial({ color: hdr(LED.red, 3), toneMapped: false, transparent: true, opacity: 0 }),
      seamUp: new THREE.MeshBasicMaterial({ color: hdr(LED.amber, 3), toneMapped: false, transparent: true, opacity: 0 }),
      underlight: glow("#fff0d8", 2.4),
      safeInner: new THREE.MeshBasicMaterial({ color: "#000000", toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      skimmer: new THREE.MeshStandardMaterial({ color: "#8a8e94", roughness: 0.5, metalness: 0.1 }),
      skimmerThroat: new THREE.MeshStandardMaterial({ color: "#3d6f55", roughness: 0.4, emissive: "#1f5a3a", emissiveIntensity: 0.3 }),
    }),
    [],
  );
  const notesMat = useMemo(() => {
    const face = kit.mat.notesOut[500];
    const edge = kit.mat.noteEdgesOut[500];
    return [edge, edge, face, face, edge, edge];
  }, [kit]);
  // The card, the notes and the receipt move through the X-ray: their materials are never cut by the scan.
  const loose = kit.mat.plain;
  const topperMat = useMemo(() => loose.topper.clone(), [loose]);
  useEffect(() => () => topperMat.dispose(), [topperMat]);
  const cardMats = useMemo(() => [loose.cardEdge, loose.cardEdge, loose.card, loose.cardEdge, loose.cardEdge, loose.cardEdge], [loose]);
  useEffect(
    () => () => {
      screen.texture.dispose();
      screenMat.dispose();
      Object.values(leds).forEach((x) => x.dispose());
    },
    [screen, screenMat, leds],
  );
  useEffect(
    () => () => {
      plaque.dispose();
      plaqueMat.dispose();
    },
    [plaque, plaqueMat],
  );

  const refs = {
    door: useRef(),
    ghostDoor: useRef(),
    card: useRef(),
    keys: useRef(),
    shutter: useRef(),
    depShutter: useRef(),
    bundle: useRef(),
    receipt: useRef(),
    padLeds: useRef(),
    skimmer: useRef(),
    solid: useRef(),
    safeLight: useRef(),
    lastPaint: useRef(""),
    clock: useRef({ at: 0, time: "", date: "" }),
  };

  const keyPos = useMemo(() => {
    const out = [];
    for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out.push([(k - 1.5) * 0.0235, 0.0058, (r - 1.5) * 0.0215]);
    return out;
  }, []);
  const keyColor = useMemo(() => {
    const base = new THREE.Color("#c9ced6");
    const map = { 3: "#c8202f", 7: "#e2b21c", 11: "#1f9d55", 12: "#8d939c", 14: "#8d939c", 15: "#8d939c" };
    return keyPos.map((_, i) => (map[i] ? new THREE.Color(map[i]) : base.clone()));
  }, [keyPos]);

  useEffect(() => {
    const keys = refs.keys.current;
    if (!keys) return;
    const o = new THREE.Object3D();
    keyPos.forEach((p, i) => {
      o.position.set(...p);
      o.updateMatrix();
      keys.setMatrixAt(i, o.matrix);
      keys.setColorAt(i, keyColor[i]);
    });
    keys.instanceMatrix.needsUpdate = true;
    if (keys.instanceColor) keys.instanceColor.needsUpdate = true;
    const pads = refs.padLeds.current;
    if (pads) {
      for (let i = 0; i < 4; i++) {
        o.position.set((i - 1.5) * 0.014, 0.026, 0.0075);
        o.updateMatrix();
        pads.setMatrixAt(i, o.matrix);
        pads.setColorAt(i, new THREE.Color("#163a24"));
      }
      pads.instanceMatrix.needsUpdate = true;
      if (pads.instanceColor) pads.instanceColor.needsUpdate = true;
    }
  }, [keyPos, keyColor]); // eslint-disable-line react-hooks/exhaustive-deps

  const tmp = useMemo(() => ({ o: new THREE.Object3D(), c: new THREE.Color() }), []);

  useFrame(({ clock }, dt) => {
    const s = live?.current;
    const time = clock.elapsedTime;
    if (!s) return;
    if (main && scan && refs.solid.current) refs.solid.current.visible = scan.current.y < 1.84;
    const blink = (hz) => (Math.sin(time * Math.PI * 2 * hz) > 0 ? 1 : 0.15);
    const pulse = (hz) => 0.5 + 0.5 * Math.sin(time * Math.PI * 2 * hz);
    const dark = flags.dark;
    const out = s.phase === "out";

    // The clock on the screen (Doha time), once a second.
    const c = refs.clock.current;
    if (time - c.at > 1 || !c.time) {
      const now = new Date();
      c.at = time;
      c.time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" });
      c.date = now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" });
    }
    // Repaint the screen when what it shows changes (animated phases ~12 times a second).
    const st = screenOverride ? { ...screenOverride, t: time } : s;
    const animated = ["welcome", "reading", "counting", "takecash", "takecard", "cardless"].includes(st.phase);
    const frame = animated ? Math.floor((st.phaseT ?? time) * 12) : 0;
    const key = `${st.phase}|${st.dots}|${st.pick}|${frame}|${c.time}|${flags.screenKey ?? ""}|${info?.name}|${info?.location}`;
    if (key !== refs.lastPaint.current) {
      refs.lastPaint.current = key;
      screen.paint({
        phase: st.phase,
        t: st.phaseT ?? time,
        dots: st.dots,
        pick: st.pick,
        name: info?.name ?? "",
        location: info?.location ?? "",
        time: c.time,
        date: c.date,
        notices: flags.notices,
        out: flags.out,
        chips: flags.chips,
        depositText: st.depositText,
      });
    }
    screenMat.color.copy(hdr("#ffffff", dark ? 0 : 1.18));
    topperMat.emissiveIntensity = dark ? 0.02 : 1.35;
    topperMat.color.setScalar(dark ? 0.25 : 1);

    // Card: held in front of the slot, slid in, given back half-way; stuck half-way when the reader jams.
    const card = refs.card.current;
    if (card) {
      const stuck = flags.cardStuck;
      const visible = stuck || (s.cardVisible && s.cardOpacity > 0.02);
      card.visible = visible;
      if (visible) {
        const inK = stuck ? 0.45 : s.cardIn;
        const mouth = SLOT.card[2] + 0.036;
        const z = mouth + 0.043 + 0.05 * (1 - Math.min(1, inK * 1.4)) - inK * 0.092;
        card.position.set(SLOT.card[0], SLOT.card[1], z);
        const op = stuck ? 1 : s.cardOpacity;
        loose.card.transparent = loose.cardEdge.transparent = op < 1;
        loose.card.opacity = loose.cardEdge.opacity = op;
      }
    }
    // Keys go down as they are pressed.
    const keys = refs.keys.current;
    if (keys) {
      keyPos.forEach((p, i) => {
        const down = i === s.key ? s.keyDown * 0.0026 : 0;
        tmp.o.position.set(p[0], p[1] - down, p[2]);
        tmp.o.updateMatrix();
        keys.setMatrixAt(i, tmp.o.matrix);
      });
      keys.instanceMatrix.needsUpdate = true;
    }
    // Cash shutter (a roller shutter folding down) and the notes pushed out, then taken.
    const sh = refs.shutter.current;
    if (sh) {
      const open = flags.cashJam ? 0 : s.shutter;
      sh.scale.y = Math.max(0.0001, 0.027 * (1 - open));
      sh.position.y = SLOT.cash[1] - 0.0135 * open;
    }
    const b = refs.bundle.current;
    if (b) {
      b.visible = s.notesVisible && !flags.cashJam;
      const k = s.notesOut;
      // Pushed out about 4 cm past the frame, drooping a little; then lifted away.
      const z = k <= 1 ? SLOT.cash[2] - 0.045 + k * 0.058 : SLOT.cash[2] + 0.013 + (k - 1) * 0.14;
      b.position.set(0, SLOT.cash[1] + (k > 1 ? (k - 1) * 0.03 : 0), z);
      b.rotation.x = k > 1 ? -0.05 - (k - 1) * 0.2 : 0.06 * Math.min(1, k);
      b.material.forEach((mm) => {
        mm.transparent = s.notesOpacity < 1;
        mm.opacity = s.notesOpacity;
      });
    }
    // Receipt.
    const r = refs.receipt.current;
    if (r) {
      r.visible = s.receipt > 0 && !flags.noReceipts;
      r.position.set(SLOT.receipt[0], SLOT.receipt[1] - 0.001, SLOT.receipt[2] - 0.115 + s.receipt * 0.112);
      r.material.opacity = s.receiptOpacity;
      r.material.transparent = s.receiptOpacity < 1;
    }
    // Skimmer device: a fake bezel fitted over the card slot.
    if (refs.skimmer.current) refs.skimmer.current.visible = Boolean(flags.skimmer);

    // LEDs.
    const set = (mat, hex, k) => mat.color.copy(tmp.c.set(hex)).multiplyScalar(k);
    if (dark) {
      set(leds.throat, LED.off, 1);
      set(leds.card, LED.off, 1);
      set(leds.cash, LED.off, 1);
      set(leds.deposit, LED.off, 1);
      set(leds.receipt, LED.off, 1);
      set(leds.dome, LED.red, 1.2 * blink(0.5));
      set(leds.underlight, LED.off, 1);
    } else {
      set(leds.underlight, "#fff0d8", 2.4);
      if (flags.cardStuck || flags.skimmer) {
        set(leds.throat, LED.red, 2.2 * pulse(1.6) + 0.4);
        set(leds.card, LED.red, 5 * blink(2));
      } else if (out || flags.cardless) {
        set(leds.throat, LED.off, 1);
        set(leds.card, LED.amber, flags.cardless ? 2.5 : 0.6);
      } else {
        const k = s.cardLed === "busy" ? 1.8 * blink(3) : s.cardLed === "present" ? 2.2 * blink(2) : 1.5;
        set(leds.throat, LED.green, k);
        set(leds.card, LED.green, 4 * (s.cardLed === "ready" ? 1 : blink(3)));
      }
      if (flags.cashJam) set(leds.cash, LED.red, 2.4 * pulse(1.2) + 0.5);
      else if (s.cashLed === "present") set(leds.cash, LED.green, 3.2 * blink(2));
      else set(leds.cash, LED.white, out ? 0.15 : 0.55);
      if (flags.depositWarn) set(leds.deposit, LED.amber, 1.6 * pulse(0.8) + 0.4);
      else set(leds.deposit, LED.blue, out ? 0.15 : 0.9);
      if (flags.noReceipts) set(leds.receipt, LED.amber, 1.2);
      else set(leds.receipt, LED.white, s.receiptLed === "present" ? 2.6 * blink(3) : 0.35);
      set(leds.dome, LED.red, flags.skimmer ? 5 * blink(3) : 2.6);
    }
    // The contactless pad's four lights: idle, then lit in turn while a phone is tapped.
    const pads = refs.padLeds.current;
    if (pads) {
      for (let i = 0; i < 4; i++) {
        let k = i === 0 ? 0.9 : 0.12;
        if (s.tap > 0) k = s.tap * 4 > i ? 3.2 : 0.12;
        if (dark || out) k = i === 0 && !dark ? 0.4 : 0.06;
        tmp.c.set(i === 0 && !dark && !out ? LED.green : LED.green).multiplyScalar(k);
        pads.setColorAt(i, tmp.c);
      }
      if (pads.instanceColor) pads.instanceColor.needsUpdate = true;
    }
    // Seams glowing where an inside module is in alarm: the safe door's shut lines, the upper module's.
    leds.seam.opacity = flags.seamLow ? 0.35 + 0.65 * pulse(0.9) : 0;
    leds.seam.color.copy(tmp.c.set(flags.seamLowTone ?? LED.red).multiplyScalar(3));
    leds.seamUp.opacity = flags.seamUp ? 0.35 + 0.65 * pulse(0.9) : 0;
    leds.seamUp.color.copy(tmp.c.set(flags.seamUpTone ?? LED.amber).multiplyScalar(3));

    // The safe door: swung ajar, red light inside, when it is opened outside a visit.
    const d = refs.door.current;
    if (d) {
      const target = flags.safeOpen ? -0.62 : 0;
      d.rotation.y += (target - d.rotation.y) * Math.min(1, dt * 2.5);
      if (refs.ghostDoor.current) refs.ghostDoor.current.rotation.y = d.rotation.y;
    }
    const open = flags.safeOpen ? 0.55 + 0.45 * pulse(1.2) : 0;
    leds.safeInner.color.copy(tmp.c.set(LED.red).multiplyScalar(open * 2.2));
    if (refs.safeLight.current) refs.safeLight.current.intensity = open * 1.6;
  });

  const sel = (id) => (main ? select(id, onSelect) : {});
  // The neighbour's small parts skip the floor's reflection (layer 1); the main ATM is reflected whole.
  const Small = main ? Fragment : OnLayer;
  const pick = main
    ? (point) => {
        const id = pickBox(point, BOXES, OUTSIDE);
        if (id) onSelect?.(id);
      }
    : undefined;
  const dyn = { dynamic: true };
  return (
    <group>
      {/* What the X-ray scan cuts away: hidden altogether once the scan has passed the top. */}
      <group ref={refs.solid}>
        <Batch onPick={pick}>
        <ShellWithDoor geo={geo} m={m} doorRef={refs.door} doorProps={sel("safe")} />
        <DoorDetails geo={geo} m={m} plaqueMat={plaqueMat} doorRef={refs.door} />
        <Small>
          <group position={SCREEN_CENTRE} rotation={[SCREEN_TILT, 0, 0]} {...sel("touchscreen")}>
            <mesh geometry={geo.screenFrame} material={m.gold} position={[0, 0, 0.0002]} />
            <mesh geometry={geo.plane} material={m.glassCover} position={[0, 0, 0.0028]} scale={[0.62, 0.275, 1]} renderOrder={3} />
          </group>
          {/* Privacy mirror and camera dome under the topper. */}
          <mesh geometry={geo.mirror} material={m.chrome} position={[0, 1.497, 0.104]} rotation={[0.75, 0, 0]} />
          <group position={[SLOT.dome[0], 1.52, SLOT.dome[2]]} {...sel("camera")}>
            <mesh geometry={geo.domeRing} material={m.chrome} position={[0, -0.003, 0]} />
            <mesh geometry={geo.lens} material={m.rubber} position={[0, -0.014, 0.004]} rotation={[0.5, 0, 0]} />
            <mesh geometry={geo.dome} material={m.domeGlass} position={[0, -0.006, 0]} />
          </group>
          <mesh geometry={geo.seam} material={m.gold} position={[0, 1.5245, 0.2585]} scale={[0.7, 0.005, 0.004]} />
          {/* Card reader bezel and slot; the skimmer when one is fitted. */}
          <group {...sel("card-reader")}>
            <mesh geometry={geo.bezel} material={m.bezel} position={[SLOT.card[0], SLOT.card[1], SLOT.card[2] + 0.017]} castShadow />
            <mesh geometry={geo.slot} material={m.hole} position={[SLOT.card[0], SLOT.card[1], SLOT.card[2] + 0.0352]} />
          </group>
          <group ref={refs.skimmer} visible={false} userData={dyn} {...sel("anti-skimming")}>
            <mesh geometry={geo.skimmer} material={leds.skimmer} position={[SLOT.card[0] + 0.002, SLOT.card[1] - 0.001, SLOT.card[2] + 0.03]} rotation={[0.02, 0.03, 0.015]} />
            <mesh geometry={geo.slot} material={m.hole} position={[SLOT.card[0] + 0.002, SLOT.card[1] - 0.001, SLOT.card[2] + 0.0556]} />
            <mesh geometry={geo.throat} material={leds.skimmerThroat} position={[SLOT.card[0] + 0.002, SLOT.card[1] - 0.001, SLOT.card[2] + 0.0552]} />
            <mesh geometry={geo.led} material={kit.mat.plain.rubber} position={[SLOT.card[0] - 0.038, SLOT.card[1] + 0.03, SLOT.card[2] + 0.052]} scale={0.8} />
          </group>
          {/* Contactless pad. */}
          <group position={[SLOT.contactless[0], SLOT.contactless[1], SLOT.contactless[2]]} {...sel("contactless")}>
            <mesh geometry={geo.pad} material={m.blackGlass} position={[0, 0, 0.006]} />
            <mesh geometry={geo.plane} material={m.contactless} position={[0.004, -0.004, 0.0124]} scale={[0.044, 0.044, 1]} />
          </group>
          {/* PIN pad on the sloping shelf, in its privacy shroud. */}
          <group position={SHELF_CENTRE} rotation={[SHELF_TILT, 0, 0]} {...sel("pin-pad")}>
            <mesh geometry={geo.keyBase} material={m.bezel} position={[0, 0.002, 0.004]} />
            <instancedMesh ref={refs.keys} args={[geo.key, m.keys, 16]} castShadow />
            <mesh geometry={geo.plane} material={m.legends} position={[0, 0.0092, 0]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.094, 0.086, 1]} />
            <mesh geometry={geo.shroudSide} material={m.bezel} position={[-0.0665, 0.027, -0.004]} castShadow />
            <mesh geometry={geo.shroudSide} material={m.bezel} position={[0.0665, 0.027, -0.004]} castShadow />
            <mesh geometry={geo.shroudBack} material={m.bezel} position={[0, 0.027, -0.0625]} />
            <mesh geometry={geo.shroudRoof} material={m.bezel} position={[0, 0.0535, -0.03]} castShadow />
          </group>
          <mesh geometry={geo.seam} material={m.gold} position={[0, (P.lipY0 + P.lipY1) / 2, P.lipZ + 0.0005]} scale={[0.652, 0.0035, 0.002]} />
          {/* The dispense band: deposit slot, cash shutter, receipt slot and the printed words. */}
          <mesh geometry={geo.plane} material={m.band} position={[0, (P.chamferY + P.bandTop) / 2, BAND_Z + 0.0006]} scale={[0.652, 0.145, 1]} />
          <group {...sel("presenter")}>
            <mesh geometry={geo.cashFrame} material={m.steel} position={[SLOT.cash[0], SLOT.cash[1], BAND_Z - 0.002]} castShadow />
            <mesh geometry={geo.plane} material={m.hole} position={[SLOT.cash[0], SLOT.cash[1], BAND_Z + 0.0004]} scale={[0.196, 0.028, 1]} />
            <mesh ref={refs.shutter} userData={dyn} geometry={geo.seam} material={m.steelDark} position={[SLOT.cash[0], SLOT.cash[1], BAND_Z + 0.0022]} scale={[0.194, 0.027, 0.0015]} />
          </group>
          <group {...sel("validator")}>
            <mesh geometry={geo.depFrame} material={m.steel} position={[SLOT.deposit[0], SLOT.deposit[1], BAND_Z - 0.002]} castShadow />
            <mesh geometry={geo.plane} material={m.hole} position={[SLOT.deposit[0], SLOT.deposit[1], BAND_Z + 0.0004]} scale={[0.11, 0.028, 1]} />
            <mesh ref={refs.depShutter} userData={dyn} geometry={geo.seam} material={m.steelDark} position={[SLOT.deposit[0], SLOT.deposit[1], BAND_Z + 0.0022]} scale={[0.106, 0.026, 0.0015]} />
          </group>
          <group {...sel("receipt-printer")}>
            <mesh geometry={geo.rcpFrame} material={m.steel} position={[SLOT.receipt[0], SLOT.receipt[1], BAND_Z - 0.002]} />
            <mesh geometry={geo.seam} material={m.hole} position={[SLOT.receipt[0], SLOT.receipt[1], BAND_Z + 0.0045]} scale={[0.072, 0.0055, 0.001]} />
          </group>
        </Small>
        {/* Glowing seams (an inside module in alarm). */}
        {main && (
          <group>
            <mesh geometry={geo.seam} material={leds.seam} position={[-ATM.inner + 0.001, 0.43, 0.002]} scale={[0.003, 0.69, 0.003]} />
            <mesh geometry={geo.seam} material={leds.seam} position={[ATM.inner - 0.001, 0.43, 0.002]} scale={[0.003, 0.69, 0.003]} />
            <mesh geometry={geo.seam} material={leds.seam} position={[0, 0.7835, 0.002]} scale={[0.652, 0.003, 0.003]} />
            <mesh geometry={geo.seam} material={leds.seamUp} position={[0, P.upperTop + 0.007, P.shelfBackZ - 0.004]} scale={[0.652, 0.003, 0.003]} />
          </group>
        )}
        </Batch>
      </group>

      {/* The X-ray's ghost of the shell. */}
      {main && (
        <group visible={ghostOn}>
          <OnLayer>
            <Batch>
              <ShellWithDoor geo={geo} m={m} ghost={kit.mat.ghost} ghostSafe={kit.mat.ghostSafe} doorRef={refs.ghostDoor} edgesOf={edges} />
            </Batch>
          </OnLayer>
        </group>
      )}
      {main && (
        <group>
          {/* Behind the safe door: a red glow and light when it is opened outside a visit. */}
          <mesh geometry={geo.plane} material={leds.safeInner} position={[0, 0.43, -0.046]} scale={[0.62, 0.66, 1]} />
          <pointLight ref={refs.safeLight} position={[0.18, 0.45, 0.12]} intensity={0} distance={1.4} decay={2} color="#ff2a3a" />
        </group>
      )}

      {/* Always lit, even through the X-ray: the screen, the topper's sign, the lights; and what moves through the slots. */}
      <group position={SCREEN_CENTRE} rotation={[SCREEN_TILT, 0, 0]} {...sel("touchscreen")}>
        <mesh geometry={geo.plane} material={screenMat} position={[0, 0, 0.0012]} scale={[0.4, 0.25, 1]} />
      </group>
      <mesh geometry={geo.plane} material={topperMat} position={[0, TOPPER.c[1] + 0.004, TOPPER.c[2] + TOPPER.s[2] / 2 + 0.0008]} scale={[0.64, 0.16, 1]} />
      <Small>
        <mesh geometry={geo.led} material={leds.dome} position={[SLOT.dome[0] + 0.016, 1.508, SLOT.dome[2] + 0.012]} scale={0.7} />
        <mesh geometry={geo.seam} material={leds.underlight} position={[0, 1.5185, 0.235]} scale={[0.5, 0.002, 0.012]} />
        <group {...sel("card-reader")}>
          <mesh geometry={geo.throat} material={leds.throat} position={[SLOT.card[0], SLOT.card[1], SLOT.card[2] + 0.0345]} />
          <mesh geometry={geo.led} material={leds.card} position={[SLOT.card[0] + 0.04, SLOT.card[1] + 0.025, SLOT.card[2] + 0.033]} />
        </group>
        <group position={[SLOT.contactless[0], SLOT.contactless[1], SLOT.contactless[2]]} {...sel("contactless")}>
          <instancedMesh ref={refs.padLeds} args={[geo.padLed, leds.padLeds, 4]} />
        </group>
        <mesh geometry={geo.cashLed} material={leds.cash} position={[SLOT.cash[0], SLOT.cash[1], BAND_Z - 0.0005]} {...sel("presenter")} />
        <mesh geometry={geo.depLed} material={leds.deposit} position={[SLOT.deposit[0], SLOT.deposit[1], BAND_Z - 0.0005]} {...sel("validator")} />
        <mesh geometry={geo.seam} material={leds.receipt} position={[SLOT.receipt[0], SLOT.receipt[1] + 0.0105, BAND_Z + 0.0062]} scale={[0.03, 0.0018, 0.001]} {...sel("receipt-printer")} />
      </Small>
      <group ref={refs.card} visible={false} rotation={[0, Math.PI / 2, 0]} {...sel("card-reader")}>
        <mesh geometry={geo.card} material={cardMats} />
      </group>
      <mesh ref={refs.bundle} geometry={geo.bundle} material={notesMat} visible={false} castShadow {...sel("presenter")} />
      <mesh ref={refs.receipt} geometry={geo.receipt} material={loose.paper} visible={false} {...sel("receipt-printer")} />
    </group>
  );
}

/** The shell with its safe door hinged on the left. */
function ShellWithDoor({ geo, m, ghost = null, ghostSafe = null, doorRef, doorProps = {}, edgesOf = null }) {
  const g = ghost;
  const sideRot = [0, -Math.PI / 2, 0];
  const pick = (solid) => g ?? solid;
  const ro = g ? 2 : 0;
  const parts = [
    ["sideR", geo.side, pick(m.steel), [ATM.W / 2 - 0.003, 0, 0], sideRot],
    ["sideL", geo.side, pick(m.steel), [-ATM.inner - 0.003, 0, 0], sideRot],
    ["fascia", geo.fascia, pick(m.navy), [ATM.inner - 0.004, 0, 0], sideRot],
    ["back", geo.back, pick(m.steelV), [0, (ATM.H + 0.075) / 2, -ATM.D + 0.006], [0, 0, 0]],
    ["top", geo.top, pick(m.steel), [0, ATM.H - 0.006, -0.44], [0, 0, 0]],
    ["plinth", geo.plinth, pick(m.rubber), [0, 0.0375, -0.385], [0, 0, 0]],
    ["topper", geo.topper, pick(m.navy), TOPPER.c, [0, 0, 0]],
  ];
  return (
    <group>
      {parts.map(([key, geometry, material, position, rotation]) => (
        <mesh key={key} geometry={geometry} material={material} position={position} rotation={rotation} castShadow={!g} receiveShadow={!g} renderOrder={ro}>
          {edgesOf && <lineSegments geometry={edgesOf(geometry)} material={edgesOf.material} />}
        </mesh>
      ))}
      <group position={SCREEN_CENTRE} rotation={[SCREEN_TILT, 0, 0]}>
        <mesh geometry={geo.surround} material={pick(m.blackGlass)} position={[0, 0, -0.015]} castShadow={!g} renderOrder={ro}>
          {edgesOf && <lineSegments geometry={edgesOf(geo.surround)} material={edgesOf.material} />}
        </mesh>
      </group>
      <group ref={doorRef} position={[-ATM.inner + 0.0025, 0, 0]} userData={{ dynamic: true }} {...doorProps}>
        <mesh geometry={geo.door} material={ghostSafe ?? m.steel} position={[ATM.inner - 0.0025, 0.4325, -0.02]} castShadow={!g} receiveShadow={!g} renderOrder={ro}>
          {edgesOf && <lineSegments geometry={edgesOf(geo.door)} material={edgesOf.material} />}
        </mesh>
        {!g && <mesh geometry={geo.doorPanel} material={m.navy} position={[ATM.inner - 0.0025, 0.39, 0.0025]} />}
      </group>
    </group>
  );
}

/** The emblem, plaque and lock on the safe door, moving with it. */
function DoorDetails({ geo, m, plaqueMat, doorRef }) {
  const group = useRef();
  useFrame(() => {
    if (group.current && doorRef.current) group.current.rotation.y = doorRef.current.rotation.y;
  });
  return (
    <group ref={group} position={[-ATM.inner + 0.0025, 0, 0]} userData={{ dynamic: true }}>
      <group position={[ATM.inner - 0.0025, 0, 0]}>
        <mesh geometry={geo.plane} material={m.emblem} position={[0, 0.405, 0.0058]} scale={[0.2, 0.175, 1]} />
        <mesh geometry={geo.plane} material={plaqueMat} position={[0, 0.7, 0.0012]} scale={[0.27, 0.0675, 1]} />
        <mesh geometry={geo.lock} material={m.gold} position={[0.268, 0.7, 0.002]} rotation={[Math.PI / 2, 0, 0]} />
        <mesh geometry={geo.seam} material={m.hole} position={[0.268, 0.7, 0.0052]} scale={[0.0025, 0.012, 0.001]} />
        <mesh geometry={geo.seam} material={m.gold} position={[0, 0.192, 0.0058]} scale={[0.5, 0.003, 0.001]} />
      </group>
    </group>
  );
}
