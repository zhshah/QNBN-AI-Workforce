/**
 * The AI's trend models for predictive maintenance: pure functions over a metric's recent readings (daily averages plus
 * the live value). A weighted linear trend gives the rate of change, the days left until the failure threshold
 * (remaining useful life), the probability of failing inside the planning window, a 0-100 health score, how unusual
 * today is against the asset's own baseline, and a forecast with a confidence band.
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, d = 2) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

/** Weighted least squares y = a + b·x (recent points weigh more). Returns slope, intercept, r², residual spread. */
export function linearFit(points, { halfLife = 4 } = {}) {
  const n = points.length;
  if (n < 2) return { slope: 0, intercept: points[0]?.y ?? 0, r2: 0, sigma: 0, n };
  const lastX = Math.max(...points.map((p) => p.x));
  const weights = points.map((p) => 0.5 ** ((lastX - p.x) / halfLife));
  const sw = weights.reduce((s, w) => s + w, 0);
  const mx = points.reduce((s, p, i) => s + weights[i] * p.x, 0) / sw;
  const my = points.reduce((s, p, i) => s + weights[i] * p.y, 0) / sw;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  points.forEach((p, i) => {
    sxx += weights[i] * (p.x - mx) ** 2;
    sxy += weights[i] * (p.x - mx) * (p.y - my);
    syy += weights[i] * (p.y - my) ** 2;
  });
  const slope = sxx ? sxy / sxx : 0;
  const intercept = my - slope * mx;
  const ssRes = points.reduce((s, p, i) => s + weights[i] * (p.y - (intercept + slope * p.x)) ** 2, 0);
  const r2 = syy ? clamp(1 - ssRes / syy, 0, 1) : 0;
  return { slope, intercept, r2, sigma: Math.sqrt(ssRes / sw), n };
}

const mean = (list) => (list.length ? list.reduce((s, v) => s + v, 0) / list.length : 0);
const std = (list) => {
  if (list.length < 2) return 0;
  const m = mean(list);
  return Math.sqrt(list.reduce((s, v) => s + (v - m) ** 2, 0) / (list.length - 1));
};

/**
 * Predicts one metric. `daily` = daily averages, oldest first (x = -n..-1 days), `current` = today's live value;
 * `base` is the healthy level, `threshold` the level at which the asset fails (higher is worse unless `lowerIsWorse`).
 * `windowDays` is the planning window the failure probability refers to.
 */
export function predict({ daily, current, base, threshold, lowerIsWorse = false, windowDays = 14, recentDays = 7, baselineDays = 21 }) {
  const sign = lowerIsWorse ? -1 : 1;
  const series = [...daily.map((y, i) => ({ x: i - daily.length, y })), { x: 0, y: current }];
  const recent = series.slice(-(recentDays + 1));
  const fit = linearFit(recent);
  const towards = fit.slope * sign;
  const margin = (threshold - current) * sign;
  const span = Math.abs(threshold - base) || 1;
  const health = round(clamp(100 * (1 - ((current - base) * sign) / span), 0, 100), 0);
  let rulDays = null;
  if (margin <= 0) rulDays = 0;
  else if (towards > span * 0.004) rulDays = margin / towards;
  // How sure the trend is: a clean fit over enough days; never certain.
  const confidence = round(clamp(0.5 + 0.47 * fit.r2 * Math.min(1, recent.length / 7), 0.5, 0.97), 2);
  // Probability of reaching the threshold inside the window: logistic around the days left, wider when less certain.
  let failureProb;
  if (rulDays === 0) failureProb = 0.99;
  else if (rulDays == null) failureProb = clamp(0.03 + ((100 - health) / 100) * 0.12, 0.01, 0.2);
  else {
    const spread = Math.max(1, rulDays * (0.18 + (1 - fit.r2) * 0.4));
    failureProb = 1 / (1 + Math.exp((rulDays - windowDays) / spread));
  }
  // How unusual today is against the earlier days (the asset's own baseline), in standard deviations.
  const earlier = daily.slice(0, Math.max(0, daily.length - recentDays)).slice(-baselineDays);
  const sd = std(earlier);
  const z = sd > 0 ? ((current - mean(earlier)) / sd) * sign : null;
  // Forecast with a band that widens with the horizon.
  const horizon = Math.min(21, Math.max(7, rulDays != null ? Math.ceil(rulDays) + 3 : 14));
  const forecast = Array.from({ length: horizon }, (_, i) => {
    const d = i + 1;
    const value = fit.intercept + fit.slope * d;
    const band = (fit.sigma + Math.abs(fit.slope) * 0.15 * d) * 1.96;
    return { day: d, value: round(value, 3), low: round(value - band, 3), high: round(value + band, 3) };
  });
  return {
    trendPerDay: round(fit.slope, 4),
    rulDays: rulDays == null ? null : round(rulDays, 1),
    failureProb: round(clamp(failureProb, 0, 1), 3),
    health,
    confidence,
    z: round(z, 2),
    r2: round(fit.r2, 3),
    forecast,
  };
}

/** Watch / alert state from a prediction: alert when failure is likely inside the window or the asset is past its limit. */
export function stateOf(p) {
  if (p.rulDays === 0 || p.failureProb >= 0.6 || p.health <= 25) return "alert";
  if (p.failureProb >= 0.2 || p.health <= 60 || (p.z != null && p.z >= 4 && p.health <= 85)) return "watch";
  return "ok";
}
