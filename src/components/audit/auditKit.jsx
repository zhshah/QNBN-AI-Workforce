import { useEffect, useRef, useState } from "react";
import { Ban, Bot, BrainCircuit, BriefcaseBusiness, Check, CheckCheck, CircleCheck, CircleX, Copy, FileDown, Globe, Handshake, Info, KeyRound, LogIn, MessagesSquare, MousePointerClick, Plug, ScrollText, Server, Settings2, ShieldAlert, Siren, TriangleAlert, UserX } from "lucide-react";
import { personLook } from "../Avatar.jsx";
import { copyText, photoOf } from "./auditApi.js";

/**
 * Audit & logs: the words, marks and small parts its views share (styles in audit.css, prefix aud-).
 */

/** Each category's icon and its short name for chips (the catalog has the full name and the description). */
export const CATEGORY_LOOK = {
  signin: { icon: LogIn, short: "Sign-in" },
  security: { icon: ShieldAlert, short: "Security" },
  access: { icon: KeyRound, short: "Access" },
  admin: { icon: Settings2, short: "Administration" },
  activity: { icon: MousePointerClick, short: "Activity" },
  agent: { icon: Bot, short: "AI agent" },
  approval: { icon: CheckCheck, short: "Approval" },
  case: { icon: BriefcaseBusiness, short: "Case" },
  ai: { icon: BrainCircuit, short: "AI model" },
  communication: { icon: MessagesSquare, short: "Communication" },
  integration: { icon: Plug, short: "Integration" },
  noc: { icon: Siren, short: "NOC" },
  data: { icon: FileDown, short: "Data" },
  system: { icon: Server, short: "System" },
};
export const categoryIcon = (id) => CATEGORY_LOOK[id]?.icon ?? ScrollText;

export const OUTCOMES = {
  success: { label: "Success", tone: "ok", icon: CircleCheck },
  failure: { label: "Failure", tone: "bad", icon: CircleX },
  denied: { label: "Refused", tone: "warn", icon: Ban },
  info: { label: "Info", tone: "info", icon: Info },
};
export const OUTCOME_ORDER = ["success", "failure", "denied", "info"];

export const SEVERITY = {
  info: { label: "Info", tone: "muted" },
  low: { label: "Low", tone: "muted" },
  medium: { label: "Medium", tone: "warn" },
  high: { label: "High", tone: "bad" },
  critical: { label: "Critical", tone: "bad" },
};

/** Who an entry names: a person, an AI agent, the system, a service, someone outside, a key or a partner's agent. */
export const ACTOR_KINDS = {
  person: { label: "Person", icon: null },
  agent: { label: "AI agent", icon: Bot },
  system: { label: "System", icon: Server },
  service: { label: "Service", icon: Plug },
  external: { label: "Outside the organisation", icon: Globe },
  anonymous: { label: "Not signed in", icon: UserX },
  key: { label: "Connector key", icon: KeyRound },
  partner: { label: "Partner's agent", icon: Handshake },
};
export const actorKindLabel = (kind) => ACTOR_KINDS[kind]?.label ?? "Person";

// Photos already asked for: true once one showed, false when there is none (no second request).
const photos = new Map();

/** A person's Microsoft Entra ID photo over their initials; an icon for an agent, the system, a service or a key. */
export function ActorMark({ actor, size = 28 }) {
  const [, seen] = useState(0);
  const kind = actor?.kind ?? "system";
  const look = ACTOR_KINDS[kind];
  if (look?.icon) {
    const Icon = look.icon;
    return (
      <span className={`aud-mark is-${kind}`} style={{ "--size": `${size}px` }} aria-hidden="true">
        <Icon size={Math.round(size * 0.52)} strokeWidth={1.75} />
      </span>
    );
  }
  const person = personLook(actor?.name ?? "");
  const src = photoOf(actor);
  const known = src ? photos.get(src) : undefined;
  return (
    <span className="aud-mark is-person" style={{ "--size": `${size}px`, "--bg": person.color }} aria-hidden="true">
      {person.initials}
      {src && known !== false && (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable="false"
          className={known ? "is-loaded" : undefined}
          onLoad={() => {
            photos.set(src, true);
            seen((n) => n + 1);
          }}
          onError={() => {
            photos.set(src, false);
            seen((n) => n + 1);
          }}
        />
      )}
    </span>
  );
}

export function OutcomeBadge({ outcome }) {
  const o = OUTCOMES[outcome] ?? { label: outcome || "—", tone: "muted", icon: Info };
  const Icon = o.icon;
  return (
    <span className={`aud-badge is-${o.tone}`}>
      <Icon size={12} strokeWidth={2} aria-hidden="true" />
      {o.label}
    </span>
  );
}

export function SeverityMark({ severity, always = false }) {
  if (!severity || (!always && severity === "info")) return null;
  const s = SEVERITY[severity] ?? { label: severity, tone: "muted" };
  return (
    <span className={`aud-sev is-${s.tone}${severity === "critical" ? " is-critical" : ""}`} title={`Severity: ${s.label.toLowerCase()}`}>
      <i aria-hidden="true" />
      {s.label}
    </span>
  );
}

export function CategoryChip({ id, label }) {
  const Icon = categoryIcon(id);
  return (
    <span className="aud-cat" title={label ?? id}>
      <Icon size={12} strokeWidth={1.9} aria-hidden="true" />
      <span>{CATEGORY_LOOK[id]?.short ?? label ?? id}</span>
    </span>
  );
}

/** An icon button that copies `text`, says so for a moment, and tells a screen reader. */
export function CopyButton({ text, label = "Copy", className = "" }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return undefined;
    const timer = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <>
      <button type="button" className={`aud-copy${done ? " is-done" : ""} ${className}`.trim()} onClick={async () => setDone(await copyText(text))} aria-label={label} title={done ? "Copied" : label}>
        {done ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
      </button>
      <span className="aud-sr" aria-live="polite">
        {done ? "Copied" : ""}
      </span>
    </>
  );
}

/** A section's title row: heading, one line of explanation, and actions on the right. */
export function Head({ icon: Icon = ScrollText, title, children, actions = null }) {
  return (
    <header className="aud-head">
      <div className="aud-head-text">
        <h2>
          <Icon size={18} aria-hidden="true" />
          {title}
        </h2>
        {children && <p>{children}</p>}
      </div>
      {actions && <div className="aud-head-actions">{actions}</div>}
    </header>
  );
}

/** A calm note: a warning, a refusal or good news, with what to do. */
export function Notice({ tone = "warn", icon: Icon = TriangleAlert, title, children, action = null }) {
  return (
    <div className={`aud-notice is-${tone}`} role={tone === "bad" ? "alert" : "status"}>
      <Icon size={15} aria-hidden="true" />
      <div>
        {title && <strong>{title}</strong>}
        {children && <span>{children}</span>}
      </div>
      {action}
    </div>
  );
}

/** One choice of a few, as a row of buttons (a radio group: the arrow keys move). */
export function Segmented({ label, value, options, onChange }) {
  const refs = useRef([]);
  const current = options.findIndex((o) => o.value === value);
  const move = (event, i) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    let next = step ? (i + step + options.length) % options.length : null;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = options.length - 1;
    if (next == null) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onChange(options[next].value);
  };
  return (
    <div className="aud-seg" role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value || (current < 0 && i === 0) ? 0 : -1}
          className={o.value === value ? "is-on" : undefined}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => move(e, i)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
