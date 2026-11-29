import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, BookOpen, Check, Clapperboard, Database, Factory, Flame, HardHat, Hotel, Landmark, Languages, LoaderCircle, Lock, Palette, PanelLeft, PhoneOff, Plane, RadioTower, ShoppingBag, Sparkles, Stethoscope, TriangleAlert, Users, Workflow, X, Zap } from "lucide-react";
import { api } from "../../api.js";
import { industrySwitch, SWITCH_STEPS, useIndustrySwitch } from "./industrySwitch.js";
import "./industry.css";

export const EDITION_ICONS = { hotel: Hotel, landmark: Landmark, "shopping-bag": ShoppingBag, stethoscope: Stethoscope, "radio-tower": RadioTower, sparkles: Sparkles, flame: Flame, zap: Zap, plane: Plane, factory: Factory, "hard-hat": HardHat, clapperboard: Clapperboard };

const STEP_INFO = {
  practice: { label: "Practice calls", icon: PhoneOff, waiting: "Pausing the autopilot's practice calls" },
  agents: { label: "AI agents", icon: Users, waiting: "Recasting names, titles, departments and personas" },
  menus: { label: "Menus and pages", icon: PanelLeft, waiting: "Renaming the pages, menus and icons" },
  terminology: { label: "Terminology", icon: Languages, waiting: "Every label, caption, tooltip and empty state" },
  workflows: { label: "Workflows and missions", icon: Workflow, waiting: "Mission names, steps and the processes in the designer" },
  branding: { label: "Branding and theme", icon: Palette, waiting: "Names, logo lock-up, colours, fonts and corners" },
  knowledge: { label: "Knowledge", icon: BookOpen, waiting: "The edition's documents in Azure AI Search" },
  prompts: { label: "AI prompts and messages", icon: Sparkles, waiting: "What the agents say, write, email and text" },
};

const GROUPS = [
  ["pages", "Pages and menus", PanelLeft],
  ["missions", "Missions", Workflow],
  ["words", "Words", Languages],
  ["agents", "AI agents", Users],
  ["kpis", "KPI captions", Database],
];

function EditionIcon({ icon, size = 22 }) {
  const Icon = EDITION_ICONS[icon] ?? Sparkles;
  return <Icon size={size} aria-hidden="true" />;
}

function Swatch({ palette }) {
  if (!palette) return null;
  return (
    <span className="isw-swatch" aria-hidden="true">
      {["brand", "accent", "highlight"].map((k) => (
        <i key={k} style={{ background: palette[k] }} />
      ))}
    </span>
  );
}

function Running({ state }) {
  const { target, steps } = state;
  const done = SWITCH_STEPS.filter((id) => steps[id]).length;
  const working = SWITCH_STEPS.find((id) => !steps[id]);
  return (
    <div className="isw-card isw-running">
      <div className={`isw-orbit${steps.branding ? " is-themed" : ""}`} aria-hidden="true">
        <span className="isw-ring isw-r1" />
        <span className="isw-ring isw-r2" />
        <span className="isw-ring isw-r3" />
        <span className="isw-core">
          <EditionIcon icon={target.icon} size={34} />
        </span>
      </div>
      <div className="isw-copy">
        <small className="isw-kicker">Industry studio · one platform, any industry</small>
        <h2 id="isw-title">Re-targeting the platform to {target.name}…</h2>
        <p className="isw-lead">{target.organisation}: everything switches live, in this console and every other one. The data stays exactly as it is.</p>
        <ol className="isw-steps" aria-live="polite">
          {SWITCH_STEPS.map((id) => {
            const info = STEP_INFO[id];
            const status = steps[id] ? "done" : id === working ? "working" : "waiting";
            const Icon = info.icon;
            return (
              <li key={id} className={`isw-step is-${status}`}>
                <span className="isw-step-icon">{status === "done" ? <Check size={15} aria-hidden="true" /> : status === "working" ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Icon size={15} aria-hidden="true" />}</span>
                <span className="isw-step-text">
                  <strong>{info.label}</strong>
                  <small>{steps[id]?.detail ?? info.waiting}</small>
                </span>
              </li>
            );
          })}
        </ol>
        <div className="isw-progress" role="progressbar" aria-valuemin={0} aria-valuemax={SWITCH_STEPS.length} aria-valuenow={done} aria-label="Switch progress">
          <i style={{ width: `${(done / SWITCH_STEPS.length) * 100}%` }} />
        </div>
      </div>
    </div>
  );
}

function Changes({ id, title, icon: Icon, rows }) {
  if (!rows?.length) return null;
  return (
    <section className={`isw-changes is-${id}`}>
      <h3>
        <Icon size={14} aria-hidden="true" /> {title}
      </h3>
      <ul>
        {rows.map(([before, after]) => (
          <li key={`${before}>${after}`}>
            <span className="isw-before">{before}</span>
            <ArrowRight size={13} aria-hidden="true" />
            <span className="isw-after">{after}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Summary({ state, onNavigate }) {
  const { summary, startedAt, finishedAt } = state;
  const { from, to } = summary;
  const home = summary.pages.find(([before]) => /today$/i.test(before))?.[1] ?? (to.id === "hospitality" ? "Hotel today" : "the home page");
  const seconds = startedAt && finishedAt ? Math.max(1, Math.round((finishedAt - startedAt) / 1000)) : null;
  const close = () => industrySwitch.close();
  return (
    <div className="isw-card isw-summary">
      <header className="isw-head">
        <span className="isw-badge">
          <EditionIcon icon={to.icon} size={26} />
        </span>
        <div>
          <small className="isw-kicker">What changed</small>
          <h2 id="isw-title">Now running as {to.organisation}</h2>
          <p>
            {to.name} edition{from ? ` · was ${from.name}` : ""}
            {seconds ? ` · switched in ${seconds} s` : ""}
          </p>
        </div>
        <div className="isw-theme" title="Theme before and after">
          <Swatch palette={from?.palette} />
          <ArrowRight size={14} aria-hidden="true" />
          <Swatch palette={to.palette} />
        </div>
        <button type="button" className="isw-x" onClick={close} aria-label="Close">
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      <div className="isw-grid">
        {GROUPS.map(([key, title, icon]) => (
          <Changes key={key} id={key} title={title} icon={icon} rows={summary[key]} />
        ))}
      </div>
      <p className="isw-note">
        <Database size={14} aria-hidden="true" /> Same data underneath: the CRM records, bookings, Microsoft Fabric history and every number are unchanged, now described in {to.id === "hospitality" ? "the hotel's" : `${to.name.toLowerCase()}`} words.
      </p>
      <footer className="isw-foot">
        <button
          type="button"
          className="btn-hero"
          onClick={() => {
            close();
            onNavigate("dashboard");
          }}
        >
          Open {home} <ArrowRight size={15} aria-hidden="true" />
        </button>
        <span className="isw-locked-note">
          <Lock size={14} aria-hidden="true" /> Industry changes are locked again
        </span>
        <button type="button" className="btn-small" onClick={close}>
          Close
        </button>
      </footer>
    </div>
  );
}

function Failed({ state }) {
  return (
    <div className="isw-card isw-failed">
      <TriangleAlert size={28} aria-hidden="true" />
      <h2 id="isw-title">The platform stays on {state.from?.name ?? "its edition"}</h2>
      <p>{state.error}</p>
      <button type="button" className="btn-secondary" onClick={() => industrySwitch.close()}>
        Close
      </button>
    </div>
  );
}

/**
 * Step two of changing the industry: what the switch does, whether a Global Administrator allowed it (Admin › Industry,
 * step one), and the edition's name typed in full before anything changes.
 */
function Confirm({ state, onNavigate }) {
  const { target, from } = state;
  const [typed, setTyped] = useState("");
  const [lock, setLock] = useState(null);
  const input = useRef(null);
  useEffect(() => {
    let live = true;
    api.industryEditions().then(
      (d) => live && setLock(d.change ?? { allowed: false }),
      () => live && setLock({ allowed: false }),
    );
    return () => {
      live = false;
    };
  }, [target?.id]);
  useEffect(() => {
    if (lock?.allowed) input.current?.focus();
  }, [lock?.allowed]);
  const matches = typed.trim().toLowerCase() === String(target.name).trim().toLowerCase();
  const until = lock?.until ? new Date(lock.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <form
      className="isw-card isw-confirm"
      onSubmit={(event) => {
        event.preventDefault();
        if (matches && lock?.allowed) industrySwitch.confirm(typed);
      }}
    >
      <header className="isw-head">
        <span className="isw-badge">
          <EditionIcon icon={target.icon} size={26} />
        </span>
        <div>
          <small className="isw-kicker">Change the industry · step two of two</small>
          <h2 id="isw-title">
            Switch {from ? `from ${from.name} ` : ""}to {target.name}?
          </h2>
          <p>{target.organisation}</p>
        </div>
        <button type="button" className="isw-x" onClick={() => industrySwitch.close()} aria-label="Cancel">
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      <ul className="isw-confirm-list">
        <li>
          <TriangleAlert size={15} aria-hidden="true" /> Everyone using the console switches at once: the AI agents, processes, pages, words, theme and the agents' knowledge.
        </li>
        <li>
          <Database size={15} aria-hidden="true" /> The data stays as it is: records, history and integrations are not changed.
        </li>
        <li>
          <Lock size={15} aria-hidden="true" /> Afterwards, industry changes lock again: the next change takes both steps once more.
        </li>
      </ul>
      {lock && !lock.allowed ? (
        <div className="isw-confirm-locked" role="alert">
          <Lock size={16} aria-hidden="true" />
          <span>{lock.enabled === false ? "Industry changes are turned off for this deployment. A Global Administrator turns them on in Admin › Industry, then allows a change for up to two hours." : "Changing the industry is locked. Step one: a Global Administrator allows it in Admin › Industry, for up to two hours."}</span>
          {onNavigate && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                industrySwitch.close();
                onNavigate("admin", "industry");
              }}
            >
              Open Admin › Industry
            </button>
          )}
        </div>
      ) : (
        <label className="isw-confirm-type">
          <span>
            To confirm, type <b>{target.name}</b>
            {until ? ` (changes are allowed until ${until})` : ""}
          </span>
          <input ref={input} type="text" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} disabled={!lock} aria-label={`Type ${target.name} to confirm`} />
        </label>
      )}
      <footer className="isw-foot">
        <button type="submit" className="btn-danger" disabled={!matches || !lock?.allowed}>
          <ArrowRight size={15} aria-hidden="true" /> Switch to {target.name}
        </button>
        <button type="button" className="btn-small" onClick={() => industrySwitch.close()}>
          Cancel
        </button>
      </footer>
    </form>
  );
}

/**
 * The full-screen switch: "Re-targeting the platform to Banking…" with each part ticking as the server finishes it,
 * then what changed (pages, agents, missions, words, KPI captions and the theme, before → after) and one click back.
 * Its own words are shown as they are ([data-raw]): the "before" side is the other edition's.
 */
export default function IndustrySwitch({ onNavigate }) {
  const state = useIndustrySwitch();
  const [times, setTimes] = useState({});
  const box = useRef(null);
  const { phase } = state;
  useEffect(() => {
    if (phase === "running") setTimes({ startedAt: Date.now() });
    if (phase === "done") setTimes((t) => ({ ...t, finishedAt: t.finishedAt ?? Date.now() }));
  }, [phase, state.target]);
  useEffect(() => {
    if (phase === "idle") return;
    box.current?.focus();
    const onKey = (event) => event.key === "Escape" && industrySwitch.close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [phase]);
  if (phase === "idle") return null;
  return createPortal(
    <div className={`isw is-${phase}`} role="dialog" aria-modal="true" aria-labelledby="isw-title" data-raw ref={box} tabIndex={-1}>
      {phase === "confirm" && state.target && <Confirm key={state.target.id} state={state} onNavigate={onNavigate} />}
      {phase === "running" && <Running state={state} />}
      {phase === "done" && state.summary && <Summary state={{ ...state, ...times }} onNavigate={onNavigate} />}
      {phase === "error" && <Failed state={state} />}
    </div>,
    document.body,
  );
}
