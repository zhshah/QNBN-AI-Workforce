import { useMemo, useState } from "react";
import { ArrowRight, BookOpen, Bot, BriefcaseBusiness, CheckCheck, CloudDownload, Download, Eye, Factory, KeyRound, LayoutDashboard, Palette, Plug, RotateCcw, ScrollText, Search, Server, Settings, ShieldCheck, Sparkles, UserCheck, Workflow, Zap } from "lucide-react";
import { can, pageShown } from "./accessStore.js";
import { PageHead, PersonMark, when } from "./accessKit.jsx";

const CATEGORY = {
  assignment: ["Role assignment", ShieldCheck],
  role: ["Custom role", KeyRound],
  agent: ["AI agent", Bot],
  approval: ["Approval", CheckCheck],
  approvers: ["Approvers", UserCheck],
  job: ["Job assigned", BriefcaseBusiness],
  directory: ["Directory", CloudDownload],
  integration: ["Integration", Plug],
  integrations: ["Integrations", Plug],
  "view-as": ["View as", Eye],
  settings: ["Settings", Settings],
  dashboard: ["Dashboards", LayoutDashboard],
  branding: ["Branding", Palette],
  industry: ["Industry", Factory],
  platform: ["Platform", Server],
  designer: ["Designer", Workflow],
  knowledge: ["Knowledge", BookOpen],
  orchestrator: ["AI Orchestrator", Sparkles],
  action: ["Platform action", Zap],
  demo: ["Reset", RotateCcw],
};

const fold = (text) => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Finds who an entry's actor is in the directory (by their account name), for their photo: `idOf(actor)` → object ID. */
export function actorLookup(users) {
  const byUpn = new Map(users.flatMap((u) => [u.userPrincipalName, u.mail].filter(Boolean).map((k) => [k.toLowerCase(), u.id])));
  // Previewing a colleague (View as), the one who acted is the person signed in.
  return (actor) => {
    const upn = actor?.kind === "view-as" ? actor.signedInAs : actor?.upn;
    return upn ? (byUpn.get(String(upn).toLowerCase()) ?? null) : null;
  };
}

/** The face next to an entry: the person's photo or initials; the platform acting by itself, the entry's category icon. */
function ActorMark({ actor, idOf, size, fallback: Icon }) {
  if (actor.kind === "system" || !actor.name) {
    return (
      <span className="acm-audit-icon" title={actor.name ?? "System"}>
        <Icon size={14} aria-hidden="true" />
      </span>
    );
  }
  const name = actor.kind === "view-as" && actor.presenter ? actor.presenter : actor.name;
  return <PersonMark name={name} id={idOf?.(actor) ?? null} size={size} />;
}

/** Who did it: the person, and when the presenter acted as them (View as), who signed in, or that it was in Teams. */
function actorText(actor) {
  if (actor.kind === "view-as") return `${actor.name}, viewed as by ${actor.presenter}`;
  if (actor.kind === "teams") return `${actor.name} (in Microsoft Teams)`;
  return actor.signedInAs ? `${actor.name} (signed in as ${actor.signedInAs})` : actor.name;
}

/** One audit entry; `compact` for the overview's recent changes; `idOf` finds the actor in the directory for their photo. */
export function AuditRow({ entry: e, timeZone, compact = false, idOf = null }) {
  const [label, Icon] = CATEGORY[e.category] ?? [e.category, ScrollText];
  if (compact) {
    return (
      <li className="acm-audit-item">
        <ActorMark actor={e.actor} idOf={idOf} size={26} fallback={Icon} />
        <span>
          <strong>
            {e.action}
            {e.target ? `: ${e.target}` : ""}
          </strong>
          <small>
            {actorText(e.actor)} · {label} · {when(e.at, timeZone)}
          </small>
        </span>
      </li>
    );
  }
  const at = when(e.at, timeZone);
  return (
    <tr>
      <td className="acm-nowrap">
        <strong>{at}</strong>
        {e.clock && !at.endsWith(e.clock) && <small>{e.clock} hotel time</small>}
      </td>
      <td>
        <span className="acm-audit-who">
          <ActorMark actor={e.actor} idOf={idOf} size={24} fallback={Icon} />
          <span>
            <strong>{e.actor.name}</strong>
            <small>{e.actor.kind === "view-as" ? `viewed as by ${e.actor.presenter}` : e.actor.kind === "teams" ? `in Microsoft Teams${e.actor.upn ? ` · ${e.actor.upn}` : ""}` : e.actor.signedInAs ? `signed in as ${e.actor.signedInAs}` : e.actor.kind === "presenter" ? "presenter" : e.actor.kind === "system" ? "the platform, by itself" : (e.actor.upn ?? "")}</small>
          </span>
        </span>
      </td>
      <td>
        <span className="acm-cat">
          <Icon size={13} aria-hidden="true" /> {label}
        </span>
      </td>
      <td>
        <strong>{e.action}</strong>
        <small>{e.target}</small>
      </td>
      <td className="acm-muted">{e.detail || "—"}</td>
    </tr>
  );
}

const csvCell = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;

/** Every change to access, newest first: filter, search, export; and the way to every other log of the platform. */
export default function AccessAudit({ data, timeZone, onNavigate }) {
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const idOf = useMemo(() => actorLookup(data.directory.users), [data.directory.users]);
  const counts = useMemo(() => Object.fromEntries(Object.keys(CATEGORY).map((c) => [c, data.audit.filter((e) => e.category === c).length])), [data.audit]);
  const words = fold(query).split(/\s+/).filter(Boolean);
  const shown = data.audit.filter((e) => (category === "all" || e.category === category) && words.every((w) => fold(`${e.action} ${e.target} ${e.detail} ${e.actor.name} ${e.actor.presenter ?? ""} ${e.actor.signedInAs ?? ""}`).includes(w)));
  // Audit & logs needs its own permission (view.audit): without it the page isn't offered.
  const canOpenLogs = Boolean(onNavigate) && pageShown("audit") && can("view.audit");
  const exportCsv = () => {
    const rows = [["Time (UTC)", "Hotel time", "Actor", "Acting as", "Category", "Action", "Target", "Detail"], ...shown.map((e) => [e.at, e.clock, e.actor.kind === "view-as" ? e.actor.presenter : e.actor.name, e.actor.kind === "view-as" ? e.actor.name : (e.actor.signedInAs ?? ""), CATEGORY[e.category]?.[0] ?? e.category, e.action, e.target, e.detail])];
    const blob = new Blob([rows.map((r) => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv" });
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `access-audit-${new Date().toISOString().slice(0, 10)}.csv` });
    link.click();
    URL.revokeObjectURL(link.href);
  };
  return (
    <div className="acm-page">
      <PageHead
        icon={ScrollText}
        title="Audit log"
        actions={
          <button type="button" className="btn-secondary acm-btn" onClick={exportCsv} disabled={!shown.length}>
            <Download size={14} aria-hidden="true" /> Export CSV
          </button>
        }
      >
        Who changed what, and when, in access: role assignments (time-bound too, and when they start and end by themselves), custom roles, the AI agents' permissions, approvals, directory syncs and View as. Kept with the app's data; the newest 250 show here.
      </PageHead>
      <div className="acm-elsewhere">
        <ScrollText size={15} aria-hidden="true" />
        <span>Every log of the platform — sign-ins, security, administration, agents, approvals and more — is in Audit & logs.</span>
        {canOpenLogs ? (
          <button type="button" className="btn-secondary acm-btn is-small" onClick={() => onNavigate("audit")}>
            Open Audit & logs <ArrowRight size={13} aria-hidden="true" />
          </button>
        ) : (
          <small>It needs the Audit & logs permission.</small>
        )}
      </div>
      <div className="acm-toolbar">
        <label className="acm-search">
          <Search size={14} aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search who, what, target…" aria-label="Search the audit log" />
        </label>
        <div className="acm-filters" role="radiogroup" aria-label="Category">
          <button type="button" role="radio" aria-checked={category === "all"} className={category === "all" ? "is-on" : undefined} onClick={() => setCategory("all")}>
            All · {data.audit.length}
          </button>
          {Object.entries(CATEGORY)
            .filter(([c]) => counts[c])
            .map(([c, [label]]) => (
              <button key={c} type="button" role="radio" aria-checked={category === c} className={category === c ? "is-on" : undefined} onClick={() => setCategory(c)}>
                {label} · {counts[c]}
              </button>
            ))}
        </div>
      </div>
      <div className="acm-table-wrap acm-audit-wrap">
        <table className="acm-table acm-audit">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Who</th>
              <th scope="col">Category</th>
              <th scope="col">Action · target</th>
              <th scope="col">Detail</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => (
              <AuditRow key={e.id} entry={e} timeZone={timeZone} idOf={idOf} />
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={5} className="acm-empty-cell">
                  Nothing matches.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
