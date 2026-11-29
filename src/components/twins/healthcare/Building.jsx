// The hospital building as a dollhouse cutaway: the podium (emergency, imaging, theatres, critical care) and the tower
// (pharmacy, vaccines, wards) with their garden-side facade cut away, so every department reads at a glance. The cut
// face shows each floor's department colour as a light line; the ends and the back are glass and white fins.
import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { FONT, GEO, MAT, hdr, makeBins, useCanvasTexture } from "./kit.jsx";
import { BACK, DEPTS, LV, POD, POD_ROOF, SLAB, THEATRES, TWR, TWR_ROOF, fy, top } from "./layout.js";

const WHITE = "#f4f6f8";
const CUT = "#e9ecef";
const FIN = "#14968a";
const SPANDREL = "#eef1f4";

// Interior walls by department: each department has its own colour, so it reads at a glance.
const WALL = { ed: "#f4dbc8", imaging: "#dcd5f2", ot: "#c6e7de", othub: "#d5ebe5", cssd: "#d3e2f2", cath: "#e8d5e5", icu: "#d0e0f4", dialysis: "#f2e0c4", lab: "#e3e6ee", pharmacy: "#d1e8cf", vaccines: "#cfe7f5", ward4b: "#f1e2cc", ward5a: "#f2d9e4", ward6a: "#f2dec9" };
// The section cut: slab edges and wall ends where the facade was taken away.
const SECTION = "#1c2b38";

// Walls between rooms, by level: [x, solid | glass | half].
const PARTITIONS = {
  0: [[-38, "half"], [-32, "solid"], [-17, "solid"], [-9, "solid"], [-4, "solid"], [3, "solid"], [8, "solid"], [17, "glass"], [24, "glass"], [34, "solid"]],
  1: [[-35, "solid"], [-26, "solid"], [-17, "solid"], [-8, "solid"], [1, "solid"], [10, "solid"], [14, "solid"], [30, "solid"]],
  2: [[-38, "glass"], [-32, "glass"], [-26, "glass"], [-20, "glass"], [-14, "glass"], [-8, "solid"], [-2, "solid"], [20, "solid"], [33, "solid"]],
  3: [[-21, "solid"], [-6, "glass"], [4, "solid"], [12, "solid"], [20, "solid"]],
  4: [[-24], [-18], [-12], [-6], [0], [6], [12], [18], [24]].map(([x]) => [x, "solid"]),
};
PARTITIONS[5] = PARTITIONS[4];
PARTITIONS[6] = PARTITIONS[4];

/** A glazed facade on a wall running along z (the building's ends): spandrel, glass, mullions and fins. */
function endFacade(b, x, z0, z1, y0, h, out, { door } = {}) {
  const mid = (z0 + z1) / 2;
  const len = z1 - z0;
  b.wall([x, y0 + 0.45, mid], [0.32, 0.9 + SLAB, len], SPANDREL);
  const gy = y0 + 0.9 + (h - 0.9 - SLAB) / 2;
  const gh = h - 0.9 - SLAB;
  if (door) {
    // An entrance: glass doors from the floor between door[0] and door[1].
    b.glassTint([x, y0 + (h - SLAB) / 2, (door[0] + door[1]) / 2], [0.08, h - SLAB, door[1] - door[0]]);
    const segs = [
      [z0, door[0]],
      [door[1], z1],
    ];
    for (const [a, c] of segs) if (c - a > 0.2) b.glassTint([x, gy, (a + c) / 2], [0.08, gh, c - a]);
  } else b.glassTint([x, gy, mid], [0.08, gh, len]);
  for (let z = z0 + 1.6; z < z1 - 0.4; z += 1.6) b.paint([x + out * 0.05, gy, z], [0.06, gh, 0.06], "#d9e2ea");
  for (let z = z0 + 3.2; z < z1 - 1; z += 3.2) b.wall([x + out * 0.42, y0 + (h - SLAB) / 2 + 0.2, z], [0.7, h - SLAB + 0.4, 0.22], FIN);
}

/** The building's back: white wall with punched windows. */
function backFacade(b, x0, x1, z, y0, h) {
  b.wall([(x0 + x1) / 2, y0 + (h - SLAB) / 2, z], [x1 - x0, h - SLAB, 0.3], WHITE);
  for (let x = x0 + 2.4; x < x1 - 1.6; x += 3.6) b.glassTint([x, y0 + h * 0.48, z - 0.17], [2.2, h * 0.42, 0.04]);
}

export function buildArchitecture() {
  const b = makeBins();
  // Ground floor plinth and the slabs of every floor (cut at the front).
  b.slab([0, 0.07, 0], [POD.x1 - POD.x0, 0.14, POD.z1 - POD.z0], CUT);
  for (const level of [1, 2]) b.slab([0, fy(level) - SLAB / 2, 0], [POD.x1 - POD.x0, SLAB, POD.z1 - POD.z0], WHITE);
  // The podium roof: under the tower it is the tower's first floor; around it a roof with a parapet.
  b.slab([0, POD_ROOF - SLAB / 2, 0], [POD.x1 - POD.x0, SLAB, POD.z1 - POD.z0], WHITE);
  for (const level of [4, 5, 6]) b.slab([0, fy(level) - SLAB / 2, (TWR.z0 + TWR.z1) / 2], [TWR.x1 - TWR.x0, SLAB, TWR.z1 - TWR.z0], WHITE);
  b.wall([0, TWR_ROOF - SLAB / 2, (TWR.z0 + TWR.z1) / 2], [TWR.x1 - TWR.x0 + 0.6, SLAB + 0.1, TWR.z1 - TWR.z0 + 0.6], WHITE);

  // The cut face: dark section bands on every slab edge, and each floor's department colour as a line of light on it.
  for (const y of [0.14, fy(1), fy(2), POD_ROOF]) b.dark([0, y - (y < 1 ? 0.07 : SLAB / 2), POD.z1 + 0.02], [POD.x1 - POD.x0 + 0.02, y < 1 ? 0.16 : SLAB + 0.02, 0.05], SECTION);
  for (const y of [fy(4), fy(5), fy(6), TWR_ROOF]) b.dark([0, y - SLAB / 2, TWR.z1 + 0.02], [TWR.x1 - TWR.x0 + 0.02, SLAB + 0.02, 0.05], SECTION);
  for (const d of DEPTS) {
    const z = d.level <= 2 ? POD.z1 : TWR.z1;
    const y = fy(d.level);
    b.glow([(d.x0 + d.x1) / 2, y - 0.12, z + 0.05], [d.x1 - d.x0 - 0.1, 0.09, 0.02], hdr(d.color, 1.6));
    // Floor finish of the department's rooms, and the corridor behind them.
    const back = d.level <= 2 ? BACK.pod : BACK.twr;
    b.floor([(d.x0 + d.x1) / 2, y + 0.012, (back + z) / 2], [d.x1 - d.x0, 0.024, z - back], d.floor);
    b.floor([(d.x0 + d.x1) / 2, y + 0.008, (back + (d.level <= 2 ? POD.z0 : TWR.z0)) / 2], [d.x1 - d.x0, 0.016, back - (d.level <= 2 ? POD.z0 : TWR.z0)], "#e7e9ec");
  }

  // Room walls: partitions up to the slab, and the corridor wall at the back of the rooms with its doors.
  for (const [lv, list] of Object.entries(PARTITIONS)) {
    const level = Number(lv);
    const y = fy(level);
    const h = top(level) - y;
    const zf = level <= 2 ? POD.z1 : TWR.z1;
    const zb = level <= 2 ? BACK.pod : BACK.twr;
    for (const [x, kind] of list) {
      const dept = DEPTS.find((d) => d.level === level && x >= d.x0 && x <= d.x1) ?? DEPTS.find((d) => d.level === level);
      const tint = WALL[dept.id];
      if (kind === "glass") {
        b.slab([x, y + 0.5, (zb + zf) / 2], [0.16, 1.0, zf - zb], tint);
        b.glass([x, y + 1 + (h - 1) / 2, (zb + zf) / 2], [0.06, h - 1, zf - zb]);
        b.paint([x, y + 1.02, (zb + zf) / 2], [0.12, 0.05, zf - zb], "#c9d4de");
        b.dark([x, y + h / 2, zf + 0.01], [0.09, h, 0.04], SECTION);
      } else if (kind === "half") {
        b.slab([x, y + 0.75, (zb + zf) / 2 - 1], [0.16, 1.5, zf - zb - 2], tint);
      } else {
        b.slab([x, y + h / 2, (zb + zf) / 2], [0.18, h, zf - zb], tint);
        b.dark([x, y + h / 2, zf + 0.01], [0.2, h, 0.04], SECTION);
      }
    }
    // The wall at the back of the rooms (the corridor is behind it).
    const x0 = level <= 2 ? POD.x0 : TWR.x0;
    const x1 = level <= 2 ? POD.x1 : TWR.x1;
    for (const d of DEPTS.filter((dd) => dd.level === level)) b.slab([(d.x0 + d.x1) / 2, y + h / 2, zb - 0.1], [d.x1 - d.x0, h, 0.2], WALL[d.id]);
    void x0;
    void x1;
  }

  // Doors in the room walls: theatres have wide doors under their "in use" signs; rooms single doors.
  for (const t of THEATRES) b.satin([t.cx - 1.9, fy(1) + 1.18, BACK.pod + 0.02], [1.7, 2.36, 0.06], "#b8d3cf");
  for (const level of [4, 5, 6]) for (let x = -27; x < 30; x += 6) if (x !== 3) b.satin([x + 1.6, fy(level) + 1.08, BACK.twr + 0.02], [1.15, 2.16, 0.06], "#c9a27a");

  // The ends and back of the podium (ED entrance doors on the left end of the ground floor).
  for (const level of [0, 1, 2]) {
    const y = fy(level) - (level === 0 ? 0.15 : 0);
    const h = LV[level].h + (level === 0 ? 0.15 : 0);
    endFacade(b, POD.x0 - 0.15, POD.z0, POD.z1, y, h, -1, level === 0 ? { door: [0.6, 7.4] } : {});
    endFacade(b, POD.x1 + 0.15, POD.z0, POD.z1, y, h, 1);
    backFacade(b, POD.x0, POD.x1, POD.z0 - 0.15, y, h);
  }
  for (const level of [3, 4, 5, 6]) {
    const y = fy(level);
    const h = LV[level].h;
    endFacade(b, TWR.x0 - 0.15, TWR.z0, TWR.z1, y, h, -1);
    endFacade(b, TWR.x1 + 0.15, TWR.z0, TWR.z1, y, h, 1);
    backFacade(b, TWR.x0, TWR.x1, TWR.z0 - 0.15, y, h);
  }
  // Corner piers where the cut face meets the ends: part of the section.
  for (const [x, z, y0, y1] of [
    [POD.x0 - 0.2, POD.z1 - 0.2, 0, POD_ROOF],
    [POD.x1 + 0.2, POD.z1 - 0.2, 0, POD_ROOF],
    [TWR.x0 - 0.2, TWR.z1 - 0.2, POD_ROOF, TWR_ROOF],
    [TWR.x1 + 0.2, TWR.z1 - 0.2, POD_ROOF, TWR_ROOF],
  ])
    b.wall([x, (y0 + y1) / 2, z], [0.7, y1 - y0, 0.7], SECTION);

  // The podium roof around the tower: membrane, a glass balustrade at the front and a white parapet elsewhere.
  b.floor([(POD.x0 + TWR.x0) / 2, POD_ROOF + 0.02, 0], [TWR.x0 - POD.x0, 0.04, POD.z1 - POD.z0], "#d9dee4");
  b.floor([(POD.x1 + TWR.x1) / 2, POD_ROOF + 0.02, 0], [POD.x1 - TWR.x1, 0.04, POD.z1 - POD.z0], "#d9dee4");
  b.floor([0, POD_ROOF + 0.02, (TWR.z1 + POD.z1) / 2], [TWR.x1 - TWR.x0, 0.04, POD.z1 - TWR.z1], "#e8dfd0");
  b.glass([0, POD_ROOF + 0.55, POD.z1 - 0.05], [POD.x1 - POD.x0, 1.1, 0.05]);
  b.steel([0, POD_ROOF + 1.12, POD.z1 - 0.05], [POD.x1 - POD.x0, 0.05, 0.08], "#c7d0d9");
  for (const x of [POD.x0, POD.x1]) b.wall([x, POD_ROOF + 0.55, 0], [0.3, 1.1, POD.z1 - POD.z0], WHITE);
  b.wall([0, POD_ROOF + 0.55, POD.z0], [POD.x1 - POD.x0, 1.1, 0.3], WHITE);
  // The tower roof: parapet, the lift and stair cores, and roof plant.
  for (const [x, z, w, d] of [
    [0, TWR.z1 + 0.15, TWR.x1 - TWR.x0 + 0.6, 0.3],
    [0, TWR.z0 - 0.15, TWR.x1 - TWR.x0 + 0.6, 0.3],
    [TWR.x0 - 0.15, (TWR.z0 + TWR.z1) / 2, 0.3, TWR.z1 - TWR.z0],
    [TWR.x1 + 0.15, (TWR.z0 + TWR.z1) / 2, 0.3, TWR.z1 - TWR.z0],
  ])
    b.wall([x, TWR_ROOF + 0.5, z], [w, 1.0, d], WHITE);
  b.wall([-10, TWR_ROOF + 1.9, -6.5], [7, 3.8, 5], WHITE);
  b.wall([-22, TWR_ROOF + 1.4, -6], [4, 2.8, 4.4], WHITE);
  for (const x of [-26, -16.5]) {
    b.satin([x, TWR_ROOF + 0.9, 0], [3.4, 1.8, 2.2], "#dfe5ec");
    b.dark([x, TWR_ROOF + 1.82, 0], [2.6, 0.06, 1.6], "#5b6878");
  }
  // Fin crown on the tower: tall teal fins framing the roof at the ends.
  for (const x of [TWR.x0 - 0.6, TWR.x1 + 0.6]) for (let z = TWR.z0 + 1.5; z < TWR.z1; z += 3) b.wall([x, TWR_ROOF + 0.4, z], [0.24, 2.4, 0.9], FIN);

  // The healing garden on the podium roof in front of the tower: planters, olive trees and benches.
  for (let x = -26; x <= 26; x += 8.6) {
    b.soft([x, POD_ROOF + 0.32, 7.6], [5.2, 0.6, 1.6], "#e9e2d6");
    b.sphere([x - 1.4, POD_ROOF + 0.85, 7.6], [1.3, 0.8, 1.1], "#5f9d62");
    b.sphere([x + 0.6, POD_ROOF + 0.82, 7.5], [1.5, 0.7, 1.2], "#6aa96b");
    b.sphere([x + 1.9, POD_ROOF + 0.8, 7.7], [0.9, 0.62, 0.9], "#c55a9a");
    b.paint([x + 4.3, POD_ROOF + 0.42, 7.2], [2, 0.08, 0.6], "#c9a27a");
    b.paint([x + 4.3, POD_ROOF + 0.21, 7.2], [1.8, 0.4, 0.5], "#8a96a5");
  }
  return b.bins;
}

/** The six theatre air handling units on the podium roof above the theatres (AHU-OT-1 to 6) and other roof plant. */
export function buildRoofPlant() {
  const b = makeBins();
  {
    THEATRES.forEach((t, i) => {
      const x = -41.2 + (i % 3) * 4.6;
      const z = i < 3 ? -5.6 : 0.6;
      b.satin([x, POD_ROOF + 1.15, z], [3.8, 2.2, 4.6], "#e4e9ef");
      b.dark([x, POD_ROOF + 1.15, z + 2.31], [3.2, 1.4, 0.04], "#7d8a99");
      b.steel([x, POD_ROOF + 2.6, z - 1.2], [1.2, 0.8, 1.2], "#cfd7df");
      b.steelCyl([x, POD_ROOF + 2.32, z + 1.0], [1.5, 0.22, 1.5], "#aeb9c5");
      // Supply duct dropping to the theatre below.
      b.steel([x + 1.3, POD_ROOF + 0.7, z - 2.5], [0.7, 1.4, 0.7], "#c4cdd6");
    });
    // Lab and ICU air handling at the right end.
    for (const z of [-5, 2]) {
      b.satin([37.5, POD_ROOF + 1.1, z], [9, 2.1, 4], "#e4e9ef");
      b.dark([37.5, POD_ROOF + 1.1, z + 2.01], [8, 1.2, 0.04], "#7d8a99");
    }
  }
  return b.bins;
}

function RoofPlant({ assets, lens }) {
  const fans = useRef([]);
  useFrame((_, dt) => {
    fans.current.forEach((f, i) => {
      if (!f) return;
      const a = assets?.[THEATRES[i].id];
      const slow = a?.status === "alarm" ? 0.25 : 1;
      f.rotation.y += dt * 9 * slow;
    });
  });
  const eng = lens === "engineering";
  return (
    <group>
      {THEATRES.map((t, i) => {
        const x = -41.2 + (i % 3) * 4.6;
        const z = i < 3 ? -5.6 : 0.6;
        const st = assets?.[t.id]?.status ?? "ok";
        return (
          <group key={t.id} position={[x, POD_ROOF + 2.46, z + 1.0]}>
            <group ref={(el) => (fans.current[i] = el)}>
              {[0, 1, 2].map((k) => (
                <mesh key={k} rotation-y={(k * Math.PI * 2) / 3} geometry={GEO.box} scale={[1.3, 0.03, 0.22]} material={MAT.dark} />
              ))}
            </group>
            {(eng || st !== "ok") && (
              <mesh position-y={0.25} rotation-x={-Math.PI / 2} geometry={GEO.ring} scale={1.05}>
                <meshBasicMaterial color={hdr(st === "alarm" ? "#ff3b5c" : st === "warn" ? "#ffb020" : "#2ee6a8", 2)} toneMapped={false} />
              </mesh>
            )}
          </group>
        );
      })}
    </group>
  );
}

/** The hospital's name on the tower crown, in English and Arabic. */
function BrandSign() {
  const tex = useCanvasTexture(
    2048,
    256,
    (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = "#ffffff";
      g.textBaseline = "middle";
      // English after the star, Arabic at the right end; each shrunk to fit its share of the sign.
      const fit = (text, weight, size, room) => {
        let s = size;
        g.font = `${weight} ${s}px ${FONT}`;
        while (g.measureText(text).width > room && s > 40) {
          s -= 4;
          g.font = `${weight} ${s}px ${FONT}`;
        }
      };
      fit("AL THURAYA MEDICAL CENTRE", 600, 112, 1180);
      g.textAlign = "left";
      g.fillText("AL THURAYA MEDICAL CENTRE", 150, h / 2 + 6);
      g.direction = "rtl";
      fit("مركز الثريا الطبي", 700, 112, 560);
      g.textAlign = "right";
      g.fillText("مركز الثريا الطبي", w - 34, h / 2 + 10);
      g.direction = "ltr";
      g.fillStyle = "rgba(255,255,255,0.35)";
      g.fillRect(1395, 58, 3, 140);
      // The star mark.
      g.save();
      g.translate(70, h / 2);
      g.fillStyle = "#2ee6c4";
      g.beginPath();
      for (let i = 0; i < 16; i++) {
        const r = i % 2 ? 22 : 58;
        const a = (i * Math.PI) / 8 - Math.PI / 2;
        g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath();
      g.fill();
      g.restore();
    },
    [],
  );
  return (
    <group position={[-13.5, TWR_ROOF + 2.25, TWR.z1 + 0.4]}>
      <mesh geometry={GEO.box} scale={[30.6, 3.0, 0.3]} position-z={-0.3} castShadow>
        <meshStandardMaterial color="#123f4a" roughness={0.35} metalness={0.3} />
      </mesh>
      <mesh position-z={-0.14}>
        <planeGeometry args={[29.6, 3.7]} />
        <meshBasicMaterial map={tex} transparent toneMapped={false} color={hdr("#ffffff", 1.35)} />
      </mesh>
    </group>
  );
}

export default function Building({ assets, lens }) {
  return (
    <group>
      <RoofPlant assets={assets} lens={lens} />
      <BrandSign />
    </group>
  );
}

