import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, CircleCheck, CircleX, FlaskConical, KeyRound, Lock, Pencil, PlugZap, Plus, RotateCw, ShieldAlert, Trash2, TriangleAlert, Waypoints } from "lucide-react";
import { useLive } from "../../../api.js";
import { alertsApi } from "./alertsApi.js";
import { Btn, Confirm, CopyButton, Empty, ErrorNote, Field, kindOf, Modal, Note, num, relative, SEVERITIES, SEVERITY, SevChip, Skeleton, SourceMark, Toggle, useCoalesced, useGate, useNow, useRead } from "./alertsKit.jsx";

// Their severities, ready to map, for the tools whose values are known.
const MAP_HINT = {
  "azure-monitor": [["Sev0", "critical"], ["Sev1", "major"], ["Sev2", "minor"], ["Sev3", "warning"], ["Sev4", "info"]],
  prometheus: [["critical", "critical"], ["major", "major"], ["warning", "warning"], ["info", "info"]],
  grafana: [["critical", "critical"], ["warning", "warning"], ["info", "info"]],
  zabbix: [["Disaster", "critical"], ["High", "major"], ["Average", "minor"], ["Warning", "warning"], ["Information", "info"]],
  solarwinds: [["Critical", "critical"], ["Serious", "major"], ["Warning", "warning"], ["Informational", "info"]],
  nagios: [["CRITICAL", "critical"], ["WARNING", "warning"], ["UNKNOWN", "minor"]],
  splunk: [["5", "critical"], ["4", "major"], ["3", "minor"], ["2", "warning"], ["1", "info"]],
  servicenow: [["1", "critical"], ["2", "major"], ["3", "minor"], ["4", "warning"], ["5", "info"]],
  datadog: [["P1", "critical"], ["P2", "major"], ["P3", "minor"], ["P4", "warning"], ["P5", "info"]],
};
const FIELD_PATHS = [
  ["title", "Title", "alert.title"],
  ["severity", "Severity", "alert.level"],
  ["resource", "Resource", "alert.target"],
  ["fingerprint", "Fingerprint", "alert.key"],
  ["status", "Status", "alert.state"],
  ["description", "Description", "alert.description"],
];
const STEPS = ["Choose the tool", "Settings", "Connect it"];
const pretty = (v) => JSON.stringify(v ?? {}, null, 2);
const withToken = (endpoint, token) => `${endpoint}${String(endpoint).includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;

/**
 * Monitoring integrations: the tools that send alerts to the NOC (Azure Monitor, Prometheus, Grafana, Zabbix,
 * SolarWinds, Nagios, Splunk, ServiceNow, Datadog or any JSON webhook), each with its own address and token. Connect
 * a tool, test it with a sample, rotate its token, turn it off or remove it (Global Administrator).
 */
export default function Sources() {
  const gate = useGate();
  const admin = gate("*");
  const now = useNow(30_000);
  const state = useRead(() => alertsApi.sources(), [], { pollMs: 60_000 });
  const reload = useCoalesced(state.reload, 400);
  useLive("noc.sources.updated", reload);
  const [wizard, setWizard] = useState(false);
  const [edit, setEdit] = useState(null);
  const [test, setTest] = useState(null);
  const [rotate, setRotate] = useState(null);
  const [remove, setRemove] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const data = state.data;
  const kinds = data?.kinds ?? [];
  const sources = data?.sources ?? [];
  const kindMeta = (kind) => kinds.find((k) => k.kind === kind) ?? null;
  const totals = sources.reduce((t, s) => ({ received: t.received + (s.stats?.received ?? 0), accepted: t.accepted + (s.stats?.accepted ?? 0), rejected: t.rejected + (s.stats?.rejected ?? 0) }), { received: 0, accepted: 0, rejected: 0 });
  const setEnabled = async (s, enabled) => {
    setBusy(s.id);
    setError(null);
    try {
      await alertsApi.updateSource(s.id, { name: s.name, kind: s.kind, defaults: s.defaults, severityMap: s.severityMap, fieldPaths: s.fieldPaths, enabled });
      state.reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="nal nal-sources">
      <header className="nal-page-head">
        <div>
          <h2>
            <PlugZap size={18} aria-hidden="true" /> Monitoring integrations
          </h2>
          <p>Tools that send alerts to the NOC. Each has its own address and token; repeats of an open alert add to its count.</p>
        </div>
        <div className="nal-page-actions">
          <Btn tone="primary" icon={Plus} gate={admin} onClick={() => setWizard(true)} disabled={!data}>
            Connect a tool
          </Btn>
        </div>
      </header>
      {!admin.ok && (
        <p className="nal-readonly">
          <Lock size={13} aria-hidden="true" /> Only a Global Administrator can connect, change or remove monitoring tools; everyone on the NOC can see them.
        </p>
      )}
      {error && (
        <Note tone="bad" icon={CircleX}>
          {error}
        </Note>
      )}
      {state.error && !data ? (
        <ErrorNote error={state.error} onRetry={state.reload} title="The monitoring integrations could not be read" />
      ) : !data ? (
        <Skeleton rows={6} />
      ) : (
        <>
          <div className="nal-src-summary">
            <span>
              <b>{num(sources.length)}</b> connected · <b>{num(sources.filter((s) => s.enabled).length)}</b> on
            </span>
            <span>
              <b>{num(totals.received)}</b> received · <b>{num(totals.accepted)}</b> accepted · <b className={totals.rejected ? "is-bad" : ""}>{num(totals.rejected)}</b> rejected
            </span>
          </div>
          {sources.length ? (
            <div className="nal-src-grid">
              {sources.map((s) => (
                <article key={s.id} className={`nal-card nal-src-card${s.enabled ? "" : " is-disabled"}`}>
                  <header className="nal-src-head">
                    <SourceMark source={s} size={36} />
                    <div>
                      <h3>{s.name}</h3>
                      <small>
                        {kindMeta(s.kind)?.label ?? kindOf(s.kind).label}
                        {kindMeta(s.kind)?.vendor && kindMeta(s.kind).vendor !== "Generic" && !String(kindMeta(s.kind).label).toLowerCase().includes(String(kindMeta(s.kind).vendor).toLowerCase()) ? ` · ${kindMeta(s.kind).vendor}` : ""} · <span className="nal-mono">{s.id}</span>
                      </small>
                    </div>
                    <Toggle label={s.enabled ? "On" : "Off"} checked={s.enabled} disabled={!admin.ok || busy === s.id} title={admin.ok ? (s.enabled ? "Turn off: its calls are refused" : "Turn on") : admin.why} onChange={(on) => setEnabled(s, on)} />
                  </header>
                  <div className="nal-src-endpoint">
                    <span className="nal-field-label">Address</span>
                    <div className="nal-copy-row">
                      <code title={s.endpoint}>{s.endpoint}</code>
                      <CopyButton text={s.endpoint} />
                    </div>
                    {s.internalEndpoint && (
                      <div className="nal-copy-row is-quiet">
                        <small className="nal-muted">Inside the network:</small>
                        <code title={s.internalEndpoint}>{s.internalEndpoint}</code>
                        <CopyButton text={s.internalEndpoint} />
                      </div>
                    )}
                    <small className="nal-muted">
                      <KeyRound size={12} aria-hidden="true" /> Token ending <span className="nal-mono">{String(s.tokenHint ?? "").replace(/^…/, "")}</span> in X-Alert-Token, Authorization: Bearer, or ?token=
                    </small>
                  </div>
                  <dl className="nal-src-stats">
                    <div>
                      <dt>Received</dt>
                      <dd>{num(s.stats?.received ?? 0)}</dd>
                    </div>
                    <div>
                      <dt>Accepted</dt>
                      <dd className="is-ok">{num(s.stats?.accepted ?? 0)}</dd>
                    </div>
                    <div>
                      <dt>Rejected</dt>
                      <dd className={s.stats?.rejected ? "is-bad" : ""}>{num(s.stats?.rejected ?? 0)}</dd>
                    </div>
                    <div>
                      <dt>Last received</dt>
                      <dd>{s.stats?.lastAt ? relative(s.stats.lastAt, now) : "never"}</dd>
                    </div>
                  </dl>
                  {s.stats?.lastError && (
                    <p className="nal-src-error">
                      <TriangleAlert size={13} aria-hidden="true" />
                      <span>
                        {typeof s.stats.lastError === "string" ? s.stats.lastError : s.stats.lastError.message}
                        {(s.stats.lastErrorAt ?? (typeof s.stats.lastError === "object" ? s.stats.lastError.at : null)) && <small> · {relative(s.stats.lastErrorAt ?? s.stats.lastError.at, now)}</small>}
                      </span>
                    </p>
                  )}
                  {Boolean(s.defaults?.severity || s.defaults?.service || s.defaults?.tags?.length) && (
                    <p className="nal-src-defaults">
                      Defaults: {s.defaults?.severity && <SevChip severity={s.defaults.severity} />} {s.defaults?.service && <span>{s.defaults.service}</span>}
                      {(s.defaults?.tags ?? []).map((t) => (
                        <span key={t} className="nal-tag">
                          {t}
                        </span>
                      ))}
                    </p>
                  )}
                  <footer className="nal-src-actions">
                    <Btn size="sm" icon={FlaskConical} gate={admin} onClick={() => setTest(s)} title="Send a sample through the adapter and see the alert it makes">
                      Test
                    </Btn>
                    <Btn size="sm" icon={Pencil} gate={admin} onClick={() => setEdit(s)}>
                      Edit
                    </Btn>
                    <Btn size="sm" icon={RotateCw} gate={admin} onClick={() => setRotate({ source: s })}>
                      Rotate token
                    </Btn>
                    <Btn size="sm" tone="quiet" className="is-danger-text" icon={Trash2} gate={admin} onClick={() => setRemove({ source: s })}>
                      Delete
                    </Btn>
                  </footer>
                </article>
              ))}
            </div>
          ) : (
            <Empty icon={PlugZap} title="No monitoring tool connected yet" action={<Btn tone="primary" icon={Plus} gate={admin} onClick={() => setWizard(true)}>Connect a tool</Btn>}>
              Connect Azure Monitor, Prometheus, Grafana, Zabbix, SolarWinds, Nagios, Splunk, ServiceNow, Datadog or any tool that can post JSON.
            </Empty>
          )}
          <aside className="nal-src-builtin">
            <Waypoints size={16} aria-hidden="true" />
            <p>
              <strong>Built in, always on:</strong> the network twin's incidents, the runbook alarms, TMF642 alarms from the operators' NMS and the alarm mappings in Webhooks & signals become alerts here too, and resolve when their incident does.
            </p>
          </aside>
        </>
      )}

      {wizard && <ConnectWizard kinds={kinds} onClose={() => setWizard(false)} onDone={() => (setWizard(false), state.reload())} onChanged={reload} />}
      {edit && <EditSource source={edit} kind={kindMeta(edit.kind)} onClose={() => setEdit(null)} onSaved={() => (setEdit(null), state.reload())} />}
      {test && <TestSource source={test} kind={kindMeta(test.kind)} onClose={() => setTest(null)} />}
      {rotate && <RotateToken rotate={rotate} setRotate={setRotate} onDone={() => state.reload()} />}
      {remove && (
        <Confirm
          title={`Delete ${remove.source.name}?`}
          icon={Trash2}
          confirm="Delete the integration"
          busy={remove.busy}
          error={remove.error}
          onClose={() => setRemove(null)}
          onConfirm={async () => {
            setRemove((r) => ({ ...r, busy: true, error: null }));
            try {
              await alertsApi.deleteSource(remove.source.id);
              setRemove(null);
              state.reload();
            } catch (e) {
              setRemove((r) => ({ ...r, busy: false, error: e.message }));
            }
          }}
        >
          Its address stops working at once: the tool's next calls are refused. The alerts it already raised stay in the Alert centre and the reports.
        </Confirm>
      )}
    </div>
  );
}

/** Their severities, ready to map: the kind's own map from the server, else the values the tool is known to send. */
const mapFor = (kind) => {
  const own = Object.entries(kind?.severityMap ?? {});
  return own.length ? own : (MAP_HINT[kind?.kind] ?? []).map(([a, b]) => [a, b]);
};

/** Settings shared by the wizard and Edit: name, defaults, severity map, and for a generic webhook the field paths. */
function useSourceForm(kind, initial = null) {
  const [form, setForm] = useState(() => ({
    name: initial?.name ?? kind?.label ?? "",
    severity: initial?.defaults?.severity ?? "",
    tags: (initial?.defaults?.tags ?? []).join(", "),
    service: initial?.defaults?.service ?? "",
    map: Object.entries(initial?.severityMap ?? {}).length ? Object.entries(initial.severityMap) : mapFor(kind),
    paths: { ...Object.fromEntries(FIELD_PATHS.map(([k]) => [k, ""])), ...(initial?.fieldPaths ?? {}) },
  }));
  const body = () => {
    const tags = form.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const severityMap = Object.fromEntries(form.map.filter(([a, b]) => String(a).trim() && b).map(([a, b]) => [String(a).trim(), b]));
    const out = { name: form.name.trim(), kind: kind?.kind ?? initial?.kind, defaults: { severity: form.severity || null, tags, service: form.service.trim() || null }, severityMap };
    if ((kind?.kind ?? initial?.kind) === "generic") out.fieldPaths = Object.fromEntries(Object.entries(form.paths).filter(([, v]) => String(v).trim()).map(([k, v]) => [k, String(v).trim()]));
    return out;
  };
  const generic = (kind?.kind ?? initial?.kind) === "generic";
  const problem = !form.name.trim() ? "Give it a name." : generic && !String(form.paths.title ?? "").trim() ? "Say where the title is in the payload." : null;
  return { form, setForm, body, problem, generic };
}

function SourceFields({ f, kind }) {
  const { form, setForm, generic } = f;
  const set = (key) => (e) => setForm((x) => ({ ...x, [key]: e.target.value }));
  return (
    <div className="nal-form">
      <div className="nal-form-grid">
        <Field label="Name" hint="As the NOC sees it, e.g. Azure Monitor (production)">
          <input value={form.name} onChange={set("name")} maxLength={80} data-autofocus />
        </Field>
        <Field label="Service (default)" hint="When the alert does not say">
          <input value={form.service} onChange={set("service")} maxLength={120} placeholder="e.g. IP core" />
        </Field>
        <div className="nal-field is-wide">
          <span className="nal-field-label">Severity when the tool does not say</span>
          <div className="nal-chips" role="radiogroup" aria-label="Default severity">
            <button type="button" role="radio" aria-checked={!form.severity} className="nal-chip" onClick={() => setForm((x) => ({ ...x, severity: "" }))}>
              From the payload
            </button>
            {SEVERITIES.map((s) => {
              const Icon = SEVERITY[s].icon;
              return (
                <button key={s} type="button" role="radio" aria-checked={form.severity === s} className={`nal-chip is-sev is-${s}`} onClick={() => setForm((x) => ({ ...x, severity: s }))}>
                  <Icon size={13} aria-hidden="true" /> {SEVERITY[s].label}
                </button>
              );
            })}
          </div>
        </div>
        <Field label="Tags (default)" hint="Separated by commas; policies can match them" wide>
          <input value={form.tags} onChange={set("tags")} maxLength={200} placeholder="e.g. core, azure" />
        </Field>
      </div>
      <fieldset className="nal-map">
        <legend>Severity map: their value → the NOC's</legend>
        {form.map.map(([theirs, ours], i) => (
          <div key={i} className="nal-map-row">
            <input aria-label="Their value" value={theirs} maxLength={40} onChange={(e) => setForm((x) => ({ ...x, map: x.map.map((r, k) => (k === i ? [e.target.value, r[1]] : r)) }))} placeholder="Their value" />
            <ArrowRight size={14} aria-hidden="true" />
            <select aria-label="NOC severity" value={ours} onChange={(e) => setForm((x) => ({ ...x, map: x.map.map((r, k) => (k === i ? [r[0], e.target.value] : r)) }))}>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {SEVERITY[s].label}
                </option>
              ))}
            </select>
            <button type="button" className="nal-icon-btn" aria-label="Remove" onClick={() => setForm((x) => ({ ...x, map: x.map.filter((_, k) => k !== i) }))}>
              <Trash2 size={13} aria-hidden="true" />
            </button>
          </div>
        ))}
        <button type="button" className="nal-link" onClick={() => setForm((x) => ({ ...x, map: [...x.map, ["", "minor"]] }))}>
          <Plus size={13} aria-hidden="true" /> Add a value
        </button>
      </fieldset>
      {generic && (
        <fieldset className="nal-map">
          <legend>Where each field is in the tool's JSON (dot paths)</legend>
          <div className="nal-form-grid">
            {FIELD_PATHS.map(([key, label, hint]) => (
              <Field key={key} label={key === "title" ? `${label} (required)` : label}>
                <input className="nal-mono" value={form.paths[key] ?? ""} onChange={(e) => setForm((x) => ({ ...x, paths: { ...x.paths, [key]: e.target.value } }))} maxLength={120} placeholder={hint} />
              </Field>
            ))}
          </div>
          {kind?.samplePayload && (
            <details className="nal-sample">
              <summary>The sample payload, for reference</summary>
              <pre>{pretty(kind.samplePayload)}</pre>
            </details>
          )}
        </fieldset>
      )}
    </div>
  );
}

/** Connect a tool: choose it, set it up, then copy its address and token (shown once) and send a test. */
function ConnectWizard({ kinds, onClose, onDone, onChanged }) {
  const [step, setStep] = useState(0);
  const [kind, setKind] = useState(null);
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const f = useSourceForm(kind);
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await alertsApi.createSource(f.body());
      setCreated(r);
      setStep(2);
      onChanged?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const choose = (k) => {
    setKind(k);
    f.setForm((x) => ({ ...x, name: !x.name || kinds.some((y) => y.label === x.name) ? k.label : x.name, map: mapFor(k), paths: { ...Object.fromEntries(FIELD_PATHS.map(([key]) => [key, ""])), ...(k.kind === "generic" ? (k.sampleFieldPaths ?? {}) : {}) } }));
    setStep(1);
  };
  return (
    <Modal
      title={created ? `${created.source.name} is connected` : "Connect a monitoring tool"}
      sub={<Stepper step={step} />}
      icon={PlugZap}
      onClose={created ? onDone : onClose}
      width={780}
      className="nal-wizard"
      footer={
        step === 0 ? (
          <button type="button" className="nal-btn is-ghost" onClick={onClose}>
            Cancel
          </button>
        ) : step === 1 ? (
          <>
            <button type="button" className="nal-btn is-ghost" onClick={() => setStep(0)}>
              <ArrowLeft size={14} aria-hidden="true" /> Back
            </button>
            <span className="nal-foot-hint">{f.problem ?? ""}</span>
            <Btn tone="primary" busy={busy} disabled={Boolean(f.problem)} onClick={create}>
              Connect
            </Btn>
          </>
        ) : (
          <button type="button" className="nal-btn is-primary" onClick={onDone}>
            Done
          </button>
        )
      }
    >
      {step === 0 && (
        <div className="nal-kinds" role="list">
          {kinds.map((k) => (
            <button key={k.kind} type="button" role="listitem" className="nal-kind" onClick={() => choose(k)}>
              <SourceMark source={{ kind: k.kind, name: k.label }} size={34} />
              <span>
                <strong>{k.label}</strong>
                <small>{k.vendor}</small>
              </span>
            </button>
          ))}
          {!kinds.length && <Note>No kinds of tool are available on this server.</Note>}
        </div>
      )}
      {step === 1 && kind && (
        <>
          <div className="nal-wizard-kind">
            <SourceMark source={{ kind: kind.kind, name: kind.label }} size={28} withName />
            <button type="button" className="nal-link" onClick={() => setStep(0)}>
              Another tool
            </button>
          </div>
          <SourceFields f={f} kind={kind} />
          {error && (
            <Note tone="bad" icon={CircleX}>
              {error}
            </Note>
          )}
        </>
      )}
      {step === 2 && created && <Connected created={created} kind={kind} />}
    </Modal>
  );
}

function Stepper({ step }) {
  return (
    <ol className="nal-stepper" aria-label="Steps">
      {STEPS.map((s, i) => (
        <li key={s} className={i < step ? "is-done" : i === step ? "is-on" : ""} aria-current={i === step ? "step" : undefined}>
          <span>{i < step ? <CircleCheck size={12} aria-hidden="true" /> : i + 1}</span>
          {s}
        </li>
      ))}
    </ol>
  );
}

/** The address and the token (once), how to set the tool up, the sample, and a test. */
function Connected({ created, kind }) {
  const { source, token } = created;
  const steps = String(kind?.howTo ?? "")
    .split(/\n+/)
    .map((l) => l.replace(/^\s*\d+[.)]\s*/, "").trim())
    .filter(Boolean);
  return (
    <div className="nal-connected">
      <div className="nal-secret">
        <span className="nal-field-label">Address</span>
        <div className="nal-copy-row">
          <code>{source.endpoint}</code>
          <CopyButton text={source.endpoint} />
        </div>
        {source.internalEndpoint && (
          <div className="nal-copy-row is-quiet">
            <small className="nal-muted">Inside the network:</small>
            <code>{source.internalEndpoint}</code>
            <CopyButton text={source.internalEndpoint} />
          </div>
        )}
      </div>
      <div className="nal-secret is-token">
        <span className="nal-field-label">
          <KeyRound size={13} aria-hidden="true" /> Token
        </span>
        <div className="nal-copy-row">
          <code>{token}</code>
          <CopyButton text={token} tone="primary" label="Copy the token" />
        </div>
        <p className="nal-secret-warn">
          <ShieldAlert size={13} aria-hidden="true" /> Copy it now: it is kept only as a hash and cannot be shown again. Rotate the token if it is lost.
        </p>
        <div className="nal-copy-row is-quiet">
          <small className="nal-muted">For a tool that can only set an address:</small>
          <CopyButton text={withToken(source.endpoint, token)} label="Copy the address with ?token=" />
        </div>
      </div>
      <div className="nal-connected-cols">
        {steps.length > 0 && (
          <section>
            <h3>Set up {kind?.label ?? "the tool"}</h3>
            <ol className="nal-howto">
              {steps.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </section>
        )}
        {kind?.samplePayload && (
          <section>
            <h3 className="nal-row-between">
              Sample payload <CopyButton text={pretty(kind.samplePayload)} />
            </h3>
            <pre className="nal-pre">{pretty(kind.samplePayload)}</pre>
          </section>
        )}
      </div>
      <TestRunner source={source} kind={kind} compact />
    </div>
  );
}

/** Sends a payload through the source's adapter and shows the alerts it makes (optionally stores one). */
function TestRunner({ source, kind, compact = false }) {
  const [payload, setPayload] = useState(() => pretty(kind?.samplePayload ?? {}));
  const [store, setStore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const parsed = useMemo(() => {
    try {
      return { ok: true, value: JSON.parse(payload) };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }, [payload]);
  const run = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await alertsApi.testSource(source.id, compact ? undefined : parsed.value, store));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="nal-test">
      {!compact && (
        <Field label="Payload (JSON, in the tool's own format)" wide>
          <textarea className="nal-mono" rows={10} value={payload} onChange={(e) => setPayload(e.target.value)} spellCheck={false} />
          {!parsed.ok && <small className="nal-field-error">Not valid JSON: {parsed.error}</small>}
        </Field>
      )}
      <div className="nal-test-bar">
        <Toggle label="Also store it as a test alert in the Alert centre" checked={store} onChange={setStore} />
        <Btn tone="primary" icon={FlaskConical} busy={busy} disabled={!compact && !parsed.ok} onClick={run}>
          {compact ? "Send the sample" : "Send the test"}
        </Btn>
      </div>
      {error && (
        <Note tone="bad" icon={CircleX}>
          {error}
        </Note>
      )}
      {result && (
        <div className="nal-test-result" aria-live="polite">
          <strong>{result.alerts?.length ? `The adapter made ${num(result.alerts.length)} alert${result.alerts.length === 1 ? "" : "s"}${result.stored?.length ? `, stored as ${result.stored.join(", ")}` : " (not stored)"}` : "The adapter made no alert from this payload"}</strong>
          {(result.alerts ?? []).map((a, i) => (
            <div key={i} className="nal-preview">
              <SevChip severity={a.severity} />
              <div>
                <strong>{a.title ?? "(no title)"}</strong>
                <small>
                  {[a.resource?.name, a.resource?.site, a.service, a.status].filter(Boolean).join(" · ") || "No resource"}
                  {a.fingerprint && (
                    <>
                      {" · "}
                      <span className="nal-mono">{a.fingerprint}</span>
                    </>
                  )}
                </small>
                {a.tags?.length > 0 && (
                  <span className="nal-preview-tags">
                    {a.tags.map((t) => (
                      <span key={t} className="nal-tag">
                        {t}
                      </span>
                    ))}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function TestSource({ source, kind, onClose }) {
  return (
    <Modal title={`Test ${source.name}`} sub="The payload goes through the same adapter as the tool's real calls." icon={FlaskConical} onClose={onClose} width={720} footer={<button type="button" className="nal-btn is-primary" onClick={onClose}>Done</button>}>
      <TestRunner source={source} kind={kind} />
    </Modal>
  );
}

function EditSource({ source, kind, onClose, onSaved }) {
  const f = useSourceForm(kind ?? { kind: source.kind, label: source.name }, source);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await alertsApi.updateSource(source.id, { ...f.body(), enabled: source.enabled });
      onSaved();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Edit ${source.name}`}
      icon={Pencil}
      onClose={onClose}
      width={720}
      footer={
        <>
          <span className="nal-foot-hint">{f.problem ?? ""}</span>
          <button type="button" className="nal-btn is-ghost" onClick={onClose}>
            Cancel
          </button>
          <Btn tone="primary" busy={busy} disabled={Boolean(f.problem)} onClick={save}>
            Save
          </Btn>
        </>
      }
    >
      <SourceFields f={f} kind={kind} />
      {error && (
        <Note tone="bad" icon={CircleX}>
          {error}
        </Note>
      )}
    </Modal>
  );
}

/** Rotate a token: confirm, then the new one once. */
function RotateToken({ rotate, setRotate, onDone }) {
  const s = rotate.source;
  if (rotate.token)
    return (
      <Modal title={`New token for ${s.name}`} icon={KeyRound} onClose={() => (setRotate(null), onDone())} width={600} footer={<button type="button" className="nal-btn is-primary" onClick={() => (setRotate(null), onDone())}>Done</button>}>
        <div className="nal-secret is-token">
          <span className="nal-field-label">Token</span>
          <div className="nal-copy-row">
            <code>{rotate.token}</code>
            <CopyButton text={rotate.token} tone="primary" label="Copy the token" />
          </div>
          <p className="nal-secret-warn">
            <ShieldAlert size={13} aria-hidden="true" /> Copy it now and put it in {s.name}: the old token no longer works, and this one cannot be shown again.
          </p>
          {s.endpoint && (
            <div className="nal-copy-row is-quiet">
              <small className="nal-muted">For a tool that can only set an address:</small>
              <CopyButton text={withToken(s.endpoint, rotate.token)} label="Copy the address with ?token=" />
            </div>
          )}
        </div>
      </Modal>
    );
  return (
    <Confirm
      title={`Rotate the token for ${s.name}?`}
      icon={RotateCw}
      confirm="Rotate the token"
      tone="primary"
      busy={rotate.busy}
      error={rotate.error}
      onClose={() => setRotate(null)}
      onConfirm={async () => {
        setRotate((r) => ({ ...r, busy: true, error: null }));
        try {
          const r = await alertsApi.rotateSource(s.id);
          setRotate({ source: r.source ?? s, token: r.token });
        } catch (e) {
          setRotate((r) => ({ ...r, busy: false, error: e.message }));
        }
      }}
    >
      The current token stops working at once. Until {s.name} has the new one, its alerts are refused and counted as rejected.
    </Confirm>
  );
}
