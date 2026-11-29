import { Suspense, useMemo, useState } from "react";
import { Binary, BrainCircuit, CircleCheck, CircleHelp, CircleX, Cloud, CloudOff, FileScan, FlaskConical, LoaderCircle, Pencil, Plus, Power, RefreshCw, Save, Search, SearchCheck, Settings2, ShieldCheck, Sparkles, Trash2, TriangleAlert, X } from "lucide-react";
import { apiRequest } from "../../../../api.js";
import { SettingsGroup, editorFor } from "../../SettingsForm.jsx";
import { CheckResults, IdentityNote, RestartBanner, usePlatformStatus } from "../platform/kit.jsx";
import { aiApi, count, tokens, when } from "./aiApi.js";
import { Card, Chip, Field, Headroom, LoadState, Switch, TestResult, Toast, currencyOf, failure, hostOf, kindOfName, slugOf, useAdmin, useAiData, useConfirm, useReveal, useSaver } from "./configKit.jsx";

/**
 * Admin › AI control center › Models: the default text model, the embeddings model, Azure AI Search and Document
 * Intelligence with their state, a test and their settings (formerly Admin › AI services); more model deployments for
 * the parts of the app that should use them (the group ai.models), each with its test, its rate-limit room, what it
 * refused and who uses it; and the deployments Azure has, to add one in a click.
 */

const BUILT_IN = new Set(["default", "embeddings", "voice"]);
const MODEL_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const DEPLOYMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const AI_URL = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.(cognitiveservices\.azure\.com|openai\.azure\.com|services\.ai\.azure\.com)\/?$/i;
// Deployments that don't answer chat completions: they can't be a part's text model.
const NOT_TEXT = /embedding|whisper|tts|dall-e|gpt-image|sora|realtime|transcribe|audio|speech/i;
const HEALTH = { ok: ["ok", CircleCheck, "Working"], degraded: ["warn", TriangleAlert, "Degraded"], down: ["bad", CircleX, "Down"], off: ["muted", Power, "Off"], muted: ["muted", Power, "Muted"], unknown: ["muted", CircleHelp, "Not checked yet"] };
const KIND = { reasoning: "Reasoning", standard: "Standard", embeddings: "Embeddings" };
const BLANK = { id: "", label: "", endpoint: "", deployment: "", model: "", kind: "auto", enabled: true };
const trimSlash = (url) => String(url ?? "").trim().replace(/\/+$/, "");
const checkGroup = (group, values) => apiRequest("/api/admin/platform-config/check", { method: "POST", body: JSON.stringify({ group, values }) });

/** The price row that prices a model (the longest name it starts with), as the server finds it. */
function priceFor(prices, ...names) {
  for (const name of names) {
    const target = String(name ?? "").toLowerCase();
    if (!target) continue;
    let best = null;
    for (const p of prices) {
      const key = String(p.model ?? "").toLowerCase();
      if (key && target.startsWith(key) && (!best || key.length > best.model.length)) best = p;
    }
    if (best) return best;
  }
  return null;
}

function HealthChip({ state, detail }) {
  const [tone, Icon, label] = HEALTH[state] ?? HEALTH.unknown;
  return (
    <Chip tone={tone} icon={Icon} title={detail || undefined}>
      {label}
    </Chip>
  );
}

/** One of the default services: its state and facts, its test or check, and its settings when opened. */
function Service({ sid, icon: Icon, title, sub, state, detail, facts, group, admin, test, open, onOpen, children }) {
  const [result, setResult] = useState(null);
  async function run() {
    setResult("running");
    try {
      setResult(await test.run());
    } catch (e) {
      setResult(test.kind === "model" ? { ok: false, detail: e.message } : { ok: false, checks: [{ label: "Not checked", ok: false, detail: e.message }] });
    }
  }
  const Editor = group ? editorFor(group.id) : null;
  return (
    <section className={`aicf-svc${open ? " is-open" : ""}`} aria-labelledby={`aicf-svc-${sid}`}>
      <header className="aicf-svc-head">
        <span className="aicf-mark" aria-hidden="true">
          <Icon size={17} />
        </span>
        <div className="aicf-card-title">
          <h4 id={`aicf-svc-${sid}`}>{title}</h4>
          <p>{sub}</p>
        </div>
        {state}
      </header>
      {detail && <p className="aicf-svc-detail">{detail}</p>}
      <dl className="aicf-facts">
        {facts.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value ?? "—"}</dd>
          </div>
        ))}
      </dl>
      {children}
      <div className="aicf-svc-actions">
        {admin && (
          <button type="button" className="btn-secondary btn-small" disabled={result === "running"} onClick={run}>
            {result === "running" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : test.kind === "model" ? <FlaskConical size={13} aria-hidden="true" /> : <SearchCheck size={13} aria-hidden="true" />} {test.kind === "model" ? "Test" : "Check"}
          </button>
        )}
        {group && (
          <button type="button" className="btn-secondary btn-small" aria-expanded={open} onClick={onOpen}>
            <Settings2 size={13} aria-hidden="true" /> {open ? "Hide the settings" : "Settings"}
          </button>
        )}
      </div>
      {test.kind === "model" ? (
        <TestResult result={result} currency={test.currency} />
      ) : result === "running" ? (
        <p className="aicf-test is-running" role="status">
          <LoaderCircle size={14} className="spin" aria-hidden="true" /> Checking with the app's identity…
        </p>
      ) : (
        <CheckResults result={result} />
      )}
      {open && group && (
        <div className="aicf-svc-settings">
          <Suspense fallback={<LoadState what="the settings" />}>
            <SettingsGroup group={group} editor={Editor} />
          </Suspense>
        </div>
      )}
    </section>
  );
}

/** Adding or changing one of More models. */
function ModelForm({ initial, isNew, taken, defaultHost, defaultEndpoint, kindField, saving, errors, currency, onSave, onCancel }) {
  const [form, setForm] = useState(initial);
  const [idTouched, setIdTouched] = useState(!isNew);
  const [problems, setProblems] = useState([]);
  const [test, setTest] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const free = (slug) => {
    const base = slug || "model";
    let id = base;
    for (let n = 2; BUILT_IN.has(id) || taken.has(id); n++) id = `${base.slice(0, 36)}-${n}`;
    return id;
  };
  const autoId = (f) => (idTouched ? f.id : free(slugOf(f.label || f.deployment)));
  const value = () => ({ id: form.id.trim(), label: form.label.trim(), endpoint: trimSlash(form.endpoint), deployment: form.deployment.trim(), model: form.model.trim(), kind: form.kind, enabled: form.enabled });
  const resolved = form.kind === "auto" ? kindOfName(form.model || form.deployment) : form.kind;

  function check(v) {
    const out = [];
    if (!MODEL_ID.test(v.id)) out.push("ID: lower-case letters, digits and dashes (up to 40)");
    else if (BUILT_IN.has(v.id)) out.push(`ID: “${v.id}” is a built-in model's: choose another`);
    else if (isNew && taken.has(v.id)) out.push(`ID: another model already has “${v.id}”`);
    if (!DEPLOYMENT.test(v.deployment)) out.push("Deployment name: a deployment name such as gpt-4.1-mini");
    if (v.endpoint && !AI_URL.test(v.endpoint)) out.push("Azure OpenAI endpoint: https://<resource>.openai.azure.com, .cognitiveservices.azure.com or .services.ai.azure.com");
    return out;
  }
  function submit(e) {
    e.preventDefault();
    const v = value();
    const found = check(v);
    setProblems(found);
    if (!found.length) onSave(v);
  }
  async function runTest() {
    const v = value();
    if (!DEPLOYMENT.test(v.deployment) || (v.endpoint && !AI_URL.test(v.endpoint))) {
      setTest({ ok: false, detail: "Enter a deployment name (and an Azure OpenAI endpoint, or none for the default model's resource) first." });
      return;
    }
    setTest("running");
    try {
      setTest(await aiApi.testModel({ endpoint: v.endpoint || defaultEndpoint, deployment: v.deployment, kind: resolved }));
    } catch (err) {
      setTest({ ok: false, detail: err.message });
    }
  }
  const shown = [...problems, ...errors];
  return (
    <form className="aicf-form" onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && !saving && onCancel()} aria-label={isNew ? "A new model" : `Change ${initial.label || initial.deployment}`} data-reveal="model-form">
      <header className="aicf-form-head">
        <BrainCircuit size={16} aria-hidden="true" />
        <h4>{isNew ? "A new model" : `Change “${initial.label || initial.deployment}”`}</h4>
        <button type="button" className="aicf-icon" onClick={onCancel} disabled={saving} aria-label="Close without saving" title="Close without saving (Esc)">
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
      <div className="aicf-grid">
        <Field label="Name" hint="How Workloads and the figures name it.">
          {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} value={form.label} maxLength={60} placeholder="GPT-4.1 mini" autoFocus={isNew && !initial.deployment} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value, id: autoId({ ...f, label: e.target.value }) }))} />}
        </Field>
        <Field label="ID" hint={isNew ? "Workloads refer to it: it can't change once saved." : "Workloads refer to it, so it stays."}>
          {({ id, describedBy }) => (
            <input
              id={id}
              aria-describedby={describedBy}
              value={form.id}
              maxLength={40}
              readOnly={!isNew}
              spellCheck={false}
              placeholder="gpt-4-1-mini"
              onChange={(e) => {
                setIdTouched(true);
                set({ id: e.target.value.toLowerCase() });
              }}
            />
          )}
        </Field>
        <Field label="Deployment name" hint="The deployment on the AI resource (Foundry portal › Deployments).">
          {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} value={form.deployment} maxLength={64} placeholder="gpt-4.1-mini" spellCheck={false} autoFocus={isNew && Boolean(initial.deployment)} onChange={(e) => setForm((f) => ({ ...f, deployment: e.target.value, id: autoId({ ...f, deployment: e.target.value }) }))} />}
        </Field>
        <Field label="Model" hint="The model it runs, for its price. Empty: as Azure answers.">
          {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} value={form.model} maxLength={64} placeholder="gpt-4.1-mini" spellCheck={false} onChange={(e) => set({ model: e.target.value })} />}
        </Field>
        <Field label="Azure OpenAI endpoint" wide hint={`Empty: the default text model's resource${defaultHost ? ` (${defaultHost})` : ""}. The app's identity needs Cognitive Services OpenAI User on another one.`}>
          {({ id, describedBy }) => <input id={id} aria-describedby={describedBy} type="url" value={form.endpoint} maxLength={120} placeholder="https://<resource>.openai.azure.com" spellCheck={false} onChange={(e) => set({ endpoint: e.target.value })} />}
        </Field>
        <Field label="Kind" hint={form.kind === "auto" ? `From its name: ${KIND[resolved].toLowerCase()}.` : resolved === "reasoning" ? "Takes a reasoning effort, no temperature." : "Takes a temperature, no reasoning effort."}>
          {({ id, describedBy }) => (
            <select id={id} aria-describedby={describedBy} className="aicf-select" value={form.kind} onChange={(e) => set({ kind: e.target.value })}>
              {(kindField?.options ?? [{ value: "auto", label: "From its name" }, { value: "reasoning", label: "Reasoning" }, { value: "standard", label: "Standard" }]).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="aicf-field aicf-field-switch">
          <Switch checked={form.enabled} label={form.enabled ? "On: parts of the app may use it" : "Off: the parts that chose it use the default"} onChange={(v) => set({ enabled: v })} />
        </div>
      </div>
      <TestResult result={test} currency={currency} />
      <footer className="aicf-form-foot">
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

/** One of More models: what it is, how it stands, its room, what it refused and who uses it. */
function ModelCard({ m, c, uses, price, defaultHost, admin, busy, lit, currency, test, onTest, onEdit, onToggle, onRemove, go }) {
  const kind = c?.kind ?? (m.kind === "auto" ? kindOfName(m.model || m.deployment) : m.kind);
  return (
    <li className={`aicf-model${m.enabled ? "" : " is-off"}${lit ? " is-lit" : ""}`} data-reveal={`model:${m.id}`} tabIndex={-1} aria-labelledby={`aicf-m-${m.id}`}>
      <div className="aicf-model-head">
        <span className="aicf-mark is-small" aria-hidden="true">
          <BrainCircuit size={15} />
        </span>
        <div className="aicf-card-title">
          <h4 id={`aicf-m-${m.id}`}>{m.label || m.deployment}</h4>
          <code>{m.id}</code>
        </div>
        <span className="aicf-chips">
          {m.enabled ? <HealthChip state={c?.state} detail={c?.detail} /> : <Chip tone="muted" icon={Power}>Off</Chip>}
          <Chip tone="info">
            {KIND[kind] ?? kind}
            {m.kind === "auto" ? " (from its name)" : ""}
          </Chip>
        </span>
      </div>
      {c?.detail && c.state && c.state !== "ok" && <p className="aicf-svc-detail">{c.detail}</p>}
      <dl className="aicf-facts">
        <div>
          <dt>Deployment</dt>
          <dd>
            <code>{m.deployment}</code>
          </dd>
        </div>
        <div>
          <dt>Resource</dt>
          <dd>{m.endpoint ? hostOf(m.endpoint) : `The default model's (${defaultHost ?? "not set"})`}</dd>
        </div>
        <div>
          <dt>Price</dt>
          <dd>
            {price ? (
              <>Priced as {price.model}</>
            ) : (
              <button type="button" className="adm-link aicf-warnlink" onClick={() => go("prices", { model: m.model || m.deployment })}>
                <TriangleAlert size={12} aria-hidden="true" /> No price: its spend isn't counted. Add one
              </button>
            )}
          </dd>
        </div>
        <div>
          <dt>Used by</dt>
          <dd>
            {uses.length ? (
              <span className="aicf-uses">
                {uses.map((u) => (
                  <button key={`${u.workload}-${u.as}`} type="button" className="aicf-use" onClick={() => (u.as === "economy" ? go("budget") : go("workloads", { workload: u.workload }))}>
                    {u.label}
                    {u.as === "fallback" ? " (when busy)" : u.as === "economy" ? " (economy)" : ""}
                  </button>
                ))}
              </span>
            ) : (
              "No part yet: choose it in Workloads"
            )}
          </dd>
        </div>
        <div>
          <dt>Room this minute</dt>
          <dd>
            <Headroom headroom={c?.headroom} compact />
          </dd>
        </div>
        {c?.unsupported?.length > 0 && (
          <div>
            <dt>Refused</dt>
            <dd className="aicf-chips">
              {c.unsupported.map((p) => (
                <Chip key={p} tone="warn" title="Azure refused this parameter: it is left out of its requests">
                  {p}
                </Chip>
              ))}
            </dd>
          </div>
        )}
      </dl>
      <TestResult result={test} currency={currency} />
      {admin && (
        <footer className="aicf-model-foot">
          <button type="button" className="btn-secondary btn-small" disabled={test === "running"} onClick={onTest}>
            <FlaskConical size={13} aria-hidden="true" /> Test
          </button>
          <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={onEdit}>
            <Pencil size={13} aria-hidden="true" /> Change
          </button>
          <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={onToggle} aria-pressed={!m.enabled}>
            <Power size={13} aria-hidden="true" /> {m.enabled ? "Switch off" : "Switch on"}
          </button>
          <button type="button" className="btn-secondary btn-small aicf-danger" disabled={busy} onClick={onRemove}>
            <Trash2 size={13} aria-hidden="true" /> Remove
          </button>
        </footer>
      )}
    </li>
  );
}

/** The deployments Azure has on the AI resources the app's identity can read. */
function Deployed({ discovered, error, loading, admin, saved, onAdd, onRefresh }) {
  const accounts = discovered?.accounts ?? [];
  const known = (a, d) => d.inCatalog || saved.some((m) => m.deployment.toLowerCase() === d.name.toLowerCase() && (!m.endpoint || hostOf(m.endpoint) === hostOf(a.endpoint)));
  return (
    <Card
      icon={Cloud}
      title="Deployed in Azure"
      sub="The AI resources the app's identity can read, their deployments, capacity and content filters. Add a deployment to Models in a click."
      actions={
        <button type="button" className="btn-secondary btn-small" disabled={loading} onClick={onRefresh}>
          {loading ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />} Read Azure again
        </button>
      }
    >
      {error && !discovered && <p className="aicf-callout is-bad">{failure(error)}</p>}
      {discovered?.ok === false && (
        <div className="aicf-callout is-warn">
          <CloudOff size={15} aria-hidden="true" />
          <div>
            <strong>Azure's deployments couldn't be listed.</strong> <span>{discovered.error}</span>
            <small>The app's identity needs Reader on the AI resources (or their resource group) to list them. Everything else here works without it.</small>
          </div>
        </div>
      )}
      {discovered?.at && (
        <p className="aicf-muted">
          Read {when(discovered.at)} · {count(accounts.length)} AI resource{accounts.length === 1 ? "" : "s"} · {count(accounts.reduce((n, a) => n + a.deployments.length, 0))} deployments
        </p>
      )}
      {discovered?.ok !== false && discovered && !accounts.length && <p className="aicf-empty">No AI resource found that the app's identity can read.</p>}
      {accounts.map((a) => (
        <div key={a.id ?? a.name} className="aicf-acct">
          <div className="aicf-acct-head">
            <strong>{a.name}</strong>
            <span>
              {[a.location, a.kind, a.sku].filter(Boolean).join(" · ")}
              {a.endpoint ? ` · ${hostOf(a.endpoint)}` : ""}
            </span>
          </div>
          {a.deployments.length ? (
            <div className="aicf-tablewrap">
              <table className="aicf-table is-fixed">
                <colgroup>
                  <col style={{ width: "19%" }} />
                  <col style={{ width: "16%" }} />
                  <col style={{ width: "13%" }} />
                  <col style={{ width: "9%" }} />
                  <col style={{ width: "17%" }} />
                  <col style={{ width: "11%" }} />
                  <col style={{ width: "15%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Deployment</th>
                    <th scope="col">Model</th>
                    <th scope="col">Type</th>
                    <th scope="col" className="is-num">
                      Tokens a minute
                    </th>
                    <th scope="col">Content filter</th>
                    <th scope="col">State</th>
                    <th scope="col">
                      <span className="aicf-sr">In Models</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {a.deployments.map((d) => {
                    const ptu = /provisioned/i.test(d.sku ?? "");
                    const text = !NOT_TEXT.test(`${d.model} ${d.name}`);
                    const inModels = known(a, d);
                    return (
                      <tr key={d.name}>
                        <td>
                          <code>{d.name}</code>
                        </td>
                        <td>
                          {d.model ?? "—"}
                          {d.version && <small>{d.version}</small>}
                        </td>
                        <td>{d.sku ?? "—"}</td>
                        <td className="is-num">{ptu ? (d.capacity == null ? "—" : `${count(d.capacity)} PTU`) : d.tokensPerMinute != null ? tokens(d.tokensPerMinute) : d.capacity == null ? "—" : `${count(d.capacity)}K`}</td>
                        <td>{d.raiPolicy ?? "Default"}</td>
                        <td>{!d.state || /succeeded/i.test(d.state) ? <Chip tone="ok" icon={CircleCheck}>Ready</Chip> : <Chip tone="warn">{d.state}</Chip>}</td>
                        <td className="is-action">
                          {inModels ? (
                            <Chip tone="info" icon={ShieldCheck}>
                              In Models
                            </Chip>
                          ) : !text ? (
                            <span className="aicf-muted">Not a text model</span>
                          ) : (
                            admin && (
                              <button type="button" className="btn-secondary btn-small" onClick={() => onAdd(a, d)}>
                                <Plus size={13} aria-hidden="true" /> Add to Models
                              </button>
                            )
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="aicf-muted">No deployment.</p>
          )}
        </div>
      ))}
    </Card>
  );
}

export default function Models({ groups = [], allGroups = [], go, focus }) {
  const admin = useAdmin();
  const platform = usePlatformStatus();
  const models = useAiData((refresh = false) => aiApi.models(refresh));
  const work = useAiData(() => aiApi.workloads());
  const over = useAiData(() => aiApi.overview());
  const saver = useSaver();
  const [dialog, ask] = useConfirm();
  const [openSvc, setOpenSvc] = useState(null);
  const [editing, setEditing] = useState(null);
  const [tests, setTests] = useState({});
  const group = (id) => groups.find((g) => g.id === id) ?? allGroups.find((g) => g.id === id) ?? null;
  const list = group("ai.models");
  const saved = useMemo(() => list?.values?.models ?? [], [list]);
  const lit = useReveal(Boolean(models.data), focus?.model ? `model:${focus.model}` : null);
  const catalog = models.data?.catalog ?? work.data?.models ?? over.data?.models ?? [];
  const currency = currencyOf(work.data?.currency, over.data?.currency);
  const view = platform.view;
  const def = catalog.find((m) => m.id === "default");
  const emb = catalog.find((m) => m.id === "embeddings");
  const health = Object.fromEntries((over.data?.health ?? []).map((h) => [h.id, h]));
  const waits = (id) => Boolean(view?.restart?.pending?.some((p) => p.id === id));
  const prices = group("ai.prices")?.values?.prices ?? [];
  const economy = group("ai.budget")?.values;
  const defaultHost = def?.host ?? view?.ai?.chat?.endpoint ?? null;

  // Which parts use which model, as the server decides: an enabled model of Models, else the default text model.
  const uses = useMemo(() => {
    const out = {};
    const enabled = new Set(saved.filter((m) => m.enabled).map((m) => m.id));
    for (const w of work.data?.workloads ?? []) {
      if (w.kind !== "text") continue;
      const own = w.policy?.model && w.policy.model !== "default" && enabled.has(w.policy.model) ? w.policy.model : "default";
      (out[own] ??= []).push({ workload: w.id, label: w.label, as: "model" });
      const fb = w.policy?.fallback;
      if (fb && fb !== own) (out[fb === "default" ? "default" : fb] ??= []).push({ workload: w.id, label: w.label, as: "fallback" });
    }
    if (economy?.atLimit === "economy" && economy.economyModel) (out[economy.economyModel] ??= []).push({ workload: "economy", label: "Parts that aren't essential, once the budget is spent", as: "economy" });
    return out;
  }, [work.data, saved, economy]);

  async function saveList(next, message) {
    return saver.save([["ai.models", { models: next }]], message);
  }
  async function saveForm(value) {
    const next = editing.original ? saved.map((m) => (m.id === editing.original ? value : m)) : [...saved, value];
    if (await saveList(next, editing.original ? `Saved “${value.label || value.deployment}”: applied now, everywhere.` : `Added “${value.label || value.deployment}”: choose it for a part in Workloads.`)) setEditing(null);
  }
  function startEditing(next) {
    saver.setErrors([]);
    setEditing({ ...next, key: Date.now() });
    setTimeout(() => document.querySelector('[data-reveal="model-form"]')?.scrollIntoView({ block: "nearest", behavior: "smooth" }), 60);
  }
  async function remove(m) {
    const users = (uses[m.id] ?? []).filter((u) => u.as !== "economy");
    const yes = await ask({
      title: `Remove “${m.label || m.deployment}”?`,
      tone: "danger",
      icon: Trash2,
      confirm: "Remove it",
      body: (
        <>
          <p>{users.length ? `${users.map((u) => u.label).join(", ")} use${users.length === 1 ? "s" : ""} it: once it is removed they use the default text model.` : "No part of the app uses it."}</p>
          {economy?.economyModel === m.id && <p>It is the economy model in Budget & alerts: choose another there.</p>}
          <p>The deployment itself stays in Azure.</p>
        </>
      ),
    });
    if (yes) saveList(saved.filter((x) => x.id !== m.id), `Removed “${m.label || m.deployment}”.`);
  }
  async function test(id) {
    setTests((t) => ({ ...t, [id]: "running" }));
    try {
      const result = await aiApi.testModel({ ref: id });
      setTests((t) => ({ ...t, [id]: result }));
    } catch (e) {
      setTests((t) => ({ ...t, [id]: { ok: false, detail: e.message } }));
    }
  }
  function addDeployment(a, d) {
    const taken = new Set(saved.map((m) => m.id));
    const base = slugOf(d.name) || "model";
    let id = base;
    for (let n = 2; BUILT_IN.has(id) || taken.has(id); n++) id = `${base.slice(0, 36)}-${n}`;
    const endpoint = trimSlash(a.endpoint);
    startEditing({ original: null, model: { ...BLANK, id, label: String(d.name).slice(0, 60), endpoint: endpoint && hostOf(endpoint) !== defaultHost ? endpoint : "", deployment: d.name, model: d.model ?? "" } });
  }

  const svc = (id) => group(id);
  const text = view?.ai?.chat;
  const services = [
    {
      id: "platform.chat",
      icon: Sparkles,
      title: "Default text model",
      sub: "Every part of the app without a model of its own: chats, missions, plans, reports",
      state: !text?.ready && view ? <Chip tone="bad">Not set up</Chip> : <HealthChip state={health.chat?.state ?? def?.state} detail={health.chat?.detail ?? def?.detail} />,
      detail: health.chat?.state && health.chat.state !== "ok" ? health.chat.detail : null,
      facts: [
        ["Resource", def?.host ?? text?.endpoint],
        ["Deployment", def?.deployment || text?.deployment],
        ["Kind", def ? KIND[def.kind] : null],
        ["Used by", work.data ? `${count((uses.default ?? []).filter((u) => u.as === "model").length)} parts of the app` : null],
        ["Room this minute", <Headroom key="room" headroom={def?.headroom} compact />],
        ...(def?.unsupported?.length
          ? [
              [
                "Refused",
                <span key="refused" className="aicf-chips">
                  {def.unsupported.map((p) => (
                    <Chip key={p} tone="warn" title="Azure refused this parameter: it is left out of its requests">
                      {p}
                    </Chip>
                  ))}
                </span>,
              ],
            ]
          : []),
      ],
      test: { kind: "model", currency, run: () => aiApi.testModel({ ref: "default" }) },
    },
    {
      id: "platform.embeddings",
      icon: Binary,
      title: "Embeddings model",
      sub: "Turns documents and questions into vectors for the knowledge search",
      state: waits("platform.embeddings") ? <Chip tone="info">Waiting for a restart</Chip> : <HealthChip state={health.embeddings?.state ?? emb?.state} detail={health.embeddings?.detail ?? emb?.detail} />,
      detail: health.embeddings?.state && health.embeddings.state !== "ok" ? health.embeddings.detail : null,
      facts: [
        ["Resource", emb?.host ?? view?.ai?.embeddings?.endpoint],
        ["Deployment", emb?.deployment || view?.ai?.embeddings?.deployment],
        ["Dimensions", view?.ai?.embeddings?.dimensions != null ? String(view.ai.embeddings.dimensions) : null],
      ],
      test: { kind: "check", run: () => checkGroup("platform.embeddings", svc("platform.embeddings")?.values ?? {}) },
    },
    {
      id: "platform.search",
      icon: Search,
      title: "Azure AI Search",
      sub: "The organisation's knowledge, profiles, records and knowledge sources",
      state: waits("platform.search") ? <Chip tone="info">Waiting for a restart</Chip> : <HealthChip state={health.search?.state} detail={health.search?.detail} />,
      detail: health.search?.state && health.search.state !== "ok" ? health.search.detail : null,
      facts: [
        ["Service", models.data?.services?.search?.endpoint ? hostOf(models.data.services.search.endpoint) : view?.ai?.search?.endpoint],
        ["Index", models.data?.services?.search?.index ?? view?.ai?.search?.index],
      ],
      test: { kind: "check", run: () => checkGroup("platform.search", svc("platform.search")?.values ?? {}) },
    },
    {
      id: "platform.docintel",
      icon: FileScan,
      title: "Document Intelligence",
      sub: "Passports at the avatar, and PDF and Office files",
      state: view && !view.ai?.docIntel?.endpoint ? <Chip tone="muted" icon={Power}>Off</Chip> : <HealthChip state={health.docintel?.state} detail={health.docintel?.detail} />,
      detail: health.docintel?.state && !["ok", "off"].includes(health.docintel.state) ? health.docintel.detail : null,
      facts: [
        ["Resource", view?.ai?.docIntel?.endpoint ?? (models.data?.services?.docIntel?.endpoint ? hostOf(models.data.services.docIntel.endpoint) : null)],
        ["API version", view?.ai?.docIntel?.apiVersion ?? models.data?.services?.docIntel?.apiVersion],
      ],
      test: { kind: "check", run: () => checkGroup("platform.docintel", svc("platform.docintel")?.values ?? {}) },
    },
  ];

  return (
    <div className="aicf" data-raw>
      {view?.identity && (
        <IdentityNote identity={view.identity}>It needs Cognitive Services OpenAI User on each model's AI resource, Cognitive Services User on Document Intelligence's, and Search Service Contributor with Search Index Data Contributor on the search service.</IdentityNote>
      )}
      {platform.error && !view && <p className="aicf-callout is-bad">Could not read how the services stand: {platform.error}</p>}
      {view && <RestartBanner restart={view.restart} onDone={platform.load} />}

      <section className="aicf-block" aria-labelledby="aicf-svcs">
        <div className="aicf-block-head">
          <h3 id="aicf-svcs">Default models and AI services</h3>
          <button
            type="button"
            className="btn-secondary btn-small"
            disabled={models.loading || over.loading}
            onClick={() => {
              models.reload();
              over.reload();
              work.reload();
              platform.load();
            }}
          >
            {models.loading || over.loading ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />} Refresh
          </button>
        </div>
        <div className="aicf-svcs">
          {services.map((s) => (
            <Service key={s.id} sid={s.id.replace(".", "-")} {...s} group={svc(s.id)} admin={admin} open={openSvc === s.id} onOpen={() => setOpenSvc((o) => (o === s.id ? null : s.id))} />
          ))}
        </div>
        {(models.error || over.error) && !models.data && (
          <p className="aicf-muted" role="status">
            The services' state could not be read: {failure(models.error ?? over.error)}
          </p>
        )}
      </section>

      <Card
        icon={BrainCircuit}
        title={list?.title ?? "More models"}
        sub="Model deployments beside the default text model, on the same AI resource or another: give a part of the app a smaller, faster or stronger model in Workloads. No keys: the app reaches them with its own identity."
        actions={
          admin && (
            <button type="button" className="btn-primary" disabled={Boolean(editing) || saver.saving || !list} onClick={() => startEditing({ original: null, model: { ...BLANK } })}>
              <Plus size={14} aria-hidden="true" /> Add a model
            </button>
          )
        }
      >
        {saver.errors.length > 0 && !editing && (
          <div className="banner-error" role="alert">
            {saver.errors.map((e) => (
              <div key={e}>{e}</div>
            ))}
          </div>
        )}
        <div>
          {editing && !editing.original && (
            <ModelForm
              key={editing.key}
              initial={editing.model}
              isNew
              taken={new Set(saved.map((m) => m.id))}
              defaultHost={defaultHost}
              defaultEndpoint={def?.endpoint ?? ""}
              kindField={list?.fields?.[0]?.fields?.find((f) => f.key === "kind")}
              saving={saver.saving}
              errors={saver.errors}
              currency={currency}
              onSave={saveForm}
              onCancel={() => setEditing(null)}
            />
          )}
        </div>
        <ul className="aicf-models">
          {saved.map((m) =>
            editing?.original === m.id ? (
              <li key={m.id} className="aicf-model is-editing">
                <ModelForm
                  initial={{ ...BLANK, ...m }}
                  isNew={false}
                  taken={new Set(saved.filter((x) => x.id !== m.id).map((x) => x.id))}
                  defaultHost={defaultHost}
                  defaultEndpoint={def?.endpoint ?? ""}
                  kindField={list?.fields?.[0]?.fields?.find((f) => f.key === "kind")}
                  saving={saver.saving}
                  errors={saver.errors}
                  currency={currency}
                  onSave={saveForm}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <ModelCard
                key={m.id}
                m={m}
                c={catalog.find((x) => x.id === m.id)}
                uses={uses[m.id] ?? []}
                price={priceFor(prices, m.model, m.deployment)}
                defaultHost={defaultHost}
                admin={admin}
                busy={saver.saving || Boolean(editing)}
                lit={lit === `model:${m.id}`}
                currency={currency}
                test={tests[m.id]}
                go={go}
                onTest={() => test(m.id)}
                onEdit={() => startEditing({ original: m.id, model: m })}
                onToggle={() => saveList(saved.map((x) => (x.id === m.id ? { ...x, enabled: !m.enabled } : x)), m.enabled ? `“${m.label || m.deployment}” is off: the parts that chose it use the default text model.` : `“${m.label || m.deployment}” is on.`)}
                onRemove={() => remove(m)}
              />
            ),
          )}
          {!saved.length && !editing && (
            <li className="aicf-empty">
              <BrainCircuit size={16} aria-hidden="true" />
              <span>Only the default text model so far. Add a smaller or stronger deployment (or one from “Deployed in Azure” below) and choose it for a part in Workloads.</span>
            </li>
          )}
        </ul>
      </Card>

      <Deployed
        discovered={models.data?.discovered}
        error={models.error}
        loading={models.loading}
        admin={admin}
        saved={saved}
        onAdd={addDeployment}
        onRefresh={() => models.reload(true)}
      />
      <Toast text={saver.toast} />
      {dialog}
    </div>
  );
}
