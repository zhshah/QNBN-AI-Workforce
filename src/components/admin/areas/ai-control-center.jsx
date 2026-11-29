import { lazy, Suspense, useRef, useState } from "react";
import { AudioLines, Boxes, BrainCircuit, ChartColumnBig, FlaskConical, Gauge, Lightbulb, ListTree, ReceiptText, RefreshCw, ShieldCheck, Wallet } from "lucide-react";
import { clock, unsavedChanges } from "./ai/aiApi.js";
import { useConfirm } from "./ai/configKit.jsx";
import { LiveDot, refreshAi, Skeleton, useAiFreshness } from "./ai/kit.jsx";
import "./ai/ai.css";

/**
 * Admin › AI control center: everything about the platform's use of AI. Each tab is its own module under ./ai/ and gets
 * { groups: this tab's settings groups (their `tab`), allGroups: the area's, go(tab, focus): opens another tab with
 * something to show first (e.g. { workload: "assistant" }), focus: what this tab was opened for, navigate(view,
 * section): opens another page of the app }.
 */
const TABS = [
  { id: "overview", label: "Overview", icon: Gauge, sub: "Spend, budget, health and what needs a look", load: () => import("./ai/Overview.jsx") },
  { id: "usage", label: "Usage & cost", icon: ChartColumnBig, sub: "Tokens and money by part of the app, model, agent and person", load: () => import("./ai/Usage.jsx") },
  { id: "calls", label: "AI calls", icon: ListTree, sub: "The latest AI calls: model, tokens, cost, time and how each ended", load: () => import("./ai/Calls.jsx") },
  { id: "workloads", label: "Workloads", icon: Boxes, sub: "Each part of the app: on or off, its model, limits and caps", load: () => import("./ai/Workloads.jsx") },
  { id: "models", label: "Models", icon: BrainCircuit, sub: "The models and AI services, a test for each, what Azure has deployed", load: () => import("./ai/Models.jsx") },
  { id: "budget", label: "Budget & alerts", icon: Wallet, sub: "The monthly budget, who is told and what happens when it is spent", load: () => import("./ai/Budget.jsx") },
  { id: "prices", label: "Prices", icon: ReceiptText, sub: "What each model costs, from Azure's price list or your own", load: () => import("./ai/Prices.jsx") },
  { id: "voice", label: "Voice", icon: AudioLines, sub: "Voice Live: the model, the voices and how the agents talk", load: () => import("./ai/Voice.jsx") },
  { id: "playground", label: "Playground", icon: FlaskConical, sub: "Try a prompt on several models: answer, time and cost side by side", load: () => import("./ai/Playground.jsx") },
  { id: "advisor", label: "Advisor", icon: Lightbulb, sub: "Savings and risks found in the figures, and ideas from the AI", load: () => import("./ai/Advisor.jsx") },
  { id: "governance", label: "Governance", icon: ShieldCheck, sub: "Pause AI, what is kept about each call, content safety", load: () => import("./ai/Governance.jsx") },
];
const PANELS = Object.fromEntries(TABS.map((t) => [t.id, lazy(t.load)]));
const KEY = "aic.tab";

function firstTab() {
  const asked = new URLSearchParams(window.location.search).get("aiTab");
  const kept = (() => {
    try {
      return sessionStorage.getItem(KEY);
    } catch {
      return null;
    }
  })();
  return [asked, kept].find((id) => id && PANELS[id]) ?? "overview";
}

/** Whether the open tab follows the figures as they change, when they were read, and "Read again". */
function LiveMark() {
  const { live, at } = useAiFreshness();
  if (!live || !at) return null;
  return (
    <div className="aic-live" title="The figures follow the AI meter as it records">
      <LiveDot />
      <span>Live</span>
      <small>read {clock(new Date(at).toISOString())}</small>
      <button type="button" className="aic-icon-btn" onClick={refreshAi} aria-label="Read the figures again" title="Read the figures again">
        <RefreshCw size={13} aria-hidden="true" />
      </button>
    </div>
  );
}

export default function AiControlCenter({ groups = [], onNavigate = null }) {
  const [tab, setTab] = useState(firstTab);
  const [focus, setFocus] = useState(null);
  const [dialog, ask] = useConfirm();
  const buttons = useRef({});
  const go = async (id, what = null) => {
    if (!PANELS[id]) return false;
    // A configuration tab with changes not saved: leave it only if the person says so.
    if (id !== tab && unsavedChanges.any()) {
      const leave = await ask({ title: "Leave without saving?", body: "This tab has changes that aren't saved. If you open another tab now, they are lost.", confirm: "Leave without saving", cancel: "Stay here", tone: "danger" });
      if (!leave) return false;
    }
    setFocus(what);
    setTab(id);
    try {
      sessionStorage.setItem(KEY, id);
    } catch {
      // private mode: the tab is not remembered
    }
    return true;
  };
  // The tab list's keys: the arrows move between tabs, Home and End go to the first and the last.
  const keys = (event, i) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    let next = step ? (i + step + TABS.length) % TABS.length : null;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = TABS.length - 1;
    if (next == null) return;
    event.preventDefault();
    const target = TABS[next].id;
    go(target).then((moved) => buttons.current[moved ? target : tab]?.focus());
  };
  const Panel = PANELS[tab];
  const current = TABS.find((t) => t.id === tab);
  return (
    <div className="aic">
      <nav className="aic-tabs" role="tablist" aria-label="AI control center">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              buttons.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`aic-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="aic-panel"
            tabIndex={tab === t.id ? 0 : -1}
            title={t.sub}
            onClick={() => go(t.id)}
            onKeyDown={(e) => keys(e, i)}
          >
            <t.icon size={15} aria-hidden="true" /> {t.label}
          </button>
        ))}
      </nav>
      <section className="aic-panel" id="aic-panel" role="tabpanel" aria-labelledby={`aic-tab-${tab}`} aria-describedby="aic-sub">
        <div className="aic-head">
          <p className="aic-sub" id="aic-sub">
            {current.sub}
          </p>
          <LiveMark />
        </div>
        <Suspense fallback={<Skeleton blocks={1} />}>
          <Panel key={tab} groups={groups.filter((g) => g.tab === tab)} allGroups={groups} go={go} focus={focus} navigate={onNavigate} />
        </Suspense>
      </section>
      {dialog}
    </div>
  );
}
