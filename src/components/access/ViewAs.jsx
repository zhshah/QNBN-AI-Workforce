import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Eye, LoaderCircle, LogOut, Search, ShieldUser, X } from "lucide-react";
import { api } from "../../api.js";
import { accessStore, useAccess } from "./accessStore.js";
import { PersonMark, RoleChip } from "./accessKit.jsx";
import "./access.css";

const fold = (text) => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Directory people the presenter can view the app as: search, their roles, one click to switch. */
export function PeoplePicker({ onDone, compact = false }) {
  const { me, viewAs } = useAccess();
  const [people, setPeople] = useState(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const input = useRef(null);
  useEffect(() => {
    api.accessPeople().then(setPeople, (e) => setError(e.message));
    input.current?.focus();
  }, []);
  const presenterId = me?.identity.presenter?.id ?? (me?.identity.kind === "presenter" || me?.identity.kind === "signed-in" ? me.identity.id : null);
  const list = useMemo(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    return (people ?? [])
      .filter((p) => p.id !== presenterId && p.accountEnabled)
      .filter((p) => words.every((w) => fold(`${p.displayName} ${p.userPrincipalName} ${p.jobTitle ?? ""} ${p.roles.map((r) => r.name).join(" ")}`).includes(w)))
      .sort((a, b) => Number(b.roles.length > 0) - Number(a.roles.length > 0) || a.displayName.localeCompare(b.displayName));
  }, [people, query, presenterId]);

  const pick = async (person) => {
    setBusy(person?.id ?? "exit");
    setError(null);
    try {
      await accessStore.viewAs(person);
      onDone?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`va-picker${compact ? " is-compact" : ""}`}>
      <label className="va-search">
        <Search size={14} aria-hidden="true" />
        <input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people, roles…" aria-label="Search the directory" />
      </label>
      {error && <p className="va-error">{error}</p>}
      <ul className="va-list" aria-label="People in Microsoft Entra ID">
        {people === null && !error && (
          <li className="va-empty">
            <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading the directory…
          </li>
        )}
        {people && !list.length && <li className="va-empty">Nobody matches “{query}”.</li>}
        {list.map((p) => (
          <li key={p.id}>
            <button type="button" className={viewAs?.id === p.id ? "is-current" : undefined} disabled={Boolean(busy)} onClick={() => pick(p)}>
              <PersonMark name={p.displayName} id={p.id} size={30} />
              <span className="va-who">
                <strong>{p.displayName}</strong>
                <small>{compact ? p.roles.map((r) => r.name).join(", ") || "No roles" : p.jobTitle || p.userPrincipalName}</small>
              </span>
              <span className="va-roles">
                {p.roles.length ? p.roles.slice(0, 2).map((r) => <RoleChip key={r.id} role={r} small />) : <em>No roles</em>}
                {p.roles.length > 2 && <em>+{p.roles.length - 2}</em>}
              </span>
              {busy === p.id && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
            </button>
          </li>
        ))}
      </ul>
      {viewAs && (
        <button type="button" className="va-exit-row" disabled={Boolean(busy)} onClick={() => pick(null)}>
          <LogOut size={14} aria-hidden="true" /> Exit view as · back to {me?.identity.presenter?.name ?? "the presenter"}
        </button>
      )}
    </div>
  );
}

/** The viewed person's effective permissions, by area: what they can and cannot do here. */
function Effective({ me }) {
  const catalogue = (me.catalogue ?? []).filter((p) => p.key !== "*");
  const areas = [...new Set(catalogue.map((p) => p.area))];
  return (
    <div className="va-effective">
      {areas.map((area) => (
        <section key={area}>
          <h4>{area}</h4>
          <ul>
            {catalogue
              .filter((p) => p.area === area)
              .map((p) => {
                const has = me.all || me.permissions.includes(p.key);
                return (
                  <li key={p.key} className={has ? "is-on" : "is-off"}>
                    {has ? <Check size={13} aria-label="Allowed" /> : <X size={13} aria-label="Not allowed" />}
                    {p.label}
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** While the presenter views the app as someone: who, with which roles, and the way back. */
export function ViewAsBanner() {
  const { me, viewAs } = useAccess();
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (event) => {
      if (event.type === "keydown" ? event.key === "Escape" : !box.current?.contains(event.target)) setOpen(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  if (!viewAs || !me?.viewAs) return null;
  const total = me.catalogue?.length ?? 22;
  const toggle = (which) => setOpen((v) => (v === which ? null : which));
  const exit = async () => {
    setBusy(true);
    try {
      await accessStore.viewAs(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="va-banner" role="status" aria-live="polite">
      <span className="va-banner-tag">
        <Eye size={14} aria-hidden="true" /> Viewing as
      </span>
      <PersonMark name={me.identity.name} id={me.identity.id} size={24} />
      <span className="va-banner-who">
        <strong>{me.identity.name}</strong>
        <small>{me.identity.upn}</small>
      </span>
      <span className="va-banner-roles">
        {me.roles.length ? me.roles.map((r) => <RoleChip key={`${r.id}-${r.via}`} role={r} via={r.via} expiresAt={r.expiresAt} small />) : <em>No role assigned</em>}
      </span>
      <span className="va-banner-note">
        {me.all ? total : me.permissions.length} of {total} permissions
        {me.permissions.includes("missions.approve") || me.all ? ` · approves ${me.approvalLimit == null ? "any amount" : `up to QAR ${me.approvalLimit.toLocaleString("en-US")}`}` : ""}
        <span className="va-banner-hint"> · every change is checked on the server as this person</span>
      </span>
      <span className="va-banner-actions" ref={box}>
        <button type="button" className="va-switch" aria-expanded={open === "rights"} aria-haspopup="dialog" onClick={() => toggle("rights")}>
          <ShieldUser size={14} aria-hidden="true" /> Permissions <ChevronDown size={13} aria-hidden="true" />
        </button>
        <button type="button" className="va-switch" aria-expanded={open === "switch"} aria-haspopup="dialog" onClick={() => toggle("switch")}>
          Switch person <ChevronDown size={13} aria-hidden="true" />
        </button>
        <button type="button" className="va-exit" onClick={exit} disabled={busy}>
          <LogOut size={14} aria-hidden="true" /> Exit view as
        </button>
        {open === "switch" && (
          <div className="va-pop" role="dialog" aria-label="View the app as">
            <PeoplePicker onDone={() => setOpen(null)} />
          </div>
        )}
        {open === "rights" && (
          <div className="va-pop is-rights" role="dialog" aria-label={`What ${me.identity.name} can do`}>
            <Effective me={me} />
          </div>
        )}
      </span>
    </div>
  );
}
