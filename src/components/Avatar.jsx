import { agentPhoto } from "../branding.jsx";
import { PORTRAITS, roleSign } from "./agentIdentity.js";
// Directory colours for people, in the brand's family: they follow Admin's theme.
const PERSON_COLORS = ["var(--accent)", "oklch(from var(--accent) 0.462 calc(c * 0.89) h)", "oklch(from var(--accent) 0.462 0.038 h)", "oklch(from var(--gold) 0.476 calc(c * 0.59) h)", "oklch(from var(--accent) 0.397 calc(c * 0.61) h)", "oklch(from var(--accent) 0.523 0.041 h)", "oklch(from var(--gold) 0.516 calc(c * 0.66) h)", "oklch(from var(--accent) 0.423 calc(c * 0.78) h)"];

const hash = (text) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

function initialsOf(name = "") {
  const words = name.replace(/^(mr|mrs|ms|miss|dr)\.?\s+/i, "").split(/[\s-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words.at(-1)[0] : "")).toUpperCase() || "?";
}

/** A person the agents talk to: their initials on a stable colour, like a company directory. */
export const personLook = (name = "") => ({ initials: initialsOf(name), color: PERSON_COLORS[hash(name) % PERSON_COLORS.length] });

// Hue turns (OKLCH degrees) around the brand colour, so every Agent Studio agent has a crest of its own.
const CREST_HUES = [0, 16, -16, 32, -32];

/**
 * An agent without a face (an edition's specialist, an Agent Studio or just-in-time agent): a generated crest in the
 * brand's colours with the sign of its role (from its title) and the AI spark, so what it does reads at a glance.
 */
export const crestLook = (agent) => {
  // Seeded by the name, so a draft keeps its crest once it is created (the server's PNG uses the same seed).
  const seed = hash(agent?.name || agent?.key || "");
  return { crest: { initials: initialsOf(agent?.name), sign: roleSign(agent), pattern: seed % 4, hue: CREST_HUES[Math.floor(seed / 4) % CREST_HUES.length] } };
};

/** An agent's built-in look: its studio portrait (the seven's by role, an edition specialist's from its pack), or a crest. */
export const portraitLook = (agent) => (PORTRAITS.has(agent?.key) ? { src: `/agents/${agent.key}.webp` } : agent?.portrait ? { src: agent.portrait } : crestLook(agent));

/** An AI agent: the picture chosen in Admin, else its built-in look. */
export const agentLook = (agent) => {
  const photo = agentPhoto(agent?.key);
  return photo ? { src: photo } : portraitLook(agent);
};

const PATTERNS = [
  <path key="arcs" className="crest-lines" d="M-2 58a60 60 0 0 1 60 60M-2 34a84 84 0 0 1 84 84M-2 10a108 108 0 0 1 108 108" />,
  <path key="facets" className="crest-lines" d="M0 64 64 0M0 100 100 0M36 100l64-64M18 0l82 82" />,
  <path key="orbit" className="crest-lines" d="M8 66c10 18 52 6 78-24S99 6 80 14M4 50c4 26 60 18 84-12" />,
  <path key="diamond" className="crest-lines" d="M50 4 96 50 50 96 4 50ZM50 20l30 30-30 30-30-30Z" />,
];

function Crest({ pattern }) {
  return (
    <svg className="avatar-crest" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      {PATTERNS[pattern] ?? PATTERNS[0]}
      <path className="crest-spark" d="M75 17q1.3 6.7 8 8-6.7 1.3-8 8-1.3-6.7-8-8 6.7-1.3 8-8Z" />
    </svg>
  );
}

/**
 * A round avatar. While `talking`, a ring in the surrounding tone lights up; it swells with `level` (the name of a CSS
 * variable from 0 to 1, e.g. "--agent" on the live stage) or pulses gently without one.
 */
export default function Avatar({ look, talking = false, level = null, className = "" }) {
  const Sign = look.crest?.sign ?? null;
  const classes = ["avatar", look.src ? "is-portrait" : look.crest ? "is-crest" : "is-initials", talking && "is-talking", talking && !level && "is-pulsing", className].filter(Boolean).join(" ");
  const style = { ...(look.color ? { "--avatar-bg": look.color } : {}), ...(look.crest ? { "--crest-hue": String(look.crest.hue) } : {}), ...(level ? { "--lvl": `var(${level})` } : {}) };
  return (
    <span className={classes} style={style} aria-hidden="true">
      {look.src ? (
        <img src={look.src} alt="" draggable={false} decoding="async" />
      ) : look.crest ? (
        <>
          <Crest pattern={look.crest.pattern} />
          {Sign ? <Sign className="avatar-sign" strokeWidth={2.1} aria-hidden="true" /> : <span className="avatar-initials">{look.crest.initials}</span>}
        </>
      ) : (
        <span className="avatar-initials">{look.initials}</span>
      )}
    </span>
  );
}
