import { useEffect, useRef } from "react";
import { Blocks, Crosshair, FunnelX, Hash, MapPin, MousePointerClick, X } from "lucide-react";
import { auditApi, count, useAuditQuery } from "./auditApi.js";
import { ACTOR_KIND_IDS, QUICK_SEARCHES, paramsOf, quickMatch } from "./auditSearch.js";
import { ACTOR_KINDS } from "./auditKit.jsx";

/**
 * Audit & logs' search, around the log's toolbar (AuditLog.jsx): the quick searches, the Advanced filters panel and the
 * chips of the filters in use. Styles in audit.css (aud-quick, aud-advanced, aud-inuse).
 */

/** One click each, on top of the period in use; the one the filters still are is marked, and a second click clears it. */
export function QuickSearches({ section, filters, onApply }) {
  const current = quickMatch(section, filters);
  return (
    <div className="aud-quick" role="group" aria-labelledby="aud-quick-label">
      <span className="aud-quick-label" id="aud-quick-label">
        Quick searches
      </span>
      {QUICK_SEARCHES.map((quick) => {
        const on = current?.id === quick.id;
        return (
          <button key={quick.id} type="button" className={`aud-quick-btn${on ? " is-on" : ""}`} aria-pressed={on} title={on ? `${quick.hint}. Select again to clear it.` : quick.hint} onClick={() => onApply(quick, on)}>
            {quick.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The filters in use, one chip each (select one to remove it), and Clear all. `name` is the saved search the view is,
 * if any. The keyboard stays in the row as chips go.
 */
export function FiltersInUse({ chips, name = null, onRemove, onClear }) {
  const listRef = useRef(null);
  const next = useRef(null);
  useEffect(() => {
    if (next.current == null) return;
    const buttons = [...(listRef.current?.querySelectorAll("button") ?? [])];
    (buttons[Math.min(next.current, buttons.length - 1)] ?? listRef.current?.parentElement?.querySelector(".aud-clear"))?.focus();
    next.current = null;
  }, [chips]);
  if (!chips.length) return null;
  return (
    <div className="aud-inuse">
      <span className="aud-inuse-label" id="aud-inuse-label">
        {name ? (
          <>
            Saved search <b title={name}>{name}</b>
          </>
        ) : (
          "Filtered by"
        )}
      </span>
      <ul ref={listRef} aria-labelledby="aud-inuse-label">
        {chips.map((chip, i) => (
          <li key={chip.key}>
            <button
              type="button"
              className="aud-fchip"
              aria-label={`Remove the filter ${chip.label}`}
              title={`Remove: ${chip.label}`}
              onClick={() => {
                next.current = i;
                onRemove(chip);
              }}
            >
              {chip.prefix && <span className="aud-fchip-k">{chip.prefix}</span>}
              <span className="aud-fchip-v">{chip.text}</span>
              <X size={12} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="link-button aud-clear" onClick={onClear}>
        <FunnelX size={14} aria-hidden="true" /> Clear all
      </button>
    </div>
  );
}

/**
 * The Advanced filters panel: who it was (a person, an AI agent, the platform, another organisation…), the module that
 * recorded it (with how many of what matches each one has), the action, the target, the address and the reference.
 * The text fields are the log's typed-in filters (`draft`, applied a moment later).
 */
export function AdvancedFilters({ id, section, filters, setFilters, draft, setDraft, timeZone, kinds = ACTOR_KIND_IDS, exactTitle = () => undefined }) {
  const others = { ...filters, sources: [] };
  const modules = useAuditQuery(() => auditApi.aggregate({ ...paramsOf(others, section, timeZone), by: "source", top: 50 }), [section, timeZone, JSON.stringify(others)]);
  const rows = modules.data?.rows ?? [];
  const chosen = filters.sources ?? [];
  const missing = chosen.filter((s) => !rows.some((r) => r.key === s));
  const value = chosen.length === 1 ? chosen[0] : chosen.length > 1 ? "*" : "";
  const toggleKind = (kind) => setFilters((f) => ({ ...f, actorKinds: (f.actorKinds ?? []).includes(kind) ? f.actorKinds.filter((k) => k !== kind) : kinds.filter((k) => k === kind || (f.actorKinds ?? []).includes(k)) }));
  const text = (key, label, placeholder, Icon, mono = false) => (
    <label className={`aud-field aud-field-text aud-adv-text${mono ? " is-mono" : ""}`} title={exactTitle(key)}>
      <Icon size={14} aria-hidden="true" />
      <span className="aud-sr">{label}</span>
      <input type="search" value={draft[key] ?? ""} placeholder={placeholder} spellCheck="false" onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} />
    </label>
  );
  return (
    <div className="aud-advanced" id={id} role="group" aria-label="Advanced filters">
      <div className="aud-adv-kinds" role="group" aria-labelledby="aud-adv-kinds">
        <span className="aud-adv-label" id="aud-adv-kinds">
          Who is
        </span>
        {kinds.map((kind) => {
          const on = (filters.actorKinds ?? []).includes(kind);
          return (
            <button key={kind} type="button" className={`aud-kchip${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => toggleKind(kind)}>
              {ACTOR_KINDS[kind]?.label ?? kind}
            </button>
          );
        })}
      </div>
      <div className="aud-adv-fields">
        <label className="aud-field aud-field-select aud-adv-module" title={modules.error ? `The modules could not be read: ${modules.error.message}` : "The module of the platform that recorded the entry"}>
          <Blocks size={14} aria-hidden="true" />
          <span className="aud-sr">Module</span>
          <select value={value} onChange={(e) => setFilters((f) => ({ ...f, sources: e.target.value ? [e.target.value] : [] }))}>
            <option value="">Any module</option>
            {chosen.length > 1 && (
              <option value="*" disabled>
                {chosen.length} modules: {chosen.join(", ")}
              </option>
            )}
            {missing.length === 1 && chosen.length === 1 && (
              <option value={missing[0]}>
                {missing[0]}
                {modules.data && !modules.data.more ? " · none match" : ""}
              </option>
            )}
            {rows.map((r) => (
              <option key={r.key} value={r.key}>
                {r.key} · {count(r.count)}
              </option>
            ))}
            {!modules.data && !modules.error && <option disabled>Reading the modules…</option>}
            {modules.data && !rows.length && !missing.length && <option disabled>No module recorded what matches</option>}
          </select>
        </label>
        {text("action", "Action contains", "Action contains", MousePointerClick)}
        {text("target", "Target contains", "Target contains", Crosshair)}
        {text("ip", "IP address starts with", "IP starts with", MapPin, true)}
        {text("correlationId", "Correlation ID or reference", "Correlation ID", Hash, true)}
      </div>
    </div>
  );
}
