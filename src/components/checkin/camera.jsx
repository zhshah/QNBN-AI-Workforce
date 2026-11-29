import { useEffect, useRef, useState } from "react";
import { CameraOff, RotateCcw, SwitchCamera, Video } from "lucide-react";

// The kiosk's camera for self check-in. Cameras are tried in turn (for a passport the rear one, then the front one, then
// whichever the browser picks; for a face the front one first), so a laptop webcam never fails a constraint it cannot
// meet; a camera the visitor picks is remembered; a black or frozen picture is noticed; every failure is explained in
// words people can act on; and the camera is released as soon as it is not needed.

const ORDER = { environment: ["environment", "user", null], user: ["user", null] };
const RESOLUTION = { environment: { width: { ideal: 1920 }, height: { ideal: 1080 } }, user: { width: { ideal: 1280 }, height: { ideal: 720 } } };
const REFUSED = new Set(["NotAllowedError", "SecurityError", "PermissionDeniedError"]);
const BUSY = new Set(["NotReadableError", "TrackStartError", "AbortError"]);

const recall = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const remember = (key, value) => {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {}
};
const stop = (stream) => stream?.getTracks().forEach((track) => track.stop());

function policyAllowsCamera() {
  const policy = document.permissionsPolicy ?? document.featurePolicy;
  try {
    return policy?.allowsFeature ? policy.allowsFeature("camera") : true;
  } catch {
    return true;
  }
}

/** Why there is no picture, in words the visitor (or the presenter) can act on. */
export function cameraProblem(error) {
  const name = error?.name ?? "";
  if (!window.isSecureContext) return { kind: "insecure", text: "The camera only works on a secure (https) page or on this computer's own address." };
  if (!navigator.mediaDevices?.getUserMedia) return { kind: "unsupported", text: "This browser cannot use a camera here: open the page in Microsoft Edge or Chrome." };
  if (name === "policy") return { kind: "policy", text: "This page's security settings do not allow the camera." };
  if (REFUSED.has(name)) {
    if (window.top !== window.self) return { kind: "embedded", text: "This page is shown inside another app that does not share its camera: open it in Microsoft Edge or Chrome." };
    if (/system/i.test(error.message)) return { kind: "system", text: "Windows is blocking the camera: Settings › Privacy & security › Camera, turn on camera access for desktop apps (Microsoft Edge), then press Retry." };
    return { kind: "blocked", text: "Camera access is blocked for this site: select the camera icon at the right of the address bar, choose Allow, then press Retry." };
  }
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError") return { kind: "missing", text: "No camera was found on this device." };
  if (BUSY.has(name)) return { kind: "busy", text: "The camera is busy or switched off: close other apps that use it (Teams, Camera), check its privacy shutter or camera key, then press Retry." };
  if (name === "ended") return { kind: "ended", text: "The camera stopped (unplugged or switched off): press Retry." };
  return { kind: "unknown", text: `The camera could not start${name ? ` (${name})` : ""}: press Retry, or pick another camera.` };
}

/** The first camera that starts: the one picked before, then by facing mode, then any. A refusal stops at once. */
async function openCamera(deviceId, facing) {
  const tries = [deviceId && { deviceId: { exact: deviceId } }, ...ORDER[facing].map((mode) => (mode ? { facingMode: { exact: mode } } : true))].filter(Boolean);
  let failure = null;
  for (const video of tries) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video, audio: false });
    } catch (error) {
      if (REFUSED.has(error.name)) throw error;
      // "Busy" says more than "no camera faces that way".
      if (!BUSY.has(failure?.name)) failure = error;
    }
  }
  throw failure;
}

/** Watches the picture: "dark" (lens covered, privacy shutter, a camera that sends black), "frozen" (no new frames). */
function usePictureWatch(videoRef, on) {
  const [picture, setPicture] = useState(null);
  useEffect(() => {
    setPicture(null);
    const video = videoRef.current;
    if (!on || !video) return undefined;
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 18;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let frames = 0;
    let dark = 0;
    let idle = 0;
    let handle = null;
    const count = () => {
      frames += 1;
      handle = video.requestVideoFrameCallback(count);
    };
    if (video.requestVideoFrameCallback) handle = video.requestVideoFrameCallback(count);
    const timer = setInterval(() => {
      if (video.readyState < 2) idle += 1;
      else {
        ctx.drawImage(video, 0, 0, 32, 18);
        const px = ctx.getImageData(0, 0, 32, 18).data;
        let black = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 < 18) black += 1;
        dark = black / (px.length / 4) > 0.86 ? dark + 1 : 0;
        idle = handle != null && frames === 0 ? idle + 1 : 0;
        frames = 0;
      }
      const next = dark >= 5 ? "dark" : idle >= 6 ? "frozen" : null;
      setPicture((now) => (now === next ? now : next));
    }, 500);
    return () => {
      clearInterval(timer);
      if (handle != null) video.cancelVideoFrameCallback?.(handle);
    };
  }, [videoRef, on]);
  return picture;
}

/**
 * The camera on `videoRef` while `active`. Returns { status: off|starting|on|error, problem, label, size, deviceId,
 * devices, picture: null|dark|frozen, waiting (the permission prompt is probably open), retry(), choose(id), next() }.
 */
export function useCamera(videoRef, { active, facing = "user", memory = "kiosk-camera" }) {
  const [state, setState] = useState({ status: "off" });
  const [devices, setDevices] = useState([]);
  const [attempt, setAttempt] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const streamRef = useRef(null);

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    let again = null;
    const list = () =>
      navigator.mediaDevices
        ?.enumerateDevices?.()
        .then((all) => !cancelled && setDevices(all.filter((d) => d.kind === "videoinput").map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` }))))
        .catch(() => {});
    const fail = (error) => {
      setState({ status: "error", problem: cameraProblem(error) });
      list();
    };
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      fail(null);
      return undefined;
    }
    if (!policyAllowsCamera()) {
      fail({ name: "policy" });
      return undefined;
    }
    setState({ status: "starting" });
    setWaiting(false);
    const slow = setTimeout(() => !cancelled && setWaiting(true), 4000);
    const picked = recall(memory);
    openCamera(picked, facing).then(
      async (stream) => {
        clearTimeout(slow);
        if (cancelled) return stop(stream);
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        await track.applyConstraints(RESOLUTION[facing]).catch(() => {});
        if (cancelled) return undefined;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          video.play().catch(() => {});
        }
        const s = track.getSettings();
        // The camera picked before is gone (unplugged, or another computer): the browser's choice stands.
        if (picked && s.deviceId && s.deviceId !== picked) remember(memory, null);
        setState({ status: "on", label: track.label || "Camera", deviceId: s.deviceId ?? null, size: s.width && s.height ? `${s.width}×${s.height}` : null });
        track.addEventListener("ended", () => !cancelled && fail({ name: "ended" }));
        list();
        return undefined;
      },
      (error) => {
        clearTimeout(slow);
        if (cancelled) return;
        // Windows can still be releasing the camera the page just closed: one more try before saying it is busy.
        if (BUSY.has(error?.name) && attempt === 0) {
          again = setTimeout(() => !cancelled && setAttempt(1), 900);
          return;
        }
        fail(error);
      },
    );
    navigator.mediaDevices.addEventListener?.("devicechange", list);
    return () => {
      cancelled = true;
      clearTimeout(slow);
      clearTimeout(again);
      navigator.mediaDevices.removeEventListener?.("devicechange", list);
      stop(streamRef.current);
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    };
  }, [active, facing, memory, attempt, videoRef]);

  const picture = usePictureWatch(videoRef, active && state.status === "on" ? state.deviceId ?? "on" : null);
  const choose = (id) => {
    remember(memory, id);
    setAttempt((n) => n + 1);
  };
  const usable = devices.filter((d) => d.id);
  const after = usable[(usable.findIndex((d) => d.id === state.deviceId) + 1) % usable.length];
  return {
    ...(active ? state : { status: "off" }),
    devices,
    picture: active && state.status === "on" ? picture : null,
    waiting: active && state.status === "starting" && waiting,
    retry: () => setAttempt((n) => n + 1),
    choose,
    next: usable.length > 1 && after ? () => choose(after.id) : null,
  };
}

/** The camera list (when there is more than one), so the visitor can switch. */
export function CameraPicker({ camera, className = "" }) {
  if (camera.devices.length < 2) return null;
  return (
    <label className={`cam-pick ${className}`}>
      <SwitchCamera size={14} aria-hidden="true" />
      <select value={camera.deviceId ?? ""} onChange={(e) => camera.choose(e.target.value)} aria-label="Camera">
        {!camera.deviceId && <option value="">Choose a camera</option>}
        {camera.devices.map((d) => (
          <option key={d.id || d.label} value={d.id}>
            {d.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** What the camera is doing when there is no usable picture: starting, waiting for permission, black, frozen or failed. */
export function CameraNotice({ camera, idleText }) {
  if (camera.status === "on" && !camera.picture) return null;
  const text =
    camera.status === "starting"
      ? camera.waiting
        ? "Waiting for the camera: if the browser asks, choose Allow."
        : "Starting the camera…"
      : camera.status === "on"
        ? camera.picture === "dark"
          ? "The camera sends a black picture: open its privacy shutter (or press the camera key), or pick another camera."
          : "The camera stopped sending pictures: press Retry, or pick another camera."
        : camera.status === "error"
          ? camera.problem.text
          : idleText;
  const trouble = camera.status === "error" || camera.picture;
  return (
    <div className={`cam-notice${trouble ? " is-trouble" : ""}`} role={trouble ? "alert" : "status"}>
      {trouble ? <CameraOff size={22} aria-hidden="true" /> : <Video size={22} aria-hidden="true" />}
      <span>{text}</span>
      {trouble && (
        <span className="cam-notice-actions">
          <button type="button" onClick={camera.retry}>
            <RotateCcw size={14} aria-hidden="true" /> Retry
          </button>
          {camera.next && (
            <button type="button" onClick={camera.next}>
              <SwitchCamera size={14} aria-hidden="true" /> Next camera
            </button>
          )}
        </span>
      )}
    </div>
  );
}
