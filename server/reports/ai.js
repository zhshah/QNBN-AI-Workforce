import { aiControl, CHANNELS, WORKLOAD_GROUPS, WORKLOADS } from "../ai-control.js";
import { aiUsage, dayOf, NUMBERS, tokensOf } from "../ai-usage.js";
import { AGENTS } from "../personas.js";
import { bars, capital, col, finding, kpi, money, n, pct, plural, round, table, tokens } from "./kit.js";
import { DAY, dayStart, zonedTime } from "./periods.js";

/**
 * The AI workforce's usage and cost, from the AI meter (server/ai-usage.js): it keeps each of the organisation's days
 * for 62 days, by part of the app, model, agent, person and channel, so these reports count whole days. Amounts stay in
 * US dollars; the document's currency says how the console shows them.
 */

const KEPT_DAYS = 62;
const LABEL = new Map(WORKLOADS.map((w) => [w.id, w.label]));
const GROUP = new Map(WORKLOADS.map((w) => [w.id, w.group]));
const GROUP_LABEL = new Map(WORKLOAD_GROUPS.map((g) => [g.id, g.label]));
const VOICE = new Set(WORKLOADS.filter((w) => w.kind === "voice").map((w) => w.id));
const AI_LINK = { label: "Admin › AI control center", view: "admin", section: "area:ai-control-center" };

const blank = () => Object.fromEntries(NUMBERS.map((k) => [k, 0]));
const plus = (into, b) => {
  for (const k of NUMBERS) into[k] = round((into[k] ?? 0) + (Number(b?.[k]) || 0), 8);
  return into;
};
const minus = (a, b) => Object.fromEntries(NUMBERS.map((k) => [k, Math.max(0, round((a[k] ?? 0) - (b[k] ?? 0), 8))]));
const addDays = (ymd, count) => new Date(Date.parse(`${ymd}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY) + 1;
const dayName = (ymd) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${ymd}T00:00:00Z`));
const monthName = (ym) => (/^\d{4}-\d{2}$/.test(String(ym)) ? new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`)) : null);
const startOfDay = (ymd, timeZone) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return zonedTime(y, m, d, 0, 0, timeZone);
};
const avgMs = (b) => (b?.timed ? Math.round(b.ms / b.timed) : null);

/** Every bucket of one kind (by workload, model, agent, user or via) added up over the days. */
function merged(days, field) {
  const out = new Map();
  for (const d of days) for (const [key, b] of Object.entries(d[field] ?? {})) plus(out.get(key) ?? out.set(key, blank()).get(key), b);
  return out;
}

/** How long an AI call took on average, without the voice sessions (a session's time is its conversation's). */
function latency(byWorkload) {
  let ms = 0;
  let timed = 0;
  for (const [id, b] of byWorkload) {
    if (VOICE.has(id)) continue;
    ms += b.ms;
    timed += b.timed;
  }
  return timed ? Math.round(ms / timed) : null;
}

/**
 * The meter's days the period covers (the first day whole) and as many days just before them; the previous days are
 * left out when the meter no longer keeps them in detail.
 */
function meterOf(run) {
  const zone = run.timeZone;
  const from = Date.parse(run.period.from);
  const to = Date.parse(run.period.to);
  const first = dayOf(from, zone);
  const last = dayOf(Math.max(from, to - 1), zone);
  const kept = dayOf(run.now - KEPT_DAYS * DAY, zone);
  const start = first < kept ? kept : first;
  if (first < kept) run.note(`The AI meter keeps each day in detail for ${KEPT_DAYS} days: this covers ${dayName(start)} to ${dayName(last)}.`);
  else if (dayStart(from, zone) !== from) run.note(`The AI meter counts whole days (${zone}): this covers ${dayName(first)} to ${dayName(last)}.`);
  const count = daysBetween(first, last);
  const prevFirst = addDays(first, -count);
  const days = aiUsage.days(start, last);
  const previous = prevFirst >= kept ? aiUsage.days(prevFirst, addDays(first, -1)) : null;
  const keys = [];
  for (let day = start; day <= last && keys.length < 400; day = addDays(day, 1)) keys.push(day);
  const byDay = new Map(days.map((d) => [d.day, d]));
  const totals = days.reduce((t, d) => plus(t, d.totals), blank());
  const before = previous ? previous.reduce((t, d) => plus(t, d.totals), blank()) : null;
  const byWorkload = merged(days, "workload");
  return {
    zone,
    first: start,
    last,
    keys,
    byDay,
    totals,
    before,
    byWorkload,
    byModel: merged(days, "model"),
    byAgent: merged(days, "agent"),
    byUser: merged(days, "user"),
    byVia: merged(days, "via"),
    avgMs: latency(byWorkload),
    avgMsBefore: previous ? latency(merged(previous, "workload")) : null,
    // The AI calls in Audit & logs (when Admin › Audit & logging logs every AI model call) for the same days.
    range: { from: new Date(startOfDay(start, zone)).toISOString(), to: run.period.to },
  };
}

/** One day's point: its organisation's day, label and values. */
const dayPoint = (m, day, values) => ({ key: day, label: dayName(day), at: new Date(startOfDay(day, m.zone)).toISOString(), values: values(m.byDay.get(day)?.totals ?? blank()) });

/** Rows of one breakdown, the remainder (calls that name no agent, person or channel) as its own row. */
function rowsOf(m, map, { label, remainder = null }) {
  const rows = [...map.entries()].map(([key, b]) => ({ key, label: label(key), b }));
  if (remainder) {
    const rest = minus(m.totals, [...map.values()].reduce((t, b) => plus(t, b), blank()));
    if (rest.calls > 0 || rest.cost > 0 || tokensOf(rest) > 0) rows.push({ key: "", label: remainder, b: rest });
  }
  return rows;
}

const personRemainder = () => (aiControl.controls?.().perPerson === false ? "Not counted per person (Admin › AI control center)" : "Nobody signed in (the agents and the platform)");
const agentName = (key) => (key === "others" ? "Other agents" : (AGENTS[key]?.name ?? key));
const channelName = (key) => (key === "others" ? "Other channels" : (CHANNELS[key] ?? capital(key)));
// Each AI call's own audit entry (server/ai-usage.js): its whole action names the part of the app and its actor the agent
// or the person; its target is the model, with its deployment when that differs, so a model is found by the words it holds.
const partFilter = (label) => ({ action: `AI call · ${label}`, exact: ["action"] });
const agentFilter = (name) => ({ actor: name, actorKinds: ["agent"], exact: ["actor"] });
const personFilter = (name) => ({ actor: name, actorKinds: ["person"], exact: ["actor"] });
const modelFilter = (model) => ({ target: model });

// ---------- AI usage ----------

export async function aiUsageReport(run) {
  const m = await run.safe("the AI meter", () => meterOf(run), null);
  if (!m) return { summary: "The AI meter could not be read.", kpis: [], charts: [], tables: [], findings: [], links: [AI_LINK] };
  const t = m.totals;
  const b = m.before;
  const failRate = pct(t.errors, t.calls);
  const drill = (filters) => run.drill("ai", filters, m.range);
  const usageColumns = [col("calls", "Calls", "count"), col("tokens", "Tokens", "tokens"), col("input", "In", "tokens"), col("output", "Out", "tokens"), col("minutes", "Voice", "min"), col("errors", "Failed", "count"), col("avgMs", "Average time", "ms")];
  const usageRow = (r, extra = {}) => ({ calls: r.b.calls, tokens: tokensOf(r.b), input: r.b.input, output: r.b.output, minutes: round(r.b.minutes, 1), errors: r.b.errors, avgMs: VOICE.has(r.key) ? null : avgMs(r.b), ...extra });
  const byTokens = (a, c) => tokensOf(c.b) - tokensOf(a.b) || c.b.calls - a.b.calls || String(a.label).localeCompare(String(c.label));

  const parts = rowsOf(m, m.byWorkload, { label: (key) => LABEL.get(key) ?? key }).sort(byTokens);
  const models = rowsOf(m, m.byModel, { label: (key) => (key === "others" ? "Other models" : key) }).sort(byTokens);
  const agentRows = rowsOf(m, m.byAgent, { label: agentName, remainder: "No agent (people's own requests and the platform)" }).sort(byTokens);
  const userRows = rowsOf(m, m.byUser, { label: (key) => (key === "others" ? "Other people" : key), remainder: personRemainder() }).sort(byTokens);
  const viaRows = rowsOf(m, m.byVia, { label: channelName, remainder: "Not recorded" }).sort(byTokens);
  if (aiControl.controls?.().perPerson === false) run.note("AI usage is not counted per person (Admin › AI control center › Controls).");

  const kpis = [
    kpi("calls", "AI calls", t.calls, { previous: b?.calls }),
    kpi("tokens", "Tokens", tokensOf(t), { unit: "tokens", previous: b ? tokensOf(b) : null, hint: `${tokens(t.input)} in · ${tokens(t.output)} out · ${tokens(t.cached)} cached` }),
    kpi("minutes", "Voice minutes", round(t.minutes, 1), { unit: "min", previous: b ? round(b.minutes, 1) : null }),
    kpi("errors", "Failed calls", t.errors, { previous: b?.errors, tone: failRate == null ? "neutral" : failRate >= 5 ? "bad" : t.errors ? "warn" : "ok", hint: failRate != null ? `${failRate}% of calls` : null }),
    kpi("throttled", "Throttled", t.throttled, { previous: b?.throttled, tone: t.throttled ? "warn" : "ok", hint: "Azure OpenAI asked the app to wait (HTTP 429)" }),
    kpi("avg-ms", "Average time", m.avgMs, { unit: "ms", previous: m.avgMsBefore, hint: "Per call, voice sessions aside" }),
  ];
  const charts = [
    {
      id: "calls-per-day",
      title: "AI calls per day",
      kind: "timeline",
      unit: "count",
      bucket: "day",
      series: [
        { key: "calls", label: "Calls" },
        { key: "errors", label: "Failed", tone: "bad" },
        { key: "throttled", label: "Throttled", tone: "warn" },
      ],
      points: m.keys.map((day) => dayPoint(m, day, (x) => ({ calls: x.calls, errors: x.errors, throttled: x.throttled }))),
    },
    {
      id: "tokens-per-day",
      title: "Tokens per day",
      kind: "timeline",
      unit: "tokens",
      bucket: "day",
      series: [
        { key: "input", label: "Text in" },
        { key: "output", label: "Text out" },
        { key: "audio", label: "Audio" },
      ],
      points: m.keys.map((day) => dayPoint(m, day, (x) => ({ input: x.input, output: x.output, audio: x.audioIn + x.audioOut }))),
    },
    bars({
      id: "tokens-by-kind",
      title: "Tokens by kind",
      unit: "tokens",
      series: [{ key: "count", label: "Tokens" }],
      points: [
        ["input", "Text in (cached included)", t.input],
        ["cached", "Cached text in", t.cached],
        ["output", "Text out", t.output],
        ["reasoning", "Reasoning (in text out)", t.reasoning],
        ["audioIn", "Audio in", t.audioIn],
        ["audioOut", "Audio out", t.audioOut],
      ].map(([key, label, value]) => ({ key, label, values: { count: value } })),
    }),
  ];
  const tables = [
    table({ id: "by-part", title: "By part of the app", columns: [col("part", "Part of the app"), col("group", "Group"), ...usageColumns], rows: parts.map((r) => usageRow(r, { part: r.label, group: GROUP_LABEL.get(GROUP.get(r.key)) ?? "", _drill: drill(partFilter(r.label)) })), empty: "No AI call in this period." }),
    table({ id: "by-model", title: "By model", columns: [col("model", "Model"), ...usageColumns], rows: models.map((r) => usageRow(r, { model: r.label, ...(r.key && r.key !== "others" ? { _drill: drill(modelFilter(r.key)) } : {}) })), empty: "No AI call in this period." }),
    table({ id: "by-agent", title: "By agent", columns: [col("agent", "Agent"), ...usageColumns], rows: agentRows.map((r) => usageRow(r, { agent: r.label, ...(r.key && r.key !== "others" ? { _drill: drill(agentFilter(r.label)) } : {}) })), empty: "No AI call in this period." }),
    table({ id: "by-person", title: "By person", columns: [col("person", "Person"), ...usageColumns], rows: userRows.map((r) => usageRow(r, { person: r.label, ...(r.key && r.key !== "others" ? { _drill: drill(personFilter(r.key)) } : {}) })), empty: "No AI call in this period." }),
    table({ id: "by-channel", title: "By channel", columns: [col("channel", "Channel"), ...usageColumns], rows: viaRows.map((r) => usageRow(r, { channel: r.label })), empty: "No AI call in this period." }),
  ];
  const findings = [];
  if (failRate != null && failRate >= 5 && t.errors >= 10) findings.push(finding("medium", `${failRate}% of AI calls failed`, `${n(t.errors)} of ${n(t.calls)} calls: see which part of the app and model in the tables, and the AI checks in Monitoring & alerts.`, { go: AI_LINK }));
  if (t.throttled) findings.push(finding("low", `${capital(plural(t.throttled, "call"))} throttled`, "Azure OpenAI asked the app to wait (HTTP 429): the deployments' quota may be too small for the load.", { go: AI_LINK }));
  if (t.blocked) findings.push(finding("info", `${capital(plural(t.blocked, "call"))} refused by the AI control center`, "AI was paused, a part of the app was off, over its daily cap or the budget was spent.", { go: AI_LINK }));
  if (t.truncated) findings.push(finding("info", `${capital(plural(t.truncated, "answer"))} cut short`, "The answer reached its output token limit.", { go: AI_LINK }));

  const top = parts[0];
  const summary = `${capital(plural(t.calls, "AI call"))} from ${dayName(m.first)} to ${dayName(m.last)} used ${tokens(tokensOf(t))} tokens${t.minutes ? ` and ${n(t.minutes)} voice minutes` : ""}; ${n(t.errors)} failed and ${n(t.throttled)} ${t.throttled === 1 ? "was" : "were"} throttled.${top ? ` The busiest part of the app: ${top.label}, with ${plural(top.b.calls, "call")}.` : ""}`;
  return { summary, kpis, charts, tables, findings, links: [AI_LINK, { label: "Audit & logs › AI model usage", view: "audit", section: "ai" }] };
}

// ---------- AI cost & budget ----------

const BUDGET_TONE = { reached: "bad", warning: "warn", ok: "ok", none: "neutral" };

export async function aiCost(run) {
  const [m, budget] = await Promise.all([run.safe("the AI meter", () => meterOf(run), null), run.safe("the AI budget", () => aiControl.budget(run.now), null)]);
  const cur = run.currency;
  const t = m?.totals ?? null;
  const b = m?.before ?? null;
  const perCall = (x) => (x?.calls ? round(x.cost / x.calls, 6) : null);
  const share = (cost) => (t?.cost ? round((100 * cost) / t.cost, 1) : 0);
  const drill = (filters) => (m ? run.drill("ai", filters, m.range) : null);
  const byCost = (a, c) => c.b.cost - a.b.cost || c.b.calls - a.b.calls || String(a.label).localeCompare(String(c.label));
  const parts = m ? rowsOf(m, m.byWorkload, { label: (key) => LABEL.get(key) ?? key }).sort(byCost) : [];
  const models = m ? rowsOf(m, m.byModel, { label: (key) => (key === "others" ? "Other models" : key) }).sort(byCost) : [];
  const agentRows = m ? rowsOf(m, m.byAgent, { label: agentName, remainder: "No agent (people's own requests and the platform)" }).sort(byCost) : [];
  const unpriced = models.filter((r) => r.key && r.key !== "others" && r.b.calls > 0 && !aiControl.price(r.key));
  const state = budget?.state ?? null;

  const kpis = [
    kpi("spend", "AI spend", t ? round(t.cost, 6) : null, { unit: "usd", previous: b ? round(b.cost, 6) : null }),
    kpi("cost-per-call", "Cost per call", perCall(t), { unit: "usd", previous: perCall(b) }),
    kpi("calls", "AI calls", t?.calls, { previous: b?.calls }),
    kpi("month-spend", "This month's spend", budget ? round(budget.spentUsd, 6) : null, { unit: "usd", hint: budget ? monthName(budget.month) : null }),
    kpi("budget", "Monthly budget", budget?.monthlyUsd || null, { unit: "usd", text: budget && !budget.monthlyUsd ? "Not set" : null }),
    kpi("forecast", "Forecast for the month", budget ? round(budget.forecastUsd, 6) : null, { unit: "usd", tone: BUDGET_TONE[state] ?? "neutral", hint: budget?.monthlyUsd ? (budget.forecastUsd > budget.monthlyUsd ? "Above the budget" : "Within the budget") : null }),
    kpi("budget-used", "Budget used", budget?.pct != null ? round(budget.pct, 1) : null, { unit: "pct", tone: BUDGET_TONE[state] ?? "neutral" }),
    kpi("unpriced", "Models without a price", m ? unpriced.length : null, { tone: m ? (unpriced.length ? "warn" : "ok") : "neutral", hint: "Their calls count as costing nothing" }),
  ];
  const charts = m
    ? [
        { id: "spend-per-day", title: "AI spend per day", kind: "timeline", unit: "usd", bucket: "day", series: [{ key: "cost", label: "Spend" }], points: m.keys.map((day) => dayPoint(m, day, (x) => ({ cost: round(x.cost, 6) }))) },
        bars({ id: "cost-by-part", title: "Cost by part of the app", unit: "usd", series: [{ key: "cost", label: "Cost" }], points: parts.slice(0, 10).map((r) => ({ key: r.key, label: r.label, values: { cost: round(r.b.cost, 6) } })) }),
      ]
    : [];
  const costColumns = (first) => [first, col("cost", "Cost", "usd"), col("share", "Share", "pct"), col("calls", "Calls", "count"), col("tokens", "Tokens", "tokens"), col("perCall", "Cost per call", "usd")];
  const costRow = (r, extra = {}) => ({ cost: round(r.b.cost, 6), share: share(r.b.cost), calls: r.b.calls, tokens: tokensOf(r.b), perCall: perCall(r.b), ...extra });
  const tables = [
    table({ id: "by-part", title: "Cost by part of the app", columns: costColumns(col("part", "Part of the app")), rows: parts.map((r) => costRow(r, { part: r.label, _drill: drill(partFilter(r.label)) })), empty: "Nothing was spent on AI in this period." }),
    table({
      id: "by-model",
      title: "Cost by model",
      columns: [...costColumns(col("model", "Model")), col("price", "Price", "tone")],
      rows: models.map((r) => {
        const priced = !r.key || r.key === "others" || Boolean(aiControl.price(r.key));
        return costRow(r, { model: r.label, price: priced ? "ok" : "warn", priceText: priced ? "Priced" : "No price", ...(r.key && r.key !== "others" ? { _drill: drill(modelFilter(r.key)) } : {}) });
      }),
      empty: "Nothing was spent on AI in this period.",
    }),
    table({ id: "by-agent", title: "Cost by agent", columns: costColumns(col("agent", "Agent")), rows: agentRows.map((r) => costRow(r, { agent: r.label, ...(r.key && r.key !== "others" ? { _drill: drill(agentFilter(r.label)) } : {}) })), empty: "Nothing was spent on AI in this period." }),
    table({ id: "unpriced", title: "Models without a price", description: "Calls to these models count as costing nothing until Admin › AI control center › Prices has their price.", columns: [col("model", "Model"), col("calls", "Calls", "count"), col("tokens", "Tokens", "tokens")], rows: unpriced.map((r) => ({ model: r.label, calls: r.b.calls, tokens: tokensOf(r.b), _drill: drill(modelFilter(r.key)) })), empty: "Every model used has a price." }),
  ];
  const findings = [];
  if (state === "reached") findings.push(finding("high", "The month's AI budget is spent", `${money(budget.spentUsd, cur)} of ${money(budget.monthlyUsd, cur)}: what happens now is Admin › AI control center › Budget's choice (${budget.atLimit}).`, { go: AI_LINK }));
  else if (state === "warning") findings.push(finding("medium", budget.forecastUsd > budget.monthlyUsd ? "The month's AI spend is on course to pass the budget" : `${round(budget.pct, 0)}% of the month's AI budget is spent`, `${money(budget.spentUsd, cur)} spent of ${money(budget.monthlyUsd, cur)}; the forecast for the month is ${money(budget.forecastUsd, cur)}.`, { go: AI_LINK }));
  else if (state === "none") findings.push(finding("info", "No monthly AI budget is set", "Set one in Admin › AI control center › Budget to be warned before AI spend runs over.", { go: AI_LINK }));
  if (unpriced.length) findings.push(finding("low", `${capital(plural(unpriced.length, "model"))} without a price`, `${unpriced.slice(0, 3).map((r) => r.label).join(", ")}: their calls count as costing nothing.`, { go: AI_LINK }));

  const summary = t
    ? `${money(t.cost, cur)} spent on AI from ${dayName(m.first)} to ${dayName(m.last)}, ${plural(t.calls, "call")}${t.calls ? ` at ${money(t.cost / t.calls, cur)} each` : ""}.${budget ? ` This month: ${money(budget.spentUsd, cur)}${budget.monthlyUsd ? ` of a ${money(budget.monthlyUsd, cur)} budget (${round(budget.pct, 0)}%), forecast ${money(budget.forecastUsd, cur)}` : ", with no budget set"}.` : ""}`
    : "The AI meter could not be read.";
  return { summary, kpis, charts, tables, findings, links: [AI_LINK] };
}
