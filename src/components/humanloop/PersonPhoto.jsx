// A colleague's Microsoft Entra ID photo over their initials (Human in the loop › Escalation rules): the initials first,
// the photo once it has loaded, the initials still when there is none. Asked for only when the person has an Entra
// object ID (never a contact's); decorative, as their name is always next to it.
import { useState } from "react";
import { personLook } from "../Avatar.jsx";
import { photoOf } from "./ruleWords.js";
import "./humanloop.css";

export default function PersonPhoto({ person, size = 38 }) {
  const src = photoOf(person?.ref);
  const [seen, setSeen] = useState({ src: null, ok: false });
  const look = personLook(person?.name ?? "");
  const settled = seen.src === src;
  return (
    <span className="hl-photo" style={{ "--hl-photo": `${size}px`, "--hl-photo-bg": look.color }} aria-hidden="true">
      {look.initials}
      {src && !(settled && !seen.ok) && <img src={src} alt="" loading="lazy" decoding="async" draggable="false" className={settled && seen.ok ? "is-loaded" : undefined} onLoad={() => setSeen({ src, ok: true })} onError={() => setSeen({ src, ok: false })} />}
    </span>
  );
}
