import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Banknote, ChartColumn, CircleCheck, Clock, Gauge, Gavel, Landmark, LoaderCircle, MessageSquareQuote, Network, Printer, Radio, Receipt, RefreshCw, Sunrise, Target, TriangleAlert, Users, Volume2, VolumeX } from "lucide-react";
import { useLive } from "../../../api.js";
import { nocApi } from "../nocApi.js";
import { TargetGauge } from "../../qnbn/qnbnKit.jsx";
import ClientHealth from "./ClientHealth.jsx";
import RevenueAssurance from "./RevenueAssurance.jsx";
import { dayText, dohaToday, pctText, qarShort, Rag, RAG_TONE, RISK_TONE, SEG_VAR, SegmentChart, signedPct, timeText, useSpeech, useThrottled } from "./execKit.jsx";
import { AskWorkforceCard, DecisionsCard, GrowthCard, SavePlansCard, ValueMonthCard, WorkforceLine, WorkforceTodaySection } from "./execWorkforce.jsx";
import "../../qnbn/qnbn.css";
import "./exec.css";

const LANG_KEY = "qnbn.ceo.brief.lang";
const readLang = () => {
  try {
    return window.localStorage.getItem(LANG_KEY) === "ar" ? "ar" : "en";
  } catch {
    return "en";
  }
};
const saveLang = (lang) => {
  try {
    window.localStorage.setItem(LANG_KEY, lang);
  } catch {
    /* private browsing: the choice lasts for the visit */
  }
};

const AREA_ICON = { network: Network, customers: Users, money: Banknote, risks: TriangleAlert, decisions: Gavel };
const WORDS = {
  en: {
    title: "Morning brief",
    listen: "Listen",
    stop: "Stop",
    refresh: "Refresh",
    writing: "Writing today's brief…",
    unavailable: "Today's brief is not written yet.",
    ai: "Prepared by the AI workforce",
    rules: "Prepared from QNBN's records",
    at: (t) => `at ${t}`,
    areas: { network: "Network", customers: "Customers", money: "Money", risks: "Risks", decisions: "Decisions" },
    noSpeech: "Reading aloud is not available in this browser",
    noVoice: "No English voice on this device: the browser's default voice reads it",
    listenLabel: "Read the brief aloud",
    refreshLabel: "Write today's brief again from the latest figures",
  },
  ar: {
    title: "الموجز الصباحي",
    listen: "استماع",
    stop: "إيقاف",
    refresh: "تحديث",
    writing: "جارٍ إعداد موجز اليوم…",
    unavailable: "لم يُعدّ موجز اليوم بعد.",
    ai: "أعدّته القوى العاملة الرقمية",
    rules: "أُعدّ من سجلات QNBN",
    at: (t) => `الساعة ${t}`,
    areas: { network: "الشبكة", customers: "العملاء", money: "الإيرادات", risks: "المخاطر", decisions: "القرارات" },
    noSpeech: "القراءة بصوت عالٍ غير متاحة في هذا المتصفح",
    noVoice: "لا يوجد صوت عربي على هذا الجهاز: يقرأ المتصفح الموجز بصوته الافتراضي",
    listenLabel: "قراءة الموجز بصوت عالٍ",
    refreshLabel: "إعادة إعداد موجز اليوم من أحدث الأرقام",
  },
};
// Where each programme is followed: the business pages of the console.
const PROGRAMME_TARGET = { "5g": ["planning", "rollout", "Rollout & demand"], ugn: ["planning", "programmes", "Programmes"], c2c: ["planning", "programmes", "Programmes"], events: ["planning", "programmes", "Programmes"], gbi: ["planning", "international", "International (GBI)"], macc: ["planning", "programmes", "Programmes"] };
const STATUS_TONE = { open: "is-warn", in_recovery: "is-info", recovered: "is-ok", dismissed: "is-muted" };
const STATE_TONE = { Live: "is-ok", Connecting: "is-warn", "In rollout": "is-warn", Improving: "is-warn" };

const clip = (text, max = 90) => {
  const t = String(text ?? "");
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};
/** "Network: …" → the label in bold and the rest (a time such as 08:00 is not a label). */
const splitLabel = (text) => {
  const m = /^([^:]{1,42}):\s+([\s\S]+)$/.exec(String(text ?? ""));
  return m ? [m[1], m[2]] : [null, String(text ?? "")];
};
const toneOf = (v, good, fair) => (v == null ? "" : v >= good ? "is-ok" : v >= fair ? "is-warn" : "is-bad");
const signTone = (v) => (v == null ? "" : v >= 0 ? "is-ok" : v >= -3 ? "is-warn" : "is-bad");

function Kpi({ label, value, note, tone = "" }) {
  return (
    <div className={`aur-kpi ${tone}`}>
      <span className="aur-kpi-label">{label}</span>
      <span className="aur-kpi-value">{value}</span>
      <span className="aur-kpi-note">{note}</span>
    </div>
  );
}

function Stat({ label, value, note, tone = "" }) {
  return (
    <div className={`ex-stat ${tone}`}>
      <span>{label}</span>
      <b>{value}</b>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

/** The morning brief: EN/عربي, read aloud, written again on request; the headline figures under it. */
function BriefCard({ brief, lang, onLang, busy, error, onRefresh, speech, children = null }) {
  const w = WORDS[lang];
  const dir = lang === "ar" ? "rtl" : "ltr";
  const text = brief ? `${brief.headline}. ${brief.bullets.map((b) => b.text).join(" ")}` : "";
  const hint = !speech.supported ? w.noSpeech : !speech.hasVoice(lang) ? w.noVoice : w.listenLabel;
  return (
    <section className={`aur-card aur-span-7 ex-brief${busy ? " aur-glow-border" : ""}`} aria-labelledby="ex-brief-title">
      <header className="aur-card-head ex-brief-head">
        <Sunrise size={18} aria-hidden="true" />
        <div className="ex-head-text" dir={dir} lang={lang}>
          <h2 id="ex-brief-title">{w.title}</h2>
          <span className="aur-card-sub">{brief ? `${brief.source === "ai" ? w.ai : w.rules} · ${w.at(timeText(brief.at))}` : busy ? w.writing : ""}</span>
        </div>
        <div className="aur-actions ex-brief-actions">
          <div className="ex-lang" role="group" aria-label="Language of the brief">
            <button type="button" lang="en" aria-pressed={lang === "en"} onClick={() => onLang("en")} aria-label="English">
              EN
            </button>
            <button type="button" lang="ar" aria-pressed={lang === "ar"} onClick={() => onLang("ar")} aria-label="العربية (Arabic)">
              عربي
            </button>
          </div>
          <button type="button" className="aur-btn is-ghost is-small" disabled={!speech.supported || !brief} aria-pressed={speech.speaking} title={hint} aria-label={speech.speaking ? w.stop : hint} onClick={() => (speech.speaking ? speech.stop() : speech.speak(text, lang))}>
            {speech.speaking ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
            <span lang={lang}>{speech.speaking ? w.stop : w.listen}</span>
          </button>
          <button type="button" className="aur-btn is-ghost is-small" disabled={busy} title={w.refreshLabel} aria-label={w.refreshLabel} onClick={onRefresh}>
            {busy ? <LoaderCircle size={14} className="ex-spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
            <span lang={lang}>{w.refresh}</span>
          </button>
        </div>
      </header>
      <div className="aur-card-body ex-brief-body" dir={dir} lang={lang} aria-live="polite" aria-busy={busy}>
        {brief ? (
          <>
            <p className="ex-brief-headline">{brief.headline}</p>
            <ul className="ex-bullets">
              {brief.bullets.map((b, i) => {
                const Icon = AREA_ICON[b.area] ?? Network;
                const [label, rest] = splitLabel(b.text);
                return (
                  <li key={`${i}-${b.area}`} className={`is-${b.area}`}>
                    <span className="ex-bullet-icon" title={w.areas[b.area] ?? b.area}>
                      <Icon size={14} aria-hidden="true" />
                    </span>
                    <p>
                      {label ? <b>{label}: </b> : null}
                      {rest}
                    </p>
                  </li>
                );
              })}
            </ul>
          </>
        ) : busy ? (
          <div className="aur-empty aur-scan">{w.writing}</div>
        ) : (
          <div className="aur-empty">{error ?? w.unavailable}</div>
        )}
        {error && brief ? <p className="ex-note is-bad">{error}</p> : null}
      </div>
      {children ? (
        <div className="ex-brief-kpis" dir="ltr" lang="en">
          {children}
        </div>
      ) : null}
    </section>
  );
}

function RevenueCard({ rv }) {
  const [focus, setFocus] = useState(null);
  const current = rv.months.find((m) => m.current) ?? rv.months.filter((m) => m.actual).at(-1);
  const toggle = (id) => setFocus((f) => (f === id ? null : id));
  return (
    <section className="aur-card aur-span-7 ex-revenue" aria-labelledby="ex-revenue-title">
      <header className="aur-card-head">
        <ChartColumn size={18} aria-hidden="true" />
        <div>
          <h2 id="ex-revenue-title">Revenue by segment against the plan</h2>
          <span className="aur-card-sub">
            {rv.year} month by month: billed (columns) and the plan (line) · year to date {qarShort(rv.ytd.actualQar)}, {rv.ytd.attainmentPct}% of the plan · full-year forecast {qarShort(rv.fullYear.forecastQar)} ({signedPct(rv.fullYear.variancePct)})
          </span>
        </div>
      </header>
      <div className="aur-card-body">
        <div className="ex-chips" role="group" aria-label="Segment shown on the chart">
          <button type="button" aria-pressed={focus === null} onClick={() => setFocus(null)}>
            Every segment
          </button>
          {rv.segments.map((s) => (
            <button key={s.id} type="button" aria-pressed={focus === s.id} onClick={() => toggle(s.id)} title={s.detail}>
              <i style={{ background: SEG_VAR[s.id] }} aria-hidden="true" />
              {s.label}
            </button>
          ))}
        </div>
        <SegmentChart months={rv.months} focus={focus} segments={rv.segments} />
        <p className="ex-legend">
          <span className="ex-legend-plan" aria-hidden="true" /> The plan · <span className="ex-legend-future" aria-hidden="true" /> Months to come (plan) · Base: {rv.december.label}, {qarShort(rv.december.baseQar)}
        </p>
        <div className="ex-table-wrap">
          <table className="aur-table ex-seg-table">
            <thead>
              <tr>
                <th scope="col">Segment</th>
                <th scope="col" className="is-num">
                  {current?.label ?? "This month"}
                </th>
                <th scope="col" className="is-num">
                  Plan
                </th>
                <th scope="col" className="is-num">
                  Year to date
                </th>
                <th scope="col" className="is-num">
                  To plan
                </th>
                <th scope="col" className="is-num">
                  Forecast to plan
                </th>
              </tr>
            </thead>
            <tbody>
              {rv.segments.map((s) => (
                <tr key={s.id} className={focus === s.id ? "is-selected" : undefined}>
                  <td>
                    <button type="button" className="ex-seg-name" aria-pressed={focus === s.id} onClick={() => toggle(s.id)} title={s.detail}>
                      <i style={{ background: SEG_VAR[s.id] }} aria-hidden="true" />
                      {s.label}
                    </button>
                  </td>
                  <td className="is-num">{qarShort(s.monthQar)}</td>
                  <td className="is-num aur-muted">{qarShort(s.monthPlanQar)}</td>
                  <td className="is-num">{qarShort(s.ytd)}</td>
                  <td className={`is-num ex-var ${signTone(s.variancePct)}`}>{signedPct(s.variancePct)}</td>
                  <td className={`is-num ex-var ${signTone(s.forecastVsPlanPct)}`}>{signedPct(s.forecastVsPlanPct)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>QNBN</td>
                <td className="is-num">{qarShort(current?.actualTotal)}</td>
                <td className="is-num aur-muted">{qarShort(current?.planTotal)}</td>
                <td className="is-num">{qarShort(rv.ytd.actualQar)}</td>
                <td className={`is-num ex-var ${signTone(rv.ytd.variancePct)}`}>{signedPct(rv.ytd.variancePct)}</td>
                <td className={`is-num ex-var ${signTone(rv.fullYear.variancePct)}`}>{signedPct(rv.fullYear.variancePct)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <details className="ex-details">
          <summary>How the plan is set</summary>
          <p>{rv.planRule}</p>
        </details>
      </div>
    </section>
  );
}

function ServiceCard({ sv, onNavigate, onOpenWorkflow }) {
  const q = sv.quarter;
  const live = sv.live.incidents[0] ?? null;
  return (
    <section className="aur-card aur-span-5 ex-service" aria-labelledby="ex-service-title">
      <header className="aur-card-head">
        <Gauge size={18} aria-hidden="true" />
        <div>
          <h2 id="ex-service-title">Service against the CRA's targets</h2>
          <span className="aur-card-sub">{q.label} to date · availability over 30 days · major incidents over 90 days</span>
        </div>
        {onNavigate ? (
          <div className="aur-actions">
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate("noc", "incidents")}>
              Incidents <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </header>
      <div className="aur-card-body">
        {live ? (
          <div className="ex-live" role="status">
            <span className="aur-pulse" style={{ "--pulse": "var(--bad)" }} aria-hidden="true" />
            <div>
              <b>Live: {live.title}</b>
              <small>
                {sv.live.down} circuits down · {sv.live.rerouted} on their diverse route · {sv.live.criticalDown} critical · {qarShort(sv.live.creditsAtRiskQar)} of credits at risk
                {sv.live.cellsOffAir ? ` · ${sv.live.cellsOffAir} 5G cells off air` : ""}
              </small>
            </div>
            <div className="aur-actions">
              {onNavigate ? (
                <button type="button" className="aur-btn is-small is-danger" onClick={() => onNavigate("noc", "incidents")}>
                  <Radio size={14} aria-hidden="true" /> War room
                </button>
              ) : null}
              {live.missionId && onOpenWorkflow ? (
                <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenWorkflow(live.missionId)}>
                  The mission
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        <div className="ex-gauges is-2">
          <TargetGauge label="R6 repair, 24 working hours" value={q.r6.value} target={q.r6.target} note={`${q.r6.faults} faults`} />
          <TargetGauge label="R5 supply, 10 working days" value={q.r5.value} target={q.r5.target} note={`${q.r5.orders} orders, ${q.r5.late} late`} />
        </div>
        <div className="ex-stats is-3">
          <Stat label="Availability, 30 days" value={`${sv.availability30}%`} note={`UGN ${sv.availabilityUgn30 ?? "–"}%`} tone={toneOf(sv.availability30, 99.9, 99.8)} />
          <Stat label="R6 within 48 hours" value={pctText(q.r6.value48)} note={`target ${pctText(q.r6.target48, 0)}`} tone={q.r6.value48 == null ? "" : q.r6.value48 >= q.r6.target48 ? "is-ok" : "is-bad"} />
          <Stat label={`Credits paid, ${q.label}`} value={qarShort(q.creditsQar)} note={`${q.breaches} repair-time breaches`} />
        </div>
        <h3 className="ex-h3">
          Major incidents, 90 days <span className={`aur-badge ${RISK_TONE[sv.reputationalRisk] ?? ""}`}>Reputational risk: {sv.reputationalRisk}</span>
        </h3>
        {sv.majors90.length ? (
          <ul className="ex-majors">
            {sv.majors90.slice(0, 3).map((m) => (
              <li key={m.id}>
                <span className={`aur-badge ${RISK_TONE[m.risk] ?? ""}`}>{m.risk}</span>
                <div>
                  <b>{m.title}</b>
                  <small>
                    {dayText(m.openedAt)} · {m.durationH != null ? `${m.durationH} h` : "open"} · {m.servicesDown} services down at {m.clients} clients
                    {m.ugnClients.length ? ` · UGN: ${m.ugnClients.slice(0, 3).join(", ")}${m.ugnClients.length > 3 ? ` and ${m.ugnClients.length - 3} more` : ""}` : ""}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="aur-muted">No major incident in 90 days.</p>
        )}
        <p className="ex-foot">
          CRA targets: R5 {sv.targets.r5}; R6 {sv.targets.r6}.
        </p>
      </div>
    </section>
  );
}

/** What the clients say: satisfaction, complaints and the health of the whole book. */
function VoiceCard({ cu, onOpen }) {
  const h = cu.health;
  const c = cu.complaints;
  return (
    <section className="aur-card aur-span-5 ex-customers" aria-labelledby="ex-customers-title">
      <header className="aur-card-head">
        <MessageSquareQuote size={18} aria-hidden="true" />
        <div>
          <h2 id="ex-customers-title">What the clients say</h2>
          <span className="aur-card-sub">Service reviews, complaints and the health of every account</span>
        </div>
        <div className="aur-actions">
          <button type="button" className="aur-btn is-ghost is-small" onClick={onOpen}>
            Client health <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className="aur-card-body">
        <div className="ex-stats is-3">
          <Stat label="CSAT" value={cu.csat != null ? `${cu.csat} / 5` : "–"} note={`${cu.reviews} latest reviews`} tone={toneOf(cu.csat, 4.3, 4)} />
          <Stat label="NPS" value={cu.nps ?? "–"} note="reviews in 200 days" tone={toneOf(cu.nps, 40, 20)} />
          <Stat label="Complaints open" value={c.open} note={`${c.escalated} escalated · ${c.overdue} late`} tone={c.escalated ? "is-warn" : ""} />
        </div>
        <div className="ex-tierbar" role="img" aria-label={`${h.healthy} healthy, ${h.watch} to watch, ${h.atRisk} at risk`}>
          <span className="is-ok" style={{ flexGrow: h.healthy }} />
          <span className="is-warn" style={{ flexGrow: h.watch }} />
          <span className="is-bad" style={{ flexGrow: h.atRisk }} />
        </div>
        <p className="ex-tier-legend">
          <span className="is-ok">{h.healthy} healthy</span>
          <span className="is-warn">{h.watch} to watch</span>
          <span className="is-bad">{h.atRisk} at risk</span>
          <span className="aur-muted">health {h.weightedScore} (by revenue)</span>
        </p>
        <p className="ex-foot">
          Complaints acknowledged within 1 working day: {pctText(c.ackWithin1WorkingDay)} · resolved within 10: {pctText(c.resolvedWithin10WorkingDays)} · {c.last90} in 90 days
          {cu.lowestCsat.length ? ` · lowest CSAT: ${cu.lowestCsat.map((r) => `${r.short} ${r.csat}`).join(", ")}` : ""}
        </p>
      </div>
    </section>
  );
}

function AssuranceCard({ a, onOpen }) {
  const t = a.totals;
  const y = a.recoveredThisYear;
  const types = a.byType.filter((x) => x.count);
  const top = Math.max(1, ...types.map((x) => x.amountQar));
  return (
    <section className="aur-card aur-span-7 ex-assurance" aria-labelledby="ex-assurance-title">
      <header className="aur-card-head">
        <Receipt size={18} aria-hidden="true" />
        <div>
          <h2 id="ex-assurance-title">Revenue assurance</h2>
          <span className="aur-card-sub">Revenue lost, overbilled or spent avoidably: in the billing, tariffs, credits, claims and renewals</span>
        </div>
        <div className="aur-actions">
          <a className="aur-btn is-ghost is-small" href={nocApi.href("revenue/assurance/report")} target="_blank" rel="noreferrer">
            <Printer size={14} aria-hidden="true" /> Report
          </a>
          <button type="button" className="aur-btn is-ghost is-small" onClick={onOpen}>
            All findings <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      </header>
      <div className="aur-card-body">
        <div className="ex-stats">
          <Stat label="Found" value={qarShort(t.foundQar)} note={`${t.findings} findings · ${qarShort(t.recurringMonthlyQar)} a month recurs`} />
          <Stat label="Open" value={qarShort(t.openQar)} note={`${t.open} findings`} tone={t.open ? "is-warn" : ""} />
          <Stat label="In recovery" value={qarShort(t.inRecoveryQar)} note={`${t.inRecovery} with finance`} />
          <Stat label="Recovered this year" value={qarShort(y.totalQar)} note={`claims ${qarShort(y.claimsQar)} · late charges ${qarShort(y.lateChargesQar)}`} tone="is-ok" />
        </div>
        <ul className="ex-types" aria-label="Findings by type">
          {types.map((x) => (
            <li key={x.type}>
              <span>{x.label}</span>
              <span className="ex-bar" aria-hidden="true">
                <span className={`is-${x.direction}`} style={{ width: `${(x.amountQar / top) * 100}%` }} />
              </span>
              <b>{qarShort(x.amountQar)}</b>
              <small>{x.count}</small>
            </li>
          ))}
        </ul>
        {a.top.length ? (
          <ol className="ex-findings">
            {a.top.slice(0, 4).map((f) => (
              <li key={f.id}>
                <div>
                  <span className="ex-finding-title">{f.title}</span>
                  <small className="aur-muted">
                    <span className="aur-mono">{f.id}</span> · {f.typeLabel}
                    {f.clientShort ? ` · ${f.clientShort}` : ""} · {f.owner}
                  </small>
                </div>
                <b>{qarShort(f.amountQar)}</b>
                <span className={`aur-badge ${STATUS_TONE[f.status] ?? ""}`}>{f.statusLabel}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="aur-muted">Nothing to recover: every service is billed and on its tariff.</p>
        )}
      </div>
    </section>
  );
}

function ProgrammesCard({ programmes, onNavigate }) {
  const count = (rag) => programmes.filter((p) => p.rag === rag).length;
  return (
    <section className="aur-card aur-span-12 ex-programmes" aria-labelledby="ex-programmes-title">
      <header className="aur-card-head">
        <Target size={18} aria-hidden="true" />
        <div>
          <h2 id="ex-programmes-title">Strategic programmes</h2>
          <span className="aur-card-sub">
            Status from the orders, the live network and the records: {count("green")} on track, {count("amber")} at risk, {count("red")} off track
          </span>
        </div>
      </header>
      <div className="aur-card-body">
        <ul className="ex-prog-grid">
          {programmes.map((p) => {
            const go = PROGRAMME_TARGET[p.id];
            return (
              <li key={p.id} className={`ex-prog ${RAG_TONE[p.rag] ?? ""}`}>
                <div className="ex-prog-head">
                  <div>
                    <h3>{p.name}</h3>
                    <span className="ex-prog-ar" lang="ar" dir="rtl">
                      {p.nameAr}
                    </span>
                  </div>
                  <Rag rag={p.rag} label={p.ragLabel} />
                </div>
                <div className="ex-prog-progress">
                  <div className={`aur-meter ${RAG_TONE[p.rag] ?? ""}`} role="progressbar" aria-valuenow={p.progressPct} aria-valuemin={0} aria-valuemax={100} aria-label={`${p.name}: ${p.progressPct}% through`}>
                    <span style={{ width: `${p.progressPct}%` }} />
                  </div>
                  <small>
                    {p.progressPct}% · {p.sponsor}
                  </small>
                </div>
                <p className="ex-prog-status">{p.status}</p>
                {p.workstreams ? (
                  <ul className="ex-workstreams">
                    {p.workstreams.map((w) => (
                      <li key={w.name} title={w.detail}>
                        <span>{w.name}</span>
                        <span className={`aur-badge ${STATE_TONE[w.state] ?? "is-muted"}`}>{w.state}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <dl className="ex-prog-kpis">
                    {p.kpis.map((k) => (
                      <div key={k.label}>
                        <dt>{k.label}</dt>
                        <dd>{k.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {p.next ? (
                  <p className="ex-prog-next">
                    <Clock size={13} aria-hidden="true" />
                    <span>
                      <b>Next:</b> {p.next.label}
                    </span>
                  </p>
                ) : null}
                {p.risks.length ? (
                  <ul className="ex-prog-risks">
                    {p.risks.slice(0, 2).map((r) => (
                      <li key={r}>
                        <TriangleAlert size={13} aria-hidden="true" />
                        <span>{r}</span>
                      </li>
                    ))}
                    {p.risks.length > 2 ? <li className="aur-muted">and {p.risks.length - 2} more</li> : null}
                  </ul>
                ) : null}
                {go && onNavigate ? (
                  <button type="button" className="ex-link" onClick={() => onNavigate(go[0], go[1])}>
                    {go[2]} <ArrowRight size={13} aria-hidden="true" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/**
 * The CEO's view of QNBN (Network today → CEO): the business as the AI workforce runs it. The morning brief in English
 * or Arabic with the headline figures under it, and the decisions each agent prepared (continued inline, or handed to
 * the agent); today's AI workforce; the value the workforce delivered this month and the work behind each figure; what
 * the CEO can hand the workforce; the clients at risk with the agents' save plans; the growth the agents are working;
 * revenue by segment against the plan; service against the CRA's targets; revenue assurance; what the clients say; the
 * strategic programmes. `extra` is an optional card the console adds (the board pack), shown last.
 */
export default function ExecutiveLens({ onNavigate, onOpenWorkflow, extra = null }) {
  const [view, setView] = useState("lens");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [lang, setLang] = useState(readLang);
  const [briefs, setBriefs] = useState({});
  const [busy, setBusy] = useState({});
  const [briefError, setBriefError] = useState(null);
  const speech = useSpeech();
  const langRef = useRef(lang);
  langRef.current = lang;
  const asked = useRef(new Set());
  const top = useRef(null);

  const load = useCallback(async () => {
    const l = langRef.current;
    try {
      const r = await nocApi.get("executive", { lang: l });
      const { brief = null, ...summary } = r;
      setData(summary);
      setError(null);
      setBriefs((all) => ({ ...all, [l]: brief ?? (all[l]?.day === summary.day ? all[l] : undefined) }));
    } catch (e) {
      setError(e.message);
    }
  }, []);
  const writeBrief = useCallback(async (l, refresh = false) => {
    setBusy((b) => ({ ...b, [l]: true }));
    setBriefError(null);
    try {
      const brief = await nocApi.post("executive/brief", { lang: l, refresh });
      setBriefs((all) => ({ ...all, [l]: brief }));
    } catch (e) {
      setBriefError(e.message);
    } finally {
      setBusy((b) => ({ ...b, [l]: false }));
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) load();
    }, 60_000);
    return () => clearInterval(t);
  }, [load]);
  // Today's brief in the language chosen: written on first sight (the server keeps it for the day).
  useEffect(() => {
    if (!data) return;
    const key = `${data.day}|${lang}`;
    if (briefs[lang]?.day === data.day || busy[lang] || asked.current.has(key)) return;
    asked.current.add(key);
    writeBrief(lang);
  }, [data, lang, briefs, busy, writeBrief]);

  const reload = useThrottled(load, 4000);
  // The missions move on as the agents work: the decisions and the value follow them, a few seconds apart at most.
  const follow = useThrottled(load, 2500);
  // Another console wrote a brief: this one reads it, and the other language's is read again when it is chosen.
  const onBrief = useCallback(() => {
    asked.current.clear();
    setBriefs((all) => ({ [langRef.current]: all[langRef.current] }));
    reload();
  }, [reload]);
  useLive("noc.executive.updated", onBrief);
  useLive("noc.revenue-assurance.updated", reload);
  useLive("qnbn.updated", reload);
  useLive("network.updated", reload);
  useLive("workflow.updated", follow);
  useLive("noc.workforce.updated", follow);

  useEffect(() => {
    if (view !== "lens") top.current?.scrollIntoView?.({ block: "start" });
  }, [view]);

  const chooseLang = (l) => {
    if (l === lang) return;
    speech.stop();
    setLang(l);
    saveLang(l);
  };
  const onGo = (d) => {
    const target = d.go;
    if (!target) return null;
    if (typeof target === "string") return () => setView(target);
    return onNavigate ? () => onNavigate(target[0], target[1]) : null;
  };

  if (view !== "lens")
    return (
      <div className="aur-page ex-page ex-sub" ref={top} data-raw>
        <div className="ex-subbar">
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => setView("lens")}>
            <ArrowLeft size={14} aria-hidden="true" /> The CEO's view
          </button>
          <div>
            <span className="aur-eyebrow">CEO</span>
            <h2>{view === "health" ? "Client health and churn risk" : "Revenue assurance"}</h2>
          </div>
        </div>
        {view === "health" ? <ClientHealth onNavigate={onNavigate} /> : <RevenueAssurance onNavigate={onNavigate} />}
      </div>
    );

  if (!data)
    return error ? (
      <div className="aur-empty" data-raw>
        The CEO's view could not be read: {error}
        <button type="button" className="aur-btn is-ghost is-small" onClick={load}>
          Try again
        </button>
      </div>
    ) : (
      <div className="aur-empty aur-scan" data-raw>
        Reading QNBN's revenue, network, clients and the AI workforce's work…
      </div>
    );

  const h = data.headline;
  const sv = data.service;
  const live = sv.live.incidents[0] ?? null;
  const v = data.value?.totals;
  return (
    <div className="aur-page ex-page" ref={top} data-raw>
      <header className="aur-hero ex-hero">
        <div>
          <span className="aur-eyebrow">
            <Landmark size={14} aria-hidden="true" /> CEO
          </span>
          <h1>QNBN this morning</h1>
          <p>
            {dohaToday("en")} · for {data.ceo.name}, {data.ceo.title}. The business as the AI workforce runs it with QNBN's people, partners and clients.
          </p>
        </div>
        <div className="ex-hero-side">
          {live ? (
            <span className="aur-badge is-bad">
              <span className="aur-pulse" style={{ "--pulse": "var(--bad)" }} aria-hidden="true" /> Live: {clip(live.title, 60)}
            </span>
          ) : (
            <span className="aur-badge is-ok">
              <CircleCheck size={13} aria-hidden="true" /> No cable cut now
            </span>
          )}
          <WorkforceLine data={data} />
          <span className="aur-card-sub">
            Updated {timeText(data.at)}
            {error ? " · the last refresh failed" : ""}
          </span>
        </div>
      </header>

      <div className="aur-grid">
        <BriefCard brief={briefs[lang] ?? null} lang={lang} onLang={chooseLang} busy={Boolean(busy[lang])} error={briefError} onRefresh={() => writeBrief(lang, true)} speech={speech}>
          <div className="aur-kpis ex-kpis">
            <Kpi label="Annual recurring revenue" value={qarShort(h.arrQar)} note={`MRR ${qarShort(h.mrrQar)} · ${signedPct(h.mrrGrowthPct)} in 12 months`} />
            <Kpi label="Revenue year to date" value={qarShort(h.ytdQar)} note={`${h.ytdAttainmentPct}% of the plan · forecast ${qarShort(h.forecastQar)}`} tone={toneOf(h.ytdAttainmentPct, 100, 97)} />
            <Kpi label="Availability, 30 days" value={`${h.availability30}%`} note={`${h.majorIncidents90} major incidents in 90 days`} tone={toneOf(h.availability30, 99.9, 99.8)} />
            <Kpi label="R6 repair" value={pctText(h.r6)} note={`target 90% within 24 working hours · ${sv.quarter.label}`} tone={h.r6 == null ? "" : h.r6 >= sv.quarter.r6.target ? "is-ok" : "is-bad"} />
            <Kpi label="R5 supply" value={pctText(h.r5)} note={`target 95% within 10 working days · ${sv.quarter.label}`} tone={h.r5 == null ? "" : h.r5 >= sv.quarter.r5.target ? "is-ok" : "is-bad"} />
            <Kpi label="CSAT · NPS" value={`${h.csat ?? "–"} · ${h.nps ?? "–"}`} note={`${h.complaintsOpen} complaints open`} tone={toneOf(h.csat, 4.3, 4)} />
            <Kpi label="Clients at risk" value={h.atRiskClients} note={`${h.watchClients} to watch · ${qarShort(h.revenueAtRiskQar)} a year at risk`} tone={h.atRiskClients ? "is-bad" : h.watchClients ? "is-warn" : "is-ok"} />
            <Kpi label="AI workforce this month" value={qarShort(h.valueMonthQar)} note={v ? `${v.daysSaved} days saved · ${Math.round(v.hoursReturned).toLocaleString("en-US")} hours returned` : "value delivered"} tone="is-ai" />
          </div>
        </BriefCard>
        <DecisionsCard decisions={data.decisions} lang={lang} onGo={onGo} onOpenWorkflow={onOpenWorkflow} onChanged={follow} />
      </div>

      <WorkforceTodaySection workforce={data.workforce} decisions={data.decisions} onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} />

      <div className="aur-grid">
        {data.value ? <ValueMonthCard value={data.value} onOpenWorkflow={onOpenWorkflow} /> : null}
        {data.ask?.length ? <AskWorkforceCard ask={data.ask} onOpenWorkflow={onOpenWorkflow} /> : null}
      </div>
      <div className="aur-grid">{data.saves ? <SavePlansCard saves={data.saves} customers={data.customers} onOpen={() => setView("health")} onOpenWorkflow={onOpenWorkflow} /> : null}</div>
      <div className="aur-grid">{data.growth ? <GrowthCard growth={data.growth} onOpenWorkflow={onOpenWorkflow} onChanged={follow} /> : null}</div>
      <div className="aur-grid">
        <RevenueCard rv={data.revenue} />
        <ServiceCard sv={sv} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />
      </div>
      <div className="aur-grid">
        <AssuranceCard a={data.assurance} onOpen={() => setView("assurance")} />
        <VoiceCard cu={data.customers} onOpen={() => setView("health")} />
      </div>
      <div className="aur-grid">
        <ProgrammesCard programmes={data.programmes} onNavigate={onNavigate} />
      </div>
      {extra ? <div className="ex-extra">{extra}</div> : null}
    </div>
  );
}
