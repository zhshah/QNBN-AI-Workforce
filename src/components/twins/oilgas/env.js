import * as THREE from "three";
import { RAS_LAFFAN_DIR } from "./layout.js";

// The world every material shares: time, the sun (golden hour) and the moon, how much day there is (1 golden hour,
// 0 night), whether the camera is under the sea, and the haze. One set of uniforms, referenced by every shader, so the
// sky, the sea, the steel and the fog always agree.

const dir = (azDeg, elDeg) => {
  const az = (azDeg * Math.PI) / 180;
  const el = (elDeg * Math.PI) / 180;
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
};
export const SUN_DIR = dir(238, 10.5);
export const MOON_DIR = dir(48, 17);

export const ENV = {
  uTime: { value: 0 },
  uSunDir: { value: SUN_DIR.clone() },
  uMoonDir: { value: MOON_DIR.clone() },
  uDay: { value: 1 },
  uUnder: { value: 0 },
  uFog: { value: 0.000115 },
  uWaterFog: { value: 0.012 },
  uWaterCol: { value: new THREE.Color(0.02, 0.12, 0.16) },
  uXray: { value: 0 },
  uLit: { value: 0.6 },
};

export const GLSL_UNIFORMS = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uDay;
uniform float uUnder;
uniform float uFog;
uniform float uWaterFog;
uniform vec3 uWaterCol;
uniform float uXray;
uniform float uLit;
`;

export const GLSL_NOISE = /* glsl */ `
float ogHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float ogHash3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float ogNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(ogHash(i), ogHash(i + vec2(1.0, 0.0)), u.x), mix(ogHash(i + vec2(0.0, 1.0)), ogHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float ogFbm(vec2 p) { float s = 0.0; float a = 0.5; for (int i = 0; i < 5; i++) { s += a * ogNoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; } return s; }
float ogCaustic(vec2 p, float t) {
  vec2 q = p + vec2(t * 0.09, t * 0.05);
  float a = ogNoise(q * 1.3 + ogNoise(q * 0.7 + t * 0.21) * 2.2);
  float b = ogNoise(q * 1.6 - ogNoise(q * 0.9 - t * 0.17) * 2.2 + 5.3);
  return pow(clamp(1.0 - abs(a - b) * 3.2, 0.0, 1.0), 5.0);
}
`;

export const GLSL_SKY = /* glsl */ `
const vec2 OG_RL = vec2(${RAS_LAFFAN_DIR[0].toFixed(3)}, ${RAS_LAFFAN_DIR[1].toFixed(3)});
vec3 ogSky(vec3 d) {
  float t = clamp(d.y, 0.0, 1.0);
  vec2 hd = normalize(d.xz + vec2(1e-5));
  vec2 hs = normalize(uSunDir.xz + vec2(1e-5));
  float az = dot(hd, hs) * 0.5 + 0.5;
  vec3 horSun = vec3(1.42, 0.64, 0.29);
  vec3 horAnti = vec3(0.64, 0.49, 0.54);
  vec3 hor = mix(horAnti, horSun, pow(az, 2.4));
  vec3 low = mix(vec3(0.29, 0.39, 0.61), vec3(1.05, 0.58, 0.34), pow(az, 3.0) * 0.65);
  vec3 zen = vec3(0.05, 0.125, 0.32);
  vec3 day = mix(hor, low, smoothstep(0.0, 0.09, t));
  day = mix(day, zen, smoothstep(0.05, 0.75, t));
  float city = pow(max(dot(hd, normalize(OG_RL)), 0.0), 5.0);
  vec3 nh = vec3(0.020, 0.028, 0.052) + vec3(0.12, 0.06, 0.024) * city;
  vec3 night = mix(nh, vec3(0.0022, 0.0042, 0.011), smoothstep(0.0, 0.38, t));
  vec3 c = mix(night, day, uDay);
  return mix(c, vec3(0.006, 0.014, 0.03) + c * 0.1, uXray);
}
vec3 ogSkyFog(vec3 d) { return ogSky(normalize(vec3(d.x, max(d.y, 0.0) * 0.22 + 0.01, d.z))); }
vec3 ogWater(vec3 d) { return uWaterCol * (0.3 + 0.7 * smoothstep(-0.7, 0.9, d.y)) * (0.06 + 0.94 * uDay); }
`;

/** The haze (above the sea) or the water (below it) between the camera and a point at world position `w`. */
export const GLSL_FOG = /* glsl */ `
vec3 ogFogged(vec3 c, vec3 w) {
  vec3 fd = w - cameraPosition;
  float dist = length(fd);
  vec3 fdir = fd / max(dist, 1e-3);
  if (uUnder > 0.5) {
    return mix(c, ogWater(fdir), 1.0 - exp(-dist * uWaterFog));
  }
  if (w.y < 0.0) {
    float path = -w.y / max(-fdir.y, 0.06);
    c = mix(c, ogWater(vec3(0.0, -0.3, 0.0)), 1.0 - exp(-path * uWaterFog * 0.85));
  }
  float k = dist * uFog;
  return mix(c, ogSkyFog(fdir), 1.0 - exp(-k * k));
}
`;

/**
 * Gives a standard material the scene's world: weathered paint (dirt, rust streaks), the jacket's splash zone and marine
 * growth (`marine`), caustics under the sea, and the directional haze and underwater fog instead of three's fog.
 */
export function patch(mat, { weather = 0, marine = false, caustics = marine, windows = false } = {}) {
  const defs = [weather > 0 ? "OG_WEATHER" : "", marine ? "OG_MARINE" : "", caustics ? "OG_CAUSTICS" : "", windows ? "OG_WINDOWS" : ""].filter(Boolean);
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, ENV, { uWeather: { value: weather } });
    shader.defines = { ...(shader.defines ?? {}), ...Object.fromEntries(defs.map((d) => [d, ""])) };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vOgW;").replace(
      "#include <fog_vertex>",
      `#include <fog_vertex>
      vec4 ogW4 = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        ogW4 = instanceMatrix * ogW4;
      #endif
      vOgW = (modelMatrix * ogW4).xyz;`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec3 vOgW;\nuniform float uWeather;\n${GLSL_UNIFORMS}\n${GLSL_NOISE}\n${GLSL_SKY}\n${GLSL_FOG}`)
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float ogN = ogNoise(vOgW.xz * 0.37 + vOgW.y * 0.23);
        #ifdef OG_WEATHER
          float ogS = ogNoise(vec2(dot(vOgW.xz, vec2(0.83, 0.56)) * 2.7, vOgW.y * 0.11));
          diffuseColor.rgb *= 1.0 - uWeather * (0.13 * ogN + 0.24 * smoothstep(0.62, 0.98, ogS));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.11, 0.045), uWeather * 0.33 * smoothstep(0.84, 1.0, ogS));
        #endif
        #ifdef OG_MARINE
          float ogM = ogNoise(vOgW.xz * 1.7 + vOgW.y * 2.1) * 0.6 + ogNoise(vOgW.xz * 6.0 - vOgW.y * 5.0) * 0.4;
          float ogSplash = smoothstep(5.0, 2.2, vOgW.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.045, 0.04, 0.035), vec3(0.24, 0.11, 0.045), ogM), ogSplash * 0.9);
          float ogSub = smoothstep(-0.2, -2.6, vOgW.y);
          vec3 ogGrowth = mix(vec3(0.085, 0.12, 0.065), vec3(0.30, 0.27, 0.16), ogM);
          ogGrowth = mix(ogGrowth, vec3(0.46, 0.43, 0.36), smoothstep(0.72, 0.95, ogNoise(vOgW.xz * 3.1 + vOgW.y * 3.3)));
          diffuseColor.rgb = mix(diffuseColor.rgb, ogGrowth, ogSub);
        #endif`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        #ifdef OG_WEATHER
          roughnessFactor = clamp(roughnessFactor + (ogN - 0.5) * 0.25 * uWeather, 0.04, 1.0);
        #endif
        #ifdef OG_MARINE
          roughnessFactor = mix(roughnessFactor, 0.96, smoothstep(4.5, 0.5, vOgW.y));
        #endif`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#ifdef OG_WINDOWS
          vec4 ogE = texture2D(emissiveMap, vEmissiveMapUv);
          totalEmissiveRadiance = emissive * step(ogE.r, uLit) * ogE.g;
        #else
          #include <emissivemap_fragment>
        #endif
        #ifdef OG_CAUSTICS
          if (vOgW.y < 0.0) totalEmissiveRadiance += diffuseColor.rgb * ogCaustic(vOgW.xz * 0.32 + vOgW.y * 0.04, uTime) * exp(vOgW.y * 0.05) * 1.1 * uDay;
        #endif`,
      )
      .replace("#include <fog_fragment>", "gl_FragColor.rgb = ogFogged(gl_FragColor.rgb, vOgW);");
  };
  mat.customProgramCacheKey = () => `og-${defs.join("-")}-${mat.type}`;
  return mat;
}

/** The scene's materials (all patched): vertex-coloured paint, cladding, the jacket, metal, deck plating, glass… */
export function makeMaterials(tex) {
  const m = {
    paint: patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.12, envMapIntensity: 0.9 }), { weather: 0.85 }),
    clad: patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.15, normalMap: tex.ribs, normalScale: new THREE.Vector2(0.9, 0.9) }), { weather: 0.7 }),
    jacket: patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }), { weather: 0.6, marine: true }),
    metal: patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.85 }), { weather: 0.35 }),
    deck: patch(new THREE.MeshStandardMaterial({ vertexColors: true, map: tex.grating, roughness: 0.8, metalness: 0.25 }), { weather: 0.6 }),
    dark: patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.2 }), { weather: 0.4 }),
    glass: patch(new THREE.MeshStandardMaterial({ color: "#1d2a35", roughness: 0.08, metalness: 0.9, emissive: "#ffb46b", emissiveIntensity: 0 }), {}),
    seabed: patch(new THREE.MeshStandardMaterial({ map: tex.sand, normalMap: tex.sandNormal, roughness: 1, metalness: 0 }), { caustics: true }),
    rope: patch(new THREE.MeshStandardMaterial({ color: "#1b1d20", roughness: 0.7, metalness: 0.4 }), {}),
    hook: patch(new THREE.MeshStandardMaterial({ color: "#f2b705", roughness: 0.55, metalness: 0.2 }), { weather: 0.5 }),
    cargo: patch(new THREE.MeshStandardMaterial({ color: "#c0392b", roughness: 0.5, metalness: 0.2, normalMap: tex.ribs }), { weather: 0.6 }),
  };
  return m;
}
