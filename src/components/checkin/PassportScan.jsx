import { useEffect, useRef, useState } from "react";
import { ArrowRight, BadgeCheck, CircleAlert, CircleCheck, CircleMinus, DoorOpen, FileImage, IdCard, KeyRound, LoaderCircle, Mic, ScanFace, ScanLine, ShieldCheck, X } from "lucide-react";
import { api } from "../../api.js";
import { CameraNotice, CameraPicker, useCamera } from "./camera.jsx";
import FaceCheckIn from "./FaceCheckIn.jsx";
import { drawSpecimen } from "./passport.js";

const MAX_SIDE = 2000;

/** A photo or a file as a JPEG data URL, scaled down when it is very large. */
function toJpeg(source, width, height) {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.9);
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      resolve(toJpeg(image, image.naturalWidth, image.naturalHeight));
      URL.revokeObjectURL(image.src);
    };
    image.onerror = () => reject(new Error("That file is not a photo the scanner can read"));
    image.src = URL.createObjectURL(file);
  });
}

const CHECK_ICON = { true: CircleCheck, false: CircleAlert, null: CircleMinus };

/**
 * Passport self check-in at the lobby screen: the visitor shows the photo page to the camera (or a photo of it, or one of
 * today's demo passports), Azure AI Document Intelligence reads it, the app checks it against the booking and checks
 * them in. During a conversation the avatar hears the result and welcomes them; otherwise they can start talking to it.
 * The booking with a face on file (the presenter's) can instead check in with Face ID (FaceCheckIn, verified on the device).
 */
export default function PassportScan({ config, clock, callId, onClose, onTalk }) {
  const [phase, setPhase] = useState("choose");
  const [arrivals, setArrivals] = useState([]);
  const [face, setFace] = useState(null);
  const [faceOpen, setFaceOpen] = useState(false);
  const [image, setImage] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const videoRef = useRef(null);
  const openedAt = useRef(Date.now());
  const fileRef = useRef(null);
  const camera = useCamera(videoRef, { active: phase === "choose" && !faceOpen, facing: "environment", memory: "kiosk-camera-passport" });
  const cameraReady = camera.status === "on" && !camera.picture;

  const load = () =>
    api.checkinArrivals().then(
      (r) => {
        setArrivals(r.arrivals);
        setFace(r.face ?? null);
      },
      () => setArrivals([]),
    );

  useEffect(() => {
    load();
  }, []);

  // The face engine warms up while the scanner is open (it is only loaded where a face is on file).
  useEffect(() => {
    if (!face?.references?.length) return;
    import("./faceEngine.js").then((m) => m.prepare(face)).catch(() => {});
  }, [face]);

  useEffect(() => {
    if (phase !== "scanning") return undefined;
    const started = Date.now();
    const timer = setInterval(() => setElapsed((Date.now() - started) / 1000), 100);
    return () => clearInterval(timer);
  }, [phase]);

  const scan = async (dataUrl) => {
    setImage(dataUrl);
    setError(null);
    setPhase("scanning");
    try {
      const r = await api.checkinScan({ image: dataUrl, callId: callId ?? undefined, flowSec: (Date.now() - openedAt.current) / 1000 });
      setResult(r);
      setPhase("result");
    } catch (err) {
      setError(err.message);
      setPhase("choose");
    }
  };

  const capture = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    scan(toJpeg(video, video.videoWidth, video.videoHeight));
  };

  const demo = (arrival) => scan(drawSpecimen(document.createElement("canvas"), arrival.specimen));

  const upload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      scan(await readFile(file));
    } catch (err) {
      setError(err.message);
    }
  };

  const again = () => {
    setResult(null);
    setImage(null);
    openedAt.current = Date.now();
    setPhase("choose");
  };

  if (faceOpen && face)
    return (
      <FaceCheckIn
        config={config}
        clock={clock}
        face={face}
        callId={callId}
        onBack={() => {
          setFaceOpen(false);
          load();
        }}
        onClose={onClose}
        onTalk={onTalk}
      />
    );

  return (
    <div className="checkin" role="dialog" aria-label="Passport self check-in">
      <div className="checkin-card">
        <header className="checkin-head">
          <span className="checkin-kicker">
            <IdCard size={15} aria-hidden="true" /> Self check-in
          </span>
          <h2>{phase === "result" ? (result.ok ? "You're checked in" : result.outcome === "already_checked_in" ? "You're already checked in" : "Please see the front desk") : "Scan your passport"}</h2>
          {face && phase === "choose" && (
            <button type="button" className="checkin-face" onClick={() => setFaceOpen(true)} data-perm="calls.place">
              <ScanFace size={22} aria-hidden="true" />
              <span>
                <b>Check in with my face</b>
                <small>Face ID · {face.holder}</small>
              </span>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          )}
          <button type="button" className="checkin-close" onClick={onClose} aria-label="Close the passport scanner">
            <X size={18} />
          </button>
        </header>

        {phase === "choose" && (
          <div className="checkin-choose">
            <div className="checkin-frame">
              <video ref={videoRef} muted playsInline className={camera.status === "on" ? "" : "is-hidden"} />
              <CameraNotice camera={camera} idleText="" />
              {cameraReady && (
                <>
                  <span className="checkin-guide" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="checkin-tip">Hold the photo page flat inside the frame, the two coded lines at the bottom</span>
                </>
              )}
              {camera.status === "on" && (
                <span className="checkin-cam" title={camera.label}>
                  {camera.label}
                  {camera.size ? ` · ${camera.size}` : ""}
                </span>
              )}
              <CameraPicker camera={camera} className="checkin-cam-pick" />
            </div>
            <div className="checkin-actions">
              <button type="button" className="btn-hero" onClick={capture} disabled={!cameraReady}>
                <ScanLine size={19} aria-hidden="true" /> Scan the passport
              </button>
              <button type="button" className="btn-secondary-dark" onClick={() => fileRef.current?.click()}>
                <FileImage size={16} aria-hidden="true" /> Use a photo
              </button>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png" hidden onChange={upload} />
            </div>
            {error && (
              <p className="checkin-error" role="alert">
                <CircleAlert size={15} aria-hidden="true" /> {error}
              </p>
            )}
            <div className="checkin-demo">
              <small>Demo passports for today's arrivals · ICAO specimens (Utopia), no real documents</small>
              <div className="checkin-demo-list">
                {arrivals.length === 0 && <span className="checkin-empty">No one else is arriving today</span>}
                {arrivals.map((a) => (
                  <button key={a.guestId} type="button" onClick={() => demo(a)}>
                    <IdCard size={15} aria-hidden="true" />
                    <span>
                      <b>{a.name}</b>
                      <small>
                        {a.roomType} · {a.tier}
                      </small>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {phase === "scanning" && (
          <div className="checkin-scanning">
            <div className="checkin-preview">
              <img src={image} alt="The passport photo page being read" />
              <i className="checkin-sweep" aria-hidden="true" />
            </div>
            <p className="checkin-status" role="status">
              <LoaderCircle size={16} className="spin" aria-hidden="true" /> Reading the passport's photo page… {elapsed.toFixed(1)} s
            </p>
          </div>
        )}

        {phase === "result" && result && (
          <div className="checkin-result">
            {result.ok || result.outcome === "already_checked_in" ? (
              <div className="checkin-welcome">
                <BadgeCheck size={34} aria-hidden="true" />
                <div>
                  <small>Welcome to {config.hotelName}</small>
                  <b>{result.guest.name}</b>
                  <span className="checkin-room">
                    <DoorOpen size={16} aria-hidden="true" /> Room {result.room.number} · floor {result.room.floor} · {result.room.type}
                  </span>
                  <span className="checkin-key">
                    <KeyRound size={14} aria-hidden="true" /> Your digital key is in the {config.hotelBrand ?? "hotel"} app
                  </span>
                </div>
              </div>
            ) : (
              <div className="checkin-referred">
                <CircleAlert size={30} aria-hidden="true" />
                <div>
                  <b>A colleague will finish your check-in</b>
                  <span>{result.reason}. The front desk is a few steps away.</span>
                </div>
              </div>
            )}
            <ul className="checkin-checks">
              {result.checks.map((c) => {
                const Icon = CHECK_ICON[String(c.ok)];
                return (
                  <li key={c.key} className={c.ok === true ? "is-ok" : c.ok === false ? "is-bad" : "is-skip"}>
                    <Icon size={16} aria-hidden="true" />
                    <span>
                      <b>{c.label}</b>
                      {c.detail && <small>{c.detail}</small>}
                    </span>
                  </li>
                );
              })}
            </ul>
            {result.document && (
              <p className="checkin-doc">
                <ShieldCheck size={14} aria-hidden="true" /> {result.document.type} · {result.document.issuingCountryName ?? "issuer not read"}
                {result.document.number ? ` · No. ${result.document.number}` : ""}
                {result.document.expires ? ` · valid to ${result.document.expires}` : ""}
              </p>
            )}
            <p className="checkin-foot">
              Read in {result.seconds} s · the image is not stored
              {config.fabric?.enabled ? " · recorded in Microsoft Fabric" : ""}
            </p>
            <div className="checkin-actions">
              {!callId && result.guest && (result.ok || result.outcome === "already_checked_in") && (
                <button type="button" className="btn-hero" onClick={() => onTalk(result.guest.id, result.id)}>
                  <Mic size={18} aria-hidden="true" /> Talk to {config.agentName}
                </button>
              )}
              <button type="button" className={result.ok ? "btn-secondary-dark" : "btn-hero"} onClick={result.ok ? onClose : again}>
                {result.ok ? "Done" : "Scan again"}
              </button>
              {!result.ok && (
                <button type="button" className="btn-secondary-dark" onClick={onClose}>
                  Close
                </button>
              )}
              {!result.ok && result.outcome !== "already_checked_in" && face && (
                <button type="button" className="btn-secondary-dark" onClick={() => setFaceOpen(true)} data-perm="calls.place">
                  <ScanFace size={16} aria-hidden="true" /> Check in with my face
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
