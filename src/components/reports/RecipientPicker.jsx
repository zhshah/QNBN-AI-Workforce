import { useEffect, useRef, useState } from "react";
import { AtSign, LoaderCircle, Search, X } from "lucide-react";
import { ActorMark } from "../audit/auditKit.jsx";
import { EMAIL, MAX_RECIPIENTS, personRecipient, recipientKey, reportsApi } from "./reportsApi.js";

const markOf = (r) => ({ kind: "person", name: r.name || r.email, id: String(r.ref ?? "").replace(/^user:/, "") });

/**
 * Who receives a report: people found in Microsoft Entra ID and the organisation's contacts (Human in the loop's
 * directory search), and email addresses typed in. `value` is the list of recipients as the server takes them.
 */
export default function RecipientPicker({ value, onChange, disabled = false, label = "Recipients" }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState({ q: "", people: [], state: "idle", error: null });
  const [address, setAddress] = useState("");
  const [problem, setProblem] = useState(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      setFound((f) => ({ ...f, state: "searching" }));
      reportsApi.findPeople(q).then(
        (r) => live && setFound({ q, people: r.people ?? [], state: "done", error: null }),
        (error) => live && setFound({ q, people: [], state: "failed", error }),
      );
    }, 280);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q]);
  const chosen = new Set(value.map(recipientKey));
  const full = value.length >= MAX_RECIPIENTS;
  const add = (list) => {
    const next = [...value];
    for (const r of list) if (!next.some((x) => recipientKey(x) === recipientKey(r)) && next.length < MAX_RECIPIENTS) next.push(r);
    onChange(next);
  };
  const addPerson = (p) => {
    setProblem(null);
    add([personRecipient(p)]);
    setQuery("");
    inputRef.current?.focus();
  };
  const addAddresses = () => {
    const parts = address.split(/[\s,;]+/).filter(Boolean);
    if (!parts.length) return;
    const bad = parts.filter((a) => !EMAIL.test(a) || a.length > 254);
    const good = parts.filter((a) => !bad.includes(a)).map((email) => ({ kind: "email", email }));
    if (value.length + good.length > MAX_RECIPIENTS) setProblem(`A report goes to at most ${MAX_RECIPIENTS} recipients.`);
    else setProblem(bad.length ? `Not an email address: ${bad.join(", ")}` : null);
    add(good);
    setAddress(bad.join(", "));
  };
  const remove = (r) => onChange(value.filter((x) => recipientKey(x) !== recipientKey(r)));
  const results = found.q === q ? found.people : [];
  const moveIn = (event) => {
    // Enter picks the first person found; it never submits the form the picker sits in (sending or saving).
    if (event.key === "Enter") {
      event.preventDefault();
      const first = listRef.current?.querySelector("button:not([disabled])");
      first?.click();
      return;
    }
    if (event.key === "ArrowDown") {
      const first = listRef.current?.querySelector("button:not([disabled])");
      if (first) {
        event.preventDefault();
        first.focus();
      }
    }
    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
    }
  };
  const moveList = (event) => {
    const items = [...(listRef.current?.querySelectorAll("button:not([disabled])") ?? [])];
    const i = items.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
      inputRef.current?.focus();
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || i < 0) return;
    event.preventDefault();
    if (i + step < 0) inputRef.current?.focus();
    else items[Math.min(items.length - 1, i + step)]?.focus();
  };
  return (
    <fieldset className="rep-recipients" disabled={disabled}>
      <legend>{label}</legend>
      {value.length ? (
        <ul className="rep-chips" aria-label={`${value.length} ${value.length === 1 ? "recipient" : "recipients"}`}>
          {value.map((r) => (
            <li key={recipientKey(r)} className="rep-chip">
              {r.kind === "person" ? (
                <ActorMark actor={markOf(r)} size={22} />
              ) : (
                <span className="rep-chip-mark" aria-hidden="true">
                  <AtSign size={12} />
                </span>
              )}
              <span className="rep-chip-text" title={r.kind === "person" ? [r.name, r.email].filter(Boolean).join(" · ") : r.email}>
                <strong>{r.kind === "person" ? r.name : r.email}</strong>
                {r.kind === "person" && r.email && <small>{r.email}</small>}
              </span>
              <button type="button" className="rep-chip-remove" onClick={() => remove(r)} aria-label={`Remove ${r.name || r.email}`}>
                <X size={13} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rep-recipients-none">Nobody yet: find people or add email addresses.</p>
      )}
      <div className="rep-recipients-add">
        <div className="rep-find">
          <label className="rep-field is-search">
            <Search size={14} aria-hidden="true" />
            <span className="rep-sr">Find a person</span>
            <input ref={inputRef} type="search" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={moveIn} placeholder="Find a person by name, account or job title" maxLength={60} disabled={full} data-autofocus autoComplete="off" spellCheck="false" />
            {found.state === "searching" && q.length >= 2 && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
          </label>
          {q.length >= 2 && (
            <div className="rep-find-results" ref={listRef} role="group" aria-label="People found" onKeyDown={moveList}>
              {results.map((p) => {
                const r = personRecipient(p);
                const taken = chosen.has(recipientKey(r));
                const reachable = p.email !== false || Boolean(r.email);
                const sub = [p.role, p.department, p.account].filter(Boolean).join(" · ");
                return (
                  <button key={p.ref} type="button" className="rep-find-item" onClick={() => addPerson(p)} disabled={taken || !reachable || full}>
                    <ActorMark actor={markOf(p)} size={28} />
                    <span className="rep-find-text">
                      <strong>{p.name}</strong>
                      {sub && <small>{sub}</small>}
                    </span>
                    {(taken || !reachable) && <em>{taken ? "Added" : "No email address"}</em>}
                  </button>
                );
              })}
              {!results.length && (
                <p className="rep-find-none" role="status">
                  {found.q !== q || found.state === "searching" ? "Searching…" : found.state === "failed" ? `The directory could not be searched: ${found.error?.message ?? "try again"}` : `Nobody matches “${q}”.`}
                </p>
              )}
            </div>
          )}
        </div>
        <div className="rep-add-email">
          <label className="rep-field">
            <AtSign size={14} aria-hidden="true" />
            <span className="rep-sr">Email address</span>
            <input
              type="text"
              inputMode="email"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addAddresses();
                }
              }}
              placeholder="Or type email addresses, separated by commas"
              maxLength={600}
              disabled={full}
              autoComplete="off"
              spellCheck="false"
            />
          </label>
          <button type="button" className="btn-secondary rep-btn" onClick={addAddresses} disabled={!address.trim() || full}>
            Add
          </button>
        </div>
      </div>
      {problem && (
        <p className="rep-field-problem" role="alert">
          {problem}
        </p>
      )}
      <p className="rep-field-hint">
        {value.length} of up to {MAX_RECIPIENTS} recipients.
      </p>
    </fieldset>
  );
}
