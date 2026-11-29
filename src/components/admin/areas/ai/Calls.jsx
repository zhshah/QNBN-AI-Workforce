import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, ExternalLink, ListTree, ShieldCheck, X } from "lucide-react";
import { aiApi, clock, count, tokens, when } from "./aiApi.js";
import { Card, Chip, Empty, ErrorState, Facts, Guide, StatusChip, Skeleton, FINISH, REASONS, STATUS, duration, minutes, moneyFine, useAiQuery } from "./kit.jsx";

/**
 * Admin › AI control center › AI calls: the latest AI calls the meter kept (figures only, never a prompt or an answer),
 * newest first, filtered by part, how they ended, model and agent; each opens to show how it went. Follows the meter.
 */

const KIND = { chat: "Text", embeddings: "Embeddings", voice: "Voice Live", test: "Test" };
const VIA = { console: "Console", designer: "Designer", orchestrator: "AI Orchestrator", teams: "Microsoft Teams", agent: "Agent", calls: "Phone call", "agent-calls": "Agent's call", avatar: "Avatar", standins: "Rehearsal" };
const today = () => new Date().toDateString();
const words = (key) => String(key).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase());

/**
 * A call's figures. A Voice Live session is metered as it goes (every few minutes, not listed): its listed call holds
 * the last part only, and `detail.totals` the whole session, which is what the table and the details show.
 */
function figuresOf(c) {
  const t = c.kind === "voice" && c.detail?.totals && typeof c.detail.totals === "object" ? c.detail.totals : null;
  const of = (key) => Number(t && t[key] != null ? t[key] : c[key]) || 0;
  return { session: Boolean(t), input: of("input"), cached: of("cached"), cachedAudio: of("cachedAudio"), output: of("output"), reasoning: of("reasoning"), audioIn: of("audioIn"), audioOut: of("audioOut"), minutes: of("minutes"), cost: of("cost") };
}

// A value of the call's own details (Voice Live: responses, channel, transcription), in words.
function detailValue(key, v, currency) {
  if (v == null || v === "") return null;
  if (typeof v === "number") return /cost/i.test(key) ? moneyFine(v, currency) : count(v);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.map((x) => detailValue(key, x, currency)).filter(Boolean).join(", ") || null;
  if (typeof v === "object")
    return (
      Object.entries(v)
        .map(([k, x]) => {
          const text = detailValue(k, x, currency);
          return text == null ? null : `${words(k).toLowerCase()} ${text}`;
        })
        .filter(Boolean)
        .join(" · ") || null
    );
  return String(v);
}

/** One call opened: every figure the meter kept about it. `parts`: the parts of the app's names by their IDs. */
function CallDetail({ call: c, currency, parts }) {
  const voice = c.kind === "voice";
  const f = figuresOf(c);
  const details = c.detail && typeof c.detail === "object" ? Object.entries(c.detail).filter(([k]) => k !== "totals") : [];
  const named = (k, v) => (k === "channel" && typeof v === "string" && parts.has(v) ? parts.get(v) : detailValue(k, v, currency));
  return (
    <div className="aic-call-detail">
      <Facts
        items={[
          ["When", when(c.at) === "—" ? null : new Date(c.at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "medium" })],
          ["Part of the app", `${c.label ?? c.workload}${c.label && c.workload ? ` (${c.workload})` : ""}`],
          ["Kind", KIND[c.kind] ?? c.kind],
          ["Model", [c.model, c.deployment && c.deployment !== c.model ? `deployment ${c.deployment}` : null].filter(Boolean).join(" · ") || null],
          ["Model in the catalogue", c.modelRef],
          ["Endpoint", c.endpoint],
          ["Agent", c.agentName ? `${c.agentName}${c.agent && !c.agentName.toLowerCase().includes(c.agent.toLowerCase()) ? ` (${c.agent})` : ""}` : c.agent],
          ["Person", c.user],
          ["Through", c.via ? (VIA[c.via] ?? c.via) : null],
          ["From", c.source],
          ["Mission", c.missionId ? (
            <a href={`/?mission=${encodeURIComponent(c.missionId)}`} target="_blank" rel="noopener noreferrer" className="aic-link">
              {c.missionId} <ExternalLink size={12} aria-hidden="true" />
            </a>
          ) : null],
        ]}
      />
      {f.session && <p className="aic-call-note">The whole session: Voice Live is metered every few minutes while a session lasts.</p>}
      <Facts
        className="is-figures"
        items={[
          ["Input tokens", tokens(f.input)],
          ["From the cache", f.cached ? tokens(f.cached) : null],
          ["Output tokens", tokens(f.output)],
          ["Reasoning", f.reasoning ? tokens(f.reasoning) : null],
          ["Audio in", voice || f.audioIn ? tokens(f.audioIn) : null],
          ["Audio from the cache", f.cachedAudio ? tokens(f.cachedAudio) : null],
          ["Audio out", voice || f.audioOut ? tokens(f.audioOut) : null],
          ["Minutes", voice || f.minutes ? minutes(f.minutes) : null],
          ["Cost", c.priced === false ? "No price for this model" : moneyFine(f.cost, currency)],
          ["Time", c.ms != null ? duration(c.ms) : null],
          ["HTTP status", c.http],
          ["Attempts", c.attempts > 1 ? count(c.attempts) : c.attempts === 1 ? "1" : null],
          ["Throttled", c.throttles > 0 ? `${count(c.throttles)} ${c.throttles === 1 ? "time" : "times"}: it waited and tried again` : null],
          ["Fallback", c.fallback ? "Its fallback model answered" : null],
          ["How it ended", c.finish ? (FINISH[c.finish] ?? c.finish) : null],
          ["Refused because", c.reason ? (REASONS[c.reason] ?? c.reason) : null],
          ...details.map(([k, v]) => [words(k), named(k, v)]),
        ]}
      />
      {c.error && (
        <p className={`aic-call-error is-${(STATUS[c.status] ?? ["muted"])[0]}`}>
          <b>{c.status === "blocked" ? "Message" : "Error"}:</b> {c.error}
        </p>
      )}
    </div>
  );
}

export default function Calls({ go, focus }) {
  const [filters, setFilters] = useState(() => ({ workload: focus?.workload ?? "", status: focus?.status ?? "", model: focus?.model ?? "", agent: focus?.agent ?? "", missionId: focus?.missionId ?? "" }));
  const { data, error, reload } = useAiQuery(() => aiApi.calls(filters), [filters.workload, filters.status, filters.model, filters.agent, filters.missionId], { live: true, pollMs: 30_000 });
  const meta = useAiQuery(() => aiApi.workloads(), []);
  const [open, setOpen] = useState(() => new Set());
  const seen = useRef(null);
  const [fresh, setFresh] = useState(() => new Set());
  const options = useRef({ models: new Map(), agents: new Map(), parts: new Map() });
  const calls = useMemo(() => data?.calls ?? [], [data]);
  const currency = data?.currency;

  // Calls that arrived since the last read are marked for a moment.
  useEffect(() => {
    const ids = new Set(calls.map((c) => c.id));
    if (seen.current) setFresh(new Set(calls.filter((c) => !seen.current.has(c.id)).map((c) => c.id)));
    seen.current = ids;
  }, [calls]);
  useEffect(() => {
    seen.current = null;
  }, [filters]);

  // The filters' choices: every part and model known, and the agents and models seen so far.
  for (const c of calls) {
    const model = c.deployment || c.model;
    if (model) options.current.models.set(model, model);
    if (c.agent) options.current.agents.set(c.agent, c.agentName || c.agent);
    if (c.workload) options.current.parts.set(c.workload, c.label || c.workload);
  }
  for (const w of meta.data?.workloads ?? []) options.current.parts.set(w.id, w.label);
  for (const m of meta.data?.models ?? []) if (m.deployment) options.current.models.set(m.deployment, m.deployment);
  const sorted = (map) => [...map.entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])));

  const set = (key, value) => setFilters((f) => ({ ...f, [key]: value }));
  const filtered = Object.values(filters).some(Boolean);
  const toggle = (id) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const select = (key, label, choices, all) => (
    <label className="aic-field">
      <span>{label}</span>
      <select value={filters[key]} onChange={(e) => set(key, e.target.value)}>
        <option value="">{all}</option>
        {choices.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
        {filters[key] && !choices.some(([v]) => v === filters[key]) && <option value={filters[key]}>{filters[key]}</option>}
      </select>
    </label>
  );

  const flags = (c) => (
    <>
      {c.status === "ok" ? (
        <span className="aic-done">Completed</span>
      ) : (
        <StatusChip status={c.status} reason={c.reason} />
      )}
      {c.fallback && <Chip tone="info">Fallback</Chip>}
      {c.throttles > 0 && c.status !== "throttled" && (
        <Chip tone="warn" title={`Azure asked it to wait ${c.throttles} ${c.throttles === 1 ? "time" : "times"}`}>
          Retried ×{c.throttles}
        </Chip>
      )}
      {c.finish === "length" && <Chip tone="warn">Cut short</Chip>}
    </>
  );

  return (
    <div className="aic-calls" data-raw>
      <Guide tone="info" icon={ShieldCheck}>
        Only figures are kept for each call: who and what it was for, the model, tokens, cost, time and how it ended. Never the prompt or the answer.
      </Guide>
      <div className="aic-toolbar aic-calls-filters" role="search" aria-label="Filter the AI calls">
        {select("workload", "Part of the app", sorted(options.current.parts), "Every part")}
        {select("status", "How it ended", Object.entries(STATUS).map(([k, [, w]]) => [k, w]), "Every way")}
        {select("model", "Model", sorted(options.current.models), "Every model")}
        {select("agent", "Agent", sorted(options.current.agents), "Every agent")}
        {filters.missionId && (
          <Chip tone="info">
            Mission {filters.missionId}
          </Chip>
        )}
        <div className="aic-toolbar-end">
          {filtered && (
            <button type="button" className="btn-small" onClick={() => setFilters({ workload: "", status: "", model: "", agent: "", missionId: "" })}>
              <X size={13} aria-hidden="true" /> Clear the filters
            </button>
          )}
        </div>
      </div>
      {!data ? (
        error ? (
          <ErrorState error={error} onRetry={reload} title="The AI calls could not be read" />
        ) : (
          <Skeleton blocks={2} />
        )
      ) : (
        <Card title="The latest AI calls" icon={ListTree} sub={calls.length ? `${count(calls.length)} ${calls.length === 1 ? "call" : "calls"}, newest first${data.calls?.length >= 200 ? " (the latest 200)" : ""}` : undefined} className="aic-calls-card">
          {error && (
            <Guide tone="warn" title="The calls could not be read again">
              {error.message}
            </Guide>
          )}
          {calls.length ? (
            <div className="aic-table-wrap">
              <table className="aic-table aic-calls-table">
                <caption className="aic-sr">The latest AI calls; open a row for its details</caption>
                <thead>
                  <tr>
                    <th scope="col" className="aic-calls-open">
                      <span className="aic-sr">Details</span>
                    </th>
                    <th scope="col">Time</th>
                    <th scope="col">Part of the app</th>
                    <th scope="col">Model</th>
                    <th scope="col">Agent and person</th>
                    <th scope="col" className="is-num" title="Tokens in / out (audio included)">
                      Tokens in/out
                    </th>
                    <th scope="col" className="is-num">
                      Cost
                    </th>
                    <th scope="col" className="is-num">
                      Took
                    </th>
                    <th scope="col">How it ended</th>
                  </tr>
                </thead>
                <tbody>
                  {calls.map((c) => {
                    const isOpen = open.has(c.id);
                    const id = `aic-call-${String(c.id).replace(/[^a-zA-Z0-9_-]/g, "")}`;
                    const at = c.at ? new Date(c.at) : null;
                    const agent = c.agentName || c.agent;
                    const f = figuresOf(c);
                    return (
                      <Fragment key={c.id}>
                        <tr className={`aic-call${isOpen ? " is-open" : ""}${fresh.has(c.id) ? " is-new" : ""} is-${c.status}`} onClick={(e) => !e.target.closest("a, button") && toggle(c.id)}>
                          <td className="aic-calls-open">
                            <button type="button" className="aic-icon-btn" aria-expanded={isOpen} aria-controls={id} aria-label={`${isOpen ? "Close" : "Open"} the call of ${clock(c.at)}`} onClick={() => toggle(c.id)}>
                              <ChevronRight size={15} aria-hidden="true" />
                            </button>
                          </td>
                          <td className="aic-nowrap" title={when(c.at)}>
                            <span className="aic-mono">{at && at.toDateString() === today() ? clock(c.at) : when(c.at)}</span>
                          </td>
                          <td>
                            <span className="aic-calls-part">{c.label ?? c.workload}</span>
                            {c.kind && c.kind !== "chat" && <small>{KIND[c.kind] ?? c.kind}</small>}
                          </td>
                          <td className="aic-nowrap">
                            <span className="aic-mono aic-calls-model">{c.deployment || c.model || "—"}</span>
                          </td>
                          <td>
                            {agent || c.user ? (
                              <>
                                {agent && <span className="aic-calls-who">{agent}</span>}
                                {c.user && <small>{c.user}</small>}
                              </>
                            ) : (
                              <span className="aic-muted">—</span>
                            )}
                          </td>
                          <td className="is-num" title={f.session ? "The whole session" : undefined}>
                            {tokens(f.input + f.audioIn)} <span className="aic-muted">/</span> {tokens(f.output + f.audioOut)}
                          </td>
                          <td className="is-num is-strong" title={f.session ? "The whole session" : undefined}>
                            {c.priced === false || (!f.cost && c.status !== "ok") ? <span className="aic-muted">—</span> : moneyFine(f.cost, currency)}
                          </td>
                          <td className="is-num">{c.kind === "voice" && f.minutes ? minutes(f.minutes) : duration(c.ms)}</td>
                          <td>
                            <div className="aic-chips">{flags(c)}</div>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="aic-call-more" id={id}>
                            <td colSpan={9}>
                              <CallDetail call={c} currency={currency} parts={options.current.parts} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : filtered ? (
            <Empty title="No call matches these filters">
              <button type="button" className="aic-link" onClick={() => setFilters({ workload: "", status: "", model: "", agent: "", missionId: "" })}>
                Clear the filters
              </button>
            </Empty>
          ) : (
            <Empty title="No AI calls kept yet">
              Each AI call appears here as it ends. When “Keep the latest AI calls” is off in{" "}
              <button type="button" className="aic-link" onClick={() => go("governance")}>
                Governance
              </button>
              , only the totals are kept.
            </Empty>
          )}
        </Card>
      )}
    </div>
  );
}
