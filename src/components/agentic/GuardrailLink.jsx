import { Ban, EyeOff, Hand, Power } from "lucide-react";
import "./agentic.css";

const SAID = {
  deny: { icon: Ban, verb: "Blocked by" },
  ask: { icon: Hand, verb: "Sent to a person by" },
  redact: { icon: EyeOff, verb: "Screened by" },
};

/**
 * Whatever a guardrail stopped, held or screened (a mission's step, a plan's step, a request, a ledger entry) says which
 * one: "Blocked by <policy>", a link to that policy. `guardrail` is the server's { id, name, effect }. On the Guardrails
 * page `onOpen(id)` shows the policy; anywhere else onNavigate("guardrails", "policy:<id>") opens the page on it.
 * `children` replaces the words (next to a sentence that names the policy already).
 */
export default function GuardrailLink({ guardrail, onOpen = null, onNavigate = null, children = null }) {
  if (!guardrail?.id) return null;
  const halt = guardrail.id === "HALT";
  const said = SAID[guardrail.effect] ?? SAID.deny;
  const Icon = halt ? Power : said.icon;
  const tone = halt ? "is-ask" : `is-${SAID[guardrail.effect] ? guardrail.effect : "deny"}`;
  const words = children ?? (halt ? <>Held while <b>autonomy is paused</b></> : <>{said.verb} <b>{guardrail.name}</b></>);
  const open = onOpen ? () => onOpen(guardrail.id) : onNavigate ? () => onNavigate("guardrails", `policy:${guardrail.id}`) : null;
  if (!open) {
    return (
      <span className={`ag-gr-link ${tone}`}>
        <Icon size={12} aria-hidden="true" />
        <span>{words}</span>
      </span>
    );
  }
  return (
    <button type="button" className={`ag-gr-link ${tone}`} title={halt ? "Open Guardrails" : `${guardrail.id}: open the guardrail`} onClick={open}>
      <Icon size={12} aria-hidden="true" />
      <span>{words}</span>
    </button>
  );
}
