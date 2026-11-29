// The Banking edition's 3D digital twin: one Al Thuraya ATM (a Nexa recycler) in its branded pod at the mall, alive
// with a transaction every 20 s, with an X-ray of its modules (safe, cassettes and note stacks, pick module, belts,
// validator, printer, PC core, UPS, router) and its live sensors. Alarms show on the machine itself.
import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import Atm from "./Atm.jsx";
import Lobby, { Studio } from "./Lobby.jsx";
import Internals from "./Internals.jsx";
import Overlays from "./Overlays.jsx";
import OnLayer from "./OnLayer.jsx";
import { KitContext, createKit } from "./kit.js";
import { BOXES, NEIGHBOUR_X } from "./layout.js";
import { transaction } from "./timeline.js";

export const VIEWS = [
  { id: "hero", label: "The ATM", position: [-1.5, 1.24, 3.36], target: [0.3, 1.08, -0.12], fov: 38 },
  { id: "customer", label: "Customer's view", position: [0.04, 1.63, 0.98], target: [0.0, 1.16, 0.06], fov: 40 },
  { id: "fascia", label: "Card & PIN pad", position: [0.52, 1.43, 0.64], target: [0.1, 1.13, 0.16], fov: 30 },
  { id: "cash", label: "Cash dispenser", position: [-0.44, 1.1, 0.8], target: [0.0, 0.93, 0.13], fov: 32 },
  { id: "safe", label: "Safe & cassettes", position: [1.02, 1.02, 1.62], target: [0.02, 0.66, -0.2], fov: 38 },
  { id: "lobby", label: "The lobby", position: [-2.7, 1.85, 4.7], target: [0.45, 1.15, -0.1], fov: 40 },
];

export const ANCHORS = {
  "card-reader": [0.212, 1.215, 0.172],
  "anti-skimming": [0.276, 1.17, 0.206],
  "pin-pad": [0, 1.172, 0.24],
  touchscreen: [-0.13, 1.5, 0.125],
  contactless: [-0.212, 1.215, 0.17],
  presenter: [0, 0.99, 0.16],
  camera: [0.05, 1.5, 0.232],
  dispenser: [0, 0.665, -0.1],
  cassettes: [-0.13, 0.56, -0.08],
  validator: [-0.2, 0.975, -0.02],
  "deposit-cassette": [-0.16, 0.6, -0.58],
  "reject-bin": [0.17, 0.75, -0.6],
  transport: [0.06, 0.86, -0.07],
  safe: [0.27, 0.83, 0.03],
  "receipt-printer": [0.25, 1.03, -0.05],
  network: [-0.2, 1.53, -0.6],
  ups: [-0.19, 1.03, -0.56],
  "pc-core": [-0.12, 1.475, -0.55],
  climate: [-0.3, 1.185, -0.26],
};

export const LENSES = [
  { id: "operations", label: "Operations" },
  { id: "inside", label: "X-ray inside" },
  { id: "security", label: "Security" },
  { id: "cash", label: "Cash" },
];

export const CAMERA = { position: VIEWS[0].position, fov: 38, near: 0.05, far: 200 };
export const LIMITS = { minDistance: 0.35, maxDistance: 9, minPolarAngle: 0.25, maxPolarAngle: 1.62 };
export const FINISH = { bloom: 0.7, threshold: 1.05 };

const LOWER = new Set(["cassettes", "dispenser", "deposit-cassette", "reject-bin", "transport", "safe"]);
const UPPER = new Set(["validator", "receipt-printer", "ups", "network", "pc-core", "climate"]);
const SCAN_TOP = 1.86;
const SAFE_TOP = 0.8;
// How high the X-ray opens for a module inside: the safe, the dispense band, the climate sensor, the top.
const REVEAL = { cassettes: SAFE_TOP, dispenser: SAFE_TOP, "deposit-cassette": SAFE_TOP, "reject-bin": SAFE_TOP, safe: SAFE_TOP, transport: 1.08, validator: 1.08, "receipt-printer": 1.08, ups: 1.08, climate: 1.25, network: SCAN_TOP, "pc-core": SCAN_TOP };

const alarmed = (a) => Boolean(a && (a.alarm || a.status === "alarm"));

/** What the alarms and the ATM's record mean for the machine: its mode, its screen and the visual cues. */
function stateOf(assets, info) {
  const on = (id) => alarmed(assets?.[id]);
  const record = String(info?.status ?? "");
  const site = String(info?.name ?? "").split(",").slice(1).join(",").trim() || "this site";
  const nearest = `Recycler 2, ${site} · right beside this ATM`;
  const f = {
    cardStuck: on("card-reader"),
    skimmer: on("anti-skimming"),
    cashJam: on("dispenser"),
    safeOpen: on("safe"),
    dark: on("ups"),
    offline: on("network"),
    noReceipts: on("receipt-printer"),
    limitedCash: on("cassettes"),
    depositWarn: on("validator") || on("deposit-cassette"),
    serviceDue: on("pc-core"),
  };
  const outByRecord = /out of service/i.test(record);
  const cardlessByRecord = /card-?less/i.test(record);
  const depositsPaused = /deposits paused/i.test(record) || on("deposit-cassette");
  let out = null;
  if (f.skimmer) out = { title: "Temporarily out of service", detail: "This ATM is closed for a security check.", nearest };
  else if (f.cashJam) out = { title: "Cash withdrawals unavailable", detail: "This ATM took itself out of service: an engineer is on the way.", nearest };
  else if (f.offline) out = { title: "Temporarily out of service", detail: "The connection to the bank is down. Please try again shortly.", nearest };
  else if (f.safeOpen) out = { title: "Temporarily out of service", detail: "Maintenance in progress.", nearest };
  else if (outByRecord) out = { title: "Temporarily out of service", detail: "We are sorry for the inconvenience.", nearest };
  f.mode = f.dark ? "dark" : out ? "out" : f.cardStuck || cardlessByRecord ? "cardless" : "card";
  f.cardless = f.mode === "cardless";
  f.out = out;
  f.notices = { limitedCash: f.limitedCash, noReceipts: f.noReceipts, cardlessOnly: f.cardless, depositsPaused, noCash: f.cashJam };
  f.chips = [
    { text: "Cash", off: Boolean(out) },
    { text: "Deposits", off: Boolean(out) || depositsPaused },
    { text: "Card-less", off: Boolean(out) },
  ];
  const tone = (set) => {
    const hot = [...set].filter((id) => on(id));
    if (!hot.length) return null;
    return hot.some((id) => assets[id]?.status === "alarm") ? "#ff3344" : "#ffae3d";
  };
  f.seamLowTone = tone(LOWER);
  f.seamUpTone = f.dark ? "#ffb02e" : tone(UPPER);
  f.seamLow = Boolean(f.seamLowTone) && !f.safeOpen;
  f.seamUp = Boolean(f.seamUpTone);
  f.screenKey = [f.mode, out?.title, f.limitedCash, f.noReceipts, depositsPaused].join("|");
  return f;
}

export default function Scene({ assets, selected, onSelect, lens = "operations", quality = "high", subject, subjectInfo, kpis }) {
  // HTML hotspots attach to the element that receives the pointer events, known only once the canvas exists.
  const connected = useThree((s) => s.events.connected);
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const raycaster = useThree((s) => s.raycaster);
  const kit = useMemo(() => createKit(quality), [quality]);
  useEffect(() => () => kit.dispose(), [kit]);
  useEffect(() => {
    const before = gl.localClippingEnabled;
    gl.localClippingEnabled = true;
    return () => {
      gl.localClippingEnabled = before;
      document.body.style.cursor = "";
    };
  }, [gl]);
  // Layer 1 holds what the floor's reflection skips (the X-ray modules, labels): the camera and the pointer see it.
  useEffect(() => {
    camera.layers.enable(1);
    raycaster.layers.enable(1);
    return () => {
      camera.layers.disable(1);
      raycaster.layers.disable(1);
    };
  }, [camera, raycaster]);

  const info = useMemo(() => {
    const i = subjectInfo ?? {};
    return { id: i.id ?? subject ?? "ATM-MOQ-01", name: i.name ?? "ATM 1, Mall of Qatar", location: i.location ?? "Mall of Qatar, ground floor, east entrance", model: i.model ?? "Nexa CX-80", status: i.status ?? "In service", cash: i.cash ?? null };
  }, [subject, subjectInfo]);
  const flags = useMemo(() => stateOf(assets, info), [assets, info]);
  const neighbour = useMemo(() => {
    const site = String(info.name).split(",").slice(1).join(",").trim() || "Mall of Qatar";
    return { id: "neighbour", name: `Recycler 2, ${site}`, location: info.location, model: "Nexa RX-60 recycler" };
  }, [info]);

  // The X-ray scan: how high the shell is see-through. The inside lens opens it all, the cash lens the safe; and an alarm
  // or a selection on a module inside opens it to that module, so the alarm is always seen on the equipment itself.
  const sel = selected && BOXES[selected] ? selected : null;
  const revealOf = (id) => REVEAL[id] ?? 0;
  const alarmReveal = Math.max(0, ...Object.keys(REVEAL).filter((id) => id !== "safe" && alarmed(assets?.[id])).map(revealOf));
  const scanTarget = lens === "inside" ? SCAN_TOP : Math.max(lens === "cash" ? SAFE_TOP : 0, alarmReveal, sel ? revealOf(sel) : 0);
  const scan = useRef({ y: 0 });
  const [ghostOn, setGhostOn] = useState(false);
  const live = useRef(null);
  const neighbourLive = useRef(transaction(0, "card"));
  useFrame(({ clock }, dt) => {
    live.current = transaction(clock.elapsedTime, flags.mode);
    neighbourLive.current = { ...transaction(clock.elapsedTime + 7, "out"), phase: "welcome", phaseT: clock.elapsedTime % 20 };
    const s = scan.current;
    const step = Math.min(1, dt) * 1.5;
    s.y = s.y < scanTarget ? Math.min(scanTarget, s.y + step) : Math.max(scanTarget, s.y - step);
    kit.clip.above.constant = -s.y;
    kit.clip.below.constant = s.y;
    const on = s.y > 0.002;
    if (on !== ghostOn) setGhostOn(on);
  }, -1);

  if (!connected) return null;
  const dim = lens === "inside" ? 1 : lens === "cash" ? 0.55 : lens === "security" ? 0.3 : 0;
  return (
    <KitContext.Provider value={kit} key={quality}>
      <Studio />
      <Lobby quality={quality} dim={dim} emergency={flags.dark} />
      <group onPointerMissed={() => onSelect?.(null)}>
        <Atm main live={live} flags={flags} info={info} onSelect={onSelect} ghostOn={ghostOn} scan={scan} />
        <group position={[NEIGHBOUR_X, 0, 0]}>
          <Atm main={false} live={neighbourLive} flags={{ dark: flags.dark, notices: {}, chips: [{ text: "Cash" }, { text: "Deposits" }, { text: "Card-less" }] }} info={neighbour} />
        </group>
        {ghostOn && (
          <OnLayer>
            <Internals assets={assets} live={live} flags={flags} onSelect={onSelect} lens={lens} scan={scan} />
          </OnLayer>
        )}
        <OnLayer>
          <Overlays assets={assets} selected={sel} lens={lens} live={live} flags={flags} scan={scan} kpis={kpis} />
        </OnLayer>
      </group>
    </KitContext.Provider>
  );
}
