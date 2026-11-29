// What the lenses add on top of the ATM: the X-ray's sensor callouts, the security lens (the camera's field of view,
// the anti-skimming field, the seismic ring with vibration and tilt, the safe door's state), the cash lens (each cassette's
// level and notes, the cash position and its forecast to empty), the alarm callouts, the selection frame and the scan line.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Billboard } from "@react-three/drei";
import * as THREE from "three";
import { hdr, useKit } from "./kit.js";
import { ATM, BOXES, CASSETTE, SLOT } from "./layout.js";
import { SANS, clip, labelCanvas, make, roundRect, texture } from "./textures.js";
import { valueOf } from "./Internals.jsx";

const TONE = { ok: "#5fd4ff", warn: "#ffb547", alarm: "#ff4d5e" };
const alarmed = (a) => Boolean(a && (a.alarm || a.status === "alarm"));
const fmt = (v, d = 0) => (Number.isFinite(v) ? (Math.abs(v) < 0.5 / 10 ** d ? 0 : v).toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");
const toneOf = (a) => (!a ? TONE.ok : a.status === "alarm" ? TONE.alarm : a.status === "warn" || a.alarm ? TONE.warn : TONE.ok);

/** A label floating beside a module, turned to the camera (its leader line and dot are drawn by `Leaders`). It hides
 * when the camera comes closer than `near` (a close-up would make it huge). */
function Callout({ pos, title, value, sub, tone = TONE.ok, width = 0.27, big = false, near = 0.8, grow = 1.45 }) {
  const label = useMemo(() => labelCanvas(big ? 640 : 512, big ? 170 : 160), [big]);
  const matLabel = useMemo(() => new THREE.MeshBasicMaterial({ map: label.texture, transparent: true, depthWrite: false, depthTest: false, toneMapped: false }), [label]);
  useEffect(
    () => () => {
      label.texture.dispose();
      matLabel.dispose();
    },
    [label, matLabel],
  );
  label.draw({ title, value, sub, tone });
  const h = width * (big ? 170 / 640 : 160 / 512);
  const ref = useRef();
  const at = useMemo(() => new THREE.Vector3(...pos), [pos]);
  useFrame(({ camera }) => {
    if (!ref.current) return;
    // Readable from the hero shot (it grows with distance, up to `grow`), and gone in a close-up.
    const d = camera.position.distanceTo(at);
    ref.current.visible = d > near;
    ref.current.scale.setScalar(THREE.MathUtils.clamp(d / 2.4, 0.85, grow));
  });
  return (
    <Billboard ref={ref} position={pos}>
      <mesh material={matLabel} renderOrder={10}>
        <planeGeometry args={[width, h]} />
      </mesh>
    </Billboard>
  );
}

/** Every leader line of a set of callouts in one draw, and their end dots in another (hidden with the labels in a
 * close-up). */
function Leaders({ items, near = 0.8 }) {
  const key = JSON.stringify(items.map((i) => [i.pos, i.at, i.tone]));
  const { lines, dots, count } = useMemo(() => {
    const pos = [];
    const col = [];
    const ends = [];
    for (const it of items) {
      if (!it.at) continue;
      const c = new THREE.Color(it.tone ?? TONE.ok).multiplyScalar(1.6);
      pos.push(...it.pos, ...it.at);
      col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      ends.push({ at: it.at, color: new THREE.Color(it.tone ?? TONE.ok).multiplyScalar(2.5) });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    return { lines: g, dots: ends, count: ends.length };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const mats = useMemo(
    () => ({
      line: new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false }),
      dot: new THREE.MeshBasicMaterial({ toneMapped: false }),
      sphere: new THREE.SphereGeometry(0.006, 12, 8),
    }),
    [],
  );
  useEffect(() => () => lines.dispose(), [lines]);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  const inst = useRef();
  const group = useRef();
  const centre = useMemo(() => {
    const c = new THREE.Vector3();
    items.forEach((it) => c.add(new THREE.Vector3(...it.pos)));
    return items.length ? c.divideScalar(items.length) : c;
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame(({ camera }) => {
    if (group.current) group.current.visible = items.length > 1 || camera.position.distanceTo(centre) > near;
  });
  useLayoutEffect(() => {
    const m = inst.current;
    if (!m) return;
    const o = new THREE.Object3D();
    dots.forEach((d, i) => {
      o.position.set(...d.at);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, d.color);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [dots]);
  if (!count) return null;
  return (
    <group ref={group}>
      <lineSegments geometry={lines} material={mats.line} />
      <instancedMesh key={count} ref={inst} args={[mats.sphere, mats.dot, count]} />
    </group>
  );
}

/** Labels with their leaders. */
function Callouts({ items }) {
  return (
    <group>
      <Leaders items={items} />
      {items.map((it) => (
        <Callout key={it.id} {...it} />
      ))}
    </group>
  );
}

/** Corner brackets round the selected module's box, gently breathing. */
function Brackets({ id }) {
  const ref = useRef();
  const geo = useMemo(() => {
    const b = BOXES[id];
    if (!b) return null;
    const [cx, cy, cz] = b.c;
    const [w, h, d] = b.s.map((s) => s / 2 + 0.012);
    const k = 0.32;
    const pts = [];
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          const c = new THREE.Vector3(cx + sx * w, cy + sy * h, cz + sz * d);
          pts.push(c, c.clone().add(new THREE.Vector3(-sx * w * 2 * k, 0, 0)));
          pts.push(c, c.clone().add(new THREE.Vector3(0, -sy * h * 2 * k, 0)));
          pts.push(c, c.clone().add(new THREE.Vector3(0, 0, -sz * d * 2 * k)));
        }
    return new THREE.BufferGeometry().setFromPoints(pts);
  }, [id]);
  const mat = useMemo(() => new THREE.LineBasicMaterial({ color: hdr("#7fe3ff", 3), transparent: true, toneMapped: false, depthTest: false }), []);
  useEffect(() => () => geo?.dispose(), [geo]);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(({ clock }) => {
    mat.opacity = 0.65 + 0.35 * Math.sin(clock.elapsedTime * 3);
  });
  if (!geo) return null;
  return <lineSegments ref={ref} geometry={geo} material={mat} renderOrder={20} />;
}

/** The X-ray's cut: a glowing frame round the cabinet where the scan is, and the inspection lights. */
function ScanAndLights({ scan }) {
  const frame = useRef();
  const fill = useRef();
  const key = useRef();
  const cool = useRef();
  const geo = useMemo(() => {
    const x = ATM.W / 2 + 0.012;
    const z0 = -ATM.D - 0.012;
    const z1 = 0.33;
    return new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-x, 0, z0), new THREE.Vector3(x, 0, z0), new THREE.Vector3(x, 0, z1), new THREE.Vector3(-x, 0, z1), new THREE.Vector3(-x, 0, z0)]);
  }, []);
  const plane = useMemo(() => new THREE.PlaneGeometry(ATM.W + 0.024, ATM.D + 0.35), []);
  const lineMat = useMemo(() => new THREE.LineBasicMaterial({ color: hdr("#7fe3ff", 3.2), transparent: true, toneMapped: false }), []);
  const planeMat = useMemo(() => new THREE.MeshBasicMaterial({ color: hdr("#58c8ff", 1.2), transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false, blending: THREE.AdditiveBlending }), []);
  useEffect(
    () => () => {
      geo.dispose();
      plane.dispose();
      lineMat.dispose();
      planeMat.dispose();
    },
    [geo, plane, lineMat, planeMat],
  );
  useFrame(() => {
    const y = scan.current.y;
    const on = y > 0.004 && y < 1.84;
    if (frame.current) {
      frame.current.visible = on;
      frame.current.position.y = y;
    }
    if (fill.current) {
      fill.current.visible = on;
      fill.current.position.y = y;
    }
    const k = Math.min(1, y / 0.8);
    if (key.current) key.current.intensity = 1.5 * k;
    if (cool.current) cool.current.intensity = 1.4 * k;
  });
  return (
    <group>
      <line ref={frame} geometry={geo} material={lineMat} />
      <mesh ref={fill} geometry={plane} material={planeMat} rotation-x={-Math.PI / 2} position={[0, 0, (0.33 - ATM.D) / 2]} />
      <pointLight ref={key} position={[0.35, 1.25, 0.9]} intensity={0} distance={3.2} decay={2} color="#e6f4ff" />
      <pointLight ref={cool} position={[-0.6, 0.7, 0.6]} intensity={0} distance={2.6} decay={2} color="#cfe6ff" />
    </group>
  );
}

/** Security lens: the camera's field of view, the anti-skimming field, the seismic ring and the safe door's state. */
function Security({ assets, show, skimAlarm }) {
  const refs = { cone: useRef(), sweep: useRef(), field: useRef(), ring1: useRef(), ring2: useRef(), ring1f: useRef(), ring2f: useRef() };
  const geo = useMemo(() => {
    const h = 1.05;
    // The camera's field of view: a cone fading out from the lens (alpha in the vertex colours).
    const cone = new THREE.ConeGeometry(Math.tan(0.5) * h, h, 48, 8, true).translate(0, -h / 2, 0);
    const pos = cone.attributes.position;
    const rgba = new Float32Array(pos.count * 4);
    for (let i = 0; i < pos.count; i++) {
      const k = Math.min(1, Math.max(0, -pos.getY(i) / h));
      rgba.set([1, 1, 1, 0.55 * (1 - k) ** 1.6], i * 4);
    }
    cone.setAttribute("color", new THREE.BufferAttribute(rgba, 4));
    const sweep = new THREE.TorusGeometry(1, 0.005, 6, 64);
    const field = new THREE.SphereGeometry(1, 32, 16);
    const ring = new THREE.RingGeometry(0.62, 0.64, 96);
    const ticks = new THREE.RingGeometry(0.645, 0.67, 72, 1);
    const door = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-0.326, 0.083, 0.006),
      new THREE.Vector3(0.326, 0.083, 0.006),
      new THREE.Vector3(0.326, 0.782, 0.006),
      new THREE.Vector3(-0.326, 0.782, 0.006),
      new THREE.Vector3(-0.326, 0.083, 0.006),
    ]);
    return { cone, sweep, field, ring, ticks, door, h };
  }, []);
  const mats = useMemo(
    () => ({
      cone: new THREE.MeshBasicMaterial({ color: hdr("#58c8ff", 1.1), vertexColors: true, transparent: true, opacity: 1, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }),
      sweep: new THREE.MeshBasicMaterial({ color: hdr("#7fe3ff", 2.4), transparent: true, opacity: 0.8, toneMapped: false, depthWrite: false }),
      field: new THREE.MeshBasicMaterial({ color: hdr("#3fe08f", 1.2), transparent: true, opacity: 0.18, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }),
      fieldRing1: new THREE.MeshBasicMaterial({ color: hdr("#3fe08f", 2.4), transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false }),
      fieldRing2: new THREE.MeshBasicMaterial({ color: hdr("#3fe08f", 2.4), transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false }),
      ring: new THREE.MeshBasicMaterial({ color: hdr("#58c8ff", 1.8), transparent: true, opacity: 0.75, toneMapped: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }),
      ripple1: new THREE.MeshBasicMaterial({ color: hdr("#58c8ff", 1.6), transparent: true, opacity: 0.5, toneMapped: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }),
      ripple2: new THREE.MeshBasicMaterial({ color: hdr("#58c8ff", 1.6), transparent: true, opacity: 0.5, toneMapped: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }),
      door: new THREE.LineBasicMaterial({ color: hdr("#3fe08f", 3), toneMapped: false, transparent: true }),
    }),
    [],
  );
  useEffect(
    () => () => {
      Object.values(geo).forEach((g) => g?.isBufferGeometry && g.dispose());
      Object.values(mats).forEach((m) => m.dispose());
    },
    [geo, mats],
  );
  const vib = valueOf(assets, "safe", "vibration", 0.02);
  const safeOpen = alarmed(assets?.safe);
  const coneAt = useMemo(() => new THREE.Vector3(SLOT.dome[0], 1.0, 0.75), []);
  useFrame(({ clock, camera }) => {
    const t = clock.elapsedTime;
    // The field of view fades out when the camera comes inside it (a close-up of the fascia).
    const inside = THREE.MathUtils.smoothstep(camera.position.distanceTo(coneAt), 0.9, 1.5);
    mats.cone.opacity = inside;
    if (refs.sweep.current) {
      const k = (t * 0.45) % 1;
      const d = k * geo.h;
      refs.sweep.current.position.set(0, -d, 0);
      const r = Math.tan(0.5) * d;
      refs.sweep.current.scale.set(r, r, 1);
      mats.sweep.opacity = 0.7 * (1 - k) ** 1.5 * inside;
    }
    const hot = skimAlarm;
    const tone = hot ? "#ff3344" : "#3fe08f";
    mats.field.color.copy(hdr(tone, hot ? 1.2 : 0.9));
    const p = hot ? 0.5 + 0.5 * Math.sin(t * 9) : 0.5 + 0.5 * Math.sin(t * 2.4);
    mats.field.opacity = hot ? 0.06 + 0.12 * p : 0.04 + 0.05 * p;
    if (refs.field.current) refs.field.current.scale.set(0.085 * (1 + 0.06 * p), 0.055 * (1 + 0.06 * p), 0.05);
    // Rings spreading from the slot, faster when the field is disturbed.
    [
      [refs.ring1f, mats.fieldRing1, 0],
      [refs.ring2f, mats.fieldRing2, 0.5],
    ].forEach(([r, m, off]) => {
      if (!r.current) return;
      const k = (t * (hot ? 1.6 : 0.7) + off) % 1;
      r.current.scale.set(0.05 + k * 0.07, 0.032 + k * 0.045, 1);
      m.color.copy(hdr(tone, hot ? 3 : 2.2));
      m.opacity = 0.8 * (1 - k);
    });
    // Vibration ripples from the base: faster and stronger as the reading rises.
    const speed = 0.35 + Math.min(3, vib * 8);
    [refs.ring1, refs.ring2].forEach((r, i) => {
      if (!r.current) return;
      const k = (t * speed + i * 0.5) % 1;
      const s = 0.3 + k * 0.62;
      r.current.scale.set(s, s, 1);
      r.current.material.opacity = 0.45 * (1 - k);
    });
    mats.door.color.copy(hdr(safeOpen ? "#ff3344" : "#3fe08f", safeOpen ? 2 + 2 * Math.abs(Math.sin(t * 4)) : 3));
  });
  const fieldVisible = show || skimAlarm;
  return (
    <group>
      {show && (
        <group position={[SLOT.dome[0], 1.49, SLOT.dome[2]]} rotation={[-1.08, 0, 0]}>
          <mesh ref={refs.cone} geometry={geo.cone} material={mats.cone} />
          <mesh ref={refs.sweep} geometry={geo.sweep} material={mats.sweep} rotation-x={Math.PI / 2} />
        </group>
      )}
      {fieldVisible && (
        <group position={[SLOT.card[0], SLOT.card[1], SLOT.card[2] + 0.03]}>
          <mesh ref={refs.field} geometry={geo.field} material={mats.field} scale={[0.085, 0.055, 0.05]} />
          <mesh ref={refs.ring1f} geometry={geo.sweep} material={mats.fieldRing1} />
          <mesh ref={refs.ring2f} geometry={geo.sweep} material={mats.fieldRing2} />
        </group>
      )}
      {show && (
        <group>
          <group position={[0, 0.004, -0.38]} rotation-x={-Math.PI / 2}>
            <mesh geometry={geo.ring} material={mats.ring} />
            <mesh geometry={geo.ticks} material={mats.ring} />
            <mesh ref={refs.ring1} geometry={geo.ring} material={mats.ripple1} />
            <mesh ref={refs.ring2} geometry={geo.ring} material={mats.ripple2} />
          </group>
          <line geometry={geo.door} material={mats.door} />
        </group>
      )}
    </group>
  );
}

function paintCashPanel(g, W, H, d) {
  g.clearRect(0, 0, W, H);
  roundRect(g, 6, 6, W - 12, H - 12, 26);
  g.fillStyle = "rgba(5,12,24,0.86)";
  g.fill();
  g.strokeStyle = d.alarm ? "rgba(255,174,61,0.9)" : "rgba(233,207,143,0.7)";
  g.lineWidth = 3;
  g.stroke();
  g.fillStyle = "#e9cf8f";
  g.font = `700 24px ${SANS}`;
  if ("letterSpacing" in g) g.letterSpacing = "4px";
  g.fillText("CASH POSITION", 40, 58);
  if ("letterSpacing" in g) g.letterSpacing = "0px";
  g.fillStyle = d.alarm ? "#ffb547" : "#3fe08f";
  g.beginPath();
  g.arc(W - 120, 50, 8, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#c8d6e8";
  g.font = `600 22px ${SANS}`;
  g.fillText("LIVE", W - 100, 58);
  g.fillStyle = "#ffffff";
  g.font = `600 64px ${SANS}`;
  g.fillText(`QAR ${fmt(d.total)}`, 40, 136);
  g.fillStyle = "#9fb3cf";
  g.font = `500 24px ${SANS}`;
  g.fillText(`${fmt(d.notes)} notes in 4 cassettes  ·  ${fmt(d.avg)} % full`, 42, 176);
  // Forecast: the cash level falling to empty.
  const x0 = 40;
  const x1 = W - 40;
  const y0 = 220;
  const y1 = 400;
  g.strokeStyle = "rgba(160,190,220,0.25)";
  g.lineWidth = 1.5;
  for (let i = 0; i <= 4; i++) {
    const y = y0 + ((y1 - y0) * i) / 4;
    g.beginPath();
    g.moveTo(x0, y);
    g.lineTo(x1, y);
    g.stroke();
  }
  const span = Math.max(12, Math.min(72, d.hours * 1.25));
  const xOf = (h) => x0 + ((x1 - x0) * h) / span;
  const yOf = (pct) => y1 - ((y1 - y0) * pct) / 100;
  // Reorder line at 25 %.
  g.setLineDash([10, 8]);
  g.strokeStyle = "rgba(255,181,71,0.8)";
  g.beginPath();
  g.moveTo(x0, yOf(25));
  g.lineTo(x1, yOf(25));
  g.stroke();
  g.setLineDash([]);
  const grad = g.createLinearGradient(0, y0, 0, y1);
  grad.addColorStop(0, d.alarm ? "rgba(255,174,61,0.55)" : "rgba(95,212,255,0.55)");
  grad.addColorStop(1, "rgba(95,212,255,0)");
  g.beginPath();
  g.moveTo(xOf(0), yOf(d.avg));
  const steps = 24;
  for (let i = 1; i <= steps; i++) {
    const h = (d.hours * i) / steps;
    const sag = Math.sin((i / steps) * Math.PI) * 4;
    g.lineTo(xOf(h), yOf(Math.max(0, d.avg * (1 - i / steps) + sag)));
  }
  g.lineTo(xOf(d.hours), y1);
  g.lineTo(xOf(0), y1);
  g.closePath();
  g.fillStyle = grad;
  g.fill();
  g.strokeStyle = d.alarm ? "#ffb547" : "#7fe3ff";
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(xOf(0), yOf(d.avg));
  for (let i = 1; i <= steps; i++) {
    const h = (d.hours * i) / steps;
    const sag = Math.sin((i / steps) * Math.PI) * 4;
    g.lineTo(xOf(h), yOf(Math.max(0, d.avg * (1 - i / steps) + sag)));
  }
  g.stroke();
  g.fillStyle = d.alarm ? "#ff4d5e" : "#ffffff";
  g.beginPath();
  g.arc(xOf(d.hours), y1, 9, 0, Math.PI * 2);
  g.fill();
  g.font = `600 22px ${SANS}`;
  g.fillStyle = "#c8d6e8";
  g.fillText("now", x0, y1 + 34);
  g.textAlign = "right";
  g.fillText(`+${fmt(span)} h`, x1, y1 + 34);
  g.textAlign = "left";
  g.fillStyle = d.alarm ? "#ffb547" : "#ffffff";
  g.font = `700 34px ${SANS}`;
  g.fillText(`Empty in ${fmt(d.hours, 1)} h  ·  ${d.emptyAt}`, 40, 488);
  g.fillStyle = "#9fb3cf";
  g.font = `500 24px ${SANS}`;
  g.fillText(clip(g, `${fmt(d.tx)} transactions today  ·  QAR ${fmt(d.dispensed)} dispensed`, W - 80), 42, 534);
}

/** Cash lens: each cassette's tag (denomination, level, notes) and the cash position with its forecast to empty. */
function Cash({ assets, kpis }) {
  const canvas = useMemo(() => {
    const [c, g] = make(900, 580);
    return { c, g, t: texture(c, { aniso: 4 }) };
  }, []);
  const panelMat = useMemo(() => new THREE.MeshBasicMaterial({ map: canvas.t, transparent: true, depthWrite: false, toneMapped: false }), [canvas]);
  useEffect(
    () => () => {
      canvas.t.dispose();
      panelMat.dispose();
    },
    [canvas, panelMat],
  );
  const v = (key, fb) => valueOf(assets, "cassettes", key, fb);
  const levels = [v("qar500", 58), v("qar200", 64), v("qar100", 61), v("qar50", 70)];
  const counts = levels.map((l) => Math.round((l / 100) * 2500));
  const total = counts.reduce((s, n, i) => s + n * CASSETTE.values[i], 0);
  const hours = v("hours_left", 31);
  const avg = levels.reduce((a, b) => a + b, 0) / 4;
  const emptyAt = new Date(Date.now() + hours * 3600_000).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" });
  const key = `${levels.join(",")}|${hours}|${kpis?.tx_today}|${kpis?.dispensed}`;
  const last = useRef("");
  if (last.current !== key) {
    last.current = key;
    paintCashPanel(canvas.g, 900, 580, { total, notes: counts.reduce((a, b) => a + b, 0), avg, hours, emptyAt: emptyAt.replace(",", ""), tx: kpis?.tx_today ?? 412, dispensed: kpis?.dispensed ?? 386000, alarm: alarmed(assets?.cassettes) });
    canvas.t.needsUpdate = true;
  }
  return (
    <group>
      <Callouts
        items={CASSETTE.xs.map((x, i) => ({
          id: `c${i}`,
          pos: [0.74, 0.7 - i * 0.13, 0.12],
          at: [x + 0.03, 0.5, CASSETTE.z + CASSETTE.d / 2],
          title: `Cassette ${i + 1} · QAR ${CASSETTE.values[i]}`,
          value: `${fmt(levels[i])} % · ${fmt(counts[i])} notes`,
          sub: `QAR ${fmt(counts[i] * CASSETTE.values[i])}`,
          tone: levels[i] < 15 ? TONE.alarm : levels[i] < 30 ? TONE.warn : TONE.ok,
          width: 0.3,
          grow: 1.15,
        }))}
      />
      <Billboard position={[-0.66, 1.12, 0.22]}>
        <mesh material={panelMat} renderOrder={10}>
          <planeGeometry args={[0.5, 0.322]} />
        </mesh>
      </Billboard>
    </group>
  );
}

/** X-ray lens: a callout per module with its live readings. */
function InsideCallouts({ assets }) {
  const a = (id) => assets?.[id];
  const v = (id, key, fb) => valueOf(assets, id, key, fb);
  const ups = alarmed(a("ups"));
  const net = alarmed(a("network"));
  const safeOpen = alarmed(a("safe"));
  const levels = ["qar500", "qar200", "qar100", "qar50"].map((k, i) => v("cassettes", k, [58, 64, 61, 70][i]));
  const total = levels.reduce((s, l, i) => s + Math.round((l / 100) * 2500) * CASSETTE.values[i], 0);
  const L = -0.78;
  const R = 0.76;
  const items = [
    { id: "network", pos: [L, 1.5, -0.3], at: [-0.21, 1.46, -0.55], title: "Router · fibre + 4G", value: net ? `Offline ${fmt(v("network", "offline_min", 9))} min` : `${fmt(v("network", "latency", 84))} ms · ${fmt(v("network", "lte", -71))} dBm`, sub: net ? `4G ${fmt(v("network", "lte", -113))} dBm, retrying` : `Packet loss ${fmt(v("network", "loss", 0.1), 1)} %` },
    { id: "pc-core", pos: [R, 1.5, -0.3], at: [0.02, 1.38, -0.5], title: "PC core · service", value: `CPU ${fmt(v("pc-core", "cpu", 52))} °C`, sub: `Preventive service in ${fmt(v("pc-core", "service_days", 74))} days` },
    { id: "climate", pos: [L, 1.31, -0.15], at: [-0.315, 1.12, -0.26], title: "Cabinet climate", value: `${fmt(v("climate", "temp", 27.5), 1)} °C · ${fmt(v("climate", "humidity", 41))} %RH`, sub: `Dew-point margin ${fmt(v("climate", "dew_margin", 13), 1)} °C` },
    { id: "ups", pos: [L, 1.12, -0.25], at: [-0.29, 0.93, -0.42], title: "UPS 1 kVA", value: ups ? `On battery · ${fmt(v("ups", "charge", 74))} %` : `Mains ${fmt(v("ups", "mains", 238))} V · ${fmt(v("ups", "charge", 100))} %`, sub: ups ? `${fmt(v("ups", "runtime", 19))} min left · mains lost` : `Load ${fmt(v("ups", "load", 310))} W · ${fmt(v("ups", "runtime", 25))} min backup` },
    { id: "validator", pos: [L, 0.93, 0.08], at: [-0.2, 0.94, -0.04], title: "Note validator", value: `${fmt(v("validator", "rejects500", 0.9), 1)} % rejects`, sub: `QAR 500 notes · optics ${fmt(v("validator", "optics", 97))} % clear` },
    { id: "deposit-cassette", pos: [L, 0.6, -0.42], at: [-0.285, 0.45, -0.6], title: "Deposit cassette", value: `${fmt(v("deposit-cassette", "fill", 41))} % full`, sub: `${fmt(v("deposit-cassette", "notes", 1230))} of 3,000 notes` },
    { id: "cassettes", pos: [L, 0.34, 0.06], at: [-0.25, 0.42, -0.08], title: "Cash cassettes", value: `QAR ${fmt(total)}`, sub: `Empty in ${fmt(v("cassettes", "hours_left", 31), 1)} h` },
    { id: "card-reader", pos: [R, 1.31, 0.12], at: [0.258, 1.16, 0.08], title: "Card reader", value: `${fmt(v("card-reader", "jams", 0))} jams`, sub: `${fmt(v("card-reader", "cycles", 388))} cards today · chip errors ${fmt(v("card-reader", "chip_errors", 0.4), 1)} %` },
    { id: "receipt-printer", pos: [R, 1.12, 0.02], at: [0.27, 0.99, -0.085], title: "Receipt printer", value: `Paper ${fmt(v("receipt-printer", "paper", 64))} %`, sub: `${fmt(v("receipt-printer", "receipts", 1120))} receipts left` },
    { id: "reject-bin", pos: [R, 0.88, -0.42], at: [0.28, 0.68, -0.6], title: "Reject bin", value: `${fmt(v("reject-bin", "notes", 14))} notes · ${fmt(v("reject-bin", "fill", 5))} %`, sub: "Purged at the next cash run" },
    { id: "dispenser", pos: [R, 0.66, 0.0], at: [0.29, 0.58, -0.2], title: "Pick module", value: `${fmt(v("dispenser", "failed_picks", 0))} failed picks`, sub: `Motor ${fmt(v("dispenser", "motor", 1.82), 2)} A · retries ${fmt(v("dispenser", "retry_rate", 0.6), 1)} %` },
    { id: "safe", pos: [R, 0.4, 0.06], at: [0.3, 0.6, -0.05], title: "Safe · seismic", value: `${fmt(v("safe", "vibration", 0.02), 2)} g · tilt ${fmt(v("safe", "tilt", 0.3), 1)}°`, sub: safeOpen ? `Door open ${fmt(v("safe", "door_open", 40))} s` : "Door locked · bolts thrown" },
  ];
  return <Callouts items={items.map((it) => ({ ...it, tone: toneOf(a(it.id)) }))} />;
}

/** Security lens callouts. */
function SecurityCallouts({ assets }) {
  const a = (id) => assets?.[id];
  const v = (id, key, fb) => valueOf(assets, id, key, fb);
  const safeOpen = alarmed(a("safe"));
  const skim = alarmed(a("anti-skimming"));
  const items = [
    { id: "camera", pos: [-0.62, 1.62, 0.3], at: [0, 1.49, 0.2], title: "Fascia camera", value: `Recording ${fmt(v("camera", "fps", 25))} fps`, sub: `Scene ${fmt(v("camera", "lux", 420))} lux · ${fmt(v("camera", "retention", 90))} days kept`, tone: toneOf(a("camera")) },
    ...(skim ? [] : [{ id: "anti-skimming", pos: [0.66, 1.3, 0.28], at: [0.27, 1.17, 0.2], title: "Anti-skimming field", value: `Deviation ${fmt(v("anti-skimming", "field", 3))} %`, sub: `Camera object score ${fmt(v("anti-skimming", "object", 4))} %`, tone: toneOf(a("anti-skimming")) }]),
    { id: "safe", pos: [0.66, 0.36, 0.35], at: [0.33, 0.45, 0.01], title: "Safe door", value: safeOpen ? `OPEN · ${fmt(v("safe", "door_open", 40))} s` : "Locked · bolts thrown", sub: safeOpen ? "No visit booked" : "Dual-control code", tone: toneOf(a("safe")) },
    { id: "seismic", pos: [-0.66, 0.2, 0.42], at: [-0.45, 0.005, 0.0], title: "Seismic and tilt", value: `${fmt(v("safe", "vibration", 0.02), 2)} g · ${fmt(v("safe", "tilt", 0.3), 1)}°`, sub: "Alarm above 0.6 g or 5°", tone: toneOf(a("safe")) },
  ];
  return <Callouts items={items} />;
}
/** Alarm callouts on the machine (operations and security lenses): what is wrong, where. */
function AlarmCallouts({ assets }) {
  const on = (id) => alarmed(assets?.[id]);
  const v = (id, key, fb) => valueOf(assets, id, key, fb);
  const list = [];
  // `y` is where the label would like to be; they are stacked down the left of the ATM (towards the hero camera).
  if (on("anti-skimming")) list.push({ id: "anti-skimming", y: 1.36, at: [0.27, 1.17, 0.22], title: "Skimmer detected", value: "Card slot tampered", sub: `${fmt(v("anti-skimming", "cards_since", 11))} cards used since · out of service`, big: true });
  if (on("network")) list.push({ id: "network", y: 1.58, at: [-0.21, 1.46, -0.55], title: "Offline", value: `No host for ${fmt(v("network", "offline_min", 9))} min`, sub: `Fibre down · 4G ${fmt(v("network", "lte", -113))} dBm` });
  if (on("pc-core")) list.push({ id: "pc-core", y: 1.48, at: [-0.33, 1.42, -0.2], title: "Service due", value: `In ${fmt(v("pc-core", "service_days", 12))} days`, sub: "6-monthly preventive service" });
  if (on("ups")) list.push({ id: "ups", y: 1.3, at: [-0.33, 1.2, 0.1], title: "Power cut · on UPS", value: `${fmt(v("ups", "charge", 74))} % · ${fmt(v("ups", "runtime", 19))} min left`, sub: "Mains lost at the branch", big: true });
  if (on("card-reader")) list.push({ id: "card-reader", y: 1.22, at: [0.212, 1.159, 0.26], title: "Card reader jam", value: `${fmt(v("card-reader", "jams", 4))} jams in an hour`, sub: "Card-less withdrawals only" });
  if (on("dispenser")) list.push({ id: "dispenser", y: 1.0, at: [0, 0.935, 0.15], title: "Pick failure · E-4120", value: `${fmt(v("dispenser", "failed_picks", 3))} failed picks in 10 min`, sub: "Out of service · engineer dispatched", big: true });
  if (on("receipt-printer")) list.push({ id: "receipt-printer", y: 0.95, at: [0.218, 0.935, 0.15], title: "Receipt paper low", value: `${fmt(v("receipt-printer", "paper", 8))} % · ${fmt(v("receipt-printer", "receipts", 140))} left`, sub: "Balance shown on screen instead" });
  if (on("validator")) list.push({ id: "validator", y: 0.9, at: [-0.198, 0.935, 0.15], title: "Validator rejects", value: `QAR 500: ${fmt(v("validator", "rejects500", 6.8), 1)} %`, sub: "Dust on the optical sensor" });
  if (on("deposit-cassette")) list.push({ id: "deposit-cassette", y: 0.8, at: [-0.198, 0.9, 0.15], title: "Deposit cassette", value: `${fmt(v("deposit-cassette", "fill", 92))} % full`, sub: `${fmt(v("deposit-cassette", "notes", 2760))} of 3,000 notes` });
  if (on("cassettes")) list.push({ id: "cassettes", y: 0.6, at: [-0.1, 0.45, 0.01], title: "Cash-out forecast", value: `Empty in ${fmt(v("cassettes", "hours_left", 2.6), 1)} h`, sub: `${fmt((v("cassettes", "qar500", 14) + v("cassettes", "qar200", 21) + v("cassettes", "qar100", 12) + v("cassettes", "qar50", 29)) / 4)} % cash left`, big: true });
  if (on("safe")) list.push({ id: "safe", y: 0.45, at: [0.0, 0.5, 0.12], title: "Safe door open", value: `${fmt(v("safe", "door_open", 40))} s · no visit booked`, sub: "Dual-control code: Nexa engineer", big: true });
  // Stack from the top: at least 0.2 m between labels.
  list.sort((a, b) => b.y - a.y);
  let last = Infinity;
  const items = list.map((it) => {
    const y = Math.min(it.y, last - 0.2);
    last = y;
    return { ...it, pos: [-0.74, y, 0.42], tone: assets?.[it.id]?.status === "alarm" ? TONE.alarm : TONE.warn, width: it.big ? 0.34 : 0.29 };
  });
  return <Callouts items={items} />;
}

export default function Overlays({ assets, selected, lens, scan, kpis }) {
  const kit = useKit();
  const skimAlarm = alarmed(assets?.["anti-skimming"]);
  void kit;
  return (
    <group>
      <ScanAndLights scan={scan} />
      <Security assets={assets} show={lens === "security"} skimAlarm={skimAlarm} />
      {lens === "security" && <SecurityCallouts assets={assets} />}
      {lens === "cash" && <Cash assets={assets} kpis={kpis} />}
      {lens === "inside" && <InsideCallouts assets={assets} />}
      {(lens === "operations" || lens === "security") && <AlarmCallouts assets={assets} />}
      {selected && <Brackets id={selected} />}
    </group>
  );
}
