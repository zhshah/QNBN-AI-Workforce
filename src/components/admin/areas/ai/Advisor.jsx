import { useEffect, useState } from "react";
import { ArrowRight, CircleCheck, Lightbulb, LoaderCircle, MessageCircleQuestion, PiggyBank, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import { aiApi, count, money, tokens } from "./aiApi.js";
import { Card, Chip, Empty, ErrorState, Guide, Prose, Skeleton, TAB_LABELS, moneyFine, useAiQuery } from "./kit.jsx";

/**
 * Admin › AI control center › Advisor: what the figures say could be better (savings, risks, ideas), each with the tab
 * where it is changed, and a conversation with the AI advisor about the usage figures (never prompts, answers or names).
 */

const SEVERITY = {
  risk: { tone: "bad", icon: ShieldAlert, word: "Risk" },
  saving: { tone: "ok", icon: PiggyBank, word: "Saving" },
  info: { tone: "info", icon: Lightbulb, word: "Idea" },
};
const ORDER = { risk: 0, saving: 1, info: 2 };
const STARTERS = ["Where could we save the most this month?", "Which parts could use a smaller model without losing quality?", "Are we close to any rate limit or daily cap?", "How will the spend grow if the usage doubles?"];

function Recommendation({ r, currency, go }) {
  const s = SEVERITY[r.severity] ?? SEVERITY.info;
  return (
    <article className={`aic-rec is-${s.tone}`} aria-labelledby={`aic-rec-${r.id}`}>
      <header>
        <span className="aic-rec-icon">
          <s.icon size={16} aria-hidden="true" />
        </span>
        <Chip tone={s.tone}>{s.word}</Chip>
        {r.savingUsdMonth > 0 && (
          <span className="aic-rec-saving">
            about <b>{money(r.savingUsdMonth, currency)}</b> a month
          </span>
        )}
      </header>
      <h4 id={`aic-rec-${r.id}`}>{r.title}</h4>
      {r.detail && <p>{r.detail}</p>}
      {r.tab && TAB_LABELS[r.tab] && (
        <footer>
          <button type="button" className="btn-small" onClick={() => go(r.tab, r.workload ? { workload: r.workload } : null)}>
            {TAB_LABELS[r.tab]} <ArrowRight size={13} aria-hidden="true" />
          </button>
        </footer>
      )}
    </article>
  );
}

function Brainstorm({ currency, go }) {
  const [question, setQuestion] = useState("");
  // problem: { kind: "off" (Governance does not let it read the figures), "waits" (the AI advisor part may not use AI now) or "error", message }
  const [state, setState] = useState({ busy: false, answer: null, problem: null, asked: "" });
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    if (!state.busy) return undefined;
    const started = Date.now();
    setWaited(0);
    const timer = setInterval(() => setWaited(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [state.busy]);
  async function ask(event) {
    event?.preventDefault();
    if (state.busy) return;
    const asked = question.trim();
    setState({ busy: true, answer: null, problem: null, asked });
    try {
      setState({ busy: false, answer: await aiApi.brainstorm(asked), problem: null, asked });
    } catch (e) {
      setState({ busy: false, answer: null, problem: { kind: e.status === 403 ? "off" : e.status === 503 ? "waits" : "error", message: e.message }, asked });
    }
  }
  const a = state.answer;
  const p = state.problem;
  const empty = a && !String(a.text ?? "").trim();
  return (
    <Card title="Brainstorm with the AI" icon={Sparkles} sub="The AI advisor reads the usage figures only: no prompts, answers or names of people" className="aic-adv-ask">
      <form className="aic-ask" onSubmit={ask}>
        <label className="aic-field is-wide">
          <span>Your question (optional)</span>
          <textarea
            value={question}
            maxLength={600}
            rows={3}
            placeholder="Leave it empty for the advisor's own ideas, or ask about the spend, the models or the limits"
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && ask(e)}
            disabled={state.busy}
          />
        </label>
        <div className="aic-ask-row">
          <div className="aic-starters" role="group" aria-label="Questions to start with">
            {STARTERS.map((q) => (
              <button key={q} type="button" className="aic-starter" onClick={() => setQuestion(q)} disabled={state.busy}>
                {q}
              </button>
            ))}
          </div>
          <button type="submit" className="btn-primary" disabled={state.busy}>
            {state.busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <MessageCircleQuestion size={15} aria-hidden="true" />} {state.busy ? "Thinking…" : "Ask"}
          </button>
        </div>
      </form>
      <div aria-live="polite">
        {state.busy && (
          <div className="aic-thinking">
            <span className="aic-thinking-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            The advisor is reading the figures…
            {waited >= 3 && <small>{waited} s</small>}
          </div>
        )}
        {p?.kind === "off" && (
          <Guide
            tone="warn"
            icon={ShieldCheck}
            title="The AI advisor may not read the figures"
            action={
              <button type="button" className="btn-secondary" onClick={() => go("governance")}>
                Governance <ArrowRight size={14} aria-hidden="true" />
              </button>
            }
          >
            {p.message}
          </Guide>
        )}
        {p?.kind === "waits" && (
          <Guide
            tone="warn"
            icon={ShieldCheck}
            title="The AI advisor waits"
            action={
              <button type="button" className="btn-secondary" onClick={() => go("workloads", { workload: "advisor" })}>
                Workloads <ArrowRight size={14} aria-hidden="true" />
              </button>
            }
          >
            {p.message}
          </Guide>
        )}
        {p?.kind === "error" && (
          <Guide tone="bad" title="The advisor could not answer">
            {p.message}
          </Guide>
        )}
        {a && empty && (
          <Guide tone="warn" title="The advisor's answer came back empty">
            It spent its {tokens(a.output)} output tokens thinking and wrote nothing down ({moneyFine(a.cost, currency)}). Ask a narrower question, or ask again.
          </Guide>
        )}
        {a && !empty && (
          <div className="aic-answer">
            {state.asked && <p className="aic-answer-q">“{state.asked}”</p>}
            <Prose text={a.text} />
            <p className="aic-answer-meta">
              {tokens((a.input ?? 0) + (a.output ?? 0))} tokens ({tokens(a.input)} in, {tokens(a.output)} out) · {moneyFine(a.cost, currency)} · metered as the “AI advisor” part
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}

const FIRST = 6;
const PLURAL = { risk: ["risk", "risks"], saving: ["saving", "savings"], info: ["idea", "ideas"] };

export default function Advisor({ go }) {
  const { data, error, reload } = useAiQuery(() => aiApi.advisor(), [], { live: true });
  const [only, setOnly] = useState(null);
  const [all, setAll] = useState(false);
  const currency = data?.currency;
  const recs = [...(data?.recommendations ?? [])].sort((a, b) => (ORDER[a.severity] ?? 3) - (ORDER[b.severity] ?? 3));
  const saving = recs.reduce((s, r) => s + (Number(r.savingUsdMonth) || 0), 0);
  const by = (sev) => recs.filter((r) => (SEVERITY[r.severity] ? r.severity : "info") === sev).length;
  const chosen = only ? recs.filter((r) => (SEVERITY[r.severity] ? r.severity : "info") === only) : recs;
  const shown = all || only ? chosen : chosen.slice(0, FIRST);
  return (
    <div className="aic-adv" data-raw>
      {!data ? (
        error ? (
          <ErrorState error={error} onRetry={reload} title="The recommendations could not be read" />
        ) : (
          <Skeleton blocks={1} />
        )
      ) : (
        <Card
          title="Recommendations"
          icon={Lightbulb}
          sub="Found in the figures (no AI): each one opens the tab where it is changed"
          className="aic-adv-recs"
          actions={
            recs.length > 0 && (
              <div className="aic-chips" role="group" aria-label="Show only">
                {["risk", "saving", "info"].map((sev) => {
                  const n = by(sev);
                  if (!n) return null;
                  return (
                    <button key={sev} type="button" className={`aic-chip is-${SEVERITY[sev].tone} is-button${only === sev ? " is-on" : ""}`} aria-pressed={only === sev} onClick={() => setOnly(only === sev ? null : sev)} title={only === sev ? "Show every recommendation" : `Show only the ${PLURAL[sev][1]}`}>
                      {count(n)} {PLURAL[sev][n === 1 ? 0 : 1]}
                    </button>
                  );
                })}
              </div>
            )
          }
        >
          {error && (
            <Guide tone="warn" title="The recommendations could not be read again">
              {error.message}
            </Guide>
          )}
          {saving > 0 && !only && (
            <div className="aic-adv-total">
              <PiggyBank size={18} aria-hidden="true" />
              <span>
                Up to <b>{money(saving, currency)}</b> a month could be saved with these recommendations.
              </span>
            </div>
          )}
          {recs.length ? (
            <>
              <div className="aic-recs">
                {shown.map((r) => (
                  <Recommendation key={r.id} r={r} currency={currency} go={go} />
                ))}
              </div>
              {(chosen.length > FIRST && !only) || only ? (
                <div className="aic-adv-more">
                  {only ? (
                    <button type="button" className="btn-small" onClick={() => setOnly(null)}>
                      Show every recommendation ({count(recs.length)})
                    </button>
                  ) : (
                    <button type="button" className="btn-small" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                      {all ? `Show the first ${FIRST}` : `Show all ${count(recs.length)}`}
                    </button>
                  )}
                </div>
              ) : null}
            </>
          ) : (
            <Empty icon={CircleCheck} title="Nothing to recommend">
              The figures look healthy: no part spends more than it needs, and no limit is close.
            </Empty>
          )}
        </Card>
      )}
      <Brainstorm currency={currency} go={go} />
    </div>
  );
}
