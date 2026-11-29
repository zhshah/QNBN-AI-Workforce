// The twin's materials and generated textures, made once per scene and disposed with it. The main ATM's shell has its
// own copies, cut by the X-ray scan plane; the ghost (X-ray) and inside materials are cut the other way.
import { createContext, useContext } from "react";
import * as THREE from "three";
import * as T from "./textures.js";

export const KitContext = createContext(null);
export const useKit = () => useContext(KitContext);

const hdr = (hex, k) => new THREE.Color(hex).multiplyScalar(k);

/** An unlit glowing colour (LEDs, light strips): `k` above 1 blooms. */
export function glow(hex, k = 3, extra = {}) {
  return new THREE.MeshBasicMaterial({ color: hdr(hex, k), toneMapped: false, ...extra });
}

function atmMaterials(tex, clip) {
  const c = clip ? { clippingPlanes: [clip] } : {};
  return {
    steel: new THREE.MeshPhysicalMaterial({ color: "#c2c7cf", metalness: 1, roughness: 0.44, roughnessMap: tex.brushed, bumpMap: tex.brushed, bumpScale: 0.25, anisotropy: 0.7, anisotropyRotation: 0, ...c }),
    steelV: new THREE.MeshPhysicalMaterial({ color: "#c6cbd2", metalness: 1, roughness: 0.42, roughnessMap: tex.brushed, bumpMap: tex.brushed, bumpScale: 0.25, anisotropy: 0.7, anisotropyRotation: Math.PI / 2, ...c }),
    steelDark: new THREE.MeshPhysicalMaterial({ color: "#3d424a", metalness: 1, roughness: 0.38, roughnessMap: tex.brushed, anisotropy: 0.5, ...c }),
    chrome: new THREE.MeshPhysicalMaterial({ color: "#f2f4f7", metalness: 1, roughness: 0.07, ...c }),
    gold: new THREE.MeshPhysicalMaterial({ color: "#d9b46c", metalness: 1, roughness: 0.24, anisotropy: 0.4, ...c }),
    navy: new THREE.MeshPhysicalMaterial({ color: "#0f2240", metalness: 0.15, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.09, ...c }),
    blackGlass: new THREE.MeshPhysicalMaterial({ color: "#04060a", metalness: 0, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03, ...c }),
    bezel: new THREE.MeshPhysicalMaterial({ color: "#14171c", metalness: 0.55, roughness: 0.28, clearcoat: 0.6, clearcoatRoughness: 0.15, ...c }),
    plastic: new THREE.MeshStandardMaterial({ color: "#191b20", roughness: 0.62, metalness: 0.05, ...c }),
    rubber: new THREE.MeshStandardMaterial({ color: "#0e0f12", roughness: 0.9, ...c }),
    hole: new THREE.MeshBasicMaterial({ color: "#020203", ...c }),
    plaque: new THREE.MeshPhysicalMaterial({ map: null, metalness: 0.85, roughness: 0.32, ...c }),
    emblem: new THREE.MeshPhysicalMaterial({ map: tex.emblem, color: "#ffffff", metalness: 1, roughness: 0.24, transparent: true, alphaTest: 0.35, emissiveMap: tex.emblem, emissive: "#ffffff", emissiveIntensity: 0.35, ...c }),
    band: new THREE.MeshBasicMaterial({ map: tex.band, transparent: true, toneMapped: true, color: hdr("#ffffff", 0.75), ...c }),
    keys: new THREE.MeshPhysicalMaterial({ color: "#ffffff", metalness: 0.95, roughness: 0.26, roughnessMap: tex.brushed, ...c }),
    legends: new THREE.MeshStandardMaterial({ map: tex.keypad, transparent: true, roughness: 0.5, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2, ...c }),
    topper: new THREE.MeshStandardMaterial({ map: tex.topper, emissiveMap: tex.topper, emissive: "#ffffff", emissiveIntensity: 1.35, roughness: 0.25, metalness: 0, ...c }),
    contactless: new THREE.MeshBasicMaterial({ map: tex.contactless, transparent: true, color: hdr("#dff3ff", 1.6), toneMapped: false, ...c }),
    glassCover: new THREE.MeshPhysicalMaterial({ color: "#000000", metalness: 0, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, envMapIntensity: 0.7, ...c }),
    domeGlass: new THREE.MeshPhysicalMaterial({ color: "#0b0d10", metalness: 0.2, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.92, ...c }),
    card: new THREE.MeshStandardMaterial({ map: tex.card, roughness: 0.35, metalness: 0.2, ...c }),
    cardEdge: new THREE.MeshStandardMaterial({ color: "#e9edf2", roughness: 0.5, ...c }),
    paper: new THREE.MeshStandardMaterial({ map: tex.receipt, roughness: 0.85, side: THREE.DoubleSide, ...c }),
  };
}

/** Everything for one scene: textures, the main ATM's materials (cut by the X-ray scan), the neighbour's and the room's. */
export function createKit(quality = "high") {
  const tex = {
    brushed: T.brushedTexture(),
    floor: T.floorTextures(),
    stone: T.stoneTexture(),
    flute: T.fluteNormal(),
    sign: T.wallSignTextures(),
    topper: T.topperTexture(),
    card: T.cardTexture(),
    leaf: T.leafTexture(),
    glow: T.glowTexture(),
    mall: T.mallTexture(),
    band: T.dispenseBandTexture(),
    keypad: T.keypadTexture(),
    contactless: T.contactlessTexture(),
    emblem: T.emblemTexture(),
    receipt: T.receiptTexture(),
    notes: Object.fromEntries([500, 200, 100, 50].map((v) => [v, T.noteTexture(v)])),
    edges: Object.fromEntries([500, 200, 100, 50].map((v) => [v, T.stackEdgeTexture(v)])),
  };
  // The X-ray scan: the shell is kept above it, the ghost shell and the modules inside below it.
  const clip = { above: new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), below: new THREE.Plane(new THREE.Vector3(0, -1, 0), 0) };
  const main = atmMaterials(tex, clip.above);
  const plain = atmMaterials(tex, null);
  const inside = { clippingPlanes: [clip.below] };
  const mat = {
    main,
    plain,
    ghost: new THREE.MeshStandardMaterial({ color: "#9ad8ff", emissive: "#2a7fd0", emissiveIntensity: 0.4, transparent: true, opacity: 0.075, depthWrite: false, side: THREE.FrontSide, roughness: 0.2, metalness: 0, ...inside }),
    ghostSafe: new THREE.MeshStandardMaterial({ color: "#a9c7e8", emissive: "#2a5f9a", emissiveIntensity: 0.3, transparent: true, opacity: 0.11, depthWrite: false, side: THREE.FrontSide, roughness: 0.3, metalness: 0.2, ...inside }),
    edge: new THREE.LineBasicMaterial({ color: hdr("#8fe1ff", 1.9), transparent: true, opacity: 0.75, toneMapped: false, depthWrite: false, ...inside }),
    // Inside the cabinet.
    frame: new THREE.MeshStandardMaterial({ color: "#2b3038", metalness: 0.75, roughness: 0.42, ...inside }),
    frameLight: new THREE.MeshStandardMaterial({ color: "#6d7580", metalness: 0.8, roughness: 0.35, ...inside }),
    steelIn: new THREE.MeshStandardMaterial({ color: "#9aa3ae", metalness: 0.9, roughness: 0.35, roughnessMap: tex.brushed, ...inside }),
    cassette: new THREE.MeshPhysicalMaterial({ color: "#39404a", metalness: 0.1, roughness: 0.3, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, ...inside }),
    cassetteFrame: new THREE.MeshStandardMaterial({ color: "#1d2127", metalness: 0.6, roughness: 0.45, ...inside }),
    pcb: new THREE.MeshStandardMaterial({ color: "#16532f", roughness: 0.55, metalness: 0.2, ...inside }),
    chip: new THREE.MeshStandardMaterial({ color: "#111317", roughness: 0.4, metalness: 0.3, ...inside }),
    rubberIn: new THREE.MeshStandardMaterial({ color: "#16181b", roughness: 0.75, ...inside }),
    belt: new THREE.MeshStandardMaterial({ color: "#23262b", roughness: 0.7, ...inside }),
    battery: new THREE.MeshStandardMaterial({ color: "#2a2f37", roughness: 0.5, metalness: 0.3, ...inside }),
    paperIn: new THREE.MeshStandardMaterial({ color: "#cfcac0", roughness: 0.9, ...inside }),
    cable: new THREE.MeshStandardMaterial({ color: "#20242a", roughness: 0.6, ...inside }),
    cardIn: new THREE.MeshStandardMaterial({ map: tex.card, roughness: 0.35, ...inside }),
    notes: Object.fromEntries([500, 200, 100, 50].map((v) => [v, new THREE.MeshStandardMaterial({ map: tex.notes[v], roughness: 0.75, side: THREE.DoubleSide, ...inside })])),
    noteEdges: Object.fromEntries([500, 200, 100, 50].map((v) => [v, new THREE.MeshStandardMaterial({ map: tex.edges[v], roughness: 0.85, ...inside })])),
    notesOut: Object.fromEntries([500, 200, 100, 50].map((v) => [v, new THREE.MeshStandardMaterial({ map: tex.notes[v], roughness: 0.75, side: THREE.DoubleSide })])),
    noteEdgesOut: Object.fromEntries([500, 200, 100, 50].map((v) => [v, new THREE.MeshStandardMaterial({ map: tex.edges[v], roughness: 0.85 })])),
    // The room.
    stone: new THREE.MeshStandardMaterial({ map: tex.stone, roughness: 0.62, metalness: 0 }),
    navyWall: new THREE.MeshPhysicalMaterial({ color: "#0d1d35", roughness: 0.42, metalness: 0.05, normalMap: tex.flute, normalScale: new THREE.Vector2(1.2, 1.2), clearcoat: 0.35, clearcoatRoughness: 0.4 }),
    canopy: new THREE.MeshStandardMaterial({ color: "#0b1526", roughness: 0.55, metalness: 0.1 }),
    soffit: new THREE.MeshStandardMaterial({ color: "#d8d2c6", roughness: 0.85 }),
    brass: new THREE.MeshPhysicalMaterial({ color: "#c9a25a", metalness: 1, roughness: 0.28 }),
    signLetters: new THREE.MeshPhysicalMaterial({ map: tex.sign.letters, color: "#ffffff", metalness: 1, roughness: 0.2, transparent: true, alphaTest: 0.3, emissiveMap: tex.sign.letters, emissive: "#ffffff", emissiveIntensity: 0.1 }),
    signHalo: new THREE.MeshBasicMaterial({ map: tex.sign.halo, color: hdr("#ffd9a0", 0.7), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    mall: new THREE.MeshBasicMaterial({ map: tex.mall, color: hdr("#ffffff", 0.55), side: THREE.BackSide, fog: true }),
    warm: glow("#ffd9a8", 5),
    warmSoft: glow("#ffe2b8", 2.2),
    downlight: glow("#fff1dc", 7),
    planter: new THREE.MeshPhysicalMaterial({ color: "#2a2724", roughness: 0.38, metalness: 0.6, clearcoat: 0.5 }),
    soil: new THREE.MeshStandardMaterial({ color: "#2b231c", roughness: 1 }),
    pebbles: new THREE.MeshStandardMaterial({ color: "#d8d2c8", roughness: 0.6 }),
    bark: new THREE.MeshStandardMaterial({ color: "#6e5a46", roughness: 0.9 }),
    leaf: new THREE.MeshStandardMaterial({ map: tex.leaf, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.38, metalness: 0, envMapIntensity: 1.6 }),
    decal: new THREE.MeshBasicMaterial({ color: hdr("#e9cf8f", 0.75), transparent: true, opacity: 0.85, polygonOffset: true, polygonOffsetFactor: -4 }),
  };
  tex.mall.wrapS = THREE.RepeatWrapping;
  tex.mall.repeat.set(3, 1);
  tex.floor.map.repeat.set(11, 11);
  tex.floor.roughness.repeat.set(11, 11);
  tex.stone.repeat.set(1, 1);
  const dispose = () => {
    const seen = new Set();
    const free = (x) => {
      if (!x || seen.has(x)) return;
      seen.add(x);
      if (x.isTexture || x.isMaterial) x.dispose();
      else if (typeof x === "object") Object.values(x).forEach(free);
    };
    free(tex);
    free(mat);
  };
  return { tex, mat, clip, quality, dispose };
}

export { hdr };
