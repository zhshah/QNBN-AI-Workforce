import { useEffect, useState } from "react";
import { Database, KeyRound, LoaderCircle, LockKeyhole, Map as MapIcon, SearchCheck } from "lucide-react";
import { EditButton, InlineSettings, SavedNote, SettingField, useInlineEdit } from "../SettingsForm.jsx";
import SecretField from "../secrets/SecretField.jsx";
import { secretsApi, useSecrets, whenOf } from "../secrets/secretsApi.js";
import { CheckResults, PanelFrame, RestartBanner, ServiceCard, useAdmin, usePlatformStatus, when } from "./platform/kit.jsx";

const SOURCES = { sql: "Azure SQL", cache: "The copy kept with the app", defaults: "The Designer's defaults" };
const VAULT_STATES = { ready: ["chip-ok", "Ready"], attention: ["chip-warn", "Needs attention"], unset: ["chip-muted", "Not set up"], pending: ["chip-info", "Not read yet"], unknown: ["chip-muted", "Reading…"] };
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return url || null;
  }
};

/** How the Designer's database stands: its own connection, the copy the app keeps, or nothing yet. */
function sqlState(sql, pending) {
  if (pending) return ["pending", "Saved: the app connects to it when it restarts"];
  if (!sql.server) return ["unset", "No database: the Designer keeps its settings with the app only"];
  if (sql.connecting) return ["attention", "Connecting…"];
  if (sql.source === "sql") return ["ready", "The Designer reads and saves its settings here"];
  return ["attention", sql.error ? `Not reached: ${sql.error}. The copy kept with the app stands in.` : "Not reached: the copy kept with the app stands in"];
}

/** How Azure Maps stands: the live services answer, or the estimates stand in. */
function mapsState(maps) {
  if (!maps.clientId) return ["unset", "No account: the twin and Foresight use climate and distance estimates"];
  const failing = [maps.weather, maps.route].find((s) => s.lastError && !s.live);
  if (failing) return ["attention", `Not answering: ${failing.lastError}`];
  return ["ready", "Maps, weather and drive times"];
}

const service = (s) => (s.live ? "Live" : s.calls ? "Estimates (Azure Maps did not answer)" : "Not asked yet");

/** What Check access found, as a check's findings: reading and writing secrets with the app's identity. */
function accessChecks(r) {
  const step = (label, ok, yes, no) => ({ label, ok: ok ?? null, detail: ok ? yes : ok === false ? no : "Not checked" });
  const checks = [step("Read", r.read, "The app's identity reads the vault's secrets", "The app's identity may not read the vault's secrets"), step("Write", r.write, "It sets and replaces secrets (it wrote the access check's own secret)", "It may not set secrets")];
  if (r.error) checks.push({ label: "Key Vault", ok: false, detail: r.error, advice: "Give the app's identity Key Vault Secrets Officer on the vault (Access control (IAM) › Add role assignment), and allow its network if the vault is private." });
  return { ok: r.ok ?? null, checks };
}

/** The vault's URL with Check access for what is entered, before it is saved. */
function VaultEditor({ group, draft, set, disabled }) {
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState(null);
  const url = String(draft.url ?? "").trim();
  const dirty = url !== String(group.values.url ?? "").trim();
  async function run() {
    setWorking(true);
    setResult(null);
    try {
      setResult(accessChecks(await secretsApi.check(dirty ? url : null)));
    } catch (error) {
      setResult({ ok: false, checks: (error.errors ?? [error.message]).map((detail) => ({ label: "Not checked", ok: false, detail })) });
    } finally {
      setWorking(false);
    }
  }
  return (
    <>
      <div className="set-fields">
        {group.fields.map((f) => (
          <SettingField key={f.key} field={f} value={draft[f.key]} disabled={disabled} onChange={(v) => set(f.key, v)} />
        ))}
      </div>
      <div className="plat-check">
        <div className="plat-check-row">
          <button type="button" className="btn-secondary" disabled={disabled || working || (!url && !dirty)} onClick={run} data-perm="*">
            {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <SearchCheck size={14} aria-hidden="true" />} Check access
          </button>
          <small>{dirty ? "Checks the vault entered above, before it is saved, with the app's own identity: it reads, and writes one secret of its own." : "Checks the saved vault with the app's own identity: it reads, and writes one secret of its own."}</small>
        </div>
        <CheckResults result={result} />
      </div>
    </>
  );
}

/**
 * The Key Vault the app keeps the integrations' keys and secrets in: how it stands, its URL edited in place (with Check
 * access), and every key and secret the platform uses, each set, replaced or removed here (never shown again).
 */
function VaultCard({ group, onNavigate }) {
  const admin = useAdmin();
  const { view, error } = useSecrets();
  const edit = useInlineEdit();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState(null);
  const vault = view?.vault ?? null;
  const secrets = view?.secrets ?? [];
  // A check of the saved vault says nothing once it is being changed: it goes as the settings open.
  useEffect(() => {
    if (edit.open) setResult(null);
  }, [edit.open]);
  const state = !vault ? "unknown" : !vault.configured ? "unset" : vault.ok === false ? "attention" : vault.ok ? "ready" : "pending";
  const [chip, label] = VAULT_STATES[state];
  const count = (test) => secrets.filter(test).length;
  const missing = count((s) => s.source === "missing" && s.used);
  const summary = !vault
    ? error
      ? `Could not read the vault: ${error}`
      : "Reading the vault and the keys…"
    : !vault.configured
      ? "No vault yet: the keys and secrets come from the deployment only. Connect a vault (its URL) to set them here."
      : vault.ok === false
        ? `Not reached: ${vault.error ?? "the app's identity could not read it"}. The deployment's values stand in.`
        : vault.ok
          ? "The keys and secrets set in Admin are kept here; the app reads them with its own identity, and they win over the deployment's."
          : "Connected: the app reads it shortly (Check access tries it now).";
  const areas = [...new Set(secrets.map((s) => s.area || "Other"))];

  async function checkAccess() {
    setChecking(true);
    setResult(null);
    try {
      setResult(accessChecks(await secretsApi.check(null)));
    } catch (e) {
      setResult({ ok: false, checks: (e.errors ?? [e.message]).map((detail) => ({ label: "Not checked", ok: false, detail })) });
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className={`adm-int-card plat-card plat-vault is-${state}${edit.open ? " set-editing" : ""}`} aria-labelledby="plat-vault-title">
      <header>
        <LockKeyhole size={20} aria-hidden="true" />
        <div>
          <h3 id="plat-vault-title">Key Vault</h3>
          <p>{summary}</p>
        </div>
        <span className={`chip ${chip}`}>{label}</span>
      </header>
      <dl className="plat-facts">
        <div>
          <dt>Vault</dt>
          <dd>{vault?.url ? hostOf(vault.url) : "None"}</dd>
        </div>
        <div>
          <dt>Set in the app</dt>
          <dd>{view ? count((s) => s.source === "app") : "—"}</dd>
        </div>
        <div>
          <dt>From the deployment</dt>
          <dd>{view ? count((s) => s.source === "deployment") : "—"}</dd>
        </div>
        <div>
          <dt>Missing</dt>
          <dd>{view ? (missing ? `${missing} the app needs now` : "None the app needs now") : "—"}</dd>
        </div>
        <div>
          <dt>Last read</dt>
          <dd>{whenOf(vault?.checkedAt) ?? "—"}</dd>
        </div>
      </dl>
      <p className="adm-note">
        <KeyRound size={14} aria-hidden="true" />
        <span>The app's identity needs Key Vault Secrets Officer on the vault. A key set here is a new version of its secret in the vault (named like INFOBIP-API-KEY); Remove disables it, so the deployment's own value, if any, applies again. Values are never shown or logged.</span>
      </p>
      <div className="plat-card-actions">
        {group && <EditButton edit={edit} label={vault && !vault.configured ? "Connect a vault" : "Edit"} disabled={!admin} />}
        {!edit.open && (
          <button type="button" className="btn-secondary btn-small" disabled={!admin || checking || !vault?.configured} onClick={checkAccess} title={vault?.configured ? undefined : "Enter the vault's URL first"} data-perm="*">
            {checking ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <SearchCheck size={13} aria-hidden="true" />} Check access
          </button>
        )}
        <SavedNote groups={[group]} />
      </div>
      {!edit.open && <CheckResults result={result} />}
      {group && <InlineSettings edit={edit} groups={[group]} editors={{ [group.id]: VaultEditor }} label="Key Vault: its settings" />}
      {secrets.length > 0 && (
        <div className="plat-vault-list">
          <h4>The keys and secrets</h4>
          {areas.map((area) => (
            <section key={area} className="plat-vault-area" aria-label={area}>
              <h5>{area}</h5>
              <div className="plat-vault-grid">
                {secrets
                  .filter((s) => (s.area || "Other") === area)
                  .map((s) => (
                    <SecretField key={s.name} name={s.name} onNavigate={onNavigate} noVaultLink />
                  ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * Admin › Data & storage: how the Designer's Azure SQL database, Azure Maps and the Key Vault stand, each one's settings
 * edited in place (Edit) and checked with the app's identity, the restart that connects another database, and every key
 * and secret the platform uses, set in the app and kept in the vault.
 */
export default function DataStoragePanel({ groups = [], onNavigate = null }) {
  const { view, error, load } = usePlatformStatus();
  if (!view) return <PanelFrame view={null} error={error} />;
  const group = (id) => groups.find((g) => g.id === id) ?? null;
  const { sql, maps } = view.data;
  const [sqlNow, sqlSummary] = sqlState(sql, view.restart.pending.some((p) => p.id === "platform.sql"));
  const [mapsNow, mapsSummary] = mapsState(maps);
  return (
    <PanelFrame view={view} error={error}>
      <RestartBanner restart={view.restart} onDone={load} />
      <div className="plat-grid">
        <ServiceCard icon={Database} title="Designer database" state={sqlNow} summary={sqlSummary} facts={[["Server", sql.server], ["Database", sql.database], ["Read from", SOURCES[sql.source] ?? sql.source], ["Last read", when(sql.loadedAt)]]} groups={[group("platform.sql")]} check="platform.sql" />
        <ServiceCard icon={MapIcon} title="Azure Maps" state={mapsNow} summary={mapsSummary} facts={[["Client ID", maps.clientId], ["Weather", service(maps.weather)], ["Drive times", service(maps.route)]]} groups={[group("platform.maps")]} check="platform.maps" />
      </div>
      <VaultCard group={group("secrets.vault")} onNavigate={onNavigate} />
    </PanelFrame>
  );
}
