import { useMemo, useState } from "react";
import { ArrowRight, Banknote, Bot, CalendarClock, Check, ChevronDown, CircleCheck, Clock, FileText, Gavel, Handshake, Landmark, LoaderCircle, Radio, ShieldCheck, Sparkles, Target, TrendingUp, TriangleAlert, Users, X } from "lucide-react";
import Avatar, { agentLook } from "../../Avatar.jsx";
import { CastStrip, WorkforcePanel, WorkforceToday, workforceApi } from "../workforce/index.js";
import { dayText, qarFull, qarShort, ScoreRing, TIER_TONE, timeText } from "./execKit.jsx";
import "./execWorkforce.css";

// The CEO's AI workforce sections (Network today → CEO): the decisions the agents prepared, today's workforce, the value
// delivered this month, the save plans, the growth the agents work and what the CEO can hand them. ex- classes only.

const sentence = (text) => (text ? text[0].toUpperCase() + text.slice(1) : "");
const plural = (n, word, many = `${word}s`) => `${Number(n ?? 0).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const UNIT = { qar: (v) => qarShort(v), days: (v) => `${Math.round(v).toLocaleString("en-US")} days`, hours: (v) => `${Math.round(v).toLocaleString("en-US")} h` };
const UNIT_FULL = { qar: (v) => qarFull(v), days: (v) => `${Math.round(v)} ${Math.round(v) === 1 ? "day" : "days"}`, hours: (v) => `${Number(v).toLocaleString("en-US", { maximumFractionDigits: 1 })} h` };
const FIGURE_ICON = { revenueProtectedQar: ShieldCheck, revenueRecoveredQar: Banknote, creditsAvoidedQar: CircleCheck, daysSaved: CalendarClock, hoursReturned: Clock };
const ASK_ICON = { "ceo.meeting-brief": FileText, "ceo.recover-revenue": Banknote, "ceo.cra-submission": Landmark, "ceo.save-plan": Handshake, "ceo.pursue": TrendingUp };

/** An agent's face, sized by the wrapper. */
export function AgentFace({ agent, size = "md" }) {
  if (!agent) return null;
  return (
    <span className={`ex-face is-${size}`} title={`${agent.name}, ${agent.title}`}>
      <Avatar look={agentLook(agent)} />
    </span>
  );
}
/** Several agents' faces, overlapping. */
export function AgentFaces({ agents = [], max = 4, size = "sm" }) {
  const list = agents.filter(Boolean);
  return (
    <span className="ex-faces" aria-label={list.map((a) => a.name).join(", ")}>
      {list.slice(0, max).map((a) => (
        <AgentFace key={a.key ?? a.name} agent={a} size={size} />
      ))}
      {list.length > max ? <span className="ex-faces-more">+{list.length - max}</span> : null}
    </span>
  );
}

// ---------- decisions for the CEO ----------
const WORDS = {
  en: {
    lang: "en",
    amount: (q) => q,
    title: "Decisions for you",
    sub: "Each prepared by an agent, with its recommendation and the facts",
    none: "No decision is waiting for you today.",
    by: (a) => `Prepared by ${a.name}, ${a.title}`,
    rec: "Recommends",
    ask: (a) => `Ask ${a.name} to prepare it`,
    asking: (a) => `Handing it to ${a.name}…`,
    approve: "Approve",
    decline: "Decline",
    deciding: "Recording your decision…",
    yours: "Waiting for your approval",
    waitingFor: (who) => `Waiting for ${who}`,
    working: (a) => `${a?.name ?? "The agents"} ${a ? "is" : "are"} preparing it`,
    done: "Prepared",
    attention: "Needs a person",
    open: "Open the mission",
    more: (n) => `${n} more ${n === 1 ? "decision" : "decisions"}`,
    fewer: "Fewer decisions",
    go: { incident: "War room", renewal: "Agreements", client: "Client health", complaint: "Complaints", dispute: "Billing", assurance: "Revenue assurance", programme: "Programmes" },
  },
  ar: {
    lang: "ar",
    amount: (q) => `المبلغ: ${q}`,
    title: "قرارات بانتظاركم",
    sub: "أعدّ كلَّ قرار وكيلٌ رقمي، مع التوصية والحقائق",
    none: "لا توجد قرارات بانتظاركم اليوم.",
    by: (a) => `من إعداد ${a.nameAr ?? a.name}`,
    rec: "التوصية",
    ask: (a) => `اطلب من ${a.nameAr ?? a.name} إعداده`,
    asking: (a) => `جارٍ تكليف ${a.nameAr ?? a.name}…`,
    approve: "اعتماد",
    decline: "رفض",
    deciding: "جارٍ تسجيل قراركم…",
    yours: "بانتظار اعتمادكم",
    waitingFor: (who) => `بانتظار ${who}`,
    working: (a) => `قيد الإعداد لدى ${a?.nameAr ?? a?.name ?? "الوكلاء"}`,
    done: "تم الإعداد",
    attention: "يحتاج إلى متابعة",
    open: "فتح المهمة",
    more: (n) => `${n} ${n === 1 ? "قرار آخر" : "قرارات أخرى"}`,
    fewer: "عرض أقل",
    go: { incident: "غرفة العمليات", renewal: "الاتفاقيات", client: "صحة العملاء", complaint: "الشكاوى", dispute: "الفوترة", assurance: "ضمان الإيرادات", programme: "البرامج" },
  },
};
/** How many decisions show before "more": the most important first. */
const FIRST_DECISIONS = 3;

/** What can be done with a decision now: approve or decline the mission waiting for you, follow it, or ask for it. */
function DecisionAction({ d, w, onOpenWorkflow, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const m = d.mission;
  const approval = m?.waiting?.find((x) => x.kind === "approval") ?? null;
  const person = !approval ? (m?.waiting?.[0] ?? null) : null;
  const act = async (fn, what) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
      onChanged?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const open = m && onOpenWorkflow ? (
    <button type="button" className="ex-link" onClick={() => onOpenWorkflow(m.id)}>
      {w.open} <ArrowRight size={13} aria-hidden="true" />
    </button>
  ) : null;
  let body;
  const english = w.lang !== "ar";
  const what = (text) => (english && text ? <span className="ex-dec-what">{text}</span> : null);
  if (m && approval && !FINAL.has(m.status)) {
    body = (
      <div className="ex-dec-wait is-yours" role="group" aria-label={w.yours}>
        <span className="ex-dec-state">
          <Gavel size={13} aria-hidden="true" /> {w.yours}
        </span>
        {english ? (
          what(`${approval.title.replace(/,?\s*with Eng\. Ahmad's sign-off\s*$/i, "")}${approval.amountQar ? ` (${qarFull(approval.amountQar)})` : ""}`)
        ) : approval.amountQar ? (
          <span className="ex-dec-what">{w.amount(qarFull(approval.amountQar))}</span>
        ) : null}
        <div className="ex-dec-buttons">
          <button type="button" className="aur-btn is-small" disabled={Boolean(busy)} onClick={() => act(() => workforceApi.decide(m.id, "approve", "", { requestId: approval.requestId, via: approval.via ?? "mission" }), "approve")}>
            {busy === "approve" ? <LoaderCircle size={13} className="ex-spin" aria-hidden="true" /> : <Check size={13} aria-hidden="true" />} {w.approve}
          </button>
          <button type="button" className="aur-btn is-ghost is-small" disabled={Boolean(busy)} onClick={() => act(() => workforceApi.decide(m.id, "reject", "", { requestId: approval.requestId, via: approval.via ?? "mission" }), "reject")}>
            {busy === "reject" ? <LoaderCircle size={13} className="ex-spin" aria-hidden="true" /> : <X size={13} aria-hidden="true" />} {w.decline}
          </button>
          {open}
        </div>
      </div>
    );
  } else if (m && !FINAL.has(m.status) && m.status !== "needs_attention") {
    body = (
      <div className="ex-dec-wait">
        <span className="ex-dec-state is-running">
          <span className="aur-pulse" aria-hidden="true" /> {person ? w.waitingFor(person.who) : w.working(m.lead ?? d.agent)}
        </span>
        {what(person ? person.title : (m.statusText ?? m.title))}
        <div className="ex-dec-buttons">{open}</div>
      </div>
    );
  } else if (m) {
    body = (
      <div className="ex-dec-wait">
        <span className={`ex-dec-state ${m.status === "completed" ? "is-done" : "is-attention"}`}>
          {m.status === "completed" ? <CircleCheck size={13} aria-hidden="true" /> : <TriangleAlert size={13} aria-hidden="true" />} {m.status === "completed" ? w.done : w.attention}
        </span>
        {what(m.outcome ?? m.statusText ?? m.title)}
        <div className="ex-dec-buttons">{open}</div>
      </div>
    );
  } else if (d.playbook && d.agent) {
    body = (
      <div className="ex-dec-buttons">
        <button type="button" className="aur-btn is-small" disabled={Boolean(busy)} onClick={() => act(() => workforceApi.start(d.playbook.id, d.playbook.args), "start")}>
          {busy === "start" ? <LoaderCircle size={13} className="ex-spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />} {busy === "start" ? w.asking(d.agent) : w.ask(d.agent)}
        </button>
      </div>
    );
  }
  return (
    <>
      {body}
      {error ? <p className="ex-note is-bad">{error}</p> : null}
    </>
  );
}

/** The decisions that need the CEO today: each prepared by an agent, continued inline or handed to the agent. */
export function DecisionsCard({ decisions, lang, onGo, onOpenWorkflow, onChanged }) {
  const w = WORDS[lang] ?? WORDS.en;
  const dir = lang === "ar" ? "rtl" : "ltr";
  const [all, setAll] = useState(false);
  const real = decisions.filter((d) => d.kind !== "none");
  const shown = all ? real : real.slice(0, FIRST_DECISIONS);
  return (
    <section className="aur-card aur-span-5 ex-decisions" aria-labelledby="ex-decisions-title">
      <header className="aur-card-head">
        <Gavel size={18} aria-hidden="true" />
        <div className="ex-head-text" dir={dir} lang={lang}>
          <h2 id="ex-decisions-title">{w.title}</h2>
          <span className="aur-card-sub">{w.sub}</span>
        </div>
        {real.length ? <span className="aur-badge is-warn ex-dec-count">{real.length}</span> : null}
      </header>
      <div className="aur-card-body" dir={dir} lang={lang}>
        {real.length ? (
          <ol className="ex-dec-list">
            {shown.map((d) => {
              const go = onGo(d);
              return (
                <li key={`${d.kind}-${d.ref ?? d.en}`} className={`ex-dec is-${d.kind}${d.mission?.waiting?.some((x) => x.kind === "approval") ? " is-waiting" : ""}`}>
                  <div className="ex-dec-head">
                    <AgentFace agent={d.agent} />
                    <div className="ex-dec-main">
                      <span className="ex-dec-by">{d.agent ? w.by(d.agent) : ""}</span>
                      <p className="ex-dec-text">{lang === "ar" ? d.ar : sentence(d.en)}</p>
                    </div>
                  </div>
                  {(lang === "ar" ? d.recommendationAr : d.recommendation) ? (
                    <p className="ex-dec-rec">
                      <b>{w.rec}:</b> {lang === "ar" ? d.recommendationAr : d.recommendation}
                    </p>
                  ) : null}
                  {(lang === "ar" ? d.factsAr : d.facts)?.length ? <p className="ex-dec-facts">{(lang === "ar" ? d.factsAr : d.facts).join(" · ")}</p> : null}
                  <div className="ex-dec-foot">
                    <DecisionAction d={d} w={w} onOpenWorkflow={onOpenWorkflow} onChanged={onChanged} />
                    {go && d.kind !== "approval" ? (
                      <button type="button" className="ex-link ex-go" onClick={go}>
                        {w.go[d.kind] ?? ""} <ArrowRight size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="aur-muted">{w.none}</p>
        )}
        {real.length > FIRST_DECISIONS ? (
          <button type="button" className="ex-link ex-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            <ChevronDown size={13} className={all ? "ex-flip" : undefined} aria-hidden="true" /> {all ? w.fewer : w.more(real.length - FIRST_DECISIONS)}
          </button>
        ) : null}
      </div>
    </section>
  );
}

// ---------- today's AI workforce for QNBN ----------
/** Names (as the workforce's notable missions list them) back into a cast the CastStrip shows. */
function castFromNames(n, agentsByName) {
  return {
    agents: (n.agents ?? []).map((name) => agentsByName.get(name) ?? { key: name, name, title: "AI agent" }),
    people: (n.people ?? []).map((name) => ({ name })),
    partners: (n.partners ?? []).map((org) => ({ name: org, org })),
    customers: (n.customers ?? []).map((org) => ({ name: org, org })),
  };
}

/** What a CEO approval asks for, in his words: { verb, what } ("send the Q4 2026 QoS submission to the CRA"). */
const askedFor = (title) => {
  const t = String(title ?? "").trim();
  const m = /^.{1,40}? asks (to|for approval:)\s+(.+)$/i.exec(t);
  return { verb: Boolean(m && m[1].toLowerCase() === "to"), what: (m ? m[2] : t).replace(/,?\s*with Eng\. Ahmad's sign-off\s*$/i, "").trim() };
};
const waitsText = (title) => {
  const a = askedFor(title);
  return a.verb ? `waits for your approval to ${a.what}` : `waits for your approval: ${a.what}`;
};

/** Today's AI workforce: the roll-up, the notable missions as business sentences and what each agent is doing now. */
export function WorkforceTodaySection({ workforce, decisions = [], onOpenWorkflow, onNavigate }) {
  const t = workforce?.today ?? null;
  const agentsByName = useMemo(() => new Map((t?.byAgent ?? []).map((a) => [a.name, a])), [t]);
  // The missions waiting for the CEO are his decisions above: here they say so, and are not listed twice.
  const yours = useMemo(() => new Map(decisions.filter((d) => d.mission?.waiting?.some((x) => x.kind === "approval")).map((d) => [d.mission.id, d.mission.waiting.find((x) => x.kind === "approval")])), [decisions]);
  const notable = (t?.notable ?? []).filter((n) => !yours.has(n.missionId)).slice(0, 5);
  const busy = (t?.byAgent ?? [])
    .filter((a) => a.now)
    .map((a) => (yours.has(a.missionId) ? { ...a, now: waitsText(yours.get(a.missionId).title), yours: true } : a))
    .filter((a, i, list) => !a.yours || list.findIndex((b) => b.yours && b.missionId === a.missionId) === i)
    .sort((a, b) => Number(Boolean(b.yours)) - Number(Boolean(a.yours)))
    .slice(0, 6);
  return (
    <div className="aur-grid ex-wf">
      <div className="aur-span-5 ex-wf-roll">
        <WorkforceToday compact title="Today's AI workforce for QNBN" onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} />
        {busy.length ? (
          <section className="aur-card ex-wf-doing" aria-labelledby="ex-wf-doing-title">
            <header className="aur-card-head">
              <Radio size={18} aria-hidden="true" />
              <div>
                <h2 id="ex-wf-doing-title">What the agents are doing now</h2>
                <span className="aur-card-sub">Live, from the missions they run</span>
              </div>
            </header>
            <div className="aur-card-body">
              <ul className="ex-doing">
                {busy.map((a) => (
                  <li key={a.key} className={a.yours ? "is-yours" : undefined}>
                    <AgentFace agent={a} size="sm" />
                    <span className="ex-doing-text" title={a.now}>
                      <b>{a.name}</b> {a.now}
                    </span>
                    {a.missionId && onOpenWorkflow ? (
                      <button type="button" className="ex-link" onClick={() => onOpenWorkflow(a.missionId)} aria-label={`Open ${a.name}'s mission`}>
                        Open <ArrowRight size={12} aria-hidden="true" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        ) : null}
      </div>
      <section className="aur-card aur-span-7 ex-wf-now" aria-labelledby="ex-wf-title">
        <header className="aur-card-head">
          <Users size={18} aria-hidden="true" />
          <div>
            <h2 id="ex-wf-title">The work that matters today</h2>
            <span className="aur-card-sub">What the agents did and are doing with QNBN's people, partners and clients · open any mission</span>
          </div>
        </header>
        <div className="aur-card-body">
          {!t ? (
            <div className="aur-empty">{workforce?.available ? "No mission has started today yet." : "Today's missions will show here as the agents work."}</div>
          ) : (
            <>
              {yours.size ? (
                <p className="ex-wf-yours">
                  <Gavel size={13} aria-hidden="true" /> {yours.size === 1 ? "One mission waits" : `${yours.size} missions wait`} for your approval: they are first in your decisions.
                </p>
              ) : null}
              {notable.length ? (
                <ol className="ex-notable">
                  {notable.map((n) => (
                    <li key={n.missionId}>
                      <button type="button" className="ex-notable-row" onClick={() => onOpenWorkflow?.(n.missionId)} aria-label={`Open the mission: ${n.title ?? n.sentence}`} disabled={!onOpenWorkflow}>
                        <span className={`ex-notable-dot is-${n.status === "completed" ? "done" : FINAL.has(n.status) ? "stopped" : n.status === "needs_attention" ? "attention" : "running"}`} aria-hidden="true" />
                        <span className="ex-notable-text">
                          <span className="ex-notable-sentence">{n.sentence}</span>
                          <span className="ex-notable-meta">
                            {timeText(n.at)}
                            {n.valueQar ? (
                              <b className="ex-value-chip">
                                {qarShort(n.valueQar)}
                                {n.estimate ? " expected" : ""}
                              </b>
                            ) : null}
                          </span>
                        </span>
                        <ArrowRight size={14} className="ex-notable-go" aria-hidden="true" />
                      </button>
                      <CastStrip cast={castFromNames(n, agentsByName)} compact caption={false} />
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="aur-muted">No other mission has started today yet.</p>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}

// ---------- the value delivered this month ----------
/** The value the AI workforce delivered this month: five figures, each opening the work behind it. */
export function ValueMonthCard({ value, onOpenWorkflow }) {
  const [open, setOpen] = useState(() => value.figures.find((f) => f.count)?.key ?? null);
  const [all, setAll] = useState(false);
  const figure = value.figures.find((f) => f.key === open) ?? null;
  const items = figure ? figure.missions.slice(0, all ? figure.missions.length : 4) : [];
  const choose = (key) => {
    setAll(false);
    setOpen((o) => (o === key ? null : key));
  };
  return (
    <section className="aur-card aur-span-7 ex-vm" aria-labelledby="ex-vm-title">
      <header className="aur-card-head">
        <Sparkles size={18} aria-hidden="true" />
        <div>
          <h2 id="ex-vm-title">Value delivered this month</h2>
          <span className="aur-card-sub">
            {value.period.label} to date · {qarShort(value.totals.valueQar)} from {plural(value.totals.missions, "piece")} of the AI workforce's work · open a figure for the work behind it
          </span>
        </div>
      </header>
      <div className="aur-card-body">
        <div className="ex-vm-figures" role="group" aria-label="The value figures">
          {value.figures.map((f) => {
            const Icon = FIGURE_ICON[f.key] ?? Sparkles;
            return (
              <button key={f.key} type="button" className={`ex-vm-figure${open === f.key ? " is-open" : ""}`} aria-expanded={open === f.key} aria-controls="ex-vm-list" onClick={() => choose(f.key)}>
                <span className="ex-vm-label">
                  <Icon size={14} aria-hidden="true" /> {f.label}
                </span>
                <b className="ex-vm-value">{UNIT[f.unit](f.value)}</b>
                <small>{f.note}</small>
                <ChevronDown size={14} className="ex-vm-chev" aria-hidden="true" />
              </button>
            );
          })}
        </div>
        {figure ? (
          <div id="ex-vm-list" className="ex-vm-list" role="region" aria-label={`${figure.label}: the work behind it`}>
            <h3 className="ex-h3">
              {figure.label}: {UNIT_FULL[figure.unit](figure.value)} from {plural(figure.count, "piece")} of work
            </h3>
            {items.length ? (
              <ol className="ex-vm-items">
                {items.map((m) => (
                  <li key={`${m.ref}-${m.sentence.slice(0, 20)}`}>
                    <div className="ex-vm-item-head">
                      <span className="ex-vm-sentence">{m.sentence}</span>
                      <b className="ex-vm-amount">{UNIT_FULL[figure.unit](m.amount)}</b>
                    </div>
                    <div className="ex-vm-item-foot">
                      <CastStrip cast={m.cast} compact caption={false} />
                      <span className="ex-vm-meta">
                        {dayText(m.at)} · {m.ref}
                      </span>
                      {m.missionId && onOpenWorkflow ? (
                        <button type="button" className="ex-link" onClick={() => onOpenWorkflow(m.missionId)}>
                          The mission <ArrowRight size={12} aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="aur-muted">Nothing yet this month.</p>
            )}
            {figure.missions.length > items.length || all ? (
              <button type="button" className="ex-link ex-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
                <ChevronDown size={13} className={all ? "ex-flip" : undefined} aria-hidden="true" /> {all ? "Show fewer" : `Show ${figure.missions.length - items.length} more`}
              </button>
            ) : null}
            {all && figure.more ? <p className="ex-foot">And {plural(figure.more, "more piece")} of work.</p> : null}
          </div>
        ) : null}
        <details className="ex-details">
          <summary>How the value is counted</summary>
          <ul>
            {value.rules.map((r) => (
              <li key={r}>{r}.</li>
            ))}
          </ul>
        </details>
      </div>
    </section>
  );
}

// ---------- ask the AI workforce ----------
/** The CEO's quick actions: each hands a piece of work to the agents as a real mission, with the live facts it starts from. */
export function AskWorkforceCard({ ask, onOpenWorkflow }) {
  const [open, setOpen] = useState(ask[0]?.id ?? null);
  const [chosen, setChosen] = useState({});
  return (
    <section className="aur-card aur-span-5 ex-ask" aria-labelledby="ex-ask-title">
      <header className="aur-card-head">
        <Bot size={18} aria-hidden="true" />
        <div>
          <h2 id="ex-ask-title">Ask the AI workforce</h2>
          <span className="aur-card-sub">Each starts a real mission with the agents, QNBN's people, partners and clients</span>
        </div>
      </header>
      <div className="aur-card-body">
        <ul className="ex-ask-list">
          {ask.map((a) => {
            const Icon = ASK_ICON[a.id] ?? Sparkles;
            const isOpen = open === a.id;
            const options = a.picker?.options ?? [];
            const value = chosen[a.id] ?? options[0]?.value ?? null;
            const option = options.find((o) => o.value === value) ?? null;
            const args = option?.args ?? a.args ?? {};
            const context = option?.context ?? a.context ?? null;
            return (
              <li key={a.id} className={isOpen ? "is-open" : ""}>
                <button type="button" className="ex-ask-head" aria-expanded={isOpen} aria-controls={`ex-ask-${a.id}`} onClick={() => setOpen((o) => (o === a.id ? null : a.id))}>
                  <span className="ex-ask-icon" aria-hidden="true">
                    <Icon size={16} />
                  </span>
                  <span className="ex-ask-text">
                    <b>{a.label}</b>
                    <small>{a.facts}</small>
                  </span>
                  <AgentFaces agents={a.agents} max={3} size="xs" />
                  <ChevronDown size={15} className="ex-ask-chev" aria-hidden="true" />
                </button>
                {isOpen ? (
                  <div id={`ex-ask-${a.id}`} className="ex-ask-body">
                    <p className="ex-ask-describe">{a.describe}.</p>
                    {options.length ? (
                      <label className="ex-ask-pick">
                        <span>{a.picker.label}</span>
                        <select value={value ?? ""} onChange={(e) => setChosen((c) => ({ ...c, [a.id]: e.target.value }))}>
                          {options.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                              {o.note ? ` · ${o.note}` : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                    {a.disabled ? (
                      <p className="aur-muted">{a.facts}.</p>
                    ) : context ? (
                      <WorkforcePanel key={`${context.kind}:${context.id}`} context={{ kind: context.kind, id: context.id, label: context.label }} playbook={{ id: a.id, args, label: option?.action ?? a.action ?? context.label }} onOpenWorkflow={onOpenWorkflow} compact limit={1} />
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

// ---------- customers at risk, and the agents' save plans ----------
/** The clients most at risk, each with the agents' save plan and its mission. */
export function SavePlansCard({ saves, customers, onOpen, onOpenWorkflow }) {
  const h = customers?.health;
  return (
    <section className="aur-card aur-span-12 ex-saves" aria-labelledby="ex-saves-title">
      <header className="aur-card-head">
        <Handshake size={18} aria-hidden="true" />
        <div>
          <h2 id="ex-saves-title">Customers at risk, and the agents' save plans</h2>
          <span className="aur-card-sub">
            {h ? `${h.atRisk} at risk and ${h.watch} to watch · ${qarShort(h.revenueAtRiskQar)} a year at risk · ` : ""}Lina and Layla review each account, the account manager takes the plan to the client, Amira checks credits and goodwill
          </span>
        </div>
        {onOpen ? (
          <div className="aur-actions">
            <button type="button" className="aur-btn is-ghost is-small" onClick={onOpen}>
              Every client's health <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </header>
      <div className="aur-card-body">
        {saves.length ? (
          <ul className="ex-saves-grid">
            {saves.map((c) => (
              <li key={c.id} className={`ex-save ${TIER_TONE[c.tier] ?? ""}`}>
                <div className="ex-save-main">
                  <div className="ex-save-head">
                    <ScoreRing score={c.score} tier={c.tier} size={46} label={`${c.name}: health ${c.score} of 100, ${c.tierLabel}`} />
                    <div className="ex-save-name">
                      <h3>{c.name}</h3>
                      <span>
                        <span className={`aur-badge ${TIER_TONE[c.tier]}`}>{c.tierLabel}</span> {c.segmentLabel} · {c.accountManager}
                      </span>
                    </div>
                    <div className="ex-save-risk">
                      <b>{qarShort(c.revenueAtRiskQar)}</b>
                      <small>a year at risk of {qarShort(c.arrQar)}</small>
                    </div>
                  </div>
                  {c.drivers.length ? (
                    <ul className="ex-save-drivers" aria-label="Why the client is at risk">
                      {c.drivers.map((x) => (
                        <li key={x.label} title={x.detail}>
                          <span>{x.label}</span>
                          <b>−{x.points}</b>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {c.plan?.points?.length ? (
                    <div className="ex-save-plan">
                      <span className="ex-save-plan-title">
                        <Target size={13} aria-hidden="true" /> The agents' plan
                      </span>
                      <ol>
                        {c.plan.points.map((p) => (
                          <li key={p}>{sentence(p)}</li>
                        ))}
                      </ol>
                      {c.plan.goodwillQar ? (
                        <p className="ex-save-goodwill">
                          Goodwill {qarFull(c.plan.goodwillQar)}
                          {c.plan.needsCeo ? <span className="aur-badge is-warn">You approve it</span> : <span className="aur-badge is-muted">Within Amira's limit</span>}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <div className="ex-save-side">
                  {!c.mission ? <CastStrip cast={c.cast} compact /> : null}
                  <div className="ex-save-panel">
                    <WorkforcePanel context={{ kind: c.context.kind, id: c.context.id, label: c.context.label }} playbook={{ id: c.playbook.id, args: c.playbook.args, label: c.playbook.label }} onOpenWorkflow={onOpenWorkflow} compact limit={1} />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="aur-muted">Every client is healthy: none to watch or at risk.</p>
        )}
      </div>
    </section>
  );
}

// ---------- growth the agents are working ----------
const STATE_LABEL = { done: "Done", now: "Now", next: "Next" };
/** A mission in one line: who leads it, where it is, and a way to open it (an approval for the CEO is decided inline). */
function MissionLine({ m, onOpenWorkflow, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const approval = m.waiting?.find((x) => x.kind === "approval") ?? null;
  const person = !approval ? (m.waiting?.[0] ?? null) : null;
  const state = m.status === "completed" ? "done" : FINAL.has(m.status) ? "stopped" : m.status === "needs_attention" ? "attention" : approval ? "yours" : "running";
  const label = { done: "Delivered", stopped: "Stopped", attention: "Needs a person", yours: "Waiting for your approval", running: person ? `Waiting for ${person.who}` : "Working" }[state];
  const decide = async (action) => {
    setBusy(action);
    setError(null);
    try {
      await workforceApi.decide(m.id, action, "", { requestId: approval?.requestId, via: approval?.via ?? "mission" });
      onChanged?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className={`ex-mline is-${state}`}>
      <AgentFace agent={m.lead} size="xs" />
      <span className="ex-mline-text">
        <span className={`ex-mline-state is-${state}`}>
          {state === "running" ? <span className="aur-pulse" aria-hidden="true" /> : null}
          {label}
        </span>
        <span className="ex-mline-what">{state === "done" ? (m.outcome ?? m.statusText) : approval ? askedFor(approval.title).what : person ? person.title : m.statusText}</span>
      </span>
      {m.steps ? (
        <span className="ex-mline-steps" aria-label={`${m.done} of ${m.steps} steps done`}>
          {m.done}/{m.steps}
        </span>
      ) : null}
      {approval && !FINAL.has(m.status) ? (
        <span className="ex-mline-actions">
          <button type="button" className="aur-btn is-small" disabled={Boolean(busy)} onClick={() => decide("approve")}>
            {busy === "approve" ? <LoaderCircle size={13} className="ex-spin" aria-hidden="true" /> : <Check size={13} aria-hidden="true" />} Approve
          </button>
          <button type="button" className="aur-btn is-ghost is-small" disabled={Boolean(busy)} onClick={() => decide("reject")}>
            <X size={13} aria-hidden="true" /> Decline
          </button>
        </span>
      ) : null}
      {onOpenWorkflow ? (
        <button type="button" className="ex-link" onClick={() => onOpenWorkflow(m.id)} aria-label={`Open the mission: ${m.title}`}>
          Open <ArrowRight size={12} aria-hidden="true" />
        </button>
      ) : null}
      {error ? <p className="ex-note is-bad">{error}</p> : null}
    </div>
  );
}
/** "Pursue it": hands the opportunity to Lina, Reem and Amira as a mission. */
function PursueButton({ playbook, agents, onChanged, onOpenWorkflow }) {
  const [state, setState] = useState({ phase: "idle", error: null, result: null });
  const go = async () => {
    setState({ phase: "starting", error: null, result: null });
    try {
      const result = await workforceApi.start(playbook.id, playbook.args);
      setState({ phase: "started", error: null, result });
      onChanged?.();
    } catch (e) {
      setState({ phase: "error", error: e.message, result: null });
    }
  };
  return (
    <div className="ex-pursue">
      <button type="button" className="aur-btn is-small ex-pursue-btn" onClick={go} disabled={state.phase === "starting" || state.phase === "started"} aria-label={`Pursue it: hand it to ${agents.map((a) => a.name).join(", ")}`}>
        {state.phase === "starting" ? <LoaderCircle size={13} className="ex-spin" aria-hidden="true" /> : state.phase === "started" ? <CircleCheck size={13} aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
        {state.phase === "starting" ? "Handing it to Lina…" : state.phase === "started" ? "Lina has it" : playbook.label}
      </button>
      <AgentFaces agents={agents} max={3} size="xs" />
      {state.phase === "started" && state.result?.missionId && onOpenWorkflow ? (
        <button type="button" className="ex-link" onClick={() => onOpenWorkflow(state.result.missionId)}>
          Open the mission <ArrowRight size={12} aria-hidden="true" />
        </button>
      ) : null}
      {state.phase === "error" ? <span className="ex-note is-bad">{state.error}</span> : null}
    </div>
  );
}
/** The pipeline and the agents' actions on the largest opportunities, each with "Pursue it". */
export function GrowthCard({ growth, onOpenWorkflow, onChanged }) {
  const top = Math.max(1, ...growth.byStage.map((s) => s.valueQar));
  return (
    <section className="aur-card aur-span-12 ex-growth" aria-labelledby="ex-growth-title">
      <header className="aur-card-head">
        <TrendingUp size={18} aria-hidden="true" />
        <div>
          <h2 id="ex-growth-title">Growth the agents are working</h2>
          <span className="aur-card-sub">The pipeline in QNBN's records, first-year value, and what Lina, Reem and Amira are doing on the largest opportunities</span>
        </div>
      </header>
      <div className="aur-card-body ex-growth-body">
        <div className="ex-growth-side">
          <div className="ex-stats">
            <div className="ex-stat">
              <span>Open</span>
              <b>{qarShort(growth.valueQar)}</b>
              <small>{plural(growth.open, "opportunity", "opportunities")}</small>
            </div>
            <div className="ex-stat">
              <span>Weighted</span>
              <b>{qarShort(growth.weightedQar)}</b>
              <small>by the stage's probability</small>
            </div>
            <div className="ex-stat">
              <span>Closing in 90 days</span>
              <b>{qarShort(growth.closing90.valueQar)}</b>
              <small>{plural(growth.closing90.count, "opportunity", "opportunities")}</small>
            </div>
            <div className="ex-stat is-ok">
              <span>Won this year</span>
              <b>{qarShort(growth.won.valueQar)}</b>
              <small>{plural(growth.won.count, "opportunity", "opportunities")}</small>
            </div>
          </div>
          <ul className="ex-funnel" aria-label="Pipeline by stage">
            {growth.byStage.map((s) => (
              <li key={s.stage}>
                <span>{s.stage}</span>
                <span className="ex-bar" aria-hidden="true">
                  <span style={{ width: `${(s.valueQar / top) * 100}%` }} />
                </span>
                <b>{qarShort(s.valueQar)}</b>
                <small>
                  {s.count}
                  {s.probability != null ? ` · ${Math.round(s.probability * 100)}%` : ""}
                </small>
              </li>
            ))}
          </ul>
        </div>
        <ol className="ex-opps2">
          {growth.top.map((o) => (
            <li key={o.id}>
              <div className="ex-opp2-head">
                <div>
                  <b>{o.clientShort}</b>
                  <span className="ex-opp2-title">{o.title.replace(/^[^:]+:\s*/, "")}</span>
                </div>
                <span className="aur-badge is-info">{o.stage}</span>
                <strong>{qarShort(o.valueQar)}</strong>
              </div>
              <ol className="ex-steps" aria-label={`What the agents are doing on ${o.id}`}>
                {o.actions.map((a) => (
                  <li key={a.text} className={`is-${a.state}`}>
                    <AgentFace agent={a.agent} size="xs" />
                    <span className="ex-step-text">{a.text}</span>
                    <small>
                      {STATE_LABEL[a.state]}
                      {a.state !== "now" ? ` · ${dayText(a.at)}` : ""}
                    </small>
                  </li>
                ))}
              </ol>
              <div className="ex-opp2-foot">
                <small className="aur-muted">
                  {o.id} · closes {dayText(o.closeAt)}
                </small>
                {o.mission ? <MissionLine m={o.mission} onOpenWorkflow={onOpenWorkflow} onChanged={onChanged} /> : <PursueButton playbook={o.playbook} agents={o.cast.agents} onChanged={onChanged} onOpenWorkflow={onOpenWorkflow} />}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** A small line used by the hero: what the AI workforce is doing and has delivered. */
export function WorkforceLine({ data }) {
  const t = data.workforce?.today?.totals;
  const v = data.value?.totals;
  return (
    <span className="ex-hero-wf">
      <Radio size={13} aria-hidden="true" />
      {t ? `${t.running} missions running · ${t.completed} completed today` : "The AI workforce is on shift"}
      {v ? ` · ${qarShort(v.valueQar)} delivered in ${data.value.period.label.split(" ")[0]}` : ""}
    </span>
  );
}
