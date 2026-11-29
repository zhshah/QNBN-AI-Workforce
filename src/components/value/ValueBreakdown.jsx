import { useState } from "react";
import { Calculator, CircleSlash, ListChecks, Quote, Scale, Sparkles } from "lucide-react";
import { periodText, qar, qarYear, unitText, yearBasis } from "./valueLedger.js";
import ValueSource from "./ValueSource.jsx";
import "./value.css";

const SOURCE = { fabric: "counted in Microsoft Fabric", model: "counted in the hotel's 90-day record (the same record Microsoft Fabric holds)" };
const int = (n) => Math.round(n).toLocaleString("en-US");

function Line({ line, open }) {
  return (
    <tr className="vb-line" title={open ? undefined : line.why}>
      <td>
        <span className="vb-what">{line.what}</span>
        <span className={`vb-why${open ? " is-open" : ""}`}>{line.why}</span>
      </td>
      <td className="vb-num">
        {int(line.count)}
        {line.countUnit ? ` ${line.countUnit}` : ""}
      </td>
      <td className="vb-num vb-each">
        <b>{unitText(line.unit)}</b>
        <small>{line.formula}</small>
      </td>
      <td className="vb-num vb-amount">{qar(line.total)}</td>
    </tr>
  );
}

function Group({ category, open, note }) {
  return (
    <tbody className={`vb-group is-${category.key}`}>
      <tr className="vb-cat">
        <th scope="rowgroup" colSpan={3}>
          {category.label}
          {note && <small>{note}</small>}
        </th>
        <td className="vb-num vb-amount">{qar(category.subtotal)}</td>
      </tr>
      {category.lines.map((line) => (
        <Line key={line.key} line={line} open={open} />
      ))}
    </tbody>
  );
}

/**
 * How the agents' value is calculated, line by line, for anyone to check: what the agents did, how many times in the
 * record, the value each and why, the totals, the day and the year, the assumptions and whose figures they are (Admin ›
 * Value model), what is left out, a sanity check against the hotel's own revenue, and today so far. The expected basis
 * by default; "All warnings" shows the top of the range.
 */
export default function ValueBreakdown({ ledger, kicker = true }) {
  const [view, setView] = useState("expected");
  const [open, setOpen] = useState(false);
  if (!ledger) return <p className="vb-loading">Reading the value ledger…</p>;
  const { period, today } = ledger;
  const s = ledger.scenarios[view] ?? ledger.last90;
  const value = s.categories.filter((c) => c.key !== "aicost" && c.lines.length);
  const cost = s.categories.find((c) => c.key === "aicost");
  const z = s.sanity;
  const days = period.days;
  const chance = ledger.last90.assumptions.find((a) => a.key === "breakdownChance")?.value.split(" (")[0];
  return (
    <section className="vb" aria-label="How the value is calculated">
      <header className="vb-head">
        <div className="vb-head-text">
          {kicker && (
            <span className="vb-kicker">
              <Calculator size={13} aria-hidden="true" /> How we calculated this
            </span>
          )}
          <h3 className="vb-title">
            {qar(s.perYear)} a year{" "}
            <small>
              {yearBasis(ledger)}
              {view === "allWarnings" ? " · the top of the range" : ""}
            </small>
          </h3>
          <p className="vb-period">
            {periodText(period)} · {days} complete hotel days, {SOURCE[period.source] ?? period.source} · every line is a count × a value each, rounded to the riyal
          </p>
          <ValueSource inputs={ledger.inputs} />
        </div>
        <div className="vb-toggle" role="group" aria-label="How the equipment warnings are counted">
          <button type="button" aria-pressed={view === "expected"} onClick={() => setView("expected")}>
            <b>Expected</b>
            <small>
              {chance ?? "Some"} warnings · {qarYear(ledger.scenarios.expected.perYear)} a year
            </small>
          </button>
          <button type="button" aria-pressed={view === "allWarnings"} onClick={() => setView("allWarnings")}>
            <b>All warnings as breakdowns</b>
            <small>top of the range · {qarYear(ledger.scenarios.allWarnings.perYear)} a year</small>
          </button>
        </div>
      </header>

      <figure className="vb-quote">
        <Quote size={16} aria-hidden="true" />
        <blockquote>{s.summary}</blockquote>
        <figcaption>In plain words, to read aloud</figcaption>
      </figure>

      <div className="vb-grid">
        <div className="vb-main">
          <div className="vb-table-head">
            <span>The last {days} days, line by line</span>
            <button type="button" className="vb-reasons" aria-pressed={open} onClick={() => setOpen(!open)}>
              {open ? "Shorten the reasons" : "Show every reason in full"}
            </button>
          </div>
          <table className="vb-table">
            <colgroup>
              <col />
              <col className="vb-col-count" />
              <col className="vb-col-each" />
              <col className="vb-col-total" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col">What the agents did</th>
                <th scope="col">How many times in {days} days</th>
                <th scope="col">Value each</th>
                <th scope="col">Total</th>
              </tr>
            </thead>
            {value.map((c) => (
              <Group key={c.key} category={c} open={open} />
            ))}
            <tbody className="vb-sum">
              <tr>
                <th scope="row" colSpan={3}>
                  Value created <small>the {value.length} subtotals above added up</small>
                </th>
                <td className="vb-num vb-amount">{qar(s.created)}</td>
              </tr>
            </tbody>
            {cost && <Group category={cost} open={open} note="subtracted" />}
            <tfoot>
              <tr className="vb-net">
                <th scope="row" colSpan={3}>
                  Value in the last {days} days <small>{qar(s.created)} − {qar(s.cost)}</small>
                </th>
                <td className="vb-num vb-amount">{qar(s.total)}</td>
              </tr>
              <tr className="vb-day">
                <th scope="row" colSpan={3}>
                  A day <small>{qar(s.total)} ÷ {days} days, rounded</small>
                </th>
                <td className="vb-num vb-amount">{qar(s.perDay)}</td>
              </tr>
              <tr className="vb-year">
                <th scope="row" colSpan={3}>
                  A year <small>{qar(s.perDay)} × 365, {yearBasis(ledger)}</small>
                </th>
                <td className="vb-num vb-amount">{qar(s.perYear)}</td>
              </tr>
            </tfoot>
          </table>
        </div>

        <aside className="vb-side">
          <section className="vb-card is-sanity">
            <h4 className="vb-h">
              <Scale size={14} aria-hidden="true" /> Is it plausible?
            </h4>
            <dl className="vb-checks">
              <div>
                <dt>{z.pctOfRoomRevenue?.toFixed(1)}% of the hotel's room revenue</dt>
                <dd>
                  {qar(s.perYear)} ÷ {qar(z.roomRevenueYear)} of room revenue a year: {z.rooms} rooms × {z.occupancyPct.toFixed(1)}% occupied × {qar(z.adr)} average rate × 365 nights
                </dd>
              </div>
              <div>
                <dt>QAR {z.perRoomNight?.toFixed(2)} per room per night</dt>
                <dd>
                  {qar(s.perDay)} a day ÷ {z.rooms} rooms
                </dd>
              </div>
              <div>
                <dt>QAR {z.valuePerQarOfCost?.toFixed(1)} of value for every QAR 1 of AI and Azure cost</dt>
                <dd>
                  {qar(s.created)} ÷ {qar(s.cost)}: the AI and Azure running cost is {z.costShare?.toFixed(1)}% of the value it creates
                </dd>
              </div>
            </dl>
          </section>
          <section className="vb-card">
            <h4 className="vb-h">
              <ListChecks size={14} aria-hidden="true" /> The assumptions
            </h4>
            <ul className="vb-assume">
              {s.assumptions.map((a) => (
                <li key={a.key}>
                  <span>{a.label}</span>
                  <b>{a.value}</b>
                  <small>{a.note}</small>
                </li>
              ))}
            </ul>
          </section>
          <section className="vb-card">
            <h4 className="vb-h">
              <CircleSlash size={14} aria-hidden="true" /> Not counted
            </h4>
            <ul className="vb-left">
              {s.notCounted.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </section>
          <section className="vb-card is-today">
            <h4 className="vb-h">
              <Sparkles size={14} aria-hidden="true" /> Today so far · live <b>{qar(today.total)}</b>
            </h4>
            {today.items.length ? (
              <ul className="vb-today">
                {today.items.slice(0, 6).map((item, i) => (
                  <li key={`${item.label}-${i}`}>
                    <span>
                      {item.label}
                      {item.basis && <small>{item.basis}</small>}
                    </span>
                    <b className={item.amount < 0 ? "is-cost" : ""}>{qar(item.amount)}</b>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="vb-note">Nothing booked yet today: value is booked when a mission completes.</p>
            )}
            <p className="vb-note">
              The same rules with the actual prices and fees, less the AI's usage today{today.items.length > 6 ? ` · ${today.items.length - 6} more items` : ""}. Not part of the {days} days or the year.
            </p>
          </section>
        </aside>
      </div>
    </section>
  );
}
