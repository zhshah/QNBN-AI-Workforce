import { useEffect, useState } from "react";
import { Check, Copy, FlaskConical, LoaderCircle, Play, Rabbit, Trophy } from "lucide-react";
import { aiApi, count, money, tokens } from "./aiApi.js";
import { Card, Chip, Empty, ErrorState, Facts, Guide, Prose, Skeleton, duration, moneyFine, useAiQuery } from "./kit.jsx";

/**
 * Admin › AI control center › Playground: one prompt on up to three text models side by side, with each answer, its
 * tokens, time and cost, and what a month of such calls would cost. Each run is metered as the "AI playground" part.
 */

const MAX_MODELS = 3;
const EFFORTS = [
  ["", "The model's default"],
  ["minimal", "Minimal"],
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
];
const TEMPERATURES = [["", "The model's default"], ...["0", "0.2", "0.4", "0.6", "0.8", "1"].map((v) => [v, v])];
const KIND = { reasoning: "Reasoning", standard: "Standard" };

function CopyButton({ text }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return undefined;
    const timer = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <button
      type="button"
      className="btn-small"
      onClick={() =>
        navigator.clipboard?.writeText(text).then(
          () => setDone(true),
          () => setDone(false),
        )
      }
      disabled={!text}
    >
      {done ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />} {done ? "Copied" : "Copy the answer"}
    </button>
  );
}

function Result({ r, model, currency, calls, fastest, cheapest }) {
  const label = r.label || model?.label || r.ref;
  return (
    <article className={`aic-pg-result${r.ok ? "" : " is-bad"}`} aria-labelledby={`aic-pg-${r.ref}`}>
      <header>
        <div>
          <h4 id={`aic-pg-${r.ref}`}>{label}</h4>
          <small className="aic-mono">{r.model || model?.deployment || r.ref}</small>
        </div>
        <div className="aic-chips">
          {fastest && (
            <Chip tone="info" icon={Rabbit}>
              Fastest
            </Chip>
          )}
          {cheapest && (
            <Chip tone="ok" icon={Trophy}>
              Lowest cost
            </Chip>
          )}
          {!r.ok && <Chip tone="bad">No answer</Chip>}
        </div>
      </header>
      <div className="aic-pg-answer" tabIndex={0} aria-label={`${label}'s answer`}>
        {r.ok ? <Prose text={r.text || "(an empty answer)"} /> : <p className="aic-pg-error">{r.error || "The model did not answer."}</p>}
      </div>
      {r.ok && (
        <>
          <Facts
            className="is-figures"
            items={[
              ["Tokens in", tokens(r.input)],
              ["Tokens out", tokens(r.output)],
              ["Reasoning", r.reasoning ? tokens(r.reasoning) : "—"],
              ["Time", duration(r.ms)],
              ["Cost of this call", r.priced === false ? "No price for this model" : moneyFine(r.cost, currency)],
              ["How it ended", r.finish === "length" ? "Cut short at the output limit" : r.finish ? "Finished" : null],
            ]}
          />
          <p className="aic-pg-month">
            <span>A month at {count(calls)} calls</span>
            <b>{r.priced === false ? "—" : money((Number(r.cost) || 0) * calls, currency)}</b>
          </p>
          <footer>
            <CopyButton text={r.text} />
          </footer>
        </>
      )}
    </article>
  );
}

export default function Playground({ go }) {
  const meta = useAiQuery(() => aiApi.workloads(), []);
  const models = (meta.data?.models ?? []).filter((m) => m.purpose === "text" && m.enabled);
  const [chosen, setChosen] = useState(null);
  const [prompt, setPrompt] = useState("");
  const [system, setSystem] = useState("");
  const [maxTokens, setMaxTokens] = useState(1000);
  const [effort, setEffort] = useState("");
  const [temperature, setTemperature] = useState("");
  const [callsText, setCallsText] = useState("1000");
  const calls = Math.max(1, Math.min(100_000_000, Math.round(Number(callsText) || 1)));
  const [run, setRun] = useState({ busy: false, results: null, error: null, refs: [], currency: null });
  const picked = chosen ?? (models.some((m) => m.id === "default") ? ["default"] : models.slice(0, 1).map((m) => m.id));
  const byId = new Map(models.map((m) => [m.id, m]));
  const currency = run.currency ?? meta.data?.currency;

  const toggle = (id) => setChosen(picked.includes(id) ? picked.filter((x) => x !== id) : picked.length < MAX_MODELS ? [...picked, id] : picked);

  async function start(event) {
    event?.preventDefault();
    if (!prompt.trim() || !picked.length || run.busy) return;
    const refs = [...picked];
    setRun({ busy: true, results: null, error: null, refs, currency: run.currency });
    try {
      const body = { prompt: prompt.trim(), models: refs, maxTokens: Number(maxTokens) || undefined };
      if (system.trim()) body.system = system.trim();
      if (effort) body.reasoningEffort = effort;
      if (temperature !== "") body.temperature = Number(temperature);
      const answer = await aiApi.playground(body);
      setRun({ busy: false, results: answer.results ?? [], error: null, refs, currency: answer.currency ?? run.currency });
    } catch (e) {
      setRun({ busy: false, results: null, error: e.message, refs, currency: run.currency });
    }
  }

  const ok = (run.results ?? []).filter((r) => r.ok);
  const fastest = ok.length > 1 ? ok.reduce((a, b) => ((b.ms ?? Infinity) < (a.ms ?? Infinity) ? b : a)).ref : null;
  const priced = ok.filter((r) => r.priced !== false);
  const cheapest = priced.length > 1 ? priced.reduce((a, b) => ((b.cost ?? Infinity) < (a.cost ?? Infinity) ? b : a)).ref : null;

  if (!meta.data && meta.error) return <ErrorState error={meta.error} onRetry={meta.reload} title="The models could not be read" />;
  return (
    <div className="aic-pg" data-raw>
      <Card title="Try a prompt" icon={FlaskConical} sub="The same prompt on up to three models: their answers, times and costs side by side" className="aic-pg-form">
        {!meta.data ? (
          <Skeleton blocks={1} />
        ) : (
          <form onSubmit={start} className="aic-pg-grid">
            <fieldset className="aic-pg-models">
              <legend>
                Models <small>{picked.length} of {MAX_MODELS} at most</small>
              </legend>
              {models.length ? (
                <div className="aic-pg-picks">
                  {models.map((m) => {
                    const on = picked.includes(m.id);
                    return (
                      <button key={m.id} type="button" className="aic-pg-pick" aria-pressed={on} disabled={!on && picked.length >= MAX_MODELS} onClick={() => toggle(m.id)} title={!on && picked.length >= MAX_MODELS ? "Up to three models at a time" : m.host || undefined}>
                        <span className="aic-pg-check" aria-hidden="true">
                          {on && <Check size={12} />}
                        </span>
                        <span>
                          <strong>{m.label}</strong>
                          <small className="aic-mono">{m.deployment}</small>
                        </span>
                        {KIND[m.kind] && <Chip tone={m.kind === "reasoning" ? "ai" : "muted"}>{KIND[m.kind]}</Chip>}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <Empty title="No text model is on">
                  Add or switch on a model in{" "}
                  <button type="button" className="aic-link" onClick={() => go("models")}>
                    Models
                  </button>
                  .
                </Empty>
              )}
            </fieldset>
            <label className="aic-field is-wide">
              <span>Prompt</span>
              <textarea value={prompt} rows={5} maxLength={20000} required placeholder="What should the models answer? Ctrl+Enter runs it." onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && start(e)} />
            </label>
            <label className="aic-field is-wide">
              <span>
                Instructions <small>(optional: the system message)</small>
              </span>
              <textarea value={system} rows={2} maxLength={8000} placeholder="e.g. You answer in three short bullet points, in British English." onChange={(e) => setSystem(e.target.value)} />
            </label>
            <div className="aic-pg-options">
              <label className="aic-field">
                <span>Output token limit</span>
                <input type="number" min={16} max={32000} step={1} value={maxTokens} onChange={(e) => setMaxTokens(e.target.value)} />
              </label>
              <label className="aic-field">
                <span>Reasoning effort</span>
                <select value={effort} onChange={(e) => setEffort(e.target.value)}>
                  {EFFORTS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="aic-field">
                <span>Temperature</span>
                <select value={temperature} onChange={(e) => setTemperature(e.target.value)}>
                  {TEMPERATURES.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <button type="submit" className="btn-primary aic-pg-run" disabled={run.busy || !prompt.trim() || !picked.length}>
                {run.busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />} {run.busy ? "Running…" : picked.length > 1 ? `Run on ${picked.length} models` : "Run"}
              </button>
            </div>
            <p className="aic-pg-hint">Reasoning models take an effort and no temperature, standard models the opposite: what a model doesn't take is left out. Each run is metered as the “AI playground” part of the app.</p>
          </form>
        )}
      </Card>

      {run.error && (
        <Guide tone="bad" title="The prompt could not be run">
          {run.error}
        </Guide>
      )}

      {(run.busy || run.results) && (
        <section className="aic-pg-out" aria-label="The answers" aria-busy={run.busy}>
          <div className="aic-pg-out-head">
            <h3>{run.busy ? "Waiting for the answers…" : "The answers"}</h3>
            <label className="aic-pg-calls">
              <span>A month at</span>
              <input type="number" min={1} max={100000000} step={100} value={callsText} onChange={(e) => setCallsText(e.target.value)} aria-label="Calls a month, for the projection" />
              <span>calls</span>
            </label>
          </div>
          <div className="aic-pg-results">
            {run.busy
              ? run.refs.map((ref) => (
                  <article key={ref} className="aic-pg-result is-waiting">
                    <header>
                      <div>
                        <h4>{byId.get(ref)?.label ?? ref}</h4>
                        <small className="aic-mono">{byId.get(ref)?.deployment}</small>
                      </div>
                      <LoaderCircle size={15} className="spin" aria-hidden="true" />
                    </header>
                    <Skeleton blocks={1} />
                  </article>
                ))
              : run.results.map((r) => <Result key={r.ref} r={r} model={byId.get(r.ref)} currency={currency} calls={calls} fastest={fastest === r.ref} cheapest={cheapest === r.ref} />)}
          </div>
        </section>
      )}
    </div>
  );
}
