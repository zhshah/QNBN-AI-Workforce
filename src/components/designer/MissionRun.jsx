// What a step that ran a platform action, gave an AI agent a job or set values did: the action and what it was given,
// its result (summary, link, the data folded away), the agent's tool calls one by one (done, blocked, needs approval)
// and what it handed back. The mission's relay shows it in one line, the step's details in full; the test run shows
// the same parts for what would happen.
import { useState } from "react";
import { ArrowUpRight, Bot, ChevronDown, ChevronRight, ListChecks, PackageOpen, ShieldAlert, Variable, Wrench, Zap } from "lucide-react";
import { actionsNow, actionTitle, useActions } from "./catalogs.js";
import "./designerV7.css";

const KINDS = new Set(["action", "agent", "set"]);
// What an action does to the world, in a word or two.
const RISK_WORD = { read: "Reads", write: "Changes records", send: "Sends", money: "Commits money" };
const RESULT = {
  done: ["Done", "ok"],
  ok: ["Done", "ok"],
  completed: ["Done", "ok"],
  blocked: ["Blocked", "bad"],
  needs_approval: ["Needs approval", "warn"],
  forbidden: ["Not allowed", "bad"],
  invalid: ["Not valid", "bad"],
  unavailable: ["Not available", "warn"],
  failed: ["Failed", "bad"],
  simulated: ["Not run in a test", "muted"],
  would: ["Would run", "info"],
  skipped: ["Skipped", "muted"],
  running: ["Running", "live"],
  pending: ["Waiting", "muted"],
};
const human = (s) => {
  const t = String(s ?? "").replace(/[_-]+/g, " ").trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "";
};
const statusOf = (status, ok) => RESULT[String(status ?? "").toLowerCase()] ?? (ok === false ? RESULT.failed : ok === true ? RESULT.done : status ? [human(status), "muted"] : null);
// Only a web address or a path of the app opens from here.
const safeLink = (link) => (typeof link === "string" && (/^https?:\/\//i.test(link) || /^\/(?!\/)/.test(link)) ? link : null);

/** Name/value pairs from an object ({ Label: value }) or a list ([{ label, value }]). */
function pairs(v) {
  if (!v) return [];
  if (Array.isArray(v)) return v.map((x, i) => (x && typeof x === "object" ? [x.label ?? x.key ?? x.name ?? String(i + 1), x.value ?? x.result ?? ""] : [String(i + 1), x]));
  return typeof v === "object" ? Object.entries(v) : [];
}

const shown = (v) => (v === null || v === undefined || v === "" ? "—" : typeof v === "boolean" ? (v ? "Yes" : "No") : Array.isArray(v) ? v.map(shown).join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v));

// A tool call kept without its outcome (an older mission): read from its summary.
const inferred = (t) => {
  if (t.kind === "finish") return "done";
  if (t.ok !== false) return t.kind === "note" ? null : "done";
  const text = String(t.summary ?? "");
  if (/approv|asks? a person|person (must|should) decide/i.test(text)) return "needs_approval";
  if (/blocked|denied|not allowed|guardrail|refused|declined/i.test(text)) return "blocked";
  return "failed";
};
const TRACE_TITLE = { finish: "Finished", delegate: "Asked a colleague", note: "Note" };
const inputOf = (input) => {
  if (input && typeof input === "object") return input;
  try {
    const parsed = JSON.parse(String(input ?? ""));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
};

/**
 * A run of one of the newer steps, read defensively from what the engine recorded (the mission's log entry for the
 * visit and its relay row: server/playbooks/custom.js) or what the test run simulated: { kind, action, inputs, result,
 * goal, goalDesigned, trace, asks, outputs, values, attempts, error }.
 */
export function normaliseRun(src, kind, def = null, row = null, test = false) {
  const s = src ?? {};
  const r = row ?? {};
  const field = s.action ?? (kind === "action" ? def?.action : null) ?? null;
  const id = typeof field === "string" ? field : (field?.id ?? null);
  const spec = id ? actionsNow()?.find((a) => a.id === id) : null;
  // The log's result is how the step ended (done, blocked, failed); its status the action's or the job's own. A test
  // run's item has neither: it says what would happen in its own words.
  const ended = !test && typeof s.result === "string" ? s.result : null;
  const status = test ? null : ((typeof s.status === "string" ? s.status : null) ?? r.actionStatus ?? r.jobStatus ?? ended ?? (r.status && r.status !== "running" ? r.status : null));
  const ok = ended ? ended === "done" : r.status === "done" ? true : r.status === "failed" ? false : undefined;
  const answers = test ? [] : pairs(s.answers ?? s.outputs);
  const summaryOf = () => s.summary ?? (kind === "action" ? answers[0]?.[1] : null) ?? r.detail ?? null;
  const result =
    s.result && typeof s.result === "object"
      ? s.result
      : test
        ? null
        : kind === "action" && (ended || status || s.summary || s.link || r.detail)
          ? { status, ok, summary: summaryOf(), link: s.link ?? r.link ?? null, data: s.data }
          : kind === "agent" && (ended || status)
            ? { status, ok, summary: s.summary ?? answers[0]?.[1] ?? r.detail ?? null }
            : null;
  const inputName = (k) => spec?.inputs.find((i) => i.key === k)?.label ?? k;
  const trace = Array.isArray(s.trace) ? s.trace : Array.isArray(r.trace) ? r.trace : Array.isArray(s.tools) ? s.tools : [];
  const asks = Array.isArray(s.needsApproval) ? s.needsApproval : Array.isArray(r.needsApproval) ? r.needsApproval : [];
  return {
    kind,
    action: id ? { id, title: (typeof field === "object" ? field.title : null) ?? s.actionTitle ?? actionTitle(id), module: (typeof field === "object" ? field.module : null) ?? spec?.module ?? null, risk: (typeof field === "object" ? field.risk : null) ?? s.risk ?? spec?.risk ?? null } : null,
    inputs: pairs(s.inputs).map(([k, v]) => [inputName(k), v]),
    result,
    goal: s.goal ?? (kind === "agent" && !test ? (def?.goal ?? null) : null),
    // The goal as the process words it ({placeholders} not filled in) when the run did not record the one it was given.
    goalDesigned: !s.goal && kind === "agent" && !test && Boolean(def?.goal),
    trace: trace.map((t) => {
      const who = t.kind === "delegate" ? inputOf(t.input)?.agent : null;
      return {
        kind: t.kind ?? "tool",
        title: t.title || t.actionTitle || (t.kind === "tool" || (!t.kind && (t.tool || t.action)) ? actionTitle(t.tool ?? t.action) : who ? `Asked ${who}` : (TRACE_TITLE[t.kind] ?? "A tool")),
        summary: t.summary ?? t.result?.summary ?? "",
        status: t.status ?? t.result?.status ?? inferred(t),
        ok: t.ok ?? t.result?.ok,
        link: safeLink(t.link ?? t.result?.link),
      };
    }),
    asks: asks.map((n) => ({ title: n.title || (n.action ? actionTitle(n.action) : "An action"), reason: n.reason ?? "" })),
    outputs: kind === "set" ? [] : answers,
    values: kind === "set" && !test ? pairs(s.answers ?? s.values) : [],
    attempts: Number(s.attempts ?? r.attempt) || null,
    error: typeof s.error === "string" ? s.error : null,
  };
}

/** The designed step a relay row belongs to (a step visited again has its own row, "<id>-2"). */
export function designedStepOf(step, workflow) {
  const steps = workflow?.data?.scenario?.steps;
  if (!Array.isArray(steps)) return null;
  const visit = (workflow.data.visits ?? []).find((v) => v.key === step.key);
  const id = visit?.stepId ?? String(step.key).replace(/-\d+$/, "");
  return steps.find((s) => s.id === id) ?? null;
}

/** The kind of newer step a relay row ran (action, agent or set), or null for any other row. */
function kindOf(step, workflow) {
  const def = designedStepOf(step, workflow);
  if (def && KINDS.has(def.type)) return def.type;
  const log = (workflow?.data?.log ?? []).find((e) => e.visit === step.key && KINDS.has(e.type));
  return log?.type ?? (KINDS.has(step.run?.kind) ? step.run.kind : null);
}

/** What a relay row of a newer step did, or null for any other row. */
export function runOf(step, workflow) {
  const kind = kindOf(step, workflow);
  if (!kind) return null;
  const def = designedStepOf(step, workflow);
  const log = (workflow?.data?.log ?? []).filter((e) => e.visit === step.key && KINDS.has(e.type)).at(-1) ?? null;
  const src = { ...(log ?? {}), ...(step.run ?? {}) };
  return normaliseRun(Object.keys(src).length ? src : null, kind, def, step);
}

/** A test-run item of a newer step (`def`: the designed step it simulates, when known), or null. */
export const testRunOf = (item, def = null) => (KINDS.has(item?.type) ? normaliseRun(item, item.type, def?.type === item.type ? def : null, null, true) : null);

function Chip({ status, ok }) {
  const s = statusOf(status, ok);
  return s ? <span className={`chip chip-${s[1]}`}>{s[0]}</span> : null;
}

function Pairs({ title, rows, braces = false, icon: Icon = ListChecks }) {
  return (
    <div className="dw-run-block">
      <h5>
        <Icon size={12} aria-hidden="true" /> {title}
      </h5>
      <dl className="dv-tr-fields">
        {rows.map(([k, v], i) => (
          <div key={`${k}-${i}`} style={{ display: "contents" }}>
            <dt>{braces ? `{${k}}` : k}</dt>
            <dd>{shown(v)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Result({ result, test }) {
  const [open, setOpen] = useState(false);
  const link = safeLink(result.link);
  const data = result.data;
  const hasData = data !== null && data !== undefined && data !== "" && !(typeof data === "object" && !Object.keys(data).length);
  return (
    <div className="dw-run-block dw-run-result">
      <h5>
        <PackageOpen size={12} aria-hidden="true" /> {test ? "What would come back" : "What came back"}
      </h5>
      <div className="dw-run-result-head">
        <Chip status={result.status} ok={result.ok} />
        {result.summary && <span data-raw>{result.summary}</span>}
        {link && (
          <a href={link} target="_blank" rel="noreferrer" className="dw-run-link">
            Open <ArrowUpRight size={12} aria-hidden="true" />
          </a>
        )}
      </div>
      {hasData && (
        <>
          <button type="button" className="link-button dw-run-data-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />} {open ? "Hide the data" : "The data it returned"}
          </button>
          {open && <pre className="dw-run-data">{typeof data === "string" ? data : JSON.stringify(data, null, 2)}</pre>}
        </>
      )}
    </div>
  );
}

function Trace({ trace, test }) {
  return (
    <div className="dw-run-block">
      <h5>
        <Wrench size={12} aria-hidden="true" /> {test ? "The tools it would use" : `Its tool calls (${trace.length})`}
      </h5>
      <ol className="dw-trace">
        {trace.map((t, i) => {
          const s = statusOf(t.status, t.ok);
          return (
            <li key={i} className={s ? `is-${s[1]}` : undefined}>
              <span className="dw-trace-n">{i + 1}</span>
              <span className="dw-trace-text" data-raw>
                <b>{t.title}</b>
                {t.summary && <small>{t.summary}</small>}
              </span>
              {t.link && (
                <a href={t.link} target="_blank" rel="noreferrer" className="dw-run-link" aria-label={`Open: ${t.title}`}>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
              )}
              {s && <span className={`chip chip-${s[1]}`}>{s[0]}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Everything a run of a newer step shows: the action, what it got, what came back, the tool calls, what it kept. */
export function RunParts({ run, test = false }) {
  return (
    <div className="dw-run">
      {run.action && (
        <p className="dw-run-line">
          <Zap size={13} aria-hidden="true" /> <b>{run.action.title}</b>
          {run.action.module && <small>{run.action.module}</small>}
          {RISK_WORD[run.action.risk] && <small>{RISK_WORD[run.action.risk]}</small>}
          {run.attempts > 1 && <small>after {run.attempts} tries</small>}
        </p>
      )}
      {run.goal && (
        <p className="dw-run-line is-text">
          <Bot size={13} aria-hidden="true" />
          <span data-raw>
            <b>{run.goalDesigned ? "Its goal, as the process words it:" : "Goal:"}</b> {run.goal}
          </span>
        </p>
      )}
      {run.inputs.length > 0 && <Pairs title={test ? "It would get" : "What it got"} rows={run.inputs} />}
      {run.result && <Result result={run.result} test={test} />}
      {run.trace.length > 0 && <Trace trace={run.trace} test={test} />}
      {run.asks.length > 0 && (
        <div className="dw-run-block">
          <h5>
            <ShieldAlert size={12} aria-hidden="true" /> Waiting for a person's approval
          </h5>
          <ul className="dw-run-asks">
            {run.asks.map((a, i) => (
              <li key={i} data-raw>
                <b>{a.title}</b>
                {a.reason && <small>{a.reason}</small>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {run.outputs.length > 0 && <Pairs title={run.kind === "agent" ? "What it handed back" : "Kept for later steps"} rows={run.outputs} braces icon={PackageOpen} />}
      {run.values.length > 0 && <Pairs title="Values set" rows={run.values} braces icon={Variable} />}
      {run.error && <p className="dw-run-error">{run.error}</p>}
    </div>
  );
}

function Brief({ step, workflow }) {
  // The catalogue gives the actions their names: read here, so the line updates when it arrives.
  useActions();
  const run = runOf(step, workflow);
  const res = run.result ? statusOf(run.result.status, run.result.ok) : null;
  const link = safeLink(run.result?.link);
  if (run.kind === "action")
    return (
      <div className="dw-run-brief">
        <Zap size={12} aria-hidden="true" /> <span data-raw>{run.action?.title ?? "Platform action"}</span>
        {res && <span className={`chip chip-${res[1]}`}>{res[0]}</span>}
        {link && (
          <a href={link} target="_blank" rel="noreferrer" className="dw-run-link">
            Open <ArrowUpRight size={12} aria-hidden="true" />
          </a>
        )}
      </div>
    );
  if (run.kind === "agent") {
    const calls = run.trace.filter((t) => !["note", "finish"].includes(t.kind)).length || run.trace.length;
    const blocked = run.trace.filter((t) => ["blocked", "forbidden"].includes(t.status)).length;
    const asks = Math.max(run.asks.length, run.trace.filter((t) => t.status === "needs_approval").length);
    return (
      <div className="dw-run-brief">
        <Bot size={12} aria-hidden="true" />
        <span data-raw>
          {calls} {calls === 1 ? "tool call" : "tool calls"}
          {blocked ? ` · ${blocked} blocked` : ""}
          {asks ? ` · ${asks} ${asks === 1 ? "needs" : "need"} approval` : ""}
          {run.outputs.length > 1 ? ` · handed back ${run.outputs
            .slice(1)
            .map(([k]) => `{${k}}`)
            .join(" ")}` : ""}
        </span>
        {res && <span className={`chip chip-${res[1]}`}>{res[0]}</span>}
      </div>
    );
  }
  if (!run.values.length) return null;
  return (
    <div className="dw-run-brief">
      <Variable size={12} aria-hidden="true" />
      <span data-raw>
        {run.values
          .slice(0, 3)
          .map(([k, v]) => `${k} = ${shown(v)}`)
          .join(" · ")}
        {run.values.length > 3 ? ` · ${run.values.length - 3} more` : ""}
      </span>
    </div>
  );
}

/** One line under a relay row of a newer step (nothing for the other rows). */
export function RunBrief({ step, workflow }) {
  return step.status !== "pending" && kindOf(step, workflow) ? <Brief step={step} workflow={workflow} /> : null;
}

function Evidence({ step, workflow }) {
  useActions();
  const run = runOf(step, workflow);
  const [Icon, title] = run.kind === "action" ? [Zap, "The platform action"] : run.kind === "agent" ? [Bot, "The AI agent's job"] : [Variable, "The values it set"];
  return (
    <section className="od-section">
      <h3>
        <Icon size={14} aria-hidden="true" /> {title}
        {run.kind === "agent" && <small>checked against its permissions and the guardrails, tool by tool</small>}
      </h3>
      <RunParts run={run} />
    </section>
  );
}

/** A step's details in full, for a relay row of a newer step (nothing for the other rows). */
export function RunEvidence({ step, workflow }) {
  return step.status !== "pending" && kindOf(step, workflow) ? <Evidence step={step} workflow={workflow} /> : null;
}
