import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ExternalLink, LoaderCircle, Plus, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { api, apiRequest } from "../../api.js";
import { loadBrands } from "../../brandLogos.js";
import BrandMark from "../BrandMark.jsx";
import "./organisationLogos.css";

/**
 * Admin › Organisation logos: the organisations the platform names, each with its official website and the logo read
 * from it (kept with the app's data, served by the backend). Correct a website or the other names, read the logos again,
 * or upload one; add any organisation (a client from the records the app knows, or by name) and remove the ones added.
 */

const addOrganisation = (input) => apiRequest("/api/brands", { method: "POST", body: JSON.stringify(input) });
const removeOrganisation = (id) => apiRequest(`/api/brands/${encodeURIComponent(id)}`, { method: "DELETE" });
const organisationCandidates = () => apiRequest("/api/brands/candidates");
const LOGO_TYPES = "image/png,image/jpeg,image/webp,image/svg+xml";
const SUGGESTED = 8;

const base64Of = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(new Error("The file could not be read"));
    reader.readAsDataURL(file);
  });
const namesOf = (text) => [...new Set(String(text ?? "").split(/[,;\n]/).map((s) => s.trim()).filter(Boolean))];
const hostOf = (url) => String(url ?? "").replace(/^https?:\/\//, "").split("/")[0];
const dayOf = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

/** A logo chosen from the computer: its name, its base64 content and a preview, or a problem. */
async function logoFile(file) {
  if (file.size > 1024 * 1024) throw new Error("A logo can be up to 1 MB");
  return { name: file.name, content: await base64Of(file), preview: URL.createObjectURL(file) };
}

/** The organisation's name: typed, or one of the client records without a logo chosen as you type. */
function ClientPicker({ id, value, clients, onType, onPick }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef(null);
  const listId = useId();
  const words = value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = clients.filter((c) => words.every((w) => [c.name, ...c.aliases, c.detail, c.source].join(" ").toLowerCase().includes(w))).slice(0, 12);
  const shown = open && matches.length > 0;
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => !box.current?.contains(e.target) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  const choose = (c) => {
    onPick(c);
    setOpen(false);
  };
  const onKey = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (matches.length) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
    } else if (e.key === "Enter" && shown) {
      e.preventDefault();
      if (matches[active]) choose(matches[active]);
    } else if (e.key === "Escape" && shown) {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Tab") setOpen(false);
  };
  return (
    <div className="adm-org-pick" ref={box}>
      <input
        id={id}
        className="adm-input"
        role="combobox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={shown ? `${listId}-o${active}` : undefined}
        autoComplete="off"
        value={value}
        placeholder={clients.length ? "Type a name, or choose one of the client records" : "The organisation's name"}
        autoFocus
        onFocus={() => !value && setOpen(true)}
        onChange={(e) => {
          onType(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKey}
      />
      {shown && (
        <ul className="adm-org-options" id={listId} role="listbox" aria-label="Client records without a logo">
          {matches.map((c, i) => (
            <li key={`${c.source}:${c.name}`} id={`${listId}-o${i}`} role="option" aria-selected={i === active} className={i === active ? "is-active" : undefined} onPointerDown={(e) => e.preventDefault()} onClick={() => choose(c)} onPointerEnter={() => setActive(i)}>
              <BrandMark name={c.name} size={24} />
              <span>
                <strong>{c.name}</strong>
                <small>{[c.source, c.detail, c.site && hostOf(c.site)].filter(Boolean).join(" · ")}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Add an organisation in three steps: which one (a client record, or any name), its logo (read from its website, or
 * uploaded) and the other names screens know it by (the client ID, a short name).
 */
function AddOrganisation({ start, clients, dynamics, onCancel, onAdded }) {
  const [name, setName] = useState(start.name ?? "");
  const [aliases, setAliases] = useState((start.aliases ?? []).join(", "));
  const [how, setHow] = useState("site");
  const [site, setSite] = useState(start.site ?? "");
  const [file, setFile] = useState(null);
  const [from, setFrom] = useState(start.source ?? null);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState(null);
  const fileInput = useRef(null);
  const ids = { title: useId(), name: useId(), logo: useId(), site: useId(), names: useId() };
  useEffect(() => () => file?.preview && URL.revokeObjectURL(file.preview), [file]);
  const pick = async (event) => {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    try {
      setFile(await logoFile(chosen));
      setProblem(null);
    } catch (e) {
      setProblem(e.message);
    }
  };
  const ready = name.trim().length >= 2 && (how === "site" ? site.trim() : file);
  const submit = async (event) => {
    event.preventDefault();
    if (!ready || working) return;
    setWorking(true);
    setProblem(null);
    try {
      onAdded(await addOrganisation({ name: name.trim(), aliases: namesOf(aliases), from, ...(how === "site" ? { site: site.trim() } : { content: file.content }) }));
    } catch (e) {
      setProblem(e.message);
      setWorking(false);
    }
  };
  const records = dynamics?.read ? "the client records (Dynamics 365 and QNBN's clients)" : "QNBN's client records";
  return (
    <form className="adm-org-add" onSubmit={submit} aria-labelledby={ids.title} onKeyDown={(e) => e.key === "Escape" && !working && !e.defaultPrevented && onCancel()}>
      <header>
        <h3 id={ids.title}>Add an organisation</h3>
        <button type="button" className="adm-org-close" onClick={onCancel} disabled={working} aria-label="Close without adding" title="Close without adding">
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <ol className="adm-org-steps">
        <li>
          <span className="adm-org-step-n" aria-hidden="true">
            1
          </span>
          <div>
            <label htmlFor={ids.name}>Which organisation?</label>
            <ClientPicker
              id={ids.name}
              value={name}
              clients={clients}
              onType={(v) => {
                setName(v);
                setFrom(null);
              }}
              onPick={(c) => {
                setName(c.name);
                setAliases(c.aliases.join(", "));
                if (c.site) {
                  setSite(c.site);
                  setHow("site");
                }
                setFrom(c.source);
              }}
            />
            <small>
              {clients.length ? `Choose one of the ${clients.length} organisations in ${records} that have no logo yet, or type any name.` : "Type its name: every client record the app knows already has its logo entry."}
              {dynamics?.note ? ` ${dynamics.note}.` : ""}
            </small>
          </div>
        </li>
        <li>
          <span className="adm-org-step-n" aria-hidden="true">
            2
          </span>
          <div>
            <span className="adm-org-label" id={ids.logo}>
              Its logo
            </span>
            <div className="adm-org-how" role="radiogroup" aria-labelledby={ids.logo}>
              <label>
                <input type="radio" name={ids.logo} checked={how === "site"} onChange={() => setHow("site")} /> Read it from its website
              </label>
              <label>
                <input type="radio" name={ids.logo} checked={how === "upload"} onChange={() => setHow("upload")} /> Upload it
              </label>
            </div>
            {how === "site" ? (
              <>
                <input id={ids.site} className="adm-input" type="text" inputMode="url" value={site} onChange={(e) => setSite(e.target.value)} placeholder="https://www.example.qa/" aria-label="Its website" />
                <small>The mark the organisation publishes there (its touch icon, or its largest icon) is read and kept with the app's data.</small>
              </>
            ) : (
              <>
                <span className="adm-org-file">
                  <button type="button" className="btn-secondary adm-org-btn" onClick={() => fileInput.current?.click()} disabled={working}>
                    <Upload size={13} aria-hidden="true" /> {file ? "Choose another" : "Choose a logo"}
                  </button>
                  {file && (
                    <span className="adm-org-preview">
                      <img src={file.preview} alt="" />
                      <small>{file.name}</small>
                    </span>
                  )}
                  <input ref={fileInput} type="file" accept={LOGO_TYPES} hidden onChange={pick} />
                </span>
                <small>PNG, JPEG, WebP or SVG up to 1 MB; a square logo reads best.</small>
              </>
            )}
          </div>
        </li>
        <li>
          <span className="adm-org-step-n" aria-hidden="true">
            3
          </span>
          <div>
            <label htmlFor={ids.names}>
              Other names <em>(optional)</em>
            </label>
            <input id={ids.names} className="adm-input" value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="ACC-…, a short name" />
            <small>Screens find the logo by any of these too: the client ID (ACC-…), a short name or an acronym. Separate them with commas.</small>
          </div>
        </li>
      </ol>
      {problem && (
        <div className="banner-error" role="alert">
          {problem}
        </div>
      )}
      <footer>
        <button type="submit" className="btn-primary adm-org-btn" disabled={!ready || working} data-perm="admin.branding">
          {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />} {how === "site" ? "Add and read its logo" : "Add"}
        </button>
        <button type="button" className="btn-secondary adm-org-btn" onClick={onCancel} disabled={working}>
          Cancel
        </button>
        {working && how === "site" && <small role="status">Reading the logo from {hostOf(site) || "the website"}…</small>}
      </footer>
    </form>
  );
}

/** Organisations the app shows with their initials (no logo entry): one press starts adding it. */
function Suggestions({ list, onPick }) {
  const [all, setAll] = useState(false);
  const titleId = useId();
  const shown = all ? list : list.slice(0, SUGGESTED);
  return (
    <section className="adm-org-suggest" aria-labelledby={titleId}>
      <header>
        <h3 id={titleId}>In the app without a logo</h3>
        <small>
          {list.length === 1 ? "This organisation appears" : `These ${list.length} organisations appear`} on the app's screens with initials: add one to give it its logo.
        </small>
      </header>
      <ul>
        {shown.map((c) => (
          <li key={`${c.kind}:${c.name}`}>
            <button type="button" onClick={() => onPick(c)} aria-label={`Add ${c.name} (${c.source})`} data-perm="admin.branding">
              <BrandMark name={c.name} size={22} />
              <span>
                {c.name}
                <small>{c.source}</small>
              </span>
              <Plus size={13} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {list.length > SUGGESTED && (
        <button type="button" className="link-button" onClick={() => setAll((x) => !x)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all ${list.length}`}
        </button>
      )}
    </section>
  );
}

/** One organisation: its logo and where it comes from, its website, its other names, an upload and (if it was added) Remove. */
function Row({ b, busy, fresh, onChanged, onProblem, onRemoved }) {
  const [site, setSite] = useState(b.site ?? "");
  const [names, setNames] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(null);
  const fileInput = useRef(null);
  const changeNames = useRef(null);
  const removeButton = useRef(null);
  // The button keyboard focus goes back to once it is on the page and enabled again (after Save, Cancel or Keep).
  const focusNext = useRef(null);
  useEffect(() => {
    const button = focusNext.current?.current;
    if (!button || button.disabled) return;
    focusNext.current = null;
    button.focus();
  });
  useEffect(() => setSite(b.site ?? ""), [b.site]);
  const closeNames = () => {
    focusNext.current = changeNames;
    setNames(null);
  };
  const keep = () => {
    focusNext.current = removeButton;
    setConfirming(false);
  };
  const act = async (what, fn) => {
    setWorking(what);
    onProblem(null);
    try {
      await fn();
      await loadBrands(true);
      onChanged();
      return true;
    } catch (e) {
      onProblem(e.message);
      return false;
    } finally {
      setWorking(null);
    }
  };
  const upload = async (event) => {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen) return;
    if (chosen.size > 1024 * 1024) return onProblem("A logo can be up to 1 MB");
    act("upload", async () => api.uploadBrandLogo(b.id, await base64Of(chosen)));
  };
  const locked = busy || Boolean(working);
  const status = b.status === "reading" ? "Reading the logo from its website…" : b.logo ? (b.uploaded ? "Uploaded in Admin" : `From ${hostOf(b.source) || "its website"}`) : (b.error ?? "No logo yet: initials are shown");
  const addedTitle = b.added ? [`Added${b.added.by ? ` by ${b.added.by}` : ""}${b.added.at ? ` on ${dayOf(b.added.at)}` : ""}`, b.added.from ? `from the ${b.added.from} records` : null].filter(Boolean).join(", ") : undefined;
  return (
    <li id={`org-${b.id}`} className={`adm-org${fresh ? " is-fresh" : ""}`} tabIndex={-1}>
      <BrandMark name={b.name} id={b.id} size={40} />
      <div className="adm-org-main">
        <strong>
          {b.name}
          {b.added && (
            <span className="adm-org-tag" title={addedTitle}>
              Added here
            </span>
          )}
        </strong>
        <small>{status}</small>
        <div className="adm-org-site">
          <input className="adm-input" value={site} placeholder="https://www.example.qa/" onChange={(e) => setSite(e.target.value)} aria-label={`${b.name}'s website`} />
          <button type="button" className="btn-secondary adm-org-btn" data-perm="admin.branding" disabled={locked || !site.trim() || site.trim() === b.site} onClick={() => act("site", () => api.updateBrand(b.id, { site: site.trim() }))}>
            {working === "site" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : null} Save and read
          </button>
          {b.site && (
            <a href={b.site} target="_blank" rel="noreferrer" className="adm-org-link" title="Open the website" aria-label={`Open ${b.name}'s website`}>
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          )}
        </div>
        {names === null ? (
          <div className="adm-org-names">
            <span>{b.aliases.length ? `Also known as ${b.aliases.join(" · ")}` : "No other names"}</span>
            <button type="button" ref={changeNames} className="link-button" disabled={locked} onClick={() => setNames(b.aliases.join(", "))} aria-label={`Change ${b.name}'s other names`}>
              Change
            </button>
          </div>
        ) : (
          <form
            className="adm-org-names-edit"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act("names", () => api.updateBrand(b.id, { aliases: namesOf(names) }))) closeNames();
            }}
            onKeyDown={(e) => e.key === "Escape" && !locked && closeNames()}
          >
            <input className="adm-input" value={names} onChange={(e) => setNames(e.target.value)} placeholder="ACC-…, a short name" aria-label={`${b.name}'s other names, separated by commas`} autoFocus />
            <button type="submit" className="btn-secondary adm-org-btn" disabled={locked} data-perm="admin.branding">
              {working === "names" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : null} Save
            </button>
            <button type="button" className="btn-secondary adm-org-btn" disabled={locked} onClick={closeNames}>
              Cancel
            </button>
          </form>
        )}
      </div>
      <div className="adm-org-actions">
        <button type="button" className="btn-secondary adm-org-btn" data-perm="admin.branding" title="PNG, JPEG, WebP or SVG up to 1 MB" disabled={locked} onClick={() => fileInput.current?.click()}>
          {working === "upload" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Upload size={13} aria-hidden="true" />} Upload
        </button>
        <input ref={fileInput} type="file" accept={LOGO_TYPES} hidden onChange={upload} aria-label={`Upload ${b.name}'s logo`} />
        {b.removable &&
          (confirming ? (
            <div className="adm-org-remove" role="group" aria-label={`Remove ${b.name}?`} onKeyDown={(e) => e.key === "Escape" && !locked && keep()}>
              <p>Remove {b.name}? Screens show its initials again.</p>
              <span>
                <button type="button" className="btn-danger adm-org-btn" disabled={locked} data-perm="admin.branding" onClick={() => act("remove", async () => (await removeOrganisation(b.id), onRemoved(b)))}>
                  {working === "remove" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : null} Remove
                </button>
                <button type="button" className="btn-secondary adm-org-btn" disabled={locked} onClick={keep} autoFocus>
                  Keep
                </button>
              </span>
            </div>
          ) : (
            <button type="button" ref={removeButton} className="btn-secondary adm-org-btn" disabled={locked} onClick={() => setConfirming(true)} title="Added here: it can be removed">
              <Trash2 size={13} aria-hidden="true" /> Remove
            </button>
          ))}
      </div>
    </li>
  );
}

export default function OrganisationLogos() {
  const [data, setData] = useState(null);
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [adding, setAdding] = useState(null);
  const [fresh, setFresh] = useState(null);
  const [notice, setNotice] = useState(null);
  const addButton = useRef(null);
  const load = useCallback(() => api.brands().then(setData, (e) => setProblem(e.message)), []);
  const loadCandidates = useCallback(() => organisationCandidates().then(setFound, () => setFound({ candidates: [], dynamics: null })), []);
  useEffect(() => {
    load();
    loadCandidates();
  }, [load, loadCandidates]);
  // A website still being read: look again in a few seconds.
  const reading = data?.brands.some((b) => b.status === "reading");
  useEffect(() => {
    if (!reading) return undefined;
    const timer = setTimeout(() => load().then(() => loadBrands(true)), 5_000);
    return () => clearTimeout(timer);
  }, [reading, data, load]);
  // The organisation just added: shown and focused once the list has it.
  useEffect(() => {
    if (!fresh || !data?.brands.some((b) => b.id === fresh)) return;
    const row = document.getElementById(`org-${fresh}`);
    row?.scrollIntoView({ behavior: "smooth", block: "center" });
    row?.focus({ preventScroll: true });
  }, [fresh, data]);
  const changed = () => Promise.all([load(), loadCandidates()]);
  const refresh = async () => {
    setBusy(true);
    setProblem(null);
    try {
      setData(await api.refreshBrands());
      await loadBrands(true);
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setAdding(null);
    requestAnimationFrame(() => addButton.current?.focus());
  };
  const added = async (b) => {
    setAdding(null);
    setFresh(b.id);
    setNotice(`${b.name} is added${b.logo ? " with its logo" : b.status === "reading" ? ": its logo is being read from its website" : `, without a logo yet (${b.error ?? "its website gave none"}): upload one`}.`);
    await loadBrands(true);
    await changed();
  };
  const removed = (b) => {
    setFresh(null);
    setNotice(`${b.name} is removed: screens show its initials again.`);
    loadCandidates();
    requestAnimationFrame(() => addButton.current?.focus());
  };
  if (!data) return <div className="aur-muted">{problem ?? "Loading the organisations…"}</div>;
  const candidates = found?.candidates ?? [];
  const clients = candidates.filter((c) => c.kind === "client");
  return (
    <div className="adm-orgs">
      <div className="adm-orgs-bar">
        <span>
          <strong>{data.stats.withLogo}</strong> of {data.stats.organisations} organisations have their logo{data.stats.added ? ` · ${data.stats.added} added here` : ""}
        </span>
        <span className="adm-orgs-actions">
          <button type="button" ref={addButton} className="btn-primary adm-org-btn" data-perm="admin.branding" disabled={Boolean(adding)} onClick={() => (setAdding({}), setNotice(null))}>
            <Plus size={14} aria-hidden="true" /> Add an organisation
          </button>
          <button type="button" className="btn-secondary adm-org-btn" data-perm="admin.branding" disabled={busy} onClick={refresh}>
            {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />} Read every logo again
          </button>
        </span>
      </div>
      {problem && (
        <div className="banner-error" role="alert">
          {problem}
        </div>
      )}
      <p className={`adm-orgs-notice${notice ? "" : " is-empty"}`} role="status">
        {notice}
      </p>
      {adding && <AddOrganisation start={adding} clients={clients} dynamics={found?.dynamics} onCancel={close} onAdded={added} />}
      {!adding && candidates.length > 0 && <Suggestions list={candidates} onPick={(c) => (setAdding({ name: c.name, aliases: c.aliases, site: c.site, source: c.source }), setNotice(null))} />}
      <ul className="adm-org-list">
        {data.brands.map((b) => (
          <Row key={b.id} b={b} busy={busy} fresh={b.id === fresh} onChanged={changed} onProblem={setProblem} onRemoved={removed} />
        ))}
      </ul>
    </div>
  );
}
