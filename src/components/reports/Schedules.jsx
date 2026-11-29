import { useEffect, useState } from "react";
import { CalendarClock, CircleCheck, CircleX, History, LoaderCircle, Pencil, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { agoOf, dayOf, hhmmOf, plural, stampOf, useAuditQuery, zoneName } from "../audit/auditApi.js";
import { Notice } from "../audit/auditKit.jsx";
import { Dialog, StatePill, reportIcon } from "./reportKit.jsx";
import ScheduleForm, { blankSchedule } from "./ScheduleForm.jsx";
import { frequencyText, reportsApi, schedulePeriodLabel, untilOf, whenText } from "./reportsApi.js";

const nameOf = (who) => (typeof who === "string" ? who : (who?.name ?? null));
const recipientName = (r) => (r.kind === "person" ? r.name || r.email : r.email);

/** A delivery's detail: two lines, and the rest on request (a failure names every recipient it failed for). */
function Detail({ text }) {
  const [open, setOpen] = useState(false);
  if (!text) return <span className="rep-muted">—</span>;
  const long = text.length > 140;
  return (
    <span className="rep-detail">
      <span className={long && !open ? "rep-clamp" : undefined}>{text}</span>
      {long && (
        <button type="button" className="link-button rep-more" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </span>
  );
}

/** A schedule's or a delivery's last result: delivered to all, to some, or not at all. */
function Result({ result, at, timeZone }) {
  if (!result) return <span className="rep-muted">Not run yet</span>;
  const total = Number(result.total) || 0;
  const delivered = Number(result.delivered) || 0;
  const tone = result.ok && delivered === total ? "ok" : delivered ? "warn" : "bad";
  return (
    <span className="rep-result" title={result.detail ?? undefined}>
      <StatePill tone={tone}>{total ? `${delivered} of ${total} sent` : result.ok ? "Done" : "Failed"}</StatePill>
      {at && (
        <small>
          <time dateTime={at} title={stampOf(at, timeZone)}>
            {agoOf(at)}
          </time>
        </small>
      )}
    </span>
  );
}

/** The body a schedule is saved with, from what the list shows (used to switch it on or off). */
const bodyOf = (s, patch = {}) => ({
  reportId: s.reportId,
  name: s.name,
  frequency: s.frequency,
  at: s.at,
  ...(s.frequency === "weekly" ? { weekday: s.weekday } : {}),
  ...(s.frequency === "monthly" ? { day: s.day } : {}),
  period: s.period,
  recipients: s.recipients,
  enabled: s.enabled,
  ...patch,
});

/**
 * Scheduled reports (Global Administrators): every schedule with its timetable, period, recipients, next run and last
 * result, switched on and off, run now, changed or deleted; and the latest deliveries.
 */
export default function Schedules({ reports, categories, timeZone, prefill, onPrefillUsed, onOpenReport }) {
  const data = useAuditQuery(() => reportsApi.schedules(), []);
  const [form, setForm] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [rows, setRows] = useState({});
  const [saved, setSaved] = useState(null);
  useEffect(() => {
    if (!prefill || !reports.length) return;
    setForm(blankSchedule(reports, prefill));
    onPrefillUsed();
  }, [prefill, reports, onPrefillUsed]);
  const schedules = data.data?.schedules ?? [];
  const history = data.data?.history ?? [];
  const scheduler = data.data?.scheduler ?? null;
  const zone = zoneName(timeZone);
  const titleOf = (id) => reports.find((r) => r.id === id)?.title ?? id;
  const mark = (id, patch) => setRows((r) => ({ ...r, [id]: patch ? { ...r[id], ...patch } : undefined }));
  const toggle = async (s) => {
    mark(s.id, { busy: "toggle", error: null, ran: null });
    try {
      await reportsApi.updateSchedule(s.id, bodyOf(s, { enabled: !s.enabled }));
      mark(s.id, null);
      data.reload();
    } catch (error) {
      mark(s.id, { busy: null, error });
    }
  };
  const runNow = async (s) => {
    mark(s.id, { busy: "run", error: null, ran: null });
    try {
      const out = await reportsApi.runSchedule(s.id);
      mark(s.id, { busy: null, ran: out?.delivery ?? out?.schedule?.lastResult ?? null });
      data.reload();
    } catch (error) {
      mark(s.id, { busy: null, error });
    }
  };
  const remove = async () => {
    const s = confirm;
    setConfirm((c) => ({ ...c, busy: true, error: null }));
    try {
      await reportsApi.deleteSchedule(s.id);
      setConfirm(null);
      setSaved({ text: `Deleted “${s.name}”.` });
      data.reload();
    } catch (error) {
      setConfirm((c) => ({ ...c, busy: false, error }));
    }
  };
  const onSaved = (schedule, editing) => {
    setForm(null);
    setSaved({ text: `${editing ? "Saved" : "Created"} “${schedule?.name ?? "the schedule"}”${schedule?.nextRunAt && schedule.enabled !== false ? `: it runs next on ${whenText(schedule.nextRunAt, timeZone)} (${zone})` : ""}.` });
    data.reload();
  };
  const runnable = reports.filter((r) => !r.locked);

  return (
    <div className="rep-page">
      <header className="rep-head">
        <div className="rep-head-text">
          <h2>
            <CalendarClock size={18} aria-hidden="true" />
            Scheduled reports
          </h2>
          <p>Reports emailed on a timetable: a summary of the period with a link to the full report. Only Global Administrators see and change schedules; every change and every delivery is in the audit log.</p>
        </div>
        <div className="rep-head-actions">
          <button type="button" className="rep-icon-btn" onClick={data.reload} aria-label="Read the schedules again" title="Read again">
            <RefreshCw size={15} aria-hidden="true" className={data.loading && data.data ? "spin" : undefined} />
          </button>
          <button type="button" className="btn-primary rep-btn" onClick={() => setForm(blankSchedule(reports))} disabled={!runnable.length}>
            <Plus size={14} aria-hidden="true" /> New schedule
          </button>
        </div>
      </header>
      <div className="rep-body" aria-busy={data.loading}>
        <p className="rep-sr" aria-live="polite">
          {saved?.text ?? ""}
        </p>
        <div className="rep-notices">
          {data.error && (
            <Notice
              tone="bad"
              title="The schedules could not be read."
              action={
                <button type="button" className="btn-secondary rep-btn" onClick={data.reload}>
                  <RefreshCw size={14} aria-hidden="true" /> Try again
                </button>
              }
            >
              {data.error.message}
            </Notice>
          )}
          {scheduler && scheduler.running === false && (
            <Notice tone="warn" title="Schedules don't go out from this copy of the app.">
              {scheduler.reason ? `${scheduler.reason.replace(/\.?$/, ".")} ` : ""}Run now still sends a schedule's report.
            </Notice>
          )}
          {saved && (
            <Notice tone="ok" icon={CircleCheck}>
              {saved.text}
            </Notice>
          )}
        </div>

        <section className="rep-section" aria-labelledby="rep-schedules-title">
          <div className="rep-section-head">
            <h3 id="rep-schedules-title">Schedules</h3>
            <p>{data.data ? `${plural(schedules.length, "schedule")} · times ${zone}` : "Reading…"}</p>
          </div>
          {!data.data && !data.error && <span className="rep-skel is-table" aria-hidden="true" />}
          {data.data && !schedules.length && (
            <div className="rep-empty is-card">
              <strong>No reports are scheduled yet</strong>
              <p>Schedule one with New schedule, or from a report's own page with its Schedule button: it is emailed daily, weekly or monthly to the people you choose.</p>
            </div>
          )}
          {schedules.length > 0 && (
            <div className="rep-card is-flush">
              <div className="rep-table-scroll">
                <table className="rep-table rep-schedules">
                  <caption className="rep-sr">
                    Schedules. Times are {timeZone} ({zone}).
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Report</th>
                      <th scope="col">When</th>
                      <th scope="col" className="is-recipients">
                        Recipients
                      </th>
                      <th scope="col">Next run</th>
                      <th scope="col">Last run</th>
                      <th scope="col" className="is-switch">
                        On
                      </th>
                      <th scope="col" className="is-actions">
                        <span className="rep-sr">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {schedules.map((s) => {
                      const Icon = reportIcon(reports.find((r) => r.id === s.reportId)?.icon, reports.find((r) => r.id === s.reportId)?.category);
                      const row = rows[s.id] ?? {};
                      const names = (s.recipients ?? []).map(recipientName).filter(Boolean);
                      const title = s.reportTitle ?? titleOf(s.reportId);
                      // The name shows when it says more than the report and the timetable already do.
                      const named = s.name && s.name !== title && !s.name.startsWith(`${title} · `);
                      return (
                        <tr key={s.id} className={s.enabled ? undefined : "is-off"}>
                          <th scope="row">
                            <span className="rep-sched-report">
                              <Icon size={15} aria-hidden="true" />
                              <span>
                                <button type="button" className="rep-link" onClick={() => onOpenReport(s.reportId)} title={`Open ${title}`}>
                                  {title}
                                </button>
                                {named && <small>{s.name}</small>}
                              </span>
                            </span>
                          </th>
                          <td>
                            <span className="rep-two">
                              <span>{s.when ?? frequencyText(s)}</span>
                              <small>{s.periodLabel ?? schedulePeriodLabel(s.period)}</small>
                            </span>
                          </td>
                          <td className="is-recipients">
                            <span className="rep-two" title={names.join(", ")}>
                              <span>{plural(names.length, "recipient")}</span>
                              <small>{names.slice(0, 2).join(", ")}{names.length > 2 ? ` +${names.length - 2}` : ""}</small>
                            </span>
                          </td>
                          <td>
                            {s.enabled && s.nextRunAt ? (
                              <span className="rep-two">
                                <time dateTime={s.nextRunAt} title={stampOf(s.nextRunAt, timeZone)}>
                                  {dayOf(s.nextRunAt, timeZone)}, {hhmmOf(s.nextRunAt, timeZone)}
                                </time>
                                <small>{untilOf(s.nextRunAt)}</small>
                              </span>
                            ) : (
                              <span className="rep-muted">{s.enabled ? "—" : "Off"}</span>
                            )}
                          </td>
                          <td>
                            {row.busy === "run" ? (
                              <span className="rep-muted">
                                <LoaderCircle size={13} className="spin" aria-hidden="true" /> Sending…
                              </span>
                            ) : (
                              <Result result={row.ran ?? s.lastResult} at={s.lastRunAt} timeZone={timeZone} />
                            )}
                            {row.error && (
                              <small className="rep-row-error" role="alert">
                                {row.error.message}
                              </small>
                            )}
                          </td>
                          <td className="is-switch">
                            <button type="button" role="switch" aria-checked={Boolean(s.enabled)} className="rep-switch" onClick={() => toggle(s)} disabled={Boolean(row.busy)} aria-label={`${s.name}: ${s.enabled ? "on" : "off"}`}>
                              <i aria-hidden="true" />
                            </button>
                          </td>
                          <td className="is-actions">
                            <span className="rep-row-actions">
                              <button type="button" className="rep-icon-btn is-small" onClick={() => runNow(s)} disabled={Boolean(row.busy)} aria-label={`Run “${s.name}” now`} title="Run now">
                                {row.busy === "run" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
                              </button>
                              <button type="button" className="rep-icon-btn is-small" onClick={() => setForm({ ...s, recipients: s.recipients ?? [] })} disabled={Boolean(row.busy)} aria-label={`Change “${s.name}”`} title="Change">
                                <Pencil size={14} aria-hidden="true" />
                              </button>
                              <button type="button" className="rep-icon-btn is-small is-danger" onClick={() => setConfirm(s)} disabled={Boolean(row.busy)} aria-label={`Delete “${s.name}”`} title="Delete">
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        <section className="rep-section" aria-labelledby="rep-history-title">
          <div className="rep-section-head">
            <h3 id="rep-history-title">
              <History size={15} aria-hidden="true" /> Recent deliveries
            </h3>
            <p>{history.length > 1 ? `The latest ${plural(history.length, "delivery", "deliveries")}, newest first` : history.length ? "The only one so far" : "Each time a schedule sends its report"}</p>
          </div>
          {data.data && !history.length && <p className="rep-empty-line">Nothing has been sent yet: a delivery shows here once a schedule runs.</p>}
          {history.length > 0 && (
            <div className="rep-card is-flush">
              <div className="rep-table-scroll">
                <table className="rep-table rep-history">
                  <caption className="rep-sr">
                    Recent deliveries, newest first. Times are {timeZone} ({zone}).
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Time</th>
                      <th scope="col">Report</th>
                      <th scope="col">Result</th>
                      <th scope="col">Detail</th>
                      <th scope="col">Run by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h, i) => {
                      const at = h.at ?? h.ranAt ?? h.runAt ?? null;
                      const result = h.result ?? { ok: h.ok, delivered: h.delivered, total: h.total, detail: h.detail };
                      const by = nameOf(h.by) ?? nameOf(h.actor) ?? (h.trigger === "manual" ? "Run now" : "Report scheduler");
                      const title = h.reportTitle ?? titleOf(h.reportId);
                      const named = h.name && h.name !== title && !h.name.startsWith(`${title} · `);
                      return (
                        <tr key={h.id ?? `${at}-${i}`}>
                          <td className="is-time">
                            <time dateTime={at ?? undefined} title={at ? stampOf(at, timeZone) : undefined}>
                              {at ? whenText(at, timeZone) : "—"}
                            </time>
                          </td>
                          <th scope="row">
                            <span className="rep-two">
                              <span>{title}</span>
                              <small>{[named ? h.name : null, h.periodLabel ?? null].filter(Boolean).join(" · ")}</small>
                            </span>
                          </th>
                          <td>
                            <span className="rep-result">
                              {result.ok && Number(result.delivered) === Number(result.total) ? <CircleCheck size={14} className="rep-ok" aria-hidden="true" /> : <CircleX size={14} className="rep-bad" aria-hidden="true" />}
                              <span>{Number(result.total) ? `${Number(result.delivered) || 0} of ${result.total} sent` : result.ok ? "Done" : "Failed"}</span>
                            </span>
                          </td>
                          <td className="is-detail">
                            <Detail text={result.detail} />
                          </td>
                          <td>
                            <span className="rep-two">
                              <span>{by}</span>
                              <small>{h.trigger === "manual" ? "Run now" : h.trigger === "schedule" ? "On schedule" : ""}</small>
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>

      {form && <ScheduleForm initial={form} reports={reports} categories={categories} timeZone={timeZone} onClose={() => setForm(null)} onSaved={onSaved} />}
      {confirm && (
        <Dialog
          title="Delete this schedule?"
          sub={`${confirm.name} · ${confirm.when ?? frequencyText(confirm)}`}
          tone="danger"
          busy={confirm.busy}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <button type="button" className="btn-secondary rep-btn" onClick={() => setConfirm(null)} disabled={confirm.busy} data-autofocus>
                Keep it
              </button>
              <button type="button" className="btn-primary rep-btn is-danger" onClick={remove} disabled={confirm.busy}>
                {confirm.busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
                Delete
              </button>
            </>
          }
        >
          <p className="rep-dialog-lead">
            Its {plural(confirm.recipients?.length ?? 0, "recipient")} stop receiving {titleOf(confirm.reportId)}. The deliveries so far stay in the history and in the audit log.
          </p>
          {confirm.error && <Notice tone="bad">{confirm.error.message}</Notice>}
        </Dialog>
      )}
    </div>
  );
}
