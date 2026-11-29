// On-device 1:1 face verification for the lobby kiosk: face-api (TensorFlow.js) runs in this browser, WebAssembly first
// (no GPU warm-up, the same result on every computer), then WebGL, then plain JavaScript. The models and binaries are
// served by the app itself, the photos on file are compared here, and no image ever leaves the device.
import * as faceapi from "@vladmandic/face-api";
import ssdManifest from "@vladmandic/face-api/model/ssd_mobilenetv1_model-weights_manifest.json";
import ssdWeights from "@vladmandic/face-api/model/ssd_mobilenetv1_model.bin?url";
import tinyManifest from "@vladmandic/face-api/model/tiny_face_detector_model-weights_manifest.json";
import tinyWeights from "@vladmandic/face-api/model/tiny_face_detector_model.bin?url";
import landmarkManifest from "@vladmandic/face-api/model/face_landmark_68_model-weights_manifest.json";
import landmarkWeights from "@vladmandic/face-api/model/face_landmark_68_model.bin?url";
import recognitionManifest from "@vladmandic/face-api/model/face_recognition_model-weights_manifest.json";
import recognitionWeights from "@vladmandic/face-api/model/face_recognition_model.bin?url";
import wasmPlain from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url";
import wasmSimd from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url";
import wasmThreaded from "@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-threaded-simd.wasm?url";

const tf = faceapi.tf;
export const MODEL = `face-api ${faceapi.version || "1.7.15"} (SSD MobileNet v1 + ResNet-34, 128-d)`;
export const LIBRARY = { name: "face-api", version: faceapi.version || "1.7.15", tfjs: tf.version_core };
const NETS = [
  { key: "detector", label: "Tiny face detector", net: faceapi.nets.tinyFaceDetector, manifest: tinyManifest, url: tinyWeights, bytes: 193_321 },
  { key: "landmarks", label: "68-point landmark net", net: faceapi.nets.faceLandmark68Net, manifest: landmarkManifest, url: landmarkWeights, bytes: 356_840 },
  { key: "ssd", label: "SSD MobileNet v1 detector", net: faceapi.nets.ssdMobilenetv1, manifest: ssdManifest, url: ssdWeights, bytes: 5_616_957 },
  { key: "recognition", label: "ResNet-34 face descriptor", net: faceapi.nets.faceRecognitionNet, manifest: recognitionManifest, url: recognitionWeights, bytes: 6_444_032 },
];
export const MODEL_BYTES = NETS.reduce((sum, n) => sum + n.bytes, 0);
const SSD = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.5, maxResults: 5 });
const TINY = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.45 });

/** The face match as people read it: 100% at distance 0, 80% at the threshold, 0% at distance 1 (as the server says). */
export const similarity = (distance, threshold) =>
  Math.round(10 * (distance <= threshold ? 100 - (20 * distance) / threshold : Math.max(0, (80 * (1 - distance)) / (1 - threshold)))) / 10;

// ---- one engine per page: loading progress anyone can follow ----
let state = { stage: "idle", loaded: 0, total: MODEL_BYTES, backend: null, nets: [], references: [], error: null };
const listeners = new Set();
const set = (patch) => {
  state = { ...state, ...patch };
  for (const listener of listeners) listener(state);
};
export const engineState = () => state;
export function onEngine(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function download(url, onBytes) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`A face model could not be loaded (HTTP ${response.status})`);
  if (!response.body?.getReader) {
    const buffer = await response.arrayBuffer();
    onBytes(buffer.byteLength);
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    onBytes(value.length);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes.buffer;
}

async function useBackend(names) {
  for (const name of names) {
    try {
      if (await tf.setBackend(name)) {
        await tf.ready();
        return name;
      }
    } catch {
      // The next one.
    }
  }
  throw new Error("This browser cannot run the face engine");
}

const plain = (r, dx = 0, dy = 0) => ({
  score: r.detection.score,
  box: { x: r.detection.box.x + dx, y: r.detection.box.y + dy, width: r.detection.box.width, height: r.detection.box.height },
  points: r.landmarks.positions.map((p) => [p.x + dx, p.y + dy]),
  descriptor: r.descriptor ?? null,
});
const largest = (faces) => faces.reduce((best, f) => (!best || f.detection.box.area > best.detection.box.area ? f : best), null);
const finite = (descriptor) => descriptor?.length === 128 && descriptor.every(Number.isFinite);

async function enrol(references) {
  const enrolled = [];
  for (const ref of references) {
    const image = new Image();
    image.src = ref.src;
    try {
      await image.decode();
    } catch {
      continue;
    }
    const face = largest(await faceapi.detectAllFaces(image, SSD).withFaceLandmarks().withFaceDescriptors());
    if (face && finite(face.descriptor)) enrolled.push({ ...ref, ...plain(face), width: image.naturalWidth, height: image.naturalHeight });
  }
  return enrolled;
}

let ready = null;

/**
 * Loads the engine and enrols the photos on file (once per page; `face.references` = [{ id, label, src }]). Resolves to
 * { backend, references: [{ id, label, src, descriptor, box, points, width, height }] }.
 */
export function prepare(face) {
  ready ??= (async () => {
    try {
      set({ stage: "backend" });
      tf.setWasmPaths({ "tfjs-backend-wasm.wasm": wasmPlain, "tfjs-backend-wasm-simd.wasm": wasmSimd, "tfjs-backend-wasm-threaded-simd.wasm": wasmThreaded });
      let backend = await useBackend(["wasm", "webgl", "cpu"]);
      set({ stage: "models", backend });
      let loaded = 0;
      const buffers = await Promise.all(NETS.map((n) => download(n.url, (bytes) => set({ loaded: (loaded += bytes) }))));
      NETS.forEach((n, i) => {
        n.net.loadFromWeightMap(tf.io.decodeWeights(buffers[i], n.manifest.flatMap((group) => group.weights)));
        set({ nets: [...state.nets, n.label] });
      });
      set({ stage: "enrol" });
      let references = await enrol(face.references ?? []);
      // A graphics driver that gets the numbers wrong: the same photos once more without it.
      if (!references.length && backend === "webgl") {
        backend = await useBackend(["cpu"]);
        references = await enrol(face.references ?? []);
      }
      if (!references.length) throw new Error("No face was found in the photo on file");
      set({ stage: "ready", backend, references: references.map(({ id, label, src }) => ({ id, label, src })) });
      return { backend, references };
    } catch (error) {
      ready = null;
      set({ stage: "error", error: error.message });
      throw error;
    }
  })();
  return ready;
}

// A face too far away for the full picture: the middle of the picture, as if the camera zoomed in.
let zoomCanvas = null;
function zoomed(input) {
  const w = input.videoWidth ?? input.width;
  const h = input.videoHeight ?? input.height;
  if (!w || w < 900) return null;
  zoomCanvas ??= document.createElement("canvas");
  const cw = Math.round(w * 0.5);
  const ch = Math.round(h * 0.6);
  const x = Math.round((w - cw) / 2);
  const y = Math.round((h - ch) / 2);
  zoomCanvas.width = cw;
  zoomCanvas.height = ch;
  zoomCanvas.getContext("2d").drawImage(input, x, y, cw, ch, 0, 0, cw, ch);
  return { canvas: zoomCanvas, x, y };
}

async function detect(input, options, withDescriptor) {
  const run = (source) => {
    const task = faceapi.detectAllFaces(source, options).withFaceLandmarks();
    return withDescriptor ? task.withFaceDescriptors() : task;
  };
  const faces = await run(input);
  if (faces.length) return { ...plain(largest(faces)), count: faces.length };
  const zoom = zoomed(input);
  const far = zoom ? await run(zoom.canvas) : [];
  return far.length ? { ...plain(largest(far), zoom.x, zoom.y), count: far.length } : null;
}

/** The face nearest the camera with its 68 landmarks, quickly (for the live overlay); null when there is none. */
export async function locate(input) {
  return (await detect(input, TINY, false)) ?? detect(input, SSD, false);
}

/**
 * The face nearest the camera, its 128-number descriptor and its distance to each photo on file (the closest decides);
 * null when there is no face.
 */
export async function verify(input, references) {
  const face = await detect(input, SSD, true);
  if (!face || !finite(face.descriptor)) return null;
  const distances = references.map((r) => ({ id: r.id, distance: faceapi.euclideanDistance(face.descriptor, r.descriptor) }));
  const best = distances.reduce((a, b) => (b.distance < a.distance ? b : a));
  return { ...face, distance: best.distance, reference: best.id, distances };
}
