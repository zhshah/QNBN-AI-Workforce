// An AI agent as a chip: its face, its name and its role, from a key, an edition specialist's ref or a card.
import { Face, resolveAgent, roleOf } from "./workforceKit.jsx";
import "./workforce.css";

/**
 * <AgentChip agent="frontoffice" /> · <AgentChip agent="ziad" size="lg" /> · <AgentChip agent={{ key, name, title }} />.
 * `live` lights the ring (the agent is at work); `onClick` makes it a button; `showRole` false keeps the name only.
 */
export function AgentChip({ agent, size = "md", showRole = true, live = false, onClick = null, note = null }) {
  const a = resolveAgent(agent);
  if (!a) return null;
  const body = (
    <>
      <Face agent={a} size={size === "lg" ? "md" : "sm"} live={live} />
      <span className="wkf-chip-text">
        <b>{a.name}</b>
        {showRole ? <small>{note ?? roleOf(a)}</small> : null}
      </span>
    </>
  );
  if (onClick)
    return (
      <button type="button" className={`wkf-chip is-agent is-${size}`} onClick={onClick} aria-label={`${a.name}, ${roleOf(a)}`} data-raw>
        {body}
      </button>
    );
  return (
    <span className={`wkf-chip is-agent is-${size}`} data-raw>
      {body}
    </span>
  );
}

export default AgentChip;
