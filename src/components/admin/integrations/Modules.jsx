import { useCallback, useEffect, useState } from "react";
import { Building2, CircleCheck, CircleX, Copy, FolderKanban, Headset, IdCard, Landmark, ListChecks, LoaderCircle, Mail, Megaphone, PhoneCall, PlugZap, Save, Store, TrendingUp, Truck, UsersRound, Wrench } from "lucide-react";
import { useLive } from "../../../api.js";
import { setupApi } from "./setupApi.js";
import { Readiness, when } from "./SetupSteps.jsx";

const ICONS = { customerService: Headset, sales: TrendingUp, contactCenter: PhoneCall, fieldService: Wrench, customerInsightsJourneys: Megaphone, customerInsightsData: UsersRound, projectOperations: FolderKanban, finance: Landmark, supplyChain: Truck, commerce: Store, humanResources: IdCard, businessCentral: Building2 };
const TONE = { on: "ok", off: "muted", stopping: "warn", starting: "warn", unplaced: "warn" };
const HOME_ORDER = ["dataverse", "operations", "businesscentral"];

/** What a connection test found: the place answered with the app's identity, or why not and what to do. */
function TestResult({ result }) {
  if (!result) return null;
  return (
    <div className={`adm-int-test ${result.ok ? "is-ok" : "is-bad"}`} role="status">
      <div className="adm-int-check">
        {result.ok ? <CircleCheck size={15} aria-hidden="true" /> : <CircleX size={15} aria-hidden="true" />}
        <span>
          {result.target && <strong>{result.target} · </strong>}
          {result.ok ? result.detail : result.error} {result.ms != null && <small>({result.ms} ms)</small>}
          {result.advice && <em>{result.advice}</em>}
        </span>
      </div>
    </div>
  );
}

/** The request for one module, to copy, email or read. */
function ModuleRequest({ id, onNotice }) {
  const [mail, setMail] = useState(null);
  const [error, setError] = useState(null);
  const [shown, setShown] = useState(false);
  const load = () =>
    setupApi.moduleRequest(id).then(
      (m) => (setMail(m), m),
      (e) => (setError(e.message), null),
    );
  const copy = async () => {
    const m = mail ?? (await load());
    if (!m) return;
    navigator.clipboard?.writeText(`${m.subject}\n\n${m.text}`).then(
      () => onNotice("The request is copied: paste it into an email or a ticket"),
      () => onNotice("The browser did not allow copying: read the request and copy it from there"),
    );
  };
  const read = async () => {
    if (!mail) await load();
    setShown((s) => !s);
  };
  const email = async () => {
    const m = mail ?? (await load());
    if (!m) return;
    if (!m.complete) navigator.clipboard?.writeText(m.text).then(() => onNotice("The email has the start of the request: the full text is copied, paste it in"), () => {});
    window.location.href = m.mailto;
  };
  return (
    <>
      <button type="button" className="btn-small" onClick={copy}>
        <Copy size={13} aria-hidden="true" /> Copy the request
      </button>
      <button type="button" className="btn-small" onClick={email}>
        <Mail size={13} aria-hidden="true" /> Email it
      </button>
      <button type="button" className="adm-link" onClick={read}>
        {shown ? "Hide the request" : "Read the request"}
      </button>
      {error && <span className="banner-error">{error}</span>}
      {shown && mail && (
        <pre className="ints-text ints-module-request" aria-label={mail.subject}>
          {`${mail.subject}\n\n${mail.text}`}
        </pre>
      )}
    </>
  );
}

/** Where a module lives, as a form: its own Dataverse environment (or the Customer Service one), or Business Central's place. */
function Place({ m, homes, draft, setDraft, companies }) {
  if (m.role) {
    return (
      <p className="ints-module-where">
        Its environment: {m.url ? <code>{m.host}</code> : <span className="aur-muted">none yet</span>} · set in step 2 (Connect)
      </p>
    );
  }
  if (m.home === "dataverse") {
    const service = homes.dataverse.serviceUrl;
    return (
      <div className="ints-module-place" role="radiogroup" aria-label={`Where ${m.name} lives`}>
        <label>
          <input type="radio" checked={!draft.own} onChange={() => setDraft({ ...draft, own: false })} /> The Customer Service environment {service ? <code>{service.replace(/^https:\/\//, "")}</code> : <span className="aur-muted">(not set in step 2 yet)</span>}
        </label>
        <label>
          <input type="radio" checked={draft.own} onChange={() => setDraft({ ...draft, own: true })} /> Another environment
        </label>
        {draft.own && <input type="text" value={draft.url} spellCheck={false} autoComplete="off" placeholder="https://contoso-fs.crm4.dynamics.com" aria-label={`${m.name}'s environment URL`} onChange={(e) => setDraft({ ...draft, url: e.target.value })} />}
      </div>
    );
  }
  if (m.home === "businesscentral") {
    return (
      <div className="adm-int-fields ints-module-fields">
        <div className="adm-field">
          <label htmlFor={`bc-tenant-${m.id}`}>Tenant</label>
          <input id={`bc-tenant-${m.id}`} type="text" value={draft.tenant} spellCheck={false} autoComplete="off" placeholder={homes.businesscentral.defaultTenant ?? "contoso.com or its tenant ID"} onChange={(e) => setDraft({ ...draft, tenant: e.target.value })} />
          <div className="adm-field-foot">
            <small>Empty: the app's own tenant</small>
          </div>
        </div>
        <div className="adm-field">
          <label htmlFor={`bc-env-${m.id}`}>Environment</label>
          <input id={`bc-env-${m.id}`} type="text" value={draft.environment} spellCheck={false} autoComplete="off" placeholder="Sandbox" onChange={(e) => setDraft({ ...draft, environment: e.target.value })} />
          <div className="adm-field-foot">
            <small>Its name in the Business Central admin center</small>
          </div>
        </div>
        <div className="adm-field">
          <label htmlFor={`bc-company-${m.id}`}>Company</label>
          <select id={`bc-company-${m.id}`} value={draft.company} onChange={(e) => setDraft({ ...draft, company: e.target.value, companyName: companies?.find((c) => c.id === e.target.value)?.name ?? "" })}>
            <option value="">{companies ? "Choose the company…" : draft.companyName || "Test the connection to list them"}</option>
            {draft.company && !companies?.some((c) => c.id === draft.company) && <option value={draft.company}>{draft.companyName || draft.company}</option>}
            {(companies ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>
    );
  }
  return null;
}

/** One module: what the app does with it, its switch, where it lives, a connection test, its readiness and the request. */
function ModuleCard({ m, homes, editable, busy, onSave, onNotice, onTest, onCheck }) {
  const Icon = ICONS[m.id] ?? PlugZap;
  const saved = JSON.stringify(placeDraft(m, homes));
  const [draft, setDraft] = useState(() => placeDraft(m, homes));
  const [test, setTest] = useState(null);
  const [companies, setCompanies] = useState(null);
  // What is saved changed (here or in another console): the form starts from it again.
  useEffect(() => setDraft(JSON.parse(saved)), [saved]);
  const changed = JSON.stringify(placeValues(m, draft)) !== JSON.stringify(placeValues(m, JSON.parse(saved)));
  const toggle = () => {
    if (m.role && m.switched && !window.confirm(`Switch ${m.name} off? From the next start (Apply) the app writes nothing there. ${m.whenOff}`)) return;
    onSave(m.id, { enabled: !m.switched }, m.switched ? `${m.name} is off${m.role ? " from the next start: apply to restart the app" : ""}` : `${m.name} is on${m.role ? " from the next start: apply to restart the app" : ""}`);
  };
  const tryIt = async () => {
    setTest(null);
    const result = await onTest(m.id, placeValues(m, draft));
    if (result) {
      setTest(result);
      if (result.companies) setCompanies(result.companies);
    }
  };
  const check = m.check;
  return (
    <details className={`ints-module is-${m.state}`}>
      <summary>
        <Icon size={16} aria-hidden="true" />
        <strong>{m.name}</strong>
        <small className="aur-muted">{m.writes ? "the app keeps records here" : "read only"}</small>
        <span className={`chip chip-${TONE[m.state] ?? "muted"}`}>{m.stateText}</span>
      </summary>
      <div className="ints-module-body">
        <p>{m.uses}</p>
        <dl className="ints-identity ints-module-facts">
          <dt>Relies on it</dt>
          <dd>{m.relies.join(" · ") || "Nothing yet"}</dd>
          <dt>When it is off</dt>
          <dd>{m.whenOff}</dd>
          <dt>It {m.writes ? "uses" : "reads"}</dt>
          <dd>{m.reads.map((r) => `${r.label} (${r.name})`).join(", ")}</dd>
          {m.sources.length > 0 && (
            <>
              <dt>Designer lists</dt>
              <dd>{m.sources.map((s) => `“${s}”`).join(", ")}</dd>
            </>
          )}
          {m.savedAt && (
            <>
              <dt>Saved</dt>
              <dd>
                {when(m.savedAt)}
                {m.savedBy ? ` by ${m.savedBy}` : ""}
              </dd>
            </>
          )}
        </dl>
        <Place m={m} homes={homes} draft={draft} setDraft={setDraft} companies={companies} />
        <div className="ints-actions">
          <label className="ints-switch">
            <input type="checkbox" checked={m.switched} disabled={!editable || Boolean(busy)} onChange={toggle} data-perm="integrations.manage" /> {m.switched ? "On" : "Off"}
          </label>
          {!m.role && m.home !== "operations" && (
            <button type="button" className="btn-small" disabled={!editable || Boolean(busy) || !changed} onClick={() => onSave(m.id, placeValues(m, draft), `${m.name}: where it lives is saved`)} data-perm="integrations.manage">
              {busy === `save:${m.id}` ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Save size={13} aria-hidden="true" />} Save where it lives
            </button>
          )}
          {m.home !== "operations" && (
            <button type="button" className="btn-small" disabled={!editable || Boolean(busy)} onClick={tryIt} data-perm="integrations.manage">
              {busy === `test:${m.id}` ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <PlugZap size={13} aria-hidden="true" />} Test connection
            </button>
          )}
          <button type="button" className="btn-small" disabled={!editable || Boolean(busy)} onClick={() => onCheck(m.id)} data-perm="integrations.manage">
            {busy === `check:${m.id}` ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <ListChecks size={13} aria-hidden="true" />} {check ? "Check again" : "Check readiness"}
          </button>
        </div>
        <TestResult result={test} />
        {check && (
          <div className="ints-module-check">
            <small className="aur-muted">
              {check.where ? `${check.where} · ` : ""}checked {when(check.checkedAt)}
            </small>
            <Readiness check={check} kind="module" onNotice={onNotice} />
          </div>
        )}
        <div className="ints-actions">
          <span className="aur-muted">For your administrator:</span>
          <ModuleRequest id={m.id} onNotice={onNotice} />
        </div>
      </div>
    </details>
  );
}

const placeDraft = (m, homes) =>
  m.home === "businesscentral"
    ? { tenant: homes.businesscentral.tenant === homes.businesscentral.defaultTenant ? "" : homes.businesscentral.tenant ?? "", environment: homes.businesscentral.environment ?? "", company: homes.businesscentral.company ?? "", companyName: homes.businesscentral.companyName ?? "" }
    : { own: Boolean(m.own), url: m.own ?? "" };
const placeValues = (m, d) => (m.home === "businesscentral" ? { tenant: d.tenant.trim(), environment: d.environment.trim(), company: d.company, companyName: d.companyName } : m.home === "dataverse" && !m.role ? { url: d.own ? d.url.trim() : "" } : {});

/** The finance and operations environment and legal entity Finance, Supply Chain Management, Commerce and Human Resources share. */
function OperationsPlace({ home, first, editable, busy, onSaveHome, onTest }) {
  const [url, setUrl] = useState(home.url ?? "");
  const [company, setCompany] = useState(home.company ?? "");
  const [test, setTest] = useState(null);
  const [companies, setCompanies] = useState(null);
  useEffect(() => {
    setUrl(home.url ?? "");
    setCompany(home.company ?? "");
  }, [home.url, home.company]);
  const changed = url.trim().toLowerCase() !== (home.url ?? "") || company.trim().toLowerCase() !== (home.company ?? "");
  const tryIt = async () => {
    setTest(null);
    const result = await onTest(first, { url: url.trim(), company: company.trim() });
    if (result) {
      setTest(result);
      if (result.companies) setCompanies(result.companies);
    }
  };
  return (
    <div className="ints-home-place">
      <div className="adm-int-fields ints-module-fields">
        <div className="adm-field">
          <label htmlFor="fno-url">Environment</label>
          <input id="fno-url" type="text" value={url} spellCheck={false} autoComplete="off" placeholder="https://contoso.sandbox.operations.dynamics.com" onChange={(e) => setUrl(e.target.value)} />
          <div className="adm-field-foot">
            <small>{home.kind?.label ?? "The app must be registered there: System administration › Setup › Microsoft Entra applications"}</small>
          </div>
        </div>
        <div className="adm-field">
          <label htmlFor="fno-company">Legal entity</label>
          {companies?.length ? (
            <select id="fno-company" value={company} onChange={(e) => setCompany(e.target.value)}>
              <option value="">Every legal entity the app can read</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id.toUpperCase()} · {c.name}
                </option>
              ))}
            </select>
          ) : (
            <input id="fno-company" type="text" value={company} spellCheck={false} autoComplete="off" placeholder="usmf (empty: every legal entity)" onChange={(e) => setCompany(e.target.value)} />
          )}
        </div>
      </div>
      <div className="ints-actions">
        <button type="button" className="btn-small" disabled={!editable || Boolean(busy) || !changed} onClick={() => onSaveHome({ url: url.trim(), company: company.trim() })} data-perm="integrations.manage">
          {busy === "save:operations" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Save size={13} aria-hidden="true" />} Save the environment
        </button>
        <button type="button" className="btn-small" disabled={!editable || Boolean(busy) || !url.trim()} onClick={tryIt} data-perm="integrations.manage">
          {busy === `test:${first}` ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <PlugZap size={13} aria-hidden="true" />} Test connection
        </button>
        {home.savedAt && (
          <small className="aur-muted">
            Saved {when(home.savedAt)}
            {home.savedBy ? ` by ${home.savedBy}` : ""}
          </small>
        )}
      </div>
      <TestResult result={test} />
    </div>
  );
}

/**
 * Step 2 of Dynamics 365 (Modules): the apps an organisation runs, grouped by where they live. Customer Service, Sales and
 * Contact Center hold the app's own records (their environments are in Connect; a switch applies at the next start);
 * the others are read only: their tables or data entities become lists for the Designer, and a switch applies at once.
 */
export default function Modules({ editable, onChanged, onNotice }) {
  const [view, setView] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => setupApi.modules().then(setView, (e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);
  // A module switched in another console.
  useLive("integrations.setup", load);

  const run = async (what, request) => {
    setBusy(what);
    setError(null);
    try {
      return await request();
    } catch (e) {
      setError(e.errors?.join(" · ") ?? e.message);
      return null;
    } finally {
      setBusy(null);
    }
  };
  const save = (id, values, notice) =>
    run(`save:${id}`, async () => {
      setView(await setupApi.saveModule(id, values));
      onNotice(notice);
      await onChanged();
    });
  const saveHome = (values) =>
    run("save:operations", async () => {
      setView(await setupApi.saveHome("operations", values));
      onNotice("The finance and operations environment is saved");
      await onChanged();
    });
  const test = (id, values) => run(`test:${id}`, () => setupApi.testModule(id, values));
  const check = (id) =>
    run(`check:${id}`, async () => {
      await setupApi.checkModule(id);
      setView(await setupApi.modules());
    });

  if (!view) return error ? <div className="banner-error">{error}</div> : <p className="aur-muted">Reading the modules…</p>;
  const byHome = HOME_ORDER.map((home) => [home, view.modules.filter((m) => m.home === home)]);
  return (
    <div className="ints-modules">
      <p>
        Switch on the Dynamics 365 apps your organisation runs. Customer Service, Sales and Contact Center are where the app keeps its records: their environments are in step 2, and a switch applies at the next restart. The others are read only: their tables become lists for the Designer (step 6), and a switch applies at once. Each has its own test with the app's identity, a readiness check and a request for your administrator.
      </p>
      {error && (
        <div className="banner-error" role="alert">
          {error}
        </div>
      )}
      {byHome.map(([home, list]) => (
        <section key={home} className="ints-home" aria-label={view.homes[home].label}>
          <header>
            <h4>{view.homes[home].label}</h4>
            <small className="aur-muted">
              {view.homes[home].detail} · <code>{view.homes[home].where}</code>
            </small>
          </header>
          {home === "operations" && <OperationsPlace home={view.homes.operations} first={list[0].id} editable={editable} busy={busy} onSaveHome={saveHome} onTest={test} />}
          {list.map((m) => (
            <ModuleCard key={m.id} m={m} homes={view.homes} editable={editable} busy={busy} onSave={save} onNotice={onNotice} onTest={test} onCheck={check} />
          ))}
        </section>
      ))}
    </div>
  );
}
