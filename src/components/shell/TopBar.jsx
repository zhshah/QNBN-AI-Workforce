import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, BedDouble, Bell, Cable, ChevronDown, ChevronRight, CircleCheck, Eye, Info, LogIn, LogOut, Moon, PhoneCall, Search, Settings, ShieldUser, Sparkles, Sun, Workflow } from "lucide-react";
import MsLogo from "../MsLogo.jsx";
import { api, useLive } from "../../api.js";
import { ASK_SHORTCUT } from "../assistant/Assistant.jsx";
import { assistant, useAssistant } from "../assistant/assistantStore.js";
import { useAccess } from "../access/accessStore.js";
import { PeoplePicker } from "../access/ViewAs.jsx";
import { say } from "../../vocab.js";
import { PresenterPhoto, setUserTheme, useBranding, useThemeMode } from "../../branding.jsx";
import { timeAgo } from "../../format.js";
import { STATUS, TYPE_ICON, agentOf } from "../team.js";
import HealthDot from "../monitoring/HealthDot.jsx";
import { EDITION_SUBTITLES, groupOf, viewLabel, viewSubtitle } from "./nav.js";
import "./shell.css";

export const SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";
// Missions that wait for a person: the bell's count and list.
const NEEDS_PERSON = new Set(["awaiting_approval", "needs_attention"]);

/** A menu closes on Escape (focus goes back to its button) or on a click outside it. */
function useDismiss(open, setOpen, box) {
  useEffect(() => {
    if (!open) return;
    const close = (event) => {
      if (event.type === "keydown") {
        if (event.key !== "Escape") return;
        setOpen(false);
        box.current?.querySelector("button")?.focus();
      } else if (!box.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open, setOpen, box]);
}

/** Up/Down/Home/End move between a menu's items. */
function menuKeys(event) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (!step && event.key !== "Home" && event.key !== "End") return;
  const items = [...event.currentTarget.querySelectorAll('[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled), .tb-pop-list button, .tb-pop-foot')];
  if (!items.length) return;
  event.preventDefault();
  const at = items.indexOf(document.activeElement);
  items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : at < 0 ? 0 : (at + step + items.length) % items.length].focus();
}

/** Tonight's rooms flash when an agent releases or sells one. */
function useChange(value) {
  const last = useRef(value);
  const [change, setChange] = useState(null);
  useEffect(() => {
    if (value == null || value === last.current) return;
    const delta = value - (last.current ?? value);
    last.current = value;
    if (!delta) return;
    setChange(delta);
    const timer = setTimeout(() => setChange(null), 6000);
    return () => clearTimeout(timer);
  }, [value]);
  return change;
}

/** The page's title, the group it belongs to, and what it shows. */
function PageTitle({ view, terms, edition }) {
  const group = groupOf(view);
  const name = viewLabel(view, terms);
  // An edition's name for the page can be longer than the hotel's: the group then gives way too.
  const shown = say(name);
  const long = shown.length > 15 || shown.length > viewLabel(view).length;
  return (
    <div className="tb-page">
      <h1 className={`tb-title${long ? " is-long" : ""}`}>
        {group && (
          <span className="tb-crumb" aria-hidden="true">
            {group.label}
            <ChevronRight size={13} strokeWidth={2.25} />
          </span>
        )}
        <span className="tb-name">{name}</span>
      </h1>
      <p className="tb-sub" data-raw={EDITION_SUBTITLES[edition]?.[view] ? "" : undefined}>
        {viewSubtitle(view, edition)}
      </p>
    </div>
  );
}

/** The network's pulse for the Telecommunications edition: 30-day availability and the faults being fixed (QNBN's records). */
function useNetworkPulse(on) {
  const [pulse, setPulse] = useState(null);
  const load = () => (on ? api.qnbnOverview().then((o) => setPulse({ availability: o.availability30, faults: o.tickets.open, p1: o.tickets.byPriority?.P1 ?? 0 }), () => {}) : null);
  useEffect(() => {
    if (!on) return setPulse(null);
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);
  useLive("qnbn.updated", load);
  return pulse;
}

/** The pulse of an edition built on the edition kit: its first headline figure and its open work (its records). `id`: the edition, or null. */
function useEditionPulse(id) {
  const [pulse, setPulse] = useState(null);
  useEffect(() => {
    setPulse(null);
    if (!id) return undefined;
    const load = () => api.editionPulse().then(setPulse, () => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [id]);
  return pulse;
}

/** Tonight's rooms (one ticker; in the Telecommunications edition the network's availability and faults, in a kit edition its own figures), live calls, missions in flight and the autopilot: each opens its page. */
function Status({ hotel, liveCalls, running, autopilot, terms, edition, kit, onView, onNavigate }) {
  const network = useNetworkPulse(edition === "telecom");
  const kitPulse = useEditionPulse(kit && edition !== "telecom" ? edition : null);
  const free = network ? network.faults : kitPulse ? kitPulse.open : hotel?.tonight.available;
  const change = useChange(free);
  if (!hotel) return null;
  const occupancy = Math.round(hotel.tonight.occupancy);
  const today = () => onView("dashboard");
  const home = viewLabel("dashboard", terms);
  const on = autopilot?.settings.enabled;
  return (
    <div className="tb-status" role="group" aria-label="Live status">
      <div className={`tb-ticker${change ? " is-moved" : ""}`}>
        {network ? (
          <>
            <button type="button" className="tb-seg tb-occ" onClick={today} aria-label={`${network.availability}% available over 30 days: open ${home}`} title="Network availability over the last 30 days">
              <b>{network.availability.toFixed(2)}%</b>
              <small>available</small>
            </button>
            <button type="button" className="tb-seg tb-free" onClick={() => onNavigate("guests", "tickets")} aria-label={`${free} faults being fixed: open the trouble tickets`} title={`Faults being fixed${network.p1 ? ` (${network.p1} P1)` : ""}`}>
              <Cable size={14} aria-hidden="true" />
              <b>{free}</b>
              <small>faults open</small>
              {change ? <em>{change > 0 ? `+${change}` : change}</em> : null}
            </button>
          </>
        ) : kitPulse ? (
          <>
            <button type="button" className="tb-seg tb-occ" onClick={today} aria-label={`${kitPulse.label}: ${kitPulse.value}${kitPulse.suffix ?? ""}. Open ${home}`} title={kitPulse.label} data-raw>
              <b>
                {kitPulse.prefix ?? ""}
                {Number(kitPulse.value).toLocaleString("en-US", { maximumFractionDigits: Math.min(2, kitPulse.decimals ?? 0) })}
                {kitPulse.suffix ?? ""}
              </b>
              <small>{kitPulse.suffix === "%" ? kitPulse.label.split(" ").slice(-1)[0].toLowerCase() : (kitPulse.unit ?? kitPulse.label.toLowerCase())}</small>
            </button>
            <button type="button" className="tb-seg tb-free" onClick={() => onNavigate("guests", "queue")} aria-label={`${free} ${kitPulse.openLabel}: open the records`} title={`${kitPulse.openLabel}${kitPulse.p1 ? ` (${kitPulse.p1} P1)` : ""}${kitPulse.alarms ? ` · ${kitPulse.alarms} alarm${kitPulse.alarms === 1 ? "" : "s"} active` : ""}`} data-raw>
              <Workflow size={14} aria-hidden="true" />
              <b>{free}</b>
              <small>{kitPulse.openLabel}</small>
              {change ? <em>{change > 0 ? `+${change}` : change}</em> : null}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="tb-seg tb-occ" onClick={today} aria-label={`${occupancy}% occupied tonight: open ${home}`} title="Occupancy tonight">
              <b>{occupancy}%</b>
              <small>occupied</small>
            </button>
            <button type="button" className="tb-seg tb-free" onClick={today} aria-label={`${free} ${terms.rooms} free tonight: open ${home}`} title={`${terms.rooms} still free tonight`}>
              <BedDouble size={14} aria-hidden="true" />
              <b>{free}</b>
              <small>free tonight</small>
              {change ? <em>{change > 0 ? `+${change}` : change}</em> : null}
            </button>
          </>
        )}
      </div>
      <button type="button" className={`tb-pill tb-calls${liveCalls ? " is-live" : ""}`} onClick={() => onView("studio")} aria-label={`${liveCalls} call${liveCalls === 1 ? "" : "s"} live: open the Live studio`} title="Calls the agents are on right now">
        {liveCalls ? <i className="tb-dot" aria-hidden="true" /> : <PhoneCall size={14} aria-hidden="true" />}
        <b>{liveCalls}</b>
        <small>{liveCalls === 1 ? "live call" : "live calls"}</small>
      </button>
      <button type="button" className="tb-pill tb-running" onClick={() => onNavigate("operations", "ledger")} aria-label={`${running} mission${running === 1 ? "" : "s"} in flight: open the mission ledger`} title="Missions in flight">
        <Workflow size={14} aria-hidden="true" />
        <b>{running}</b>
        <small>running</small>
      </button>
      {autopilot && (
        <button type="button" className={`tb-pill tb-auto${on ? " is-on" : ""}`} onClick={() => onView("command")} aria-label={`Autopilot ${on ? "on" : "off"}: open AI command`} title={on ? "Autopilot on: the agents act on the day's signals by themselves" : "Autopilot off"}>
          <i className="tb-dot" aria-hidden="true" />
          <small>Autopilot</small>
          <b>{on ? "On" : "Off"}</b>
        </button>
      )}
    </div>
  );
}

/** The bell: missions waiting for a person (approval or attention), newest first; each opens in the mission ledger. */
function Attention({ workflows, team, onOpenWorkflow, onLedger }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useDismiss(open, setOpen, box);
  const items = workflows.filter((w) => NEEDS_PERSON.has(w.status)).sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
  const count = items.length;
  const run = (action) => () => {
    setOpen(false);
    action();
  };
  return (
    <div className="tb-menu" ref={box}>
      <button
        type="button"
        className={`tb-icon${open ? " is-open" : ""}`}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={count ? `Needs a person: ${count} mission${count === 1 ? "" : "s"}` : "Needs a person: nothing"}
        title="Missions waiting for a person"
        onClick={(event) => {
          setOpen((v) => !v);
          // Opened from the keyboard: focus goes into the list.
          if (!event.detail) requestAnimationFrame(() => box.current?.querySelector(".tb-pop-list button, .tb-pop-foot")?.focus());
        }}
      >
        <Bell size={18} aria-hidden="true" />
        {count > 0 && (
          <span className="tb-badge" aria-hidden="true">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>
      {open && (
        <div className="tb-pop tb-attn" role="region" aria-label="Missions that need a person" onKeyDown={menuKeys}>
          <div className="tb-pop-head">
            <strong>Needs a person</strong>
            <span className={`chip ${count ? "chip-warn" : "chip-ok"}`}>{count ? `${count} mission${count === 1 ? "" : "s"}` : "All clear"}</span>
          </div>
          {count ? (
            <ul className="tb-pop-list">
              {items.slice(0, 6).map((w) => {
                const Icon = TYPE_ICON[w.type] ?? Workflow;
                const [label, tone] = STATUS[w.status] ?? [w.statusText, "warn"];
                const lead = agentOf(team, w.lead);
                return (
                  <li key={w.id}>
                    <button type="button" onClick={run(() => onOpenWorkflow(w.id))}>
                      <span className="tb-pop-icon">
                        <Icon size={16} aria-hidden="true" />
                      </span>
                      <span className="tb-pop-text">
                        <strong>{w.title}</strong>
                        <small>{[lead?.name, w.guestName, w.updatedAt && timeAgo(w.updatedAt)].filter(Boolean).join(" · ")}</small>
                      </span>
                      <span className={`tb-pop-state tone-${tone}`}>{label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="tb-pop-empty">
              <CircleCheck size={18} aria-hidden="true" /> Nothing needs a person right now: the agents are handling every mission.
            </p>
          )}
          <button type="button" className="tb-pop-foot" onClick={run(onLedger)}>
            {count > 6 ? `All ${count} in the mission ledger` : "Open the mission ledger"} <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The account: whoever signed in, with their photo and job title from Microsoft Entra ID (the presenter's profile only in
 * the demo, while sign-in is off), and its menu: View as (a preview of a colleague's roles), Access management, Admin and
 * Sign out. The industry is changed in Admin › Industry only, never from here.
 */
function PresenterMenu({ branding, allowed, onAccess, onAdmin }) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const box = useRef(null);
  const { me, viewAs } = useAccess();
  useDismiss(open, setOpen, box);
  useEffect(() => {
    if (!open) setPicking(false);
  }, [open]);
  const { identity } = branding;
  // The signed-in person, or the presenter's profile in the demo.
  const person = me?.account?.kind === "person" ? { name: me.account.name, title: me.account.title ?? "", photo: me.account.photo ?? "" } : branding.presenter;
  const signedIn = me?.account?.kind === "person";
  const run = (action) => () => {
    setOpen(false);
    action();
  };
  const signOut = () => {
    // A preview of a colleague ends with the session.
    try {
      sessionStorage.removeItem("access-view-as");
    } catch {
      // storage unavailable: nothing to clear
    }
  };
  return (
    <div className="presenter" ref={box}>
      <button
        type="button"
        className={`presenter-chip${open ? " is-open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account: ${person.name}${person.title ? `, ${person.title}` : ""}`}
        title={open ? undefined : `${person.name}${person.title ? ` · ${person.title}` : ""}`}
        onClick={(event) => {
          setOpen((v) => !v);
          if (!event.detail) requestAnimationFrame(() => box.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus());
        }}
        data-raw
      >
        <span className="presenter-text">
          <strong>{person.name}</strong>
          {person.title && <small>{person.title}</small>}
        </span>
        <PresenterPhoto presenter={person} size={36} />
        <ChevronDown className="presenter-caret" size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="presenter-card" role="menu" aria-label="Account" onKeyDown={menuKeys}>
          <div className="presenter-card-org">
            <span>{identity.organizationName}</span>
            <em data-raw>{signedIn || me?.signIn ? `Signed in${me?.account?.upn || me?.identity?.signedInAs || me?.identity?.upn ? ` · ${me?.account?.upn ?? me.identity.signedInAs ?? me.identity.upn}` : ""}` : me?.identity?.signedInAs ? `Demo identity · signed in as ${me.identity.signedInAs}` : "Demo identity"}</em>
          </div>
          <div className="presenter-card-me" data-raw>
            <PresenterPhoto presenter={person} size={72} large />
            <span>
              <strong>{person.name}</strong>
              {person.title && <small>{person.title}</small>}
              <small className="presenter-card-product">{identity.productName}</small>
            </span>
          </div>
          {picking ? (
            <div className="presenter-card-pick">
              <button type="button" className="presenter-card-back" onClick={() => setPicking(false)}>
                <ArrowLeft size={14} aria-hidden="true" /> View the app as someone from Microsoft Entra ID
              </button>
              <PeoplePicker onDone={() => setOpen(false)} compact />
            </div>
          ) : (
            <div className="presenter-card-actions">
              {me?.canViewAs && (
                <button type="button" role="menuitem" onClick={() => setPicking(true)}>
                  <Eye size={16} aria-hidden="true" /> {viewAs ? `Viewing as ${viewAs.name} · switch` : "View as…"}
                </button>
              )}
              {allowed("access") && (
                <button type="button" role="menuitem" onClick={run(onAccess)}>
                  <ShieldUser size={16} aria-hidden="true" /> Access management
                </button>
              )}
              {allowed("admin") && (
                <button type="button" role="menuitem" onClick={run(onAdmin)}>
                  <Settings size={16} aria-hidden="true" /> Admin settings
                </button>
              )}
              {me?.signOutUrl && (
                <a role="menuitem" className="presenter-card-signout" href={me.signOutUrl} onClick={signOut}>
                  <LogOut size={16} aria-hidden="true" /> Sign out
                </a>
              )}
              {me?.signInUrl && (
                <a role="menuitem" className="presenter-card-signout" href={me.signInUrl}>
                  <LogIn size={16} aria-hidden="true" /> Sign in with Microsoft Entra ID
                </a>
              )}
            </div>
          )}
          <p className="presenter-card-note">
            <Info size={14} aria-hidden="true" />{" "}
            {me?.signIn
              ? `Signed in with Microsoft Entra ID: every change is authorised with ${me?.viewAs ? `${me.identity.name}'s roles (preview, audited)` : "your own roles"}${me?.canViewAs && !me?.viewAs ? "; View as previews a colleague's." : "."}`
              : me?.demoMode === false
                ? "Signed in with Microsoft Entra ID: every change is authorised with your own roles."
                : "Demo identity: changes are authorised as this profile (Access management); View as previews anyone's roles."}
          </p>
        </div>
      )}
    </div>
  );
}

/** Light or dark for this person (kept in this browser); the organisation's default is set in Admin. */
function ThemeSwitch() {
  const mode = useThemeMode();
  const dark = mode === "dark";
  return (
    <button type="button" className="tb-icon tb-theme" onClick={() => setUserTheme(dark ? "light" : "dark")} aria-label="Dark look" aria-pressed={dark} title={`${dark ? "Switch to the light look" : "Switch to the dark look"} (for you, in this browser)`}>
      {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
    </button>
  );
}

/** Ask {brand}: opens and closes the assistant's panel (Ctrl/Cmd+J); it glows while an answer is on its way. */
function AskButton({ name }) {
  const { open, turns } = useAssistant();
  const busy = turns.some((t) => t.status === "running");
  return (
    <button
      type="button"
      className={`tb-ask${open ? " is-open" : ""}${busy ? " is-busy" : ""}`}
      onClick={() => assistant.toggle()}
      aria-expanded={open}
      aria-label={`Ask ${name}`}
      aria-keyshortcuts="Control+J Meta+J"
      title={`Ask ${name}: questions answered from every system, with their sources (${ASK_SHORTCUT})`}
    >
      <Sparkles size={16} aria-hidden="true" />
      <span className="tb-ask-text">Ask {name}</span>
    </button>
  );
}

// The top bar's steps (shell.css, .topbar[data-fit~="n"]): each one hides the next thing the bar can best do without.
const FIT_STEPS = 8;

/**
 * The top bar gives way one step at a time until its content fits its width: the labels change with the edition, the
 * presenter's name and the screen, so it measures rather than guessing. It fits again when the bar's width or content
 * changes (a step's layout is measured before the browser paints it, so nothing jumps).
 */
function useFit(bar) {
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return undefined;
    let frame = 0;
    let live = true;
    const overflows = () => {
      const tools = el.querySelector(".tb-tools");
      if (!tools) return false;
      const edge = el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight);
      return tools.getBoundingClientRect().right > edge + 0.5;
    };
    const fit = () => {
      let step = 0;
      el.dataset.fit = "";
      while (step < FIT_STEPS && overflows()) {
        step += 1;
        el.dataset.fit = Array.from({ length: step }, (_, i) => i + 1).join(" ");
      }
    };
    const later = () => {
      if (!live) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    fit();
    const resized = new ResizeObserver(later);
    resized.observe(el);
    const changed = new MutationObserver(later);
    changed.observe(el, { childList: true, subtree: true, characterData: true });
    document.fonts?.ready.then(later);
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      resized.disconnect();
      changed.disconnect();
    };
  }, [bar]);
}

/** The top bar: the page's title, live status, the assistant (Ctrl/Cmd+J), search (Ctrl/Cmd+K), what needs a person, Admin, the presenter, Microsoft. */
export default function TopBar({ view, hotel, liveCalls, running, autopilot, workflows, team, onView, onNavigate, onOpenWorkflow, onSearch, allowed = () => true }) {
  const branding = useBranding();
  const { terms } = branding;
  const bar = useRef(null);
  useFit(bar);
  return (
    <header className="topbar" ref={bar}>
      <PageTitle view={view} terms={terms} edition={branding.edition?.id ?? null} />
      <Status hotel={hotel} liveCalls={liveCalls} running={running} autopilot={autopilot} terms={terms} edition={branding.edition?.id ?? null} kit={branding.edition?.kit} onView={onView} onNavigate={onNavigate} />
      <div className="tb-tools">
        <AskButton name={branding.identity.shortName} />
        <button type="button" className="tb-search" onClick={onSearch} aria-label="Search and jump to" aria-keyshortcuts="Control+K Meta+K" title={`Search and jump to (${SHORTCUT})`}>
          <Search size={16} aria-hidden="true" />
          <span className="tb-search-text">Search or jump to…</span>
        </button>
        <HealthDot onNavigate={onNavigate} />
        <Attention workflows={workflows} team={team} onOpenWorkflow={onOpenWorkflow} onLedger={() => onNavigate("operations", "ledger")} />
        <ThemeSwitch />
        {allowed("admin") && (
          <button type="button" className={`tb-icon${view === "admin" ? " is-active" : ""}`} onClick={() => onView("admin")} aria-label="Admin settings" aria-current={view === "admin" ? "page" : undefined} title="Admin: branding, theme, terminology, pictures and the home page">
            <Settings size={18} aria-hidden="true" />
          </button>
        )}
        <span className="tb-sep" aria-hidden="true" />
        <PresenterMenu branding={branding} allowed={allowed} onAccess={() => onView("access")} onAdmin={() => onView("admin")} />
        <MsLogo />
      </div>
    </header>
  );
}
