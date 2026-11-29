import { useState } from "react";
import { FileText, Headphones, Play, X } from "lucide-react";
import { duration } from "../../format.js";
import WaveformPlayer from "../conversations/WaveformPlayer.jsx";

const length = (seconds) => (seconds == null ? null : duration(Math.round(seconds)));

/** A conversation of the app as a call the CRM can play (the same shape the server adds to Dynamics 365 phone calls). */
export const callOfConversation = (c) =>
  c
    ? {
        conversationId: c.id,
        agent: c.agentName ?? null,
        counterpart: c.counterpart ?? c.guestName ?? null,
        durationSec: c.recording?.durationSec ?? c.durationSec ?? null,
        transcript: Array.isArray(c.transcript) && c.transcript.length > 0,
        recording: c.recording?.url ? { url: c.recording.url, mimeType: c.recording.mimeType ?? null, durationSec: c.recording.durationSec ?? null, channels: c.recording.channels ?? null } : null,
      }
    : null;

/** Whether a call has something to play here (its recording) or open (its transcript). */
export const playable = (call, canOpen) => Boolean(call && (call.recording || (call.transcript && canOpen)));

/** Who is on the recording's right channel ("stereo: left = AI agent, right = …"). */
function rightOf(call) {
  const named = /right = ([^·]+)/.exec(call.recording?.channels ?? "")?.[1]?.trim();
  return (named && !/^(guest|caller)$/i.test(named) ? named : call.counterpart) || "Guest";
}

/** Plays (or closes) a call's recording; with no recording, the transcript link when there is one. */
export function RecordingButton({ call, open, onToggle, onOpenConversation }) {
  if (!call) return null;
  if (!call.recording) {
    return call.transcript && onOpenConversation ? (
      <button type="button" className="crm-rec-link" onClick={() => onOpenConversation(call.conversationId)} title="The call's transcript and AI summary (no audio recording for this call)">
        <FileText size={13} aria-hidden="true" /> Transcript
      </button>
    ) : null;
  }
  return (
    <button type="button" className={`crm-rec-btn${open ? " is-open" : ""}`} onClick={onToggle} aria-expanded={open} title={open ? "Close the player" : "Play the call's recording here"}>
      {open ? <X size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
      {open ? "Close" : `Play recording${call.durationSec != null ? ` · ${length(call.durationSec)}` : ""}`}
    </button>
  );
}

/** The inline stereo player (it starts at once), what each channel is, and the way to the transcript. */
export function RecordingPanel({ call, onOpenConversation }) {
  const right = rightOf(call);
  return (
    <div className="crm-rec" role="region" aria-label="Call recording">
      <WaveformPlayer recording={call.recording} autoPlay rightLabel={right} />
      <p className="crm-rec-note">
        <Headphones size={13} aria-hidden="true" />
        <span>
          Stereo recording{call.durationSec != null ? `, ${length(call.durationSec)}` : ""}: left = AI agent{call.agent ? ` (${call.agent})` : ""}, right = {right}.
        </span>
        {call.transcript && onOpenConversation && (
          <button type="button" className="crm-rec-link" onClick={() => onOpenConversation(call.conversationId)}>
            <FileText size={13} aria-hidden="true" /> Transcript and AI summary
          </button>
        )}
      </p>
    </div>
  );
}

/** A call's recording under the call in a list: the button, and the player once opened. */
export default function CallRecording({ call, onOpenConversation }) {
  const [open, setOpen] = useState(false);
  if (!playable(call, Boolean(onOpenConversation))) return null;
  return (
    <div className="crm-call">
      <RecordingButton call={call} open={open} onToggle={() => setOpen((v) => !v)} onOpenConversation={onOpenConversation} />
      {open && call.recording && <RecordingPanel call={call} onOpenConversation={onOpenConversation} />}
    </div>
  );
}
