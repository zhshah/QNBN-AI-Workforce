import * as THREE from "three";
import { ENV, GLSL_FOG, GLSL_NOISE, GLSL_SKY, GLSL_UNIFORMS } from "./env.js";

// The sky dome (golden hour, haze, a thin cloud layer, the sun; at night stars and the moon) and the sea: Gerstner waves
// on a grid that follows the camera, ripples, sun and moon glitter, the sky and the platform reflected, the lights'
// streaks on the water, foam round the legs and the vessel, and Snell's window when seen from under the surface.

export const MAX_LAMPS = 28;
export const MAX_LEGS = 40;
export const MAX_BOX = 14;
// Swell from the north-west (the shamal) and wind sea: direction, amplitude (m), wavelength (m).
export const WAVES = [
  [0.62, 0.78, 0.42, 64],
  [0.42, 0.91, 0.26, 37],
  [0.88, 0.47, 0.16, 22],
  [0.2, 0.98, 0.1, 13.5],
  [0.95, -0.3, 0.055, 8.2],
  [-0.35, 0.94, 0.035, 5.1],
].map(([x, z, a, l]) => {
  const n = Math.hypot(x, z);
  return new THREE.Vector4(x / n, z / n, a, l);
});
export const CHOP = 0.55;

/** The sea's height at (x, z) and time t (for floating things and the camera's waterline). */
export function seaHeight(x, z, t) {
  let y = 0;
  for (const w of WAVES) {
    const k = (Math.PI * 2) / w.w;
    const c = Math.sqrt(9.81 / k);
    y += w.z * Math.sin(k * (w.x * x + w.y * z - c * t));
  }
  return y;
}

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = vec4(p.xy, p.w * 0.99999, p.w);
}`;
const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
uniform vec3 uSunCol;
uniform vec3 uMoonCol;
uniform float uClouds;
${GLSL_UNIFORMS}
${GLSL_NOISE}
${GLSL_SKY}
void main() {
  vec3 d = normalize(vDir);
  vec3 c;
  if (uUnder > 0.5) {
    c = ogWater(d);
  } else {
    c = ogSky(d.y < 0.0 ? normalize(vec3(d.x, 0.0, d.z)) : d);
    float mu = max(dot(d, uSunDir), 0.0);
    c += uSunCol * (smoothstep(0.99972, 0.9999, mu) * 46.0 + pow(mu, 400.0) * 3.0 + pow(mu, 40.0) * 0.35 + pow(mu, 6.0) * 0.08) * uDay;
    if (d.y > 0.0) {
      vec2 p = d.xz / (d.y + 0.06) * 1.4 + vec2(uTime * 0.0035, uTime * 0.0012);
      float n = ogFbm(vec2(p.x * 0.8 + p.y * 0.3, p.y * 2.6 - p.x * 0.2) * 0.9);
      float cov = smoothstep(0.5, 0.86, n) * smoothstep(0.0, 0.14, d.y) * uClouds;
      vec2 hd = normalize(d.xz + vec2(1e-5));
      float sunSide = pow(max(dot(hd, normalize(uSunDir.xz + vec2(1e-5))), 0.0), 2.0);
      vec3 lit = mix(vec3(1.25, 0.6, 0.34), vec3(1.0, 0.78, 0.68), smoothstep(0.0, 0.5, d.y));
      vec3 cloudDay = mix(vec3(0.5, 0.47, 0.56), lit, sunSide * 0.85 + 0.15) * (0.85 + 0.3 * n);
      vec3 cloudNight = vec3(0.014, 0.016, 0.026) + vec3(0.03, 0.016, 0.008) * pow(max(dot(hd, OG_RL), 0.0), 4.0);
      c = mix(c, mix(cloudNight, cloudDay, uDay), cov * 0.8);
      vec3 sd = d * 420.0;
      vec3 cell = floor(sd);
      float h = ogHash3(cell);
      float star = step(0.9972, h) * smoothstep(0.45, 0.0, length(fract(sd) - 0.5)) * (0.6 + 0.4 * sin(uTime * 1.7 + h * 60.0));
      c += vec3(0.85, 0.92, 1.0) * star * 1.6 * (1.0 - uDay) * smoothstep(0.03, 0.2, d.y) * (1.0 - cov);
      float mm = max(dot(d, uMoonDir), 0.0);
      c += uMoonCol * (smoothstep(0.99986, 0.99994, mm) * 9.0 + pow(mm, 900.0) * 0.5 + pow(mm, 40.0) * 0.05) * (1.0 - uDay);
    }
  }
  gl_FragColor = vec4(c, 1.0);
}`;

export function skyMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: { ...ENV, uSunCol: { value: new THREE.Color(1.0, 0.72, 0.46) }, uMoonCol: { value: new THREE.Color(0.75, 0.82, 1.0) }, uClouds: { value: 1 } },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
}

const SEA_VERT = /* glsl */ `
uniform vec2 uCenter;
uniform vec4 uWaves[6];
uniform float uChop;
varying vec3 vW;
varying float vDist;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec2 xz = position.xz + uCenter;
  float dist = length(position.xz);
  vec3 p = vec3(xz.x, 0.0, xz.y);
  for (int i = 0; i < 6; i++) {
    vec4 w = uWaves[i];
    float k = 6.2831853 / w.w;
    float f = k * (dot(w.xy, xz) - sqrt(9.81 / k) * uTime);
    float a = w.z * (1.0 - smoothstep(w.w * 7.0, w.w * 22.0, dist));
    float q = uChop / (k * w.z * 6.0 + 1e-4);
    p.x += q * a * w.x * cos(f);
    p.z += q * a * w.y * cos(f);
    p.y += a * sin(f);
  }
  vW = p;
  vDist = dist;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  #include <logdepthbuf_vertex>
}`;

const SEA_FRAG = /* glsl */ `
uniform sampler2D uRipples;
uniform vec4 uWaves[6];
uniform float uChop;
uniform vec3 uSunCol;
uniform vec3 uMoonCol;
uniform vec4 uLegs[${MAX_LEGS}];
uniform vec4 uLamps[${MAX_LAMPS}];
uniform vec3 uLampCol[${MAX_LAMPS}];
uniform float uLampsOn;
uniform vec3 uBoxMin[${MAX_BOX}];
uniform vec3 uBoxMax[${MAX_BOX}];
uniform vec3 uBoxCol;
uniform vec4 uFlare;
uniform float uOpacity;
varying vec3 vW;
varying float vDist;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_fragment>
${GLSL_NOISE}
${GLSL_SKY}
${GLSL_FOG}
vec3 waveNormal(vec2 xz, float dist) {
  vec3 n = vec3(0.0, 1.0, 0.0);
  for (int i = 0; i < 6; i++) {
    vec4 w = uWaves[i];
    float k = 6.2831853 / w.w;
    float f = k * (dot(w.xy, xz) - sqrt(9.81 / k) * uTime);
    float a = w.z * (1.0 - smoothstep(w.w * 50.0, w.w * 160.0, dist));
    float q = uChop / (k * w.z * 6.0 + 1e-4);
    n.x -= w.x * k * a * cos(f);
    n.z -= w.y * k * a * cos(f);
    n.y -= q * k * a * sin(f);
  }
  return normalize(n);
}
void main() {
  #include <logdepthbuf_fragment>
  vec3 V = cameraPosition - vW;
  float dist = length(V);
  V /= dist;
  vec3 N = waveNormal(vW.xz, dist);
  vec2 uv1 = vW.xz / 8.5 + vec2(uTime * 0.021, uTime * 0.013);
  vec2 uv2 = vW.xz / 21.0 - vec2(uTime * 0.012, -uTime * 0.017);
  vec3 r1 = texture2D(uRipples, uv1).xyz * 2.0 - 1.0;
  vec3 r2 = texture2D(uRipples, uv2).xyz * 2.0 - 1.0;
  vec2 rip = (r1.xy + r2.xy * 0.8) * (0.24 * smoothstep(1500.0, 60.0, dist));
  N = normalize(N + vec3(rip.x, 0.0, rip.y));
  if (!gl_FrontFacing) {
    vec3 T = refract(-V, -N, 1.333);
    vec3 c;
    if (dot(T, T) < 0.01) c = ogWater(vec3(0.0, -1.0, 0.0)) * 0.8;
    else {
      T = normalize(T);
      c = ogSky(T) * 0.9 + uSunCol * pow(max(dot(T, uSunDir), 0.0), 240.0) * 8.0 * uDay;
      c += ogWater(vec3(0.0, 1.0, 0.0)) * 0.4;
    }
    c = mix(c, ogWater(-V), 1.0 - exp(-dist * uWaterFog));
    gl_FragColor = vec4(c, 1.0);
    return;
  }
  float NdV = max(dot(N, V), 0.0);
  vec3 R = reflect(-V, N);
  vec3 Rr = vec3(R.x, abs(R.y) + 0.01, R.z);
  float F = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
  vec3 sky = ogSky(Rr);
  float mu = max(dot(Rr, uSunDir), 0.0);
  sky += uSunCol * (pow(mu, 30.0) * 0.12 + pow(mu, 160.0) * 0.6) * uDay * (1.0 - uXray);
  sky = min(sky, vec3(1.45));
  if (length(vW.xz - vec2(40.0, 0.0)) < 420.0) {
    vec3 inv = 1.0 / (Rr + vec3(1e-5));
    for (int i = 0; i < ${MAX_BOX}; i++) {
      vec3 t0 = (uBoxMin[i] - vW) * inv;
      vec3 t1 = (uBoxMax[i] - vW) * inv;
      vec3 tn3 = min(t0, t1);
      vec3 tf3 = max(t0, t1);
      float tn = max(max(tn3.x, tn3.y), tn3.z);
      float tf = min(min(tf3.x, tf3.y), tf3.z);
      if (tf > max(tn, 0.0)) {
        sky = uBoxCol * (0.75 + 0.5 * ogNoise(vW.xz * 0.6 + float(i)));
        break;
      }
    }
  }
  vec3 deep = mix(vec3(0.003, 0.014, 0.022), vec3(0.008, 0.055, 0.08), uDay);
  float crest = clamp((vW.y + 0.3) * 0.8, 0.0, 1.0);
  vec2 hs = normalize(uSunDir.xz + vec2(1e-5));
  float toward = max(dot(normalize(-V.xz + vec2(1e-5)), hs), 0.0);
  vec3 sss = vec3(0.02, 0.17, 0.15) * crest * (0.25 + pow(toward, 3.0)) * uDay * 0.7;
  vec3 col = mix(deep + sss, sky, F);
  vec3 H = normalize(uSunDir + V);
  float nh = max(dot(N, H), 0.0);
  col += uSunCol * (pow(nh, 1400.0) * 90.0 + pow(nh, 180.0) * 1.1) * uDay * (1.0 - uXray);
  vec3 Hm = normalize(uMoonDir + V);
  float nm = max(dot(N, Hm), 0.0);
  col += uMoonCol * (pow(nm, 1200.0) * 8.0 + pow(nm, 140.0) * 0.05) * (1.0 - uDay);
  if (uLampsOn > 0.01 && vDist < 2600.0) {
    for (int i = 0; i < ${MAX_LAMPS}; i++) {
      vec3 L = normalize(uLamps[i].xyz - vW);
      float s = max(dot(R, L), 0.0);
      col += uLampCol[i] * uLamps[i].w * uLampsOn * (pow(s, 2200.0) * 7.0 + pow(s, 240.0) * 0.16 + pow(s, 14.0) * 0.005);
    }
  }
  {
    vec3 L = normalize(uFlare.xyz - vW);
    float s = max(dot(R, L), 0.0);
    col += vec3(1.0, 0.42, 0.1) * uFlare.w * (pow(s, 700.0) * 26.0 + pow(s, 70.0) * 0.9 + pow(s, 7.0) * 0.06);
  }
  float foam = 0.0;
  vec2 wd = uWaves[0].xy;
  for (int i = 0; i < ${MAX_LEGS}; i++) {
    vec4 l = uLegs[i];
    if (l.w <= 0.0) continue;
    vec2 d = vW.xz - l.xy;
    float along = dot(d, wd);
    float across = dot(d, vec2(-wd.y, wd.x));
    float r = length(vec2(across, along * (along > 0.0 ? 0.4 : 1.1))) - l.z;
    foam = max(foam, exp(-max(r, 0.0) * (0.9 / (0.3 + l.z * 0.25))) * l.w);
  }
  float fn = ogFbm(vW.xz * 0.55 + vec2(uTime * 0.22, -uTime * 0.09));
  float fn2 = ogNoise(vW.xz * 2.6 - uTime * 0.35);
  foam *= smoothstep(0.32, 0.78, fn * 0.75 + fn2 * 0.45 + foam * 0.35);
  foam = max(foam, smoothstep(0.62, 0.92, vW.y + (fn - 0.5) * 0.7) * 0.32 * smoothstep(700.0, 80.0, dist));
  float nearDeck = exp(-length(vW.xz - vec2(20.0, 0.0)) / 90.0);
  vec3 foamCol = mix(vec3(0.03, 0.035, 0.045) + vec3(0.32, 0.16, 0.06) * nearDeck * uLampsOn, vec3(0.92, 0.88, 0.82) * (0.55 + 0.45 * max(N.y, 0.0)), uDay);
  col = mix(col, foamCol, clamp(foam, 0.0, 1.0) * 0.88);
  col *= 1.0 - 0.72 * uXray;
  col = ogFogged(col, vW);
  gl_FragColor = vec4(col, uOpacity);
}`;

export function seaMaterial(ripples) {
  return new THREE.ShaderMaterial({
    vertexShader: SEA_VERT,
    fragmentShader: SEA_FRAG,
    uniforms: {
      ...ENV,
      uCenter: { value: new THREE.Vector2() },
      uWaves: { value: WAVES },
      uChop: { value: CHOP },
      uRipples: { value: ripples },
      uSunCol: { value: new THREE.Color(1.0, 0.7, 0.45) },
      uMoonCol: { value: new THREE.Color(0.75, 0.82, 1.0) },
      uLegs: { value: Array.from({ length: MAX_LEGS }, () => new THREE.Vector4(0, 0, 0, 0)) },
      uLamps: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4(0, -1000, 0, 0)) },
      uLampCol: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Color(1, 0.6, 0.3)) },
      uLampsOn: { value: 0.3 },
      uBoxMin: { value: Array.from({ length: MAX_BOX }, () => new THREE.Vector3(0, -999, 0)) },
      uBoxMax: { value: Array.from({ length: MAX_BOX }, () => new THREE.Vector3(0, -998, 0)) },
      uBoxCol: { value: new THREE.Color(0.03, 0.03, 0.03) },
      uFlare: { value: new THREE.Vector4(0, 0, 0, 0) },
      uOpacity: { value: 1 },
    },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
  });
}

/** The sea's grid: rings round the camera, dense under it and stretching to the horizon (about 9.5 km). */
export function seaGeometry(rings = 150, segs = 192, rMax = 9500) {
  const pos = [0, 0, 0];
  const idx = [];
  for (let j = 1; j <= rings; j++) {
    const r = 0.9 * j + rMax * Math.pow(j / rings, 3.2);
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pos.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    }
  }
  for (let i = 0; i < segs; i++) idx.push(0, 1 + ((i + 1) % segs), 1 + i);
  for (let j = 1; j < rings; j++) {
    const a0 = 1 + (j - 1) * segs;
    const a1 = 1 + j * segs;
    for (let i = 0; i < segs; i++) {
      const i1 = (i + 1) % segs;
      idx.push(a0 + i, a0 + i1, a1 + i, a0 + i1, a1 + i1, a1 + i);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), rMax * 2);
  return g;
}
