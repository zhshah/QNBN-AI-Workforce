import { Activity, ArrowRight, AudioLines, Ban, BrainCircuit, ChartColumnBig, CircleCheck, CirclePause, Coins, HeartPulse, Layers, Lightbulb, ReceiptText, Sparkles, Timer, TriangleAlert, Wallet } from "lucide-react";
import { aiApi, count, money, pct, tokens, when } from "./aiApi.js";
import { Card, Chip, Columns, Empty, ErrorState, Guide, HBars, HealthChip, HEALTH, Kpi, LiveDot, Meter, REASONS, Ring, Skeleton, Sparkline, TAB_LABELS, TipLines, compact, duration, groupColor, inCurrency, keyLabel, keyLong, minutes, moneyFine, qarToUsd, sentence, useAiQuery } from "./kit.jsx";

/**
 * Admin › AI control center › Overview: the month's spend against the budget and its forecast, today's tokens, calls,
 * response times and Voice Live, the value the AI workforce created against what it cost, the last 7 days, the parts
 * that spend most, what needs a look, the AI services' health and each model's rate-limit headroom. Follows the meter.
 */

const BUDGET = {
  none: ["muted", "No budget"],
  ok: ["accent", "On track"],
  warning: ["warn", "Close to the budget"],
  reached: ["bad", "Budget spent"],
};
const CHIP_TONE = { accent: "ok", warn: "warn", bad: "bad", muted: "muted" };
const AT_LIMIT = {
  alert: "Everything carries on: the alerts went out.",
  economy: "The parts that aren't essential now use the economy model.",
  pause: "The parts that aren't essential wait until next month.",
};
const KIND = { reasoning: "Reasoning", standard: "Standard", embeddings: "Embeddings" };
const NOTE = { "no-price": ["No price", ReceiptText, "prices"], unsupported: ["Parameter left out", BrainCircuit, "models"], "missing-model": ["Missing model", TriangleAlert, "workloads"] };
// Reasons every part waits for together: one line for all of them.
const SHARED = new Set(["paused", "budget", "daily-total"]);
// The server's messages end with where to change it: the buttons here say it.
const plain = (text) =>
  String(text ?? "")
    .replace(/\s*\(Admin › [^)]*\)\s*$/, "")
    .replace(/\s*\((Prices|Models|Workloads|Budget|Governance|Voice)\)\s*$/, "");

function endOfMonth(month) {
  const [y, m] = String(month ?? "").split("-").map(Number);
  if (!y || !m) return "the end of the month";
  return new Date(Date.UTC(y, m, 0, 12)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** The month's spend against its budget: the ring, the forecast, today, and the value created when it is known. */
function Spend({ data, go }) {
  const { budget: b = {}, month = {}, today = {}, currency, value } = data;
  const has = b.monthlyUsd > 0;
  const over = has && b.forecastUsd > b.monthlyUsd;
  const [tone, word] = BUDGET[b.state] ?? BUDGET.none;
  const spent = b.spentUsd ?? month.cost ?? 0;
  const multiple = Number(value?.multiple) || 0;
  return (
    <section className={`aic-hero is-${tone}`} aria-labelledby="aic-ov-spend">
      <div className={`aic-hero-in${multiple > 0 ? " has-value" : ""}`}>
        <Ring value={has ? spent / b.monthlyUsd : 0} ghost={has ? b.forecastUsd / b.monthlyUsd : null} tone={tone} size={128} stroke={11} label={has ? `${pct(b.pct)} of the monthly budget used` : "No monthly budget set"}>
          <strong>{has ? pct(b.pct) : "—"}</strong>
          <small>{has ? "of budget" : "no budget"}</small>
        </Ring>
        <div className="aic-hero-main">
          <div className="aic-hero-top">
            <h3 id="aic-ov-spend">AI spend this month</h3>
            <Chip tone={CHIP_TONE[tone]}>{b.state === "warning" && over && b.pct < 100 ? "Forecast over budget" : word}</Chip>
          </div>
          <strong className="aic-hero-value">{money(spent, currency)}</strong>
          <p className="aic-hero-line">
            {has ? (
              <>
                of {money(b.monthlyUsd, currency)} · forecast <b className={over ? "is-over" : undefined}>{money(b.forecastUsd, currency)}</b> by {endOfMonth(b.month)}
              </>
            ) : (
              <>
                Forecast {money(b.forecastUsd ?? 0, currency)} by {endOfMonth(b.month)} ·{" "}
                <button type="button" className="aic-link" onClick={() => go("budget")}>
                  Set a monthly budget
                </button>
              </>
            )}
          </p>
          {has && <Meter value={spent} max={b.monthlyUsd} ghost={b.forecastUsd} tone={tone} markers={(b.thresholds ?? []).filter((t) => t < 100).map((t) => ({ at: t / 100, label: `Alert at ${t}%` }))} label="Spend against the monthly budget" />}
          <dl className="aic-hero-facts">
            <div>
              <dt>Today</dt>
              <dd>{money(today.cost, currency)}</dd>
            </div>
            <div>
              <dt>Tokens this month</dt>
              <dd>{tokens(month.tokens)}</dd>
            </div>
            <div>
              <dt>AI calls this month</dt>
              <dd>{count(month.calls)}</dd>
            </div>
          </dl>
          {b.state === "reached" && <p className="aic-hero-note">{AT_LIMIT[b.atLimit] ?? AT_LIMIT.alert}</p>}
        </div>
        {multiple > 0 && (
          <div className="aic-hero-side" role="group" aria-label="Value created against AI spend" title={value.basis || undefined}>
            <span className="aic-hero-side-label">
              <Sparkles size={14} aria-hidden="true" /> Value for its cost
            </span>
            <strong>
              {multiple.toLocaleString("en-US", { maximumFractionDigits: multiple >= 100 ? 0 : 1 })}
              <span>×</span>
            </strong>
            <p>
              {money(qarToUsd(value.monthQar, currency), currency)} of value created this month{value.missions > 0 ? ` by ${count(value.missions)} ${value.missions === 1 ? "mission" : "missions"}` : ""}, for {money(qarToUsd(value.aiCostQar, currency), currency)} of AI.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function Today({ data, go }) {
  const { today: t = {}, last7 = [], voice: v = {}, currency } = data;
  const cached = t.input > 0 ? (t.cached / t.input) * 100 : null;
  const flags = [
    ["error", t.errors, "bad", "errors"],
    ["throttled", t.throttled, "warn", "throttled"],
    ["blocked", t.blocked, "muted", "refused"],
    ["filtered", t.filtered, "warn", "filtered"],
  ].filter(([, n]) => n > 0);
  return (
    <div className="aic-kpis aic-ov-kpis">
      <Kpi icon={Coins} label="Tokens today" value={tokens(t.tokens)} sub={`${tokens(t.input)} in · ${tokens(t.output)} out${t.audioIn || t.audioOut ? ` · ${tokens((t.audioIn ?? 0) + (t.audioOut ?? 0))} audio` : ""}`} spark={<Sparkline values={last7.map((d) => d.tokens)} label="Tokens a day, the last 7 days" />}>
        {cached != null && <span className="aic-kpi-foot">{pct(cached)} of the input from the cache</span>}
      </Kpi>
      <Kpi icon={Activity} label="AI calls today" value={count(t.calls)} spark={<Sparkline values={last7.map((d) => d.calls)} label="AI calls a day, the last 7 days" />}>
        <div className="aic-chips">
          {flags.length ? (
            flags.map(([status, n, tone, word]) => (
              <button key={status} type="button" className={`aic-chip is-${tone} is-button`} onClick={() => go("calls", { status })} title={`The latest calls that ended ${word}`}>
                {count(n)} {word}
              </button>
            ))
          ) : (
            <Chip tone="ok" icon={CircleCheck}>
              No errors
            </Chip>
          )}
          {t.truncated > 0 && <Chip tone="muted">{count(t.truncated)} cut short</Chip>}
        </div>
      </Kpi>
      <Kpi icon={Timer} label="Response time today" value={duration(t.p50)} sub={`median · p95 ${duration(t.p95)}`}>
        <span className="aic-kpi-foot">Average {duration(t.avgMs)}</span>
      </Kpi>
      <Kpi icon={AudioLines} label="Voice Live today" value={minutes(v.minutesToday)} sub={`${count(v.sessionsToday)} ${v.sessionsToday === 1 ? "session" : "sessions"} · ${money(v.costToday, currency)}`}>
        <div className="aic-chips">
          {v.open > 0 ? (
            <Chip tone="live">
              <LiveDot /> {count(v.open)} open now
            </Chip>
          ) : (
            <Chip tone="muted">None open now</Chip>
          )}
        </div>
      </Kpi>
    </div>
  );
}

function LastWeek({ data }) {
  const { last7 = [], currency } = data;
  const total = last7.reduce((s, d) => s + (d.cost || 0), 0);
  const calls = last7.reduce((s, d) => s + (d.calls || 0), 0);
  return (
    <Card title="Spend, the last 7 days" icon={ChartColumnBig} sub={`${money(total, currency)} · ${count(calls)} AI calls`} className="aic-ov-week">
      {total > 0 ? (
        <Columns
          rows={last7.map((d, i) => ({ ...d, key: d.day, total: inCurrency(d.cost, currency), partial: i === last7.length - 1 }))}
          height={212}
          fill
          xLabel={(r, i, n) => (i === n - 1 ? "Today" : keyLabel(r.key))}
          label={`AI spend a day over the last 7 days, ${money(total, currency)} in all`}
          tooltip={(r) => (
            <TipLines
              title={r.partial ? `Today so far · ${keyLabel(r.key)}` : keyLong(r.key)}
              lines={[
                ["Cost", moneyFine(r.cost, currency)],
                ["Tokens", tokens(r.tokens)],
                ["AI calls", count(r.calls)],
              ]}
            />
          )}
        />
      ) : (
        <Empty icon={ChartColumnBig} title="No AI spend in the last 7 days">
          The days fill in as the platform uses AI.
        </Empty>
      )}
    </Card>
  );
}

function TopParts({ data, go }) {
  const { top = [], currency } = data;
  return (
    <Card
      title="Top parts of the app this month"
      icon={Layers}
      sub="By cost: open one to set its model, limits and caps"
      className="aic-ov-parts"
      actions={
        <button type="button" className="aic-link" onClick={() => go("usage", { period: "month", by: "workload" })}>
          Every part <ArrowRight size={13} aria-hidden="true" />
        </button>
      }
    >
      {top.length ? (
        <HBars
          label="The parts of the app that spent most this month"
          rows={top.map((w) => ({ key: w.workload, label: w.label, value: w.cost, text: moneyFine(w.cost, currency), note: `${pct((w.share ?? 0) * 100, 1)} of the month · ${tokens(w.tokens)} tokens · ${count(w.calls)} calls`, color: groupColor(w.group), title: `Open “${w.label}” in Workloads` }))}
          onPick={(r) => go("workloads", { workload: r.key })}
        />
      ) : (
        <Empty icon={Layers} title="No AI spend this month yet">
          Each part of the app appears here with what it spends.
        </Empty>
      )}
    </Card>
  );
}

/** What an administrator should look at: the budget, the parts that wait and why, the models' notes, the advisor. */
function NeedsLook({ data, go }) {
  const { budget: b = {}, blocked = [], notes = [], recommendations = 0, currency } = data;
  const items = [];
  if (b.state === "reached") items.push({ key: "budget", tone: "bad", icon: Wallet, title: "This month's budget is spent", text: AT_LIMIT[b.atLimit] ?? AT_LIMIT.alert, tab: "budget" });
  else if (b.state === "warning") items.push({ key: "budget", tone: "warn", icon: Wallet, title: b.forecastUsd > b.monthlyUsd ? "The month's forecast is over the budget" : "Close to the month's budget", text: `${money(b.spentUsd, currency)} spent of ${money(b.monthlyUsd, currency)}; forecast ${money(b.forecastUsd, currency)}.`, tab: "budget" });
  const shared = new Map();
  for (const x of blocked) {
    if (SHARED.has(x.reason)) {
      if (!shared.has(x.reason)) shared.set(x.reason, { message: x.message, labels: [] });
      shared.get(x.reason).labels.push(x.label);
    } else {
      items.push({ key: `blocked-${x.workload}`, tone: x.reason === "off" ? "muted" : "warn", icon: Ban, title: `${x.label}: ${REASONS[x.reason] ?? x.reason}`, text: plain(x.message), tab: "workloads", focus: { workload: x.workload } });
    }
  }
  for (const [reason, { message, labels }] of shared) {
    const named = labels.slice(0, 4).join(", ") + (labels.length > 4 ? ` and ${labels.length - 4} more` : "");
    items.push({ key: `shared-${reason}`, tone: "warn", icon: reason === "paused" ? CirclePause : Ban, title: `${labels.length} ${labels.length === 1 ? "part waits" : "parts wait"}: ${REASONS[reason] ?? reason}`, text: `${sentence(plain(message))} Waiting: ${named}.`, tab: reason === "paused" ? "governance" : "budget" });
  }
  notes.forEach((n, i) => {
    const [title, icon, tab] = NOTE[n.kind] ?? ["Note", TriangleAlert, "models"];
    items.push({ key: `note-${i}`, tone: "warn", icon, title, text: plain(n.text), tab, focus: n.workload ? { workload: n.workload } : n.model ? { model: n.model } : null });
  });
  if (recommendations > 0) items.push({ key: "advisor", tone: "info", icon: Lightbulb, title: `${count(recommendations)} ${recommendations === 1 ? "recommendation" : "recommendations"} from the advisor`, text: "Savings and risks found in the figures.", tab: "advisor" });
  return (
    <Card title="Needs a look" icon={TriangleAlert} sub={items.length ? `${items.length} ${items.length === 1 ? "item" : "items"}` : "Nothing waiting"} className="aic-ov-needs">
      {items.length ? (
        <ul className="aic-needs">
          {items.map((x) => (
            <li key={x.key} className={`is-${x.tone}`}>
              <span className="aic-needs-icon">
                <x.icon size={15} aria-hidden="true" />
              </span>
              <div>
                <strong>{x.title}</strong>
                <p>{x.text}</p>
              </div>
              <button type="button" className="btn-small" onClick={() => go(x.tab, x.focus ?? null)} aria-label={`${x.title}: open ${TAB_LABELS[x.tab]}`}>
                {TAB_LABELS[x.tab]} <ArrowRight size={13} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon={CircleCheck} title="All clear">
          Every part may use AI and every model has a price{b.state === "ok" ? "; the budget is on track" : ""}.
        </Empty>
      )}
    </Card>
  );
}

function Health({ data, go }) {
  const { health = [] } = data;
  const bad = health.filter((s) => ["degraded", "down"].includes(s.state)).length;
  return (
    <Card
      title="AI services"
      icon={HeartPulse}
      sub={health.length ? (bad ? `${bad} of ${health.length} need attention` : "As Monitoring & alerts last checked them") : undefined}
      className="aic-ov-health"
      actions={
        <button type="button" className="aic-link" onClick={() => go("models")}>
          Models <ArrowRight size={13} aria-hidden="true" />
        </button>
      }
    >
      {health.length ? (
        <ul className="aic-health">
          {health.map((s) => (
            <li key={s.id} className={`is-${(HEALTH[s.state] ?? HEALTH.unknown)[0]}`}>
              <div className="aic-health-head">
                <i aria-hidden="true" />
                <strong>{s.label}</strong>
              </div>
              {s.detail && <p title={s.detail}>{s.detail}</p>}
              <div className="aic-health-foot">
                <HealthChip state={s.state} />
                <small>{[s.latencyMs != null ? duration(s.latencyMs) : null, s.since && s.state !== "unknown" ? `since ${when(s.since)}` : null].filter(Boolean).join(" · ")}</small>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon={HeartPulse} title="Not checked yet">
          Monitoring & alerts checks the AI services a minute after the app starts.
        </Empty>
      )}
    </Card>
  );
}

function Headroom({ h }) {
  if (!h) return <span className="aic-muted">Not seen yet</span>;
  const rows = [
    ["tokens", h.tokens, h.limitTokens],
    ["requests", h.requests, h.limitRequests],
  ].filter(([, left]) => left != null);
  if (!rows.length) return <span className="aic-muted">Not reported</span>;
  return (
    <div className="aic-headroom">
      {rows.map(([what, left, limit]) => {
        const share = limit > 0 ? left / limit : null;
        const tone = share == null ? "accent" : share < 0.1 ? "bad" : share < 0.3 ? "warn" : "ok";
        return (
          <div key={what}>
            <span>
              <b>{compact(left)}</b>
              {limit > 0 ? ` of ${compact(limit)}` : ""} {what} left
            </span>
            {limit > 0 && <Meter value={left} max={limit} tone={tone} label={`${what} left of the deployment's limit`} />}
          </div>
        );
      })}
    </div>
  );
}

function Models({ data }) {
  const { models = [] } = data;
  return (
    <Card title="Models" icon={BrainCircuit} sub="The rate-limit headroom each deployment's last answer reported, and the parameters it doesn't take" className="aic-ov-models">
      {models.length ? (
        <div className="aic-table-wrap">
          <table className="aic-table">
            <caption className="aic-sr">The models and their rate-limit headroom</caption>
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Deployment</th>
                <th scope="col">Kind</th>
                <th scope="col">Rate-limit headroom</th>
                <th scope="col">Last seen</th>
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.id} className={m.enabled ? undefined : "is-off"}>
                  <td>
                    <strong>{m.label}</strong>
                    <small>
                      {m.id}
                      {m.builtIn ? " · built in" : ""}
                    </small>
                  </td>
                  <td>
                    <span className="aic-mono">{m.deployment || "—"}</span>
                    {m.host && (
                      <small className="aic-ellipsis" title={m.host}>
                        {m.host}
                      </small>
                    )}
                  </td>
                  <td>{m.enabled ? <Chip tone={m.kind === "reasoning" ? "ai" : "muted"}>{KIND[m.kind] ?? m.kind}</Chip> : <Chip tone="muted">Off</Chip>}</td>
                  <td>{m.purpose === "embeddings" && !m.headroom ? <span className="aic-muted">—</span> : <Headroom h={m.headroom} />}</td>
                  <td className="aic-nowrap">{m.headroom?.at ? when(m.headroom.at) : "—"}</td>
                  <td>
                    {m.unsupported?.length ? (
                      <div className="aic-chips">
                        {m.unsupported.map((p) => (
                          <Chip key={p} tone="warn" title="Azure refused it: it is left out of this deployment's requests">
                            No {p}
                          </Chip>
                        ))}
                      </div>
                    ) : (
                      <span className="aic-muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty icon={BrainCircuit} title="No models yet">
          The default text model and the embeddings model appear here once they are set.
        </Empty>
      )}
    </Card>
  );
}

export default function Overview({ go }) {
  const { data, error, reload } = useAiQuery(() => aiApi.overview(), [], { live: true, pollMs: 60_000 });
  if (!data) return error ? <ErrorState error={error} onRetry={reload} title="The AI figures could not be read" /> : <Skeleton kpis={4} blocks={2} />;
  const controls = data.controls ?? {};
  const fresh = !(data.month?.calls > 0) && !(data.today?.calls > 0);
  return (
    <div className="aic-ov" data-raw>
      {error && (
        <Guide tone="warn" title="The figures could not be read again">
          {sentence(error.message)} The last figures read stay on the screen.
        </Guide>
      )}
      {controls.pauseAll && (
        <Guide
          tone="warn"
          icon={CirclePause}
          title="AI is paused for every part that isn't essential"
          action={
            <button type="button" className="btn-secondary" onClick={() => go("governance")}>
              Governance <ArrowRight size={14} aria-hidden="true" />
            </button>
          }
        >
          {controls.pauseNote ? `Why: “${controls.pauseNote}”. ` : ""}The essential parts carry on; the others wait until AI is resumed.
        </Guide>
      )}
      {fresh && (
        <Guide tone="info" title="No AI usage yet">
          The figures appear here as soon as the platform uses AI: each call is metered by the part of the app that made it, with its tokens, cost and time.
        </Guide>
      )}
      <div className="aic-ov-top">
        <Spend data={data} go={go} />
        <Today data={data} go={go} />
      </div>
      <div className="aic-ov-row">
        <LastWeek data={data} />
        <TopParts data={data} go={go} />
      </div>
      <div className="aic-ov-row is-flip">
        <NeedsLook data={data} go={go} />
        <Health data={data} go={go} />
      </div>
      <Models data={data} />
    </div>
  );
}
