import { useCallback, useEffect, useState } from "react";
import { Check, CircleCheck, CircleX, Copy, Database, LoaderCircle, PlugZap, RefreshCw, RotateCcw, Save, TriangleAlert } from "lucide-react";
import { api, useLive } from "../../api.js";
import { can } from "../access/accessStore.js";
import DataSources from "./integrations/DataSources.jsx";
import Modules from "./integrations/Modules.jsx";
import { PrepareStep, ReadinessStep, RequestStep, Step, TargetPicker } from "./integrations/SetupSteps.jsx";
import { setupApi } from "./integrations/setupApi.js";
import "./integrations/setup.css";

const KINDS = [
  {
    id: "dynamics",
    name: "Dynamics 365",
    icon: PlugZap,
    lead: "The customer's Dynamics 365: the environments the app keeps its records in (Customer Service, Sales, Contact Center), and the other apps it reads (Field Service, Customer Insights, Project Operations, the finance and operations apps, Business Central).",
    connect: (app) => `Enter the URL of the environment your administrator gave you (Customer Service first: https://<name>.crm<N>.dynamics.com), test it with the app's identity (${app}), save, then apply. The other Dynamics 365 apps are switched on in step 3.`,
    steps: { ask: 1, connect: 2, modules: 3, check: 4, prepare: 5, sources: 6 },
  },
  {
    id: "fabric",
    name: "Microsoft Fabric",
    icon: Database,
    lead: "The Eventhouse the app streams its operational data to and reads history from (KQL): reports, Ask Fabric and the dashboards' trends.",
    connect: (app) => `Enter the Eventhouse's Query URI and the KQL database your administrator gave you, test them with the app's identity (${app}), save, then apply.`,
    steps: { ask: 1, connect: 2, check: 3, prepare: 4, sources: 5 },
  },
];
const ROLE_NAME = { service: "Customer Service", sales: "Sales", contactCenter: "Contact Center" };

const valuesOf = (section) => Object.fromEntries(section.fields.map((f) => [f.key, f.saved ?? f.running ?? ""]));

/** One field: a text box, or the choices for where hand-offs go. */
function Field({ field, value, onChange }) {
  const id = `int-${field.key}`;
  return (
    <div className="adm-field">
      <div className="adm-field-top">
        <label htmlFor={id}>{field.label}</label>
        {field.deployment && value !== field.deployment && (
          <button type="button" className="adm-link" onClick={() => onChange(field.deployment)} title={`The deployment's: ${field.deployment}`}>
            <RotateCcw size={12} aria-hidden="true" /> Deployment's
          </button>
        )}
      </div>
      {field.kind === "choice" ? (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {field.options.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      ) : (
        <input id={id} type="text" value={value} spellCheck={false} autoComplete="off" placeholder={field.deployment || ""} onChange={(e) => onChange(e.target.value)} />
      )}
      <div className="adm-field-foot">
        <small>{field.hint}</small>
      </div>
    </div>
  );
}

/**
 * Admin › Integrations: connect the customer's own Dynamics 365 and Microsoft Fabric in the app, with no code change or
 * redeployment, step by step: ask their administrator for a non-production environment (the request is generated),
 * connect it (tested with the app's own identity, keyless, saved, applied by one restart), choose the Dynamics 365
 * modules the organisation runs and where each lives, check what it has, let the app prepare what it lacks, and add the
 * views, tables, data entities and KQL queries the Designer's processes and agents read.
 */
export default function IntegrationsSettings() {
  const [view, setView] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [tests, setTests] = useState({});
  const [working, setWorking] = useState(null);
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState(null);
  const [setup, setSetup] = useState(null);
  const [sources, setSources] = useState(null);
  const [chosen, setChosen] = useState({});
  const editable = can("integrations.manage");

  const take = useCallback((next) => {
    setView(next);
    setDrafts({ dynamics: valuesOf(next.dynamics), fabric: valuesOf(next.fabric) });
  }, []);
  const load = useCallback(() => api.integrationSettings().then(take, (e) => setErrors({ all: [e.message] })), [take]);
  const loadSetup = useCallback(
    () =>
      Promise.all([setupApi.view(), setupApi.sources()]).then(
        ([next, list]) => {
          setSetup(next);
          setSources(list);
        },
        (e) => setErrors((x) => ({ ...x, setup: e.message })),
      ),
    [],
  );
  // A module switched here: what waits for a restart is read again, without touching the forms being edited.
  const onModules = useCallback(() => Promise.all([api.integrationSettings().then(setView, () => {}), loadSetup()]), [loadSetup]);
  useEffect(() => {
    load();
    loadSetup();
  }, [load, loadSetup]);
  // A preparation running in another console, or finishing here.
  useLive("integrations.setup", loadSetup);

  if (!view) return <div className="aur-muted">{errors.all ? `Could not load the integrations: ${errors.all[0]}` : "Loading the integrations…"}</div>;
  const app = view.identity.clientId ? `app ID ${view.identity.clientId}` : "the app's identity";
  const pending = KINDS.some((k) => view[k.id].pending);

  async function act(kind, what, request) {
    setWorking(`${kind}:${what}`);
    setErrors((e) => ({ ...e, [kind]: null }));
    try {
      return await request();
    } catch (error) {
      setErrors((e) => ({ ...e, [kind]: error.errors ?? [error.message] }));
      return null;
    } finally {
      setWorking(null);
    }
  }
  const test = (kind) =>
    act(kind, "test", async () => {
      setTests((t) => ({ ...t, [kind]: null }));
      const result = await api.testIntegration(kind, drafts[kind]);
      setTests((t) => ({ ...t, [kind]: result }));
    });
  const save = (kind) =>
    act(kind, "save", async () => {
      take(await api.saveIntegration(kind, drafts[kind]));
      const k = KINDS.find((x) => x.id === kind);
      setNotice(`${k.name}: saved. Check it (step ${k.steps.check}), and apply to start using it.`);
      await loadSetup();
    });
  const reset = (kind) => {
    if (!window.confirm("Go back to the deployment's settings for this connection? It applies at the next restart.")) return;
    act(kind, "reset", async () => {
      take(await api.resetIntegration(kind));
      await loadSetup();
    });
  };
  const apply = async () => {
    if (!window.confirm("Apply the saved connections now? The app restarts: every console reconnects by itself within about a minute.")) return;
    setWorking("apply");
    try {
      const r = await api.applyIntegrations();
      setNotice(r.message);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setWorking(null);
    }
  };
  const copy = (text) => navigator.clipboard?.writeText(text).then(() => setNotice(`Copied ${text}`), () => {});

  return (
    <div className="adm-int" data-raw>
      <div className="adm-banner" role="note">
        <PlugZap size={14} aria-hidden="true" /> The app connects with its own identity: no keys or passwords are stored. It runs as {view.identity.kind}
        {view.identity.clientId && (
          <>
            {" "}
            · app ID <code>{view.identity.clientId}</code>
            <button type="button" className="adm-link" onClick={() => copy(view.identity.clientId)} aria-label="Copy the app ID">
              <Copy size={12} aria-hidden="true" />
            </button>
          </>
        )}
        {view.identity.tenantId && (
          <>
            {" "}
            · tenant <code>{view.identity.tenantId}</code>
          </>
        )}
      </div>
      {pending && (
        <div className="adm-banner adm-int-pending" role="status">
          <TriangleAlert size={14} aria-hidden="true" /> Saved connections are waiting: they apply when the app restarts.
          <button type="button" className="btn-primary" disabled={Boolean(working) || !editable} onClick={apply} data-perm="integrations.manage">
            {working === "apply" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />} {view.restart.automatic ? "Apply now (restarts the app)" : "Apply"}
          </button>
        </div>
      )}
      {notice && (
        <div className="adm-banner" role="status">
          <Check size={14} aria-hidden="true" /> {notice}
        </div>
      )}
      {errors.setup && (
        <div className="banner-error" role="alert">
          The guided setup could not be read: {errors.setup}
        </div>
      )}
      {KINDS.map((k) => {
        const section = view[k.id];
        const draft = drafts[k.id] ?? {};
        const result = tests[k.id];
        const Icon = k.icon;
        const connected = k.id === "dynamics" ? section.status.environments.some((e) => e.ok) : section.status.enabled && !section.status.lastError;
        const side = setup?.[k.id] ?? null;
        const targets = side?.targets ?? [];
        const target = targets.find((t) => t.id === chosen[k.id]) ?? targets[0] ?? null;
        const check = target?.check ?? null;
        const job = side?.job ?? null;
        const production = check?.ok && check.items.find((i) => i.id === "environment")?.status === "blocked";
        const count = sources?.sources.filter((s) => (k.id === "dynamics" ? ["dynamics", "operations", "businesscentral"] : ["fabric"]).includes(s.system)).length ?? 0;
        const modules = side?.modules ?? null;
        const n = k.steps;
        const stateOf = {
          ask: targets.length ? ["Done", "ok"] : ["Start here", "info"],
          connect: connected ? ["Connected", "ok"] : section.pending ? ["Saved: apply to use it", "warn"] : targets.length ? ["Not answering", "bad"] : ["Not connected", "muted"],
          modules: !modules ? ["—", "muted"] : modules.restart ? [`${modules.on} of ${modules.total} on · apply to restart`, "warn"] : [`${modules.on} of ${modules.total} on`, modules.on ? "ok" : "muted"],
          check: !target ? ["—", "muted"] : !check ? ["Not checked", "muted"] : !check.ok ? ["Could not check", "bad"] : check.summary.ready ? ["Ready", "ok"] : [[check.summary.toPrepare && `${check.summary.toPrepare} to add`, check.summary.blocked && `${check.summary.blocked} for your administrator`].filter(Boolean).join(" · ") || "Building", check.summary.blocked ? "bad" : "warn"],
          prepare: job?.status === "running" ? ["Running", "info"] : production ? ["Not in production", "bad"] : job && job.target === target?.id ? (job.status === "done" ? ["Done", "ok"] : ["Some steps failed", "bad"]) : check?.ok && check.summary.toPrepare ? ["To do", "warn"] : ["—", "muted"],
          sources: [`${count} ${count === 1 ? "source" : "sources"}`, count ? "ok" : "muted"],
        };
        const switchedOff = k.id === "dynamics" ? (section.switchedOff ?? []) : [];
        const pick = (id) => setChosen((c) => ({ ...c, [k.id]: id }));
        return (
          <section key={k.id} className="adm-int-card">
            <header>
              <Icon size={20} aria-hidden="true" />
              <div>
                <h3>{k.name}</h3>
                <p>{k.lead}</p>
              </div>
              <span className={`chip ${connected ? "chip-ok" : "chip-muted"}`}>{connected ? "Connected" : k.id === "dynamics" ? (section.status.enabled ? "Not answering" : "Off") : section.status.enabled ? "Not answering" : "Off"}</span>
            </header>
            <p className="aur-muted adm-int-source">
              Running with {section.source === "app" ? `the connection saved here${section.appliedAt ? ` (${new Date(section.appliedAt).toLocaleString()})` : ""}` : "the deployment's settings"}
              {section.savedAt && section.pending ? ` · saved by ${section.savedBy ?? "an administrator"} ${new Date(section.savedAt).toLocaleString()}, waiting for a restart` : ""}
            </p>
            {k.id === "dynamics" && section.status.environments.length > 0 && (
              <ul className="adm-int-status">
                {section.status.environments.map((e) => (
                  <li key={e.key}>
                    {e.ok ? <CircleCheck size={14} aria-hidden="true" /> : <CircleX size={14} aria-hidden="true" />} {e.label}: {e.url} {e.ok ? "" : `· ${e.error ?? "not answering"}`}
                  </li>
                ))}
              </ul>
            )}
            {k.id === "fabric" && section.status.enabled && (
              <ul className="adm-int-status">
                <li>
                  {section.status.lastError ? <CircleX size={14} aria-hidden="true" /> : <CircleCheck size={14} aria-hidden="true" />} Database {section.status.database} · {section.status.rows.toLocaleString()} rows streamed since the start{section.status.lastError ? ` · last error: ${section.status.lastError}` : ""}
                </li>
              </ul>
            )}
            {!setup && !errors.setup ? (
              <p className="aur-muted">Reading the guided setup…</p>
            ) : (
              <ol className="ints-steps">
                <li>
                  <Step n={n.ask} title="Ask your administrator" status={stateOf.ask[0]} tone={stateOf.ask[1]} open={!targets.length}>
                    <RequestStep key={`${k.id}:${(modules?.ids ?? []).join(",")}`} kind={k.id} identity={view.identity} onNotice={setNotice} />
                  </Step>
                </li>
                <li>
                  <Step n={n.connect} title="Connect" status={stateOf.connect[0]} tone={stateOf.connect[1]} open={!connected}>
                    <p>{k.connect(app)}</p>
                    <div className="adm-int-fields">
                      {section.fields.map((f) => (
                        <Field key={f.key} field={f} value={draft[f.key] ?? ""} onChange={(value) => setDrafts((d) => ({ ...d, [k.id]: { ...d[k.id], [f.key]: value } }))} />
                      ))}
                    </div>
                    {switchedOff.length > 0 && (
                      <p className="ints-warn">
                        <TriangleAlert size={13} aria-hidden="true" /> {switchedOff.map((r) => ROLE_NAME[r]).join(", ")} {switchedOff.length === 1 ? "is" : "are"} switched off in step {n.modules}: the app leaves {switchedOff.length === 1 ? "its environment" : "their environments"} empty from the next start, whatever is entered here.
                      </p>
                    )}
                    {errors[k.id] && (
                      <div className="banner-error adm-errors" role="alert">
                        {errors[k.id].map((e) => (
                          <div key={e}>{e}</div>
                        ))}
                      </div>
                    )}
                    {result && (
                      <div className={`adm-int-test ${result.ok ? "is-ok" : "is-bad"}`} role="status">
                        {result.checks.length === 0 && <p>{result.detail}</p>}
                        {result.checks.map((c) => (
                          <div key={`${c.target}-${c.url}`} className="adm-int-check">
                            {c.ok ? <CircleCheck size={15} aria-hidden="true" /> : <CircleX size={15} aria-hidden="true" />}
                            <span>
                              <strong>{c.target}</strong> · {c.detail} <small>({c.ms} ms)</small>
                              {c.advice && <em>{c.advice}</em>}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    <footer className="adm-int-foot">
                      <button type="button" className="btn-secondary" disabled={Boolean(working)} onClick={() => test(k.id)} data-perm="integrations.manage">
                        {working === `${k.id}:test` ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <PlugZap size={14} aria-hidden="true" />} Test connection
                      </button>
                      <button type="button" className="btn-primary" disabled={Boolean(working) || !editable} onClick={() => save(k.id)} data-perm="integrations.manage">
                        {working === `${k.id}:save` ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save
                      </button>
                      {(section.source === "app" || section.savedAt) && (
                        <button type="button" className="btn-small" disabled={Boolean(working) || !editable} onClick={() => reset(k.id)} data-perm="integrations.manage">
                          <RotateCcw size={13} aria-hidden="true" /> Use the deployment's settings
                        </button>
                      )}
                    </footer>
                  </Step>
                </li>
                {n.modules && (
                  <li>
                    <Step n={n.modules} title="Modules" status={stateOf.modules[0]} tone={stateOf.modules[1]}>
                      <Modules editable={editable} onChanged={onModules} onNotice={setNotice} />
                    </Step>
                  </li>
                )}
                <li>
                  <Step n={n.check} title="Check readiness" status={stateOf.check[0]} tone={stateOf.check[1]} open={Boolean(target) && !check?.summary?.ready}>
                    <p>What the {k.id === "dynamics" ? "environment" : "KQL database"} has of the {k.id === "dynamics" ? "tables, columns and keys" : "tables and functions"} the app needs ({setup?.edition.name ?? "this"} edition), and what is missing{k.id === "dynamics" ? `: the app's own records, in the environments of step ${n.connect}. Each module has its own check in step ${n.modules}` : ""}.</p>
                    <TargetPicker targets={targets} value={target?.id} onChange={pick} />
                    <ReadinessStep kind={k.id} target={target} editable={editable} onChanged={loadSetup} onNotice={setNotice} steps={n} />
                  </Step>
                </li>
                <li>
                  <Step n={n.prepare} title="Prepare" status={stateOf.prepare[0]} tone={stateOf.prepare[1]} open={Boolean(check?.ok && check.summary.toPrepare) || job?.status === "running"}>
                    <p>The app adds what is missing itself, as the setup scripts would: it never changes or deletes what is there, and never works in a production {k.id === "dynamics" ? "environment" : "database"}.</p>
                    <TargetPicker targets={targets} value={target?.id} onChange={pick} />
                    <PrepareStep kind={k.id} target={target} job={job} editable={editable} onChanged={loadSetup} steps={n} />
                  </Step>
                </li>
                <li>
                  <Step n={n.sources} title="Data sources for the Designer" status={stateOf.sources[0]} tone={stateOf.sources[1]}>
                    {sources ? <DataSources kind={k.id} targets={side?.sourceTargets ?? targets} erp={side?.erp ?? null} sources={sources.sources} keptIn={sources.keptIn} editable={editable} onChanged={loadSetup} onNotice={setNotice} /> : <p className="aur-muted">Reading the data sources…</p>}
                  </Step>
                </li>
              </ol>
            )}
          </section>
        );
      })}
    </div>
  );
}
