import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { api } from "../api.js";
import Avatar from "./Avatar.jsx";
import "./faceGallery.css";

let cached = null;

/**
 * The gallery of faces any agent can be given (AI-generated studio portraits, none of them a real person): a picture for
 * a new Agent Studio agent, or another one for an existing agent. `used` maps a picture to the agent that already shows it.
 */
export default function FaceGallery({ current = "", used = new Map(), onPick, onClose }) {
  const [faces, setFaces] = useState(cached);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (cached) return undefined;
    let alive = true;
    api.agentGallery().then(
      (r) => {
        cached = r.faces ?? [];
        if (alive) setFaces(cached);
      },
      (e) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    const key = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  // On the page itself: a styled parent (a blurred panel, a transform) can't clip or shift the dialog.
  return createPortal(
    <div className="fg-backdrop" role="presentation" onClick={onClose}>
      <div className="fg-panel" role="dialog" aria-modal="true" aria-label="Choose a picture" onClick={(e) => e.stopPropagation()}>
        <header>
          <div>
            <b>Choose a picture</b>
            <small>Studio portraits generated with AI for agents: none of them is a real person.</small>
          </div>
          <button type="button" className="fg-close" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        {error && <p className="fg-note">{error}</p>}
        {!faces && !error && <p className="fg-note">Loading the gallery…</p>}
        {faces && (
          <div className="fg-grid">
            {faces.map((f) => {
              const taken = used.get(f.url);
              return (
                <button key={f.url} type="button" className={`fg-face${current === f.url ? " is-current" : ""}${taken ? " is-taken" : ""}`} onClick={() => onPick(f.url)} title={taken ? `Already ${taken}'s picture` : "Use this picture"}>
                  <Avatar look={{ src: f.url }} />
                  {current === f.url && (
                    <i className="fg-check" aria-hidden="true">
                      <Check size={12} strokeWidth={3} />
                    </i>
                  )}
                  {taken && current !== f.url && <small>{taken}</small>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
