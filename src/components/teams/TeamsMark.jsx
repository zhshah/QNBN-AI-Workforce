/**
 * A mark for Microsoft Teams, drawn for this app (a tile with a T and a person, in Teams' colours). `mono` draws it in
 * the text colour, for tabs and dark bands.
 */
export default function TeamsMark({ size = 16, mono = false, className, title }) {
  const tile = mono ? "currentColor" : "#5059C9";
  const person = mono ? "currentColor" : "#7B83EB";
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : "true"} focusable="false">
      <circle cx="18" cy="6.3" r="2.5" fill={person} opacity={mono ? 0.6 : 1} />
      <rect x="14.6" y="9.7" width="7.4" height="8.6" rx="3.2" fill={person} opacity={mono ? 0.6 : 1} />
      <rect x="2" y="5" width="13.4" height="13.4" rx="2.6" fill={tile} />
      <path d="M5.4 8.6h6.6v1.8H9.6v5.6H7.8v-5.6H5.4z" fill="#fff" />
    </svg>
  );
}
