import { useMemo } from "react";
import { useSetting } from "../../shell/settingsStore.js";

/**
 * QNBN's processes as a Global Administrator customized them in Admin › Processes (server/qnbn-data.js and
 * server/noc/*): the service levels, the working week, the order journey's stages and the capacity planning rules, for
 * the pages that print them. QNBN's published rules stand in until the settings are read.
 */
const SLA = {
  r5Days: 10,
  r5Target: 95,
  r5Days2: 15,
  r5Target2: 99,
  r6Hours: 24,
  r6Target: 90,
  r6Hours2: 48,
  r6Target2: 99,
  lateSupply: [
    { upToDays: 1, freeDays: 5 },
    { upToDays: 2, freeDays: 10 },
    { upToDays: 3, freeDays: 15 },
    { upToDays: 4, freeDays: 20 },
    { upToDays: 5, freeDays: 25 },
  ],
  lateSupplyBeyondDays: 30,
};
const CALENDAR = { workingDays: ["sun", "mon", "tue", "wed", "thu"], holidays: [] };
const PLANNING = { amberPct: 80, redPct: 90, hotMonths: 12, highMonths: 6, reservePct: 4, growthDays: 90, forecastMonths: 36 };
const WEEKDAYS = [
  ["sun", "Sunday"],
  ["mon", "Monday"],
  ["tue", "Tuesday"],
  ["wed", "Wednesday"],
  ["thu", "Thursday"],
  ["fri", "Friday"],
  ["sat", "Saturday"],
];
const withDefaults = (values, defaults) => (values ? { ...defaults, ...values } : defaults);

/** The service levels: R5 and R6 thresholds and targets (%), the late-supply bands. */
export const useSla = () => withDefaults(useSetting("process.sla"), SLA);
/** The working week (day ids) and the public holidays. */
export const useCalendar = () => withDefaults(useSetting("process.calendar"), CALENDAR);
/** The capacity planning rules: the hot and urgent shares (%), the hot and urgent windows, the reserve, the growth window and the horizon. */
export const usePlanningRules = () => withDefaults(useSetting("process.planning"), PLANNING);

/** What each stage of the records is called: `const name = useStageNames(); name("Survey")`. */
export function useStageNames() {
  const v = useSetting("process.orders");
  return useMemo(() => {
    const names = Object.fromEntries((v?.stages ?? []).map((s) => [s.stage, s.label]));
    return (stage) => names[stage] ?? stage;
  }, [v]);
}

/** A percentage as the pages write it: 95 → "95%". */
export const pctText = (n) => `${Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;

/** The working week in words: "Sunday to Thursday" (a run of days, wrapping round the week), else the days listed. */
export function weekText(workingDays = CALENDAR.workingDays) {
  const days = WEEKDAYS.map(([id]) => workingDays.includes(id));
  const names = WEEKDAYS.filter((_, i) => days[i]).map(([, name]) => name);
  if (names.length === 7) return "every day of the week";
  const start = days.findIndex((on, i) => on && !days[(i + 6) % 7]);
  let run = 0;
  while (start >= 0 && run < 7 && days[(start + run) % 7]) run++;
  if (start >= 0 && run === names.length) return run === 1 ? WEEKDAYS[start][1] : `${WEEKDAYS[start][1]} to ${WEEKDAYS[(start + run - 1) % 7][1]}`;
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "no day");
}

/** The free days late supply earns: "5 to 30". */
export function lateSupplyText(sla = SLA) {
  const days = [...sla.lateSupply.map((b) => b.freeDays), sla.lateSupplyBeyondDays];
  const [lo, hi] = [Math.min(...days), Math.max(...days)];
  return lo === hi ? String(hi) : `${lo} to ${hi}`;
}

/** "within a year", "within 6 months". */
export const withinText = (months) => (months === 12 ? "within a year" : `within ${months} month${months === 1 ? "" : "s"}`);
