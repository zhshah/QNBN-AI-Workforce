import { missionApproval, teamsApproval, useTeams } from "./teamsStore.js";
import TeamsMark from "./TeamsMark.jsx";
import "./teams.css";

const DONE = { approved: "Approved", rejected: "Rejected", expired: "Closed", cancelled: "Cancelled" };
const VIA = { teams: "in Microsoft Teams", app: "in the app", phone: "on the phone", email: "by email", policy: "by policy" };
const TONE = { approved: "ok", rejected: "bad" };

// One approver by name; more as a count (their names are in the tooltip).
const who = (names) => (names.length === 1 ? names[0] : `${names.length} approvers`);

/**
 * What Microsoft Teams did with an approval, on the item itself: the card went to these approvers, or this person
 * decided it in Teams (and when). `refKey` is "mission:WF-…", "request:AR-…" or "decision:AD-…"; `missionId` takes the
 * mission's latest one. Nothing shows when Teams had no part in it.
 */
export default function TeamsBadge({ refKey, missionId, className = "" }) {
  const { view } = useTeams();
  const a = refKey ? teamsApproval(view, refKey) : missionId ? missionApproval(view, missionId) : null;
  if (!a) return null;
  const names = a.sentTo.map((s) => s.name);
  const decided = a.decided ?? {};
  let text;
  let title;
  let tone = "info";
  if (a.status === "pending") {
    if (!names.length) return null;
    text = `Sent to Teams · ${who(names)}`;
    title = `Approval card sent in Microsoft Teams${a.sentTo[0]?.clock ? ` at ${a.sentTo[0].clock}` : ""} to ${names.join(", ")}. Decide there or here: every copy updates.`;
  } else if (decided.via === "teams") {
    text = `${DONE[a.status] ?? "Decided"} in Teams${decided.by ? ` by ${decided.by}` : ""}${decided.clock ? ` · ${decided.clock}` : ""}`;
    title = `${text}${decided.comment ? `: “${decided.comment}”` : ""}. The cards of ${names.join(", ") || "the other approvers"} were updated.`;
    tone = TONE[a.status] ?? "muted";
  } else if (names.length) {
    text = `Teams cards updated · ${(DONE[a.status] ?? "closed").toLowerCase()}${decided.via ? ` ${VIA[decided.via] ?? ""}` : ""}`;
    title = `${DONE[a.status] ?? "Closed"}${decided.by ? ` by ${decided.by}` : ""}${decided.via ? ` ${VIA[decided.via] ?? ""}` : ""}: the cards sent to ${names.join(", ")} in Microsoft Teams show it.`;
    tone = "muted";
  } else return null;
  return (
    <span className={`tms-badge is-${tone}${className ? ` ${className}` : ""}`} title={title}>
      <TeamsMark size={13} />
      <span>{text}</span>
    </span>
  );
}
