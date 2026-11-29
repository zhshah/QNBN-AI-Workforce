import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChartColumnBig, Cloud, Download, RefreshCw, Table2 } from "lucide-react";
import { aiApi, count, money, pct, tokens, when } from "./aiApi.js";
import { Card, Chip, Columns, Empty, ErrorState, Guide, HBars, Kpi, Segmented, ShareBar, Skeleton, TipLines, GROUP_LABELS, duration, groupColor, inCurrency, keyLabel, keyLong, minutes, moneyFine, moneyIn, sentence, useAiQuery } from "./kit.jsx";

/**
 * Admin › AI control center › Usage & cost: a period's tokens and money by part of the app, model, agent, person or
 * channel. The trend stacked by group of parts, the table (sortable, with its totals), the CSV, and what Azure billed
 * this month for the AI resources against the estimate here. Follows the meter.
 */

const PERIODS = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "month", label: "This month" },
  { value: "last-month", label: "Last month" },
  { value: "90d", label: "90 days" },
  { value: "12m", label: "12 months" },
];
const BYS = [
  { value: "workload", label: "Part of the app", noun: "part of the app" },
  { value: "model", label: "Model", noun: "model" },
  { value: "agent", label: "Agent", noun: "agent" },
  { value: "user", label: "Person", noun: "person" },
  { value: "via", label: "Channel", noun: "channel" },
];
const KEPT = "aic.usage";
const kept = () => {
  try {
    return JSON.parse(sessionStorage.getItem(KEPT)) ?? {};
  } catch {
    return {};
  }
};
const keep = (value) => {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify(value));
  } catch {
    // private mode: the choice is not remembered
  }
};
const valid = (value, list) => (list.some((o) => o.value === value) ? value : null);

// The table's figures, the money first: grouped under a heading; `optional` ones shown when the period has any,
// `detail` ones with "Every figure".
const COLUMNS = [
  { id: "cost", label: "Cost", money: true },
  { id: "share", label: "Share", title: "Share of the period's cost" },
  { id: "calls", label: "Calls", format: count },
  { id: "input", label: "In", group: "Tokens", format: tokens, title: "Text tokens in (prompts), the cached ones included" },
  { id: "cached", label: "Cached", group: "Tokens", format: tokens, title: "Input tokens Azure served from its cache (cheaper)" },
  { id: "output", label: "Out", group: "Tokens", format: tokens, title: "Text tokens out (answers), a reasoning model's thinking included" },
  { id: "reasoning", label: "Reasoning", group: "Tokens", format: tokens, optional: true, detail: true, title: "A reasoning model's thinking (part of Out)" },
  { id: "audioIn", label: "In", group: "Audio", format: tokens, optional: true, detail: true, title: "Voice Live: audio tokens of what people said" },
  { id: "audioOut", label: "Out", group: "Audio", format: tokens, optional: true, detail: true, title: "Voice Live: audio tokens of what the agents said" },
  { id: "minutes", label: "Minutes", group: "Audio", format: minutes, optional: true, title: "Voice Live: the sessions' minutes" },
  { id: "avgMs", label: "Avg time", group: "How they ended", format: duration, title: "The average time of an answer (Voice Live: of a conversation)" },
  { id: "errors", label: "Errors", group: "How they ended", format: count, tone: "bad" },
  { id: "throttled", label: "Throttled", group: "How they ended", format: count, tone: "warn", title: "Azure asked to wait (HTTP 429), the retries included" },
  { id: "truncated", label: "Cut short", group: "How they ended", format: count, tone: "warn", detail: true, title: "Answers stopped at the output token limit" },
  { id: "blocked", label: "Refused", group: "How they ended", format: count, optional: true, detail: true, title: "Calls refused: the part was off, paused, over its cap or the budget was spent" },
];

function shown(totals, every) {
  return COLUMNS.filter((c) => (!c.optional || (Number(totals?.[c.id]) || 0) > 0) && (every || !c.detail));
}

function Summary({ data }) {
  const { totals: t = {}, currency, period = {} } = data;
  const errors = t.calls > 0 ? ((t.errors ?? 0) / t.calls) * 100 : null;
  return (
    <div className="aic-kpis aic-us-kpis">
      <Kpi label="Cost" value={money(t.cost, currency)} sub={period.label ?? ""} />
      <Kpi label="Tokens" value={tokens(t.tokens)} sub={`${tokens(t.input)} in · ${tokens(t.output)} out`} />
      <Kpi label="AI calls" value={count(t.calls)} sub={errors != null ? `${pct(errors, errors > 0 && errors < 1 ? 1 : 0)} ended in an error` : "—"} tone={errors > 5 ? "bad" : undefined} />
      <Kpi label="Average time" value={duration(t.avgMs)} sub={`per answer, Voice Live aside${t.truncated > 0 ? ` · ${count(t.truncated)} cut short` : ""}`} title="Voice Live sessions are left out: a session's time is the whole conversation" />
      {t.minutes > 0 && <Kpi label="Voice Live" value={minutes(t.minutes)} sub={`${tokens((t.audioIn ?? 0) + (t.audioOut ?? 0))} audio tokens`} />}
    </div>
  );
}

function Trend({ data }) {
  const { series = [], currency, period = {} } = data;
  const groups = useMemo(() => {
    const sums = {};
    for (const s of series) for (const [g, v] of Object.entries(s.groups ?? {})) sums[g] = (sums[g] ?? 0) + (Number(v) || 0);
    return Object.entries(sums)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([id, total]) => ({ id, label: GROUP_LABELS[id] ?? id, color: groupColor(id), total }));
  }, [series]);
  const total = series.reduce((s, r) => s + (Number(r.cost) || 0), 0);
  const hourly = series.length > 0 && /^\d{1,2}$/.test(String(series[0].key));
  // The last day or month of a period that runs to today is still filling.
  const open = !hourly && period.id !== "last-month";
  // The hours of today come without their groups: one colour then.
  const stacked = groups.length > 0;
  const rows = series.map((r, i) => ({ ...r, key: String(r.key), total: inCurrency(r.cost, currency), parts: Object.fromEntries(Object.entries(r.groups ?? {}).map(([g, v]) => [g, inCurrency(v, currency)])), partial: open && i === series.length - 1 }));
  return (
    <Card title="Spend over time" icon={ChartColumnBig} sub={`${stacked ? "By group of parts of the app · " : ""}${period.label ?? ""}${hourly ? " by the hour" : ""} · ${currency?.code === "USD" ? "USD" : "QAR"}`} className="aic-us-trend">
      {total > 0 ? (
        <>
          <Columns
            rows={rows}
            series={stacked ? groups : null}
            height={240}
            label={`AI spend over ${period.label ?? "the period"}, ${money(total, currency)} in all${stacked ? ", by group of parts of the app" : ""}`}
            tooltip={(r) => (
              <TipLines
                title={`${keyLong(r.key)}${r.partial ? " (so far)" : ""}`}
                lines={[
                  ["Cost", moneyFine(r.cost, currency)],
                  ["Tokens", tokens(r.tokens)],
                  ["AI calls", count(r.calls)],
                  ...groups.filter((g) => Number(r.groups?.[g.id]) > 0).map((g) => [g.label, moneyFine(r.groups[g.id], currency), g.color]),
                ]}
              />
            )}
          />
          {stacked && (
            <ul className="aic-legend" aria-label="Groups of parts of the app">
              {groups.map((g) => (
                <li key={g.id}>
                  <i style={{ background: g.color }} aria-hidden="true" />
                  <span>{g.label}</span>
                  <b>{moneyFine(g.total, currency)}</b>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <Empty icon={ChartColumnBig} title="No AI spend in this period">
          Choose a longer period, or come back once the platform has used AI.
        </Empty>
      )}
    </Card>
  );
}

// Rows that are not one agent, person or channel: the calls naming none, and the usage older than the days kept.
const REST = { agent: "No agent", user: "Nobody signed in", via: "No channel recorded", model: "No model", workload: "Other" };
const isRest = (row) => row.key === "" || row.key == null || row.key === "others" || /^\(.*\)$/.test(String(row.key));

function rowName(row, by) {
  if (row.label) return row.label;
  if (row.key === "others") return "Others";
  if (row.key === "(older)") return "Older than the days kept in detail";
  return row.key || REST[by] || "—";
}

function Breakdown({ data, by, go }) {
  const { rows = [], totals = {}, currency } = data;
  const [sort, setSort] = useState({ id: "cost", dir: "desc" });
  const [every, setEvery] = useState(false);
  const columns = shown(totals, every);
  const more = shown(totals, true).length > columns.length || every;
  const noun = BYS.find((b) => b.value === by)?.noun ?? "row";
  const sorted = useMemo(() => {
    const value = (r) => (sort.id === "name" ? rowName(r, by).toLowerCase() : sort.id === "share" ? Number(r.share) || 0 : Number(r[sort.id]) || 0);
    return [...rows].sort((a, b) => {
      // The calls naming none and the older usage stay last, whatever the order.
      if (isRest(a) !== isRest(b)) return isRest(a) ? 1 : -1;
      const x = value(a);
      const y = value(b);
      const d = typeof x === "string" ? x.localeCompare(y) : x - y;
      return sort.dir === "asc" ? d : -d;
    });
  }, [rows, sort, by]);
  const toggle = (id) => setSort((s) => (s.id === id ? { id, dir: s.dir === "asc" ? "desc" : "asc" } : { id, dir: id === "name" ? "asc" : "desc" }));
  const ariaSort = (id) => (sort.id === id ? (sort.dir === "asc" ? "ascending" : "descending") : undefined);
  const head = (c, rowSpan) => (
    <th key={c.id} scope="col" rowSpan={rowSpan} className={c.id === "name" ? "is-sticky" : "is-num"} aria-sort={ariaSort(c.id)} title={c.title}>
      <button type="button" className="aic-sort" onClick={() => toggle(c.id)}>
        {c.label}
        {sort.id === c.id ? sort.dir === "asc" ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" /> : <span className="aic-sort-gap" aria-hidden="true" />}
      </button>
    </th>
  );
  // The heading's first row: single columns span both rows; grouped ones share their group's heading.
  const top = [];
  for (const c of columns) {
    if (!c.group) top.push({ single: c });
    else if (top.at(-1)?.group === c.group) top.at(-1).span += 1;
    else top.push({ group: c.group, span: 1 });
  }
  const cell = (c, r, total = false) => {
    if (c.id === "share")
      return (
        <td key={c.id} className="is-num aic-us-share">
          <span>{pct((total ? 1 : Number(r.share) || 0) * 100, 1)}</span>
          {!total && <ShareBar value={r.share} color={by === "workload" ? groupColor(r.group) : "var(--aic-c1)"} />}
        </td>
      );
    const v = Number(r[c.id]) || 0;
    const blank = (c.optional && !v) || (c.id === "avgMs" && !r.avgMs);
    return (
      <td key={c.id} className={`is-num${c.money ? " is-strong" : ""}${c.tone && v > 0 && !total ? ` is-${c.tone}` : ""}${!v ? " is-zero" : ""}`}>
        {blank ? "—" : c.money ? moneyFine(v, currency) : c.format(v)}
      </td>
    );
  };
  return (
    <Card
      title={`By ${noun}`}
      icon={Table2}
      sub={`${count(rows.length)} ${rows.length === 1 ? "row" : "rows"} · the columns sort`}
      className="aic-us-table"
      actions={
        more && (
          <button
            type="button"
            className="btn-small"
            aria-pressed={every}
            onClick={() => {
              if (every && COLUMNS.find((c) => c.id === sort.id)?.detail) setSort({ id: "cost", dir: "desc" });
              setEvery(!every);
            }}
            title="Reasoning, audio tokens, answers cut short and refusals"
          >
            {every ? "Main figures" : "Every figure"}
          </button>
        )
      }
    >
      {rows.length ? (
        <div className="aic-table-wrap">
          <table className="aic-table aic-us-grid">
            <caption className="aic-sr">AI usage by {noun}</caption>
            <thead>
              <tr>
                {head({ id: "name", label: BYS.find((b) => b.value === by)?.label ?? "Name" }, 2)}
                {top.map((t) => (t.single ? head(t.single, 2) : <th key={t.group} scope="colgroup" colSpan={t.span} className="aic-us-group">{t.group}</th>))}
              </tr>
              <tr>{columns.filter((c) => c.group).map((c) => head(c, 1))}</tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr key={r.key ?? ""} className={isRest(r) ? "is-rest" : undefined}>
                  <th scope="row" className="is-sticky">
                    {by === "workload" && !isRest(r) ? (
                      <button type="button" className="aic-us-name" onClick={() => go("workloads", { workload: r.key })} title={`Open “${rowName(r, by)}” in Workloads`}>
                        <i style={{ background: groupColor(r.group) }} aria-hidden="true" />
                        <span>
                          <strong>{rowName(r, by)}</strong>
                          {r.group && <small>{GROUP_LABELS[r.group] ?? r.group}</small>}
                        </span>
                      </button>
                    ) : (
                      <span className="aic-us-name" title={rowName(r, by)}>
                        <span>
                          <strong>{rowName(r, by)}</strong>
                          {r.label && r.key && r.key !== r.label && !isRest(r) && <small>{r.key}</small>}
                        </span>
                      </span>
                    )}
                  </th>
                  {columns.map((c) => cell(c, r))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="is-sticky">
                  Total
                </th>
                {columns.map((c) => cell(c, totals, true))}
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <Empty title={`No AI usage by ${noun} in this period`}>{by === "user" ? "People are counted when “Count usage per person” is on in Governance." : "Choose a longer period, or come back once the platform has used AI."}</Empty>
      )}
    </Card>
  );
}

/** What Azure billed this month for the AI resources (Cost Management), against the estimate from the tokens here. */
function AzureBilled({ currency }) {
  const [asked, setAsked] = useState(0);
  const bill = useAiQuery(() => aiApi.azureCost(asked > 0), [asked]);
  const estimate = useAiQuery(() => aiApi.usage("month", "model"), []);
  const b = bill.data;
  const code = b?.currency || "USD";
  const rate = Number(currency?.qarPerUsd) || 3.64;
  const billedUsd = b?.ok ? (code === "USD" ? b.total : code === "QAR" ? b.total / rate : null) : null;
  const shown = currency?.code === "USD" ? "USD" : "QAR";
  const estUsd = estimate.data?.totals?.cost ?? null;
  const gap = billedUsd != null && estUsd > 0 ? ((billedUsd - estUsd) / estUsd) * 100 : null;
  const again = (
    <button type="button" className="btn-small" onClick={() => setAsked((n) => n + 1)} disabled={bill.loading}>
      <RefreshCw size={13} className={bill.loading ? "spin" : undefined} aria-hidden="true" /> Read again
    </button>
  );
  let body;
  if (!b) {
    body = bill.error ? (
      <Guide tone="info" title="Azure's bill could not be read">
        {bill.error.message}
      </Guide>
    ) : (
      <Skeleton blocks={1} />
    );
  } else if (!b.ok) {
    body = (
      <Guide tone="info" title="Azure's bill isn't available to the app yet">
        {sentence(b.error || "Azure Cost Management did not answer")} The estimate from the tokens and the prices still works; Azure's own figure appears here once the app's identity may read it.
      </Guide>
    );
  } else {
    const resources = (b.byResource ?? []).filter((r) => r.cost > 0);
    const meters = (b.byMeter ?? []).filter((r) => r.cost > 0).slice(0, 8);
    body = (
      <>
        {b.partial && (
          <Guide tone="info" title="Part of the bill">
            {b.note ? sentence(String(b.note).replace(/^\s*·\s*/, "")) : "Azure answered for some of the AI resources only."} The figures below are what it gave.
          </Guide>
        )}
        <div className="aic-bill-figures">
          <div>
            <span>Billed by Azure</span>
            <strong>{moneyIn(b.total, code)}</strong>
            <small>
              Month to date{b.month ? ` · ${keyLong(b.month)}` : ""}
              {billedUsd != null && code !== shown ? ` · about ${money(billedUsd, currency)}` : ""}
            </small>
          </div>
          <div>
            <span>Estimated here</span>
            <strong>{estUsd != null ? money(estUsd, currency) : "—"}</strong>
            <small>From the tokens and the prices{estUsd != null && code !== shown && code === "USD" ? ` · about ${moneyIn(estUsd, "USD")}` : ""}</small>
          </div>
          <div>
            <span>Difference</span>
            <strong className={gap == null ? "" : Math.abs(gap) <= 10 ? "is-ok" : "is-warn"}>{gap == null ? "—" : `${gap > 0 ? "+" : ""}${pct(gap, 1)}`}</strong>
            <small>{gap == null ? "Shown when both are known" : Math.abs(gap) <= 10 ? "The prices match the bill" : gap > 0 ? "Other use of these resources, or prices to check" : "Check the prices against Azure's"}</small>
          </div>
        </div>
        {(resources.length > 0 || meters.length > 0) && (
          <div className="aic-bill-lists">
            {resources.length > 0 && (
              <div>
                <h4>By resource</h4>
                <HBars rows={resources.map((r) => ({ key: r.id ?? r.name, label: r.name, value: r.cost, text: moneyIn(r.cost, code), color: "var(--aic-c1)" }))} label="Billed by resource" />
              </div>
            )}
            {meters.length > 0 && (
              <div>
                <h4>By meter</h4>
                <HBars rows={meters.map((r) => ({ key: r.meter, label: r.meter, value: r.cost, text: moneyIn(r.cost, code), color: "var(--aic-c2)" }))} label="Billed by meter" />
              </div>
            )}
          </div>
        )}
        {!resources.length && !meters.length && <p className="aic-muted">Nothing billed for the AI resources this month yet.</p>}
        {b.note && !b.partial && <p className="aic-bill-note">{b.note}</p>}
      </>
    );
  }
  return (
    <Card title="What Azure billed" icon={Cloud} sub={b?.at ? `Azure Cost Management · read ${when(b.at)}` : "Azure Cost Management, month to date"} actions={again} className="aic-us-bill">
      {body}
    </Card>
  );
}

export default function Usage({ go, focus }) {
  const [period, setPeriod] = useState(() => valid(focus?.period, PERIODS) ?? valid(kept().period, PERIODS) ?? "month");
  const [by, setBy] = useState(() => valid(focus?.by, BYS) ?? valid(kept().by, BYS) ?? "workload");
  const { data, error, loading, reload } = useAiQuery(() => aiApi.usage(period, by), [period, by], { live: true });
  const choose = (next) => {
    keep({ period, by, ...next });
    if (next.period) setPeriod(next.period);
    if (next.by) setBy(next.by);
  };
  const from = data?.period?.from ? String(data.period.from).slice(0, 10) : null;
  const to = data?.period?.to ? String(data.period.to).slice(0, 10) : null;
  const range = from && to ? (from === to ? keyLabel(from) : `${keyLabel(from)} – ${keyLabel(to)}`) : null;
  // While another period or grouping is read, the figures on the screen are the last ones: they fade.
  const stale = Boolean(data) && loading && ((data.period?.id && data.period.id !== period) || (data.by && data.by !== by));
  return (
    <div className="aic-us" data-raw>
      <div className="aic-toolbar">
        <Segmented label="Period" value={period} options={PERIODS} onChange={(v) => choose({ period: v })} />
        <Segmented label="By" value={by} options={BYS} onChange={(v) => choose({ by: v })} />
        <div className="aic-toolbar-end">
          {range && <Chip tone="muted">{range}</Chip>}
          <a className="btn-secondary aic-btn" href={aiApi.csvUrl(period, by)} download>
            <Download size={14} aria-hidden="true" /> Download CSV
          </a>
        </div>
      </div>
      {!data ? (
        error ? (
          <ErrorState error={error} onRetry={reload} title="The usage could not be read" />
        ) : (
          <Skeleton kpis={4} blocks={2} />
        )
      ) : (
        <div className={`aic-us-figures${stale ? " is-stale" : ""}`} aria-busy={stale || undefined}>
          {error && (
            <Guide tone="warn" title="The usage could not be read again">
              {error.message}
            </Guide>
          )}
          {data.note && <Guide tone="info">{data.note}</Guide>}
          <Summary data={data} />
          <Trend data={data} />
          <Breakdown data={data} by={data.by ?? by} go={go} />
        </div>
      )}
      <AzureBilled currency={data?.currency} />
    </div>
  );
}
