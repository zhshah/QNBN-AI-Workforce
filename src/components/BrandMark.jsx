import { useBrands } from "../brandLogos.js";
import "./brandMark.css";

// An acronym (HMC, CRA) as it is; otherwise the first letters of the first two significant words.
const SMALL = new Set(["of", "and", "for", "the", "de", "al", "&"]);
const initialsOf = (name, short) => {
  if (short && /^[A-Z]{2,4}$/.test(short)) return short;
  return String(name ?? "?")
    .replace(/^(The|Eng\.|Dr\.)\s+/i, "")
    .replace(/\(.*?\)/g, "")
    .split(/[\s·-]+/)
    .filter((w) => w && !SMALL.has(w.toLowerCase()))
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
};

/** An organisation's logo from the backend's registry, or its initials on a neutral tile. */
export default function BrandMark({ name, short = null, id = null, size = 28 }) {
  const logoOf = useBrands();
  const logo = logoOf(name, short, id);
  return (
    <span className={`brand-mark${logo ? " has-logo" : ""}`} style={{ "--brand-size": `${size}px` }} title={name} aria-hidden="true">
      {logo ? <img src={logo} alt="" loading="lazy" /> : initialsOf(name, short)}
    </span>
  );
}
