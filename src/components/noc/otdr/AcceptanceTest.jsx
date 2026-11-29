import { useCallback, useEffect, useMemo, useState } from "react";
import { BadgeCheck, CircleCheck, CircleX, FileCheck, FlaskConical, RefreshCw, Wrench } from "lucide-react";
import { useLive } from "../../../api.js";
import { dateTime } from "../../qnbn/qnbnKit.jsx";
import { nocApi } from "../nocApi.js";
import { db, km, TraceChart } from "./otdrKit.jsx";
import "./otdr.css";

const RULE = "Under 0.3 dB per connector + 0.7 dB/km at 1310 and 1550 nm, both directions; splices ≤ 0.10 dB, connectors ≤ 0.5 dB, return loss ≥ 35 dB.";

/**
 * The OTDR acceptance test of a new link (the order journey embeds it): run it, see both wavelengths and directions,
 * pass or fail for every event against QNBN's rule, the re-splice task a failed splice raises, the re-test after it,
 * and the certificate (a new tab, printable). `onDone(test)` after each test.
 */
export default function AcceptanceTest({ orderId = null, segments = [], label = null, onDone = null }) {
  const [test, setTest] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(Boolean(orderId));
  const [running, setRunning] = useState(false);
  const [error, setError] = useState(null);
  const [fibre, setFibre] = useState(null);
  const cables = useMemo(() => (Array.isArray(segments) ? segments.map((s) => (typeof s === "object" && s ? s.id : s)).filter(Boolean) : []), [segments]);

  const load = useCallback(async () => {
    if (!orderId) return;
    try {
      const r = await nocApi.get("otdr/acceptance", { order: orderId });
      setHistory(r.tests ?? []);
      if (r.latest) setTest((t) => (!t || t.id === r.latest.id || r.latest.attempt > t.attempt ? r.latest : t));
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [orderId]);
  useEffect(() => {
    load();
  }, [load]);
  useLive("noc.otdr.updated", load);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const t = await nocApi.post("otdr/acceptance", { orderId, segments: cables, label });
      setTest(t);
      setFibre(null);
      setHistory((h) => [{ id: t.id, result: t.result, attempt: t.attempt, at: t.at }, ...h.filter((x) => x.id !== t.id)]);
      onDone?.(t);
    } catch (e) {
      setError(e.message);
    } finally {
      setRunning(false);
    }
  };
  const open = async (id) => {
    try {
      const t = await nocApi.get(`otdr/acceptance/${encodeURIComponent(id)}`);
      setTest(t);
      setFibre(null);
    } catch (e) {
      setError(e.message);
    }
  };

  const failed = test?.result === "fail";
  const task = test?.task ?? null;
  const canRun = Boolean(cables.length || orderId);
  const shownFibre = fibre ?? test?.failures?.[0]?.fibre ?? 1;
  const current = test?.fibres?.find((f) => f.n === shownFibre) ?? test?.fibres?.[0] ?? null;
  return (
    <section className="otdr-accept" aria-label="OTDR acceptance test">
      <div className="otdr-accept-bar">
        <div>
          <b>
            <FlaskConical size={15} aria-hidden="true" /> OTDR acceptance test{test ? ` · ${test.id}` : ""}
          </b>
          <span>{test ? `${test.link.aName} ↔ ${test.link.bName} · ${km(test.link.opticalKm, 3)} km of fibre · ${test.fibres.length} fibre${test.fibres.length === 1 ? "" : "s"} · ${test.link.connectors} connectors` : label || (cables.length ? cables.join(" → ") : "The new link's cables")}</span>
        </div>
        <div className="aur-actions">
          {test && (
            <a className="aur-btn is-ghost is-small" href={nocApi.href(`otdr/acceptance/${test.id}/certificate`)} target="_blank" rel="noreferrer">
              <FileCheck size={14} aria-hidden="true" /> Open the certificate
            </a>
          )}
          <button type="button" className="aur-btn is-small" disabled={running || !canRun} onClick={run}>
            {test ? <RefreshCw size={14} aria-hidden="true" /> : <FlaskConical size={14} aria-hidden="true" />}
            {running ? "Testing…" : test ? (failed && task?.status === "open" ? "Re-test after the re-splice" : "Run the test again") : "Run the acceptance test"}
          </button>
        </div>
      </div>

      {history.length > 1 && (
        <div className="otdr-history" role="group" aria-label="Tests of this order">
          Tests:
          {history.map((h) => (
            <button key={h.id} type="button" aria-pressed={test?.id === h.id} onClick={() => open(h.id)} title={`${h.result === "pass" ? "Pass" : "Fail"} · attempt ${h.attempt}`}>
              {h.id} · {h.result === "pass" ? "pass" : "fail"}
            </button>
          ))}
        </div>
      )}
      {error && <div className="aur-empty">The acceptance test could not run: {error}</div>}
      {running && (
        <div className="otdr-running" role="status">
          <span className="otdr-spin" aria-hidden="true" />
          Testing every fibre from both ends at 1310 and 1550 nm with 1 km launch and receive cables…
        </div>
      )}
      {!test && !running && (loading ? <div className="aur-empty aur-scan">Reading the acceptance tests of {orderId}…</div> : canRun ? <div className="aur-empty">Not tested yet. The test runs every fibre of the link in both directions at 1310 and 1550 nm. {RULE}</div> : <div className="aur-empty">Give the link's cables to test it.</div>)}

      {test && !running && (
        <>
          <div className={`otdr-verdict ${failed ? "is-fail" : "is-pass"}`}>
            <span className="otdr-stamp">
              {failed ? <CircleX size={16} aria-hidden="true" /> : <BadgeCheck size={16} aria-hidden="true" />}
              {failed ? "FAIL" : "PASS"}
            </span>
            <div className="otdr-verdict-text">
              <b>{failed ? `${test.failures.length} event${test.failures.length === 1 ? "" : "s"} over the limit: not accepted` : `Accepted: every fibre within QNBN's rule${test.afterTask ? ` after re-splice ${test.afterTask}` : ""}`}</b>
              <span>
                Attempt {test.attempt} · {dateTime(test.at)} · {test.method.pulse} · {test.method.averagingS} s · instrument {test.instrument.serial}
                {test.by ? ` · run by ${test.by}` : ""}
              </span>
            </div>
          </div>

          {task && (
            <div className={`otdr-task${task.status === "done" ? " is-done" : ""}`}>
              {task.status === "done" ? <CircleCheck size={20} aria-hidden="true" /> : <Wrench size={20} aria-hidden="true" />}
              <div>
                <b>
                  {task.id} · {task.kind} {task.status === "done" ? "done" : "required"}
                </b>
                {task.text}. {task.crew} (lead {task.lead}){task.segment ? ` · ${task.segment} at route km ${km(task.cableKm, 2)}` : ""}
                {task.status === "done" && task.doneAt ? ` · done ${dateTime(task.doneAt)}` : ""}
              </div>
              {task.status === "open" && (
                <button type="button" className="aur-btn is-small" disabled={running} onClick={run}>
                  Re-test
                </button>
              )}
            </div>
          )}

          <div className="aur-scroll">
            <table className="aur-table otdr-totals">
              <thead>
                <tr>
                  <th>Fibre</th>
                  <th>Wavelength</th>
                  <th className="is-num">A→B dB</th>
                  <th className="is-num">B→A dB</th>
                  <th className="is-num">Average</th>
                  <th className="is-num">Limit</th>
                  <th className="is-num">Margin</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {test.fibres.flatMap((f) =>
                  [1310, 1550].map((w) => {
                    const t = f.totals[w];
                    return (
                      <tr key={`${f.n}-${w}`}>
                        <td>Fibre {f.n}</td>
                        <td>{w} nm</td>
                        <td className="is-num aur-mono">{db(t.ab, 3)}</td>
                        <td className="is-num aur-mono">{db(t.ba, 3)}</td>
                        <td className="is-num aur-mono">{db(t.avg, 3)}</td>
                        <td className="is-num aur-mono">{db(t.limitDb, 2)}</td>
                        <td className="is-num aur-mono">{db(t.marginDb, 2)}</td>
                        <td className={t.pass ? "is-pass" : "is-fail"}>{t.pass ? "Pass" : "Fail"}</td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
          </div>

          {test.fibres.length > 1 && (
            <div className="otdr-seg" role="group" aria-label="Fibre">
              {test.fibres.map((f) => (
                <button key={f.n} type="button" aria-pressed={current?.n === f.n} onClick={() => setFibre(f.n)}>
                  Fibre {f.n} {f.pass ? "✓" : "✗"}
                </button>
              ))}
            </div>
          )}

          {current && test.traces && (
            <div className="otdr-accept-charts">
              {test.traces
                .filter((tr) => tr.fibre === current.n)
                .map((tr) => (
                  <AcceptChart key={`${test.id}-${tr.fibre}-${tr.wavelength}`} tr={tr} test={test} totals={current.totals[tr.wavelength]} />
                ))}
            </div>
          )}

          {current && (
            <div className="otdr-table-wrap aur-scroll">
              <table className="aur-table otdr-events">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Event</th>
                    <th className="is-num">km from A</th>
                    <th className="is-num">1310 avg</th>
                    <th className="is-num">1550 avg</th>
                    <th className="is-num">A→B / B→A 1550</th>
                    <th className="is-num">Refl.</th>
                    <th className="is-num">Limit</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {current.events.map((e) => (
                    <tr key={e.n} className={e.pass ? "" : "is-fault"}>
                      <td className="aur-mono">{e.n}</td>
                      <td>
                        <span className={`otdr-type is-${e.type}`}>
                          <i aria-hidden="true" />
                          {e.type === "splice" ? "Splice" : "Connector"}
                        </span>
                        <div className="otdr-note">{e.label}{e.note ? ` · ${e.note}` : ""}</div>
                      </td>
                      <td className="is-num aur-mono">{km(e.kmA, 3)}</td>
                      <td className="is-num aur-mono">{db(e.loss[1310].avg, 3)}</td>
                      <td className="is-num aur-mono">{db(e.loss[1550].avg, 3)}</td>
                      <td className="is-num aur-mono">
                        {db(e.loss[1550].ab, 3)} / {db(e.loss[1550].ba, 3)}
                      </td>
                      <td className="is-num aur-mono">{e.reflectance ? db(e.reflectance.ab, 1) : "–"}</td>
                      <td className="is-num aur-mono">≤ {db(e.limitDb, 2)}</td>
                      <td className={e.pass ? "otdr-pass" : "otdr-fail"}>{e.pass ? "Pass" : "Fail"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="otdr-legend">
            <span>{RULE}</span>
          </div>
        </>
      )}
    </section>
  );
}

/** One acceptance trace (A→B and B→A mirrored), with its own zoom. */
function AcceptChart({ tr, test, totals }) {
  const [zoom, setZoom] = useState(null);
  return (
    <div className="otdr-accept-chart">
      <header>
        <span>{tr.wavelength} nm · A→B and B→A (mirrored)</span>
        <span className={totals.pass ? "otdr-pass" : "otdr-fail"}>{db(totals.avg, 2)} dB average</span>
      </header>
      <TraceChart
        series={[
          { key: "ab", label: `A→B from ${test.link.aName}`, tone: "ab", points: tr.ab },
          { key: "ba", label: `B→A from ${test.link.bName}`, tone: "ba", points: tr.ba },
        ]}
        markers={tr.markers.map((m) => ({ n: m.n, x: m.x, type: m.pass ? m.type : "fail", fault: !m.pass, label: String(m.n), tip: `${m.n}. ${m.label}` }))}
        range={zoom}
        full={[0, tr.totalKm * 1.02]}
        onZoom={setZoom}
        height={210}
        compact
        shades={tr.leads.map((l) => ({ ...l, kind: "lead" }))}
        label={`Acceptance trace of fibre ${tr.fibre} at ${tr.wavelength} nm, both directions`}
        xTitle="km from the OTDR"
      />
    </div>
  );
}
