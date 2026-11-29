import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Check, CircleAlert, CircleCheck, CircleX, LoaderCircle, RefreshCw, Save, Undo2 } from "lucide-react";
import { api } from "../../../../api.js";
import { useAccess } from "../../../access/accessStore.js";
import { settingsStore } from "../../../shell/settingsStore.js";
import { clock, money, ms, tokens, unsavedChanges, useAiLive, when } from "./aiApi.js";
import "./config.css";

/**
 * What the AI control center's configuration tabs share (Workloads, Models, Budget, Prices, Voice, Governance): reading
 * the figures again as they change, a draft of settings that follows saves made elsewhere, one Save / Discard bar per
 * tab, confirmations, fields, cards, and a model's test and headroom.
 */

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj?.[k]]));
const REASONING = /^(gpt-?[5-9]|o\d)/i;
/** A model's kind from its name, as the server reads it: GPT-5 and later and the o-series reason before they answer. */
export const kindOfName = (name) => (REASONING.test(String(name ?? "")) ? "reasoning" : "standard");
export const DEFAULT_CURRENCY = { code: "QAR", qarPerUsd: 3.64 };
export const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return String(url ?? "").replace(/^https?:\/\//, "").replace(/\/.*$/, "") || null;
  }
};
/** Lower-case letters, digits and dashes from a name: "GPT-4.1 mini" → "gpt-4-1-mini". */
export const slugOf = (name, max = 40) =>
  String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/, "");

/** A Global Administrator: the only one who changes these settings. */
export const useAdmin = () => Boolean(useAccess().me?.all);

/** Why a read failed, in words. */
export function failure(error) {
  if (!error) return null;
  if (error.status === 403) return "Only Global Administrators may see this.";
  if (error.status === 404) return "This server doesn't offer it yet (HTTP 404): it comes with the app's update.";
  return error.message;
}

/**
 * One of the AI control center's figures (an aiApi call), read again whenever the AI figures or a setting change:
 * { data, error, loading, reload }. What was read stays shown while it is read again; `reload(...args)` passes its
 * arguments to the call (e.g. a refresh from Azure).
 */
export function useAiData(load, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const run = useRef(0);
  // The caller names what the read depends on.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const read = useCallback(load, deps);
  const reload = useCallback((...args) => {
    const n = ++run.current;
    setState((s) => ({ ...s, loading: true }));
    return read(...args).then(
      (data) => n === run.current && setState({ data, error: null, loading: false }),
      (error) => n === run.current && setState((s) => ({ data: s.data, error, loading: false })),
    );
  }, [read]);
  useEffect(() => {
    reload();
  }, [reload]);
  useAiLive(reload);
  return { ...state, reload };
}

/** The currency amounts are shown in: the server's (with its exchange rate), else the budget's choice. */
export function currencyOf(...sources) {
  for (const s of sources) if (s?.code) return { ...DEFAULT_CURRENCY, ...s };
  return DEFAULT_CURRENCY;
}

/**
 * An editable copy of `base` (what is saved): while it has no changes of its own it follows a save made elsewhere.
 * { draft, setDraft, dirty, discard }.
 */
export function useDraft(base) {
  const [draft, setDraft] = useState(base);
  const last = useRef(base);
  useEffect(() => {
    if (same(last.current, base)) return;
    const was = last.current;
    last.current = base;
    setDraft((d) => (same(d, was) ? base : d));
  }, [base]);
  return { draft, setDraft, dirty: base != null && !same(draft, base), discard: () => setDraft(base) };
}

/**
 * Saves settings groups ([[id, values], …]; a partial save keeps the other keys) one after the other, puts what the
 * server returns into every console's copy at once, and keeps its refusals and a short confirmation.
 */
export function useSaver() {
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState([]);
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);
  const save = useCallback(async (parts, message = "Saved: applied now, in every console.") => {
    setSaving(true);
    setErrors([]);
    try {
      for (const [id, values] of parts) settingsStore.put(await api.saveSettings(id, values));
      setToast(message);
      return true;
    } catch (e) {
      setErrors(e.errors?.length ? e.errors : [e.message]);
      return false;
    } finally {
      setSaving(false);
    }
  }, []);
  return { saving, errors, setErrors, toast, setToast, save };
}

/** A short confirmation at the bottom of the screen. */
export function Toast({ text }) {
  if (!text) return null;
  return (
    <div className="adm-toast" role="status">
      <Check size={16} aria-hidden="true" /> {text}
    </div>
  );
}

/**
 * The tab's one Save / Discard bar: quiet while everything is saved, kept in view (sticky) with what changed while
 * there are changes. The server's refusals show above it.
 */
export function SaveBar({ dirty, saving, errors = [], onSave, onDiscard, changes, saved, admin = true, toast }) {
  const key = useId();
  // The shell asks before another tab replaces unsaved changes, and the browser before the page is left.
  useEffect(() => {
    unsavedChanges.set(key, Boolean(dirty && admin));
    if (!dirty || !admin) return () => unsavedChanges.set(key, false);
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      unsavedChanges.set(key, false);
      window.removeEventListener("beforeunload", warn);
    };
  }, [key, dirty, admin]);
  if (!admin) {
    return (
      <p className="aicf-savebar is-readonly">
        <CircleAlert size={14} aria-hidden="true" /> Only Global Administrators change these settings.
      </p>
    );
  }
  return (
    <>
      {errors.length > 0 && (
        <div className="banner-error aicf-errors" role="alert">
          <strong>Not saved:</strong>
          <ul>
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      <div className={`aicf-savebar${dirty ? " is-dirty" : ""}`} role="region" aria-label="Save or discard the changes">
        <span className="aicf-savebar-state" aria-live="polite">
          {dirty ? (
            <>
              <i className="aicf-pulse" aria-hidden="true" /> <strong>{changes || "Unsaved changes"}</strong>
            </>
          ) : (
            <>
              <CircleCheck size={14} aria-hidden="true" /> {saved || "Everything here is saved"}
            </>
          )}
        </span>
        <span className="aicf-savebar-actions">
          <button type="button" className="btn-secondary" disabled={!dirty || saving} onClick={onDiscard}>
            <Undo2 size={14} aria-hidden="true" /> Discard
          </button>
          <button type="button" className="btn-primary" disabled={!dirty || saving} onClick={onSave}>
            {saving ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save
          </button>
        </span>
      </div>
      <Toast text={toast} />
    </>
  );
}

/** When a group was last saved, and by whom. */
export const savedLine = (group) => (group?.updatedAt ? `Last saved ${when(group.updatedAt)}${group.updatedBy ? ` by ${group.updatedBy}` : ""}` : "On the defaults");

/**
 * A confirmation in a modal dialog: `const [dialog, ask] = useConfirm()`, render `{dialog}`, then
 * `await ask({ title, body, confirm, tone, input })` → false, true, or { value } with an input.
 */
export function useConfirm() {
  const [request, setRequest] = useState(null);
  const ask = useCallback((options) => new Promise((resolve) => setRequest({ ...options, resolve })), []);
  const dialog = request ? (
    <ConfirmDialog
      {...request}
      onClose={(value) => {
        request.resolve(value);
        setRequest(null);
      }}
    />
  ) : null;
  return [dialog, ask];
}

function ConfirmDialog({ title, body, confirm = "Confirm", cancel = "Cancel", tone = "primary", icon: Icon = null, input = null, onClose }) {
  const ref = useRef(null);
  const id = useId();
  const [text, setText] = useState(input?.value ?? "");
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const finish = (value) => {
    if (ref.current?.open) ref.current.close();
    onClose(value);
  };
  return (
    <dialog
      ref={ref}
      className={`aicf-dialog is-${tone}`}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onCancel={(e) => {
        e.preventDefault();
        finish(false);
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          finish(input ? { value: text.trim() } : true);
        }}
      >
        <header>
          {Icon && (
            <span className="aicf-dialog-mark" aria-hidden="true">
              <Icon size={18} />
            </span>
          )}
          <h3 id={`${id}-title`}>{title}</h3>
        </header>
        <div className="aicf-dialog-body" id={`${id}-body`}>
          {body}
        </div>
        {input && (
          <div className="aicf-field">
            <label htmlFor={`${id}-input`}>{input.label}</label>
            <input id={`${id}-input`} value={text} maxLength={input.max ?? 200} placeholder={input.placeholder} onChange={(e) => setText(e.target.value)} aria-describedby={input.hint ? `${id}-hint` : undefined} />
            {input.hint && <small id={`${id}-hint`}>{input.hint}</small>}
          </div>
        )}
        <footer>
          <button type="button" className="btn-secondary" onClick={() => finish(false)}>
            {cancel}
          </button>
          {/* The decision is the person's: the confirming button takes the focus, Esc or Cancel leave things as they are. */}
          <button type="submit" className={tone === "danger" ? "btn-danger" : "btn-primary"} autoFocus={!input}>
            {confirm}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

/** A card of the tab: its mark, title, one line on what it is, actions, then its content. */
export function Card({ icon: Icon, title, sub, actions, children, tone, className = "", id, headingLevel = 3 }) {
  const hid = useId();
  const H = `h${headingLevel}`;
  return (
    <section className={`aicf-card${tone ? ` is-${tone}` : ""}${className ? ` ${className}` : ""}`} aria-labelledby={hid} id={id}>
      <header className="aicf-card-head">
        {Icon && (
          <span className="aicf-mark" aria-hidden="true">
            <Icon size={17} />
          </span>
        )}
        <div className="aicf-card-title">
          <H id={hid}>{title}</H>
          {sub && <p>{sub}</p>}
        </div>
        {actions && <div className="aicf-card-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** A figure with its label and a line under it. */
export function Stat({ label, value, sub, tone, icon: Icon }) {
  return (
    <div className={`aicf-stat${tone ? ` is-${tone}` : ""}`}>
      <span className="aicf-stat-label">
        {Icon && <Icon size={13} aria-hidden="true" />} {label}
      </span>
      <strong>{value}</strong>
      {sub && <small>{sub}</small>}
    </div>
  );
}

/** A state as a chip: its icon and words (never the colour alone). */
export function Chip({ tone = "muted", icon: Icon, children, title }) {
  return (
    <span className={`chip chip-${tone} aicf-chip`} title={title}>
      {Icon && <Icon size={12} aria-hidden="true" />}
      {children}
    </span>
  );
}

/** A labelled control with a one-line hint: `children({ id, describedBy })` draws the control. */
export function Field({ label, hint, wide = false, className = "", children, aside = null }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={`aicf-field${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`}>
      <div className="aicf-field-top">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      {children({ id, describedBy: hintId })}
      {hint && <small id={hintId}>{hint}</small>}
    </div>
  );
}

/** A number that may be emptied while it is typed (it goes back to the last number when left empty), with its unit. */
export function NumberBox({ id, value, onChange, min, max, step = 1, unit, disabled = false, describedBy, label, wide = false }) {
  const shown = value === "" || value == null ? "" : String(value);
  const [text, setText] = useState(shown);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setText(shown);
  }, [shown]);
  const n = Number(text);
  const out = text !== "" && (!Number.isFinite(n) || (min != null && n < min) || (max != null && n > max));
  return (
    <span className={`aicf-number${wide ? " is-wide" : ""}`}>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        value={text}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        aria-label={label}
        aria-describedby={describedBy}
        aria-invalid={out || undefined}
        onFocus={() => (editing.current = true)}
        onBlur={() => {
          editing.current = false;
          if (text.trim() === "") setText(shown);
        }}
        onChange={(e) => {
          setText(e.target.value);
          const next = Number(e.target.value);
          if (e.target.value !== "" && Number.isFinite(next)) onChange(next);
        }}
      />
      {unit && <small>{unit}</small>}
    </span>
  );
}

/** An on/off switch with its words (or a name for screen readers only). */
export function Switch({ checked, onChange, label, hideLabel = false, disabled = false, describedBy, id }) {
  return (
    <label className={`aicf-switch${disabled ? " is-disabled" : ""}`}>
      <input id={id} type="checkbox" role="switch" checked={Boolean(checked)} disabled={disabled} aria-describedby={describedBy} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
      <span className={hideLabel ? "aicf-sr" : undefined}>{label}</span>
    </label>
  );
}

/** A read that failed or is under way, with a way to try again. */
export function LoadState({ error, loading, what, onRetry }) {
  if (error) {
    return (
      <div className="aicf-load is-error" role="alert">
        <CircleAlert size={16} aria-hidden="true" />
        <span>
          Could not read {what}: {failure(error)}
        </span>
        {onRetry && (
          <button type="button" className="btn-small" onClick={onRetry} disabled={loading}>
            {loading ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />} Try again
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="aicf-load" role="status">
      <LoaderCircle size={16} className="spin" aria-hidden="true" /> Reading {what}…
    </div>
  );
}

/** Money as aiApi formats it, but an amount too small to show reads "under QAR 0.001", never as nothing. */
export function cash(usd, currency) {
  const shown = money(usd, currency);
  const value = Number(usd) || 0;
  return value > 0 && /^\D+ 0\.000$/.test(shown) ? `under ${shown.replace(/0\.000$/, "0.001")}` : shown;
}

/** What a model's test answered: whether it did, how fast, which model, what it used and cost. */
export function TestResult({ result, currency }) {
  if (!result) return null;
  if (result === "running") {
    return (
      <p className="aicf-test is-running" role="status">
        <LoaderCircle size={14} className="spin" aria-hidden="true" /> Asking it for a one-word answer with the app's identity…
      </p>
    );
  }
  const Icon = result.ok ? CircleCheck : CircleX;
  return (
    <div className={`aicf-test ${result.ok ? "is-ok" : "is-bad"}`} role="status">
      <p className="aicf-test-head">
        <Icon size={15} aria-hidden="true" />
        <strong>{result.ok ? "It answered" : "It did not answer"}</strong>
        {result.ms != null && <span>in {ms(result.ms)}</span>}
        {result.model && <code>{result.model}</code>}
      </p>
      {result.ok && (
        <p className="aicf-test-facts">
          {result.text ? <span>“{String(result.text).slice(0, 80)}”</span> : null}
          {result.input != null && (
            <span>
              {tokens(result.input)} tokens in · {tokens(result.output)} out
            </span>
          )}
          {result.cost > 0 && <span>{cash(result.cost, currency)}</span>}
        </p>
      )}
      {!result.ok && result.detail && <small>{result.detail}</small>}
    </div>
  );
}

/** A deployment's rate-limit room from Azure's last answer: tokens and requests left this minute. */
export function Headroom({ headroom, compact = false }) {
  if (!headroom) return <span className="aicf-muted">Shown after its next call</span>;
  const rows = [
    ["Tokens", headroom.tokens, headroom.limitTokens],
    ["Requests", headroom.requests, headroom.limitRequests],
  ].filter(([, left]) => left != null);
  if (!rows.length) return <span className="aicf-muted">Azure did not say</span>;
  return (
    <div className={`aicf-headroom${compact ? " is-compact" : ""}`}>
      {rows.map(([label, left, limit]) => {
        const share = limit ? Math.max(0, Math.min(1, left / limit)) : null;
        const tone = share == null ? "" : share < 0.1 ? " is-bad" : share < 0.3 ? " is-warn" : " is-ok";
        return (
          <div key={label} className={`aicf-headroom-row${tone}`}>
            <span>{label}</span>
            <span className="aicf-bar" aria-hidden="true">
              <i style={{ width: `${Math.round((share ?? 1) * 100)}%` }} />
            </span>
            <b>
              {tokens(left)}
              {limit ? ` of ${tokens(limit)}` : ""} left
            </b>
          </div>
        );
      })}
      <small>Per minute, as of {clock(headroom.at)}</small>
    </div>
  );
}

/** Opens another section of Admin through its entry in Admin's list (else the app opens at that section). */
export function openAdminSection(section) {
  const entry = document.getElementById(`adm-tab-${section}`);
  if (entry) {
    entry.click();
    entry.scrollIntoView?.({ block: "nearest" });
    entry.focus?.();
    return;
  }
  window.location.assign(`/?view=admin&section=${encodeURIComponent(section)}`);
}

/** A link to another section of Admin (a plain link too: it opens in a new tab with Ctrl or the middle button). */
export function AdminLink({ section, className = "btn-secondary", children, title }) {
  return (
    <a
      href={`/?view=admin&section=${encodeURIComponent(section)}`}
      className={`${className} aicf-a`}
      title={title}
      onClick={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        openAdminSection(section);
      }}
    >
      {children}
    </a>
  );
}

/** Scrolls to and highlights the element a tab was opened for, once it is drawn. */
export function useReveal(ready, key) {
  const [lit, setLit] = useState(null);
  useEffect(() => {
    if (!ready || !key) return undefined;
    let timer = null;
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector(`[data-reveal="${CSS.escape(key)}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      el.focus?.({ preventScroll: true });
      setLit(key);
      timer = setTimeout(() => setLit(null), 2600);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [ready, key]);
  return lit;
}
