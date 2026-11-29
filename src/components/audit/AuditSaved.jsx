import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bookmark, ChevronDown, LoaderCircle, Pencil, RefreshCw, Trash, UserRound, Users } from "lucide-react";
import { auditApi, plural } from "./auditApi.js";
import { describeSearch, normalizeFilters } from "./auditSearch.js";
import { Notice } from "./auditKit.jsx";

const WIDTH = 440;

/**
 * Saved searches (server/routes/audit-searches.js), a menu in the log's toolbar: save the view in use under a name (for
 * yourself, or shared with everyone who reads the log), apply one, rename, share or stop sharing, and delete. The shared
 * ones say who shared them. `saved` is the page's read of the list (AuditPage), `active` the saved search the view is.
 */
export default function AuditSaved({ section, filters, saved, active, words, onApply }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState({ align: "left", maxHeight: 420 });
  const [name, setName] = useState("");
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const nameRef = useRef(null);
  const menuRef = useRef(null);
  const data = saved.data;
  const mine = data?.mine ?? [];
  const shared = data?.shared ?? [];
  const perPerson = data?.limits?.perPerson ?? 30;
  const full = mine.length >= perPerson;
  const describe = (s, f) => describeSearch(s, f, words);

  const close = (focus = true) => {
    setOpen(false);
    setRenaming(null);
    setConfirming(null);
    setError(null);
    if (focus) triggerRef.current?.focus();
  };
  // Opening: the name field takes the keyboard, and the menu keeps inside the page's panel (which clips what goes past).
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current?.getBoundingClientRect();
    const panel = wrapRef.current?.closest(".aud-main")?.getBoundingClientRect();
    if (trigger && panel) setPlace({ align: trigger.left + WIDTH <= panel.right - 12 ? "left" : "right", maxHeight: Math.max(240, Math.floor(panel.bottom - trigger.bottom - 14)) });
    if (nameRef.current && !nameRef.current.disabled) nameRef.current.focus();
    else menuRef.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event) => {
      if (!wrapRef.current?.contains(event.target)) close(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Runs a change; the list is read again after it, and a refusal is shown in the menu. */
  const run = async (key, change) => {
    setBusy(key);
    setError(null);
    try {
      await change();
      await saved.reload();
      // A form or a button that went with the change had the keyboard: it stays in the menu.
      requestAnimationFrame(() => {
        if (wrapRef.current?.contains(document.activeElement)) return;
        if (nameRef.current && !nameRef.current.disabled) nameRef.current.focus();
        else menuRef.current?.focus();
      });
      return true;
    } catch (e) {
      setError(e);
      return false;
    } finally {
      setBusy(null);
    }
  };
  const save = async (event) => {
    event.preventDefault();
    const named = name.trim();
    if (!named) return;
    const ok = await run("save", () => auditApi.saveSearch({ name: named, shared: share, section, filters: normalizeFilters(filters) }));
    if (ok) {
      setName("");
      setShare(false);
    }
  };
  const rename = async (event, s) => {
    event.preventDefault();
    const named = renaming.name.trim();
    if (!named || named === s.name) return setRenaming(null);
    if (await run(s.id, () => auditApi.changeSearch(s.id, { name: named }))) setRenaming(null);
  };
  const apply = (s) => {
    onApply(s);
    close();
  };

  const item = (s, own) => {
    const on = active?.id === s.id;
    const label = s.name;
    if (renaming?.id === s.id) {
      return (
        <li key={s.id} className="aud-saved-item is-editing">
          <form className="aud-saved-rename" onSubmit={(e) => rename(e, s)}>
            <label className="aud-field">
              <span className="aud-sr">New name for {label}</span>
              {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
              <input autoFocus value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ id: s.id, name: e.target.value })} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setRenaming(null))} />
            </label>
            <button type="submit" className="btn-primary aud-btn is-sm" disabled={busy === s.id || !renaming.name.trim()}>
              Rename
            </button>
            <button type="button" className="btn-secondary aud-btn is-sm" onClick={() => setRenaming(null)}>
              Cancel
            </button>
          </form>
        </li>
      );
    }
    if (confirming === s.id) {
      return (
        <li key={s.id} className="aud-saved-item is-confirming">
          <div className="aud-saved-confirm" role="group" aria-label={`Delete ${label}?`}>
            <span>
              Delete <b>{label}</b>?{s.shared ? " Auditors who use it lose it too." : ""}
            </span>
            <button type="button" className="aud-danger aud-btn is-sm" disabled={busy === s.id} onClick={() => run(s.id, () => auditApi.deleteSearch(s.id)).then((ok) => ok && setConfirming(null))}>
              {busy === s.id ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Trash size={13} aria-hidden="true" />} Delete
            </button>
            <button type="button" className="btn-secondary aud-btn is-sm" onClick={() => setConfirming(null)}>
              Keep
            </button>
          </div>
        </li>
      );
    }
    return (
      <li key={s.id} className={`aud-saved-item${on ? " is-active" : ""}`}>
        <button type="button" className="aud-saved-apply" aria-current={on ? "true" : undefined} onClick={() => apply(s)} title={`Open ${label}`}>
          <span className="aud-saved-line">
            <strong>{label}</strong>
            {own && s.shared && <span className="aud-saved-tag">Shared</span>}
            {on && <span className="aud-saved-tag is-on">In use</span>}
          </span>
          <small>{describe(s.section, s.filters)}</small>
          {!own && (
            <small className="aud-saved-by">
              <UserRound size={11} aria-hidden="true" /> Shared by {s.ownerName}
            </small>
          )}
        </button>
        {s.canEdit && (
          <span className="aud-saved-actions">
            <button type="button" className="aud-icon-btn is-sm" aria-label={`Rename ${label}`} title="Rename" disabled={Boolean(busy)} onClick={() => setRenaming({ id: s.id, name: s.name })}>
              <Pencil size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`aud-icon-btn is-sm${s.shared ? " is-on" : ""}`}
              aria-pressed={s.shared}
              aria-label={s.shared ? `Stop sharing ${label}` : `Share ${label} with auditors`}
              title={s.shared ? "Shared with auditors: select to stop sharing" : "Share with auditors"}
              disabled={Boolean(busy)}
              onClick={() => run(s.id, () => auditApi.changeSearch(s.id, { shared: !s.shared }))}
            >
              {busy === s.id ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Users size={13} aria-hidden="true" />}
            </button>
            <button type="button" className="aud-icon-btn is-sm is-danger" aria-label={`Delete ${label}`} title="Delete" disabled={Boolean(busy)} onClick={() => setConfirming(s.id)}>
              <Trash size={13} aria-hidden="true" />
            </button>
          </span>
        )}
      </li>
    );
  };

  return (
    <div className="aud-saved" ref={wrapRef} onKeyDown={(e) => open && e.key === "Escape" && (e.stopPropagation(), close())}>
      <button ref={triggerRef} type="button" className={`aud-tool${open ? " is-open" : ""}${active ? " is-set" : ""}`} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? "aud-saved-menu" : undefined} onClick={() => (open ? close() : setOpen(true))}>
        <Bookmark size={14} aria-hidden="true" />
        Saved searches
        {mine.length + shared.length > 0 && (
          <span className="aud-tool-count is-muted">
            {mine.length + shared.length}
            <span className="aud-sr"> saved</span>
          </span>
        )}
        <ChevronDown size={14} aria-hidden="true" className="aud-tool-chev" />
      </button>
      {open && (
        <div ref={menuRef} id="aud-saved-menu" className={`aud-pop is-${place.align}`} role="dialog" aria-label="Saved searches" tabIndex={-1} style={{ width: WIDTH, maxHeight: place.maxHeight }}>
          <form className="aud-saved-new" onSubmit={save}>
            <div className="aud-pop-head">
              <strong>Save this view</strong>
              <small>{active ? `Saved as “${active.name}”: change it and save it under a new name to keep both.` : describe(section, filters)}</small>
            </div>
            <div className="aud-saved-row">
              <label className="aud-field aud-saved-name">
                <span className="aud-sr">Name of the saved search</span>
                <input ref={nameRef} value={name} maxLength={60} placeholder={full ? `You keep ${perPerson}: delete one to save another` : "Name it, e.g. Privileged changes this week"} disabled={full} onChange={(e) => setName(e.target.value)} />
              </label>
              <button type="submit" className="btn-primary aud-btn" disabled={full || !name.trim() || busy === "save"}>
                {busy === "save" && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
                Save
              </button>
            </div>
            <label className="aud-check">
              <input type="checkbox" checked={share} disabled={full} onChange={(e) => setShare(e.target.checked)} />
              <span>Share with everyone who reads Audit & logs</span>
            </label>
          </form>
          {error && (
            <div className="aud-pop-notice">
              <Notice tone="bad">{error.message}</Notice>
            </div>
          )}
          {!data ? (
            <div className="aud-pop-section">
              {saved.error ? (
                <Notice
                  tone="bad"
                  action={
                    <button type="button" className="btn-secondary aud-btn is-sm" onClick={saved.reload}>
                      <RefreshCw size={13} aria-hidden="true" /> Try again
                    </button>
                  }
                >
                  The saved searches could not be read: {saved.error.message}
                </Notice>
              ) : (
                <p className="aud-empty-line">Reading the saved searches…</p>
              )}
            </div>
          ) : (
            <>
              <section className="aud-pop-section" aria-labelledby="aud-saved-mine">
                <h4 id="aud-saved-mine">
                  Yours <small>{`${mine.length} of ${perPerson}`}</small>
                </h4>
                {mine.length ? <ul className="aud-saved-list">{mine.map((s) => item(s, true))}</ul> : <p className="aud-empty-line">None yet: name the view above to keep it, with its period and every filter.</p>}
              </section>
              <section className="aud-pop-section" aria-labelledby="aud-saved-shared">
                <h4 id="aud-saved-shared">
                  Shared with auditors <small>{shared.length ? plural(shared.length, "search", "searches") : ""}</small>
                </h4>
                {shared.length ? <ul className="aud-saved-list">{shared.map((s) => item(s, false))}</ul> : <p className="aud-empty-line">Nobody has shared a search yet.</p>}
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}
