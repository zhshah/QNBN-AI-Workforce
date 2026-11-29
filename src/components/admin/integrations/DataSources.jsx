import { useEffect, useMemo, useState } from "react";
import { Database, Eye, LoaderCircle, Pencil, Plus, RefreshCw, Save, Search, Trash, TriangleAlert } from "lucide-react";
import { setupApi } from "./setupApi.js";
import { TargetPicker, when } from "./SetupSteps.jsx";

const KIND_LABEL = { view: "a view", table: "a table", query: "a KQL query", entity: "an entity" };
const MODES = {
  dynamics: [
    ["view", "A view, by its link"],
    ["table", "A table and its columns"],
  ],
  fabric: [
    ["query", "A KQL query"],
    ["table", "A table"],
  ],
};
// Offered on the Dynamics 365 card once a finance and operations app, or Business Central, is on (Modules).
const ERP_MODES = [
  ["operations", "A finance and operations data entity"],
  ["businesscentral", "A Business Central entity"],
];
const SYSTEMS = { dynamics: ["dynamics", "operations", "businesscentral"], fabric: ["fabric"] };
const MAX_COLUMNS = 40;
const shown = (type, v) => {
  if (v === null || v === undefined || v === "") return "—";
  if (type === "bool") return v ? "Yes" : "No";
  if (type === "date") return String(v).slice(0, 10);
  if (type === "money" && Number.isFinite(Number(v))) return `QAR ${Math.round(Number(v)).toLocaleString("en-US")}`;
  return String(v);
};

function RowsTable({ fields, rows }) {
  const columns = fields.slice(0, 6);
  if (!rows.length) return <p className="aur-muted">No rows.</p>;
  return (
    <div className="ints-rows">
      <table>
        <thead>
          <tr>
            <th>Record</th>
            {columns.map((f) => (
              <th key={f.key}>{f.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                {r.link ? (
                  <a href={r.link} target="_blank" rel="noreferrer">
                    {r.name}
                  </a>
                ) : (
                  r.name
                )}
              </td>
              {columns.map((f) => (
                <td key={f.key}>{shown(f.type, r.values?.[f.key])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Preview({ preview }) {
  return (
    <div className="ints-preview">
      <p>
        <strong>{preview.title}</strong> · {preview.describe} · {preview.total.toLocaleString("en-US")} {preview.total === 1 ? "row" : "rows"} read
        {preview.total >= preview.readRows ? ` (the first ${preview.readRows}: a process filters those)` : ""}
      </p>
      <div className="ints-fields" aria-label="Its columns">
        {preview.fields.map((f) => (
          <span key={f.key} className="chip chip-muted" title={`Key ${f.key}`}>
            {f.label} <small>{f.type}</small>
          </span>
        ))}
      </div>
      {preview.warnings.map((w) => (
        <p key={w} className="ints-warn">
          <TriangleAlert size={13} aria-hidden="true" /> {w}
        </p>
      ))}
      <RowsTable fields={preview.fields} rows={preview.rows} />
    </div>
  );
}

/** A saved source: what it reads, who uses it, its rows now; read again, renamed or removed. */
function SourceRow({ source, targets, editable, onChanged, onNotice }) {
  const [busy, setBusy] = useState(null);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const home = source.system === "dynamics" ? targets.find((t) => t.ref === source.url) : source.system === "fabric" ? targets.find((t) => t.database?.toLowerCase() === String(source.database ?? "").toLowerCase()) : null;
  const reach = source.problem
    ? `${source.problem}: the Designer can't read it`
    : source.system === "operations" || source.system === "businesscentral"
      ? null
      : !home
        ? `Its ${source.system === "dynamics" ? "environment" : "database"} is no longer connected in step 2${source.system === "dynamics" ? " or a module's" : ""}: the Designer can't read it`
        : !home.running
          ? "Its connection is saved but not applied yet: the Designer reads it once the app runs with it (Apply)"
          : null;
  const act = async (what, request, notice = null) => {
    setBusy(what);
    setError(null);
    try {
      await request();
      if (notice) onNotice(notice);
      if (what !== "rows") await onChanged();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const rename = () => {
    const name = window.prompt("The data source's name in the Designer (its key stays the same):", source.name);
    if (name && name.trim() && name.trim() !== source.name) act("rename", () => setupApi.updateSource(source.key, { name: name.trim() }), `Renamed to “${name.trim()}”`);
  };
  const remove = () => {
    if (window.confirm(`Remove “${source.name}”? The Designer no longer lists it.`)) act("remove", () => setupApi.removeSource(source.key), `Removed “${source.name}”`);
  };
  const used = source.usedBy.length;
  return (
    <li className="ints-source">
      <div className="ints-source-head">
        <Database size={16} aria-hidden="true" />
        <div>
          <strong>{source.name}</strong> <code title="Its key: processes name it by this, and it never changes">{source.key}</code>
          <small>
            {source.describe} · {source.fields.length} {source.fields.length === 1 ? "column" : "columns"} · {used ? `used by ${source.usedBy.map((s) => `“${s.name}”`).join(", ")}` : "no process uses it yet"}
          </small>
          <small className="aur-muted">
            Added {when(source.createdAt)}
            {source.createdBy ? ` by ${source.createdBy}` : ""}
            {source.updatedAt && source.updatedAt !== source.createdAt ? ` · changed ${when(source.updatedAt)}${source.updatedBy ? ` by ${source.updatedBy}` : ""}` : ""}
          </small>
        </div>
        <div className="ints-source-actions">
          <button type="button" className="icon-link" title="Its rows now, as the Designer reads them" disabled={Boolean(busy)} onClick={() => act("rows", async () => setRows(await setupApi.sourceRows(source.key)))}>
            {busy === "rows" ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
          </button>
          <button type="button" className="icon-link" title={`Read ${KIND_LABEL[source.kind]}'s definition again from ${source.systemLabel}`} disabled={Boolean(busy) || !editable} onClick={() => act("refresh", () => setupApi.updateSource(source.key, { refresh: true }), `“${source.name}” is read again from ${source.systemLabel}`)} data-perm="integrations.manage">
            {busy === "refresh" ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}
          </button>
          <button type="button" className="icon-link" title="Rename" disabled={Boolean(busy) || !editable} onClick={rename} data-perm="integrations.manage">
            <Pencil size={15} aria-hidden="true" />
          </button>
          <button type="button" className="icon-link" title={used ? "Processes use it: change them first" : "Remove"} disabled={Boolean(busy) || !editable || used > 0} onClick={remove} data-perm="integrations.manage">
            <Trash size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
      {reach && (
        <p className="ints-warn">
          <TriangleAlert size={13} aria-hidden="true" /> {reach}
        </p>
      )}
      {error && <div className="banner-error">{error}</div>}
      {rows && (
        <div className="ints-preview">
          <p className="aur-muted">
            {rows.total.toLocaleString("en-US")} {rows.total === 1 ? rows.noun?.[0] ?? "row" : rows.noun?.[1] ?? "rows"} read from {rows.system}
            {rows.note ? ` · ${rows.note}` : ""}
          </p>
          <RowsTable fields={source.fields} rows={rows.rows} />
        </div>
      )}
    </li>
  );
}

/**
 * A new source: a Dynamics 365 view by its link or a table (step 2's environments and the modules'), a finance and
 * operations data entity or a Business Central entity (once that module is on), a Fabric KQL query or table; previewed,
 * then saved.
 */
function AddSource({ kind, targets, erp, editable, onAdded, onNotice }) {
  const modes = kind === "dynamics" ? [...(targets.length ? MODES.dynamics : []), ...ERP_MODES.filter(([m]) => erp?.[m])] : MODES[kind];
  const offered = modes.map(([m]) => m).join(" ");
  const [mode, setMode] = useState(modes[0][0]);
  const [target, setTarget] = useState(targets[0]?.id ?? "");
  const [link, setLink] = useState("");
  const [query, setQuery] = useState("");
  const [table, setTable] = useState("");
  const [entity, setEntity] = useState("");
  const [company, setCompany] = useState("");
  const [columns, setColumns] = useState([]);
  const [name, setName] = useState("");
  const [tables, setTables] = useState(null);
  const [entities, setEntities] = useState(null);
  const [available, setAvailable] = useState(null);
  const [hasCompany, setHasCompany] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const erpMode = mode === "operations" || mode === "businesscentral";
  const input = useMemo(
    () => (erpMode ? { system: mode, kind: "entity", entity: entity.trim(), columns, ...(mode === "operations" && company.trim() ? { company: company.trim() } : {}) } : { system: kind, kind: mode, target, ...(mode === "view" ? { link: link.trim() } : mode === "query" ? { query } : { table: table.trim(), columns }) }),
    [erpMode, kind, mode, target, link, query, table, entity, company, columns],
  );
  const asked = JSON.stringify(input);
  const search = kind === "dynamics" ? table : null;
  useEffect(() => setPreview(null), [asked]);
  useEffect(() => {
    if (!targets.some((t) => t.id === target)) setTarget(targets[0]?.id ?? "");
  }, [targets, target]);
  // A mode that is no longer offered (its module was switched off) gives way to the first one.
  useEffect(() => {
    const list = offered.split(" ");
    if (!list.includes(mode)) setMode(list[0]);
  }, [offered, mode]);
  const choose = (next) => {
    setMode(next);
    setColumns([]);
    setAvailable(null);
    setEntity("");
    setEntities(null);
  };

  // The tables to choose from: Dynamics 365's found by name as they are typed, Fabric's all at once.
  useEffect(() => {
    if (mode !== "table" || !target) return undefined;
    let alive = true;
    const timer = setTimeout(
      () =>
        (kind === "dynamics" ? setupApi.dynamicsTables(target, search) : setupApi.fabricTables(target)).then(
          (r) => alive && setTables(r.tables),
          (e) => alive && setError(e.message),
        ),
      kind === "dynamics" ? 400 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [kind, mode, target, search]);
  // The entities to choose from, found by name as they are typed (the modules' own first).
  useEffect(() => {
    if (!erpMode) return undefined;
    let alive = true;
    const timer = setTimeout(
      () =>
        setupApi.erpEntities(mode, entity).then(
          (r) => alive && setEntities(r.entities),
          (e) => alive && setError(e.message),
        ),
      400,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [erpMode, mode, entity]);
  // The chosen table's columns.
  useEffect(() => {
    if (erpMode) return undefined;
    setAvailable(null);
    if (mode !== "table" || !table.trim()) return undefined;
    if (kind === "fabric") {
      const t = tables?.find((x) => x.name === table.trim());
      setAvailable(t ? t.columns.map((c) => ({ key: c.name, label: c.name, type: c.type })) : null);
      return undefined;
    }
    if (!tables?.some((t) => t.logical === table.trim().toLowerCase())) return undefined;
    let alive = true;
    setupApi.dynamicsColumns(target, table.trim()).then(
      (r) => {
        if (!alive) return;
        setAvailable(r.columns.map((c) => ({ key: c.logical, label: c.label, type: c.type })));
        setColumns((now) => (now.length ? now : r.primaryName ? [r.primaryName] : []));
      },
      (e) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [erpMode, kind, mode, target, table, tables]);
  // The chosen entity's columns (its keys chosen to start with).
  useEffect(() => {
    if (!erpMode) return undefined;
    setAvailable(null);
    setHasCompany(false);
    if (!entities?.some((e) => e.name === entity.trim())) return undefined;
    let alive = true;
    setupApi.erpColumns(mode, entity.trim()).then(
      (r) => {
        if (!alive) return;
        setAvailable(r.columns.map((c) => ({ key: c.name, label: c.label, type: c.type })));
        setHasCompany(Boolean(r.company));
        setColumns((now) => (now.length ? now : r.keys.filter((k) => k !== "dataAreaId" && k !== "id").slice(0, 4)));
      },
      (e) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, [erpMode, mode, entity, entities]);

  const run = async (what, request) => {
    setBusy(what);
    setError(null);
    try {
      await request();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const look = () =>
    run("preview", async () => {
      const p = await setupApi.preview(input);
      setPreview(p);
      if (!name.trim()) setName(p.title);
    });
  const save = () =>
    run("save", async () => {
      const source = await setupApi.addSource({ ...input, name: name.trim() || preview?.title });
      onNotice(`Added “${source.name}” (key ${source.key}): the Designer lists it for Find steps and record triggers`);
      setLink("");
      setQuery("");
      setTable("");
      setEntity("");
      setCompany("");
      setColumns([]);
      setName("");
      setPreview(null);
      await onAdded();
    });
  const toggle = (key) => setColumns((now) => (now.includes(key) ? now.filter((c) => c !== key) : now.length < MAX_COLUMNS ? [...now, key] : now));
  const ready = mode === "view" ? Boolean(link.trim()) : mode === "query" ? Boolean(query.trim()) : erpMode ? Boolean(entity.trim()) && columns.length > 0 : Boolean(table.trim()) && (kind === "fabric" || columns.length > 0);

  return (
    <div className="ints-add">
      <h4>
        <Plus size={14} aria-hidden="true" /> Add a data source
      </h4>
      <div className="ints-targets" role="radiogroup" aria-label="What to add">
        {modes.map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={mode === value} className={`btn-small${mode === value ? " is-on" : ""}`} onClick={() => choose(value)}>
            {label}
          </button>
        ))}
      </div>
      {mode !== "view" && !erpMode && <TargetPicker targets={targets} value={target} onChange={setTarget} />}
      {mode === "view" && (
        <div className="adm-field">
          <label htmlFor={`ints-link-${kind}`}>The view's address</label>
          <input id={`ints-link-${kind}`} type="url" value={link} spellCheck={false} placeholder="https://contoso-sandbox.crm4.dynamics.com/main.aspx?pagetype=entitylist&etn=incident&viewid=…" onChange={(e) => setLink(e.target.value)} />
          <div className="adm-field-foot">
            <small>Open the view in Dynamics 365 and copy the browser's address: the app reads its table, its conditions and its columns (a personal view must be shared with the app's application user).</small>
          </div>
        </div>
      )}
      {mode === "query" && (
        <div className="adm-field">
          <label htmlFor={`ints-query-${kind}`}>The KQL query (read only)</label>
          <textarea id={`ints-query-${kind}`} rows={4} value={query} spellCheck={false} placeholder={'NetworkAlarms\n| where Severity == "critical" and State == "raised"\n| project AlarmId, Timestamp, Site, Segment, Description'} onChange={(e) => setQuery(e.target.value)} />
          <div className="adm-field-foot">
            <small>One query (let statements may come first); no control commands. Its columns become the list's fields; a column ending in Id identifies a row.</small>
          </div>
        </div>
      )}
      {mode === "table" && (
        <>
          <div className="adm-field">
            <label htmlFor={`ints-table-${kind}`}>The table</label>
            {kind === "dynamics" ? (
              <div className="ints-search">
                <Search size={14} aria-hidden="true" />
                <input id={`ints-table-${kind}`} list={`ints-tables-${kind}`} value={table} spellCheck={false} autoComplete="off" placeholder="Search by name: account, Cases, Opportunity…" onChange={(e) => {
                  setTable(e.target.value);
                  setColumns([]);
                }} />
                <datalist id={`ints-tables-${kind}`}>
                  {(tables ?? []).map((t) => (
                    <option key={t.logical} value={t.logical}>
                      {t.label}
                    </option>
                  ))}
                </datalist>
              </div>
            ) : (
              <select id={`ints-table-${kind}`} value={table} onChange={(e) => {
                setTable(e.target.value);
                setColumns([]);
              }}>
                <option value="">{tables ? "Choose a table…" : "Reading the tables…"}</option>
                {(tables ?? []).map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          {available && (
            <fieldset className="ints-columns">
              <legend>
                {kind === "dynamics" ? "Its columns to read" : "Its columns (none chosen: all of them)"} <small>{columns.length} chosen</small>
              </legend>
              {available.map((c) => (
                <label key={c.key}>
                  <input type="checkbox" checked={columns.includes(c.key)} onChange={() => toggle(c.key)} /> {c.label} <small>{c.key !== c.label ? `${c.key} · ` : ""}{c.type}</small>
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      {erpMode && (
        <>
          <div className="adm-field">
            <label htmlFor={`ints-entity-${mode}`}>{mode === "operations" ? "The data entity" : "What to read"}</label>
            <div className="ints-search">
              <Search size={14} aria-hidden="true" />
              <input id={`ints-entity-${mode}`} list={`ints-entities-${mode}`} value={entity} spellCheck={false} autoComplete="off" placeholder={mode === "operations" ? "Search by name: PurchPurchaseOrderHeaderV2Entity, vendor, invoice…" : "Search by name: purchaseOrders, vendors, items…"} onChange={(e) => {
                setEntity(e.target.value);
                setColumns([]);
              }} />
              <datalist id={`ints-entities-${mode}`}>
                {(entities ?? []).map((x) => (
                  <option key={x.name} value={x.name}>
                    {x.label}
                    {x.moduleName ? ` · ${x.moduleName}` : ""}
                  </option>
                ))}
              </datalist>
            </div>
            <div className="adm-field-foot">
              <small>{mode === "operations" ? "Read through the OData service with the app's identity (its user in Microsoft Entra applications): the modules' own entities come first." : "Read through the Business Central API (v2.0) in the company set in Modules."}</small>
            </div>
          </div>
          {mode === "operations" && hasCompany && (
            <div className="adm-field">
              <label htmlFor="ints-entity-company">Legal entity</label>
              <input id="ints-entity-company" type="text" value={company} spellCheck={false} autoComplete="off" maxLength={8} placeholder="The one set in Modules (or every legal entity)" onChange={(e) => setCompany(e.target.value)} />
            </div>
          )}
          {available && (
            <fieldset className="ints-columns">
              <legend>
                Its columns to read <small>{columns.length} chosen</small>
              </legend>
              {available.map((c) => (
                <label key={c.key}>
                  <input type="checkbox" checked={columns.includes(c.key)} onChange={() => toggle(c.key)} /> {c.label} <small>{c.key !== c.label ? `${c.key} · ` : ""}{c.type}</small>
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      <div className="adm-field">
        <label htmlFor={`ints-name-${kind}`}>Its name in the Designer</label>
        <input id={`ints-name-${kind}`} type="text" value={name} maxLength={80} placeholder={preview?.title ?? "e.g. Open cases"} onChange={(e) => setName(e.target.value)} />
      </div>
      {error && (
        <div className="banner-error" role="alert">
          {error}
        </div>
      )}
      <div className="ints-actions">
        <button type="button" className="btn-secondary" disabled={Boolean(busy) || !editable || !ready} onClick={look} data-perm="integrations.manage">
          {busy === "preview" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />} Preview
        </button>
        <button type="button" className="btn-primary" disabled={Boolean(busy) || !editable || !preview} onClick={save} data-perm="integrations.manage">
          {busy === "save" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save for the Designer
        </button>
      </div>
      {preview && <Preview preview={preview} />}
    </div>
  );
}

/**
 * The last step: the customer's own lists for the Designer, from a view's link, a table (of any Dynamics 365 module that
 * is on), a finance and operations or Business Central entity, a KQL query: processes find records in them (Find steps,
 * record triggers) and the agents read them as they work. Each keeps the key it was given.
 */
export default function DataSources({ kind, targets, erp = null, sources, keptIn, editable, onChanged, onNotice }) {
  const mine = sources.filter((s) => SYSTEMS[kind].includes(s.system));
  const canAdd = targets.length > 0 || Boolean(erp?.operations || erp?.businesscentral);
  return (
    <div className="ints-sources">
      <p>
        {kind === "dynamics"
          ? "Lists from your Dynamics 365 for the Designer: paste a view's address, or choose a table and its columns, in any module that is on (step 3); or a finance and operations or Business Central entity once one of those is on. Processes then find records in them (Find steps and record triggers), and the agents read them as they work."
          : "Lists from your Eventhouse for the Designer: a read-only KQL query or a table. Processes find records in them (Find steps and record triggers), and the agents read them as they work."}
      </p>
      {mine.length > 0 && (
        <ul className="ints-source-list">
          {mine.map((s) => (
            <SourceRow key={s.key} source={s} targets={targets} editable={editable} onChanged={onChanged} onNotice={onNotice} />
          ))}
        </ul>
      )}
      {canAdd ? <AddSource kind={kind} targets={targets} erp={erp} editable={editable} onAdded={onChanged} onNotice={onNotice} /> : <p className="aur-muted">Save {kind === "dynamics" ? "an environment in step 2, or switch on a module in step 3," : "the Eventhouse and a KQL database in step 2"} first.</p>}
      <small className="aur-muted">Kept in {keptIn}.</small>
    </div>
  );
}
