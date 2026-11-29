import { Fragment, useCallback, useEffect, useId, useMemo, useState } from "react";
import { Bot, Cable, Check, CircleAlert, CircleCheck, CircleX, FlaskConical, Info, KeyRound, LoaderCircle, Lock, Network, Pencil, Plus, Power, Save, ShieldCheck, Trash2, Workflow, X } from "lucide-react";
import { api, apiRequest, useLive } from "../../../api.js";
import { useAccess } from "../../access/accessStore.js";
import { settingsStore } from "../../shell/settingsStore.js";
import { Toggle } from "../fields.jsx";
import SecretField from "../secrets/SecretField.jsx";
import { sourceChip, useSecrets } from "../secrets/secretsApi.js";
import "./connections.css";

/**
 * Admin › Connections: the organisation's other systems the platform may call (server/connections.js). Each one's
 * address, how the app signs in (its own identity, or a secret set here and kept in the app's Key Vault, or one the
 * deployment already holds, named by its environment variable), the methods and paths allowed and whether AI agents may
 * use it; Test calls it with its sign-in and shows what it answered. Saved as the settings group "connections": this
 * panel replaces that group's generic card.
 */

const connectionsApi = {
  view: () => apiRequest("/api/connections"),
  test: (id, draft = null) => apiRequest(`/api/connections/${encodeURIComponent(id)}/test`, { method: "POST", body: JSON.stringify(draft ? { draft } : {}) }),
};

const KEYS = ["id", "name", "description", "baseUrl", "auth", "headerName", "secretVar", "userName", "scope", "tenantId", "clientId", "headers", "methods", "paths", "testPath", "timeoutSeconds", "agents", "privateNetwork", "enabled"];
const BLANK = { id: "", name: "", description: "", baseUrl: "", auth: "none", headerName: "", secretVar: "", userName: "", scope: "", tenantId: "", clientId: "", headers: [], methods: ["GET"], paths: [], testPath: "", timeoutSeconds: 15, agents: false, privateNetwork: false, enabled: true };
const SIGN_IN_FIELDS = ["headerName", "secretVar", "userName", "scope", "tenantId", "clientId"];
const SLUG = /^[a-z][a-z0-9-]{1,39}$/;
const ENV_VAR = /^CONNECTION_[A-Z0-9_]{1,100}$/;
const STATE = { ready: ["chip-ok", "Ready"], off: ["chip-muted", "Switched off"], invalid: ["chip-bad", "Not set up correctly"], "missing-secret": ["chip-warn", "Its secret is not set"] };
const SECRET = { "api-key": "the API key", bearer: "the bearer token", basic: "the password", "client-credentials": "the client secret" };
const FIELD = {
  headerName: { label: "Header the key goes in", placeholder: "X-Api-Key" },
  userName: { label: "User name", placeholder: "svc-ai-workforce" },
  scope: { label: "Token scope", placeholder: "api://<application ID>/.default" },
  tenantId: { label: "Tenant (its ID or domain)", placeholder: "contoso.onmicrosoft.com" },
  clientId: { label: "App registration's client ID", placeholder: "00000000-0000-0000-0000-000000000000" },
};
const SCOPE_HINT = {
  "managed-identity": "The app's own managed identity gets a token for this scope: give that identity access in the other system.",
  "client-credentials": "The app registration gets a token for this scope with its client secret.",
};

const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null);
const lines = (text) =>
  String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
const pick = (c, keys) => Object.fromEntries(keys.map((k) => [k, c[k]]));

/** A connection's ID from its name: "Billing (SAP)" → "billing-sap". */
function slugOf(name) {
  const s = String(name ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (/^[a-z]/.test(s) ? s : s ? `s-${s}` : "").slice(0, 40).replace(/-+$/, "");
}

/** The variable a connection's secret is kept under when none is named: "billing-sap" → CONNECTION_BILLING_SAP. */
const secretVarOf = (id) => {
  const name = String(id ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return name ? `CONNECTION_${name}` : "";
};

/** Where a named secret comes from now (set in the app, the deployment's, or missing), never its value. */
function SecretSource({ name }) {
  const { view } = useSecrets(name);
  const entry = view?.secrets?.find((s) => s.name === name) ?? null;
  const [tone, words] = entry ? sourceChip(entry.source, true) : ["chip-muted", view ? "Not known yet" : "Reading…"];
  return (
    <span className="cnx-var" role="status">
      <KeyRound size={12} aria-hidden="true" />
      <code>{name}</code>
      <span className={`chip ${tone}`}>{words}</span>
    </span>
  );
}

/** What a Test call answered. */
function TestResult({ result }) {
  if (!result) return null;
  if (result === "running")
    return (
      <p className="cnx-test is-running" role="status">
        <LoaderCircle size={14} className="spin" aria-hidden="true" /> Calling it…
      </p>
    );
  const Icon = result.ok ? CircleCheck : CircleX;
  return (
    <div className={`cnx-test ${result.ok ? "is-ok" : "is-bad"}`} role="status">
      <p className="cnx-test-head">
        <Icon size={15} aria-hidden="true" />
        <strong>{result.ok ? "It answered" : result.refused ? "Refused" : "It did not work"}</strong>
        <span>{result.detail}</span>
      </p>
      {result.path && (
        <small>
          GET {result.path}
          {result.bytes != null ? ` · ${result.bytes.toLocaleString("en-US")} bytes${result.clipped ? " (read up to 200 KB)" : ""}` : ""}
          {result.headers?.["content-type"] ? ` · ${result.headers["content-type"]}` : ""}
        </small>
      )}
      {result.preview && (
        <pre tabIndex={0} aria-label="What it answered">
          {result.preview}
        </pre>
      )}
    </div>
  );
}

/** How designed processes and AI agents use the connections, and what keeps the calls safe. */
function Uses({ open }) {
  return (
    <div className="cnx-uses">
      <article>
        <Workflow size={16} aria-hidden="true" />
        <div>
          <b>Designed processes</b>
          <p>Designer › Run a platform action › Call a connected system: choose the connection, the method and the path. What the system answers becomes the step's data for the next steps.</p>
        </div>
      </article>
      <article>
        <Bot size={16} aria-hidden="true" />
        <div>
          <b>AI agents</b>
          <p>
            Agents with the Integrations skill list and call the connections marked “AI agents may use it”
            {open ? ` (${open} now)` : ""}. Every call follows the agent's permission “Call connected systems' APIs” in Access management › AI agents, which asks a person first by default.
          </p>
        </div>
      </article>
      <article>
        <ShieldCheck size={16} aria-hidden="true" />
        <div>
          <b>Secrets and safety</b>
          <p>A connection's key or secret is set here and kept in the app's Azure Key Vault (or named by a variable the deployment already holds, CONNECTION_…): nobody can read it back. A call stays under the connection's address, follows no redirect, never reaches this machine or the cloud's metadata services, uses only the methods and paths allowed and reads at most 200 KB.</p>
        </div>
      </article>
    </div>
  );
}

/** Adding or changing one connection. */
function ConnectionForm({ initial, isNew, view, others, keys, saving, errors, onSave, onCancel }) {
  const uid = useId();
  const [form, setForm] = useState(() => ({ ...initial, headersText: (initial.headers ?? []).join("\n"), pathsText: (initial.paths ?? []).join("\n") }));
  const [idTouched, setIdTouched] = useState(!isNew);
  const [problems, setProblems] = useState([]);
  const [test, setTest] = useState(null);
  const needs = view.needs?.[form.auth] ?? [];
  const wantsSecret = needs.includes("secretVar");
  // The variable the secret is kept under: the one named, else CONNECTION_<its ID>.
  const fallbackVar = secretVarOf(form.id.trim());
  const secretVar = form.secretVar.trim() || fallbackVar;
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const id = (key) => `${uid}-${key}`;

  /** The connection as it would be saved: lists from their lines, only the sign-in settings its kind uses. */
  function value() {
    const { headersText, pathsText, ...rest } = form;
    const v = pick({ ...rest, id: rest.id.trim(), name: rest.name.trim(), description: rest.description.trim(), baseUrl: rest.baseUrl.trim(), testPath: rest.testPath.trim(), headers: lines(headersText), paths: lines(pathsText), timeoutSeconds: Math.round(Number(rest.timeoutSeconds)) || 15 }, keys);
    for (const k of SIGN_IN_FIELDS) v[k] = needs.includes(k) ? String(v[k] ?? "").trim() : "";
    if (needs.includes("secretVar") && !v.secretVar) v.secretVar = secretVarOf(v.id);
    return v;
  }
  function check(v) {
    const out = [];
    if (!v.name) out.push("Give it a name");
    if (!SLUG.test(v.id)) out.push("Its ID is lower-case letters, digits and hyphens, starting with a letter (2 to 40)");
    else if (others.some((o) => o.id === v.id)) out.push(`Another connection already has the ID “${v.id}”`);
    if (!v.baseUrl) out.push("Enter its address (https://…)");
    if (!v.methods.length) out.push("Allow at least one method");
    if (needs.includes("secretVar") && !ENV_VAR.test(v.secretVar)) out.push(`The secret's variable: ${view.secretPrefix ?? "CONNECTION_"}… in capitals, digits and _`);
    return out;
  }
  function submit(event) {
    event.preventDefault();
    const v = value();
    const found = check(v);
    setProblems(found);
    if (!found.length) onSave(v);
  }
  async function runTest() {
    const v = value();
    setTest("running");
    try {
      setTest(await connectionsApi.test(SLUG.test(v.id) ? v.id : "new", v));
    } catch (e) {
      setTest({ ok: false, status: null, detail: e.message });
    }
  }
  const onName = (name) => setForm((f) => ({ ...f, name, id: idTouched ? f.id : slugOf(name) }));
  const toggleMethod = (m, on) => set("methods", on ? view.methods.filter((x) => x === m || form.methods.includes(x)) : form.methods.filter((x) => x !== m));
  const shown = [...problems, ...errors];

  return (
    <form className="cnx-form" onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && !saving && onCancel()} aria-label={isNew ? "A new connection" : `Change ${initial.name}`}>
      <header className="cnx-form-head">
        <Cable size={16} aria-hidden="true" />
        <h4>{isNew ? "A new connection" : `Change “${initial.name}”`}</h4>
        <button type="button" className="cnx-icon" onClick={onCancel} disabled={saving} aria-label="Close without saving" title="Close without saving (Esc)">
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      {shown.length > 0 && (
        <div className="banner-error" role="alert">
          {shown.map((p) => (
            <div key={p}>{p}</div>
          ))}
        </div>
      )}
      <div className="cnx-grid">
        <div className="adm-field">
          <label htmlFor={id("name")}>Name</label>
          <input id={id("name")} value={form.name} maxLength={80} placeholder="Billing system" autoFocus={isNew} onChange={(e) => onName(e.target.value)} />
        </div>
        <div className="adm-field">
          <label htmlFor={id("id")}>ID</label>
          {isNew ? (
            <input
              id={id("id")}
              value={form.id}
              maxLength={40}
              placeholder="billing"
              spellCheck={false}
              onChange={(e) => {
                setIdTouched(true);
                set("id", e.target.value.toLowerCase());
              }}
            />
          ) : (
            <input id={id("id")} value={form.id} readOnly aria-describedby={id("id-hint")} />
          )}
          <small className="cnx-hint" id={id("id-hint")}>
            {isNew ? "How processes name it: lower-case letters, digits and hyphens. It can't change once saved." : "Processes name it by its ID, so it stays."}
          </small>
        </div>
        <div className="adm-field is-wide">
          <label htmlFor={id("description")}>What it is</label>
          <input id={id("description")} value={form.description} maxLength={300} placeholder="The billing system's REST API: invoices, credits and payment status" onChange={(e) => set("description", e.target.value)} />
        </div>
        <div className="adm-field is-wide">
          <label htmlFor={id("baseUrl")}>Address</label>
          <input id={id("baseUrl")} type="url" value={form.baseUrl} maxLength={300} placeholder="https://billing.example.com/api/v2" spellCheck={false} onChange={(e) => set("baseUrl", e.target.value)} aria-describedby={id("baseUrl-hint")} />
          <small className="cnx-hint" id={id("baseUrl-hint")}>
            https:// (http:// only for localhost). Every call adds its path to this address and never leaves it.
          </small>
        </div>
        <div className="adm-field">
          <label htmlFor={id("auth")}>Signs in with</label>
          <select id={id("auth")} className="set-select" value={form.auth} onChange={(e) => set("auth", e.target.value)}>
            {(view.authKinds ?? []).map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        {needs
          .filter((k) => k !== "secretVar")
          .map((k) => (
            <div key={k} className={`adm-field${k === "scope" ? " is-wide" : ""}`}>
              <label htmlFor={id(k)}>{FIELD[k].label}</label>
              <input id={id(k)} value={form[k]} maxLength={k === "scope" ? 300 : 120} placeholder={FIELD[k].placeholder} spellCheck={false} onChange={(e) => set(k, e.target.value)} aria-describedby={k === "scope" ? id("scope-hint") : undefined} />
              {k === "scope" && SCOPE_HINT[form.auth] && (
                <small className="cnx-hint" id={id("scope-hint")}>
                  {SCOPE_HINT[form.auth]}
                </small>
              )}
            </div>
          ))}
        {wantsSecret && (
          <div className="adm-field is-wide cnx-secret">
            <label htmlFor={id("secretVar")}>Variable that holds {SECRET[form.auth] ?? "the secret"}</label>
            <input id={id("secretVar")} value={form.secretVar} maxLength={120} placeholder={fallbackVar || `${view.secretPrefix ?? "CONNECTION_"}BILLING_KEY`} spellCheck={false} onChange={(e) => set("secretVar", e.target.value.toUpperCase())} aria-describedby={id("secretVar-hint")} />
            <small className="cnx-hint" id={id("secretVar-hint")}>
              {fallbackVar ? `Empty: ${fallbackVar}. ` : ""}Its value is set on the connection's card (Set, once it is saved), kept in the app's Key Vault under this name and never shown again. Or name a variable the deployment already holds ({view.secretPrefix ?? "CONNECTION_"}… in capitals).
            </small>
            {ENV_VAR.test(secretVar) && <SecretSource name={secretVar} />}
          </div>
        )}
        <fieldset className="adm-field cnx-methods">
          <legend>Allowed methods</legend>
          <div>
            {(view.methods ?? []).map((m) => (
              <label key={m} className="adm-check">
                <input type="checkbox" checked={form.methods.includes(m)} onChange={(e) => toggleMethod(m, e.target.checked)} /> {m}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="adm-field">
          <label htmlFor={id("timeout")}>Timeout</label>
          <span className="set-number">
            <input id={id("timeout")} type="number" min={1} max={60} step={1} value={form.timeoutSeconds} onChange={(e) => set("timeoutSeconds", e.target.value)} />
            <small>seconds (at most 60)</small>
          </span>
        </div>
        <div className="adm-field">
          <label htmlFor={id("paths")}>Allowed paths</label>
          <textarea id={id("paths")} rows={3} value={form.pathsText} placeholder={"/tickets\n/customers"} spellCheck={false} onChange={(e) => set("pathsText", e.target.value)} aria-describedby={id("paths-hint")} />
          <small className="cnx-hint" id={id("paths-hint")}>
            One per line, each starting with /. Empty: any path under the address.
          </small>
        </div>
        <div className="adm-field">
          <label htmlFor={id("headers")}>Default headers</label>
          <textarea id={id("headers")} rows={3} value={form.headersText} placeholder={"Accept-Language: en\nX-Tenant: qnbn"} spellCheck={false} onChange={(e) => set("headersText", e.target.value)} aria-describedby={id("headers-hint")} />
          <small className="cnx-hint" id={id("headers-hint")}>
            One per line as Name: value. Never a secret: the connection signs in by itself.
          </small>
        </div>
        <div className="adm-field is-wide">
          <label htmlFor={id("testPath")}>Test path</label>
          <input id={id("testPath")} value={form.testPath} maxLength={200} placeholder="/health" spellCheck={false} onChange={(e) => set("testPath", e.target.value)} aria-describedby={id("testPath-hint")} />
          <small className="cnx-hint" id={id("testPath-hint")}>
            Test makes a GET to this path under the address (empty: the address itself).
          </small>
        </div>
        <div className="cnx-toggles is-wide">
          <Toggle label="AI agents may use it" hint="Agents with the Integrations skill can call it, under their permission “Call connected systems' APIs”" checked={form.agents} onChange={(v) => set("agents", v)} />
          <Toggle label="Private network addresses allowed" hint="For internal endpoints in the deployment's network (10.x, 172.16–31.x, 192.168.x, 100.64.x, fc00::/7). This machine and metadata addresses are always refused." checked={form.privateNetwork} onChange={(v) => set("privateNetwork", v)} />
          <Toggle label="On" hint={form.enabled ? "Processes and agents can call it" : "Nothing can call it; Test still works"} checked={form.enabled} onChange={(v) => set("enabled", v)} />
        </div>
      </div>
      <TestResult result={test} />
      <footer className="cnx-form-foot">
        <button type="submit" className="btn-primary" disabled={saving}>
          {saving ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} {isNew ? "Add it" : "Save"}
        </button>
        <button type="button" className="btn-secondary" disabled={test === "running"} onClick={runTest}>
          <FlaskConical size={14} aria-hidden="true" /> Test before saving
        </button>
        <button type="button" className="btn-secondary" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
      </footer>
    </form>
  );
}

/** One saved connection: where it is, how it signs in (its secret set here), whether it is ready, its last call and its Test. */
function ConnectionItem({ c, admin, busy, test, onTest, onEdit, onToggle, onDelete, onNavigate }) {
  const [tone, label] = STATE[c.state] ?? ["chip-muted", c.state];
  return (
    <li className={`cnx-item${c.enabled ? "" : " is-off"}`}>
      <div className="cnx-item-head">
        <span className="cnx-mark" aria-hidden="true">
          <Cable size={16} />
        </span>
        <div className="cnx-item-title">
          <strong>{c.name}</strong>
          <code>{c.id}</code>
        </div>
        <span className={`chip ${tone}`}>{label}</span>
        {c.agents ? (
          <span className="chip chip-info">
            <Bot size={12} aria-hidden="true" /> AI agents may use it
          </span>
        ) : (
          <span className="chip chip-muted">Not for AI agents</span>
        )}
        {c.privateNetwork && (
          <span className="chip chip-muted">
            <Network size={12} aria-hidden="true" /> Private network
          </span>
        )}
      </div>
      {c.description && <p className="cnx-desc">{c.description}</p>}
      <dl className="cnx-facts">
        <dt>Address</dt>
        <dd>
          <code>{c.baseUrl || "—"}</code>
        </dd>
        <dt>Signs in with</dt>
        <dd>
          {c.authLabel}
          {c.auth === "api-key" && c.headerName ? ` (header ${c.headerName})` : ""}
          {c.auth === "basic" && c.userName ? ` (as ${c.userName})` : ""}
          {["managed-identity", "client-credentials"].includes(c.auth) && c.scope ? ` · scope ${c.scope}` : ""}
        </dd>
        {c.secrets?.map((s) => (
          <Fragment key={s.name}>
            <dt>Secret</dt>
            <dd>
              <SecretField name={s.name} label={SECRET[c.auth] ? `The ${SECRET[c.auth].replace(/^the /, "")}` : null} needed={c.enabled} source={s.source ?? null} present={s.present ?? null} onNavigate={onNavigate} compact />
            </dd>
          </Fragment>
        ))}
        <dt>Allowed</dt>
        <dd>
          {c.methods.join(", ")}
          {c.paths?.length ? ` under ${c.paths.join(", ")}` : " on any path under the address"}
        </dd>
        <dt>Last call</dt>
        <dd>{c.last ? `${when(c.last.at)} · ${c.last.detail ?? (c.last.ok ? "answered" : "failed")} · ${c.last.calls.toLocaleString("en-US")} since the app started` : "None since the app started"}</dd>
      </dl>
      {c.state === "invalid" && c.detail && (
        <p className="cnx-why">
          <CircleAlert size={14} aria-hidden="true" /> {c.detail}
        </p>
      )}
      <TestResult result={test} />
      {admin && (
        <footer className="cnx-item-foot">
          <button type="button" className="btn-secondary btn-small" disabled={test === "running"} onClick={onTest}>
            <FlaskConical size={13} aria-hidden="true" /> Test
          </button>
          <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={onEdit}>
            <Pencil size={13} aria-hidden="true" /> Change
          </button>
          <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={onToggle} aria-pressed={!c.enabled}>
            <Power size={13} aria-hidden="true" /> {c.enabled ? "Switch off" : "Switch on"}
          </button>
          <button type="button" className="btn-secondary btn-small cnx-danger" disabled={busy} onClick={onDelete}>
            <Trash2 size={13} aria-hidden="true" /> Delete
          </button>
        </footer>
      )}
    </li>
  );
}

export default function ConnectionsPanel({ groups = [], onNavigate = null }) {
  const group = groups.find((g) => g.id === "connections") ?? null;
  const { me } = useAccess();
  const admin = Boolean(me?.all);
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState([]);
  const [toast, setToast] = useState(null);
  const [tests, setTests] = useState({});
  const sub = group?.fields?.find((f) => f.key === "connections")?.fields ?? null;
  const keys = useMemo(() => sub?.map((f) => f.key) ?? KEYS, [sub]);
  const blank = useMemo(() => ({ ...BLANK, ...(sub ? Object.fromEntries(sub.map((f) => [f.key, structuredClone(f.default)])) : {}), id: "", name: "" }), [sub]);

  const load = useCallback(
    () =>
      connectionsApi.view().then(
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
  }, [load]);
  // A save here or in another console, a key set or removed (a connection's readiness follows it), or a reconnect: read them again.
  const onSettings = useCallback((event) => event?.id === "connections" && load(), [load]);
  useLive("settings.updated", onSettings);
  useLive("secrets.updated", load);
  useLive("resync", load);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const saved = useMemo(() => (group?.values?.connections ?? view?.connections ?? []).map((c) => pick(c, keys)), [group, view, keys]);
  const list = view?.connections ?? [];
  const ready = list.filter((c) => c.ready).length;
  const open = list.filter((c) => c.agents && c.enabled).length;

  async function saveList(next, message) {
    setSaving(true);
    setErrors([]);
    try {
      const out = await api.saveSettings("connections", { connections: next });
      settingsStore.put(out);
      setToast(message);
      load();
      return true;
    } catch (e) {
      setErrors(e.errors ?? [e.message]);
      return false;
    } finally {
      setSaving(false);
    }
  }
  async function saveOne(value) {
    const next = editing.original ? saved.map((c) => (c.id === editing.original ? value : c)) : [...saved, value];
    if (await saveList(next, editing.original ? `Saved “${value.name}”: applied now, everywhere.` : `Added “${value.name}”: applied now, everywhere.`)) setEditing(null);
  }
  const startEditing = (next) => {
    setErrors([]);
    setEditing(next);
  };
  const toggle = (c) => saveList(saved.map((x) => (x.id === c.id ? { ...x, enabled: !c.enabled } : x)), c.enabled ? `“${c.name}” is switched off: nothing can call it.` : `“${c.name}” is on.`);
  function remove(c) {
    if (!window.confirm(`Delete “${c.name}”? Designed processes and AI agents that call it will no longer reach it.`)) return;
    saveList(
      saved.filter((x) => x.id !== c.id),
      `Deleted “${c.name}”.`,
    );
  }
  async function test(c) {
    setTests((t) => ({ ...t, [c.id]: "running" }));
    try {
      const result = await connectionsApi.test(c.id);
      setTests((t) => ({ ...t, [c.id]: result }));
      load();
    } catch (e) {
      setTests((t) => ({ ...t, [c.id]: { ok: false, status: null, detail: e.message } }));
    }
  }

  return (
    <section className="cnx" aria-labelledby="cnx-title">
      <header className="cnx-head">
        <span className="cnx-head-mark" aria-hidden="true">
          <Cable size={20} />
        </span>
        <div>
          <h3 id="cnx-title">Connected systems</h3>
          <p>The organisation's other systems the platform may call (a ticketing or billing API, an ERP, any HTTPS service), set up here with no code: where each one is, how the app signs in, what may be called and whether AI agents may use it. Changes apply at once.</p>
          <div className="set-meta">
            <span className="chip chip-ok">Applies at once</span>
            {view && (
              <span className="chip chip-muted">
                {list.length} connection{list.length === 1 ? "" : "s"} · {ready} ready · {open} open to AI agents
              </span>
            )}
            {group?.updatedAt && (
              <small>
                Last saved {when(group.updatedAt)}
                {group.updatedBy ? ` by ${group.updatedBy}` : ""}
              </small>
            )}
          </div>
        </div>
        {admin && (
          <button type="button" className="btn-primary" disabled={Boolean(editing) || saving || !view} onClick={() => startEditing({ original: null, connection: blank })}>
            <Plus size={14} aria-hidden="true" /> Add a connection
          </button>
        )}
      </header>
      <Uses open={open} />
      {error && (
        <div className="banner-error" role="alert">
          The connections could not be read: {error}
        </div>
      )}
      {!view && !error && (
        <p className="cnx-note">
          <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading the connections…
        </p>
      )}
      {errors.length > 0 && !editing && (
        <div className="banner-error" role="alert">
          {errors.map((e) => (
            <div key={e}>{e}</div>
          ))}
        </div>
      )}
      {view && editing && !editing.original && <ConnectionForm initial={editing.connection} isNew view={view} others={saved} keys={keys} saving={saving} errors={errors} onSave={saveOne} onCancel={() => setEditing(null)} />}
      {view && (
        <ul className="cnx-list">
          {list.map((c) =>
            editing?.original === c.id ? (
              <li key={c.id} className="cnx-item is-editing">
                <ConnectionForm initial={pick(c, keys)} isNew={false} view={view} others={saved.filter((x) => x.id !== c.id)} keys={keys} saving={saving} errors={errors} onSave={saveOne} onCancel={() => setEditing(null)} />
              </li>
            ) : (
              <ConnectionItem key={c.id} c={c} admin={admin} busy={saving || Boolean(editing)} test={tests[c.id]} onTest={() => test(c)} onEdit={() => startEditing({ original: c.id, connection: pick(c, keys) })} onToggle={() => toggle(c)} onDelete={() => remove(c)} onNavigate={onNavigate} />
            ),
          )}
          {!list.length && !editing && (
            <li className="cnx-empty">
              <Lock size={16} aria-hidden="true" />
              <span>No connected system yet. Add one to let designed processes, and the AI agents you allow, call its API with its own sign-in.</span>
            </li>
          )}
        </ul>
      )}
      {!admin && view && (
        <p className="cnx-note">
          <Info size={14} aria-hidden="true" /> Only Global Administrators change the connections.
        </p>
      )}
      {toast && (
        <div className="adm-toast" role="status">
          <Check size={16} aria-hidden="true" /> {toast}
        </div>
      )}
    </section>
  );
}
