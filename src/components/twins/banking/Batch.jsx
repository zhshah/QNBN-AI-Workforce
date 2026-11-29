import { useLayoutEffect, useRef, useState } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Static batching: once its children have mounted, merges every mesh that does not move into one mesh per material (and
 * the line segments into one), and hides the originals. Anything that moves, toggles or swaps material is marked
 * `userData={{ dynamic: true }}` (a group marks its whole subtree) and is left alone. `onPick(point)` receives clicks on
 * the merged meshes (the originals' handlers are gone with them).
 */
export default function Batch({ children, onPick, onHover = true, shadows = true }) {
  const root = useRef();
  const [merged, setMerged] = useState(null);
  useLayoutEffect(() => {
    const top = root.current;
    if (!top) return;
    top.updateMatrixWorld(true);
    const inverse = new THREE.Matrix4().copy(top.matrixWorld).invert();
    const buckets = new Map();
    const hidden = [];
    const visit = (o) => {
      if (o.userData?.dynamic) return;
      if ((o.isMesh && !o.isInstancedMesh && !Array.isArray(o.material) && o.geometry?.attributes?.position) || o.isLineSegments) {
        let visible = true;
        for (let p = o; p && p !== top; p = p.parent) if (!p.visible) visible = false;
        if (visible) {
          const key = `${o.isLineSegments ? "L" : "M"}|${o.material.uuid}|${o.castShadow}|${o.receiveShadow}|${o.layers.mask}|${o.renderOrder}`;
          const m = new THREE.Matrix4().multiplyMatrices(inverse, o.matrixWorld);
          let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
          for (const name of Object.keys(g.attributes)) if (!["position", "normal", "uv", "color"].includes(name)) g.deleteAttribute(name);
          g.applyMatrix4(m);
          if (!buckets.has(key)) buckets.set(key, { line: o.isLineSegments, material: o.material, castShadow: o.castShadow, receiveShadow: o.receiveShadow, layers: o.layers.mask, renderOrder: o.renderOrder, list: [] });
          buckets.get(key).list.push(g);
          hidden.push(o);
        }
      }
      o.children.forEach(visit);
    };
    top.children.forEach(visit);
    const out = [];
    for (const b of buckets.values()) {
      if (b.list.length < 2) {
        b.list.forEach((g) => g.dispose());
        continue;
      }
      // Every part of a bucket needs the same attributes to merge.
      const names = Object.keys(b.list[0].attributes);
      const same = b.list.every((g) => Object.keys(g.attributes).length === names.length && names.every((n) => g.attributes[n]));
      const geometry = same ? mergeGeometries(b.list, false) : null;
      b.list.forEach((g) => g.dispose());
      if (!geometry) continue;
      out.push({ ...b, geometry, list: null });
    }
    // Hide only the originals that were merged.
    const mergedKeys = new Set(out.map((b) => `${b.line ? "L" : "M"}|${b.material.uuid}|${b.castShadow}|${b.receiveShadow}|${b.layers}|${b.renderOrder}`));
    for (const o of hidden) {
      const key = `${o.isLineSegments ? "L" : "M"}|${o.material.uuid}|${o.castShadow}|${o.receiveShadow}|${o.layers.mask}|${o.renderOrder}`;
      if (mergedKeys.has(key)) o.visible = false;
    }
    setMerged(out);
    return () => {
      out.forEach((b) => b.geometry.dispose());
      for (const o of hidden) o.visible = true;
    };
  }, []);
  const events = onPick
    ? {
        onClick: (e) => {
          e.stopPropagation();
          onPick(e.point);
        },
        ...(onHover
          ? {
              onPointerOver: (e) => {
                e.stopPropagation();
                document.body.style.cursor = "pointer";
              },
              onPointerOut: () => {
                document.body.style.cursor = "";
              },
            }
          : {}),
      }
    : {};
  return (
    <group ref={root}>
      {children}
      {merged?.map((b, i) =>
        b.line ? (
          <lineSegments key={i} geometry={b.geometry} material={b.material} renderOrder={b.renderOrder} layers-mask={b.layers} />
        ) : (
          <mesh key={i} geometry={b.geometry} material={b.material} castShadow={shadows && b.castShadow} receiveShadow={b.receiveShadow} renderOrder={b.renderOrder} layers-mask={b.layers} {...events} />
        ),
      )}
    </group>
  );
}

/** The asset whose box holds `point` (the smallest one), among `ids`, or null. `boxes` is { id: { c, s } }. */
export function pickBox(point, boxes, ids, margin = 0.02) {
  let best = null;
  let bestVolume = Infinity;
  for (const id of ids) {
    const b = boxes[id];
    if (!b) continue;
    const inside = [0, 1, 2].every((i) => Math.abs(point.getComponent(i) - b.c[i]) <= b.s[i] / 2 + margin);
    const volume = b.s[0] * b.s[1] * b.s[2];
    if (inside && volume < bestVolume) {
      best = id;
      bestVolume = volume;
    }
  }
  return best;
}
