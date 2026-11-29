import { PhoneCall } from "lucide-react";
import { agentOf } from "./team.js";
import Avatar, { agentLook } from "./Avatar.jsx";
import { useSecondsUntil } from "./studio/shared.js";

/** Floating prompt when an agent has a call ready: the app places it after a countdown (auto hand-off), or on request. */
export default function AutoCall({ candidate, team, auto, dueAt, mode, onStart, onDismiss }) {
  const left = useSecondsUntil(auto ? dueAt : null);
  const agent = agentOf(team, candidate.call.agent);
  // "Ask a person" (Access management): the agent waits; whoever places the call gives the go-ahead.
  const waiting = candidate.call.access === "pending";
  return (
    <div className={`autocall tone-${agent?.tone ?? "blue"}`} role="status">
      <span className="autocall-avatar">{agent ? <Avatar look={agentLook(agent)} /> : <PhoneCall size={20} aria-hidden="true" />}</span>
      <div className="autocall-text">
        <strong>
          {agent?.name} {waiting ? "asks a person's go-ahead to call" : "is ready to call"} {candidate.call.contactName}
        </strong>
        <span>
          {candidate.workflow.title}
          {candidate.workflow.trigger === "watch" ? " · started by the AI watch" : candidate.workflow.trigger === "iot" ? " · predicted by AI from the sensors" : candidate.workflow.trigger === "d365" ? " · started by a Dynamics 365 booking" : ""} · {mode === "ai" ? "an AI stand-in answers" : "their real phone rings"}
        </span>
      </div>
      <button type="button" className="btn-primary" onClick={() => onStart(candidate)} data-perm="calls.place">
        <PhoneCall size={15} aria-hidden="true" /> {waiting ? "Go ahead · call" : auto ? (left > 0 ? `Calling in ${left}s` : "Calling…") : "Call now"}
      </button>
      <button type="button" className="btn-small" onClick={() => onDismiss(candidate.call.id)}>
        {auto ? "Hide" : "Later"}
      </button>
    </div>
  );
}
