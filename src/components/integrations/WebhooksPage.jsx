import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, Check, CircleCheck, CircleX, Copy, History, KeyRound, LoaderCircle, Lock, Pencil, Play, Plus, RotateCw, Send, ShieldCheck, Trash2, TriangleAlert, Webhook, X } from "lucide-react";
import { useLive } from "../../api.js";
import { can, useAccess } from "../access/accessStore.js";
import { ENVELOPE_FIELDS, HUB_SECTIONS, OPERATOR_LABELS, VALUELESS, clockOf, eventsApi, eventsHandoff, sinceOf, typesCovered } from "./eventsApi.js";
import SecretField from "../admin/secrets/SecretField.jsx";
import "./WebhooksPage.css";

/**
 * Integration Hub › Outbound webhooks: the platform's events posted to Power Automate, Logic Apps, ServiceNow or any
 * HTTPS endpoint. Global Administrators create the subscriptions (the receiver's address, the events and conditions on
 * their data, the format, the signing secret); each delivery is signed and tried again when it fails, and a subscription
 * whose deliveries fail 20 times in a row pauses until someone resumes it. People who manage integrations see them.
 */

const STATUS = { on: ["On", "is-ok"], off: ["Off", "is-muted"], paused: ["Paused", "is-warn"] };
const blankForm = (events = []) => ({ name: "", url: "", events, where: [], format: "envelope", enabled: true, allowPrivate: false, secretSource: "app", secretVariable: "" });
const formOf = (s) => ({ name: s.name, url: s.url, events: s.events, where: s.where.map((c) => ({ ...c })), format: s.format, enabled: s.enabled, allowPrivate: s.allowPrivate, secretSource: s.secret.source, secretVariable: s.secret.variable ?? "" });
const typeMatches = (pattern, type) => pattern === "*" || pattern === type || (pattern.endsWith(".*") && type.startsWith(pattern.slice(0, -1)));

function CopyButton({ value, label, text = null }) {
  const [done, setDone] = useState(false);
  const copy = () =>
    navigator.clipboard
      ?.writeText(value)
      .then(() => {
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      })
      .catch(() => {});
  return (
    <button type="button" className={text ? "aur-btn is-ghost is-small" : "whk-icon"} onClick={copy} aria-label={label} title={label}>
      {done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      {text && (done ? "Copied" : text)}
    </button>
  );
}

/** The event types, grouped by module: a type, every type of a module, or every event. */
function EventsPicker({ catalog, value, onChange }) {
  const groups = useMemo(() => {
    const map = new Map();
    for (const t of catalog) map.set(t.module, [...(map.get(t.module) ?? []), t]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [catalog]);
  const patterns = value.filter((v) => v === "*" || v.endsWith(".*"));
  const covered = (type) => patterns.some((p) => typeMatches(p, type));
  const toggle = (type) => onChange(value.includes(type) ? value.filter((v) => v !== type) : [...value, type]);
  const every = value.includes("*");
  return (
    <fieldset className="whk-picker">
      <legend>Events</legend>
      <label className="whk-every">
        <input type="checkbox" checked={every} onChange={() => onChange(every ? value.filter((v) => v !== "*") : ["*"])} /> Every event the platform publishes
      </label>
      {patterns.filter((p) => p !== "*").length > 0 && (
        <p className="whk-patterns">
          {patterns
            .filter((p) => p !== "*")
            .map((p) => (
              <span key={p} className="whk-pattern">
                <code>{p}</code>
                <button type="button" onClick={() => onChange(value.filter((v) => v !== p))} aria-label={`Remove ${p}`}>
                  <X size={12} aria-hidden="true" />
                </button>
              </span>
            ))}
        </p>
      )}
      <div className="whk-groups">
        {groups.map(([module, types]) => {
          const all = types.every((t) => value.includes(t.type) || covered(t.type));
          return (
            <div key={module} className="whk-group">
              <label className="whk-group-head">
                <input type="checkbox" checked={all} disabled={every} onChange={() => onChange(all ? value.filter((v) => !types.some((t) => t.type === v)) : [...new Set([...value, ...types.filter((t) => !covered(t.type)).map((t) => t.type)])])} />
                <b>{module}</b>
              </label>
              {types.map((t) => (
                <label key={t.type} className="whk-type" title={t.description}>
                  <input type="checkbox" checked={value.includes(t.type) || covered(t.type)} disabled={covered(t.type)} onChange={() => toggle(t.type)} />
                  <span>{t.title}</span>
                  <code>{t.type}</code>
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Conditions on the chosen types' data (or the envelope): every one must hold for an event to be sent. */
function Conditions({ fields, value, onChange }) {
  const update = (i, patch) => onChange(value.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const known = new Set([...fields.map((f) => f.key), ...ENVELOPE_FIELDS.map((f) => f.key)]);
  return (
    <fieldset className="whk-conditions">
      <legend>
        Conditions <small>optional · every one must hold</small>
      </legend>
      {value.map((c, i) => (
        <div key={i} className="whk-condition">
          <select value={c.field} onChange={(e) => update(i, { field: e.target.value })} aria-label={`Condition ${i + 1}: the field`}>
            <option value="">Choose a field</option>
            {c.field && !known.has(c.field) && <option value={c.field}>{c.field}</option>}
            {fields.length > 0 && (
              <optgroup label="The event's data">
                {fields.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label} ({f.key})
                  </option>
                ))}
              </optgroup>
            )}
            <optgroup label="Every event">
              {ENVELOPE_FIELDS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </optgroup>
          </select>
          <select value={c.op} onChange={(e) => update(i, { op: e.target.value })} aria-label={`Condition ${i + 1}: how it compares`}>
            {Object.entries(OPERATOR_LABELS).map(([op, label]) => (
              <option key={op} value={op}>
                {label}
              </option>
            ))}
          </select>
          {VALUELESS.has(c.op) ? <span className="whk-condition-gap" /> : <input value={c.value ?? ""} onChange={(e) => update(i, { value: e.target.value })} placeholder={c.op === "in" ? "a, b, c" : "Value"} aria-label={`Condition ${i + 1}: the value`} />}
          <button type="button" className="whk-icon" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove condition ${i + 1}`} title="Remove">
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
      {value.length < 10 && (
        <button type="button" className="aur-btn is-ghost is-small" onClick={() => onChange([...value, { field: "", op: "equals", value: "" }])}>
          <Plus size={13} aria-hidden="true" /> Add a condition
        </button>
      )}
    </fieldset>
  );
}

function WebhookForm({ id, initial, catalog, onDeveloperComputer, onCancel, onSaved }) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState([]);
  const [saving, setSaving] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const chosen = useMemo(() => typesCovered(catalog, form.events), [catalog, form.events]);
  const fields = useMemo(() => {
    const seen = new Map();
    for (const t of chosen) for (const f of t.fields) if (!seen.has(f.key)) seen.set(f.key, f);
    return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [chosen]);
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrors([]);
    const body = { name: form.name, url: form.url, events: form.events, where: form.where.filter((c) => c.field), format: form.format, enabled: form.enabled, allowPrivate: form.allowPrivate, secret: form.secretSource === "environment" ? { source: "environment", variable: form.secretVariable.trim().toUpperCase() } : { source: "app" } };
    try {
      const out = id ? await eventsApi.updateWebhook(id, body) : await eventsApi.createWebhook(body);
      onSaved(out);
    } catch (error) {
      setErrors(error.errors?.length ? error.errors : [error.message]);
    } finally {
      setSaving(false);
    }
  };
  return (
    <form className="aur-card whk-form" onSubmit={save} aria-label={id ? `Change ${initial.name}` : "A new outbound webhook"} onKeyDown={(e) => e.key === "Escape" && onCancel()}>
      <header className="aur-card-head">
        <Webhook size={17} aria-hidden="true" />
        <h2>{id ? `Change “${initial.name}”` : "A new outbound webhook"}</h2>
        <button type="button" className="whk-icon whk-close" onClick={onCancel} aria-label="Close without saving" title="Close (Esc)">
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      <div className="aur-card-body whk-form-body">
        <div className="whk-form-grid">
          <label className="whk-field">
            <span>Name</span>
            <input value={form.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} placeholder="ServiceNow: missions that need a person" required autoFocus />
          </label>
          <label className="whk-field whk-wide">
            <span>The receiver's address</span>
            <input value={form.url} onChange={(e) => set({ url: e.target.value })} maxLength={2000} placeholder="https://prod-00.westeurope.logic.azure.com:443/workflows/…" spellCheck={false} required />
            <small>https:// only{onDeveloperComputer ? " (http://localhost too, while the platform runs on this computer)" : ""}. A key the address carries itself (Power Automate's sig=, an Azure Function's code=) is kept with the secrets and shown masked.</small>
          </label>
        </div>
        <fieldset className="whk-choice">
          <legend>Format</legend>
          {[
            ["envelope", "The event as it is", "The envelope: id, type, occurredAt, source, subject, actor, correlationId, summary and data"],
            ["power-automate", "Flat fields", "One level of fields for Power Automate and Logic Apps: eventType, eventTime, correlationId… and the event's data"],
          ].map(([key, label, detail]) => (
            <label key={key} className={form.format === key ? "is-on" : undefined}>
              <input type="radio" name="whk-format" value={key} checked={form.format === key} onChange={() => set({ format: key })} />
              <span>
                <b>{label}</b>
                <small>{detail}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <EventsPicker catalog={catalog} value={form.events} onChange={(events) => set({ events })} />
        <Conditions fields={fields} value={form.where} onChange={(where) => set({ where })} />
        <fieldset className="whk-choice">
          <legend>Signing secret</legend>
          <label className={form.secretSource === "app" ? "is-on" : undefined}>
            <input type="radio" name="whk-secret" checked={form.secretSource === "app"} onChange={() => set({ secretSource: "app" })} />
            <span>
              <b>Generated by the platform</b>
              <small>32 random bytes, shown once when it is made or rotated: paste it into the receiver.</small>
            </span>
          </label>
          <label className={form.secretSource === "environment" ? "is-on" : undefined}>
            <input type="radio" name="whk-secret" checked={form.secretSource === "environment"} onChange={() => set({ secretSource: "environment" })} />
            <span>
              <b>A named key (Key Vault)</b>
              <small>A key whose name starts with WEBHOOK_: once saved, set its value on this card (kept in the app's Key Vault), or use the deployment's variable of that name.</small>
            </span>
          </label>
          {form.secretSource === "environment" && (
            <label className="whk-field">
              <span>The key's name</span>
              <input value={form.secretVariable} onChange={(e) => set({ secretVariable: e.target.value.toUpperCase() })} placeholder="WEBHOOK_SERVICENOW_SECRET" spellCheck={false} maxLength={64} />
            </label>
          )}
        </fieldset>
        <div className="whk-switches">
          <label>
            <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> On: events are sent
          </label>
          <label>
            <input type="checkbox" checked={form.allowPrivate} onChange={(e) => set({ allowPrivate: e.target.checked })} /> Allow private network addresses <small>(10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7: a receiver inside your own network, in a private VNet deployment)</small>
          </label>
        </div>
        {errors.length > 0 && (
          <ul className="whk-errors" role="alert">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        <footer className="whk-form-actions">
          <button type="submit" className="aur-btn" disabled={saving || !form.events.length}>
            {saving ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />} {id ? "Save" : "Create it"}
          </button>
          <button type="button" className="aur-btn is-ghost" onClick={onCancel}>
            Cancel
          </button>
          {!form.events.length && <small>Choose at least one event.</small>}
        </footer>
      </div>
    </form>
  );
}

function Deliveries({ id, revision }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let live = true;
    eventsApi.deliveries(id).then(
      (r) => live && (setList(r.deliveries), setError(null)),
      (e) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [id, revision]);
  if (error) return <p className="whk-note is-bad">{error}</p>;
  if (!list)
    return (
      <p className="whk-note">
        <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading the deliveries…
      </p>
    );
  if (!list.length) return <p className="whk-note">No deliveries yet: Test sends one now.</p>;
  return (
    <div className="whk-log-wrap">
      <table className="whk-log">
        <caption>The last {list.length} deliveries</caption>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Event</th>
            <th scope="col">Try</th>
            <th scope="col">Result</th>
            <th scope="col">Took</th>
            <th scope="col">Detail</th>
          </tr>
        </thead>
        <tbody>
          {list.map((d) => (
            <tr key={d.id} className={d.ok ? "is-ok" : "is-bad"}>
              <td>
                <time dateTime={d.at}>{clockOf(d.at)}</time>
              </td>
              <td>
                <code>{d.type}</code>
                {d.test ? <span className="aur-badge is-info">test</span> : null}
              </td>
              <td>{d.attempt}</td>
              <td>
                {d.ok ? <CircleCheck size={13} aria-hidden="true" /> : <CircleX size={13} aria-hidden="true" />} {d.status ? `HTTP ${d.status}` : "No answer"}
              </td>
              <td>{d.ms} ms</td>
              <td>{d.ok ? "Delivered" : `${d.error ?? "Not delivered"}${d.paused ? " · the subscription paused here" : d.next ? ` · tried again at ${clockOf(d.next)}` : d.final ? " · given up" : ""}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Subscription({ s, busy, result, open, revision, onToggleLog, onEdit, onTest, onRotate, onResume, onDelete }) {
  const [confirm, setConfirm] = useState(false);
  const [label, tone] = STATUS[s.status] ?? STATUS.on;
  const types = s.events.length > 4 ? [...s.events.slice(0, 4), `+${s.events.length - 4}`] : s.events;
  return (
    <article className={`aur-card whk-sub is-${s.status}${open ? " is-log-open" : ""}`} aria-labelledby={`whk-${s.id}`}>
      <header className="whk-sub-head">
        <span className={`whk-dot ${tone}`} aria-hidden="true" />
        <div className="whk-sub-title">
          <b id={`whk-${s.id}`}>{s.name}</b>
          <code title={s.urlMasked ? "The key in the address is kept with the secrets" : s.url}>{s.url}</code>
        </div>
        <span className={`aur-badge ${tone}`}>{label}</span>
      </header>
      {s.paused && (
        <p className="whk-paused" role="status">
          <TriangleAlert size={14} aria-hidden="true" />
          <span>
            Paused {sinceOf(s.paused.at)}: {s.paused.reason}. Events while it is paused are not sent.
          </span>
          <button type="button" className="aur-btn is-small" onClick={onResume} disabled={busy === "resume"} data-perm="*">
            {busy === "resume" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Play size={13} aria-hidden="true" />} Resume
          </button>
        </p>
      )}
      <dl className="whk-facts">
        <dt>Events</dt>
        <dd className="whk-chips">
          {types.map((t) => (
            <code key={t}>{t}</code>
          ))}
          {s.where.length > 0 && <span className="aur-badge is-info">{s.where.length === 1 ? "1 condition" : `${s.where.length} conditions`}</span>}
        </dd>
        <dt>Format</dt>
        <dd>{s.formatLabel}</dd>
        <dt>Signing secret</dt>
        <dd>
          {s.secret.source === "environment" ? (
            <SecretField name={s.secret.variable} label="The signing key" compact source={s.secret.from ?? null} present={s.secret.set} />
          ) : (
            <>
              <KeyRound size={12} aria-hidden="true" /> Generated by the platform{s.secret.createdAt ? ` ${sinceOf(s.secret.createdAt)}` : ""}
            </>
          )}
        </dd>
        <dt>Deliveries</dt>
        <dd>
          {s.stats.delivered.toLocaleString("en-US")} delivered · {s.stats.failed.toLocaleString("en-US")} failed
          {s.pending ? ` · ${s.pending} waiting` : ""}
          {s.last ? ` · last ${sinceOf(s.last.at)} (${s.last.ok ? `HTTP ${s.last.status}` : "failed"})` : ""}
        </dd>
        {s.allowPrivate && (
          <>
            <dt>Network</dt>
            <dd>Private network addresses allowed</dd>
          </>
        )}
      </dl>
      {result && (
        <p className={`whk-result ${result.ok ? "is-ok" : "is-bad"}`} role="status">
          {result.ok ? <CircleCheck size={14} aria-hidden="true" /> : <CircleX size={14} aria-hidden="true" />}
          {result.ok ? `Test delivered: HTTP ${result.status} in ${result.ms} ms` : `Test not delivered: ${result.error}`}
        </p>
      )}
      <footer className="whk-actions">
        <button type="button" className="aur-btn is-ghost is-small" onClick={onTest} disabled={busy === "test"} data-perm="*">
          {busy === "test" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />} Test
        </button>
        <button type="button" className="aur-btn is-ghost is-small" onClick={onEdit} data-perm="*">
          <Pencil size={13} aria-hidden="true" /> Change
        </button>
        {s.secret.source === "app" && (
          <button type="button" className="aur-btn is-ghost is-small" onClick={onRotate} disabled={busy === "rotate"} data-perm="*">
            {busy === "rotate" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <RotateCw size={13} aria-hidden="true" />} Rotate the secret
          </button>
        )}
        <button type="button" className="aur-btn is-ghost is-small" onClick={onToggleLog} aria-expanded={open}>
          <History size={13} aria-hidden="true" /> {open ? "Hide the deliveries" : "Deliveries"}
        </button>
        {confirm ? (
          <span className="whk-confirm" role="group" aria-label="Delete it?">
            Delete “{s.name}”?
            <button type="button" className="aur-btn is-danger is-small" onClick={onDelete} disabled={busy === "delete"}>
              Delete
            </button>
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => setConfirm(false)}>
              Keep it
            </button>
          </span>
        ) : (
          <button type="button" className="aur-btn is-ghost is-small whk-delete" onClick={() => setConfirm(true)} data-perm="*">
            <Trash2 size={13} aria-hidden="true" /> Delete
          </button>
        )}
      </footer>
      {open && <Deliveries id={s.id} revision={revision} />}
    </article>
  );
}

const SIGNATURE_CHECK = `// Node.js: check X-Platform-Signature on the raw body before acting
const crypto = require("node:crypto");
const expected = "sha256=" + crypto.createHmac("sha256", process.env.WEBHOOK_SECRET).update(rawBody).digest("hex");
const given = req.headers["x-platform-signature"] ?? "";
const ok = expected.length === given.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));`;

const GUIDES = {
  "power-automate": {
    label: "Power Automate",
    steps: [
      "Create an automated cloud flow that starts with “When an HTTP request is received” (the Request connector).",
      "Paste the JSON schema below into the trigger's “Request Body JSON Schema”, and save the flow: Power Automate shows the HTTP POST URL.",
      "Create the outbound webhook here with that URL as the address and the flat fields format: the fields appear as dynamic content in the flow's next steps.",
      "The URL carries its own key (sig=): keep it like a password. The platform shows it masked and keeps it with the secrets.",
    ],
  },
  "logic-apps": {
    label: "Logic Apps",
    steps: [
      "Start the workflow with the Request trigger “When a HTTP request is received”, and paste the JSON schema below.",
      "Save it to get the callback URL, and create the outbound webhook here with it (either format: the schema matches the one chosen).",
      "In a Standard logic app, an Execute JavaScript Code action can check X-Platform-Signature with the signing secret before the workflow acts.",
    ],
  },
  servicenow: {
    label: "ServiceNow",
    steps: [
      "Create a Scripted REST API with a POST resource (System Web Services › Scripted REST APIs), reachable over HTTPS.",
      "Create the outbound webhook here with its address and the envelope format; read X-Platform-Event for the event type and the body's data for the fields.",
      "Check X-Platform-Signature with the signing secret before acting, then open or update the incident from the event (the correlation ID is the mission's).",
    ],
  },
  https: {
    label: "Any HTTPS endpoint",
    steps: [
      "Answer 2xx within 10 seconds; anything else is tried again after 1, 5 and 30 minutes, then given up. 20 failures in a row pause the subscription.",
      "X-Platform-Event-Id is the same on every retry of an event: use it to act once. Redirects are not followed.",
      "Check X-Platform-Signature: “sha256=” and the hex HMAC-SHA256 of the raw body, keyed with the signing secret.",
    ],
  },
};

function Guide({ subscriptions, headers, limits }) {
  const [tab, setTab] = useState("power-automate");
  const [pick, setPick] = useState("");
  const [example, setExample] = useState(null);
  const chosen = subscriptions.find((s) => s.id === pick) ?? null;
  useEffect(() => {
    if (chosen) return;
    let live = true;
    eventsApi.schema(["mission.*"], tab === "servicenow" ? "envelope" : "power-automate").then(
      (r) => live && setExample(r.schema),
      () => live && setExample(null),
    );
    return () => {
      live = false;
    };
  }, [chosen, tab]);
  const schema = JSON.stringify(chosen ? chosen.schema : example ?? {}, null, 2);
  const guide = GUIDES[tab];
  return (
    <section className="aur-card whk-guide" aria-label="Use it with Power Automate, Logic Apps or ServiceNow">
      <header className="aur-card-head">
        <BookOpen size={17} aria-hidden="true" />
        <h2>Use it with Power Automate, Logic Apps or ServiceNow</h2>
      </header>
      <div className="aur-card-body">
        <div className="whk-guide-tabs" role="tablist" aria-label="Receivers">
          {Object.entries(GUIDES).map(([key, g]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
              {g.label}
            </button>
          ))}
        </div>
        <ol className="whk-steps">
          {guide.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div className="whk-guide-grid">
          <div className="whk-code">
            <div className="whk-code-head">
              <label>
                JSON schema for
                <select value={pick} onChange={(e) => setPick(e.target.value)}>
                  <option value="">mission events (an example)</option>
                  {subscriptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.format === "power-automate" ? "flat fields" : "envelope"})
                    </option>
                  ))}
                </select>
              </label>
              <CopyButton value={schema} label="Copy the JSON schema" text="Copy" />
            </div>
            <pre tabIndex={0} aria-label="The JSON schema">
              {schema}
            </pre>
          </div>
          <div className="whk-headers">
            <h3>
              <ShieldCheck size={14} aria-hidden="true" /> What each delivery carries
            </h3>
            <dl>
              {headers.map((h) => (
                <div key={h.name}>
                  <dt>
                    <code>{h.name}</code>
                  </dt>
                  <dd>{h.detail}</dd>
                </div>
              ))}
            </dl>
            <p>
              Tried again after {limits.retryMinutes.join(", ")} minutes · paused after {limits.pauseAfter} failures in a row · {limits.timeoutSeconds} s to answer.
            </p>
            <div className="whk-code">
              <div className="whk-code-head">
                <span>Checking the signature</span>
                <CopyButton value={SIGNATURE_CHECK} label="Copy the signature check" />
              </div>
              <pre tabIndex={0}>{SIGNATURE_CHECK}</pre>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function WebhooksPage({ onNavigate }) {
  useAccess();
  const admin = can("*");
  const [view, setView] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null);
  const [secret, setSecret] = useState(null);
  const [warnings, setWarnings] = useState([]);
  const [busy, setBusy] = useState({});
  const [results, setResults] = useState({});
  const [openLog, setOpenLog] = useState(null);
  const [revision, setRevision] = useState(0);
  const [note, setNote] = useState(null);

  const load = useCallback(
    () =>
      eventsApi.webhooks().then(
        (v) => {
          setView(v);
          setError(null);
          setRevision((n) => n + 1);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    load();
    eventsApi.catalog().then(
      (r) => setCatalog(r.types),
      (e) => setError(e.message),
    );
    // "Send it to a webhook" on the Events page: a new subscription to that event.
    const handed = eventsHandoff.take("webhook");
    if (handed) setEditing({ id: null, form: blankForm(handed.events ?? []) });
  }, [load]);
  useLive("webhooks.updated", load);

  const run = async (id, what, fn) => {
    setBusy((b) => ({ ...b, [id]: what }));
    setNote(null);
    try {
      return await fn();
    } catch (e) {
      if (!e.denied) setNote(e.message);
      return null;
    } finally {
      setBusy((b) => ({ ...b, [id]: null }));
    }
  };
  const saved = (out) => {
    setEditing(null);
    setWarnings(out.warnings ?? []);
    if (out.secret) setSecret({ name: out.webhook.name, value: out.secret, why: "it was just made" });
    load();
  };
  const test = (s) =>
    run(s.id, "test", async () => {
      const out = await eventsApi.testWebhook(s.id);
      setResults((r) => ({ ...r, [s.id]: out.delivery }));
      load();
    });
  const rotate = (s) =>
    run(s.id, "rotate", async () => {
      const out = await eventsApi.rotateWebhook(s.id);
      setSecret({ name: s.name, value: out.secret, why: "the old one no longer signs: give the receiver this one" });
      load();
    });
  const resume = (s) => run(s.id, "resume", () => eventsApi.resumeWebhook(s.id).then(load));
  const remove = (s) =>
    run(s.id, "delete", async () => {
      await eventsApi.deleteWebhook(s.id);
      if (openLog === s.id) setOpenLog(null);
      load();
    });

  if (!view || !catalog)
    return (
      <div className="whk whk-loading">
        {error ? (
          <p className="whk-note is-bad">Could not read the outbound webhooks: {error}</p>
        ) : (
          <p className="whk-note">
            <LoaderCircle size={16} className="spin" aria-hidden="true" /> Reading the outbound webhooks…
          </p>
        )}
      </div>
    );

  const subs = view.subscriptions;
  const paused = subs.filter((s) => s.status === "paused").length;
  return (
    <div className="whk">
      <header className="aur-card whk-head">
        <span className="whk-head-mark" aria-hidden="true">
          <Webhook size={22} />
        </span>
        <div>
          <h2>Outbound webhooks</h2>
          <p>The platform's events, posted to Power Automate, Logic Apps, ServiceNow or any HTTPS endpoint: signed with each subscription's secret, tried again when the receiver does not answer.</p>
        </div>
        <div className="whk-head-side">
          <span className="aur-badge is-info">
            {subs.length} of {view.limits.subscriptions}
          </span>
          {paused > 0 && <span className="aur-badge is-warn">{paused} paused</span>}
          <button type="button" className="aur-btn" onClick={() => setEditing({ id: null, form: blankForm() })} disabled={Boolean(editing) || subs.length >= view.limits.subscriptions} data-perm="*">
            <Plus size={14} aria-hidden="true" /> New subscription
          </button>
        </div>
      </header>

      {!admin && <p className="whk-note">Global Administrators create and change the subscriptions; you see them and their deliveries.</p>}
      {note && (
        <p className="whk-note is-bad" role="alert">
          {note}
        </p>
      )}
      {warnings.length > 0 && (
        <p className="whk-note is-warn" role="status">
          <TriangleAlert size={14} aria-hidden="true" /> {warnings.join(" · ")}
          <button type="button" className="whk-icon" onClick={() => setWarnings([])} aria-label="Dismiss">
            <X size={13} aria-hidden="true" />
          </button>
        </p>
      )}
      {secret && (
        <section className="aur-card whk-secret" role="alert" aria-label="The signing secret">
          <KeyRound size={20} aria-hidden="true" />
          <div>
            <b>Copy the signing secret of “{secret.name}” now: it is not shown again</b>
            <p>
              It is shown once because {secret.why}. The receiver checks <code>X-Platform-Signature</code> with it.
            </p>
            <code className="whk-secret-value">{secret.value}</code>
          </div>
          <div className="whk-secret-actions">
            <CopyButton value={secret.value} label="Copy the signing secret" text="Copy" />
            <button type="button" className="aur-btn is-small" onClick={() => setSecret(null)}>
              Done
            </button>
          </div>
        </section>
      )}

      {editing && <WebhookForm key={editing.id ?? "new"} id={editing.id} initial={editing.form} catalog={catalog} onDeveloperComputer={view.onDeveloperComputer} onCancel={() => setEditing(null)} onSaved={saved} />}

      <section className="whk-list" aria-label="The subscriptions">
        {subs.map((s) => (
          <Subscription
            key={s.id}
            s={s}
            busy={busy[s.id]}
            result={results[s.id]}
            open={openLog === s.id}
            revision={revision}
            onToggleLog={() => setOpenLog(openLog === s.id ? null : s.id)}
            onEdit={() => setEditing({ id: s.id, form: formOf(s) })}
            onTest={() => test(s)}
            onRotate={() => rotate(s)}
            onResume={() => resume(s)}
            onDelete={() => remove(s)}
          />
        ))}
        {!subs.length && (
          <div className="aur-card whk-empty">
            <Webhook size={20} aria-hidden="true" />
            <p>No outbound webhooks yet. Choose an event in the catalog and send it to a webhook, or create a subscription here.</p>
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("integrations", HUB_SECTIONS.events)}>
              See the events
            </button>
          </div>
        )}
      </section>

      <Guide subscriptions={subs} headers={view.headers} limits={view.limits} />
    </div>
  );
}
