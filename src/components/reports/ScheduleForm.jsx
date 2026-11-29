import { useMemo, useState } from "react";
import { LoaderCircle, Save } from "lucide-react";
import { zoneName } from "../audit/auditApi.js";
import { Notice, Segmented } from "../audit/auditKit.jsx";
import { Dialog } from "./reportKit.jsx";
import RecipientPicker from "./RecipientPicker.jsx";
import { FREQUENCIES, NATURAL_PERIOD, SCHEDULE_PERIODS, WEEKDAYS, frequencyText, ordinal, reportsApi, schedulePeriodLabel } from "./reportsApi.js";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** A new schedule's fields, from a report's Schedule button (its report and period) or a blank. */
export function blankSchedule(reports, prefill = null) {
  const report = reports.find((r) => r.id === prefill?.reportId && !r.locked) ?? reports.find((r) => !r.locked) ?? null;
  const period = SCHEDULE_PERIODS.some((p) => p.id === prefill?.period) ? prefill.period : "7d";
  return { id: null, reportId: report?.id ?? "", name: "", frequency: "weekly", at: "08:00", weekday: 1, day: 1, period, recipients: [], enabled: true };
}

/**
 * Create or change a schedule: which report, when (daily, weekly or monthly at a time in the organisation's zone),
 * which period it covers and who receives it. The server checks everything again; its answer shows here.
 */
export default function ScheduleForm({ initial, reports, categories, timeZone, onClose, onSaved }) {
  const [s, setS] = useState(() => ({ ...initial, name: initial.name ?? "", weekday: initial.weekday ?? 1, day: initial.day ?? 1, period: initial.period ?? "7d", enabled: initial.enabled !== false, recipients: [...(initial.recipients ?? [])] }));
  const [periodTouched, setPeriodTouched] = useState(Boolean(initial.id));
  const [state, setState] = useState({ busy: false, error: null });
  const editing = Boolean(initial.id);
  const report = reports.find((r) => r.id === s.reportId) ?? null;
  const set = (patch) => setS((x) => ({ ...x, ...patch }));
  const setFrequency = (frequency) => set({ frequency, ...(periodTouched ? {} : { period: NATURAL_PERIOD[frequency] }) });
  const groups = useMemo(() => [...categories.map((c) => ({ ...c, reports: reports.filter((r) => r.category === c.id) })), { id: "other", label: "Other reports", reports: reports.filter((r) => !categories.some((c) => c.id === r.category)) }].filter((g) => g.reports.length), [categories, reports]);
  const name = s.name.trim() || (report ? `${report.title} · ${s.frequency}` : "");
  const problems = [!report ? "Choose a report." : null, !TIME.test(s.at) ? "Choose a time (hh:mm)." : null, !s.recipients.length ? "Add at least one recipient." : null].filter(Boolean);
  const save = async (event) => {
    event.preventDefault();
    if (problems.length) {
      setState({ busy: false, error: new Error(problems.join(" ")) });
      return;
    }
    setState({ busy: true, error: null });
    const body = {
      reportId: s.reportId,
      name,
      frequency: s.frequency,
      at: s.at,
      ...(s.frequency === "weekly" ? { weekday: Number(s.weekday) } : {}),
      ...(s.frequency === "monthly" ? { day: Number(s.day) } : {}),
      period: s.period,
      recipients: s.recipients,
      enabled: s.enabled,
    };
    try {
      const saved = editing ? await reportsApi.updateSchedule(initial.id, body) : await reportsApi.createSchedule(body);
      onSaved(saved?.schedule ?? saved, editing);
    } catch (error) {
      setState({ busy: false, error });
    }
  };
  const zone = zoneName(timeZone);
  return (
    <Dialog
      title={editing ? "Change the schedule" : "Schedule a report"}
      sub={editing ? `${initial.id} · ${initial.name}` : "Emailed on a timetable, in the organisation's time zone"}
      onClose={onClose}
      busy={state.busy}
      wide
      footer={
        <>
          <button type="button" className="btn-secondary rep-btn" onClick={onClose} disabled={state.busy}>
            Cancel
          </button>
          <button type="submit" form="rep-schedule-form" className="btn-primary rep-btn" disabled={state.busy}>
            {state.busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
            {editing ? "Save changes" : "Create schedule"}
          </button>
        </>
      }
    >
      <form id="rep-schedule-form" className="rep-form" onSubmit={save} noValidate>
        <div className="rep-form-grid">
          <label className="rep-form-field is-wide">
            <span>Report</span>
            <select value={s.reportId} onChange={(e) => set({ reportId: e.target.value })} required data-autofocus>
              {!report && <option value="">Choose a report</option>}
              {groups.map((g) => (
                <optgroup key={g.id} label={g.label}>
                  {g.reports.map((r) => (
                    <option key={r.id} value={r.id} disabled={r.locked}>
                      {r.title}
                      {r.locked ? " (you can't run it)" : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="rep-form-field is-wide">
            <span>Name</span>
            <input type="text" value={s.name} onChange={(e) => set({ name: e.target.value })} placeholder={report ? `${report.title} · ${s.frequency}` : "A name for the schedule"} maxLength={80} />
            <small>Shown in the list and the delivery history{s.name.trim() ? "" : "; left empty, it is the one shown"}.</small>
          </label>
          <div className="rep-form-field is-wide">
            <span>How often</span>
            <Segmented label="How often" value={s.frequency} options={FREQUENCIES} onChange={setFrequency} />
          </div>
          <label className="rep-form-field">
            <span>Time ({zone})</span>
            <input type="time" value={s.at} step={60} onChange={(e) => set({ at: e.target.value })} required />
          </label>
          {s.frequency === "weekly" && (
            <label className="rep-form-field">
              <span>Day of the week</span>
              <select value={s.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })}>
                {WEEKDAYS.map((d, i) => (
                  <option key={d} value={i + 1}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
          )}
          {s.frequency === "monthly" && (
            <label className="rep-form-field">
              <span>Day of the month</span>
              <select value={s.day} onChange={(e) => set({ day: Number(e.target.value) })}>
                {Array.from({ length: 28 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {ordinal(i + 1)}
                  </option>
                ))}
              </select>
              <small>Up to the 28th, so every month has it.</small>
            </label>
          )}
          <label className="rep-form-field">
            <span>Covering</span>
            <select
              value={s.period}
              onChange={(e) => {
                setPeriodTouched(true);
                set({ period: e.target.value });
              }}
            >
              {SCHEDULE_PERIODS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <RecipientPicker value={s.recipients} onChange={(recipients) => set({ recipients })} disabled={state.busy} />
        <label className="rep-check">
          <input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
          <span>
            <strong>On</strong>
            <small>Off keeps the schedule without sending it.</small>
          </span>
        </label>
        {report && (
          <p className="rep-form-summary" aria-live="polite">
            {s.enabled ? "Sends" : "Would send"} <strong>{report.title}</strong> for {schedulePeriodLabel(s.period).toLowerCase()} {frequencyText(s).replace(/^\w/, (c) => c.toLowerCase())} ({zone}) to {s.recipients.length === 1 ? "1 recipient" : `${s.recipients.length} recipients`}.
          </p>
        )}
        {state.error && <Notice tone="bad">{state.error.message}</Notice>}
      </form>
    </Dialog>
  );
}
