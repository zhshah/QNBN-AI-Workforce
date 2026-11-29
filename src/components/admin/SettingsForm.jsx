import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Eye, EyeOff, Info, LoaderCircle, Pencil, Plus, RotateCcw, Save, Trash2, Undo2, X } from "lucide-react";
import { api } from "../../api.js";
import { useAccess } from "../access/accessStore.js";
import { settingsStore, useSettingsState } from "../shell/settingsStore.js";
import { Toggle } from "./fields.jsx";
import "./settings.css";
import "./settings-inline.css";

/**
 * Admin's customization areas (server/settings.js): every group a feature defines is a card of typed fields with the
 * code's defaults, saved by a Global Administrator and applied at once (or when the app restarts, where it says so).
 * Nothing here is hard-coded per feature: a new group on the server is a new card here.
 */

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const optionOf = (o) => (typeof o === "object" ? o : { value: o, label: String(o) });
const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9_.]*)\s*\}\}/g;
const fillSample = (text, sample = {}) => String(text ?? "").replace(PLACEHOLDER, (_m, name) => String(name.split(".").reduce((v, k) => (v == null ? v : v[k]), sample) ?? `[${name}]`));
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null);
const defaultRow = (field) => Object.fromEntries(field.fields.map((f) => [f.key, structuredClone(f.default)]));

/** The label row: the field's name, whether it differs from the code's default, and the way back to it. */
function FieldTop({ id, field, value, onChange, disabled }) {
  const changed = !same(value, field.default);
  return (
    <div className="adm-field-top">
      <label htmlFor={id}>
        {field.label ?? field.key}
        {changed && <i className="set-changed" title="Changed from the default" aria-label="changed" />}
      </label>
      {changed && !disabled && (
        <button type="button" className="adm-link" onClick={() => onChange(structuredClone(field.default))} title="Back to the default">
          <RotateCcw size={12} aria-hidden="true" /> Default
        </button>
      )}
    </div>
  );
}

function NumberInput({ id, field, value, onChange, disabled }) {
  return (
    <span className="set-number">
      <input id={id} type="number" inputMode="decimal" value={value ?? ""} min={field.min} max={field.max} step={field.integer ? 1 : field.step ?? "any"} disabled={disabled} onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))} />
      {field.unit && <small>{field.unit}</small>}
    </span>
  );
}

function SelectInput({ id, field, value, onChange, disabled }) {
  return (
    <select id={id} className="set-select" value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {(field.options ?? []).map(optionOf).map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Words to choose from (checkboxes) or to type (chips: Enter or a comma adds one). */
function TagsInput({ id, field, value = [], onChange, disabled }) {
  const [text, setText] = useState("");
  if (field.options) {
    const set = new Set(value);
    return (
      <div className="set-checks" id={id} role="group">
        {field.options.map(optionOf).map((o) => (
          <label key={o.value} className="adm-check">
            <input type="checkbox" checked={set.has(o.value)} disabled={disabled} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))} />
            {o.label}
          </label>
        ))}
      </div>
    );
  }
  const add = () => {
    const items = text.split(",").map((t) => t.trim()).filter(Boolean);
    if (items.length) onChange([...new Set([...value, ...items])]);
    setText("");
  };
  return (
    <div className="set-tags">
      {value.map((v) => (
        <span key={v} className="set-tag">
          {v}
          {!disabled && (
            <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}>
              <X size={11} aria-hidden="true" />
            </button>
          )}
        </span>
      ))}
      {!disabled && (
        <input
          id={id}
          value={text}
          placeholder={field.placeholder ?? "Type and press Enter"}
          onChange={(e) => setText(e.target.value)}
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add();
            } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
          }}
        />
      )}
    </div>
  );
}

/** Wording with {{placeholders}}: a click puts one at the cursor, and the preview fills them with an example. */
function TemplateInput({ id, field, value, onChange, disabled }) {
  const ref = useRef(null);
  const [preview, setPreview] = useState(false);
  const insert = (name) => {
    const el = ref.current;
    const token = `{{${name}}}`;
    const at = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? at;
    onChange(value.slice(0, at) + token + value.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  };
  return (
    <div className="set-template">
      {preview ? (
        <div className="set-preview" aria-live="polite">
          {fillSample(value, field.sample)}
        </div>
      ) : (
        <textarea id={id} ref={ref} value={value} rows={field.rows ?? Math.min(10, Math.max(3, value.split("\n").length + 1))} maxLength={field.max ?? 4000} disabled={disabled} spellCheck onChange={(e) => onChange(e.target.value)} />
      )}
      <div className="set-template-bar">
        {(field.placeholders ?? []).map((p) => (
          <button key={p} type="button" className="set-ph" disabled={disabled || preview} onClick={() => insert(p)} title={field.placeholderHelp?.[p] ?? `Insert {{${p}}}`}>
            {`{{${p}}}`}
          </button>
        ))}
        <button type="button" className="adm-link set-preview-toggle" onClick={() => setPreview((v) => !v)}>
          {preview ? <EyeOff size={12} aria-hidden="true" /> : <Eye size={12} aria-hidden="true" />} {preview ? "Edit" : "Preview"}
        </button>
      </div>
    </div>
  );
}

/** A sub-field inside a list's row (compact: no label row). */
function Cell({ field, value, onChange, disabled }) {
  const id = useId();
  if (field.type === "toggle") return <input type="checkbox" role="switch" aria-label={field.label} checked={Boolean(value)} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />;
  if (field.type === "number") return <NumberInput id={id} field={field} value={value} onChange={onChange} disabled={disabled} />;
  if (field.type === "select") return <SelectInput id={id} field={field} value={value} onChange={onChange} disabled={disabled} />;
  if (field.type === "tags") return <input aria-label={field.label} value={(value ?? []).join(", ")} disabled={disabled} placeholder="a, b, c" onChange={(e) => onChange(e.target.value.split(",").map((t) => t.trim()).filter(Boolean))} />;
  // As many lines as it holds (two to six), so a row's whole text shows without scrolling.
  if (field.multiline || field.type === "template") return <textarea aria-label={field.label} rows={Math.min(6, Math.max(2, String(value ?? "").split("\n").length))} value={value ?? ""} maxLength={field.max} disabled={disabled} onChange={(e) => onChange(e.target.value)} />;
  return <input aria-label={field.label} value={value ?? ""} maxLength={field.max} disabled={disabled} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />;
}

/** Rows of sub-fields: add, remove and reorder. */
function ListInput({ id, field, value = [], onChange, disabled }) {
  const set = (i, key, v) => onChange(value.map((row, j) => (j === i ? { ...row, [key]: v } : row)));
  const move = (i, by) => {
    const next = [...value];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  // Only numbers and switches: they stay compact, a spacer takes the rest of the row and the row's buttons stay at its end.
  const compact = field.fields.every((f) => f.type === "number" || f.type === "toggle");
  const columns = field.fields.length + (compact ? 1 : 0) + (disabled ? 0 : 1);
  return (
    <div className="set-list" id={id}>
      <div className="set-list-scroll">
        <table>
          <thead>
            <tr>
              {field.fields.map((f) => (
                <th key={f.key} title={f.help} className={f.type === "number" || f.type === "toggle" ? "is-narrow" : undefined}>
                  {f.label ?? f.key}
                </th>
              ))}
              {compact && <th className="set-fill" aria-hidden="true" />}
              {!disabled && <th className="is-narrow" aria-label="Row actions" />}
            </tr>
          </thead>
          <tbody>
            {!value.length && (
              <tr>
                <td className="set-list-empty" colSpan={columns}>
                  None yet
                </td>
              </tr>
            )}
            {value.map((row, i) => (
              <tr key={i}>
                {field.fields.map((f) => (
                  <td key={f.key}>
                    <Cell field={f} value={row[f.key]} disabled={disabled || (f.locked && i < (field.default?.length ?? 0))} onChange={(v) => set(i, f.key, v)} />
                  </td>
                ))}
                {compact && <td className="set-fill" aria-hidden="true" />}
                {!disabled && (
                  <td className="set-row-actions">
                    <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp size={13} aria-hidden="true" />
                    </button>
                    <button type="button" aria-label="Move down" disabled={i === value.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDown size={13} aria-hidden="true" />
                    </button>
                    <button type="button" aria-label="Remove the row" disabled={value.length <= (field.min ?? 0)} onClick={() => onChange(value.filter((_r, j) => j !== i))}>
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!disabled && value.length < (field.max ?? 40) && (
        <button type="button" className="btn-small set-add" onClick={() => onChange([...value, defaultRow(field)])}>
          <Plus size={13} aria-hidden="true" /> {field.addLabel ?? "Add a row"}
        </button>
      )}
    </div>
  );
}

/** One field of a group, by its type. */
export function SettingField({ field, value, onChange, disabled = false }) {
  const id = useId();
  if (field.type === "toggle") {
    return (
      <div className="adm-field set-field is-toggle">
        <Toggle label={field.label ?? field.key} hint={field.help} checked={Boolean(value)} onChange={(v) => (disabled ? null : onChange(v))} />
      </div>
    );
  }
  const wide = ["list", "template", "tags"].includes(field.type) || field.multiline;
  return (
    <div className={`adm-field set-field${wide ? " is-wide" : ""}`}>
      <FieldTop id={id} field={field} value={value} onChange={onChange} disabled={disabled} />
      {field.type === "number" && <NumberInput id={id} field={field} value={value} onChange={onChange} disabled={disabled} />}
      {field.type === "select" && <SelectInput id={id} field={field} value={value} onChange={onChange} disabled={disabled} />}
      {field.type === "tags" && <TagsInput id={id} field={field} value={value} onChange={onChange} disabled={disabled} />}
      {field.type === "list" && <ListInput id={id} field={field} value={value} onChange={onChange} disabled={disabled} />}
      {field.type === "template" && <TemplateInput id={id} field={field} value={value ?? ""} onChange={onChange} disabled={disabled} />}
      {field.type === "text" &&
        (field.multiline ? (
          <textarea id={id} value={value ?? ""} maxLength={field.max} rows={field.rows ?? 3} disabled={disabled} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <input id={id} value={value ?? ""} maxLength={field.max} disabled={disabled} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
        ))}
      {field.help && (
        <div className="adm-field-foot">
          <small>{field.help}</small>
        </div>
      )}
    </div>
  );
}

/**
 * One settings group as a card: its fields, Save and Discard, and Reset to the defaults. A save in another console is
 * followed unless there are unsaved changes here. `editor` replaces the generic fields (Pages & tabs). `embedded`: the
 * group opened inside another card (Edit on an area's status card, see InlineSettings): no card of its own, Save,
 * Discard, Reset and Close at its foot, the first field focused as it opens (`autoFocus`), Escape and Close leave it
 * (`onClose`, asking first when there are unsaved changes) and `onDirty(dirty)` says whether it holds unsaved changes.
 */
export function SettingsGroup({ group, editor: Editor = null, embedded = false, autoFocus = false, onClose = null, onDirty = null }) {
  const { me } = useAccess();
  const admin = Boolean(me?.all);
  const [draft, setDraft] = useState(group.values);
  const [working, setWorking] = useState(null);
  const [errors, setErrors] = useState([]);
  const [toast, setToast] = useState(null);
  const base = useRef(group.values);
  const root = useRef(null);
  const dirtyListener = useRef(onDirty);
  dirtyListener.current = onDirty;
  useEffect(() => {
    if (same(base.current, group.values)) return;
    setDraft((d) => (same(d, base.current) ? group.values : d));
    base.current = group.values;
  }, [group.values]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);
  const dirty = !same(draft, group.values);
  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  useEffect(() => {
    dirtyListener.current?.(dirty);
  }, [dirty]);
  useEffect(() => () => dirtyListener.current?.(false), []);
  useEffect(() => {
    if (!autoFocus) return undefined;
    // After the group's editor has rendered its fields: the first one that takes input, else the group itself.
    const timer = setTimeout(() => {
      const at = root.current;
      if (!at) return;
      const target = [...at.querySelectorAll(FIELD_CONTROLS)].find((el) => el.offsetParent !== null || el.getClientRects().length) ?? at;
      target.focus();
      if (target === at) at.scrollIntoView({ block: "nearest", behavior: REDUCED_MOTION() ? "auto" : "smooth" });
    }, 0);
    return () => clearTimeout(timer);
  }, [autoFocus]);

  async function run(kind) {
    if (kind === "reset" && !window.confirm(`Put “${group.title}” back to the defaults? Every value changed here is lost.`)) return;
    setWorking(kind);
    setErrors([]);
    try {
      const next = kind === "save" ? await api.saveSettings(group.id, draft) : await api.resetSettings(group.id);
      base.current = next.values;
      setDraft(next.values);
      settingsStore.put(next);
      setToast(kind === "save" ? (group.apply === "restart" ? "Saved: applied when the app next starts." : "Saved: applied now, in every console.") : "Back to the defaults.");
    } catch (e) {
      setErrors(e.errors ?? [e.message]);
    } finally {
      setWorking(null);
    }
  }

  // A host that follows `onDirty` (useInlineEdit) asks once for all its groups; otherwise the group asks itself.
  const close = () => {
    if (!onClose || working) return;
    if (dirty && !onDirty && !window.confirm(`Close “${group.title}” without saving? The changes made here are lost.`)) return;
    onClose();
  };
  const meta = (
    <div className="set-meta">
      <span className={`chip ${group.apply === "restart" ? "chip-warn" : "chip-ok"}`}>{group.apply === "restart" ? "Applies when the app restarts" : "Applies at once"}</span>
      {group.applies === false && <span className="chip chip-muted">Another industry edition's</span>}
      {group.changed?.length > 0 ? <span className="chip chip-info">{group.changed.length} changed from the defaults</span> : <span className="chip chip-muted">The defaults</span>}
      {group.updatedAt && (
        <small>
          Last saved {when(group.updatedAt)}
          {group.updatedBy ? ` by ${group.updatedBy}` : ""}
        </small>
      )}
    </div>
  );
  const problems = errors.length > 0 && (
    <div className="banner-error" role="alert">
      {errors.map((e) => (
        <div key={e}>{e}</div>
      ))}
    </div>
  );
  const fields = Editor ? (
    <Editor group={group} draft={draft} set={set} disabled={!admin} />
  ) : (
    <div className="set-fields">
      {group.fields.map((f) => (
        <SettingField key={f.key} field={f} value={draft[f.key]} disabled={!admin} onChange={(v) => set(f.key, v)} />
      ))}
    </div>
  );
  const toastNote = toast && (
    <div className="adm-toast" role="status">
      <Check size={16} aria-hidden="true" /> {toast}
    </div>
  );

  if (embedded) {
    return (
      <section
        ref={root}
        tabIndex={-1}
        className={`set-group is-embedded${group.applies === false ? " is-other" : ""}`}
        aria-labelledby={`set-${group.id}`}
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !onClose || e.defaultPrevented) return;
          e.preventDefault();
          e.stopPropagation();
          close();
        }}
      >
        <header className="set-embed-head">
          <h4 id={`set-${group.id}`}>{group.title}</h4>
          {meta}
          {group.description && <p>{group.description}</p>}
        </header>
        {problems}
        {fields}
        {(admin || onClose) && (
          <footer className="set-embed-foot">
            {admin && (
              <>
                <button type="button" className="btn-primary" disabled={!dirty || Boolean(working)} onClick={() => run("save")}>
                  {working === "save" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!dirty || Boolean(working)}
                  onClick={() => {
                    setDraft(group.values);
                    setErrors([]);
                  }}
                >
                  <Undo2 size={14} aria-hidden="true" /> Discard
                </button>
                {dirty && (
                  <span className="adm-dirty">
                    <i aria-hidden="true" /> Unsaved
                  </span>
                )}
              </>
            )}
            <span className="set-embed-gap" />
            {admin && (group.changed?.length > 0 || group.updatedAt) && (
              <button type="button" className="adm-link" disabled={Boolean(working)} onClick={() => run("reset")}>
                <RotateCcw size={12} aria-hidden="true" /> Reset to the defaults
              </button>
            )}
            {onClose && (
              <button type="button" className="btn-secondary" disabled={Boolean(working)} onClick={close} title="Close (Esc)">
                <X size={14} aria-hidden="true" /> Close
              </button>
            )}
          </footer>
        )}
        {toastNote}
      </section>
    );
  }

  return (
    <section className={`set-group${group.applies === false ? " is-other" : ""}`} aria-labelledby={`set-${group.id}`}>
      <header className="set-group-head">
        <div>
          <h3 id={`set-${group.id}`}>{group.title}</h3>
          {group.description && <p>{group.description}</p>}
          {meta}
        </div>
        {admin && (
          <div className="set-actions">
            {dirty && (
              <span className="adm-dirty">
                <i aria-hidden="true" /> Unsaved
              </span>
            )}
            <button type="button" className="btn-secondary" disabled={!dirty || Boolean(working)} onClick={() => setDraft(group.values)}>
              <Undo2 size={14} aria-hidden="true" /> Discard
            </button>
            <button type="button" className="btn-primary" disabled={!dirty || Boolean(working)} onClick={() => run("save")}>
              {working === "save" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save
            </button>
          </div>
        )}
      </header>
      {problems}
      {fields}
      {admin && (group.changed?.length > 0 || group.updatedAt) && (
        <footer className="set-group-foot">
          <button type="button" className="adm-link" disabled={Boolean(working)} onClick={() => run("reset")}>
            <RotateCcw size={12} aria-hidden="true" /> Reset “{group.title}” to the defaults
          </button>
        </footer>
      )}
      {toastNote}
    </section>
  );
}

// What an opened group focuses first: a control that takes input (a field's "Default" link comes before its input).
const FIELD_CONTROLS = "input:not([type='hidden']):not(:disabled), select:not(:disabled), textarea:not(:disabled)";
const REDUCED_MOTION = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/**
 * Edit on one of an area's status cards (Communications, Microsoft Teams, Data & storage…): whether the card's settings
 * are open, the button that opens them (EditButton) and the place they open in (InlineSettings). Closing asks first
 * when a group holds unsaved changes, and gives the focus back to the button.
 */
export function useInlineEdit() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef(null);
  const dirty = useRef(new Set());
  const close = useCallback(() => {
    if (dirty.current.size && !window.confirm("Close without saving? The changes made here are lost.")) return false;
    dirty.current.clear();
    setOpen(false);
    requestAnimationFrame(() => button.current?.focus());
    return true;
  }, []);
  const toggle = useCallback(() => (open ? close() : setOpen(true)), [open, close]);
  const onDirty = useCallback((groupId, isDirty) => void (isDirty ? dirty.current.add(groupId) : dirty.current.delete(groupId)), []);
  return { open, id, button, toggle, close, onDirty, show: () => setOpen(true) };
}

/** The card's Edit button: opens its settings in place, and closes them again (its label stays; aria-expanded says which). */
export function EditButton({ edit, label = "Edit", className = "btn-secondary btn-small", disabled = false, describedBy }) {
  return (
    <button ref={edit.button} type="button" className={`${className} set-edit-toggle`} aria-expanded={edit.open} aria-controls={edit.id} aria-describedby={describedBy} disabled={disabled} title={edit.open ? "Close the settings" : undefined} onClick={edit.toggle} data-perm="*">
      <Pencil size={13} aria-hidden="true" /> {label}
    </button>
  );
}

/**
 * Where a card's settings groups open: each one's form, with Save, Discard, Reset and Close, the first field focused.
 * `editors`: a card's own editor for one of its groups ({ [group id]: Editor }, props as editors/*.jsx), else the group's.
 */
export function InlineSettings({ edit, groups, label = "Settings", editors = null }) {
  const shown = (groups ?? []).filter(Boolean);
  return (
    <div id={edit.id} className="set-inline" role="region" aria-label={label} hidden={!edit.open}>
      {edit.open &&
        shown.map((g, i) => (
          <Suspense key={g.id} fallback={<div className="aur-muted">Loading the settings…</div>}>
            <SettingsGroup group={g} editor={editors?.[g.id] ?? editorFor(g.id)} embedded autoFocus={i === 0} onClose={edit.close} onDirty={(d) => edit.onDirty(g.id, d)} />
          </Suspense>
        ))}
    </div>
  );
}

/** A card's line about its settings: how many differ from the defaults, and when they were saved and by whom. */
export function SavedNote({ groups, className = "set-saved-note" }) {
  const shown = (groups ?? []).filter(Boolean);
  if (!shown.length) return null;
  const changed = shown.reduce((n, g) => n + (g.changed?.length ?? 0), 0);
  const last = shown.filter((g) => g.updatedAt).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
  return (
    <small className={className}>
      {changed ? `${changed} setting${changed === 1 ? "" : "s"} changed in the app` : "The defaults"}
      {last ? ` · last saved ${when(last.updatedAt)}${last.updatedBy ? ` by ${last.updatedBy}` : ""}` : ""}
    </small>
  );
}

/** Admin › Pages & tabs: every page with a switch, and its tabs under it. */
function PagesTabs({ group, draft, set, disabled }) {
  const pagesField = group.fields.find((f) => f.key === "hiddenPages");
  const tabsField = group.fields.find((f) => f.key === "hiddenTabs");
  const pages = (pagesField?.options ?? []).map(optionOf);
  const tabsOf = useMemo(() => {
    const out = {};
    for (const o of (tabsField?.options ?? []).map(optionOf)) {
      const [page] = o.value.split(":");
      (out[page] ??= []).push({ value: o.value, label: o.label.split(" › ").slice(1).join(" › ") || o.label });
    }
    return out;
  }, [tabsField]);
  const hiddenPages = new Set(draft.hiddenPages);
  const hiddenTabs = new Set(draft.hiddenTabs);
  const togglePage = (id, shown) => set("hiddenPages", shown ? draft.hiddenPages.filter((p) => p !== id) : [...draft.hiddenPages, id]);
  const toggleTab = (ref, shown) => set("hiddenTabs", shown ? draft.hiddenTabs.filter((t) => t !== ref) : [...draft.hiddenTabs, ref]);
  return (
    <div className="set-pages">
      <p className="adm-note">
        <Info size={14} aria-hidden="true" /> Hiding a page or tab takes it out of the navigation, the search and every link for everyone, Global Administrators included. What people may read or change is still decided by their roles. Access management, Admin and About always stay.
      </p>
      <table className="set-pages-table">
        <thead>
          <tr>
            <th scope="col">Page</th>
            <th scope="col">Its tabs</th>
          </tr>
        </thead>
        <tbody>
          {pages.map((p) => {
            const shown = !hiddenPages.has(p.value);
            const tabs = tabsOf[p.value] ?? [];
            return (
              <tr key={p.value} className={shown ? undefined : "is-hidden"}>
                <td>
                  <Toggle label={p.label} hint={shown ? (tabs.length ? `${tabs.filter((t) => !hiddenTabs.has(t.value)).length} of ${tabs.length} tabs shown` : "Shown") : "Hidden for everyone"} checked={shown} onChange={(v) => (disabled ? null : togglePage(p.value, v))} />
                </td>
                <td>
                  {shown && tabs.length > 0 ? (
                    <div className="set-page-tabs">
                      {tabs.map((t) => (
                        <label key={t.value} className="adm-check">
                          <input type="checkbox" checked={!hiddenTabs.has(t.value)} disabled={disabled} onChange={(e) => toggleTab(t.value, e.target.checked)} />
                          {t.label}
                        </label>
                      ))}
                    </div>
                  ) : (
                    <span className="set-page-none">{shown ? "One page, no tabs" : "—"}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const EDITORS = { navigation: PagesTabs };

// A feature's own editor for a group (src/components/admin/editors/<group id>.jsx, props { group, draft, set, disabled })
// and its own panel above an area's groups (src/components/admin/areas/<area id>.jsx, props { area, groups }): found here
// by their file names, loaded when shown.
const EDITOR_FILES = import.meta.glob("./editors/*.jsx");
const AREA_FILES = import.meta.glob("./areas/*.jsx");
const lazies = new Map();
function lazyFile(files, key) {
  if (!files[key]) return null;
  if (!lazies.has(key)) lazies.set(key, lazy(files[key]));
  return lazies.get(key);
}
/** An area's id in Admin and in file names: "AI value & ROI" → "ai-value-roi". */
export const areaSlug = (area) => String(area).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** A group's own editor (src/components/admin/editors/<group id>.jsx), or null for the generic form. */
export const editorFor = (id) => EDITORS[id] ?? lazyFile(EDITOR_FILES, `./editors/${id}.jsx`);

/** The groups of one Admin area: its own panel first (when it has one), this edition's groups, the others folded away. */
export default function SettingsArea({ area, onNavigate = null }) {
  const { list, groups } = useSettingsState();
  if (!groups) return <div className="aur-muted">Loading the settings…</div>;
  const Panel = lazyFile(AREA_FILES, `./areas/${areaSlug(area)}.jsx`);
  // A group placed in a tab of its area's panel (Admin › AI control center) is shown there, not below it.
  const all = list.filter((g) => g.area === area);
  const mine = Panel ? all.filter((g) => !g.tab) : all;
  const here = mine.filter((g) => g.applies !== false);
  const other = mine.filter((g) => g.applies === false);
  if (!all.length && !Panel) return <div className="aur-muted">Nothing to set here.</div>;
  return (
    <div className="set-area">
      {Panel && (
        <Suspense fallback={<div className="aur-muted">Loading…</div>}>
          <Panel area={area} groups={all} onNavigate={onNavigate} />
        </Suspense>
      )}
      {here.map((g) => (
        <Suspense key={g.id} fallback={<div className="aur-muted">Loading…</div>}>
          <SettingsGroup group={g} editor={editorFor(g.id)} />
        </Suspense>
      ))}
      {other.length > 0 && (
        <details className="set-other">
          <summary>
            {other.length} more for other industry editions
          </summary>
          {other.map((g) => (
            <Suspense key={g.id} fallback={<div className="aur-muted">Loading…</div>}>
              <SettingsGroup group={g} editor={editorFor(g.id)} />
            </Suspense>
          ))}
        </details>
      )}
    </div>
  );
}
