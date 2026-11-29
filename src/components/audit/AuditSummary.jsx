import { Inbox, Info, RefreshCw } from "lucide-react";
import ActivityChart from "./AuditChart.jsx";
import { auditApi, count, dayOf, fullDateOf, hhmmOf, plural, shortOf, stampOf, useAuditLive, useAuditQuery, zoneName } from "./auditApi.js";
import { GROUP_BY, SUMMARY_TOP, paramsOf, summaryLimit } from "./auditSearch.js";
import { ActorMark, Notice, OUTCOMES, OUTCOME_ORDER, OutcomeBadge, SEVERITY, Segmented, SeverityMark, actorKindLabel } from "./auditKit.jsx";

const HOUR = 3_600_000;
const SEVERITY_ORDER = ["critical", "high", "medium", "low", "info"];

/** A group in words: for its button's name and its tooltip. */
function groupText(by, row, timeZone) {
  if (by === "actor") return row.upn ? `${row.name} (${row.upn})` : (row.name ?? row.label ?? "");
  if (by === "outcome") return OUTCOMES[row.key]?.label ?? row.key;
  if (by === "severity") return SEVERITY[row.key]?.label ?? row.key;
  if (by === "day") return fullDateOf(row.key, timeZone);
  if (by === "hour") return `${dayOf(row.key, timeZone)}, ${hhmmOf(row.key, timeZone)}–${hhmmOf(Date.parse(row.key) + HOUR, timeZone)}`;
  return String(row.label ?? row.key ?? "");
}

/** What selecting a group shows: exactly its entries (a severity: that level alone). */
const drillable = (row) => row.key != null && row.key !== "";
const drillHint = (by, row) => (by === "severity" ? `Read the entries of ${SEVERITY[row.key]?.label.toLowerCase() ?? row.key} severity` : "Read these entries");

function GroupLook({ by, row, timeZone }) {
  if (by === "actor") {
    const kind = actorKindLabel(row.kind);
    const sub = row.upn || (kind !== row.name ? kind : "");
    return (
      <span className="aud-who">
        <ActorMark actor={{ kind: row.kind, name: row.name, upn: row.upn }} size={26} />
        <span>
          <strong>{row.name ?? "—"}</strong>
          {sub && <small>{sub}</small>}
        </span>
      </span>
    );
  }
  if (by === "outcome") return <OutcomeBadge outcome={row.key} />;
  if (by === "severity") return <SeverityMark severity={row.key} always />;
  if (by === "day" || by === "hour") {
    return (
      <span className="aud-sum-when">
        <b>{by === "day" ? dayOf(row.key, timeZone) : `${hhmmOf(row.key, timeZone)}–${hhmmOf(Date.parse(row.key) + HOUR, timeZone)}`}</b>
        {by === "hour" && <small>{dayOf(row.key, timeZone)}</small>}
      </span>
    );
  }
  return <span className={`aud-sum-text${by === "ip" ? " is-mono" : ""}`}>{row.label ?? row.key}</span>;
}

function SkeletonRows() {
  return Array.from({ length: 6 }, (_, i) => (
    <tr key={i} className="aud-skel-row" aria-hidden="true">
      {Array.from({ length: 7 }, (__, j) => (
        <td key={j}>
          <span className="aud-skel" />
        </td>
      ))}
    </tr>
  ));
}

/**
 * The log in groups (GET /api/audit/aggregate): what matches the filters, by person or agent, action, target, module,
 * address, outcome, severity, day or hour; how many entries, failures and refusals each has, its share, and when it was
 * first and last seen. Selecting a group narrows the log to exactly its entries (`onDrill(row, rows)`); `version` reads
 * it again.
 */
export default function AuditSummary({ section, title, filters, timeZone, by, onBy, onDrill, onFilters, version, live }) {
  const limit = summaryLimit(by, paramsOf(filters, section, timeZone));
  const result = useAuditQuery(() => (limit ? Promise.resolve(null) : auditApi.aggregate({ ...paramsOf(filters, section, timeZone), by, top: SUMMARY_TOP })), [section, JSON.stringify(filters), by, version, timeZone, limit]);
  useAuditLive(() => live && !limit && result.reload(), { minMs: 10_000 });
  const group = GROUP_BY.find((g) => g.id === by) ?? GROUP_BY[0];
  // The groups of the grouping asked for (the last answer stays while another is read).
  const data = result.data?.by === by ? result.data : null;
  const timed = by === "day" || by === "hour";
  let rows = data?.rows ?? [];
  if (by === "outcome") rows = [...rows].sort((a, b) => OUTCOME_ORDER.indexOf(a.key) - OUTCOME_ORDER.indexOf(b.key));
  if (by === "severity") rows = [...rows].sort((a, b) => SEVERITY_ORDER.indexOf(a.key) - SEVERITY_ORDER.indexOf(b.key));
  if (timed) rows = rows.filter((r) => r.count > 0).reverse();
  const total = data?.total ?? 0;
  const grouped = rows.reduce((n, r) => n + r.count, 0);
  const without = data && !data.more ? total - grouped : 0;
  const zone = zoneName(timeZone);
  const loading = result.loading || (!data && !result.error && !limit);
  return (
    <div className="aud-sum">
      <div className="aud-sumbar">
        <span className="aud-sumbar-label" aria-hidden="true">
          Group by
        </span>
        <Segmented label="Group by" value={by} options={GROUP_BY.map((g) => ({ value: g.id, label: g.label }))} onChange={onBy} />
        <span className="aud-sumbar-count" aria-live="polite">
          {limit ? "" : data ? `${plural(total, "entry", "entries")} · ${plural(rows.length, group.one, group.many)}${data.more ? `, the busiest ${SUMMARY_TOP}` : ""}` : "Reading…"}
        </span>
      </div>
      <div className="aud-table-wrap aud-sum-wrap" aria-busy={loading}>
        {(limit || data?.degraded || result.error) && (
          <div className="aud-notices">
            {limit && (
              <Notice
                tone="info"
                icon={Info}
                action={
                  <span className="aud-notice-actions">
                    <button type="button" className="btn-secondary aud-btn is-sm" onClick={() => onFilters((f) => ({ ...f, range: "7d" }))}>
                      Last 7 days
                    </button>
                    <button type="button" className="btn-secondary aud-btn is-sm" onClick={() => onBy("day")}>
                      Group by the day
                    </button>
                  </span>
                }
              >
                {limit} Choose a shorter period in Time, or group by the day.
              </Notice>
            )}
            {data?.degraded && <Notice tone="warn" title="Azure SQL Database can't be read right now.">These are the groups of the entries this instance recorded lately ({data.degraded}).</Notice>}
            {result.error && (
              <Notice
                tone="bad"
                action={
                  <button type="button" className="btn-secondary aud-btn" onClick={result.reload}>
                    <RefreshCw size={14} aria-hidden="true" /> Try again
                  </button>
                }
              >
                The summary could not be read: {result.error.message}
              </Notice>
            )}
          </div>
        )}
        {timed && data && rows.length > 0 && (
          <div className="aud-sum-chart">
            <ActivityChart
              series={data.rows.map((r) => ({ at: r.key, total: r.count, bad: r.failures + r.denied }))}
              bucket={by}
              timeZone={timeZone}
              height={150}
              pickLabel={title}
              label={`${title}: entries by the ${by}`}
              onPick={({ from }) => onDrill({ key: from })}
            />
          </div>
        )}
        {!limit && (
          <table className="aud-table aud-sum-table">
            <caption className="aud-sr">
              {title} grouped by {group.label.toLowerCase()}: entries, failures and refusals of each, its share of all, and when it was first and last seen. Times are {timeZone} ({zone}).
            </caption>
            <thead>
              <tr>
                <th scope="col" className="aud-sum-group">
                  {group.label}
                </th>
                <th scope="col" className="aud-sum-n">
                  Entries
                </th>
                <th scope="col" className="aud-sum-share">
                  Share
                </th>
                <th scope="col" className="aud-sum-n">
                  Failures
                </th>
                <th scope="col" className="aud-sum-n">
                  Refusals
                </th>
                <th scope="col" className="aud-sum-time is-first">
                  First seen
                </th>
                <th scope="col" className="aud-sum-time">
                  Last seen
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && !rows.length && <SkeletonRows />}
              {rows.map((row) => {
                const text = groupText(by, row, timeZone);
                const share = total ? (row.count / total) * 100 : 0;
                const open = drillable(row);
                return (
                  <tr key={row.key} className={open ? undefined : "is-static"} onClick={open ? () => onDrill(row, data.rows) : undefined}>
                    <td className="aud-sum-group">
                      {open ? (
                        <button
                          type="button"
                          className="aud-sum-open"
                          title={`${text}: ${drillHint(by, row).toLowerCase()}`}
                          aria-label={`${text}, ${plural(row.count, "entry", "entries")}: ${drillHint(by, row).toLowerCase()}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onDrill(row, data.rows);
                          }}
                        >
                          <GroupLook by={by} row={row} timeZone={timeZone} />
                        </button>
                      ) : (
                        <span className="aud-sum-static">
                          <GroupLook by={by} row={row} timeZone={timeZone} />
                        </span>
                      )}
                    </td>
                    <td className="aud-sum-n">
                      <b className="aud-num">{count(row.count)}</b>
                    </td>
                    <td className="aud-sum-share">
                      <span className="aud-share" aria-hidden="true">
                        <i style={{ width: `${Math.max(share > 0 ? 1.5 : 0, share)}%` }} />
                      </span>
                      <span className="aud-num">{share >= 10 || share === 0 ? Math.round(share) : share.toFixed(1)}%</span>
                    </td>
                    <td className={`aud-sum-n${row.failures ? " is-bad" : " is-zero"}`}>
                      <span className="aud-num">{count(row.failures)}</span>
                    </td>
                    <td className={`aud-sum-n${row.denied ? " is-warn" : " is-zero"}`}>
                      <span className="aud-num">{count(row.denied)}</span>
                    </td>
                    <td className="aud-sum-time is-first">
                      <time dateTime={row.first} title={`${stampOf(row.first, timeZone)} (${zone})`}>
                        {shortOf(row.first, timeZone)}
                      </time>
                    </td>
                    <td className="aud-sum-time">
                      <time dateTime={row.last} title={`${stampOf(row.last, timeZone)} (${zone})`}>
                        {shortOf(row.last, timeZone)}
                      </time>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {data && !rows.length && (
          <div className="aud-empty">
            <span className="aud-empty-icon">
              <Inbox size={20} aria-hidden="true" />
            </span>
            <strong>{total ? `No ${group.many} in these entries` : "No entries match these filters"}</strong>
            <p>{total ? `Group the ${plural(total, "entry", "entries")} by something else.` : "Widen the time, or remove a filter, to see groups here."}</p>
          </div>
        )}
        {data && rows.length > 0 && (
          <div className="aud-table-foot">
            <span>
              {data.more ? `The busiest ${SUMMARY_TOP} ${group.many}: narrow the filters to read the rest` : timed ? `Every ${by} with entries, newest first` : `Every ${group.one === "person or agent" ? "person and agent" : group.one}, the busiest first`}
              {without > 0 ? ` · ${without === 1 ? "1 entry has" : `${count(without)} entries have`} no ${group.one}` : ""}
            </span>
            <span>Select a row to read its entries</span>
          </div>
        )}
      </div>
    </div>
  );
}
