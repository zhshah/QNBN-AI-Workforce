import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, BadgeCheck, Check, CircleAlert, Cpu, DoorOpen, LoaderCircle, Mic, Nfc, RotateCcw, ScanFace, ShieldCheck, Star, UserRound, Volume2, VolumeX, X } from "lucide-react";
import { api } from "../../api.js";
import { smallEmblem, useBranding } from "../../branding.jsx";
import { can, useAccess } from "../access/accessStore.js";
import { hotelTime } from "../activity/activity.js";
import { CameraNotice, CameraPicker, useCamera } from "./camera.jsx";
import { drawHud, measure } from "./faceHud.js";
import { createSound, rememberSound, soundOn } from "./faceSound.js";
import "./faceid.css";

// Timing (ms): a face held steady starts the scan, which shows for at least scanMin; then the look-up, then the verdict.
const TIMING = { steady: 1100, scanMin: 3400, scanMax: 10_000, lost: 3000, xref: 1900 };
const QUICK = { steady: 800, scanMin: 1200, scanMax: 10_000, lost: 3000, xref: 500 };
const XREF_STEP = 90;
const BACKENDS = { wasm: "WebAssembly SIMD", webgl: "WebGL", cpu: "CPU", webgpu: "WebGPU" };
const CAMERA_PHASES = new Set(["boot", "acquire", "scan"]);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mean = (values) => values.reduce((s, v) => s + v, 0) / values.length;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const signed = (n) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(1)}`;
const mb = (bytes) => (bytes / 1_048_576).toFixed(1);
const dayMonth = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const lerp = (a, b, k) => a + (b - a) * k;

/** Where the overlay lives: the presentation-mode element when the stage is full screen, else the page. */
function useOverlayRoot() {
  const [root, setRoot] = useState(() => document.fullscreenElement ?? document.body);
  useEffect(() => {
    const onChange = () => setRoot(document.fullscreenElement ?? document.body);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  return root;
}

function useReducedMotion() {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const onChange = () => setReduced(list.matches);
    list.addEventListener("change", onChange);
    return () => list.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/** The HUD's colours as the canvas needs them, resolved from the theme tokens on the overlay. */
function readColors(el) {
  const probe = document.createElement("i");
  el.appendChild(probe);
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const rgb = (name, fallback) => {
    probe.style.color = `var(${name}, ${fallback})`;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = fallback;
    ctx.fillStyle = getComputedStyle(probe).color;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  const [green, bright, warn] = [rgb("--fid-green", "#3dff9a"), rgb("--fid-bright", "#dcffea"), rgb("--fid-warn", "#ffb347")];
  probe.remove();
  const css = ([r, g, b], a = 1) => `rgba(${r}, ${g}, ${b}, ${a})`;
  return { green: css(green), bright: css(bright), warn: css(warn), glow: css(green, 0.32) };
}

/** The camera frame as it shows on screen (mirrored), kept only on this screen for the verdict. */
function freeze(video) {
  if (!video?.videoWidth) return null;
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0);
  return { url: canvas.toDataURL("image/jpeg", 0.86), width: canvas.width, height: canvas.height };
}

function BootLog({ engine, face, camera, liveOk, library }) {
  const stage = engine.stage;
  const after = (s) => ["models", "enrol", "ready"].indexOf(stage) >= ["models", "enrol", "ready"].indexOf(s);
  const rows = [
    ["engine", "Face engine", stage === "error" ? "bad" : engine.backend ? "ok" : "run", engine.backend ? `${library ? `${library.name} ${library.version} · TensorFlow.js ${library.tfjs ?? ""}` : "face-api"} · ${BACKENDS[engine.backend]}` : "Starting TensorFlow.js…"],
    ["nets", "Neural networks", stage === "error" ? "bad" : after("enrol") ? "ok" : stage === "models" ? "run" : "wait", `Detector, 68 landmarks, face descriptor · ${mb(Math.min(engine.loaded, engine.total))} / ${mb(engine.total)} MB`],
    ["photos", "Photos on file", stage === "error" ? "bad" : stage === "ready" ? "ok" : stage === "enrol" ? "run" : "wait", stage === "ready" ? `${face.guestId} · ${engine.references.length} enrolled with consent` : `${face.guestId} · enrolling`],
    ["camera", "Camera", camera.status === "error" ? "bad" : liveOk ? "ok" : "run", liveOk ? `${camera.label}${camera.size ? ` · ${camera.size}` : ""}` : camera.status === "error" ? "Not available" : "Starting…"],
    ["privacy", "Privacy", "ok", "Compared on this device · no image leaves it"],
  ];
  const pct = Math.round((100 * Math.min(engine.loaded, engine.total)) / engine.total);
  return (
    <section className="fid-boot" aria-label="Starting the face scanner">
      <p className="fid-boot-title">
        <Cpu size={16} aria-hidden="true" /> Initialising biometric scanner
      </p>
      <ol>
        {rows.map(([key, label, state, detail]) => (
          <li key={key} className={`is-${state}`}>
            <span className="fid-boot-icon">{state === "ok" ? <Check size={13} /> : state === "bad" ? <CircleAlert size={13} /> : state === "run" ? <LoaderCircle size={13} className="spin" /> : null}</span>
            <b>{label}</b>
            <span>{detail}</span>
          </li>
        ))}
      </ol>
      <div className="fid-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Neural networks loaded">
        <i style={{ "--v": pct / 100 }} />
      </div>
    </section>
  );
}

function Readouts({ hud, faces, backend }) {
  const m = hud?.mm;
  const rows = [
    ["Detection", hud ? `${(hud.score * 100).toFixed(1)}%` : "—"],
    ["Face", hud ? `${Math.round(hud.box.width)} × ${Math.round(hud.box.height)} px` : "—"],
    ["Yaw · pitch · roll", m ? `${signed(m.yaw)}° ${signed(m.pitch)}° ${signed(m.roll)}°` : "—"],
    ["Interocular (est.)", m ? `${m.iod.toFixed(1)} mm` : "—"],
    ["Landmarks", hud ? "68 / 68" : "0 / 68"],
    ["Faces in view", String(faces)],
    ["Engine", `${backend ? backend.toUpperCase() : "—"}${hud?.fps ? ` · ${hud.fps.toFixed(1)} fps` : ""}`],
  ];
  return (
    <aside className="fid-side is-left" aria-label="Subject">
      <h3>Subject</h3>
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

function Signature({ face, values, frames, threshold, need, live }) {
  const text = (values ?? []).map((v) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(3)}`);
  return (
    <aside className="fid-side is-right" aria-label="Face signature">
      <h3>Photo on file</h3>
      <figure className="fid-ref">
        <img src={face.passportPhoto || face.photo} alt="" />
        <figcaption>
          <b>{face.guestId}</b>
          <span>Enrolled with consent</span>
        </figcaption>
      </figure>
      <h3>{live ? "Live signature · 128-d" : "Signature on file · 128-d"}</h3>
      <div className={`fid-stream${live ? " is-live" : ""}`} aria-hidden="true">
        <div>
          {[...text, ...text].map((v, i) => (
            <span key={i}>{v}</span>
          ))}
        </div>
      </div>
      <h3>
        Match frames <small>threshold {threshold.toFixed(2)}</small>
      </h3>
      <ol className="fid-frames" aria-label="Distance per camera frame">
        {Array.from({ length: Math.max(need, Math.min(6, frames.length)) }, (_, i) => frames[frames.length > 6 ? frames.length - 6 + i : i]).map((f, i) => (
          <li key={i} className={f ? (f.ok ? "is-ok" : "is-bad") : ""} style={{ "--d": f ? Math.min(1, Math.max(0, (f.similarity - 40) / 60)) : 0 }}>
            <i />
            <span>{f ? f.distance.toFixed(2) : "··"}</span>
          </li>
        ))}
      </ol>
    </aside>
  );
}

function CrossReference({ face, decision, capture, tick, locked }) {
  const tiles = useMemo(() => {
    const others = face.records.sample.map((r) => ({ ...r, onFile: false }));
    const me = { id: face.guestId, name: face.name, onFile: true };
    return [...others.slice(0, 7), me, ...others.slice(7)].slice(0, 12);
  }, [face]);
  const lit = locked ? tiles.findIndex((t) => t.onFile) : (tick * 5) % tiles.length;
  return (
    <section className="fid-xref" aria-label="Cross-referencing guest records">
      <header>
        <p className="fid-xref-title">Cross-referencing guest records…</p>
        <p className="fid-xref-sub">
          Guests arriving or in house today · {face.records.count} records · face on file: 1 · 1:1 on this device
        </p>
      </header>
      <div className="fid-xref-body">
        <figure className="fid-xref-live">
          {capture ? <img src={capture.url} alt="" /> : <UserRound aria-hidden="true" />}
          <figcaption>Live capture</figcaption>
        </figure>
        <ul className="fid-tiles">
          {tiles.map((t, i) => (
            <li key={t.id} className={`${i === lit ? "is-lit" : ""}${t.onFile ? " is-file" : ""}${locked && t.onFile ? (decision.matched ? " is-match" : " is-nomatch") : ""}`}>
              {t.onFile && (i === lit || locked) ? <img src={face.passportPhoto || face.photo} alt="" /> : <UserRound aria-hidden="true" />}
              <b>{t.id}</b>
              <span>{t.name}</span>
              <small>{t.onFile ? (locked ? (decision.matched ? `MATCH ${decision.similarity}%` : `NO MATCH ${decision.similarity}%`) : "FACE ON FILE") : "NO FACE ON FILE"}</small>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function DigitalKey({ room, brand, emblem }) {
  return (
    <div className="fid-keycard" aria-label={`Digital room key, room ${room.number}`}>
      <span className="fid-keycard-brand">
        {emblem && <img src={emblem} alt="" />}
        {brand}
      </span>
      <b>{room.number}</b>
      <small>
        Floor {room.floor} · {room.type}
      </small>
      <span className="fid-keycard-nfc">
        <Nfc size={15} aria-hidden="true" /> Mobile key · {brand} app
      </span>
    </div>
  );
}

/**
 * Face ID check-in for the booking with a face on file (the presenter's): the camera is compared, on this device, with
 * the photos on file (face-api: 68 landmarks and a 128-number face descriptor), a few frames in a row must agree, and a
 * match checks the booking in on the server exactly as a passport scan would. Anyone else gets a polite "no match".
 */
export default function FaceCheckIn({ config, clock, face: profile, callId, onBack, onClose, onTalk }) {
  const [face, setFace] = useState(profile);
  const [phase, setPhase] = useState("boot");
  const [engine, setEngine] = useState({ stage: "idle", loaded: 0, total: 1, backend: null, references: [], error: null });
  const [session, setSession] = useState(null);
  const [hud, setHud] = useState(null);
  const [faces, setFaces] = useState(0);
  const [frames, setFrames] = useState([]);
  const [steady, setSteady] = useState(0);
  const [decision, setDecision] = useState(null);
  const [capture, setCapture] = useState(null);
  const [result, setResult] = useState(null);
  const [failure, setFailure] = useState(null);
  const [notice, setNotice] = useState(null);
  const [sound, setSound] = useState(soundOn);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [back, setBack] = useState(12);
  useAccess();
  const branding = useBranding();
  const reduced = useReducedMotion();
  const T = reduced ? QUICK : TIMING;
  const rootRef = useRef(null);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const engineRef = useRef(null);
  const trackRef = useRef({ face: null, seenAt: 0, lastAt: 0, steadySince: 0, smooth: null, frozen: null });
  const scanRef = useRef(null);
  const liveRef = useRef({});
  const handlerRef = useRef(null);
  const soundRef = useRef(null);
  const askedRef = useRef(false);
  const openedAt = useRef(Date.now());
  const root = useOverlayRoot();
  const cameraOn = CAMERA_PHASES.has(phase);
  const camera = useCamera(videoRef, { active: cameraOn, facing: "user", memory: "kiosk-camera-face" });
  const liveOk = camera.status === "on" && !camera.picture;
  // Entering or leaving full screen moves the overlay (and a new video element) to another root: the camera restarts.
  const rootSeen = useRef(root);
  useEffect(() => {
    if (rootSeen.current === root) return;
    rootSeen.current = root;
    if (CAMERA_PHASES.has(phase)) camera.retry();
  }, [root, phase, camera]);
  const threshold = face.threshold ?? 0.42;
  const need = face.frames ?? 3;
  const brand = config.hotelBrand ?? config.hotelName;
  soundRef.current ??= createSound();
  const sfx = soundRef.current;
  liveRef.current = { phase, reduced, decision, scanStartedAt: scanRef.current?.startedAt ?? 0, steady: T.steady, scanMin: T.scanMin };

  useEffect(() => () => soundRef.current?.close(), []);
  useEffect(() => sfx.setMuted(!sound), [sfx, sound]);
  // The page under the kiosk does not scroll, and a phone keeps its own width: a page wider than the phone would
  // otherwise widen the screen the scanner covers.
  useEffect(() => {
    const html = document.documentElement;
    const meta = document.querySelector('meta[name="viewport"]');
    const before = { overflow: html.style.overflow, viewport: meta?.getAttribute("content") };
    html.style.overflow = "hidden";
    meta?.setAttribute("content", "width=device-width, initial-scale=1, minimum-scale=1");
    return () => {
      html.style.overflow = before.overflow;
      if (meta && before.viewport != null) meta.setAttribute("content", before.viewport);
    };
  }, []);

  // The engine: loaded once per page (the passport scanner may have started it already).
  useEffect(() => {
    let live = true;
    let off = null;
    import("./faceEngine.js").then(
      (m) => {
        if (!live) return;
        engineRef.current = m;
        setEngine(m.engineState());
        off = m.onEngine((s) => live && setEngine(s));
        m.prepare(profile).then(
          (s) => live && setSession(s),
          () => {},
        );
      },
      () => live && setEngine((e) => ({ ...e, stage: "error", error: "The face engine could not be loaded: check the connection, then try again" })),
    );
    return () => {
      live = false;
      off?.();
    };
  }, [profile]);

  const retryEngine = () => engineRef.current?.prepare(face).then(setSession, () => {});

  useEffect(() => {
    if (phase === "boot" && session && liveOk) {
      sfx.blip();
      setPhase("acquire");
    }
  }, [phase, session, liveOk, sfx]);

  const startScan = () => {
    scanRef.current = { startedAt: performance.now(), frames: [], ok: 0, bad: 0, decision: null, lastFaceAt: performance.now() };
    setFrames([]);
    setNotice(null);
    sfx.lock();
    setPhase("scan");
  };

  const finish = (found) => {
    const s = scanRef.current;
    const shot = freeze(videoRef.current);
    trackRef.current.frozen = shot ? { points: found?.points ?? trackRef.current.face?.points, width: shot.width, height: shot.height } : null;
    setCapture(shot);
    setDecision(s.decision);
    setTick(0);
    sfx.chatter();
    setPhase("xref");
  };

  // Every result from the engine: tracking, the steady face that starts the scan, and the frames that decide it.
  handlerRef.current = (found, ms, from) => {
    // A result the loop of the phase before still delivered.
    if (from !== phase) return undefined;
    const now = performance.now();
    const tr = trackRef.current;
    tr.fps = tr.lastAt ? 1000 / Math.max(1, now - tr.lastAt) : 1000 / Math.max(1, ms);
    tr.lastAt = now;
    if (found) {
      tr.face = found;
      tr.seenAt = now;
    } else if (now - tr.seenAt > 700) tr.face = null;
    const video = videoRef.current;
    if (phase === "acquire") {
      const placed = found && video?.videoWidth && found.box.width >= video.videoWidth * 0.07;
      tr.steadySince = placed ? tr.steadySince || now : 0;
      if (placed && now - tr.steadySince >= T.steady) return startScan();
    }
    if (phase === "scan" && scanRef.current) {
      const s = scanRef.current;
      if (found) {
        s.lastFaceAt = now;
        s.lastFace = found;
        const ok = found.distance <= threshold;
        s.ok = ok ? s.ok + 1 : 0;
        s.bad = ok ? 0 : s.bad + 1;
        s.frames.push({ distance: found.distance, ok, reference: found.reference, similarity: engineRef.current.similarity(found.distance, threshold) });
        setFrames([...s.frames]);
        sfx.tick();
        if (!s.decision) {
          const decide = (matched, run) => {
            const distance = mean(run.map((f) => f.distance));
            return { matched, distance, similarity: engineRef.current.similarity(distance, threshold), frames: run.length, reference: run.at(-1).reference };
          };
          if (s.ok >= need) s.decision = decide(true, s.frames.slice(-need));
          else if (s.bad >= need) s.decision = decide(false, s.frames.slice(-need));
          else if (now - s.startedAt > T.scanMax) s.decision = decide(median(s.frames.map((f) => f.distance)) <= threshold, s.frames);
        }
      } else if (!s.decision && now - s.lastFaceAt > T.lost) {
        setNotice("Face lost: look at the camera, inside the frame");
        tr.steadySince = 0;
        setPhase("acquire");
        return undefined;
      }
      if (s.decision && now - s.startedAt >= T.scanMin) return finish(s.lastFace);
    }
    if (!tr.shownAt || now - tr.shownAt > 160) {
      tr.shownAt = now;
      setFaces(found ? found.count : 0);
      setSteady(phase === "acquire" && tr.steadySince ? Math.min(1, (now - tr.steadySince) / T.steady) : 0);
      setHud(tr.face ? { score: tr.face.score, box: tr.face.box, mm: measure(tr.face.points), fps: tr.fps, descriptor: tr.face.descriptor ? Array.from(tr.face.descriptor) : null } : null);
    }
    return undefined;
  };

  // The engine's loop while the camera looks for a face (fast detector) and while it scans (descriptor every frame).
  useEffect(() => {
    const m = engineRef.current;
    if (!session || !m || (phase !== "acquire" && phase !== "scan")) return undefined;
    let stop = false;
    (async () => {
      while (!stop) {
        const video = videoRef.current;
        if (!video || video.readyState < 2 || !video.videoWidth) {
          await wait(120);
          continue;
        }
        const began = performance.now();
        let found = null;
        try {
          found = phase === "scan" ? await m.verify(video, session.references) : await m.locate(video);
        } catch {
          found = null;
        }
        if (stop) break;
        handlerRef.current(found, performance.now() - began, phase);
        await wait(phase === "scan" ? 40 : 20);
      }
    })();
    return () => {
      stop = true;
    };
  }, [phase, session]);

  // The overlay, every display frame: brackets, mesh, scan line and labels on the smoothed landmarks.
  useEffect(() => {
    const el = rootRef.current;
    const colors = readColors(el);
    const started = performance.now();
    let frame = 0;
    let last = started;
    const draw = (now) => {
      frame = requestAnimationFrame(draw);
      const canvas = canvasRef.current;
      const video = videoRef.current;
      if (!canvas) return;
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const live = liveRef.current;
      const tr = trackRef.current;
      const frozen = !CAMERA_PHASES.has(live.phase) ? tr.frozen : null;
      const target = frozen?.points ?? tr.face?.points ?? null;
      const vw = frozen?.width ?? video?.videoWidth ?? 0;
      const vh = frozen?.height ?? video?.videoHeight ?? 0;
      const k = 1 - Math.exp(-(now - last) / 70);
      last = now;
      if (!target || !vw) {
        tr.smooth = null;
        ctx.clearRect(0, 0, W, H);
        return;
      }
      tr.smooth = tr.smooth && !frozen ? tr.smooth.map((p, i) => [lerp(p[0], target[i][0], k), lerp(p[1], target[i][1], k)]) : target;
      const s = Math.max(W / vw, H / vh);
      const ox = (W - vw * s) / 2;
      const oy = (H - vh * s) / 2;
      const map = (x, y) => [W - (ox + x * s), oy + y * s];
      const scan = live.phase === "scan" ? Math.min(1, (now - live.scanStartedAt) / live.scanMin) : 1;
      const lock = live.phase === "acquire" ? 0.25 + 0.75 * (tr.steadySince ? Math.min(1, (now - tr.steadySince) / live.steady) : 0) : 1;
      drawHud(ctx, { width: W, height: H, map, safe: { top: Math.min(84, H * 0.12), bottom: H - Math.min(118, H * 0.16) } }, { points: tr.smooth }, { phase: live.phase, scan, lock, matched: live.decision ? live.decision.matched : null, t: (now - started) / 1000, reduced: live.reduced, colors, mm: measure(tr.smooth) });
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  // The look-up: records flicker past, the one with a face on file locks, then the verdict.
  useEffect(() => {
    if (phase !== "xref") return undefined;
    const flicker = setInterval(() => {
      setTick((n) => n + 1);
      if (!reduced) sfx.tick();
    }, XREF_STEP);
    const done = setTimeout(() => setPhase(decision?.matched ? "match" : "nomatch"), T.xref);
    return () => {
      clearInterval(flicker);
      clearTimeout(done);
    };
  }, [phase, decision, reduced, sfx, T.xref]);

  // A match checks the booking in (or welcomes back a guest in house); the server holds the measurement to its own rules.
  useEffect(() => {
    if (phase === "nomatch") sfx.nomatch();
    if (phase !== "match" || askedRef.current) return;
    askedRef.current = true;
    sfx.match();
    const m = engineRef.current;
    api
      .checkinFace({
        callId: callId ?? undefined,
        guestId: face.guestId,
        flowSec: (Date.now() - openedAt.current) / 1000,
        match: { distance: decision.distance, frames: decision.frames, reference: decision.reference, backend: engine.backend, model: m.MODEL },
      })
      .then(setResult, (error) => setFailure(error.message));
  }, [phase, decision, callId, face.guestId, engine.backend, sfx]);

  const welcomed = result && (result.ok || result.outcome === "already_checked_in");
  // During a conversation the stage goes back to the avatar after the welcome card has been seen.
  useEffect(() => {
    if (!welcomed || !callId) return undefined;
    const timer = setInterval(() => setBack((n) => n - 1), 1000);
    return () => clearInterval(timer);
  }, [welcomed, callId]);
  useEffect(() => {
    if (back <= 0) onClose();
  }, [back, onClose]);

  const again = () => {
    askedRef.current = false;
    scanRef.current = null;
    trackRef.current = { ...trackRef.current, face: null, steadySince: 0, frozen: null, smooth: null };
    setDecision(null);
    setCapture(null);
    setResult(null);
    setFailure(null);
    setFrames([]);
    setBack(12);
    setPhase(session ? "acquire" : "boot");
  };

  const resetCheckIn = async () => {
    setBusy(true);
    try {
      const r = await api.checkinFaceReset();
      setFace(r.face);
      again();
      setNotice(`Booking ${r.face.booking.confirmation} is arriving today again: look at the camera to check in`);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleSound = () => {
    rememberSound(!sound);
    setSound(!sound);
  };

  const scanProgress = phase === "scan" && scanRef.current ? Math.min(1, (performance.now() - scanRef.current.startedAt) / T.scanMin) : 0;
  const okFrames = frames.length ? frames.slice(-need).filter((f) => f.ok).length : 0;
  const status =
    phase === "boot"
      ? engine.stage === "error"
        ? engine.error
        : "Initialising the on-device face engine"
      : phase === "acquire"
        ? !liveOk
          ? "Waiting for the camera"
          : hud
            ? steady > 0
              ? `Target lock ${Math.round(steady * 100)}% · hold still`
              : "Face detected · look straight at the camera"
            : "No face detected · step in front of the camera"
        : phase === "scan"
          ? scanProgress < 0.36
            ? `Analysing 68 facial landmarks · ${Math.min(68, Math.round((scanProgress / 0.36) * 68))} / 68`
            : frames.length < need
              ? `Computing 128-d face signature · frame ${frames.length + 1} of ${need}`
              : `Comparing with the photo on file · ${okFrames} of ${need} frames match`
          : phase === "xref"
            ? "Cross-referencing guest records"
            : phase === "match"
              ? "Match found"
              : "No match";
  const title = { boot: "Biometric check-in", acquire: "Look into the camera", scan: "Scanning your face", xref: "Cross-referencing guest records", match: "Identity verified", nomatch: "Face not recognised" }[phase];
  const canReset = can("demo.reset");
  const inHouse = face.booking.status === "CheckedIn";
  const room = result?.room ?? null;
  const shownName = face.recordName ?? face.name;
  const emblem = smallEmblem(branding);
  const onFile = useMemo(() => (session?.references?.[0]?.descriptor ? Array.from(session.references[0].descriptor) : null), [session]);

  const overlay = (
    <div ref={rootRef} className={`fid is-${phase}${decision ? (decision.matched ? " has-match" : " has-nomatch") : ""}${reduced ? " is-reduced" : ""}`} role="dialog" aria-modal="true" aria-label="Face ID check-in">
      <div className="fid-view" aria-hidden="true">
        <video ref={videoRef} muted playsInline className={cameraOn && liveOk ? "" : "is-hidden"} />
        {capture && !cameraOn && <img className="fid-capture" src={capture.url} alt="" />}
        <canvas ref={canvasRef} className="fid-canvas" />
      </div>
      <div className="fid-fx" aria-hidden="true" />

      <header className="fid-top">
        <div className="fid-brand">
          <span className="fid-kicker">
            <ScanFace size={15} aria-hidden="true" /> {brand} · Face ID check-in
          </span>
          <h2>{title}</h2>
        </div>
        <div className="fid-chips">
          <span className={`fid-chip${cameraOn && liveOk ? " is-rec" : ""}`}>{cameraOn && liveOk ? "● LIVE" : cameraOn ? "CAMERA…" : "FROZEN FRAME"}</span>
          <span className="fid-chip">ON-DEVICE · {engine.backend ? engine.backend.toUpperCase() : "…"}</span>
          <time className="fid-chip">{hotelTime(Date.now(), clock, { seconds: false })}</time>
        </div>
        <div className="fid-tools">
          {cameraOn && <CameraPicker camera={camera} className="is-dark" />}
          <button type="button" className="fid-icon" onClick={toggleSound} aria-label={sound ? "Mute the scanner's sounds" : "Turn the scanner's sounds on"} aria-pressed={!sound}>
            {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}
          </button>
          {(phase === "boot" || phase === "acquire") && (
            <button type="button" className="fid-ghost" onClick={onBack}>
              <ArrowLeft size={15} aria-hidden="true" /> Passport scanner
            </button>
          )}
          <button type="button" className="fid-icon" onClick={onClose} aria-label="Close Face ID check-in">
            <X size={18} />
          </button>
        </div>
      </header>

      {phase === "boot" && <BootLog engine={engine} face={face} camera={camera} liveOk={liveOk} library={engineRef.current?.LIBRARY} />}
      {(phase === "acquire" || phase === "scan") && (
        <>
          <Readouts hud={hud} faces={faces} backend={engine.backend} />
          <Signature face={face} values={phase === "scan" && hud?.descriptor ? hud.descriptor : onFile} frames={frames} threshold={threshold} need={need} live={phase === "scan"} />
          {phase === "acquire" && !hud && liveOk && (
            <div className="fid-search" aria-hidden="true">
              <i />
              <span>Searching</span>
            </div>
          )}
        </>
      )}
      {phase === "xref" && decision && <CrossReference face={face} decision={decision} capture={capture} tick={tick} locked={reduced || tick * XREF_STEP >= T.xref * 0.6} />}

      {(phase === "match" || phase === "nomatch") && decision && (
        <section className={`fid-verdict ${decision.matched ? "is-match" : "is-nomatch"}`} aria-live="polite">
          <i className="fid-flash" aria-hidden="true" />
          <p className="fid-stamp" data-text={decision.matched ? "MATCH FOUND" : "NO MATCH"}>
            {decision.matched ? "MATCH FOUND" : "NO MATCH"}
          </p>
          <div className="fid-verdict-body">
          {decision.matched ? (
            <div className="fid-card">
              <figure className="fid-card-photos">
                <img src={face.passportPhoto || face.photo} alt={`Photo on file for ${shownName}`} />
                {capture && <img className="fid-card-live" src={capture.url} alt="Your face, as the kiosk captured it" />}
              </figure>
              <div className="fid-card-body">
                <small className="fid-card-kicker">Guest record {face.guestId}</small>
                <b className="fid-card-name">{shownName}</b>
                <span className="fid-tier">
                  <Star size={13} aria-hidden="true" /> {face.tier} · Thuraya Rewards
                </span>
                <dl className="fid-card-facts">
                  <div>
                    <dt>Booking</dt>
                    <dd>{face.booking.confirmation}</dd>
                  </div>
                  <div>
                    <dt>Stay</dt>
                    <dd>
                      {dayMonth(face.booking.checkIn)} → {dayMonth(face.booking.checkOut)}
                    </dd>
                  </div>
                  <div>
                    <dt>Room type</dt>
                    <dd>{face.booking.roomType}</dd>
                  </div>
                  <div>
                    <dt>Room</dt>
                    <dd>{room ? `${room.number} · floor ${room.floor}` : failure ? "—" : <LoaderCircle size={14} className="spin" aria-label="Assigning a room" />}</dd>
                  </div>
                  <div className="is-wide">
                    <dt>Similarity</dt>
                    <dd className="fid-score">
                      {decision.similarity.toFixed(1)}% <small>distance {decision.distance.toFixed(3)} · threshold {threshold.toFixed(2)} · {decision.frames}/{need} frames in a row</small>
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          ) : (
            <div className="fid-card is-nomatch">
              <CircleAlert size={30} aria-hidden="true" />
              <div className="fid-card-body">
                <b className="fid-card-name">We couldn't match your face</b>
                <span>This face does not match a guest who enrolled Face ID. You can scan your passport instead, or ask the front desk a few steps away.</span>
                <small className="fid-score">
                  Best similarity {decision.similarity.toFixed(1)}% · distance {decision.distance.toFixed(3)} · needs {threshold.toFixed(2)} or less
                </small>
              </div>
            </div>
          )}

          {decision.matched && (
            <div className={`fid-outcome${!result && !failure ? " is-busy" : welcomed ? " is-ok" : " is-referred"}`}>
              {!result && !failure ? (
                <div className="fid-outcome-text">
                  <LoaderCircle size={28} className="spin" aria-hidden="true" />
                  <div>
                    <small>Checking you in</small>
                    <b>Assigning your room</b>
                    <span>Booking {face.booking.confirmation}</span>
                  </div>
                </div>
              ) : welcomed ? (
                <>
                  <div className="fid-outcome-text">
                    {result.ok ? <BadgeCheck size={30} aria-hidden="true" /> : <DoorOpen size={30} aria-hidden="true" />}
                    <div>
                      <small>{result.ok ? "Check-in complete" : "Already checked in"}</small>
                      <b>{result.ok ? `Welcome, ${result.guest.name}` : `Welcome back, ${result.guest.title ?? ""} ${result.guest.lastName}`.replace(/\s+/g, " ")}</b>
                      <span>
                        Room {room.number} · floor {room.floor}
                        {result.ok ? " · your digital key is ready" : ""}
                      </span>
                    </div>
                  </div>
                  <DigitalKey room={room} brand={brand} emblem={emblem} />
                </>
              ) : (
                <div className="fid-outcome-text">
                  <CircleAlert size={28} aria-hidden="true" />
                  <div>
                    <small>Check-in not completed</small>
                    <b>A colleague will finish your check-in</b>
                    <span>{failure ?? `${result.reason[0].toUpperCase()}${result.reason.slice(1)}`}. The front desk is a few steps away.</span>
                  </div>
                </div>
              )}
            </div>
          )}
          </div>

          <div className="fid-actions">
            {decision.matched && welcomed && !callId && (
              <button type="button" className="btn-hero" onClick={() => onTalk(result.guest.id, result.id)} data-perm="calls.place">
                <Mic size={18} aria-hidden="true" /> Talk to {config.agentName}
              </button>
            )}
            {!decision.matched && (
              <>
                <button type="button" className="btn-hero" onClick={again}>
                  <RotateCcw size={17} aria-hidden="true" /> Try again
                </button>
                <button type="button" className="btn-secondary-dark" onClick={onBack}>
                  Scan my passport
                </button>
              </>
            )}
            <button type="button" className={decision.matched && (callId || !welcomed) ? "btn-hero" : "btn-secondary-dark"} onClick={onClose}>
              {callId && welcomed ? `Back to ${config.agentName}${back > 0 ? ` (${back})` : ""}` : decision.matched ? "Done" : "Close"}
            </button>
            {decision.matched && result?.outcome === "already_checked_in" && canReset && (
              <button type="button" className="fid-reset" onClick={resetCheckIn} disabled={busy} data-perm="demo.reset">
                <RotateCcw size={13} aria-hidden="true" /> Reset my check-in for the demo
              </button>
            )}
          </div>
        </section>
      )}

      <footer className="fid-bottom">
        {(phase === "boot" || phase === "acquire" || phase === "scan" || phase === "xref") && (
          <div className="fid-status" role="status">
            <p>
              {phase === "scan" || phase === "xref" || (phase === "boot" && engine.stage !== "error") ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : phase === "acquire" && hud ? <ShieldCheck size={15} aria-hidden="true" /> : null}
              {status}
            </p>
            {phase === "scan" && (
              <div className="fid-bar">
                <i style={{ "--v": scanProgress }} />
              </div>
            )}
          </div>
        )}
        {notice && (
          <p className="fid-notice" role="alert">
            {notice}
          </p>
        )}
        {(phase === "boot" || phase === "acquire") && <CameraNotice camera={camera} idleText="" />}
        <div className="fid-bottom-actions">
          {phase === "boot" && engine.stage === "error" && (
            <button type="button" className="btn-hero" onClick={retryEngine}>
              <RotateCcw size={16} aria-hidden="true" /> Try again
            </button>
          )}
          {phase === "acquire" && hud && (
            <button type="button" className="fid-go" onClick={startScan} data-perm="calls.place">
              <ScanFace size={19} aria-hidden="true" /> Scan now
            </button>
          )}
          {(phase === "boot" || phase === "acquire") && inHouse && canReset && (
            <button type="button" className="fid-reset" onClick={resetCheckIn} disabled={busy} data-perm="demo.reset" title={`${face.guestId} is in house in room ${face.booking.roomNumber}: put the booking back to arriving today`}>
              <RotateCcw size={13} aria-hidden="true" /> Demo · reset my check-in (room {face.booking.roomNumber})
            </button>
          )}
        </div>
        <p className="fid-caption">On-device 1:1 face verification with the guest's consent · demo · production would use Azure AI Face with liveness</p>
      </footer>
    </div>
  );
  return createPortal(overlay, root);
}
