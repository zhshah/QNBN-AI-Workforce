// Who works on a mission, at a glance: the AI agents' faces, QNBN's people, the partners (their AI agents or their
// people) and the clients, each kind drawn its own way.
import { Bot, Building, Handshake, UserRound } from "lucide-react";
import { Face, OrgMark, PersonMark, resolveAgent, roleOf } from "./workforceKit.jsx";
import "./workforce.css";

/** "MoI" for "Ministry of Interior (MoI)", "Ashghal" for "Public Works Authority (Ashghal)". */
export const orgShort = (org) => {
  const s = String(org ?? "").trim();
  return /\(([^)]{2,24})\)\s*$/.exec(s)?.[1] ?? s;
};
const list = (names) => {
  const l = names.filter(Boolean);
  return l.length <= 1 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`;
};
const more = (n) => (n > 0 ? <span className="wkf-more">+{n}</span> : null);

/**
 * <CastStrip cast={{ agents, people, partners, customers }} />. `compact` keeps faces and marks with short labels;
 * `max` is how many of each kind show before "+n"; `kinds` picks the groups (agents, people, partners, customers).
 */
export function CastStrip({ cast, compact = false, max = 6, kinds = ["agents", "people", "partners", "customers"], caption = true }) {
  if (!cast) return null;
  const show = new Set(kinds);
  const agents = show.has("agents") ? (cast.agents ?? []).map(resolveAgent).filter(Boolean) : [];
  const people = show.has("people") ? (cast.people ?? []) : [];
  const partners = show.has("partners") ? (cast.partners ?? []) : [];
  const customers = show.has("customers") ? (cast.customers ?? []) : [];
  if (!agents.length && !people.length && !partners.length && !customers.length) return null;
  const many = compact ? Math.min(max, 4) : max;
  return (
    <div className={`wkf-cast${compact ? " is-compact" : ""}`} data-raw>
      {agents.length ? (
        <div className="wkf-cast-group is-agents" aria-label={`AI agents: ${list(agents.map((a) => a.name))}`}>
          {caption ? (
            <span className="wkf-cast-label">
              <Bot size={12} aria-hidden="true" /> AI agents
            </span>
          ) : null}
          <div className="wkf-cast-row">
            <span className="wkf-stack">
              {agents.slice(0, many).map((a) => (
                <Face key={a.key} agent={a} size="sm" />
              ))}
              {more(agents.length - many)}
            </span>
            {!compact ? <span className="wkf-cast-names">{agents.length > 4 ? `${agents.slice(0, 4).map((a) => a.name).join(", ")} and ${agents.length - 4} more` : list(agents.map((a) => a.name))}</span> : null}
          </div>
        </div>
      ) : null}
      {people.length ? (
        <div className="wkf-cast-group is-people" aria-label={`People: ${list(people.map((p) => p.name))}`}>
          {caption ? (
            <span className="wkf-cast-label">
              <UserRound size={12} aria-hidden="true" /> People
            </span>
          ) : null}
          <div className="wkf-cast-row">
            {people.slice(0, many).map((p) => (
              <span key={p.name} className="wkf-chip is-person" title={[p.name, p.role, p.org && p.org !== "QNBN" ? p.org : null].filter(Boolean).join(" · ")}>
                <PersonMark name={p.name} />
                <span className="wkf-chip-text">
                  <b>{p.name}</b>
                  {!compact && (p.role || (p.org && p.org !== "QNBN")) ? <small>{p.role ?? orgShort(p.org)}</small> : null}
                </span>
              </span>
            ))}
            {more(people.length - many)}
          </div>
        </div>
      ) : null}
      {partners.length ? (
        <div className="wkf-cast-group is-partners" aria-label={`Partners: ${list(partners.map((p) => p.org ?? p.name))}`}>
          {caption ? (
            <span className="wkf-cast-label">
              <Handshake size={12} aria-hidden="true" /> Partners
            </span>
          ) : null}
          <div className="wkf-cast-row">
            {partners.slice(0, many).map((p) => {
              const isAgent = p.agent || /agent$/i.test(p.name ?? "");
              const also = p.contacts?.length ? `also ${list(p.contacts)}` : null;
              return (
                <span key={`${p.org ?? ""}|${p.name}`} className="wkf-chip is-partner" title={[p.name, p.org, also].filter(Boolean).join(" · ")}>
                  <OrgMark org={p.org ?? p.name} kind="partner" />
                  <span className="wkf-chip-text">
                    <b>{orgShort(p.org ?? p.name)}</b>
                    {!compact ? <small>{p.org && p.name !== p.org ? (isAgent ? (p.contacts?.length ? `AI agent and ${p.contacts.length === 1 ? p.contacts[0] : `${p.contacts.length} people`}` : "AI agent") : p.name) : "Partner"}</small> : null}
                  </span>
                </span>
              );
            })}
            {more(partners.length - many)}
          </div>
        </div>
      ) : null}
      {customers.length ? (
        <div className="wkf-cast-group is-customers" aria-label={`Clients: ${list(customers.map((c) => c.org ?? c.name))}`}>
          {caption ? (
            <span className="wkf-cast-label">
              <Building size={12} aria-hidden="true" /> Clients
            </span>
          ) : null}
          <div className="wkf-cast-row">
            {customers.slice(0, many).map((c) => (
              <span key={c.org ?? c.name} className="wkf-chip is-customer" title={[c.name, c.org, c.contacts?.length ? `also ${list(c.contacts)}` : null].filter(Boolean).join(" · ")}>
                <OrgMark org={c.org ?? c.name} kind="customer" />
                <span className="wkf-chip-text">
                  <b>{orgShort(c.org ?? c.name)}</b>
                  {!compact && c.org && c.name !== c.org ? <small>{c.name}</small> : null}
                </span>
              </span>
            ))}
            {more(customers.length - many)}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The agents of a cast as one line of faces with their names, for tight places. */
export function AgentFaces({ agents, max = 5, size = "sm" }) {
  const list2 = (agents ?? []).map(resolveAgent).filter(Boolean);
  if (!list2.length) return null;
  return (
    <span className="wkf-stack" aria-label={list(list2.map((a) => `${a.name} (${roleOf(a)})`))} data-raw>
      {list2.slice(0, max).map((a) => (
        <Face key={a.key} agent={a} size={size} />
      ))}
      {more(list2.length - max)}
    </span>
  );
}

export default CastStrip;
