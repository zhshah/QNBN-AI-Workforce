import { Bot, CircleUserRound, Hash, MessageSquareQuote, Smile, Target } from "lucide-react";

/**
 * What the guest in a scenario wants, as a cue card: the presenter's part when they play the guest (on their phone or
 * at the avatar), or the story for the audience while an AI voice plays it.
 */
export default function ScenarioScript({ cue, className = "" }) {
  if (cue.playedBy === "ai") {
    return (
      <div className={`scn-script is-ai ${className}`}>
        <div className="scn-script-kicker">
          <Bot size={14} aria-hidden="true" /> Scenario · an AI voice plays the guest
        </div>
        <strong className="scn-script-title">{cue.title}</strong>
        <p>{cue.summary}</p>
      </div>
    );
  }
  return (
    <div className={`scn-script ${className}`}>
      <div className="scn-script-kicker">
        <CircleUserRound size={14} aria-hidden="true" /> Your part{cue.guestName ? `: ${cue.guestName}` : ""}
      </div>
      <strong className="scn-script-title">{cue.title}</strong>
      <dl>
        <div>
          <dt>
            <Target size={13} aria-hidden="true" /> Your goal
          </dt>
          <dd>{cue.ask}</dd>
        </div>
        {cue.details && (
          <div>
            <dt>
              <MessageSquareQuote size={13} aria-hidden="true" /> If asked
            </dt>
            <dd>{cue.details}</dd>
          </div>
        )}
        {cue.mood && (
          <div>
            <dt>
              <Smile size={13} aria-hidden="true" /> Mood
            </dt>
            <dd>{cue.mood}</dd>
          </div>
        )}
        {cue.booking && (
          <div>
            <dt>
              <Hash size={13} aria-hidden="true" /> Booking
            </dt>
            <dd>
              {cue.booking.confirmation}
              {cue.booking.room ? ` · room ${cue.booking.room}` : ""}
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}
