// The Designer's AI studio: change a process by saying what to change (the steps it touched are marked in the editor),
// review it for robustness with scores and fixes the AI can apply, test-run it safely (a simulation of every branch,
// wait and time limit, with the problems found), rehearse it on today's data (who would be found in Dynamics 365, which
// vendor chosen, who contacted, in what order and how long) without contacting anyone, and see its results.
import { useState } from "react";
import { Bot, BrainCircuit, Building2, ChartColumn, ChevronDown, ChevronRight, CircleCheck, Clapperboard, Database, ExternalLink, FlaskConical, Info, Lightbulb, LoaderCircle, Mail, PhoneCall, ShieldCheck, Sparkles, TriangleAlert, Undo2, UserCheck, Variable, Wand2, Waypoints, Zap } from "lucide-react";
import { api } from "../../api.js";
import { SourceMark } from "../assistant/SourceMark.jsx";
import { RankingCards, RecordPicker } from "./DataSteps.jsx";
import { Results, TestRun } from "./TestRunPanel.jsx";
import "./designerPro.css";

const SCORE_LABEL = { robustness: "Robustness", oversight: "Human oversight", data: "Business data", communication: "Communication", automation: "Automation" };
const SCORE_HINT = {
  robustness: "Fallbacks, no-answer routes, no dead ends",
  oversight: "Approvals and people where it matters",
  data: "Dynamics 365 lists, vendors and record triggers",
  communication: "Calls and messages that keep people informed",
  automation: "Work the agents do without waiting",
};
const SEVERITY = {
  warn: { label: "Fix", icon: TriangleAlert, tone: "bad" },
  tip: { label: "Improve", icon: Lightbulb, tone: "warn" },
  info: { label: "Note", icon: Info, tone: "info" },
  ai: { label: "AI advice", icon: Sparkles, tone: "ai" },
};
const ACTORS = [
  { key: "ai", label: "AI agents", icon: Bot },
  { key: "person", label: "People", icon: UserCheck },
  { key: "vendor", label: "Vendors", icon: Building2 },
  { key: "partner", label: "Partner agents", icon: Waypoints },
  { key: "system", label: "Systems", icon: Database },
];
const SYSTEM_KIND = { "Dynamics 365": "d365", "Microsoft Fabric": "fabric", "Agent Mesh (A2A)": "mesh", "Vendor registry": "ops", "the app's records": "ops", "the booking system": "ledger", "Built-in vendor registry": "ops" };
const STEP_ICON = { call: PhoneCall, email: Mail, crm: Database, each: Mail, vendor: Building2, decide: BrainCircuit, approval: ShieldCheck, human: UserCheck, partner: Waypoints, action: Zap, agent: Bot, set: Variable };
const EXAMPLES = {
  telecom: ["If the vendor declines or does not answer, try the next vendor, and when none is left tell the duty NOC manager", "Add an approval by the duty NOC manager before raising the work order", "Text the client's representative when the crew is on the way, with the work order number", "Add a Dynamics 365 task for the account manager on each client found"],
  hospitality: ["If the limousine company declines, try the next one, and when none is left the front office manager arranges it", "Add an approval before raising the work order", "Send the guest a WhatsApp when the vendor is confirmed", "Hand over to a person when nothing matches"],
};

function ScoreRing({ value }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const tone = value >= 80 ? "ok" : value >= 60 ? "warn" : "bad";
  return (
    <svg className={`dp-ring is-${tone}`} viewBox="0 0 84 84" width="92" height="92" role="img" aria-label={`Overall ${value} of 100`}>
      <circle cx="42" cy="42" r={r} className="dp-ring-track" />
      <circle cx="42" cy="42" r={r} className="dp-ring-value" strokeDasharray={`${(value / 100) * c} ${c}`} transform="rotate(-90 42 42)" />
      <text x="42" y="40" textAnchor="middle" className="dp-ring-num">
        {value}
      </text>
      <text x="42" y="55" textAnchor="middle" className="dp-ring-of">
        of 100
      </text>
    </svg>
  );
}

function ActorMix({ actors }) {
  const total = ACTORS.reduce((s, a) => s + (actors?.[a.key] ?? 0), 0);
  if (!total) return null;
  return (
    <div className="dp-mix">
      <div className="dp-mix-bar" role="img" aria-label="Who does the work">
        {ACTORS.filter((a) => actors[a.key]).map((a) => (
          <i key={a.key} className={`is-${a.key}`} style={{ flexGrow: actors[a.key] }} title={`${a.label}: ${actors[a.key]}`} />
        ))}
      </div>
      <div className="dp-mix-legend">
        {ACTORS.filter((a) => actors[a.key]).map((a) => (
          <span key={a.key}>
            <i className={`is-${a.key}`} aria-hidden="true" /> {a.label} <b>{actors[a.key]}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

// ---------- change it ----------
function Assist({ edition, onUndo, canUndo, request, setRequest, last, busy, error, apply }) {
  return (
    <div className="dp-assist">
      <textarea value={request} onChange={(e) => setRequest(e.target.value)} rows={3} maxLength={800} placeholder="Say what to change, e.g. If the vendor does not answer, try the next one; when none is left, the duty manager takes over." aria-label="What to change" />
      <div className="dp-chips">
        {(EXAMPLES[edition] ?? EXAMPLES.hospitality).map((x) => (
          <button key={x} type="button" className="dp-chip" onClick={() => setRequest(x)} disabled={busy}>
            {x}
          </button>
        ))}
      </div>
      <div className="dp-actions">
        <button type="button" className="btn-primary" disabled={busy || request.trim().length < 6} onClick={() => apply(request)}>
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Wand2 size={14} aria-hidden="true" />} {busy ? "Changing…" : "Change it"}
        </button>
        {canUndo && (
          <button type="button" className="btn-small" disabled={busy} onClick={onUndo}>
            <Undo2 size={13} aria-hidden="true" /> Undo the AI's change
          </button>
        )}
        <small>Validated like a hand-made change; nothing is saved until you save.</small>
      </div>
      {error && <div className="dz-problem is-error">{error}</div>}
      {last && (
        <div className="dp-changes">
          <strong>
            <CircleCheck size={14} aria-hidden="true" /> {last.diff.added.length} added · {last.diff.changed.length} changed · {last.diff.removed.length} removed
          </strong>
          <ul>
            {last.changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {last.warnings?.length > 0 && <p className="dz-muted">{last.warnings.join(" · ")}</p>}
        </div>
      )}
    </div>
  );
}

// ---------- review ----------
function Review({ draft, onFix }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [review, setReview] = useState(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      setReview(await api.reviewScenario(draft));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="dp-review">
      <div className="dp-actions">
        <button type="button" className="btn-primary" disabled={busy} onClick={run}>
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />} {busy ? "Reviewing…" : review ? "Review again" : "Review this process"}
        </button>
        <small>Rules check dead ends, fallbacks, spend without approval and silent customers; the AI adds what an operations manager would.</small>
      </div>
      {error && <div className="dz-problem is-error">{error}</div>}
      {review && (
        <>
          {review.errors?.length > 0 && (
            <div className="dz-problems">
              {review.errors.map((e) => (
                <div key={e} className="dz-problem is-error">
                  {e}
                </div>
              ))}
            </div>
          )}
          <div className="dp-scorecard">
            <ScoreRing value={review.overall} />
            <div className="dp-scores">
              {Object.entries(review.scores).map(([k, v]) => (
                <div key={k} className="dp-score" title={SCORE_HINT[k]}>
                  <span>{SCORE_LABEL[k]}</span>
                  <span className="dp-score-bar">
                    <i className={v >= 70 ? "is-ok" : v >= 40 ? "is-warn" : "is-bad"} style={{ width: `${v}%` }} />
                  </span>
                  <b>{v}</b>
                </div>
              ))}
            </div>
          </div>
          <ActorMix actors={review.actors} />
          <ol className="dp-findings">
            {review.findings.map((f, i) => {
              const sev = SEVERITY[f.severity] ?? SEVERITY.info;
              const Icon = sev.icon;
              return (
                <li key={i} className={`dp-finding is-${sev.tone}`}>
                  <span className="dp-finding-sev">
                    <Icon size={13} aria-hidden="true" /> {sev.label}
                  </span>
                  <div>
                    <strong>{f.title}</strong>
                    <p>{f.why}</p>
                  </div>
                  {f.fix && (
                    <button type="button" className="btn-small" onClick={() => onFix(f.fix)} title={f.fix}>
                      <Wand2 size={13} aria-hidden="true" /> Fix with AI
                    </button>
                  )}
                </li>
              );
            })}
            {!review.findings.length && <li className="dp-finding is-ok">No findings: the process is robust.</li>}
          </ol>
        </>
      )}
    </div>
  );
}

// ---------- rehearse ----------
const LANES = [
  { key: "system", label: "Systems" },
  { key: "ai", label: "AI agents" },
  { key: "vendor", label: "Vendors" },
  { key: "partner", label: "Partners" },
  { key: "person", label: "People" },
  { key: "end", label: "Outcome" },
];
const minutes = (m) => (m < 1 ? `${Math.max(1, Math.round(m * 60))} s` : m < 90 ? `${Math.round(m * 10) / 10} min` : `${Math.round((m / 60) * 10) / 10} h`);

function Swimlanes({ trace }) {
  const lanes = LANES.filter((l) => trace.some((t) => t.actor === l.key));
  return (
    <div className="dp-swim" style={{ "--cols": trace.length }}>
      {lanes.map((l, row) => (
        <div key={l.key} className={`dp-swim-lane is-${l.key}`} style={{ gridRow: row + 1 }}>
          {l.label}
        </div>
      ))}
      {trace.map((t, i) => {
        const Icon = STEP_ICON[t.type] ?? Sparkles;
        const row = lanes.findIndex((l) => l.key === t.actor);
        return (
          <div key={`${t.id}-${i}`} className={`dp-swim-cell is-${t.actor}${t.assumed ? " is-assumed" : ""}`} style={{ gridRow: row + 1, gridColumn: i + 2 }} title={[t.title, t.outcome, t.detail].filter(Boolean).join("\n")}>
            <span className="dp-swim-n">
              <Icon size={11} aria-hidden="true" /> {t.n ?? "·"} <time>+{minutes(t.start)}</time>
            </span>
            <span className="dp-swim-text">{t.outcome}</span>
          </div>
        );
      })}
    </div>
  );
}

function Rehearse({ draft, guests }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [sim, setSim] = useState(null);
  const [recordId, setRecordId] = useState(null);
  const [guestId, setGuestId] = useState("");
  const [open, setOpen] = useState(null);
  const recordSource = draft.subject?.type === "record" ? draft.subject.source : draft.trigger?.type === "record" ? draft.trigger.record?.source : null;
  async function run() {
    setBusy(true);
    setError(null);
    try {
      setSim(await api.simulateScenario(draft, { recordId, guestId: guestId || null }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const k = sim?.kpis;
  return (
    <div className="dp-rehearse">
      <div className="dp-actions">
        {recordSource && <RecordPicker source={recordSource} value={recordId} onChange={setRecordId} emptyLabel="The first record that matches" aria-label="Record to rehearse on" />}
        {draft.subject?.type === "guest" && (
          <select value={guestId} onChange={(e) => setGuestId(e.target.value)} aria-label="Guest to rehearse with">
            <option value="">A guest staying today</option>
            {guests.map((g) => (
              <option key={g.id} value={g.id}>
                {g.booking?.roomNumber ? `Room ${g.booking.roomNumber}` : "Arriving"} · {g.fullName}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn-primary" disabled={busy} onClick={run}>
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Clapperboard size={14} aria-hidden="true" />} {busy ? "Rehearsing…" : sim ? "Rehearse again" : "Rehearse on today's data"}
        </button>
        <small>Reads Dynamics 365 and ranks the vendors for real; nobody is called, messaged or written to.</small>
      </div>
      {error && <div className="dz-problem is-error">{error}</div>}
      {sim && (
        <>
          <div className="dp-sim-head">
            {sim.record && (
              <span className="dp-sim-subject">
                About <b>{sim.record.name}</b>
                {sim.record.link && (
                  <a href={sim.record.link} target="_blank" rel="noreferrer" title="Open in Dynamics 365">
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
              </span>
            )}
            {sim.guest && (
              <span className="dp-sim-subject">
                With <b>{sim.guest.name}</b>
                {sim.guest.room ? ` · room ${sim.guest.room}` : ""}
              </span>
            )}
            <span className="dp-sim-systems">
              {sim.systems.map((s) => (
                <span key={s} className="dp-sim-system">
                  <SourceMark kind={SYSTEM_KIND[s] ?? "ops"} size={16} /> {s}
                </span>
              ))}
            </span>
          </div>
          <div className="dp-kpis">
            <div className="dp-kpi">
              <span>End to end</span>
              <b>{minutes(k.minutes)}</b>
              <small>{k.steps} steps</small>
            </div>
            <div className="dp-kpi is-good">
              <span>Saved against by hand</span>
              <b>{minutes(k.savedMinutes)}</b>
              <small>{minutes(k.manualMinutes)} of manual work</small>
            </div>
            <div className="dp-kpi">
              <span>Reached</span>
              <b>{k.messages + k.calls}</b>
              <small>
                {k.calls} {k.calls === 1 ? "call" : "calls"} · {k.messages} {k.messages === 1 ? "message" : "messages"} · {k.people} {k.people === 1 ? "person" : "people"}
              </small>
            </div>
            <div className="dp-kpi">
              <span>Dynamics 365 writes</span>
              <b>{k.writes}</b>
              <small>tasks, notes, work orders</small>
            </div>
            {k.vendors.length > 0 && (
              <div className="dp-kpi">
                <span>Vendors</span>
                <b>{k.vendors.length}</b>
                <small>
                  {k.vendors.join(", ")}
                  {k.vendorCost ? ` · about QAR ${k.vendorCost.toLocaleString("en-US")}` : ""}
                </small>
              </div>
            )}
          </div>
          <Swimlanes trace={sim.trace} />
          <ol className="dp-trace">
            {sim.trace.map((t, i) => {
              const Icon = STEP_ICON[t.type] ?? Sparkles;
              const more = t.data && open === i;
              return (
                <li key={`${t.id}-${i}`} className={`dp-trace-item is-${t.actor}`}>
                  <button type="button" className="dp-trace-row" onClick={() => setOpen(open === i ? null : i)} disabled={!t.data}>
                    <span className="dp-trace-n">{t.n ?? "·"}</span>
                    <Icon size={14} aria-hidden="true" />
                    <span className="dp-trace-text">
                      <strong>
                        {t.outcome}
                        {t.assumed && <em className="dp-assumed">assumed</em>}
                      </strong>
                      {t.detail && <small>{t.detail}</small>}
                    </span>
                    <time>+{minutes(t.start)}</time>
                    {t.data ? more ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" /> : <span />}
                  </button>
                  {more && t.data.kind === "ranking" && <RankingCards ranked={t.data.ranked} />}
                  {more && t.data.kind === "matches" && (
                    <ul className="dp-matches">
                      <li className="dz-muted">{t.data.query}</li>
                      {t.data.rows.map((r) => (
                        <li key={r.id}>
                          {r.name}
                          {r.link && (
                            <a href={r.link} target="_blank" rel="noreferrer" title="Open in Dynamics 365">
                              <ExternalLink size={12} aria-hidden="true" />
                            </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {more && t.data.kind === "routes" && (
                    <div className="dp-route-chips">
                      {t.data.routes.map((r) => (
                        <span key={r.label ?? r} className={`dp-tag${r.chosen ? " is-first" : ""}`}>
                          {r.label ?? r}
                        </span>
                      ))}
                    </div>
                  )}
                  {more && t.data.kind === "each" && <p className="dz-muted dp-each-list">{t.data.records.join(" · ")}</p>}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}

/** The AI studio above the editor: collapsed to a bar until a tool is opened. */
export default function AiStudio({ draft, edition, guests, onApply, onUndo, canUndo, onShowStep = null }) {
  const [tab, setTab] = useState(null);
  const [request, setRequest] = useState("");
  const [last, setLast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function apply(text) {
    setBusy(true);
    setError(null);
    try {
      const out = await api.assistScenario(draft, text);
      onApply(out.scenario, out.diff);
      setLast(out);
      setRequest("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const tabs = [
    { id: "assist", label: "Change it with AI", icon: Wand2 },
    { id: "review", label: "Review", icon: ShieldCheck },
    { id: "testrun", label: "Test run", icon: FlaskConical },
    { id: "rehearse", label: "Rehearse on live data", icon: Clapperboard },
    { id: "results", label: "Results", icon: ChartColumn },
  ];
  // A finding's fix goes to the AI as the change to make; the Change tab shows what it changed.
  const fix = (text) => {
    setTab("assist");
    setRequest(text);
    apply(text);
  };
  return (
    <section className={`dp-ai${tab ? " is-open" : ""}`} aria-label="AI studio">
      <div className="dp-ai-bar">
        <span className="dp-ai-title">
          <Sparkles size={15} aria-hidden="true" /> AI studio
        </span>
        <div className="dp-ai-tabs" role="tablist">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(tab === id ? null : id)}>
              <Icon size={14} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      </div>
      {tab === "assist" && <Assist edition={edition} onUndo={onUndo} canUndo={canUndo} request={request} setRequest={setRequest} last={last} busy={busy} error={error} apply={apply} />}
      {tab === "review" && <Review draft={draft} onFix={fix} />}
      {tab === "testrun" && <TestRun draft={draft} guests={guests} onShowStep={onShowStep} />}
      {tab === "rehearse" && <Rehearse draft={draft} guests={guests} />}
      {tab === "results" && <Results draft={draft} />}
    </section>
  );
}
