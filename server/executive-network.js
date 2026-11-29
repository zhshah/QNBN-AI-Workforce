import { config } from "./config.js";
import { fabric, fabricLinks } from "./fabric.js";
import { qnbn } from "./qnbn.js";
import { networkTwin } from "./network-twin.js";

/**
 * The Telecommunications edition's home page charts, from QNBN's own KQL database (NetworkOps) in Microsoft Fabric:
 * the last 30 Doha days (faults by priority, repairs inside the SLA, availability, credits, majors, deliveries) and the
 * last 24 hours of fibre health (OTDR loss over the baseline, the acoustic DAS level, segments drifting or degraded,
 * alarms raised). Two fixed KQL queries (nothing from the request reaches them) over the Net*() timeline functions.
 * When Fabric is not configured or cannot be read, QNBN's own records (the same generator that filled Fabric) stand in.
 * Cached for five minutes, as the hotel's executive history is.
 */

const DAYS = 30;
const HOURS = 24;
const TTL_MS = 5 * 60_000;
const RETRY_MS = 60_000;
const STALE_MS = 60 * 60_000;
const LOG_MS = 10 * 60_000;

/** The daily KPIs: Doha days (UTC+3), the history shifted to end yesterday plus today's live rows. */
export const NETWORK_DAYS_KQL = [
  "let today = NetDayStart();",
  `let start = today - ${DAYS}d;`,
  "let T = NetTickets() | summarize arg_max(Timestamp, *) by TicketId;",
  'let opened = T | where OpenedAt >= start and OpenedAt < today | summarize Faults = count(), P1 = countif(Priority == "P1"), P2 = countif(Priority == "P2"), P3 = countif(Priority == "P3"), P4 = countif(Priority == "P4") by Day = startofday(OpenedAt + 3h);',
  'let repaired = T | where Outage and Status == "resolved" and RestoredAt >= start and RestoredAt < today | summarize Repaired = count(), WithinSla = round(100.0 * countif(not(Breach)) / count(), 1), MttrH = round(avg(FrtHours), 1), OutageMin = sum(FrtHours * 60.0 * Services), Credits = sum(CreditQar) by Day = startofday(RestoredAt + 3h);',
  'let active = toscalar(NetServices() | summarize arg_max(Timestamp, *) by ServiceId | where Status == "active" | count);',
  "let majors = NetIncidents() | summarize arg_max(Timestamp, *) by IncidentId | where OpenedAt >= start and OpenedAt < today | summarize Majors = count() by Day = startofday(OpenedAt + 3h);",
  'let delivered = NetOrders() | summarize arg_max(Timestamp, *) by OrderId | where Status == "completed" and RfsAt >= start and RfsAt < today | summarize Delivered = count() by Day = startofday(RfsAt + 3h);',
  "range Day from startofday(start + 3h) to startofday(today + 3h) - 1d step 1d",
  "| join kind=leftouter opened on Day",
  "| join kind=leftouter repaired on Day",
  "| join kind=leftouter majors on Day",
  "| join kind=leftouter delivered on Day",
  "| project Day = format_datetime(Day, 'yyyy-MM-dd'), Faults = coalesce(Faults, 0), P1 = coalesce(P1, 0), P2 = coalesce(P2, 0), P3 = coalesce(P3, 0), P4 = coalesce(P4, 0), Repaired = coalesce(Repaired, 0), WithinSla, MttrH, Availability = round(100.0 - 100.0 * coalesce(OutageMin, 0.0) / (active * 1440.0), 3), Credits = round(coalesce(Credits, 0.0)), Majors = coalesce(Majors, 0), Delivered = coalesce(Delivered, 0)",
  "| order by Day asc",
].join("\n");

/** Fibre health by hour: the RFTS readings every minute on every cable (a cut cable's loss is counted as a cut, not averaged in), and the alarms the NOC saw. */
export const NETWORK_HOURS_KQL = [
  `let start = bin(now() - ${HOURS - 1}h, 1h);`,
  'let tele = NetTelemetry() | where Timestamp >= start | summarize LossDb = round(avgif(DeltaDb, State != "break"), 3), Das = round(avg(DasLevel), 1), Drifting = dcountif(Segment, State in ("drifting", "degraded")), Cut = dcountif(Segment, State == "break"), Cables = dcount(Segment) by Hour = bin(Timestamp, 1h);',
  'let alarms = NetAlarms() | where Timestamp >= start and State == "raised" | summarize Alarms = count() by Hour = bin(Timestamp, 1h);',
  "range Hour from start to bin(now(), 1h) step 1h",
  "| join kind=leftouter tele on Hour",
  "| join kind=leftouter alarms on Hour",
  "| project Hour, LossDb, Das, Drifting = coalesce(Drifting, 0), Cut = coalesce(Cut, 0), Cables = coalesce(Cables, 0), Alarms = coalesce(Alarms, 0)",
  "| order by Hour asc",
].join("\n");

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const num = (value, digits = 0) => (value == null || value === "" || !Number.isFinite(Number(value)) ? null : Math.round(Number(value) * 10 ** digits) / 10 ** digits);
const dayRow = (r) => ({ date: String(r.Day), faults: num(r.Faults), p1: num(r.P1), p2: num(r.P2), p3: num(r.P3), p4: num(r.P4), repaired: num(r.Repaired), withinSlaPct: num(r.WithinSla, 1), mttrH: num(r.MttrH, 1), availabilityPct: num(r.Availability, 3), creditsQar: num(r.Credits), majors: num(r.Majors), delivered: num(r.Delivered) });
const hourRow = (r) => ({ at: new Date(r.Hour).toISOString(), lossDb: num(r.LossDb, 3), das: num(r.Das, 1), drifting: num(r.Drifting), cut: num(r.Cut), cables: num(r.Cables), alarms: num(r.Alarms) });

/** The fibre-health hours from QNBN's records when Fabric is not read: faults by hour, the cables' loss modelled gently around their state now. */
function modelHours() {
  const k = networkTwin.kpis();
  const trouble = k.openIncidents + k.down / Math.max(1, k.circuits);
  return qnbn.hourly({ hours: HOURS }).map((h, i) => {
    const wave = Math.sin((i / HOURS) * Math.PI * 2 - 1.2);
    return { at: h.at, lossDb: num(0.11 + 0.035 * wave + 0.06 * trouble, 3), das: num(17 + 6 * Math.max(0, wave) + 4 * trouble, 1), drifting: Math.max(0, Math.round(2 + 2 * wave + 3 * trouble)), cut: k.openIncidents ? 1 : 0, cables: k.cables, alarms: h.faults * 2 + h.outages };
  });
}

function summarise(days, hours) {
  const values = (key) => days.map((d) => d[key]).filter((v) => v != null);
  const sum = (key) => values(key).reduce((s, v) => s + v, 0);
  const avg = (key, digits) => (values(key).length ? num(sum(key) / values(key).length, digits) : null);
  const repaired = sum("repaired");
  return {
    totals: { faults: sum("faults"), p1: sum("p1"), repaired, majors: sum("majors"), delivered: sum("delivered"), creditsQar: sum("creditsQar"), alarms24h: hours.reduce((s, h) => s + (h.alarms ?? 0), 0) },
    averages: {
      faults: avg("faults", 1),
      availabilityPct: avg("availabilityPct", 3),
      // Weighted by the faults repaired each day, as the regulator counts it.
      withinSlaPct: repaired ? num(days.reduce((s, d) => s + (d.withinSlaPct ?? 0) * (d.repaired ?? 0), 0) / repaired, 1) : null,
      mttrH: avg("mttrH", 1),
      lossDb: (() => {
        const read = hours.filter((h) => h.lossDb != null);
        return read.length ? num(read.reduce((s, h) => s + h.lossDb, 0) / read.length, 3) : null;
      })(),
    },
  };
}

class NetworkHistory {
  #cache = null;
  #loading = null;
  #loggedAt = 0;

  /** The 30 days and the 24 hours, as the Telecommunications home page's Fabric charts show them. */
  get() {
    const c = this.#cache;
    if (c && Date.now() < c.until && c.database === fabric.database) return Promise.resolve(c.value);
    this.#loading ??= this.#load().finally(() => (this.#loading = null));
    return this.#loading;
  }

  async #load() {
    const previous = this.#cache?.value.source === "fabric" && this.#cache.database === fabric.database ? this.#cache : null;
    let note;
    if (fabric.enabled && config.fabric.databases?.telecom && fabric.database === config.fabric.databases.telecom) {
      const started = Date.now();
      try {
        const [dayRows, hourRows] = await Promise.all([fabric.query(NETWORK_DAYS_KQL, { timeoutMs: 20_000 }), fabric.query(NETWORK_HOURS_KQL, { timeoutMs: 20_000 })]);
        const days = dayRows.filter((r) => DAY.test(String(r.Day))).map(dayRow);
        const hours = hourRows.filter((r) => r.Hour).map(hourRow);
        if (days.length >= 7 && hours.length >= 6) {
          const value = this.#view(days, hours, { source: "fabric", queryMs: Date.now() - started, note: `Microsoft Fabric: QNBN's last ${days.length} days and ${hours.length} hours, read from ${fabric.database}` });
          this.#cache = { until: Date.now() + TTL_MS, fetchedAt: Date.now(), database: fabric.database, value };
          return value;
        }
        note = `Microsoft Fabric returned ${days.length} days and ${hours.length} hours (the history is not loaded yet): these figures come from QNBN's records.`;
      } catch (error) {
        if (previous && Date.now() - previous.fetchedAt < STALE_MS) {
          this.#cache = { ...previous, until: Date.now() + RETRY_MS, value: { ...previous.value, stale: true } };
          return this.#cache.value;
        }
        if (Date.now() - this.#loggedAt > LOG_MS) {
          this.#loggedAt = Date.now();
          console.warn("[network-history] Microsoft Fabric could not be read, using QNBN's records:", String(error.message).slice(0, 200));
        }
        note = "Microsoft Fabric could not be read just now: these figures come from QNBN's records.";
      }
    } else {
      note = fabric.enabled ? "Microsoft Fabric is reading another edition's database: these figures come from QNBN's records." : "Microsoft Fabric is not configured (Admin › Integrations): these figures come from QNBN's records.";
    }
    const value = this.#view(qnbn.ready ? qnbn.daily({ days: DAYS }) : [], qnbn.ready ? modelHours() : [], { source: "model", queryMs: null, note });
    this.#cache = { until: Date.now() + (fabric.enabled ? RETRY_MS : TTL_MS), fetchedAt: Date.now(), database: fabric.database, value };
    return value;
  }

  #view(days, hours, { source, queryMs, note }) {
    return {
      source,
      label: source === "fabric" ? "Microsoft Fabric · live history" : "From QNBN's records",
      workspace: config.fabric.workspaceName || null,
      database: fabric.database || null,
      kql: NETWORK_DAYS_KQL,
      hoursKql: NETWORK_HOURS_KQL,
      queryMs,
      note,
      stale: false,
      from: days[0]?.date ?? null,
      to: days.at(-1)?.date ?? null,
      days,
      hours,
      ...summarise(days, hours),
      links: fabricLinks(),
      at: new Date().toISOString(),
    };
  }
}

export const networkHistory = new NetworkHistory();
