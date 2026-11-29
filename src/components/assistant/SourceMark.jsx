import { Layers } from "lucide-react";
import { SOURCES } from "./sources.js";

/** A source's mark: the product's logo, or an icon for the app's own data. */
export function SourceMark({ kind, size = 18 }) {
  const s = SOURCES[kind];
  const Icon = s?.icon ?? Layers;
  return (
    <span className={`asst-src-mark${s?.logo ? " is-logo" : ""}`} style={{ "--c": s?.color ?? "var(--accent)", "--s": `${size}px` }} aria-hidden="true">
      {s?.logo ? <img src={s.logo} alt="" width={Math.round(size * 0.8)} height={Math.round(size * 0.8)} /> : <Icon size={Math.round(size * 0.62)} strokeWidth={2.2} />}
    </span>
  );
}
