// The Designer's business-data steps: a no-code query builder over the Dynamics 365 lists and the customer's own (a view,
// a table or a Fabric KQL query added in Admin › Integrations), with a live preview of what matches today, "Find in
// Dynamics 365", "For each record", "Choose a vendor" (with the live ranking from the vendors in Dynamics 365), "AI
// decision", the record trigger with its watch, and a record picker for runs about a record.
import { useEffect, useMemo, useState } from "react";
import { ArrowDownWideNarrow, CalendarClock, CircleCheck, Database, ExternalLink, Filter, LoaderCircle, Plus, Radar, RefreshCw, Route, ShieldCheck, Star, Timer, Trash, TriangleAlert } from "lucide-react";
import { api } from "../../api.js";
import { timeOfDay } from "../../format.js";
import { Field, Seg, Select, TextArea, TextInput } from "./fields.jsx";
import "./designerPro.css";

const FRESH_MS = 60_000;
const caches = { sources: null, vendors: null };

function useCached(key, load) {
  const [data, setData] = useState(caches[key]?.data ?? null);
  useEffect(() => {
    if (caches[key] && Date.now() - caches[key].at < FRESH_MS) return undefined;
    let alive = true;
    load().then(
      (d) => {
        caches[key] = { at: Date.now(), data: d };
        if (alive) setData(d);
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [key, load]);
  return data;
}

/** The lists of the running edition and the customer's own, with their fields and operators (cached for a minute). */
export const useSources = () => useCached("sources", api.designerSources);
/** The vendors page (categories, strategies, the vendors), cached for a minute. */
export const useVendorsPage = () => useCached("vendors", api.designerVendors);

function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const NO_VALUE = new Set(["is_empty", "not_empty", "passed", "is_true", "is_false"]);
const DAYS = new Set(["within_next", "within_last"]);

/** A value as the screens show it: QAR for money, 11 Nov 2026 for dates, Yes/No. */
export function fmtValue(type, v) {
  if (v === null || v === undefined || v === "") return "—";
  if (type === "money") return `QAR ${Math.round(Number(v)).toLocaleString("en-US")}`;
  if (type === "date") {
    const d = new Date(`${String(v).slice(0, 10)}T12:00:00`);
    return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }
  if (type === "bool") return v ? "Yes" : "No";
  if (type === "number" && typeof v === "number") return v.toLocaleString("en-US", { maximumFractionDigits: 1 });
  return String(v);
}

/** The lists a scenario's "Find in Dynamics 365" steps keep, by label, with their source. */
export const listsOf = (steps) => steps.filter((s) => s.type === "crm").map((s) => ({ label: s.capture || "Records", source: s.source, step: s }));
/** The vendors a scenario's "Choose a vendor" steps keep, by label. */
export const picksOf = (steps) => steps.filter((s) => s.type === "vendor").map((s) => ({ label: s.capture || "Vendor", step: s }));

export function SystemBadge({ system, live }) {
  return (
    <span className={`dp-system${live ? " is-live" : ""}`} title={live ? "Read live" : "Read from the app's own records"}>
      <Database size={12} aria-hidden="true" /> {system}
      {live && <i aria-hidden="true" />}
    </span>
  );
}

// ---------- query builder ----------
function FilterRow({ filter, source, operators, onChange, onRemove }) {
  const field = source.fields.find((f) => f.key === filter.field) ?? source.fields[0];
  const [values, setValues] = useState(null);
  useEffect(() => {
    setValues(null);
    if (field?.type === "choice" || field?.type === "text") api.designerValues(source.key, field.key).then(setValues, () => setValues([]));
  }, [source.key, field?.key, field?.type]);
  const listId = `dp-values-${source.key}-${field?.key}`;
  return (
    <div className="dp-filter">
      <Select value={field?.key} onChange={(key) => {
        const f = source.fields.find((x) => x.key === key);
        onChange({ field: key, op: f.operators[0], value: "" });
      }} options={source.fields.map((f) => ({ value: f.key, label: f.label }))} aria-label="Field" />
      <Select value={filter.op} onChange={(op) => onChange({ op, value: NO_VALUE.has(op) ? null : (filter.value ?? "") })} options={field.operators.map((op) => ({ value: op, label: operators[op] ?? op }))} aria-label="Condition" />
      {NO_VALUE.has(filter.op) ? (
        <span className="dp-filter-none" />
      ) : DAYS.has(filter.op) ? (
        <span className="dp-filter-days">
          <input type="number" min="0" max="3650" value={filter.value ?? ""} onChange={(e) => onChange({ value: e.target.value })} aria-label="Days" />
          days
        </span>
      ) : field.type === "date" ? (
        <input type="date" value={filter.value ?? ""} onChange={(e) => onChange({ value: e.target.value })} aria-label="Date" />
      ) : (
        <>
          <input list={listId} value={filter.value ?? ""} maxLength={100} onChange={(e) => onChange({ value: e.target.value })} placeholder={field.type === "money" ? "QAR" : field.type === "number" ? "0" : "Value"} aria-label="Value" />
          <datalist id={listId}>
            {(values ?? []).map((v) => (
              <option key={v.value} value={v.value}>{`${v.count} ${v.count === 1 ? "record" : "records"}`}</option>
            ))}
          </datalist>
        </>
      )}
      <button type="button" className="icon-link" title="Remove the condition" onClick={onRemove}>
        <Trash size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

/** What a query finds today: the count, where it was read, the query in words and the first records (with links). */
export function QueryPreview({ query, limit = 6 }) {
  const ask = useDebounced(JSON.stringify({ source: query.source, filters: query.filters, sort: query.sort ?? null, limit: query.limit ?? 10 }), 650);
  const [state, setState] = useState({ busy: false, result: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const q = JSON.parse(ask);
    if (!q.source) return undefined;
    let alive = true;
    setState((s) => ({ ...s, busy: true, error: null }));
    api.designerQuery({ ...q, force: tick > 0 }).then(
      (result) => alive && setState({ busy: false, result, error: null }),
      (error) => alive && setState({ busy: false, result: null, error: error.message }),
    );
    return () => {
      alive = false;
    };
  }, [ask, tick]);
  const sources = useSources();
  if (!query.source) return null;
  const { result, busy, error } = state;
  const def = sources?.sources.find((s) => s.key === query.source);
  const shown = def ? [def.fields.find((f) => f.key === query.sort?.field), ...query.filters.map((q) => def.fields.find((f) => f.key === q.field))].filter((f, i, all) => f && f.key !== "name" && all.findIndex((x) => x?.key === f.key) === i).slice(0, 2) : [];
  return (
    <div className={`dp-preview${busy ? " is-busy" : ""}`} aria-live="polite">
      <div className="dp-preview-head">
        <span className="dp-preview-count">
          {result ? (
            <>
              <b>{result.total.toLocaleString("en-US")}</b> {result.total === 1 ? result.noun[0] : result.noun[1]} match today
            </>
          ) : busy ? (
            "Reading…"
          ) : (
            "—"
          )}
        </span>
        {result && <SystemBadge system={result.system} live={result.live} />}
        <button type="button" className="icon-link" title="Read again" onClick={() => setTick((n) => n + 1)} disabled={busy}>
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
        </button>
      </div>
      {error && <p className="dp-preview-error">{error}</p>}
      {result?.text && <p className="dp-preview-text">{result.text}</p>}
      {result?.note && <p className={`dp-preview-note${result.reconnecting ? " is-calm" : ""}`}>{result.note}</p>}
      {result?.rows?.length > 0 && (
        <ul className="dp-preview-rows">
          {result.rows.slice(0, limit).map((r) => (
            <li key={r.id}>
              <span className="dp-preview-name">{r.values.client && result.source === "contracts" ? `${r.values.client} · ${r.id}` : r.name}</span>
              {shown.map((f) => (
                <span key={f.key} className="dp-preview-val">
                  <small>{f.label}</small> {fmtValue(f.type, r.values[f.key])}
                </span>
              ))}
              {r.link ? (
                <a href={r.link} target="_blank" rel="noreferrer" className="dp-preview-link" title="Open in Dynamics 365">
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              ) : (
                <span />
              )}
            </li>
          ))}
          {result.total > Math.min(limit, result.rows.length) && <li className="dp-preview-more">and {result.total - Math.min(limit, result.rows.length)} more</li>}
        </ul>
      )}
    </div>
  );
}

/** Which list, which conditions, in what order and how many: no code, with what matches today. */
export function QueryBuilder({ query, onChange, withSort = true, withLimit = true }) {
  const sources = useSources();
  if (!sources) return <p className="dz-muted">Reading the lists…</p>;
  const source = sources.sources.find((s) => s.key === query.source) ?? null;
  const filters = query.filters ?? [];
  const setFilter = (i, patch) => onChange({ filters: filters.map((f, k) => (k === i ? { ...f, ...patch } : f)) });
  return (
    <div className="dp-query">
      <div className="dp-query-top">
        <Field label="Look in">
          <Select value={query.source ?? ""} onChange={(key) => onChange({ source: key, filters: [], sort: null })} options={[{ value: "", label: "Choose a list…" }, ...sources.sources.map((s) => ({ value: s.key, label: `${s.label} · ${s.system}`, ...(s.custom ? { group: "Your own (Admin › Integrations)" } : {}) }))]} />
        </Field>
        {source && <p className="dp-query-describe">{source.describe}.</p>}
      </div>
      {source && (
        <div className="dp-filters">
          <span className="dp-where">
            <Filter size={13} aria-hidden="true" /> {filters.length ? "Where" : "Every record (add a condition to narrow it)"}
          </span>
          {filters.map((f, i) => (
            <FilterRow key={i} filter={f} source={source} operators={sources.operators} onChange={(patch) => setFilter(i, patch)} onRemove={() => onChange({ filters: filters.filter((_, k) => k !== i) })} />
          ))}
          <button type="button" className="btn-small" disabled={filters.length >= 8} onClick={() => onChange({ filters: [...filters, { field: source.fields[1]?.key ?? source.fields[0].key, op: (source.fields[1] ?? source.fields[0]).operators[0], value: "" }] })}>
            <Plus size={13} aria-hidden="true" /> Add a condition
          </button>
        </div>
      )}
      {source && (withSort || withLimit) && (
        <div className="dp-query-order">
          {withSort && (
            <Field label="In order of">
              <div className="dz-inline">
                <Select value={query.sort?.field ?? ""} onChange={(field) => onChange({ sort: field ? { field, dir: query.sort?.dir ?? "asc" } : null })} options={[{ value: "", label: "As listed" }, ...source.fields.map((f) => ({ value: f.key, label: f.label }))]} />
                {query.sort?.field && (
                  <Seg
                    value={query.sort.dir}
                    label="Direction"
                    onChange={(dir) => onChange({ sort: { ...query.sort, dir } })}
                    options={[
                      { value: "asc", label: "Lowest / soonest first" },
                      { value: "desc", label: "Highest / latest first", icon: ArrowDownWideNarrow },
                    ]}
                  />
                )}
              </div>
            </Field>
          )}
          {withLimit && (
            <Field label="Keep at most">
              <input type="number" min="1" max="50" value={query.limit ?? 10} onChange={(e) => onChange({ limit: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })} aria-label="How many records" />
            </Field>
          )}
        </div>
      )}
      {source && <QueryPreview query={query} />}
    </div>
  );
}

// ---------- the steps ----------
function NextRow({ children }) {
  return <div className="dz-row">{children}</div>;
}

/** "Find in Dynamics 365": records of a list that match, kept under a label for later steps. */
export function CrmForm({ step, set, agentOptions, NextSelect, steps, names }) {
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Step name">
          <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Find the renewals due" maxLength={120} />
        </Field>
      </div>
      <QueryBuilder query={step} onChange={(patch) => set(patch)} />
      <Field label="Keep the records as" hint={`Later steps use {${step.capture || "Records"}} (the list in words) and {${step.capture || "Records"} count}; "For each record" goes through them.`}>
        <TextInput value={step.capture} onChange={(capture) => set({ capture })} placeholder="Renewals due" maxLength={40} />
      </Field>
      <NextRow>
        <Field label="When records are found">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={steps} self={step.id} names={names} />
        </Field>
        <Field label="When nothing matches">
          <NextSelect value={step.otherwise} onChange={(otherwise) => set({ otherwise })} steps={steps} self={step.id} names={names} />
        </Field>
      </NextRow>
    </div>
  );
}

const EACH_CHANNELS = [
  { value: "email", label: "Email" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "task", label: "Task in Dynamics 365" },
  { value: "note", label: "Note in Dynamics 365" },
];

/** "For each record": one message, Dynamics 365 task or note per record found, filled with the record's own fields. */
export function EachForm({ step, set, agentOptions, NextSelect, steps, names }) {
  const sources = useSources();
  const lists = listsOf(steps);
  const list = lists.find((l) => l.label.toLowerCase() === String(step.list).toLowerCase()) ?? null;
  const source = sources?.sources.find((s) => s.key === list?.source) ?? null;
  const toRecord = ["email", "sms", "whatsapp"].includes(step.channel);
  const insert = (token) => set({ message: `${step.message ?? ""}${step.message && !/\s$/.test(step.message) ? " " : ""}${token}` });
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Go through">
          <Select value={step.list} onChange={(l) => set({ list: l })} options={[{ value: "", label: lists.length ? "Choose the records…" : "Add a “Find in Dynamics 365” step first" }, ...lists.map((l) => ({ value: l.label, label: `${l.label} (step ${steps.indexOf(l.step) + 1})` }))]} />
        </Field>
      </div>
      <Field label="For each record" wide>
        <Seg value={step.channel} onChange={(channel) => set({ channel })} label="Channel" options={EACH_CHANNELS} />
      </Field>
      <p className="dz-note">{toRecord ? "Goes to each record's own contact: a client's primary representative, a vendor's primary contact or the guest." : `Added in Dynamics 365 to each record's account, owned by the agent${step.channel === "task" ? ", due in three days" : ""}.`}</p>
      {step.channel !== "sms" && step.channel !== "whatsapp" && (
        <Field label={step.channel === "email" ? "Subject" : step.channel === "task" ? "Task subject" : "Note title"} wide>
          <TextInput value={step.subject} onChange={(subject) => set({ subject })} placeholder="Your agreement {record.Agreement}: renewal notice by {record.Notice by}" maxLength={120} />
        </Field>
      )}
      <Field label={toRecord ? "Message" : "Description"} wide>
        <TextArea value={step.message} onChange={(message) => set({ message })} placeholder={"Dear {recipient},\n\nYour agreement {record.Agreement} reaches its notice date on {record.Notice by}…"} maxLength={1500} rows={5} />
      </Field>
      <div className="dp-chips" aria-label="Insert a field of the record">
        <span>Insert</span>
        {toRecord && (
          <button type="button" className="dp-chip" onClick={() => insert("{recipient}")}>
            recipient
          </button>
        )}
        <button type="button" className="dp-chip" onClick={() => insert("{record}")}>
          record name
        </button>
        {(source?.fields ?? []).filter((f) => f.key !== "name").map((f) => (
          <button key={f.key} type="button" className="dp-chip" onClick={() => insert(`{record.${f.label}}`)}>
            {f.label}
          </button>
        ))}
      </div>
      <div className="dz-row dz-row-3">
        <Field label="At most" hint="Records beyond this are left for the next run.">
          <input type="number" min="1" max="25" value={step.max ?? 10} onChange={(e) => set({ max: Math.max(1, Math.min(25, Number(e.target.value) || 1)) })} aria-label="At most" />
        </Field>
        <Field label="Keep the count as" hint="Later steps use it as {label}.">
          <TextInput value={step.capture} onChange={(capture) => set({ capture })} placeholder={`${step.list || "Records"} reached`} maxLength={40} />
        </Field>
        <Field label="Then">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={steps} self={step.id} names={names} />
        </Field>
      </div>
    </div>
  );
}

/** The vendors a vendor step would choose from right now: scorecards, best first, with what stops the others. */
export function RankingCards({ ranked, strategyLabel }) {
  const eligible = ranked.filter((r) => r.eligible);
  return (
    <ol className="dp-rank">
      {ranked.slice(0, 5).map((r, i) => {
        const order = r.eligible ? eligible.indexOf(r) : -1;
        return (
          <li key={r.id ?? r.name} className={`dp-rank-card${r.eligible ? "" : " is-blocked"}${order === 0 || r.chosen ? " is-first" : ""}`}>
            <span className="dp-rank-pos">{i + 1}</span>
            <div className="dp-rank-main">
              <div className="dp-rank-head">
                <strong>{r.name}</strong>
                {r.status && <span className={`dp-status is-${String(r.status).toLowerCase().replace(/\s+/g, "-")}`}>{r.status}</span>}
                {(order === 0 || r.chosen) && <span className="dp-tag is-first">{r.chosen ? "Chosen" : "First choice"}</span>}
                {order === 1 && !ranked.some((x) => x.chosen) && <span className="dp-tag">Next if declined</span>}
              </div>
              <div className="dp-rank-bar" aria-label={`Score ${r.score} of 100`}>
                <i style={{ width: `${r.score}%` }} />
                <b>{r.score}</b>
              </div>
              {r.eligible ? (
                <div className="dp-rank-facts">
                  {r.rating != null && (
                    <span>
                      <Star size={12} aria-hidden="true" /> {r.rating}
                    </span>
                  )}
                  {r.onTimePct != null && (
                    <span>
                      <CircleCheck size={12} aria-hidden="true" /> {r.onTimePct}% on time
                    </span>
                  )}
                  {r.responseMin != null && (
                    <span>
                      <Timer size={12} aria-hidden="true" /> {r.responseMin} min
                    </span>
                  )}
                  {r.callOut != null && <span>QAR {Number(r.callOut).toLocaleString("en-US")} call-out</span>}
                </div>
              ) : (
                <p className="dp-rank-blocker">
                  <TriangleAlert size={12} aria-hidden="true" /> {r.blockers?.[0] ?? "Not eligible"}
                </p>
              )}
            </div>
          </li>
        );
      })}
      {!ranked.length && <li className="dz-muted">No vendor of this kind in Dynamics 365.</li>}
      {strategyLabel && ranked.length > 0 && <li className="dp-rank-foot">Ranked by {strategyLabel.toLowerCase()} on rating, punctuality, response time and cost.</li>}
    </ol>
  );
}

/** "Choose a vendor": the best vendor for the job from Dynamics 365, with a work order; coming back here tries the next one. */
export function VendorForm({ step, set, agentOptions, NextSelect, steps, names }) {
  const page = useVendorsPage();
  const ask = useDebounced(JSON.stringify({ category: step.category, service: step.service, area: step.area, strategy: step.strategy, security: step.security, allDay: step.allDay }), 450);
  const [ranking, setRanking] = useState(null);
  useEffect(() => {
    let alive = true;
    const q = JSON.parse(ask);
    if (!q.category && !q.service) return undefined;
    api.rankVendors(q).then((r) => alive && setRanking(r), () => alive && setRanking({ ranked: [] }));
    return () => {
      alive = false;
    };
  }, [ask]);
  const strategies = page?.strategies ?? [
    { key: "best", label: "Best overall" },
    { key: "fastest", label: "Fastest response" },
    { key: "cheapest", label: "Lowest cost" },
    { key: "preferred", label: "Preferred vendors first" },
  ];
  const label = step.capture || "Vendor";
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Step name">
          <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Choose the splicing vendor" maxLength={120} />
        </Field>
      </div>
      <div className="dz-row">
        <Field label="Kind of vendor" hint={page ? `${page.vendors.length} vendors and partners in ${page.source === "dynamics" ? "Dynamics 365" : "the vendor registry"}` : undefined}>
          <Select value={step.category} onChange={(category) => set({ category })} options={[{ value: "", label: "Any (name the service)" }, ...(page?.categories ?? []).map((c) => ({ value: c, label: c }))]} />
        </Field>
        <Field label="Service (optional)" hint="Words the vendor's services must mention.">
          <TextInput value={step.service} onChange={(service) => set({ service })} placeholder="emergency splicing" maxLength={80} />
        </Field>
      </div>
      <Field label="Choose by" wide>
        <Seg value={step.strategy} onChange={(strategy) => set({ strategy })} label="Strategy" options={strategies.map((s) => ({ value: s.key, label: s.label }))} />
      </Field>
      <div className="dz-row dz-row-3">
        <Field label="Area (optional)" hint="A region or {placeholder}; vendors covering it rank higher.">
          <TextInput value={step.area} onChange={(area) => set({ area })} placeholder="Lusail" maxLength={80} />
        </Field>
        <Field label="Requirements">
          <div className="dp-checks">
            <label>
              <input type="checkbox" checked={step.allDay} onChange={(e) => set({ allDay: e.target.checked })} /> Available 24×7
            </label>
            <label>
              <input type="checkbox" checked={step.security} onChange={(e) => set({ security: e.target.checked })} /> Security cleared
            </label>
          </div>
        </Field>
        <Field label="Work order">
          <label className="dp-check-one">
            <input type="checkbox" checked={step.workOrder} onChange={(e) => set({ workOrder: e.target.checked })} /> Raise a Vendor Work Order in Dynamics 365
          </label>
        </Field>
      </div>
      <div className="dp-rank-wrap">
        <div className="dz-block-head">
          <Radar size={14} aria-hidden="true" /> Who it would choose right now
          <small>Live from Dynamics 365; a declined or unanswered vendor is skipped when a later step comes back here.</small>
        </div>
        {step.category || step.service ? ranking ? <RankingCards ranked={ranking.ranked} strategyLabel={strategies.find((s) => s.key === step.strategy)?.label} /> : <p className="dz-muted">Ranking the vendors…</p> : <p className="dz-muted">Choose the kind of vendor to see the ranking.</p>}
      </div>
      <Field label="Keep the vendor as" hint={`Reach them as “The chosen vendor: ${label}”; later steps use {${label}}, {${label} contact}, {${label} phone}, {${label} rating}, {${label} ETA} and {${label} work order}.`} wide>
        <TextInput value={step.capture} onChange={(capture) => set({ capture })} placeholder="Splicing crew" maxLength={40} />
      </Field>
      <NextRow>
        <Field label="When a vendor is chosen">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={steps} self={step.id} names={names} />
        </Field>
        <Field label="When none is available" hint="Every vendor on hold, unqualified or already tried.">
          <NextSelect value={step.otherwise} onChange={(otherwise) => set({ otherwise })} steps={steps} self={step.id} names={names} finishLabel="Finish: a person decides" />
        </Field>
      </NextRow>
    </div>
  );
}

/** "AI decision": the agent weighs what the work knows (and the record's fields) and takes one route, saying why. */
export function DecideForm({ step, set, agentOptions, NextSelect, steps, names }) {
  const routes = step.routes ?? [];
  const setRoute = (i, patch) => set({ routes: routes.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who decides">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Step name">
          <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="On hold or not?" maxLength={120} />
        </Field>
      </div>
      <Field label="What the agent decides" hint="It sees everything captured so far and the record's fields; if the AI cannot answer, the first route is taken." wide>
        <TextArea value={step.question} onChange={(question) => set({ question })} placeholder="Should {record} be put on hold until its certificates are renewed?" maxLength={400} rows={2} />
      </Field>
      <div className="dz-block">
        <div className="dz-block-head">
          <Route size={14} aria-hidden="true" /> Routes
          <small>Two to four; say when each applies. Put the cautious route first.</small>
        </div>
        <div className="dp-routes">
          {routes.map((r, i) => (
            <div key={i} className="dp-route">
              <TextInput value={r.label} onChange={(l) => setRoute(i, { label: l })} placeholder={i === 0 ? "Put on hold" : "Keep active"} maxLength={60} aria-label="Route" />
              <TextInput value={r.when} onChange={(when) => setRoute(i, { when })} placeholder="When a certificate has expired or is missing" maxLength={300} aria-label="When" />
              <NextSelect value={r.next} onChange={(next) => setRoute(i, { next })} steps={steps} self={step.id} names={names} />
              <button type="button" className="icon-link" title="Remove the route" disabled={routes.length <= 2} onClick={() => set({ routes: routes.filter((_, k) => k !== i) })}>
                <Trash size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
          <button type="button" className="btn-small" disabled={routes.length >= 4} onClick={() => set({ routes: [...routes, { label: "", when: "", next: "" }] })}>
            <Plus size={13} aria-hidden="true" /> Add a route
          </button>
        </div>
      </div>
      <Field label="Keep the decision as" hint={`Later steps use {${step.capture || "Decision"}} and {${step.capture || "Decision"} reason}.`}>
        <TextInput value={step.capture} onChange={(capture) => set({ capture })} placeholder="Decision" maxLength={40} />
      </Field>
    </div>
  );
}

// ---------- the record trigger ----------
const EVERY = [
  { value: 15, label: "Every 15 minutes" },
  { value: 60, label: "Every hour" },
  { value: 240, label: "Every 4 hours" },
  { value: 1440, label: "Once a day" },
];

/** A process that starts by itself for each new record of a Dynamics 365 list that matches: the list, the schedule, the watch. */
export function RecordTrigger({ record, onChange, saved, watch, onWatch }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [last, setLast] = useState(null);
  const savedArmed = saved?.trigger?.type === "record" && saved.trigger.record?.armed;
  async function act(kind) {
    setBusy(kind);
    setError(null);
    try {
      const out = kind === "check" ? await api.watchCheck(saved.id) : await api.watchReset(saved.id);
      if (kind === "check") setLast(out);
      onWatch?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="dp-trigger">
      <div className="dz-block-head">
        <Radar size={14} aria-hidden="true" /> Starts for each Dynamics 365 record that matches
        <small>Each record starts one run, once. The first look after arming only notes what already matches; “Look now” starts the current matches.</small>
      </div>
      <QueryBuilder query={{ ...record, limit: 50 }} onChange={(patch) => onChange({ ...record, ...patch })} withSort={false} withLimit={false} />
      <div className="dz-row dz-row-3">
        <Field label="Look">
          <Select value={String(record.every ?? 60)} onChange={(every) => onChange({ ...record, every: Number(every) })} options={EVERY.map((e) => ({ value: String(e.value), label: e.label }))} />
        </Field>
        <Field label="Start at most" hint="Runs per look; the rest wait for the next one.">
          <input type="number" min="1" max="5" value={record.max ?? 3} onChange={(e) => onChange({ ...record, max: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })} aria-label="Runs per look" />
        </Field>
        <Field label="Watch">
          <Seg
            value={record.armed ? "on" : "off"}
            onChange={(v) => onChange({ ...record, armed: v === "on" })}
            label="Watch"
            options={[
              { value: "off", label: "Off" },
              { value: "on", label: "Armed", icon: ShieldCheck },
            ]}
          />
        </Field>
      </div>
      {saved?.id && saved.trigger?.type === "record" && (
        <div className={`dp-watch${savedArmed ? " is-armed" : ""}`}>
          <span className="dp-watch-state">
            <i aria-hidden="true" /> {savedArmed ? (watch?.watching ? "Armed" : "Armed · noting what matches now") : "Not armed"}
            {watch?.lastAt ? ` · last look ${timeOfDay(watch.lastAt)}` : ""}
            {watch?.nextAt && savedArmed ? ` · next ${timeOfDay(watch.nextAt)}` : ""}
          </span>
          {watch?.lastMatched != null && (
            <span>
              <b>{watch.lastMatched}</b> matched · <b>{watch.seen}</b> started or noted
            </span>
          )}
          <div className="dp-watch-actions">
            <button type="button" className="btn-small" disabled={Boolean(busy)} onClick={() => act("check")} data-perm="missions.start" title="Start a run for each matching record not started yet (up to the limit)">
              {busy === "check" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <CalendarClock size={13} aria-hidden="true" />} Look now
            </button>
            <button type="button" className="btn-small" disabled={Boolean(busy) || !watch?.seen} onClick={() => act("reset")} data-perm="designer.processes" title="Forget which records were started or noted: Look now can start them again (an armed watch first notes what matches)">
              Forget started records
            </button>
          </div>
          {last && <p className="dp-watch-last">{last.busy ? "Already looking: try again in a moment" : last.error ? `Dynamics 365 could not be read, so nothing started: ${last.error}` : last.started?.length ? `Started ${last.started.filter((s) => !s.error).length}${last.started.some((s) => s.error) ? ` · ${last.started.filter((s) => s.error).length} could not start (${last.started.find((s) => s.error).error})` : ""}: ${last.started.map((s) => s.record).join(", ")}` : `Nothing new to start (${last.matched} match${last.waiting ? `, ${last.waiting} waiting` : ""})`}</p>}
          {!last && watch?.error && <p className="dp-watch-last is-error">Last look could not read Dynamics 365: {watch.error}</p>}
          {watch?.started?.length > 0 && (
            <ul className="dp-watch-runs">
              {watch.started.slice(0, 5).map((s) => (
                <li key={`${s.recordId}-${s.at}`}>
                  <time>{timeOfDay(s.at)}</time> {s.record} {s.error ? <em>· {s.error}</em> : null}
                </li>
              ))}
            </ul>
          )}
          {error && <span className="form-error">{error}</span>}
        </div>
      )}
    </div>
  );
}

/** One record of a list, for a run (or a scenario) about a record. */
export function RecordPicker({ source, value, onChange, emptyLabel = "Choose when starting", ...rest }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    if (!source) return undefined;
    let alive = true;
    api.designerQuery({ source, filters: [], limit: 50 }).then((r) => alive && setRows(r.rows), () => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, [source]);
  const options = useMemo(() => [{ value: "", label: rows ? emptyLabel : "Reading Dynamics 365…" }, ...(rows ?? []).map((r) => ({ value: r.id, label: r.name.startsWith(r.id) ? r.name : `${r.id} · ${r.name}` }))], [rows, emptyLabel]);
  return <Select value={value ?? ""} onChange={(v) => onChange(v || null)} options={options} {...rest} />;
}
