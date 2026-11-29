import { ExternalLink } from "lucide-react";

/** A record the AI agents keep in Dynamics 365, opened in a new tab. */
export default function D365Link({ href, title, children }) {
  if (!href) return null;
  return (
    <a className="d365-link" href={href} target="_blank" rel="noreferrer" title={title}>
      <span className="d365-dot" aria-hidden="true" />
      {children}
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}
