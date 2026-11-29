import { useCallback, useEffect, useId, useState } from "react";
import { CircleAlert, CircleCheck, CircleX, KeyRound, LoaderCircle, LockKeyhole, RefreshCw, SearchCheck, ShieldCheck, TriangleAlert, Undo2 } from "lucide-react";
import { apiRequest, liveBus } from "../../../../api.js";
import { useAccess } from "../../../access/accessStore.js";
import { EditButton, InlineSettings, SavedNote, SettingField, useInlineEdit } from "../../SettingsForm.jsx";
import SecretField from "../../secrets/SecretField.jsx";
import { useSecrets } from "../../secrets/secretsApi.js";
import "./platform.css";

/**
 * What Admin's platform areas share (AI services, Data & storage, Organisation, Copilot & MCP sign-in; the settings are
 * server/platform-config.js's groups): how they stand, each status card's settings edited in place (Edit) with a check
 * of the saved ones, the restart that applies the settings the app builds on as it starts, a check with the app's
 * identity of what the form holds, the keys and secrets set in the app (kept in Key Vault) and what stays in the
 * deployment by design.
 */

const STATUS = "/api/admin/platform-config";
// After these the settings may stand differently: a save (here or in another console), a key set or removed, restart
// news, a reconnect.
const EVENTS = ["settings.updated", "secrets.updated", "platform.restart", "resync"];
const FOLLOWED = /^(platform|organisation|secrets)\./;
export const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null);

/** How the platform settings stand, read again after every change that may move them. */
export function usePlatformStatus() {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(
    () =>
      apiRequest(STATUS).then(
        (next) => {
          setView(next);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    load();
    let timer = null;
    const again = (event) => {
      if (event.type === "settings.updated" && !FOLLOWED.test(String(event.detail?.id ?? ""))) return;
      clearTimeout(timer);
      timer = setTimeout(load, 300);
    };
    for (const type of EVENTS) liveBus.addEventListener(type, again);
    return () => {
      clearTimeout(timer);
      for (const type of EVENTS) liveBus.removeEventListener(type, again);
    };
  }, [load]);
  // While a restart waits for calls to end, the count of calls moves without any other news.
  const waiting = Boolean(view?.restart?.requested);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [waiting, load]);
  return { view, error, load };
}

/** A Global Administrator: the only one who saves, checks and restarts. */
export const useAdmin = () => Boolean(useAccess().me?.all);

/** The identity every service is reached with: the app's own, no keys. */
export function IdentityNote({ identity, children }) {
  return (
    <p className="adm-note">
      <ShieldCheck size={14} aria-hidden="true" />
      <span>
        The app reaches these services with its own identity ({identity.kind}
        {identity.clientId && (
          <>
            {" "}
            · app ID <code>{identity.clientId}</code>
          </>
        )}
        {identity.tenantId && (
          <>
            {" "}
            · tenant <code>{identity.tenantId}</code>
          </>
        )}
        ): no keys or passwords are kept. {children}
      </span>
    </p>
  );
}

/** Saved settings that apply when the app restarts, and the restart itself (the hosted app only, never during a call). */
export function RestartBanner({ restart, onDone }) {
  const admin = useAdmin();
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState(null);
  if (!restart || (!restart.pending.length && !restart.requested)) {
    return notice ? (
      <div className="adm-banner plat-restart" role="status">
        {notice}
      </div>
    ) : null;
  }

  async function act(method) {
    if (method === "POST" && !window.confirm("Restart the app now to apply the saved settings? A call or avatar conversation in progress is not cut off: the restart waits for it. Every console reconnects by itself within about a minute.")) return;
    setWorking(true);
    try {
      const result = await apiRequest(`${STATUS}/restart`, { method });
      setNotice(result.message);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setWorking(false);
      onDone?.();
    }
  }

  const waiting = restart.requested && restart.waiting;
  return (
    <div className="adm-banner plat-restart" role="status">
      <TriangleAlert size={14} aria-hidden="true" />
      <div className="plat-restart-text">
        {restart.requested ? (
          <strong>
            {waiting ? `The app restarts as soon as ${restart.calls === 1 ? "the call in progress has" : `the ${restart.calls} calls in progress have`} ended${restart.by ? ` (asked by ${restart.by})` : ""}.` : "Restarting: every console reconnects by itself in about a minute."}
          </strong>
        ) : (
          <>
            <strong>Saved, applied when the app restarts:</strong>
            <ul>
              {restart.pending.map((p) => (
                <li key={p.id}>
                  {p.title} ({p.area}): {p.changes.map((c) => `${c.label} ${c.from} → ${c.to}`).join("; ")}
                </li>
              ))}
            </ul>
            {!restart.automatic && <small>This server does not restart itself: restart it to apply them.</small>}
          </>
        )}
        {notice && <small>{notice}</small>}
      </div>
      {admin && !restart.requested && restart.automatic && (
        <button type="button" className="btn-primary" disabled={working} onClick={() => act("POST")} data-perm="*">
          {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />} Restart now
        </button>
      )}
      {admin && waiting && (
        <button type="button" className="btn-secondary" disabled={working} onClick={() => act("DELETE")} data-perm="*">
          <Undo2 size={14} aria-hidden="true" /> Don't restart
        </button>
      )}
    </div>
  );
}

/** A check's findings: each service named, whether it answered, and what to do when it did not. */
export function CheckResults({ result }) {
  if (!result) return null;
  const tone = result.ok ? "is-ok" : result.ok === false ? "is-bad" : "is-warn";
  return (
    <div className={`adm-int-test plat-test ${tone}`} role="status" data-raw>
      {result.checks.map((c, i) => {
        const Icon = c.ok ? CircleCheck : c.ok === false ? CircleX : CircleAlert;
        return (
          <div key={i} className={`adm-int-check ${c.ok ? "is-ok" : c.ok === false ? "is-bad" : "is-warn"}`}>
            <Icon size={15} aria-hidden="true" />
            <span>
              <strong>{c.label}</strong> · {c.detail}
              {c.advice && <em>{c.advice}</em>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Checks what the form holds (before it is saved) with the app's identity. */
export function CheckBar({ group, draft, label = "Check" }) {
  const admin = useAdmin();
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(group.values);

  async function run() {
    setWorking(true);
    setResult(null);
    try {
      setResult(await apiRequest(`${STATUS}/check`, { method: "POST", body: JSON.stringify({ group: group.id, values: draft }) }));
    } catch (error) {
      setResult({ ok: false, checks: (error.errors ?? [error.message]).map((detail) => ({ label: "Not checked", ok: false, detail })) });
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="plat-check">
      <div className="plat-check-row">
        <button type="button" className="btn-secondary" disabled={!admin || working} onClick={run} data-perm="*">
          {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <SearchCheck size={14} aria-hidden="true" />} {label}
        </button>
        <small>{dirty ? "Checks what is entered above, before it is saved, with the app's own identity." : "Checks the saved settings with the app's own identity."}</small>
      </div>
      <CheckResults result={result} />
    </div>
  );
}

/** A group's own fields, as Admin shows them, with a check of what they hold (src/components/admin/editors/platform.*.jsx). */
export function CheckedFields({ group, draft, set, disabled }) {
  return (
    <>
      <div className="set-fields">
        {group.fields.map((f) => (
          <SettingField key={f.key} field={f} value={draft[f.key]} disabled={disabled} onChange={(v) => set(f.key, v)} />
        ))}
      </div>
      <CheckBar group={group} draft={draft} />
    </>
  );
}

const STATES = { ready: ["chip-ok", "Ready"], attention: ["chip-warn", "Needs attention"], off: ["chip-muted", "Off"], pending: ["chip-info", "Waiting for a restart"] };

/** A check of a group's saved settings with the app's identity (server/routes/platform-config.js checks these groups). */
function useSavedCheck(group) {
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState(null);
  const clear = useCallback(() => setResult(null), []);
  async function run() {
    setWorking(true);
    setResult(null);
    try {
      setResult(await apiRequest(`${STATUS}/check`, { method: "POST", body: JSON.stringify({ group: group.id, values: group.values }) }));
    } catch (error) {
      setResult({ ok: false, checks: (error.errors ?? [error.message]).map((detail) => ({ label: "Not checked", ok: false, detail })) });
    } finally {
      setWorking(false);
    }
  }
  return { working, result, run, clear };
}

/**
 * A service's state as a card: how it stands and its facts, and, with `groups`, its settings: Edit opens them in the
 * card (Save, Discard, Reset; the card spans the row while open). `check`: the group whose saved settings Check tests
 * with the app's identity. `actions`: more buttons for the card's row.
 */
export function ServiceCard({ icon: Icon, title, state, summary, facts, groups = null, editors = null, check = null, actions = null, editLabel = "Edit", className = "", children }) {
  const [chip, label] = STATES[state] ?? ["chip-muted", "Not set up"];
  const admin = useAdmin();
  const titleId = useId();
  const shown = (groups ?? []).filter(Boolean);
  const edit = useInlineEdit();
  const checked = shown.find((g) => g.id === check) ?? null;
  const test = useSavedCheck(checked ?? { id: check, values: {} });
  const { clear } = test;
  // A check of the saved settings says nothing once they are being changed: it goes as the settings open.
  useEffect(() => {
    if (edit.open) clear();
  }, [edit.open, clear]);
  const row = shown.length > 0 || checked || actions;
  return (
    <section className={`adm-int-card plat-card is-${state}${edit.open ? " set-editing" : ""}${className ? ` ${className}` : ""}`} aria-labelledby={titleId}>
      <header>
        <Icon size={20} aria-hidden="true" />
        <div>
          <h3 id={titleId}>{title}</h3>
          {summary && <p>{summary}</p>}
        </div>
        <span className={`chip ${chip}`}>{label}</span>
      </header>
      {facts?.length > 0 && (
        <dl className="plat-facts">
          {facts.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value ?? "—"}</dd>
            </div>
          ))}
        </dl>
      )}
      {children}
      {row && (
        <div className="plat-card-actions">
          {shown.length > 0 && <EditButton edit={edit} label={editLabel} disabled={!admin} />}
          {checked && !edit.open && (
            <button type="button" className="btn-secondary btn-small" disabled={!admin || test.working} onClick={test.run} data-perm="*">
              {test.working ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <SearchCheck size={13} aria-hidden="true" />} Check
            </button>
          )}
          {actions}
          <SavedNote groups={shown} />
        </div>
      )}
      {!edit.open && <CheckResults result={test.result} />}
      {shown.length > 0 && <InlineSettings edit={edit} groups={shown} editors={editors} label={`${title}: its settings`} />}
    </section>
  );
}

/**
 * The keys and secrets a platform area lists (the deployment's "secrets"): each one set, replaced or removed here by a
 * Global Administrator and kept in the app's Key Vault (SecretField), never shown again.
 */
export function SecretsCard({ items, title = "Keys and secrets", onNavigate = null }) {
  const noVault = useNoVault();
  if (!items?.length) return null;
  return (
    <section className="adm-int-card plat-secrets" aria-label={title}>
      <header>
        <KeyRound size={18} aria-hidden="true" />
        <div>
          <h3>{title}</h3>
          <p>Set here by a Global Administrator and kept in the app's Azure Key Vault: a value set here is used in place of the deployment's own, and nobody can read it back.</p>
        </div>
      </header>
      {noVault && <VaultMissing onNavigate={onNavigate} />}
      <div className="plat-secret-list">
        {items.map((item) => (
          <SecretField key={item.name} name={item.name} label={item.label !== item.name ? item.label : null} source={item.source ?? null} present={"present" in item ? item.present : null} onNavigate={onNavigate} noVaultLink={noVault} compact />
        ))}
      </div>
    </section>
  );
}

/** Whether the app has no Key Vault yet (a Global Administrator's view; null while it is read, or for anyone else). */
export function useNoVault() {
  const admin = useAdmin();
  const { view } = useSecrets(null, { enabled: admin });
  return admin && view ? !view.vault?.configured : false;
}

/** Said once for a list of keys while there is no Key Vault: where to connect one (Admin › Data & storage). */
export function VaultMissing({ onNavigate = null }) {
  const go = "area:data-storage";
  return (
    <p className="plat-novault" role="status">
      <LockKeyhole size={14} aria-hidden="true" />
      <span>
        No Key Vault yet: these keys come from the deployment until one is connected in{" "}
        {onNavigate ? (
          <button type="button" className="adm-link" onClick={() => onNavigate("admin", go)}>
            Admin › Data &amp; storage
          </button>
        ) : (
          <a className="adm-link" href={`/?view=admin&section=${go}`}>
            Admin › Data &amp; storage
          </a>
        )}
        ; then each one is set here.
      </span>
    </p>
  );
}

/** What stays in the deployment by design: the app's identity, its sign-in and its address; keys and secrets: SecretsCard. */
export function DeploymentNote({ groups, areas, onNavigate = null }) {
  const shown = (groups ?? []).filter((g) => areas.includes(g.area));
  const secrets = shown.filter((g) => g.area === "secrets").flatMap((g) => g.items);
  const rest = shown.filter((g) => g.area !== "secrets");
  if (!shown.length) return null;
  return (
    <>
      <SecretsCard items={secrets} onNavigate={onNavigate} />
      {rest.length > 0 && (
        <section className="adm-int-card plat-deployment" aria-label="Stays in the deployment">
          <header>
            <KeyRound size={18} aria-hidden="true" />
            <div>
              <h3>Stays in the deployment</h3>
              <p>Set with the deployment (its environment settings), never from inside the app.</p>
            </div>
          </header>
          {rest.map((g) => (
            <div key={g.area} className="plat-deployment-group">
              <p>{g.why}</p>
              <ul>
                {g.items.map((item) => (
                  <li key={item.name}>
                    <code>{item.name}</code>
                    <span>{item.label !== item.name ? item.label : ""}</span>
                    {"present" in item ? <span className={`chip ${item.present ? "chip-ok" : "chip-muted"}`}>{item.present ? "Set" : "Not set"}</span> : <span className="plat-value">{item.value ?? "Not set"}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </>
  );
}

/** A panel's frame: reading, an error, then its content. */
export function PanelFrame({ view, error, children }) {
  if (!view) return <div className="aur-muted">{error ? `Could not read how the settings stand: ${error}` : "Reading how the settings stand…"}</div>;
  return (
    <div className="plat" data-raw>
      {error && (
        <div className="banner-error" role="alert">
          Could not read the settings again: {error}
        </div>
      )}
      {children}
    </div>
  );
}
