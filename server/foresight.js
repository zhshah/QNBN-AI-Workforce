// Foresight: what is likely to happen next, why, what it would cost and the next best action, across the business: the
// 3D Digital Twin's own outlook (cooling, fuel, the MWC venue, the meet-me room), the national network (excavations near
// ducts, repair deadlines), the commercial side (orders late for their supply date, overdue complaints, clients drifting
// away) and, in the hotel, the building's IoT detections. Behind it: forecasts with confidence bands (Holt-Winters with a
// weekly season), anomalies in what already happened (robust z-scores, explained by the records of the day), each
// client's health and churn risk, and a scorecard of how well the models did on the past. With the autopilot on, the
// agents act on the likeliest risks themselves, within their permissions and the guardrails, and say why.
import { EventEmitter } from "node:events";
import path from "node:path";
import { agentAccess } from "./agent-access.js";
import { businessTwin, calibrateStrikes, strikeChance, TRUNKS } from "./business-twin.js";
import { executiveHistory } from "./executive.js";
import { facility } from "./facility.js";
import { fleet } from "./fleet.js";
import { guardrails } from "./guardrails.js";
import { industry } from "./industry.js";
import { modelOf } from "./edition-kit.js";
import { upcomingOf } from "./edition-live.js";
import { networkTwin } from "./network-twin.js";
import { AGENTS } from "./personas.js";
import { qnbn } from "./qnbn.js";
import { serviceCredit, SLA_PROFILES, supplyCompensationDays } from "./qnbn-data.js";
import { readJson, writeQueue } from "./store.js";

// FORESIGHT_FILE: a different file for the ledger and autopilot (the tests use a temporary one).
const FILE = process.env.FORESIGHT_FILE || path.join(import.meta.dirname, "..", "data", "foresight.json");
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const round = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const std = (xs) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};
/** A robust spread: the median absolute deviation, scaled to a standard deviation (never below `floor`). */
const madSigma = (xs, floor = 0.5) => Math.max(floor, 1.4826 * median(xs.map((x) => Math.abs(x - median(xs)))));
const dohaDay = (ms) => Math.floor((ms + 3 * HOUR) / DAY);
const dayStart = (day) => day * DAY - 3 * HOUR;
const dayLabel = (day) => new Date(dayStart(day) + 3 * HOUR).toISOString().slice(0, 10);
const hhmm = (ms) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
const weekday = (day) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", weekday: "short" }).format(new Date(dayStart(day) + 12 * HOUR));
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const ms = (v) => (typeof v === "number" ? v : Date.parse(v));

const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/**
 * Exponential smoothing with a weekday pattern, for a daily series. Spikes are clipped first so one major incident does
 * not bend the forecast; the weekday pattern is shrunk toward flat when the numbers are small (a quiet Tuesday is not a
 * pattern); the smoothing (how much the latest days weigh) is fitted to each series by its one-step-ahead error. Counts
 * get a count band (Poisson, widened when the series is more dispersed than that); other series a band from the residuals.
 */
export function smoothDaily(series, { season = 7, horizon = 30, z = 1.28, counts = true, alphas = [0.05, 0.1, 0.2, 0.35, 0.5], shrink = 4 } = {}) {
  const n = series.length;
  const cap = median(series) + 4 * madSigma(series, 1);
  const clean = series.map((v) => Math.min(v, cap));
  const m = Math.max(1e-6, mean(clean));
  const band = (value, sd) => ({ value, lo: Math.max(0, value - z * sd), hi: value + z * sd });
  if (n < season * 2) {
    const sd = counts ? Math.sqrt(Math.max(m, 0.1)) : std(clean) || 1;
    return { fitted: series.map(() => m), forecast: Array.from({ length: horizon }, () => band(m, sd)), sigma: sd, cap, alpha: null, dispersion: 1 };
  }
  const profile = Array.from({ length: season }, (_, k) => {
    const xs = clean.filter((_, i) => i % season === k);
    return (sum(xs) + shrink * m) / ((xs.length + shrink) * m);
  });
  const norm = mean(profile);
  for (let k = 0; k < season; k++) profile[k] /= norm;
  const run = (alpha) => {
    let level = mean(clean.slice(0, 2 * season).map((v, i) => v / profile[i % season]));
    const fitted = [];
    let sse = 0;
    for (let i = 0; i < n; i++) {
      const f = level * profile[i % season];
      fitted.push(f);
      if (i >= season) sse += (clean[i] - f) ** 2;
      level = alpha * (clean[i] / profile[i % season]) + (1 - alpha) * level;
    }
    return { alpha, level, fitted, sse };
  };
  const best = alphas.map(run).reduce((a, b) => (b.sse < a.sse ? b : a));
  const squares = clean.slice(season).map((v, i) => (v - best.fitted[i + season]) ** 2);
  const sigma = Math.max(counts ? 0.3 : 1e-6, Math.sqrt(mean(squares)));
  // Over-dispersion: the residual variance against a Poisson's (1 = as random as counts can be).
  const dispersion = counts ? Math.max(1, mean(squares) / Math.max(0.05, mean(best.fitted.slice(season)))) : null;
  const forecast = Array.from({ length: horizon }, (_, h) => {
    const value = best.level * profile[(n + h) % season];
    const grow = 1 + h * best.alpha ** 2;
    return band(value, counts ? Math.sqrt(dispersion * Math.max(value, 0.1) * grow) : sigma * Math.sqrt(grow));
  });
  return { fitted: best.fitted, forecast, sigma, cap, alpha: best.alpha, dispersion };
}

/** Robust anomalies of a series against its fitted values: |z| of 3 or more on the median absolute deviation. */
export function anomaliesOf(series, fitted, { threshold = 3, floor = 0.8 } = {}) {
  const residuals = series.map((v, i) => v - fitted[i]);
  const sigma = madSigma(residuals, floor);
  return residuals.map((r, i) => ({ i, value: series[i], expected: fitted[i], z: r / sigma })).filter((x) => Math.abs(x.z) >= threshold);
}

/** Counts per Doha day for the `days` complete days before today. */
function daily(items, field, days = 90, now = Date.now()) {
  const today = dohaDay(now);
  const first = today - days;
  const counts = new Array(days).fill(0);
  for (const x of items) {
    const t = ms(x[field]);
    if (!Number.isFinite(t)) continue;
    const d = dohaDay(t) - first;
    if (d >= 0 && d < days) counts[d] += 1;
  }
  return { first, counts };
}

/**
 * A forecastable daily series: its history, the next `horizon` days with the band, and a rolling-origin backtest (each of
 * the last six weeks forecast from only the days before it, as it would have been on the day). `average`: a rate such as
 * occupancy, whose week is its mean, not its sum.
 */
export function dailyForecast({ id, label, unit, first, counts, horizon = 30, related = null, count = true, average = false }) {
  const fit = smoothDaily(counts, { horizon, counts: count });
  const history = counts.map((value, i) => ({ t: dayLabel(first + i), value, fitted: round(fit.fitted[i], 2) }));
  const forecast = fit.forecast.map((f, i) => ({ t: dayLabel(first + counts.length + i), value: round(f.value, 2), lo: round(f.lo, 2), hi: round(f.hi, 2) }));
  let backtest = null;
  const folds = [];
  for (let k = 6; k >= 1; k--) {
    const cut = counts.length - 7 * k;
    if (cut < 14) continue;
    const bt = smoothDaily(counts.slice(0, cut), { horizon: 7, counts: count });
    const test = counts.slice(cut, cut + 7);
    // Major incidents are not in any history-based forecast (the twin's risk predictions cover them): they are scored apart.
    const normal = test.map((v) => Math.min(v, bt.cap));
    const slack = count ? 0.5 : 0;
    // The naive baseline any forecast must beat: last week, repeated.
    const naive = sum(counts.slice(cut - 7, cut).map((v) => Math.min(v, bt.cap)));
    folds.push({ start: dayLabel(first + cut), actual: sum(test), normal: sum(normal), predicted: sum(bt.forecast.map((f) => f.value)), naive, spikes: test.filter((v) => v > bt.cap).length, inside: normal.filter((v, i) => v >= bt.forecast[i].lo - slack && v <= bt.forecast[i].hi + slack).length, days: test.length });
  }
  if (folds.length) {
    const total = Math.max(1e-9, sum(folds.map((f) => f.normal)));
    const wape = (sum(folds.map((f) => Math.abs(f.normal - f.predicted))) / total) * 100;
    const naivePct = (sum(folds.map((f) => Math.abs(f.normal - f.naive))) / total) * 100;
    const clipped = counts.map((v) => Math.min(v, fit.cap));
    // Why a miss happened: the last fortnight broke from the weeks before it, or the numbers are too small to forecast closely.
    const shift = round((mean(clipped.slice(-14)) / Math.max(0.1, mean(clipped.slice(-42, -14))) - 1) * 100, 0);
    const perWeek = mean(clipped.slice(-42)) * 7;
    const note = wape <= 25 ? null : Math.abs(shift) >= 35 ? `the last fortnight broke from the four weeks before (${shift > 0 ? "+" : ""}${shift}%); the smoothing has caught up since` : count && perWeek < 10 ? `about ${Math.round(perWeek)} a week and bursty: read the 80% band rather than the line` : null;
    const per = (v, f) => (average ? v / Math.max(1, f.days) : v);
    backtest = { weeks: folds.map((f) => ({ start: f.start, actual: round(per(f.actual, f), 1), normal: round(per(f.normal, f), 1), predicted: round(per(f.predicted, f), 1) })), mapePct: round(wape, 1), naivePct: round(naivePct, 1), bandCoveragePct: Math.round((sum(folds.map((f) => f.inside)) / Math.max(1, sum(folds.map((f) => f.days)))) * 100), incidentDays: sum(folds.map((f) => f.spikes)), shiftPct: shift, note };
  }
  // The weeks ahead against as many weeks just past (four at most), major incidents left out of both.
  const span = Math.min(28, forecast.length, counts.length);
  const pastSpan = sum(counts.slice(-span).map((v) => Math.min(v, fit.cap)));
  const nextSpan = sum(forecast.slice(0, span).map((f) => f.value));
  const week = (values) => (average ? round(mean(values), 1) : round(sum(values), 0));
  const anomalies = anomaliesOf(counts, fit.fitted).map((a) => ({ series: id, label, day: dayLabel(first + a.i), dayIndex: first + a.i, weekday: weekday(first + a.i), value: a.value, expected: round(a.expected, 1), z: round(a.z, 1), direction: a.z > 0 ? "up" : "down" }));
  const method = `Exponential smoothing with a weekday pattern (α ${fit.alpha ?? "n/a"}, fitted), spikes clipped`;
  return { id, label, unit, method, aggregate: average ? "mean" : "sum", history, forecast, next7: week(forecast.slice(0, 7).map((f) => f.value)), last7: week(counts.slice(-7)), changeWeeks: Math.round(span / 7), changePct: pastSpan ? round(((nextSpan - pastSpan) / pastSpan) * 100, 0) : null, backtest, anomalies, related };
}

const RANK = { critical: 0, warning: 1, watch: 2, info: 3 };
const DISTRICT = new Set(TRUNKS.map((t) => t.id));
const nameOf = (key) => AGENTS[key]?.name ?? industry.active().specialists?.find((x) => `x_${x.ref}` === key)?.name ?? industry.active().agents?.[key]?.name ?? key;
const idOf = (text) => {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return `FX-${h.toString(16).toUpperCase().padStart(8, "0").slice(-6)}`;
};
/** What the agents may do on their own about a twin prediction (null: it needs a person, through the AI Orchestrator). */
const autoOf = (x) => {
  if (x.kind === "cooling-margin") return { kind: "effect", effect: "start-standby", title: "CRAC-4 put on duty ahead of the peak" };
  if (x.nba?.runbook && ["decc-capacity", "dig", "degrade", "water"].includes(x.kind)) return { kind: "runbook", runbook: x.nba.runbook, text: x.nba.text ?? `FORESIGHT · ${x.title}. ${x.detail}` };
  return null;
};

class Foresight extends EventEmitter {
  #state = { autopilot: { enabled: false, minProbability: 0.6, by: null, at: null }, acted: {}, ledger: [], log: [] };
  #memo = new Map();
  #timers = [];
  #write = writeQueue(FILE, "foresight");
  #busy = false;

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) this.#state = { ...this.#state, acted: data.acted ?? {}, ledger: data.ledger ?? [], log: data.log ?? [], autopilot: { ...this.#state.autopilot, ...(data.autopilot ?? {}) } };
  }

  start() {
    if (this.#timers.length) return;
    this.#timers = [setInterval(() => this.#autopilotTick().catch((error) => console.warn("[foresight] autopilot:", error.message)), MIN), setInterval(() => this.#evaluate().catch(() => {}), 5 * MIN)];
    for (const t of this.#timers) t.unref?.();
  }

  stop() {
    for (const t of this.#timers) clearInterval(t);
    this.#timers = [];
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, ...this.#state }, null, 1));
  }

  async #cached(key, ttl, fn) {
    const hit = this.#memo.get(key);
    if (hit && Date.now() - hit.at < ttl) return hit.value;
    const value = await fn();
    this.#memo.set(key, { at: Date.now(), value });
    return value;
  }

  get edition() {
    return industry.active().id;
  }

  /** The permits' risk bands with the strike rate each showed over the last 120 days (smoothed), cached half an hour. */
  #strikeBands() {
    const hit = this.#memo.get("strikes");
    if (hit && Date.now() - hit.at < 30 * MIN) return hit.value;
    let value = null;
    try {
      const now = Date.now();
      const tickets = qnbn.tickets({ days: 120, limit: 100_000 }).items.filter((t) => t.cause === "excavation" && t.segment);
      const past = qnbn.permits().filter((p) => p.risk != null && ms(p.endsAt) < now && ms(p.startsAt) > now - 120 * DAY);
      const struck = (p) => tickets.some((t) => t.segment === p.segment && ms(t.openedAt) >= ms(p.startsAt) && ms(t.openedAt) <= ms(p.endsAt) + DAY);
      value = [["Low (under 0.33)", 0, 0.33], ["Medium (0.33-0.5)", 0.33, 0.5], ["High (0.5 and over)", 0.5, 2]].map(([label, lo, hi]) => {
        const list = past.filter((p) => p.risk >= lo && p.risk < hi);
        const strikes = list.filter(struck).length;
        return { label, lo, hi, permits: list.length, strikes, ratePct: list.length ? round((strikes / list.length) * 100, 1) : 0, rate: (strikes + 1) / (list.length + 5) };
      });
      if (past.length >= 20) calibrateStrikes(value.map(({ lo, hi, rate }) => ({ lo, hi, rate })));
    } catch {
      value = null;
    }
    this.#memo.set("strikes", { at: Date.now(), value });
    return value;
  }

  // ---------- predictions ----------

  /** Every prediction, the likeliest and costliest first. */
  async predictions() {
    return this.#cached(`pred:${this.edition}`, 20_000, async () => {
      if (this.edition === "telecom") this.#strikeBands();
      const raw = this.edition === "telecom" ? await this.#telecom() : modelOf(industry.active())?.alarms?.length ? this.#edition() : this.#building();
      const items = raw.map((x) => ({ ...x, ownerName: nameOf(x.owner), acted: this.#state.acted[x.id] ?? null })).sort((a, b) => RANK[a.severity] - RANK[b.severity] || (b.impact?.valueQar ?? 0) * b.probability - (a.impact?.valueQar ?? 0) * a.probability);
      this.#remember(items);
      const count = (s) => items.filter((x) => x.severity === s).length;
      const operational = items.filter((x) => x.kind !== "churn");
      // The revenue at risk at renewal is every client's, weighted by its risk (the same figure as Client health).
      let renewalRiskQar = Math.round(items.filter((x) => x.kind === "churn").reduce((s, x) => s + (x.impact?.valueQar ?? 0) * (x.probability ?? 0), 0));
      if (this.edition === "telecom") renewalRiskQar = (await this.health().catch(() => null))?.summary?.revenueAtRiskQar ?? renewalRiskQar;
      return { generatedAt: new Date().toISOString(), edition: this.edition, items: items.slice(0, 24), counts: { critical: count("critical"), warning: count("warning"), watch: count("watch") }, expectedLossQar: Math.round(operational.reduce((s, x) => s + (x.impact?.valueQar ?? 0) * (x.probability ?? 0.5), 0)), renewalRiskQar, sources: [...new Set(items.map((x) => x.source))], autopilot: this.autopilotView() };
    });
  }

  async #telecom() {
    const now = Date.now();
    const out = [];
    try {
      out.push(...businessTwin.predictions().map((x) => ({ ...x, auto: autoOf(x) })));
    } catch (error) {
      console.warn("[foresight] twin:", error.message);
    }
    const add = (x) => out.push({ ...x, id: idOf(`${x.kind}:${x.entity?.id ?? ""}:${dohaDay(ms(x.at))}`) });

    // The plant wearing out, days ahead: the trend models on the central office's cooling and power and on the fibre.
    try {
      for (const i of fleet.insights().filter((y) => y.network)) {
        const days = i.rulDays ?? 14;
        const shown = Math.max(1, Math.round(days));
        out.push({
          id: idOf(`wear:${i.assetId}:${dohaDay(now)}`),
          source: "IoT · predictive maintenance",
          kind: "wear",
          severity: days <= 6 ? "warning" : "watch",
          at: new Date(now + days * DAY).toISOString(),
          title: `${i.title}: at its limit in about ${shown} day${shown === 1 ? "" : "s"}`,
          detail: `${i.evidence[0]}. ${i.prediction}`,
          probability: round(i.failureProb, 2),
          confidence: i.confidence,
          impact: { services: null, clients: null, mrcQar: null, valueQar: i.valueQar + (i.action.costQar ?? 0) },
          drivers: [
            { label: i.evidence[1], effect: "+", weight: 0.7 },
            { label: i.evidence[2], effect: "+", weight: 0.5 },
            { label: `${i.action.vendor ?? "The field team"}: ${i.action.window}`, effect: "-", weight: 0.4 },
          ],
          owner: i.agent,
          nba: { title: i.recommendation, kind: "maintenance", signalId: i.id },
          auto: { kind: "maintenance", signalId: i.id },
          entity: i.entity ?? { kind: "site", id: "CO-WB" },
        });
      }
    } catch (error) {
      console.warn("[foresight] plant:", error.message);
    }

    // Excavations near ducts anywhere in Qatar (the West Bay district's are the twin's).
    let permits = [];
    try {
      permits = qnbn.permits().filter((p) => !DISTRICT.has(p.segment) && ms(p.endsAt) > now && ms(p.startsAt) < now + 3 * DAY && p.risk != null);
    } catch {
      permits = [];
    }
    for (const p of permits.sort((a, b) => b.risk - a.risk).slice(0, 3)) {
      const chance = strikeChance(p.risk);
      const starts = ms(p.startsAt);
      const text = `MAJOR ALERT · DAS / Foresight: ${p.holder} works on ${p.segment} at ${p.km} km (permit ${p.id}), ${p.distanceM} m from QNBN's duct. Mark the duct with the contractor before the excavator reaches it.`;
      add({ source: "Network · dig permits", kind: "dig", severity: chance >= 0.25 ? "warning" : "watch", at: new Date(Math.max(now + 5 * MIN, starts)).toISOString(), title: `${p.holder} digging ${p.distanceM} m from ${p.segment}${starts > now ? ` from ${hhmm(starts)}` : " now"}: ${Math.round(chance * 100)}% chance of a strike`, detail: `Permit ${p.id} (${p.project ?? p.holder}) at ${p.km} km; the duct is ${p.distanceM} m from the works.`, probability: chance, confidence: 0.66, impact: { services: null, clients: null, mrcQar: null, valueQar: 90_000 }, drivers: [{ label: `Works ${p.distanceM} m from the duct`, effect: "+", weight: round(clamp(1 - p.distanceM / 60, 0.1, 1), 2) }, { label: `${p.authority ?? "Authority"} works, risk score ${round(p.risk, 2)}`, effect: "+", weight: round(p.risk, 2) }, { label: "DAS listening on the duct", effect: "-", weight: 0.3 }], owner: "x_basel", nba: { title: "Mark the duct with the contractor before the works reach it", kind: "runbook", runbook: "DAS: excavation next to a trunk, stopped before it cuts", text }, auto: { kind: "runbook", runbook: "DAS: excavation next to a trunk, stopped before it cuts", text }, entity: { kind: "trunk", id: p.segment } });
    }

    // Faults close to their repair deadline (the SLA clock).
    let tickets = [];
    try {
      tickets = qnbn.tickets({ status: "open", limit: 500 }).items;
    } catch {
      tickets = [];
    }
    for (const t of tickets.filter((x) => x.frtDueAt && ms(x.frtDueAt) > now && ms(x.frtDueAt) < now + 12 * HOUR).slice(0, 4)) {
      const due = ms(t.frtDueAt);
      const expected = t.expectedRestoreAt ? ms(t.expectedRestoreAt) : null;
      const late = expected && expected > due;
      const svc = t.service ? qnbn.service(t.service) : null;
      const credit = svc ? serviceCredit(svc.mrc, Math.max(1, ((expected ?? due + 2 * HOUR) - due) / HOUR)).amount : 0;
      add({ source: "Service assurance · SLA clocks", kind: "sla-breach", severity: late ? "warning" : "watch", at: new Date(due).toISOString(), title: `${t.id} for ${t.clientName} ${late ? "will miss" : "is close to"} its repair deadline (${hhmm(due)})`, detail: `${t.title}. ${SLA_PROFILES[t.slaProfile]?.label ?? t.slaProfile ?? "SLA"}: restore by ${hhmm(due)}${expected ? `; the field team expects ${hhmm(expected)}` : ""}.`, probability: late ? 0.78 : due - now < 2 * HOUR ? 0.5 : 0.32, confidence: 0.7, impact: { services: 1, clients: 1, mrcQar: svc?.mrc ?? null, valueQar: credit + 5000 }, drivers: [{ label: `${t.priority} · ${t.causeLabel ?? t.cause}`, effect: "+", weight: 0.5 }, { label: expected ? `Expected restore ${hhmm(expected)}` : "No restore time from the field yet", effect: "+", weight: late ? 0.8 : 0.4 }], owner: "transport", nba: { title: "Send the standby engineer now and update the client", kind: "orchestrator", request: `Karim: ${t.id} for ${t.clientName} (${t.title}) must be restored by ${hhmm(due)}${expected ? ` and the field team expects ${hhmm(expected)}` : ""}. Send the standby engineer and a Gulf FiberWorks crew now, and ask Rania to update the client's contact with the new time.` }, auto: null, entity: { kind: "ticket", id: t.id } });
    }

    // Orders that will miss their committed supply date (supply compensation).
    let orders = [];
    try {
      orders = qnbn.orders({ status: "open", limit: 1000 }).items.filter((o) => o.atRisk);
    } catch {
      orders = [];
    }
    for (const o of orders.sort((a, b) => ms(a.committedAt) - ms(b.committedAt)).slice(0, 4)) {
      const committed = ms(o.committedAt);
      const past = committed < now;
      const days = Math.max(1, o.delayDays || (past ? Math.ceil((now - committed) / DAY) : 2));
      const comp = supplyCompensationDays(days);
      add({ source: "Service delivery · orders", kind: "order-late", severity: past || committed - now < 2 * DAY ? "warning" : "watch", at: past ? new Date(now + 10 * MIN).toISOString() : o.committedAt, title: past ? `${o.id} for ${o.clientName} is ${days} day${days === 1 ? "" : "s"} past its committed date` : `${o.id} for ${o.clientName} at risk of missing ${new Date(committed).toISOString().slice(0, 10)}`, detail: `${o.title}: at "${o.stage}". ${past ? "Supply compensation is accruing" : "Late supply earns the client"}: ${comp} free days of service so far.`, probability: past ? 0.95 : 0.62, confidence: 0.65, impact: { services: 1, clients: 1, mrcQar: o.mrc, valueQar: Math.round((comp * (o.mrc ?? 0)) / 30) + 3000 }, drivers: [{ label: `Stage: ${o.stage}`, effect: "+", weight: 0.6 }, { label: `${o.targetDays ?? 10} working-day target`, effect: "+", weight: 0.3 }], owner: "frontoffice", nba: { title: "Pull the order forward: crew, permit and the client's access window", kind: "orchestrator", request: `Reem: ${o.id} for ${o.clientName} (${o.title}) is at "${o.stage}" and at risk of missing its committed date. Book the splicing crew and the client's access window this week, check the permit, and tell the client's contact the plan.` }, auto: null, entity: { kind: "order", id: o.id } });
    }

    // Complaints past their acknowledgement or resolution time.
    let complaints = [];
    try {
      complaints = qnbn.complaints({ open: true, limit: 200 }).items.filter((c) => c.overdue || c.ackLate);
    } catch {
      complaints = [];
    }
    for (const c of complaints.slice(0, 3)) {
      add({ source: "Customer care · complaints", kind: "complaint", severity: c.escalation ? "warning" : "watch", at: c.resolveDueAt ?? new Date(now + DAY).toISOString(), title: `Complaint ${c.id} from ${c.clientName} is ${c.ackLate && !c.acknowledgedAt ? "not acknowledged in time" : "past its resolution time"}`, detail: `${c.subject} (${c.categoryLabel}, ${c.severity}). ${c.escalationLabel ?? ""}`.trim(), probability: 0.7, confidence: 0.75, impact: { services: null, clients: 1, mrcQar: null, valueQar: 15_000 }, drivers: [{ label: `${c.ageDays} days open`, effect: "+", weight: 0.6 }, { label: c.escalation ? "Escalated" : "Not escalated yet", effect: "+", weight: c.escalation ? 0.7 : 0.3 }], owner: "concierge", nba: { title: "Call the client's contact today and close the loop", kind: "orchestrator", request: `Layla: complaint ${c.id} from ${c.clientName} (${c.subject}) is overdue. Call ${c.contact ?? "the client's contact"} today with the root cause and the fix, then update the complaint and email a written summary.` }, auto: null, entity: { kind: "complaint", id: c.id } });
    }

    // Clients drifting away (their health).
    try {
      const health = await this.health();
      for (const c of (health.items ?? []).filter((x) => x.tier === "at risk").slice(0, 3)) {
        add({ source: "Accounts · client health", kind: "churn", severity: c.health < 50 ? "warning" : "watch", at: new Date(now + 30 * DAY).toISOString(), title: `${c.name}: health ${c.health}/100, ${Math.round(c.churnRisk * 100)}% risk at renewal`, detail: c.drivers.slice(0, 3).map((d) => d.label).join("; "), probability: round(c.churnRisk, 2), confidence: 0.6, impact: { services: c.services, clients: 1, mrcQar: c.mrcQar, valueQar: Math.round(c.mrcQar * 12) }, drivers: c.drivers.slice(0, 4).map((d) => ({ label: d.label, effect: "+", weight: round(clamp(d.points / 25, 0.05, 1), 2) })), owner: "x_lina", nba: c.nba, auto: null, entity: { kind: "client", id: c.id } });
      }
    } catch (error) {
      console.warn("[foresight] health:", error.message);
    }
    return out;
  }

  /**
   * An industry edition's early warnings: what its monitoring and business systems are trending towards in the next hours
   * (its live operation's plan, edition-live.js), each with its record, its likelihood, what it would cost and the next
   * best action: the AI Orchestrator plans the preventive work, for a person to confirm.
   */
  #edition() {
    const pack = industry.active();
    const m = modelOf(pack);
    const org = pack.brand?.short ?? pack.name;
    // What a failure of each severity costs the business if nobody acts, scaled to its size (its monthly revenue).
    const scale = Math.max(0.25, Math.min(4, (m.revenue?.base ?? 3e7) / 6e7));
    const cost = { critical: 420_000, major: 95_000, minor: 18_000 };
    const SEVERITY = { critical: "critical", major: "warning", minor: "watch" };
    return upcomingOf(pack, m, Date.now(), 10)
      .slice(0, 14)
      .map((o) => ({
        id: idOf(`edition:${pack.id}:${o.id}`),
        source: `${o.source} · forecast`,
        kind: o.key,
        severity: SEVERITY[o.severity] ?? "watch",
        at: o.dueAt,
        title: `${o.title} (likely by ${o.clock})`,
        detail: `${o.detail} Predicted from ${o.source}'s readings and the last 30 days of the same alarm on similar ${o.tab}.`,
        probability: o.probability,
        confidence: o.probability,
        impact: { services: null, clients: null, mrcQar: null, valueQar: Math.round(cost[o.severity] * scale) },
        drivers: [
          { label: `${o.name} (${o.object}): readings trending towards the alarm`, effect: "+", weight: 0.9 },
          { label: `The same alarm on similar ${o.tab} in the last 30 days`, effect: "+", weight: 0.65 },
          { label: `Load expected around ${o.clock}`, effect: "+", weight: 0.4 },
        ],
        owner: o.agent,
        nba: { title: "Have the AI Orchestrator plan the prevention", kind: "orchestrator", request: `Foresight predicts at ${Math.round(o.probability * 100)}%: ${o.title} on ${o.object}, likely by ${o.clock}. ${o.detail} Plan the preventive work for ${org} now so it does not happen, with who to call and who approves. Plan it now, do not ask me questions.` },
        auto: null,
        entity: { kind: "record", id: o.object },
        trend: null,
      }));
  }

  /** The building's IoT detections as predictions (the hotel, and any edition that runs the facility model). */
  #building() {
    let insights = [];
    try {
      insights = facility.view(false).insights.filter((d) => d.state === "open");
    } catch {
      insights = [];
    }
    const now = Date.now();
    // When it is expected: the earliest time its prediction gives ("in 9-14 days", "within 2-3 weeks"), else by severity.
    const horizonDays = (text) => {
      const m = /(?:in|within)\s+(\d+)(?:\s*[-–]\s*\d+)?\s+(hour|day|week|month)s?/i.exec(String(text ?? ""));
      if (!m) return null;
      const n = Number(m[1]);
      return { hour: n / 24, day: n, week: n * 7, month: n * 30 }[m[2].toLowerCase()];
    };
    return insights.map((d) => ({
      id: idOf(`facility:${d.id}`),
      source: `IoT · ${d.category ?? "building systems"}`,
      kind: d.id,
      severity: d.severity === "high" ? ((d.confidence ?? 0) >= 0.9 ? "critical" : "warning") : d.severity === "medium" ? "warning" : "watch",
      at: new Date(now + (horizonDays(d.prediction) ?? (d.severity === "high" ? 1 : d.severity === "medium" ? 2 : 5)) * DAY).toISOString(),
      title: d.title,
      detail: d.prediction ?? d.recommendation ?? "",
      probability: round(d.confidence ?? 0.7, 2),
      confidence: d.confidence ?? 0.7,
      impact: { services: null, clients: null, mrcQar: null, valueQar: d.valueQar ?? 0 },
      drivers: (d.evidence ?? []).slice(0, 4).map((e, i) => ({ label: e, effect: "+", weight: round(clamp(0.9 - i * 0.2, 0.2, 1), 2) })),
      owner: d.agent ?? "operations",
      nba: { title: d.action?.label ?? d.recommendation ?? "Act on it", kind: "facility", insightId: d.id, detail: d.recommendation ?? null },
      auto: { kind: "facility", insightId: d.id },
      entity: { kind: "asset", id: d.assetId },
      trend: d.trend ?? null,
    }));
  }

  // ---------- forecasts and anomalies ----------

  /** The business's own series, forecast with an 80% band, and the anomalies in their last 90 days. */
  async forecasts() {
    return this.#cached(`fc:${this.edition}`, 5 * MIN, () => (this.edition === "telecom" ? this.#telecomForecasts() : this.#hotelForecasts()));
  }

  #telecomForecasts() {
    const now = Date.now();
    const safe = (fn) => {
      try {
        return fn();
      } catch {
        return [];
      }
    };
    const tickets = safe(() => qnbn.tickets({ days: 92, limit: 100_000 }).items);
    const orders = safe(() => qnbn.orders({ limit: 100_000 }).items);
    const complaints = safe(() => qnbn.complaints({ days: 92, limit: 100_000 }).items);
    const incidents = safe(() => qnbn.incidents());
    const series = [
      dailyForecast({ id: "tickets", label: "Trouble tickets a day", unit: "tickets", ...daily(tickets, "openedAt", 90, now) }),
      dailyForecast({ id: "orders", label: "Service orders a day", unit: "orders", ...daily(orders, "orderedAt", 90, now) }),
      dailyForecast({ id: "complaints", label: "Complaints a day", unit: "complaints", ...daily(complaints, "openedAt", 90, now) }),
    ];
    // Each anomaly with the records of its day: the major incidents behind a spike, the client behind a batch of orders.
    const onDay = (list, field, day) => list.filter((x) => dohaDay(ms(x[field])) === day);
    const anomalies = series
      .flatMap((s) => s.anomalies)
      .map((a) => {
        let why = null;
        if (a.series === "tickets" || a.series === "complaints") {
          const mis = [...onDay(incidents, "openedAt", a.dayIndex), ...(a.series === "complaints" ? onDay(incidents, "openedAt", a.dayIndex - 1) : [])];
          why = mis.length ? mis.map((m) => `${m.id}: ${m.title ?? m.name ?? "major incident"}`).join(" · ") : a.direction === "up" ? "No major incident that day: a cluster of single faults" : "A quiet day";
        } else if (a.series === "orders") {
          const day = onDay(orders, "orderedAt", a.dayIndex);
          const by = {};
          for (const o of day) by[o.clientName ?? o.client] = (by[o.clientName ?? o.client] ?? 0) + 1;
          const top = Object.entries(by).sort((x, y) => y[1] - x[1])[0];
          why = top ? `${top[1]} of ${day.length} from ${top[0]}${top[1] >= 4 ? " (a batch order)" : ""}` : "No orders that day";
        }
        return { ...a, why };
      })
      .sort((x, y) => Math.abs(y.z) - Math.abs(x.z))
      .slice(0, 14);
    // Live readings far from their usual range, right now.
    const live = [];
    try {
      const sensors = networkTwin.live().sensors;
      const st = networkTwin.states({ segments: Object.keys(sensors).filter((k) => /^[A-Z]+-[A-Z]+-\d+$/.test(k)) });
      for (const seg of Object.values(st.segments)) {
        if (seg.das != null && seg.das > 40) live.push({ series: "DAS", label: `Acoustic activity on ${seg.id}`, value: seg.das, expected: 13, z: round((seg.das - 13) / 6, 1), why: seg.status === "at_risk" ? "Excavation near the duct (active alert)" : "Heavy machinery near the duct" });
        if (seg.lossDbPerKm != null && seg.lossDbPerKm > 0.32) live.push({ series: "OTDR", label: `Fibre loss on ${seg.id}`, value: seg.lossDbPerKm, expected: 0.23, z: round((seg.lossDbPerKm - 0.23) / 0.02, 1), why: seg.status === "degraded" ? "A splice or the duct is failing (active alert)" : "Loss above its usual band" });
      }
    } catch {
      // no live sensors
    }
    let revenue = null;
    try {
      const months = qnbn.revenue({ months: 12 });
      const ys = months.map((m) => m.mrc);
      const xs = ys.map((_, i) => i);
      const mx = mean(xs);
      const my = mean(ys);
      const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / Math.max(1, xs.reduce((s, x) => s + (x - mx) ** 2, 0));
      const sigma = std(ys.map((y, i) => y - (my + slope * (i - mx))));
      const last = months.at(-1).month;
      const next = (k) => {
        const [y, m] = last.split("-").map(Number);
        const d = new Date(Date.UTC(y, m - 1 + k, 1));
        return d.toISOString().slice(0, 7);
      };
      revenue = { label: "Monthly recurring revenue", unit: "QAR", history: months.map((m) => ({ t: m.month, value: m.mrc, credits: m.credits })), forecast: Array.from({ length: 6 }, (_, k) => { const v = my + slope * (ys.length + k - mx); const spread = 1.28 * sigma * Math.sqrt(1 + k * 0.25); return { t: next(k + 1), value: Math.round(v), lo: Math.round(v - spread), hi: Math.round(v + spread) }; }), growthPctYear: round(((slope * 12) / Math.max(1, my)) * 100, 1), method: "Linear trend over 12 months, 80% band" };
    } catch {
      revenue = null;
    }
    return { edition: "telecom", series: series.map(({ anomalies: _a, ...s }) => s), anomalies, live, revenue };
  }

  async #hotelForecasts() {
    let h = null;
    try {
      h = await executiveHistory.get();
    } catch {
      h = null;
    }
    const days = h?.days ?? [];
    if (days.length < 14) return { edition: this.edition, series: [], anomalies: [], live: [], revenue: null, note: "Not enough history yet" };
    const first = dohaDay(Date.parse(`${days[0].date}T12:00:00+03:00`));
    const make = (id, label, unit, key, { count = true, average = false } = {}) => dailyForecast({ id, label, unit, first, counts: days.map((d) => Number(d[key]) || 0), horizon: 28, count, average });
    const series = [make("occupancy", "Occupancy", "%", "occupancyPct", { count: false, average: true }), make("revenue", "Room revenue a day", "QAR", "roomRevenueQar", { count: false }), make("arrivals", "Arrivals a day", "guests", "arrivals"), make("missions", "AI missions a day", "missions", "aiMissions")];
    const anomalies = series.flatMap((s) => s.anomalies.map((a) => ({ ...a, why: null }))).sort((x, y) => Math.abs(y.z) - Math.abs(x.z)).slice(0, 10);
    return { edition: this.edition, source: h.label ?? h.source, series: series.map(({ anomalies: _a, ...s }) => s), anomalies, live: [], revenue: null };
  }

  // ---------- client health ----------

  /** Each B2B client's health (0-100), its drivers and its risk at renewal; the next best action for the weakest. */
  async health() {
    if (this.edition !== "telecom") return { edition: this.edition, items: [], note: "Client health reads the business-to-business records of the Telecommunications edition." };
    return this.#cached("health", 2 * MIN, () => {
      const items = [];
      let clients = [];
      try {
        clients = qnbn.clients().items ?? qnbn.clients();
      } catch {
        clients = [];
      }
      for (const base of clients) {
        let c = null;
        try {
          c = qnbn.client(base.id);
        } catch {
          c = null;
        }
        if (!c?.services) continue;
        const drivers = [];
        const pen = (label, points, kind) => {
          if (points >= 0.5) drivers.push({ label, points: round(points, 1), kind });
        };
        const avail = c.availability30 ?? 100;
        pen(`Availability ${avail}% over 30 days`, clamp((99.95 - avail) * 60, 0, 22), "quality");
        pen(`${c.p1} P1 fault${c.p1 === 1 ? "" : "s"} open`, (c.p1 ?? 0) * 9, "quality");
        pen(`${Math.max(0, (c.openTickets ?? 0) - (c.p1 ?? 0))} other open ticket${(c.openTickets ?? 0) - (c.p1 ?? 0) === 1 ? "" : "s"}`, Math.min(12, Math.max(0, (c.openTickets ?? 0) - (c.p1 ?? 0)) * 3), "quality");
        pen(`${c.sla?.breaches90 ?? 0} SLA breach${c.sla?.breaches90 === 1 ? "" : "es"} in 90 days (${qar(c.sla?.credits90 ?? 0)} credited)`, Math.min(18, (c.sla?.breaches90 ?? 0) * 6), "sla");
        const open = (c.complaints ?? []).filter((x) => x.open);
        const escalated = open.filter((x) => x.escalation);
        pen(`${open.length} open complaint${open.length === 1 ? "" : "s"}${escalated.length ? `, ${escalated.length} escalated` : ""}`, Math.min(22, open.length * 6 + escalated.length * 8), "care");
        const disputes = (c.disputes ?? []).filter((x) => x.open ?? !/resolved|closed|withdrawn/i.test(String(x.status ?? "")));
        pen(`${disputes.length} billing dispute${disputes.length === 1 ? "" : "s"} open`, Math.min(16, disputes.length * 8), "billing");
        if ((c.overdueQar ?? 0) > 0) pen(`${qar(c.overdueQar)} overdue`, clamp((c.overdueQar / Math.max(1, c.mrcQar)) * 8, 2, 12), "billing");
        const pipeline = (c.opportunities ?? []).filter((o) => !/won|lost|closed/i.test(String(o.stage ?? o.status ?? "")));
        const expansion = [...((c.openOrders ?? 0) > 0 ? [`${c.openOrders} order${c.openOrders === 1 ? "" : "s"} in delivery`] : []), ...(pipeline.length ? [`${pipeline.length} opportunit${pipeline.length === 1 ? "y" : "ies"} in the pipeline`] : [])];
        const bonus = ((c.openOrders ?? 0) > 0 ? 4 : 0) + (pipeline.length ? 3 : 0);
        const health = Math.round(clamp(100 - drivers.reduce((s, d) => s + d.points, 0) + bonus, 0, 100));
        const churnRisk = round(1 / (1 + Math.exp((health - 45) / 8)), 2);
        drivers.sort((a, b) => b.points - a.points);
        const top = drivers[0];
        const name = c.short ?? c.name;
        const nba = !top
          ? null
          : top.kind === "care"
            ? { title: `Close ${name}'s open complaints this week`, kind: "orchestrator", request: `Layla: ${name} has ${open.length} open complaint${open.length === 1 ? "" : "s"}${escalated.length ? `, ${escalated.length} escalated` : ""}. Call their contact today with the root causes and fixes, update each complaint and send a written summary; tell me what they need to stay with us.` }
            : top.kind === "billing"
              ? { title: `Settle ${name}'s billing`, kind: "orchestrator", request: `Amira: ${name} has ${disputes.length ? `${disputes.length} open billing dispute${disputes.length === 1 ? "" : "s"}` : ""}${disputes.length && c.overdueQar ? " and " : ""}${c.overdueQar ? `${qar(c.overdueQar)} overdue` : ""}. Propose a fair settlement or a payment plan within your limit, and ask the finance manager to approve anything above it.` }
              : { title: `Book a service review with ${name}`, kind: "orchestrator", request: `Lina: ${name}'s service has slipped (${drivers.slice(0, 2).map((d) => d.label.toLowerCase()).join("; ")}). Book a service review with their account manager ${c.accountManager ?? ""} next week: the faults, the repair times, and a diverse-route offer for their critical links.`.replace("  ", " ") };
        items.push({ id: c.id, name: c.name, short: c.short, sector: c.sector, sla: c.sla?.profile ?? null, services: c.services, critical: c.critical ?? 0, mrcQar: c.mrcQar, accountManager: c.accountManager ?? null, health, tier: health >= 85 ? "healthy" : health >= 70 ? "watch" : "at risk", churnRisk, annualAtRiskQar: Math.round((c.mrcQar ?? 0) * 12 * churnRisk), drivers, expansion, nba });
      }
      items.sort((a, b) => a.health - b.health || b.mrcQar - a.mrcQar);
      const count = (tier) => items.filter((x) => x.tier === tier).length;
      return { edition: "telecom", items, summary: { clients: items.length, healthy: count("healthy"), watch: count("watch"), atRisk: count("at risk"), revenueAtRiskQar: items.reduce((s, x) => s + x.annualAtRiskQar, 0), averageHealth: Math.round(mean(items.map((x) => x.health))) } };
    });
  }

  // ---------- how well the models did ----------

  async scorecard() {
    const fc = await this.forecasts();
    const models = fc.series.filter((s) => s.backtest).map((s) => ({ id: `forecast:${s.id}`, name: `${s.label} · ${s.backtest.weeks.length}-week rolling backtest`, kind: "forecast", headline: `${s.backtest.mapePct}% error on normal weeks`, versus: s.backtest.naivePct != null ? `Naive (last week repeated): ${s.backtest.naivePct}%` : null, better: s.backtest.naivePct != null ? s.backtest.mapePct < s.backtest.naivePct : null, detail: `Each week forecast from only the days before it; ${s.backtest.bandCoveragePct}% of the days inside the 80% band${s.backtest.incidentDays ? `; ${s.backtest.incidentDays} incident day${s.backtest.incidentDays === 1 ? "" : "s"} scored apart (no history forecasts a cut)` : ""}${s.backtest.note ? `; ${s.backtest.note}` : ""}`, weeks: s.backtest.weeks }));
    if (this.edition === "telecom") {
      const bands = this.#strikeBands();
      if (bands) {
        const permits = bands.reduce((s, b) => s + b.permits, 0);
        const strikes = bands.reduce((s, b) => s + b.strikes, 0);
        const separates = bands[2].ratePct > bands[0].ratePct * 1.5;
        models.push({ id: "risk:dig", name: "Excavation strike risk · last 120 days", kind: "risk", headline: `${permits} permits scored, ${strikes} ended in third-party damage (${round((strikes / Math.max(1, permits)) * 100, 0)}%)`, detail: separates ? `High-risk works struck ${round(bands[2].ratePct / Math.max(0.5, bands[0].ratePct), 1)} times as often as low-risk ones` : `Learned: the permits' risk score does not separate strikes (${bands.map((b) => `${b.ratePct}%`).join(", ")}), so Foresight now quotes each band's observed strike rate instead of the score`, bands: bands.map(({ rate: _r, ...b }) => ({ ...b, usedPct: round(_r * 100, 0) })) });
      }
    }
    const resolved = this.#state.ledger.filter((x) => x.outcome === 0 || x.outcome === 1);
    const brier = resolved.length ? mean(resolved.map((x) => (x.probability - x.outcome) ** 2)) : null;
    models.push({ id: "ledger", name: "Foresight's own record", kind: "ledger", headline: resolved.length ? `${resolved.filter((x) => x.outcome === 1).length} of ${resolved.length} predictions came true` : "Scoring starts as predictions come due", detail: brier != null ? `Brier score ${round(brier, 3)} (0 is perfect, 0.25 a coin toss)` : "Each prediction is checked against what happened once its time has passed", recent: resolved.slice(-10).reverse() });
    return { edition: this.edition, models };
  }

  /** New predictions go into the ledger once, with the probability given at the time. */
  #remember(items) {
    const known = new Set(this.#state.ledger.map((x) => x.id));
    let added = 0;
    for (const x of items) {
      if (known.has(x.id)) continue;
      this.#state.ledger.push({ id: x.id, kind: x.kind, title: x.title, at: x.at, probability: x.probability, severity: x.severity, firstSeen: new Date().toISOString(), entity: x.entity ?? null, outcome: null });
      this.emit("prediction", x);
      added++;
    }
    if (added) {
      this.#state.ledger = this.#state.ledger.slice(-300);
      this.#save();
    }
  }

  /** Predictions whose time has come are checked against what happened (the twin's history, the records). */
  async #evaluate() {
    const now = Date.now();
    let changed = false;
    let history = null;
    for (const x of this.#state.ledger.filter((e) => e.outcome == null && ms(e.at) < now - 30 * MIN)) {
      const at = ms(x.at);
      let outcome = null;
      let actual = null;
      try {
        if (x.kind === "decc-capacity" || x.kind === "cooling-margin") {
          history ??= businessTwin.timeline().history;
          const near = history.reduce((b, p) => (!b || Math.abs(ms(p.t) - at) < Math.abs(ms(b.t) - at) ? p : b), null);
          if (near && Math.abs(ms(near.t) - at) <= 20 * MIN) {
            actual = x.kind === "decc-capacity" ? near.deccUtilPct : near.marginPct;
            outcome = x.kind === "decc-capacity" ? (actual >= 72 ? 1 : 0) : actual <= 18 ? 1 : 0;
          } else if (now - at > DAY) outcome = "expired";
        } else if (x.kind === "sla-breach" && x.entity?.id) {
          const t = qnbn.ticket(x.entity.id);
          if (t?.status === "resolved") outcome = t.breach ? 1 : 0;
        } else if (x.kind === "order-late" && x.entity?.id) {
          const o = qnbn.order(x.entity.id);
          if (o && (o.status !== "open" || now > ms(o.committedAt))) outcome = o.onTime === false || (o.status === "open" && now > ms(o.committedAt)) ? 1 : 0;
        } else if (x.kind === "dig" && now - at > DAY) {
          const hit = qnbn.tickets({ days: 3, limit: 1000 }).items.some((t) => t.cause === "excavation" && t.segment === x.entity?.id && ms(t.openedAt) >= at - HOUR);
          outcome = hit ? 1 : 0;
        } else if (now - at > 7 * DAY) outcome = "n/a";
      } catch {
        outcome = null;
      }
      if (outcome != null) {
        Object.assign(x, { outcome, actual, checkedAt: new Date().toISOString() });
        changed = true;
      }
    }
    if (changed) await this.#save();
  }

  // ---------- acting on predictions ----------

  autopilotView() {
    return { ...this.#state.autopilot, halted: Boolean(guardrails.halted), acted: Object.keys(this.#state.acted).length, log: this.#state.log.slice(0, 15) };
  }

  async setAutopilot({ enabled, minProbability } = {}, { by = null } = {}) {
    const a = this.#state.autopilot;
    if (enabled !== undefined) a.enabled = Boolean(enabled);
    if (minProbability !== undefined) {
      const p = Number(minProbability);
      if (!Number.isFinite(p) || p < 0.3 || p > 0.95) throw Object.assign(new Error("The threshold is a probability between 0.3 and 0.95"), { status: 400 });
      a.minProbability = round(p, 2);
    }
    Object.assign(a, { by, at: new Date().toISOString() });
    this.#log({ title: a.enabled ? `Autopilot on: agents act on predictions at ${Math.round(a.minProbability * 100)}% or more` : "Autopilot off: people decide", outcome: "policy", by });
    this.#memo.clear();
    await this.#save();
    return this.autopilotView();
  }

  #log(entry) {
    this.#state.log = [{ at: new Date().toISOString(), ...entry }, ...this.#state.log].slice(0, 60);
    this.emit("log", this.#state.log[0]);
  }

  async #execute(x, how, { by }) {
    if (how.kind === "effect") return businessTwin.preempt(how.effect, { title: how.title, by, why: x.title });
    if (how.kind === "runbook") return businessTwin.startRunbook(how.runbook, how.text ?? `FORESIGHT · ${x.title}. ${x.detail}`, by);
    if (how.kind === "maintenance") return businessTwin.maintain(how.signalId);
    if (how.kind === "facility") {
      const r = await facility.act(how.insightId, { trigger: by?.includes("autopilot") ? "autonomy" : "operator" });
      return { missionId: r?.workflow?.id ?? null, statusText: r?.existing ? "A mission is already on it" : "Mission started" };
    }
    return null;
  }

  async #autopilotTick() {
    const a = this.#state.autopilot;
    if (!a.enabled || this.#busy || guardrails.halted) return;
    this.#busy = true;
    try {
      const { items } = await this.predictions();
      for (const x of items) {
        if (!x.auto || this.#state.acted[x.id] || !["critical", "warning"].includes(x.severity) || x.probability < a.minProbability) continue;
        let level = { act: "act", level: "autonomous" };
        try {
          level = agentAccess.autonomy(x.owner);
        } catch {
          // an agent outside the team acts as autonomous
        }
        if (level.act !== "act") {
          this.#state.acted[x.id] = { at: new Date().toISOString(), outcome: "held" };
          this.#log({ id: x.id, title: x.title, agent: x.owner, outcome: "held", reason: `${nameOf(x.owner)} is ${level.level}: a person decides` });
          continue;
        }
        const by = `${nameOf(x.owner)} (Foresight autopilot)`;
        const result = await this.#execute(x, x.auto, { by });
        this.#state.acted[x.id] = { at: new Date().toISOString(), outcome: "acted", by, missionId: result?.missionId ?? null };
        this.#log({ id: x.id, title: x.title, agent: x.owner, outcome: "acted", reason: `${Math.round(x.probability * 100)}% likely, ${x.severity}: ${x.auto.kind === "effect" ? x.auto.title : x.auto.kind === "runbook" ? `runbook “${x.auto.runbook}”` : "predictive-maintenance mission"}`, missionId: result?.missionId ?? null });
      }
      this.#memo.clear();
      await this.#save();
    } finally {
      this.#busy = false;
    }
  }

  /** A person acts on a prediction: its runbook or mission starts, or the console opens the what-if or the AI Orchestrator. */
  async act(id, { by = null } = {}) {
    const { items } = await this.predictions();
    const x = items.find((p) => p.id === id);
    if (!x) throw Object.assign(new Error("That prediction is no longer current"), { status: 404 });
    if (x.nba.kind === "whatif") return { open: "whatif", scenario: x.nba.scenario, prediction: x };
    if (x.nba.kind === "orchestrator") return { open: "orchestrator", request: x.nba.request, prediction: x };
    const how = x.nba.kind === "facility" ? { kind: "facility", insightId: x.nba.insightId } : x.nba.kind === "maintenance" ? { kind: "maintenance", signalId: x.nba.signalId } : { kind: "runbook", runbook: x.nba.runbook, text: x.nba.text };
    const result = await this.#execute(x, how, { by });
    this.#state.acted[x.id] = { at: new Date().toISOString(), outcome: "acted", by, missionId: result?.missionId ?? null };
    this.#log({ id: x.id, title: x.title, agent: x.owner, outcome: "acted", reason: `${by ?? "A person"} started it`, missionId: result?.missionId ?? null });
    this.#memo.clear();
    await this.#save();
    return { started: result, prediction: { ...x, acted: this.#state.acted[x.id] } };
  }

  /** Everything the Foresight page shows. */
  async view() {
    const [predictions, forecasts, health, scorecard] = await Promise.all([this.predictions(), this.forecasts(), this.health(), this.scorecard()]);
    return { edition: this.edition, at: new Date().toISOString(), predictions, forecasts, health, scorecard, autopilot: this.autopilotView() };
  }

  /** Everything back to how a demo starts. */
  async reset() {
    this.#state = { ...this.#state, acted: {}, log: [], autopilot: { ...this.#state.autopilot, enabled: false } };
    this.#memo.clear();
    await this.#save();
  }
}

export const foresight = new Foresight();
