// Who a library story is about when it is not a hotel guest: a client's representative, or the employee who asks.
import Avatar, { personLook } from "../Avatar.jsx";

export default function SubjectChip({ subject }) {
  if (!subject) return null;
  const line = [subject.role, subject.organisation].filter(Boolean).join(" · ");
  return (
    <span className="scn-guest" title={`${subject.name}${line ? ` · ${line}` : ""}`}>
      <Avatar look={personLook(subject.name)} />
      <span>
        <strong>{subject.name}</strong>
        <small>{line}</small>
      </span>
    </span>
  );
}