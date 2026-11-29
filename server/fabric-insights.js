// What the app reads back from Microsoft Fabric: the AI detections' 7-day trends (daily averages in the Eventhouse), each
// asset's last 7 days, the hotel's 90 days of KPIs, and the history the AI facility analyst compares today with.
import { config } from "./config.js";
import { ASSET_IDS } from "./facility-assets.js";
import { facility } from "./facility.js";
import { fabric, fabricLinks } from "./fabric.js";

// The detections whose evidence is a sensor's daily trend: [asset, metric, digits].
const STORY_METRICS = {
  "chiller-2-bearing": ["chiller-2", "vibration", 1],
  "diesel-autonomy": ["diesel", "level", 0],
  "riser-leak": ["water-roof", "night", 2],
  "lift-3-door": ["lifts", "close", 1],
  "wifi-floor8": ["wifi", "retries", 0],
  "energy-setpoint": ["chiller-1", "efficiency", 3],
};
// What the analyst compares today with.
const ANALYST_METRICS = ["chiller-1.vibration", "chiller-2.vibration", "chiller-3.vibration", "chiller-2.bearing", "chiller-1.efficiency", "chiller-2.efficiency", "diesel.level", "water-roof.night", "lifts.close", "wifi.retries", "energy.load", "solar.kw", "kitchen.cr1", "air.ballroom"];
const TABLE_LIST = "Telemetry, PlantState, Detections, MissionEvents, Missions, Conversations, Messages, CheckIns, DailyKpis, Assets";
// Another edition's database (QNBN's NetworkOps) has no building sensors or hotel days: those reads are skipped there.
const TELECOM_LIST = ["FibreTelemetry", "NetworkAlarms", "TroubleTickets", "MajorIncidents", "ServiceOrders", "Services", "Revenue", "DigPermits", "FieldJobs", "Missions", "MissionEvents", "Conversations", "Messages"];
const hotelData = () => fabric.has("Telemetry");
const round = (v, digits = 0) => (v == null ? null : Math.round(v * 10 ** digits) / 10 ** digits);
const list = (keys) => keys.map((k) => `"${k}"`).join(", ");

/** One cached value per key: fresh for `ttlMs`, one query at a time, the last good value kept when Fabric fails. */
function cached(ttlMs, load) {
  const entries = new Map();
  return async (key = "") => {
    const entry = entries.get(key);
    if (entry?.value && Date.now() - entry.at < ttlMs) return entry.value;
    if (entry?.pending) return entry.pending;
    const pending = load(key)
      .then((value) => {
        entries.set(key, { value, at: Date.now() });
        return value;
      })
      .catch((error) => {
        entries.set(key, { ...entry, pending: null });
        if (entry?.value) return entry.value;
        throw error;
      });
    entries.set(key, { ...entry, pending });
    return pending;
  };
}

class FabricInsights {
  lastError = null;

  start() {
    if (!fabric.enabled) return;
    facility.useHistory(() => this.analystHistory());
    const refresh = () =>
      this.#refreshTrends().then(
        () => (this.lastError = null),
        (error) => {
          this.lastError = error.message.slice(0, 300);
          console.error("[fabric] could not read the 7-day trends:", error.message);
        },
      );
    refresh();
    setInterval(refresh, 10 * 60_000).unref();
  }

  /** Daily averages of the sensors behind the AI's detections (the last six full days): the twin shows them as the trends. */
  async #refreshTrends() {
    if (!hotelData()) return;
    const keys = Object.values(STORY_METRICS).map(([asset, metric]) => `${asset}.${metric}`);
    const rows = await fabric.query(
      `let today = HotelDayStart(); HotelTelemetry() | where Timestamp >= today - 6d and Timestamp < today | extend Key = strcat(AssetId, ".", Metric) | where Key in (${list(keys)}) | summarize Value = avg(Value) by Key, Day = startofday(Timestamp + 3h) | order by Day asc`,
    );
    const byKey = {};
    for (const r of rows) (byKey[r.Key] ??= []).push(r.Value);
    const trends = {};
    for (const [id, [asset, metric, digits]] of Object.entries(STORY_METRICS)) {
      const points = byKey[`${asset}.${metric}`];
      if (points?.length >= 6) trends[id] = { asset, metric, points: points.slice(-6).map((v) => round(v, digits)) };
    }
    facility.useTrends(trends, { source: "Microsoft Fabric", database: fabric.database });
  }

  #totals = cached(60_000, async () => {
    const list = hotelData() ? TABLE_LIST : TELECOM_LIST.filter((t) => fabric.has(t)).join(", ");
    if (!list) return { at: new Date().toISOString(), rows: 0, live: 0, tables: [], history: null };
    const [tables, history] = await Promise.all([
      fabric.query(`union withsource=Table ${list} | summarize Rows = count(), Live = countif(Source == "live"), History = countif(Source in ("history", "registry")) by Table | order by Rows desc`),
      hotelData() ? fabric.query(`HotelKpis() | summarize Days = dcount(Date), From = min(Date), To = max(Date)`) : fabric.query(`NetTickets() | summarize Days = dcount(startofday(Timestamp + 3h)), From = min(Timestamp), To = max(Timestamp)`).catch(() => []),
    ]);
    return { at: new Date().toISOString(), rows: tables.reduce((sum, t) => sum + t.Rows, 0), live: tables.reduce((sum, t) => sum + t.Live, 0), tables, history: history[0] ?? null };
  });

  /** For the app's Fabric card: what is in the Eventhouse, the live stream and the links into Fabric. */
  async status() {
    const base = { enabled: fabric.enabled, workspace: config.fabric.workspaceName || null, database: fabric.database || null, links: fabricLinks(), stream: fabric.stats };
    if (!fabric.enabled) return base;
    try {
      return { ...base, totals: await this.#totals(), error: this.lastError };
    } catch (error) {
      return { ...base, totals: null, error: error.message.slice(0, 300) };
    }
  }

  #asset = cached(5 * 60_000, async (id) => {
    if (!hotelData()) return { assetId: id, hours: 0, rows: 0, metrics: [], source: `Microsoft Fabric · ${fabric.database} (no building sensors in this database)`, at: new Date().toISOString() };
    const rows = await fabric.query(`HotelTelemetry() | where AssetId == "${id}" and Timestamp > ago(7d) | summarize Value = avg(Value) by Metric, Label, Unit, Timestamp = bin(Timestamp, 1h) | order by Timestamp asc`);
    const metrics = new Map();
    for (const r of rows) {
      const m = metrics.get(r.Metric) ?? { key: r.Metric, label: r.Label, unit: r.Unit, points: [] };
      m.points.push(round(r.Value, 3));
      metrics.set(r.Metric, m);
    }
    const series = [...metrics.values()].map((m) => ({ ...m, min: Math.min(...m.points), max: Math.max(...m.points), avg: round(m.points.reduce((s, v) => s + v, 0) / m.points.length, 3) }));
    return { assetId: id, hours: series[0]?.points.length ?? 0, rows: rows.length, metrics: series, source: `Microsoft Fabric · ${fabric.database}`, at: new Date().toISOString() };
  });

  /** An asset's last 7 days, hourly averages per metric. */
  asset(id) {
    if (!ASSET_IDS.has(id)) throw Object.assign(new Error("Unknown asset"), { status: 404 });
    return this.#asset(id);
  }

  /** The hotel's days in the Eventhouse: occupancy, the AI workforce, self check-ins, energy and maintenance. */
  kpis = cached(10 * 60_000, async () => {
    const rows = !fabric.has("DailyKpis") ? [] : await fabric.query(
      "HotelKpis() | order by Date asc | project Date, OccupancyPct, Arrivals, AiMissions, AiConversations, StaffHoursReturned, SelfCheckIns, PositiveSentimentPct, EnergyKwh, SolarKwh, GridCostQar, Detections, WorkOrders",
    );
    const sum = (key, from, to) => rows.slice(from, to).reduce((s, r) => s + (r[key] ?? 0), 0);
    const first = rows.slice(0, 30);
    const last = rows.slice(-30);
    return {
      days: rows.length,
      from: rows[0]?.Date ?? null,
      to: rows.at(-1)?.Date ?? null,
      series: Object.fromEntries(["OccupancyPct", "AiMissions", "AiConversations", "StaffHoursReturned", "SelfCheckIns", "EnergyKwh", "PositiveSentimentPct"].map((k) => [k, rows.map((r) => r[k] ?? 0)])),
      totals: { missions: sum("AiMissions"), conversations: sum("AiConversations"), staffHours: round(sum("StaffHoursReturned")), selfCheckIns: sum("SelfCheckIns"), arrivals: sum("Arrivals"), workOrders: sum("WorkOrders"), energyMwh: round(sum("EnergyKwh") / 1000, 1) },
      change: {
        missionsPerDay: [round(sum("AiMissions", 0, 30) / Math.max(1, first.length), 1), round(sum("AiMissions", -30) / Math.max(1, last.length), 1)],
        staffHoursPerDay: [round(sum("StaffHoursReturned", 0, 30) / Math.max(1, first.length), 1), round(sum("StaffHoursReturned", -30) / Math.max(1, last.length), 1)],
        selfCheckInShare: [round((sum("SelfCheckIns", 0, 30) / Math.max(1, sum("Arrivals", 0, 30))) * 100, 1), round((sum("SelfCheckIns", -30) / Math.max(1, sum("Arrivals", -30))) * 100, 1)],
      },
      source: `Microsoft Fabric · ${fabric.database}`,
    };
  });

  /** History for the AI facility analyst: 30-day baselines of the key sensors, past incidents and the hotel's days. */
  analystHistory = cached(5 * 60_000, async () => {
    if (!hotelData()) return { source: `Microsoft Fabric Eventhouse · ${fabric.database}`, rows: null, days: null, sensors30d: [], pastIncidents: [], last30Days: null };
    const [metrics, incidents, baseline, totals] = await Promise.all([
      fabric.query(
        `let today = HotelDayStart(); let d = startofday(today + 3h); HotelTelemetry() | where Timestamp >= today - 30d and Timestamp < today | extend Key = strcat(AssetId, ".", Metric) | where Key in (${list(ANALYST_METRICS)}) | summarize Day = avg(Value) by Key, Unit, D = startofday(Timestamp + 3h) | summarize Avg30d = round(avg(Day), 3), Min30d = round(min(Day), 3), Max30d = round(max(Day), 3), WeekAgo = round(take_anyif(Day, D == d - 7d), 3), Yesterday = round(take_anyif(Day, D == d - 1d), 3) by Key, Unit`,
      ),
      fabric.query(
        `HotelDetections() | where Timestamp >= HotelDayStart() - 90d | summarize arg_max(Timestamp, *) by DetectionId, MissionId | where State in ("resolved", "scheduled") | summarize Times = count(), ValueQar = sum(ValueQar), Last = max(Timestamp) by Category, Title | extend DaysAgo = datetime_diff("day", now(), Last) | top 10 by Last desc | project Category, Title, Times, ValueQar, DaysAgo`,
      ),
      fabric.query(
        `let d = startofday(now() + 3h); HotelKpis() | where Date >= d - 30d and Date < d | summarize Days = count(), AvgEnergyKwh = round(avg(EnergyKwh)), YesterdayEnergyKwh = take_anyif(EnergyKwh, Date == d - 1d), AvgSolarKwh = round(avg(SolarKwh)), AvgOccupancyPct = round(avg(OccupancyPct), 1), Missions = sum(AiMissions), WorkOrders = sum(WorkOrders), Detections = sum(Detections), StaffHoursReturned = round(sum(StaffHoursReturned))`,
      ),
      this.#totals().catch(() => null),
    ]);
    return { source: `Microsoft Fabric Eventhouse · ${fabric.database}`, rows: totals?.rows ?? null, days: totals?.history?.Days ?? null, sensors30d: metrics, pastIncidents: incidents, last30Days: baseline[0] ?? null };
  });
}

export const fabricInsights = new FabricInsights();
