import { useId, useState } from "react";
import { CircleAlert, CircleCheck, KeyRound, LoaderCircle, PencilLine, Trash2, Vault, X } from "lucide-react";
import { useAccess } from "../../access/accessStore.js";
import { reloadSecrets, secretsApi, showSecret, sourceChip, useSecrets, whenOf } from "./secretsApi.js";
import "./secrets.css";

const MAX_CHARS = 8000;
const DATA_STORAGE = "area:data-storage";

/**
 * One integration key or secret, write-only (Admin › Communications, Microsoft Teams, Connections, Data & storage):
 * where it comes from (set in the app and kept in Azure Key Vault, the deployment's, or missing) and when it last
 * changed, and for a Global Administrator Set / Replace (a password field, never filled in) and Remove. The value goes
 * to the server only: nothing here reads it back. Without a vault it says where to connect one.
 *
 * Props: `name` (the variable, e.g. INFOBIP_API_KEY); `label` and `help` (else the catalogue's); `compact` (one line,
 * for a card's facts); `needed` (whether the app needs it now, else the catalogue's: a missing one is a warning);
 * `onNavigate` (Admin's navigation, for the link to Data & storage); `noVaultLink` (the parent says once that there is no
 * vault yet, e.g. the Key Vault card or a list of fields: no chip or link on each field); `source` / `present` (what the
 * parent's own status says, shown to people who are not Global Administrators: they may not read the secrets).
 */
export default function SecretField({ name, label = null, help = null, compact = false, needed = null, onNavigate = null, noVaultLink = false, source: knownSource = null, present = null }) {
  const admin = Boolean(useAccess().me?.all);
  const { view, error, loading } = useSecrets(name, { enabled: admin });
  const uid = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [working, setWorking] = useState(null);
  const [notice, setNotice] = useState(null);

  const entry = admin ? (view?.secrets?.find((s) => s.name === name) ?? null) : null;
  const vault = admin ? (view?.vault ?? null) : null;
  const title = label ?? entry?.label ?? name;
  const used = needed ?? entry?.used ?? true;
  const source = entry?.source ?? knownSource ?? (present == null ? null : present ? "set" : "missing");
  const reading = admin && !view && (loading || !error);
  const [tone, words] = reading ? ["chip-muted", "Reading…"] : source === "set" ? ["chip-ok", "Set"] : sourceChip(source, used);
  const inApp = source === "app";
  const canKeep = Boolean(entry);
  const last = lastChange(entry);
  const about = help ?? entry?.purpose ?? null;

  function open() {
    setNotice(null);
    setDraft("");
    setEditing(true);
  }

  function close() {
    setDraft("");
    setEditing(false);
  }

  async function save(event) {
    event.preventDefault();
    const value = draft.trim();
    if (!value || working) return;
    setWorking("set");
    setNotice(null);
    try {
      const { secret } = await secretsApi.set(name, value);
      showSecret(secret);
      setDraft("");
      setEditing(false);
      setNotice({ ok: true, text: inApp ? "Replaced in Key Vault: the app uses the new value now." : "Saved in Key Vault: the app uses it now." });
      reloadSecrets();
    } catch (e) {
      setNotice({ ok: false, text: e.message });
    } finally {
      setWorking(null);
    }
  }

  async function remove() {
    const after = entry?.inDeployment ? `The deployment's value (${name}) applies again.` : "Nothing else sets it: what uses it stops working until it is set again.";
    if (!window.confirm(`Remove the ${title} from Key Vault?\n\n${after}`)) return;
    setWorking("remove");
    setNotice(null);
    try {
      const { secret } = await secretsApi.remove(name);
      showSecret(secret);
      close();
      setNotice({ ok: true, text: entry?.inDeployment ? "Removed from Key Vault: the deployment's value applies." : "Removed from Key Vault." });
      reloadSecrets();
    } catch (e) {
      setNotice({ ok: false, text: e.message });
    } finally {
      setWorking(null);
    }
  }

  const vaultLink = noVaultLink ? null : onNavigate ? (
    <button type="button" className="adm-link" onClick={() => onNavigate("admin", DATA_STORAGE)}>
      Connect a Key Vault in Admin › Data &amp; storage
    </button>
  ) : (
    <a className="adm-link" href={`/?view=admin&section=${DATA_STORAGE}`}>
      Connect a Key Vault in Admin › Data &amp; storage
    </a>
  );

  let actions = null;
  if (admin && view) {
    if (!vault?.configured) {
      // With noVaultLink the parent says once that there is no vault yet: nothing more on each field.
      actions = noVaultLink ? null : (
        <span className="sec-novault">
          <span className="chip chip-muted">
            <Vault size={12} aria-hidden="true" /> Key Vault not set up
          </span>
          {vaultLink}
        </span>
      );
    } else if (!canKeep) {
      actions = <small className="sec-why">Set with the deployment only: the app keeps the integrations' keys, not this one.</small>;
    } else if (!editing) {
      actions = (
        <span className="sec-actions">
          <button type="button" className="btn-secondary sec-btn" onClick={open} disabled={Boolean(working)} data-perm="*" aria-label={`${inApp ? "Replace" : "Set"} the ${title}`}>
            <PencilLine size={14} aria-hidden="true" /> {inApp ? "Replace" : "Set"}
          </button>
          {inApp && (
            <button type="button" className="btn-secondary sec-btn is-danger" onClick={remove} disabled={Boolean(working)} data-perm="*" aria-label={`Remove the ${title} from Key Vault`}>
              {working === "remove" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />} Remove
            </button>
          )}
        </span>
      );
    }
  }

  const chip = (
    <span className={`chip ${tone}`} title={last ?? undefined}>
      {words}
    </span>
  );

  return (
    <div className={`sec-field${compact ? " is-compact" : ""}${editing ? " is-editing" : ""}`} data-secret={name}>
      <div className="sec-row">
        <KeyRound size={compact ? 13 : 15} className="sec-icon" aria-hidden="true" />
        <span className="sec-title">
          <strong>{title}</strong>
          {title !== name && <code>{name}</code>}
        </span>
        {chip}
        {compact && actions}
      </div>
      {!compact && about && <p className="sec-help">{about}</p>}
      {!compact && (last || actions) && (
        <div className="sec-meta">
          {last && <span>{last}</span>}
          {actions}
        </div>
      )}
      {admin && vault?.configured && vault.ok === false && vault.error && !compact && (
        <p className="sec-warn" role="status">
          <CircleAlert size={13} aria-hidden="true" /> Key Vault: {vault.error}
        </p>
      )}
      {editing && (
        <form className="sec-form" onSubmit={save}>
          <label className="sec-label" htmlFor={`${uid}-value`}>
            {inApp ? `The new value of the ${title}` : `The ${title}`}
          </label>
          <div className="sec-form-row">
            <input
              id={`${uid}-value`}
              type="password"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={MAX_CHARS}
              autoComplete="new-password"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={name === "AGENT365_SECRETS" ? '{"<blueprint app ID>": "<its client secret>"}' : inApp ? "The new value" : "Paste the value"}
              aria-describedby={`${uid}-hint`}
              autoFocus
            />
            <span className="sec-form-buttons">
              <button type="submit" className="btn-primary sec-btn" disabled={!draft.trim() || Boolean(working)} data-perm="*">
                {working === "set" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Vault size={14} aria-hidden="true" />} Save in Key Vault
              </button>
              <button type="button" className="btn-secondary sec-btn" onClick={close} disabled={working === "set"}>
                <X size={14} aria-hidden="true" /> Cancel
              </button>
            </span>
          </div>
          <small className="sec-hint" id={`${uid}-hint`}>
            Kept in Azure Key Vault and used at once{source === "deployment" ? ", in place of the deployment's" : ""}. Nobody can read it back, here or anywhere in the app.
          </small>
        </form>
      )}
      {notice && (
        <p className={`sec-notice ${notice.ok ? "is-ok" : "is-bad"}`} role={notice.ok ? "status" : "alert"}>
          {notice.ok ? <CircleCheck size={13} aria-hidden="true" /> : <CircleAlert size={13} aria-hidden="true" />} {notice.text}
        </p>
      )}
      {admin && error && !view && !compact && (
        <p className="sec-warn" role="status">
          <CircleAlert size={13} aria-hidden="true" /> Could not read where the secrets come from: {error}
        </p>
      )}
    </div>
  );
}

/** "Set in the app 27 Nov, 21:40 by Aisha", "Removed from the app …", or null. */
function lastChange(entry) {
  if (!entry) return null;
  if (entry.source === "app" && entry.updatedAt) return `Set in the app ${whenOf(entry.updatedAt)}${entry.updatedBy ? ` by ${entry.updatedBy}` : ""}`;
  if (entry.removedAt) return `Removed from the app ${whenOf(entry.removedAt)}${entry.removedBy ? ` by ${entry.removedBy}` : ""}`;
  return null;
}
