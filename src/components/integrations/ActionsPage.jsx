import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Bot, Check, Copy, ExternalLink, History, Layers, LoaderCircle, Lock, Play, Radio, Search, UserRound, Workflow, X, Zap } from "lucide-react";
import { useLive } from "../../api.js";
import { useAccess } from "../access/accessStore.js";
import { actionsApi, clockOf, EDITIONS, inputOf, RISKS, sinceOf, startOf, STATUSES, VIAS } from "./actionsApi.js";
import "./ActionsPage.css";

/**
 * Integration Hub › Actions: every module's actions, defined once (server/actions/). Designed processes run them, AI
 * agents use them as tools under their permissions, and so do the AI Orchestrator, the Ask assistant and Microsoft 365
 * Copilot. The catalog by module (what each one does, its risk, who may run it and the agents' permission that governs
 * it, its inputs and outputs), “Try it” as the person, and the recent runs, live.
 */

const TYPES = { text: "Text", longtext: "Long text", number: "Number", integer: "Whole number", boolean: "Yes or no", email: "Email address", phone: "Phone number", date: "Date", datetime: "Date and time", enum: "One of the choices", list: "A list", json: "JSON", object: "An object" };
const typeOf = (spec) => (spec.type === "enum" && spec.options?.length ? `One of: ${spec.options.map((o) => o.label ?? o.value).join(", ")}` : (TYPES[spec.type] ?? (spec.type ? spec.type : "Text")));
const plural = (n, word, many = `${word}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? word : many}`;

function CopyButton({ value, label }) {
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
    <button type="button" className="acp-icon" onClick={copy} aria-label={label} title={label}>
      {done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </button>
  );
}

/** Who may run an action, and the agents' permission that governs it, in plain words. */
function Governance({ a }) {
  return (
    <dl className="acp-facts">
      <dt>
        <UserRound size={13} aria-hidden="true" /> People
      </dt>
      <dd>{a.permission === null ? "Anyone with a role" : `${a.permissionLabel}${a.permissionArea ? ` (${a.permissionArea})` : ""}`}</dd>
      <dt>
        <Bot size={13} aria-hidden="true" /> AI agents
      </dt>
      <dd>{a.agentOp ? `${a.agentOpLabel ?? a.agentOp}${a.agentOpGroup ? ` (${a.agentOpGroup})` : ""}` : "Any agent may use it"}</dd>
      {a.editions?.length > 0 && (
        <>
          <dt>
            <Layers size={13} aria-hidden="true" /> Edition
          </dt>
          <dd>{a.editions.map((e) => EDITIONS[e] ?? e).join(", ")}</dd>
        </>
      )}
    </dl>
  );
}

/** An action's inputs and outputs. */
function Spec({ a }) {
  return (
    <details className="acp-spec">
      <summary>
        {a.inputs.length ? plural(a.inputs.length, "input") : "No inputs"} · {a.outputs.length ? plural(a.outputs.length, "output") : "no outputs"}
      </summary>
      {a.inputs.length > 0 && (
        <table className="acp-table">
          <caption>Inputs</caption>
          <thead>
            <tr>
              <th scope="col">Input</th>
              <th scope="col">What it is</th>
              <th scope="col">Type</th>
            </tr>
          </thead>
          <tbody>
            {a.inputs.map((i) => (
              <tr key={i.key}>
                <td>
                  <code>{i.key}</code>
                  {i.required && <span className="acp-req"> required</span>}
                </td>
                <td>
                  {i.label}
                  {i.help ? <small>{i.help}</small> : null}
                </td>
                <td>{typeOf(i)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {a.outputs.length > 0 && (
        <table className="acp-table">
          <caption>Outputs (its data)</caption>
          <thead>
            <tr>
              <th scope="col">Output</th>
              <th scope="col">What it is</th>
              <th scope="col">Type</th>
            </tr>
          </thead>
          <tbody>
            {a.outputs.map((o) => (
              <tr key={o.key}>
                <td>
                  <code>{o.key}</code>
                </td>
                <td>{o.label}</td>
                <td>{typeOf(o)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

function ActionCard({ a, active, onTry, onUse }) {
  const risk = RISKS[a.risk] ?? RISKS.read;
  return (
    <article className={`acp-card${active ? " is-active" : ""}`} aria-labelledby={`acp-${a.id}`}>
      <header>
        <div>
          <b id={`acp-${a.id}`}>{a.title}</b>
          <code>{a.id}</code>
        </div>
        <span className={`aur-badge ${risk.tone}`} title={a.riskLabel ?? risk.detail}>
          {risk.label}
        </span>
      </header>
      <p>{a.description}</p>
      <Governance a={a} />
      <Spec a={a} />
      <footer>
        <button type="button" className="aur-btn is-small" disabled={!a.youMay} onClick={onTry} aria-pressed={active} aria-describedby={a.youMay ? undefined : `acp-why-${a.id}`}>
          <Play size={13} aria-hidden="true" /> Try it
        </button>
        <button type="button" className="aur-btn is-ghost is-small" onClick={onUse} data-perm="designer.processes">
          <Workflow size={13} aria-hidden="true" /> Use it in a process
        </button>
        {!a.youMay && a.why && (
          <small className="acp-why" id={`acp-why-${a.id}`}>
            <Lock size={12} aria-hidden="true" /> {a.why}
          </small>
        )}
      </footer>
    </article>
  );
}

/** One input of “Try it”, as its type asks. */
function Field({ id, spec, value, onChange }) {
  const hintId = `${id}-hint`;
  const hint = [spec.help, spec.type === "list" ? "One per line." : spec.type === "json" ? "As JSON." : null].filter(Boolean).join(" ");
  const common = { id, "aria-describedby": hint ? hintId : undefined, required: spec.required && spec.default === undefined };
  if (spec.type === "boolean")
    return (
      <div className="acp-field is-check">
        <label>
          <input type="checkbox" {...common} required={false} checked={value === true} onChange={(e) => onChange(e.target.checked)} /> {spec.label}
        </label>
        {hint && <small id={hintId}>{hint}</small>}
      </div>
    );
  let control;
  const text = (type, extra = {}) => <input type={type} {...common} value={value} maxLength={spec.max} placeholder={spec.placeholder ?? undefined} onChange={(e) => onChange(e.target.value)} {...extra} />;
  switch (spec.type) {
    case "longtext":
      control = <textarea {...common} rows={4} value={value} maxLength={spec.max} placeholder={spec.placeholder ?? undefined} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "list":
      control = <textarea {...common} rows={3} value={value} placeholder={spec.placeholder ?? undefined} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "json":
      control = <textarea {...common} className="is-code" rows={5} value={value} spellCheck={false} placeholder={spec.placeholder ?? '{ "name": "value" }'} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "enum":
      control = (
        <select {...common} value={value} onChange={(e) => onChange(e.target.value)}>
          {(value === "" || !spec.required) && <option value="">{spec.required ? "Choose…" : "(not given)"}</option>}
          {spec.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label ?? o.value}
            </option>
          ))}
        </select>
      );
      break;
    case "number":
    case "integer":
      control = <input type="number" {...common} inputMode="decimal" value={value} min={spec.min} max={spec.max} step={spec.type === "integer" ? 1 : "any"} placeholder={spec.placeholder ?? undefined} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "date":
      control = text("date", { maxLength: undefined });
      break;
    case "datetime":
      control = text("datetime-local", { maxLength: undefined });
      break;
    case "email":
      control = text("email");
      break;
    case "phone":
      control = text("tel");
      break;
    default:
      control = text("text");
  }
  return (
    <div className="acp-field">
      <label htmlFor={id}>
        {spec.label}
        {spec.required && (
          <span className="acp-req" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </label>
      {control}
      {hint && <small id={hintId}>{hint}</small>}
    </div>
  );
}

/** What a run answered: its outcome, its summary, its link and its data. */
function Result({ result }) {
  const s = STATUSES[result.status] ?? { label: result.status, tone: "is-muted" };
  const json = result.data !== null && result.data !== undefined ? JSON.stringify(result.data, null, 2) : null;
  return (
    <section className={`acp-result ${s.tone}`} aria-label="The result">
      <header>
        <span className={`aur-badge ${s.tone}`}>{s.label}</span>
        {result.data?.practice === true && <span className="aur-badge is-muted">Practice run</span>}
        {result.link && (
          <a className="aur-btn is-ghost is-small" href={result.link} target="_blank" rel="noreferrer">
            <ExternalLink size={13} aria-hidden="true" /> Open
          </a>
        )}
      </header>
      <p role="status">{result.summary}</p>
      {result.errors?.length > 0 && (
        <ul className="acp-errors">
          {result.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {json && (
        <div className="acp-json">
          <div className="acp-json-head">
            <span>Its data: what a process or an AI model is given</span>
            <CopyButton value={json} label="Copy the data" />
          </div>
          <pre tabIndex={0} aria-label="The data">
            {json}
          </pre>
        </div>
      )}
    </section>
  );
}

/** “Try it”: a form from the action's inputs, run as the person (a practice run by default for sends and writes). */
function TryPanel({ a, onClose }) {
  const uid = useId();
  const [values, setValues] = useState(() => Object.fromEntries(a.inputs.map((s) => [s.key, startOf(s)])));
  const [practice, setPractice] = useState(a.risk !== "read");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const panel = useRef(null);
  useEffect(() => panel.current?.focus(), []);
  const set = (key, value) => setValues((v) => ({ ...v, [key]: value }));
  const practising = a.risk !== "read" && practice;

  async function run(event) {
    event.preventDefault();
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      setResult(await actionsApi.run(a.id, { input: inputOf(a.inputs, values), practice: practising }));
    } catch (e) {
      setError(e.message);
    } finally {
      setRunning(false);
    }
  }

  return (
    <aside className="acp-try aur-card" aria-label={`Try ${a.title}`} tabIndex={-1} ref={panel} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <header className="acp-try-head">
        <Play size={15} aria-hidden="true" />
        <div>
          <b>{a.title}</b>
          <code>{a.id}</code>
        </div>
        <button type="button" className="acp-icon" onClick={onClose} aria-label="Close Try it" title="Close (Esc)">
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      <p className="acp-note">{a.risk === "read" ? "Runs as you, within your role." : "Runs as you, within your role. A practice run only says what it would do: nothing is sent, started or changed."}</p>
      <form className="acp-form" onSubmit={run}>
        {a.inputs.map((s) => (
          <Field key={s.key} id={`${uid}-${s.key}`} spec={s} value={values[s.key]} onChange={(v) => set(s.key, v)} />
        ))}
        {!a.inputs.length && <p className="acp-note">It needs no inputs.</p>}
        {a.risk !== "read" && (
          <label className="acp-practice">
            <input type="checkbox" checked={practice} onChange={(e) => setPractice(e.target.checked)} />
            <span>
              <b>Practice run</b>
              <small>{practice ? "It says what it would do and does nothing" : `It really ${(RISKS[a.risk] ?? RISKS.read).detail.toLowerCase()}`}</small>
            </span>
          </label>
        )}
        <button type="submit" className={`aur-btn${practising || a.risk === "read" ? "" : " is-danger"}`} disabled={running}>
          {running ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Play size={14} aria-hidden="true" />} {a.risk === "read" ? "Run it" : practising ? "Practise it" : "Run it for real"}
        </button>
      </form>
      {error && <p className="acp-note is-bad">{error}</p>}
      {result && <Result result={result} />}
    </aside>
  );
}

function Catalog({ actions, trying, onTry, onUse }) {
  const [query, setQuery] = useState("");
  const [module, setModule] = useState("");
  const [risk, setRisk] = useState("");
  const [mine, setMine] = useState(false);
  const modules = useMemo(() => [...new Set(actions.map((a) => a.module))].sort((x, y) => x.localeCompare(y)), [actions]);
  const groups = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const map = new Map();
    for (const a of actions) {
      if ((module && a.module !== module) || (risk && a.risk !== risk) || (mine && !a.youMay)) continue;
      const text = [a.id, a.title, a.description, a.module, a.permissionLabel, a.agentOpLabel, ...a.inputs.map((i) => `${i.key} ${i.label}`)].join(" ").toLowerCase();
      if (words.some((w) => !text.includes(w))) continue;
      map.set(a.module, [...(map.get(a.module) ?? []), a]);
    }
    return [...map.entries()].sort(([x], [y]) => x.localeCompare(y));
  }, [actions, query, module, risk, mine]);
  return (
    <div className="acp-catalog">
      <div className="acp-filters">
        <label className="acp-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the actions, their inputs and permissions" aria-label="Search the actions" />
        </label>
        <select value={module} onChange={(e) => setModule(e.target.value)} aria-label="Module">
          <option value="">Every module</option>
          {modules.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select value={risk} onChange={(e) => setRisk(e.target.value)} aria-label="Risk">
          <option value="">Every risk</option>
          {Object.entries(RISKS).map(([key, r]) => (
            <option key={key} value={key}>
              {r.detail}
            </option>
          ))}
        </select>
        <label className="acp-mine">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only the ones I may run
        </label>
      </div>
      {groups.map(([name, list]) => (
        <section key={name} className="acp-module" aria-label={name}>
          <h3>
            <Layers size={15} aria-hidden="true" /> {name}
            <small>{plural(list.length, "action")}</small>
          </h3>
          <div className="acp-cards">
            {list.map((a) => (
              <ActionCard key={a.id} a={a} active={trying === a.id} onTry={() => onTry(trying === a.id ? null : a.id)} onUse={onUse} />
            ))}
          </div>
        </section>
      ))}
      {!groups.length && <p className="acp-note">No action matches.</p>}
    </div>
  );
}

function whoOf(r) {
  const person = r.actor?.name ?? null;
  if (r.agent) return { Icon: Bot, text: `${r.agentName ?? r.agent} (AI agent)${person ? ` for ${person}` : ""}` };
  if (person) return { Icon: UserRound, text: person };
  return { Icon: Zap, text: "The platform" };
}

function Runs({ actions }) {
  const { me } = useAccess();
  const allowed = !me || Boolean(me.all) || Boolean(me.permissions?.includes("view.operations"));
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState(null);
  const [action, setAction] = useState("");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const load = useCallback(() => {
    if (!allowed) return;
    actionsApi.log({ limit: 200 }).then(
      (r) => {
        setRuns(r.runs);
        setError(null);
      },
      (e) => setError(e.message),
    );
  }, [allowed]);
  useEffect(() => {
    load();
  }, [load]);
  useLive("actions.updated", load);
  useLive("resync", load);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (runs ?? []).filter((r) => (!action || r.action === action) && (!status || r.status === status) && (!q || [r.summary, r.action, r.title, r.actor?.name, r.agentName, r.missionId].some((v) => String(v ?? "").toLowerCase().includes(q))));
  }, [runs, action, status, query]);

  if (!allowed) return <p className="acp-note">The recent runs need the permission “See operations”: an administrator can grant a role that includes it in Access management.</p>;
  return (
    <section className="aur-card acp-runs" aria-label="The recent runs">
      <div className="acp-filters">
        <label className="acp-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the summaries, people, agents and mission IDs" aria-label="Search the runs" />
        </label>
        <select value={action} onChange={(e) => setAction(e.target.value)} aria-label="Action">
          <option value="">Every action</option>
          {actions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.title} ({a.id})
            </option>
          ))}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Outcome">
          <option value="">Every outcome</option>
          {Object.entries(STATUSES).map(([key, s]) => (
            <option key={key} value={key}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
      <p className="acp-status" role="status">
        <Radio size={13} className="acp-live" aria-hidden="true" /> Live · {runs ? (shown.length === runs.length ? plural(runs.length, "run") : `${shown.length} of ${plural(runs.length, "run")}`) : "reading…"}
      </p>
      {error && <p className="acp-note is-bad">Could not read the runs: {error}</p>}
      {!runs && !error && (
        <p className="acp-note">
          <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading the runs…
        </p>
      )}
      {runs && (
        <div className="acp-table-wrap">
          <table className="acp-table acp-runs-table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Action</th>
                <th scope="col">By</th>
                <th scope="col">Through</th>
                <th scope="col">Outcome</th>
                <th scope="col">What happened</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const s = STATUSES[r.status] ?? { label: r.status, tone: "is-muted" };
                const who = whoOf(r);
                return (
                  <tr key={r.id}>
                    <td>
                      <time dateTime={r.at}>{clockOf(r.at)}</time>
                      <small>{sinceOf(r.at)}</small>
                    </td>
                    <td>
                      {r.title}
                      <code>{r.action}</code>
                    </td>
                    <td>
                      <span className="acp-who">
                        <who.Icon size={13} aria-hidden="true" /> {who.text}
                      </span>
                    </td>
                    <td>{VIAS[r.via] ?? r.via}</td>
                    <td>
                      <span className={`aur-badge ${s.tone}`}>{s.label}</span>
                      {r.practice && <span className="aur-badge is-muted">Practice</span>}
                    </td>
                    <td>
                      {r.summary}
                      {r.missionId && (
                        <small>
                          Mission <code>{r.missionId}</code>
                          {r.ms != null ? ` · ${r.ms.toLocaleString("en-US")} ms` : ""}
                        </small>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!shown.length && (
                <tr>
                  <td colSpan={6} className="acp-empty">
                    {runs.length ? "No run matches the filters." : "No run yet: designed processes, AI agents, the assistants and Try it are logged here as they run actions."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const TABS = [
  { id: "catalog", label: "Actions", icon: Zap },
  { id: "runs", label: "Recent runs", icon: History },
];

export default function ActionsPage({ onNavigate }) {
  const [tab, setTab] = useState("catalog");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [trying, setTrying] = useState(null);
  const tabs = useRef([]);
  const load = useCallback(
    () =>
      actionsApi.list().then(
        (next) => {
          setData(next);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  useLive("resync", load);
  const actions = useMemo(() => data?.actions ?? [], [data]);
  const mayRun = actions.filter((a) => a.youMay).length;
  const tried = trying ? (actions.find((a) => a.id === trying) ?? null) : null;
  const useInProcess = () => onNavigate?.("designer", "scenarios");
  const onTabKey = (e, index) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (index + (e.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
    setTab(TABS[next].id);
    tabs.current[next]?.focus();
  };

  return (
    <div className="acp">
      <header className="aur-card acp-head">
        <span className="acp-head-mark" aria-hidden="true">
          <Zap size={22} />
        </span>
        <div>
          <h2>Platform actions</h2>
          <p>Every module's actions, defined once and governed the same way: designed processes run them (Designer › Run a platform action), AI agents use them as tools under their permissions, and so do the AI Orchestrator, the Ask assistant and Microsoft 365 Copilot. Every run checks the person's role, the agent's permissions and the guardrails, and is logged.</p>
        </div>
        <div className="acp-kpis">
          <span>
            <strong>{data ? actions.length : "–"}</strong> actions{data?.edition ? ` (${EDITIONS[data.edition] ?? data.edition})` : ""}
          </span>
          <span>
            <strong>{data ? mayRun : "–"}</strong> you may run
          </span>
        </div>
      </header>
      <div className="acp-tabs" role="tablist" aria-label="Platform actions">
        {TABS.map((t, i) => (
          <button key={t.id} ref={(el) => (tabs.current[i] = el)} type="button" role="tab" id={`acp-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`acp-panel-${t.id}`} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)} onKeyDown={(e) => onTabKey(e, i)}>
            <t.icon size={14} aria-hidden="true" /> {t.label}
          </button>
        ))}
      </div>
      {error && !data && <p className="acp-note is-bad">Could not read the actions: {error}</p>}
      {!data && !error && (
        <p className="acp-note">
          <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading the actions…
        </p>
      )}
      {data && (
        <div role="tabpanel" id={`acp-panel-${tab}`} aria-labelledby={`acp-tab-${tab}`}>
          {tab === "catalog" ? (
            <div className={`acp-body${tried ? " has-try" : ""}`}>
              <Catalog actions={actions} trying={trying} onTry={setTrying} onUse={useInProcess} />
              {tried && <TryPanel key={tried.id} a={tried} onClose={() => setTrying(null)} />}
            </div>
          ) : (
            <Runs actions={actions} />
          )}
        </div>
      )}
    </div>
  );
}
