import { useEffect, useState } from "react";
import { Segmented } from "../audit/auditKit.jsx";
import { isoToZoned, zoneName } from "../audit/auditApi.js";
import { PERIOD_LABELS, customProblem } from "./reportsApi.js";

const HOUR = 3_600_000;

/** From–to prefilled with the period shown (`range`, ISO), else the last 7 days, in the organisation's wall time. */
function draftOf(value, range, timeZone) {
  if (value.id === "custom" && value.from && value.to) return { from: value.from, to: value.to };
  const now = Date.now();
  const from = range?.from ?? new Date(now - 7 * 24 * HOUR).toISOString();
  const to = range?.to ?? new Date(now).toISOString();
  return { from: isoToZoned(from, timeZone), to: isoToZoned(to, timeZone) };
}

/**
 * The period of a report or of Who did what: the rolling and calendar periods as one switch, or From – to with two
 * date-times in the organisation's time zone, run with `applyLabel` (a period runs as it is picked).
 */
export default function PeriodPicker({ periods, value, onChange, timeZone, range = null, applyLabel = "Apply", busy = false }) {
  const [custom, setCustom] = useState(value.id === "custom");
  const [draft, setDraft] = useState(() => draftOf(value, range, timeZone));
  const [problem, setProblem] = useState(null);
  useEffect(() => {
    if (value.id !== "custom") return;
    setCustom(true);
    setDraft({ from: value.from, to: value.to });
  }, [value.id, value.from, value.to]);
  const options = [...periods.filter((p) => p.id !== "custom").map((p) => ({ value: p.id, label: PERIOD_LABELS[p.id] ?? p.label })), { value: "custom", label: PERIOD_LABELS.custom }];
  const pick = (id) => {
    setProblem(null);
    if (id === "custom") {
      setCustom(true);
      setDraft(draftOf(value, range, timeZone));
      return;
    }
    setCustom(false);
    onChange({ id, from: "", to: "" });
  };
  const apply = (event) => {
    event.preventDefault();
    const p = customProblem(draft.from, draft.to, timeZone);
    setProblem(p);
    if (!p) onChange({ id: "custom", from: draft.from, to: draft.to });
  };
  const now = isoToZoned(new Date().toISOString(), timeZone);
  const pending = value.id !== "custom" || value.from !== draft.from || value.to !== draft.to;
  return (
    <div className="rep-period">
      <Segmented label="Period" value={custom ? "custom" : value.id} options={options} onChange={pick} />
      {custom && (
        <form className="rep-period-custom" onSubmit={apply} aria-label="From and to" noValidate>
          <label className="rep-field is-date">
            <span>From</span>
            <input type="datetime-local" value={draft.from} max={draft.to || now} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} required />
          </label>
          <label className="rep-field is-date">
            <span>To</span>
            <input type="datetime-local" value={draft.to} min={draft.from || undefined} max={now} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} required />
          </label>
          <abbr className="rep-zone" title={`Times are ${timeZone}`}>
            {zoneName(timeZone)}
          </abbr>
          <button type="submit" className="btn-secondary rep-btn" disabled={busy || !pending}>
            {applyLabel}
          </button>
          {problem && (
            <span className="rep-period-problem" role="alert">
              {problem}
            </span>
          )}
        </form>
      )}
    </div>
  );
}
