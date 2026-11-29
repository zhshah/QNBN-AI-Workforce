import { config } from "./config.js";
import { hotelToday } from "./crm.js";
import { fabric, fabricLinks } from "./fabric.js";
import { historyRows } from "./fabric-history.js";
import { HOTEL_UTC_OFFSET_H } from "./fabric-schema.js";

/**
 * The executive overview's last 30 hotel days: the daily KPIs read back from the Microsoft Fabric Eventhouse with one
 * fixed KQL query (nothing from the request reaches it), or, when Fabric is not configured or cannot be read, the same
 * record's deterministic model (server/fabric-history.js, the generator the Eventhouse was filled from). Cached for five
 * minutes; after a failed read the model stands in for a minute before Fabric is asked again.
 */

const DAYS = 30;
const TTL_MS = 5 * 60_000;
const RETRY_MS = 60_000;
// A good Fabric answer is kept through short outages instead of switching the chart to the model.
const STALE_MS = 60 * 60_000;
const LOG_MS = 10 * 60_000;

// DailyKpis column -> response field, and the decimals kept.
const FIELDS = {
  OccupancyPct: ["occupancyPct", 1],
  RoomsSold: ["roomsSold", 0],
  AdrQar: ["adrQar", 0],
  RevParQar: ["revparQar", 0],
  RoomRevenueQar: ["roomRevenueQar", 0],
  Arrivals: ["arrivals", 0],
  Departures: ["departures", 0],
  AiConversations: ["aiConversations", 0],
  AiMissions: ["aiMissions", 0],
  CallMinutes: ["callMinutes", 0],
  Messages: ["messages", 0],
  SelfCheckIns: ["selfCheckIns", 0],
  StaffHoursReturned: ["staffHoursReturned", 1],
  PositiveSentimentPct: ["positiveSentimentPct", 1],
  EnergyKwh: ["energyKwh", 0],
  SolarKwh: ["solarKwh", 0],
  Detections: ["detections", 0],
  WorkOrders: ["workOrders", 0],
};
const COLUMNS = Object.keys(FIELDS);

/** The query the overview runs: HotelKpis() is the history (shifted to end yesterday) plus today's live rows. */
export const EXECUTIVE_KQL = [
  `let today = startofday(now() + ${HOTEL_UTC_OFFSET_H}h);`,
  "HotelKpis()",
  `| where Date >= today - ${DAYS}d and Date < today`,
  `| summarize arg_max(Date, ${COLUMNS.join(", ")}) by Day = format_datetime(Date, "yyyy-MM-dd")`,
  `| project Day, ${COLUMNS.join(", ")}`,
  "| order by Day asc",
].join("\n");

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const round = (value, digits = 0) => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Math.round(Number(value) * 10 ** digits) / 10 ** digits);
const dayRow = (date, row) => ({ date, ...Object.fromEntries(COLUMNS.map((column) => [FIELDS[column][0], round(row[column], FIELDS[column][1])])) });

function summarise(days) {
  const values = (key) => days.map((d) => d[key]).filter((v) => v != null);
  const sum = (key, digits = 0) => round(values(key).reduce((s, v) => s + v, 0), digits);
  const avg = (key, digits = 0) => {
    const list = values(key);
    return list.length ? round(list.reduce((s, v) => s + v, 0) / list.length, digits) : null;
  };
  return {
    totals: {
      roomRevenueQar: sum("roomRevenueQar"),
      arrivals: sum("arrivals"),
      departures: sum("departures"),
      aiConversations: sum("aiConversations"),
      aiMissions: sum("aiMissions"),
      selfCheckIns: sum("selfCheckIns"),
      staffHoursReturned: sum("staffHoursReturned", 1),
      callMinutes: sum("callMinutes"),
      messages: sum("messages"),
      energyKwh: sum("energyKwh"),
      detections: sum("detections"),
      workOrders: sum("workOrders"),
    },
    averages: {
      occupancyPct: avg("occupancyPct", 1),
      adrQar: avg("adrQar"),
      revparQar: avg("revparQar"),
      roomRevenueQar: avg("roomRevenueQar"),
      arrivals: avg("arrivals"),
      departures: avg("departures"),
      aiConversations: avg("aiConversations"),
      aiMissions: avg("aiMissions"),
      staffHoursReturned: avg("staffHoursReturned", 1),
      positiveSentimentPct: avg("positiveSentimentPct", 1),
    },
  };
}

let model = null;
/** The 30 days before `anchor` from the generator the Eventhouse was filled from (90 days, as the backfill does). */
function modelDays(anchor) {
  if (model?.anchor === anchor) return model.days;
  const days = [];
  for (const [table, row] of historyRows({ anchorDay: anchor, days: 90, stepMin: 1440, raw: true })) {
    if (table === "DailyKpis") days.push(dayRow(String(row.Date).slice(0, 10), row));
  }
  model = { anchor, days: days.slice(-DAYS) };
  return model.days;
}

class ExecutiveHistory {
  #cache = null;
  #loading = null;
  #loggedAt = 0;

  /** The last 30 days, as the overview's Fabric chart shows them. */
  get() {
    const anchor = hotelToday();
    const c = this.#cache;
    if (c && c.anchor === anchor && Date.now() < c.until) return Promise.resolve(c.value);
    this.#loading ??= this.#load(anchor).finally(() => (this.#loading = null));
    return this.#loading;
  }

  async #load(anchor) {
    const previous = this.#cache?.anchor === anchor && this.#cache.value.source === "fabric" ? this.#cache : null;
    let note;
    // Another edition's own database (NetworkOps) has no hotel days: the hotel model stands in until the hotel's is read again.
    if (fabric.enabled && fabric.database !== config.fabric.database) {
      note = "Microsoft Fabric is reading this edition's own database: these figures come from the hotel model that fills the hotel's.";
    } else if (fabric.enabled) {
      const started = Date.now();
      try {
        const rows = await fabric.query(EXECUTIVE_KQL, { timeoutMs: 20_000 });
        const days = rows.filter((r) => DAY.test(String(r.Day))).map((r) => dayRow(String(r.Day), r));
        if (days.length >= 7) {
          const value = this.#view(days, { source: "fabric", queryMs: Date.now() - started, note: `Microsoft Fabric: the daily figures of the last ${days.length} hotel days` });
          this.#cache = { anchor, until: Date.now() + TTL_MS, fetchedAt: Date.now(), value };
          return value;
        }
        note = `Microsoft Fabric returned ${days.length} days (the history is not loaded yet): these figures come from the hotel model that fills it.`;
      } catch (error) {
        if (previous && Date.now() - previous.fetchedAt < STALE_MS) {
          this.#cache = { ...previous, until: Date.now() + RETRY_MS, value: { ...previous.value, stale: true } };
          return this.#cache.value;
        }
        if (Date.now() - this.#loggedAt > LOG_MS) {
          this.#loggedAt = Date.now();
          console.warn("[executive] Microsoft Fabric could not be read, using the model:", String(error.message).slice(0, 200));
        }
        note = "Microsoft Fabric could not be read just now: these figures come from the hotel model that fills it.";
      }
    } else {
      note = "Microsoft Fabric is not configured (Admin › Integrations): these figures come from the hotel model that fills it.";
    }
    const value = this.#view(modelDays(anchor), { source: "model", queryMs: null, note });
    this.#cache = { anchor, until: Date.now() + (fabric.enabled ? RETRY_MS : TTL_MS), fetchedAt: Date.now(), value };
    return value;
  }

  #view(days, { source, queryMs, note }) {
    return {
      source,
      label: source === "fabric" ? "Microsoft Fabric · live history" : "Modelled history",
      workspace: config.fabric.workspaceName || null,
      database: fabric.database || null,
      kql: EXECUTIVE_KQL,
      queryMs,
      note,
      stale: false,
      from: days[0]?.date ?? null,
      to: days.at(-1)?.date ?? null,
      days,
      ...summarise(days),
      links: fabricLinks(),
      at: new Date().toISOString(),
    };
  }
}

export const executiveHistory = new ExecutiveHistory();
