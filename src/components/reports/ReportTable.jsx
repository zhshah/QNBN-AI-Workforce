import { useMemo } from "react";
import { ArrowUpRight, Download, LoaderCircle } from "lucide-react";
import { shortOf, stampOf, zoneName } from "../audit/auditApi.js";
import { ActorMark, OutcomeBadge, SeverityMark, actorKindLabel } from "../audit/auditKit.jsx";
import { StatePill } from "./reportKit.jsx";
import { NUMERIC_TYPES, cellText, columnDigits, currencyCode } from "./reportsApi.js";

/** A cell by its column's type: a person or agent with their mark, an outcome or severity chip, a time, a number. */
export function Cell({ value, type, row, column, timeZone, currency, digits = null }) {
  if (value == null || value === "") return <span className="rep-muted">—</span>;
  switch (type) {
    case "actor": {
      const a = typeof value === "object" ? value : { kind: "person", name: String(value) };
      const kind = a.kind && a.kind !== "person" ? actorKindLabel(a.kind) : null;
      const sub = a.upn || (kind && kind !== a.name ? kind : null);
      return (
        <span className="rep-actor">
          <ActorMark actor={a} size={24} />
          <span>
            <strong title={a.name ?? ""}>{a.name ?? "—"}</strong>
            {sub && <small title={sub}>{sub}</small>}
          </span>
        </span>
      );
    }
    case "outcome":
      return <OutcomeBadge outcome={value} />;
    case "severity":
      return <SeverityMark severity={value} always />;
    case "tone":
      return <StatePill tone={value}>{row?.[`${column}Text`]}</StatePill>;
    case "time":
      return (
        <time className="rep-time" dateTime={value} title={`${stampOf(value, timeZone)} (${zoneName(timeZone)})`}>
          {shortOf(value, timeZone)}
        </time>
      );
    default:
      if (NUMERIC_TYPES.has(type)) return <span className="rep-num">{cellText(value, type, currency, digits)}</span>;
      return (
        <span className="rep-text" title={typeof value === "object" ? undefined : String(value)}>
          {typeof value === "object" ? (value.name ?? value.label ?? JSON.stringify(value)) : String(value)}
        </span>
      );
  }
}

/** A money column's heading says its currency ("Cost (QAR)"). */
const headingOf = (c, currency) => (c.type === "usd" && !c.label.includes(currencyCode(currency)) ? `${c.label} (${currencyCode(currency)})` : c.label);

/** What a row is called for its actions ("Open Fatima Al-Kuwari in Audit & logs"). */
function rowName(row, columns) {
  for (const c of columns) {
    const v = row[c.key];
    if (v == null || v === "") continue;
    if (c.type === "actor") return v.name ?? String(v);
    if (c.type === "text") return String(v);
  }
  return "this row";
}

/**
 * One of a report's tables: typed cells, numbers right-aligned in tabular figures, its CSV, and Open in Audit & logs for
 * the whole table (`drill`) and for each row that maps to entries (`_drill`).
 */
export default function ReportTable({ table, timeZone, currency, onDrill, onExport, exporting = false }) {
  const columns = table.columns ?? [];
  const rows = table.rows ?? [];
  const digits = useMemo(() => columnDigits(columns, rows, currency), [columns, rows, currency]);
  const drillRows = rows.some((r) => r._drill);
  const wide = columns.length + (drillRows ? 1 : 0) > 4;
  const titleId = `rep-t-${String(table.id).replace(/[^\w-]/g, "")}`;
  return (
    <section className={`rep-card rep-table-card${wide ? " is-wide" : ""}`} aria-labelledby={titleId}>
      <header className="rep-card-head">
        <div className="rep-card-title">
          <h3 id={titleId}>{table.title}</h3>
          {table.description && <p>{table.description}</p>}
        </div>
        {rows.length > 0 && (
          <div className="rep-card-actions rep-noprint">
            {table.drill && (
              <button type="button" className="btn-secondary rep-btn is-small" onClick={() => onDrill(table.drill)}>
                <ArrowUpRight size={14} aria-hidden="true" /> Open in Audit & logs
              </button>
            )}
            <button type="button" className="btn-secondary rep-btn is-small" onClick={onExport} disabled={exporting} aria-label={`Export ${table.title} as CSV`}>
              {exporting ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />} CSV
            </button>
          </div>
        )}
      </header>
      {rows.length ? (
        <div className="rep-table-scroll">
          <table className="rep-table">
            <caption className="rep-sr">
              {table.title}
              {table.description ? `: ${table.description}` : ""}
            </caption>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} scope="col" className={NUMERIC_TYPES.has(c.type) ? "is-num" : `is-${c.type}`}>
                    {headingOf(c, currency)}
                  </th>
                ))}
                {drillRows && (
                  <th scope="col" className="rep-col-drill">
                    <span className="rep-sr">Open in Audit & logs</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id ?? i}>
                  {columns.map((c, j) => {
                    const Tag = j === 0 ? "th" : "td";
                    return (
                      <Tag key={c.key} scope={j === 0 ? "row" : undefined} className={NUMERIC_TYPES.has(c.type) ? "is-num" : `is-${c.type}`}>
                        <Cell value={r[c.key]} type={c.type} row={r} column={c.key} timeZone={timeZone} currency={currency} digits={digits[c.key] ?? null} />
                      </Tag>
                    );
                  })}
                  {drillRows && (
                    <td className="rep-col-drill">
                      {r._drill && (
                        <button type="button" className="rep-icon-btn is-ghost is-small rep-noprint" onClick={() => onDrill(r._drill)} aria-label={`Open ${rowName(r, columns)} in Audit & logs`} title="Open in Audit & logs">
                          <ArrowUpRight size={14} aria-hidden="true" />
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="rep-empty-line">{table.empty || "Nothing in this period."}</p>
      )}
      {table.more && (
        <p className="rep-card-note">
          The first {rows.length} rows are shown{table.drill ? "; Open in Audit & logs lists every entry" : ""}.
        </p>
      )}
    </section>
  );
}
