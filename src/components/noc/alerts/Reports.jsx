import { useState } from "react";
import { BellRing, Bot, CheckCheck, ChevronsUp, CircleCheck, CircleX, Download, FileBarChart, Gauge, Hourglass, Inbox, Layers, Mail, OctagonAlert, Radio, ShieldCheck, Sparkles, Timer, Users, Volume2, XCircle } from "lucide-react";
import { useLive } from "../../../api.js";
import { alertsApi } from "./alertsApi.js";
import { AgentAvatar, agentName, BarList, Btn, Card, CrewTag, dohaDay, dohaTime, Empty, ErrorNote, Kpi, mins, Note, num, pct, PersonAvatar, plural, Segmented, SEVERITY, SevChip, Skeleton, SourceMark, SplitBar, TrendChart, useCoalesced, useGate, useRead } from "./alertsKit.jsx";

const RANGES = [
  { value: "24h", label: "24 h" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
];
const RANGE_TEXT = { "24h": "the last 24 hours", "7d": "the last 7 days", "30d": "the last 30 days", "90d": "the last 90 days" };

/**
 * NOC reports: how the NOC handled its alerts over a period: volumes, response and resolution times against the SLA,
 * escalations, noise, and the work split between people and the AI agents; by severity, source, resource, crew and
 * assignee. Export as CSV, or email it to the duty managers.
 */
export default function Reports() {
  const gate = useGate();
  const [range, setRange] = useState("7d");
  const report = useRead(() => alertsApi.reports(range), [range], { pollMs: 300_000 });
  const sources = useRead(() => alertsApi.sources(), []);
  const kinds = Object.fromEntries((sources.data?.sources ?? []).map((s) => [s.id, s.kind]));
  const reload = useCoalesced(report.reload, 15_000);
  useLive("noc.alerts.updated", reload);
  const [sending, setSending] = useState(null);
  const r = report.data;
  const k = r?.kpis;
  const send = async () => {
    setSending({ busy: true });
    try {
      const out = await alertsApi.sendReport(range, ["duty-managers"]);
      setSending({ result: out.sent ?? [] });
    } catch (e) {
      setSending({ error: e.message });
    }
  };
  const mail = gate("messages.send");
  // Hours for a day; for longer periods each date once (several buckets can fall on one day).
  const timeLabel = (at, i) => {
    if (range === "24h") return dohaTime(at);
    const day = dohaDay(at).replace(/^\w+ /, "");
    return i > 0 && r?.trend?.[i - 1] && dohaDay(r.trend[i - 1].at).replace(/^\w+ /, "") === day ? "" : day;
  };
  const times = (x) => [x.mttaMin != null ? `MTTA ${mins(x.mttaMin)}` : null, x.mttrMin != null ? `MTTR ${mins(x.mttrMin)}` : null].filter(Boolean).join(" · ") || "No times yet";
  const sentOk = sending?.result?.filter((s) => s.ok) ?? [];
  const sentBad = sending?.result?.filter((s) => !s.ok) ?? [];
  const severityMax = Math.max(0, ...(r?.bySeverity ?? []).map((x) => x.raised));
  const resolvedBy = k ? [{ key: "agents", label: "AI agents", value: k.agentResolved ?? 0, tone: "agents" }, { key: "people", label: "People", value: k.humanResolved ?? 0, tone: "people" }, { key: "source", label: "Cleared at the source", value: k.sourceResolved ?? Math.max(0, (k.resolved ?? 0) - (k.agentResolved ?? 0) - (k.humanResolved ?? 0)), tone: "muted" }] : [];
  return (
    <div className="nal nal-reports">
      <header className="nal-page-head">
        <div>
          <h2>
            <FileBarChart size={18} aria-hidden="true" /> NOC reports
          </h2>
          <p>{r ? `${dohaDay(r.from)}, ${dohaTime(r.from)} to ${dohaDay(r.to)}, ${dohaTime(r.to)} · Doha time` : `Alerts over ${RANGE_TEXT[range]}`}</p>
        </div>
        <div className="nal-page-actions">
          <Segmented label="Period" value={range} options={RANGES} onChange={setRange} />
          <a className="nal-btn is-ghost is-md" href={alertsApi.exportHref(range)} download>
            <Download size={14} aria-hidden="true" /> Export CSV
          </a>
          <Btn tone="primary" icon={Mail} gate={mail} busy={sending?.busy} onClick={send} title="Email this report to the four crews' duty managers">
            Email to duty managers
          </Btn>
        </div>
      </header>
      {sending?.error && (
        <Note tone="bad" icon={CircleX}>
          The report was not sent: {sending.error}
        </Note>
      )}
      {sending?.result && (
        <Note tone={sentBad.length ? "warn" : "ok"} icon={sentBad.length ? XCircle : CircleCheck}>
          {sentOk.length ? `Sent to ${sentOk.map((s) => s.to).join(", ")}.` : "Not sent to anyone."}
          {sentBad.length ? ` Not delivered to ${sentBad.map((s) => s.to).join(", ")}.` : ""}
        </Note>
      )}

      {report.error && !r ? (
        <ErrorNote error={report.error} onRetry={report.reload} title="The report could not be read" />
      ) : !r ? (
        <Skeleton kpis={11} rows={6} />
      ) : (
        <>
          <section className="nal-kpis is-report" aria-label="Figures" aria-busy={report.loading || undefined}>
            <Kpi icon={BellRing} label="Raised" value={num(k.raised)} note={RANGE_TEXT[range]} />
            <Kpi icon={CheckCheck} label="Resolved" value={num(k.resolved)} note={k.raised ? `${pct((k.resolved / k.raised) * 100, 0)} of raised` : " "} tone="ok" />
            <Kpi icon={Inbox} label="Open now" value={num(k.open)} note="not resolved" tone={k.open ? "warn" : "ok"} />
            <Kpi icon={Hourglass} label="MTTA" value={mins(k.mttaMin)} note="mean time to acknowledge" />
            <Kpi icon={Gauge} label="MTTR" value={mins(k.mttrMin)} note="mean time to resolve" />
            <Kpi icon={Timer} label="Ack SLA" value={pct(k.ackSlaPct)} note="acknowledged in time" tone={slaTone(k.ackSlaPct)} />
            <Kpi icon={ShieldCheck} label="Resolve SLA" value={pct(k.resolveSlaPct)} note="resolved in time" tone={slaTone(k.resolveSlaPct)} />
            <Kpi icon={ChevronsUp} label="Escalated" value={num(k.escalated)} note={k.raised ? `${pct((k.escalated / k.raised) * 100)} of raised` : " "} tone={k.escalated ? "warn" : ""} />
            <Kpi icon={Volume2} label="False positives" value={pct(k.falsePositivePct)} note="noise to tune out" tone={k.falsePositivePct != null && k.falsePositivePct > 10 ? "warn" : ""} />
            <Kpi icon={Sparkles} label="AI-triaged" value={num(k.agentTriaged)} note={k.raised ? `${pct((k.agentTriaged / k.raised) * 100, 0)} of raised` : " "} tone="ai" />
            <div className="nal-kpi is-plain nal-kpi-split">
              <span className="nal-kpi-top">
                <span className="nal-kpi-icon" aria-hidden="true">
                  <Bot size={14} />
                </span>
                <span className="nal-kpi-label">Resolved by</span>
              </span>
              <SplitBar label="Resolved by" parts={resolvedBy} />
            </div>
          </section>

          <div className="nal-report-grid">
            <Card icon={Radio} title="Raised and resolved" sub={RANGE_TEXT[range]} className="is-wide">
              {r.trend?.length > 1 ? (
                <>
                  <TrendChart points={r.trend} height={220} label={`Alerts raised and resolved over ${RANGE_TEXT[range]}`} timeLabel={timeLabel} tip={(p) => `${range === "24h" ? dohaTime(p.at) : dohaDay(p.at)} · ${num(p.raised)} raised · ${num(p.resolved)} resolved`} />
                  <ul className="nal-legend">
                    <li>
                      <i className="is-raised" aria-hidden="true" /> Raised <b>{num(r.trend.reduce((n, p) => n + p.raised, 0))}</b>
                    </li>
                    <li>
                      <i className="is-resolved" aria-hidden="true" /> Resolved <b>{num(r.trend.reduce((n, p) => n + p.resolved, 0))}</b>
                    </li>
                  </ul>
                </>
              ) : (
                <Empty compact title="Not enough data yet">The trend appears once alerts have been raised over the period.</Empty>
              )}
            </Card>

            <Card icon={OctagonAlert} title="By severity" sub="Raised, with the mean times">
              <BarList
                label="Alerts by severity"
                max={severityMax}
                rows={(r.bySeverity ?? []).map((x) => ({ key: x.severity, label: SEVERITY[x.severity]?.label ?? x.severity, value: x.raised, tone: x.severity, lead: <SevChip severity={x.severity} bare />, note: times(x) }))}
                empty="No alert in this period."
              />
            </Card>

            <Card icon={Layers} title="By source" sub="Raised, and how many were false positives">
              <BarList
                label="Alerts by source"
                rows={[...(r.bySource ?? [])].sort((a, b) => b.raised - a.raised).map((x) => ({ key: x.id, label: x.name, value: x.raised, lead: <SourceMark source={{ id: x.id, name: x.name, kind: x.kind ?? kinds[x.id] ?? kindGuess(x.id) }} size={20} />, note: x.falsePositive ? `${num(x.falsePositive)} false positive${x.falsePositive === 1 ? "" : "s"} (${pct((x.falsePositive / Math.max(1, x.raised)) * 100)})` : "no false positive" }))}
                empty="No source raised an alert in this period."
              />
            </Card>

            <Card icon={Volume2} title="Noisiest resources" sub="The ten that raised the most: candidates for tuning">
              <BarList label="Noisiest resources" rows={(r.noisy ?? []).slice(0, 10).map((x, i) => ({ key: `${x.resource}-${i}`, label: <span className="nal-mono">{x.resource}</span>, value: x.raised, tone: "amber", note: [x.site, x.occurrences ? plural(x.occurrences, "firing") : null].filter(Boolean).join(" · ") || null }))} empty="No resource stands out." />
            </Card>

            <Card icon={Users} title="By crew" sub="What each crew handled on its shifts">
              <BarList label="Alerts by crew" rows={(r.byShift ?? []).map((x) => ({ key: x.crew, label: x.crew, value: x.raised, lead: <CrewTag crew={{ id: x.crew.replace(/^Crew\s+/i, ""), name: x.crew }} size="dot" />, note: times(x) }))} empty="No shift data in this period." />
            </Card>

            <Card icon={Bot} title="By assignee" sub="People and AI agents, by alerts handled">
              <BarList
                label="Alerts by assignee"
                rows={[...(r.byAssignee ?? [])].sort((a, b) => b.handled - a.handled).slice(0, 10).map((x, i) => ({ key: `${x.kind}-${x.name}-${i}`, label: x.kind === "agent" ? `${agentName(x.key ?? x.name) || x.name}` : x.name, value: x.handled, tone: x.kind === "agent" ? "agents" : x.kind === "person" ? "people" : "muted", lead: x.kind === "agent" ? <AgentAvatar agent={x.key ?? x.name} size={20} /> : x.kind === "person" ? <PersonAvatar id={x.id} name={x.name} size={20} /> : <SourceMark source={{ kind: x.sourceKind ?? "platform", name: x.name }} size={20} />, note: `${x.kind === "agent" ? "AI agent" : x.kind === "person" ? "Person" : "Cleared at the source"} · MTTR ${mins(x.mttrMin)}` }))}
                empty="Nobody handled an alert in this period."
              />
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

const kindGuess = (id) => (id === "network-twin" ? "network-twin" : id === "network-alarms" ? "network-alarms" : id === "tmf642" ? "tmf642" : id === "manual" ? "manual" : id === "platform" ? "platform" : null);
const slaTone = (v) => (v == null || !Number.isFinite(Number(v)) ? "" : v < 90 ? "bad" : v < 95 ? "warn" : "ok");
