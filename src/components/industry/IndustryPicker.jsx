import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Check, Clock3, LayoutGrid, Lock, PhoneCall, Sparkles, TriangleAlert, X } from "lucide-react";
import { api, useLive } from "../../api.js";
import { useAccess } from "../access/accessStore.js";
import { industryChangesOn, useConsoleSettings } from "../shell/consoleSettings.js";
import { EDITION_ICONS } from "./IndustrySwitch.jsx";
import { industrySwitch } from "./industrySwitch.js";
import "./industry.css";

/**
 * The industry picker: the editions as picture tiles, the one running for everyone on this link marked. It opens from a
 * link for a Global Administrator (?industry=banking puts that edition first, ?pick opens it), never by itself: changing
 * the industry takes two steps, allowed first in Admin › Industry, then confirmed with the edition's name. Picking one
 * starts the full-screen switch; the edition then stays on for everyone until it is changed again.
 */
const CHOSEN = "industry-picker:chosen";
const MINE = "industry-picker:mine";
// A switch this recent may be a colleague's demo in progress: switching again asks first.
const RECENT_MS = 15 * 60_000;
// The editions in the order a visitor reads them (any other edition, such as an AI-generated one, follows).
const ORDER = ["telecom", "banking", "healthcare", "oilgas", "aviation", "energy", "manufacturing", "construction", "retail", "media", "hospitality"];

let state = { open: false, focus: null, reason: null };
const listeners = new Set();
const set = (patch) => {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
};

export const industryPicker = {
  get: () => state,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Opens the picker; `focus`: an edition to put first (a shared link), `reason`: "first", "button" or "link". */
  open(focus = null, reason = "button") {
    set({ open: true, focus, reason });
  },
  close() {
    set({ open: false, focus: null, reason: null });
  },
};

export const useIndustryPicker = () => useSyncExternalStore(industryPicker.subscribe, industryPicker.get);

const read = (key) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key, value) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // A browser that keeps nothing simply sees the picker again next time.
  }
};
const mine = () => {
  try {
    return JSON.parse(read(MINE) ?? "null");
  } catch {
    return null;
  }
};
const ago = (iso) => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "a minute ago" : `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
};
// The splash screen (index.html) stays above everything for its first seconds: the picker opens once it has left.
const splashGone = () =>
  new Promise((resolve) => {
    const gone = () => !document.getElementById("splash");
    if (gone()) return resolve();
    const observer = new MutationObserver(() => gone() && (observer.disconnect(), resolve()));
    observer.observe(document.body, { childList: true });
  });

function Tile({ edition, on, focus, blocked, locked, onChoose }) {
  const Icon = EDITION_ICONS[edition.icon] ?? Sparkles;
  const [shot, setShot] = useState(true);
  return (
    <button
      type="button"
      className={`ipk-tile${on ? " is-on" : ""}${focus ? " is-focus" : ""}`}
      onClick={() => onChoose(edition)}
      disabled={!on && (blocked || locked)}
      aria-pressed={on}
      title={on ? `${edition.name} is running for everyone on this link` : locked ? "Changing the industry is locked (Admin › Industry)" : `Switch the console to ${edition.name}: ${edition.organisation}`}
    >
      <span className={`ipk-shot${shot ? "" : " is-empty"}`}>
        {shot && <img src={`/industries/${edition.id}.webp`} alt="" loading="lazy" decoding="async" onError={() => setShot(false)} />}
        {!shot && <Icon className="ipk-shot-icon" size={54} aria-hidden="true" />}
        <span className="ipk-icon">
          <Icon size={17} aria-hidden="true" />
        </span>
        {on && (
          <span className="ipk-live">
            <i aria-hidden="true" /> Running now
          </span>
        )}
        {focus && !on && <span className="ipk-sent">From your link</span>}
      </span>
      <span className="ipk-text">
        <strong>{edition.name}</strong>
        <small>{edition.organisation}</small>
        {edition.tagline && <em>{edition.tagline}</em>}
      </span>
      <span className="ipk-go">
        {on ? (
          <>
            Keep it <Check size={14} aria-hidden="true" />
          </>
        ) : (
          <>
            Switch <ArrowRight size={14} aria-hidden="true" />
          </>
        )}
      </span>
    </button>
  );
}

/** The picker overlay. `ready`: the console has loaded (the first-visit check waits for it); `liveCalls`: voice calls now. */
export default function IndustryPicker({ ready, liveCalls = 0 }) {
  const { open, focus, reason } = useIndustryPicker();
  const { me } = useAccess();
  // Only a Global Administrator changes the industry, and only while the deployment may (Admin › Industry); anyone else
  // is never shown the picker.
  const admin = Boolean(me?.all);
  const changes = industryChangesOn(useConsoleSettings());
  const adminRef = useRef(admin);
  adminRef.current = admin;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const started = useRef(false);
  const box = useRef(null);

  // First visit, or a link that asks for it: once, when the console can be drawn.
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get("industry");
    const force = params.has("pick") || params.has("industries");
    if (wanted || force) {
      for (const key of ["industry", "pick", "industries"]) params.delete(key);
      const rest = params.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
    }
    if (!adminRef.current) return;
    if (wanted && /^[a-z][a-z0-9-]{1,40}$/.test(wanted)) return void splashGone().then(() => industryPicker.open(wanted, "link"));
    if (force) return void splashGone().then(() => industryPicker.open(null, "link"));
  }, [ready]);

  const load = useCallback(() => api.industryEditions().then((d) => (setData(d), setError(null)), (e) => setError(e.message)), []);
  useEffect(() => {
    if (!open) return;
    setConfirming(null);
    load();
  }, [open, load]);
  useLive("branding.updated", useCallback(() => open && load(), [open, load]));
  // A Global Administrator allowed or locked industry changes (Admin › Industry).
  useLive("industry.lock", useCallback(() => open && load(), [open, load]));
  // A switch in progress: read again until it has finished.
  const switchingNow = Boolean(data?.applying);
  useEffect(() => {
    if (!open || !switchingNow) return;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [open, switchingNow, load]);

  const close = useCallback(() => {
    write(CHOSEN, new Date().toISOString());
    industryPicker.close();
  }, []);

  useEffect(() => {
    if (!open) return;
    box.current?.focus();
    const onKey = (event) => event.key === "Escape" && (confirming ? setConfirming(null) : close());
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, confirming, close]);

  if (!open || !admin || !changes) return null;
  const active = data?.editions.find((e) => e.id === data.active) ?? null;
  // Step one (Admin › Industry) not taken, or expired: the tiles show, but nothing switches.
  const locked = !data?.change?.allowed;
  const editions = [...(data?.editions ?? [])].sort((a, b) => (a.id === focus ? -1 : b.id === focus ? 1 : 0) || (ORDER.indexOf(a.id) + 1 || 99) - (ORDER.indexOf(b.id) + 1 || 99));
  const own = mine();
  // Someone else switched a few minutes ago: they may be presenting it now.
  const recent = Boolean(data?.appliedAt && Date.now() - Date.parse(data.appliedAt) < RECENT_MS && !(own?.id === data.active && Math.abs(Date.parse(own.at) - Date.parse(data.appliedAt)) < 120_000));
  // A switch running now (another console's, or this one's): nothing else starts until it has finished.
  const switching = data?.applying ?? null;
  const blocked = liveCalls > 0 || Boolean(switching);

  const go = (edition) => {
    write(CHOSEN, new Date().toISOString());
    write(MINE, JSON.stringify({ id: edition.id, at: new Date().toISOString() }));
    industryPicker.close();
    industrySwitch.start({ id: edition.id, name: edition.name, organisation: edition.organisation, icon: edition.icon });
  };
  const choose = (edition) => {
    if (edition.id === data?.active) return close();
    if (recent) return setConfirming(edition);
    go(edition);
  };

  return createPortal(
    <div className="ipk" role="dialog" aria-modal="true" aria-labelledby="ipk-title" data-raw ref={box} tabIndex={-1}>
      <div className="ipk-card">
        <header className="ipk-head">
          <span className="ipk-badge" aria-hidden="true">
            <LayoutGrid size={22} />
          </span>
          <div>
            <small className="isw-kicker">One platform · any industry · live</small>
            <h2 id="ipk-title">Change the industry</h2>
            <p>
              Pick one and the whole console switches for everyone: the AI agents, processes, live data, maps and 3D twins. You confirm with the edition's name, and industry changes lock again after the switch.
            </p>
          </div>
          <button type="button" className="isw-x" onClick={close} aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        {active && !switching && (
          <p className={`ipk-now${recent ? " is-recent" : ""}`}>
            {recent ? <Clock3 size={15} aria-hidden="true" /> : <Check size={15} aria-hidden="true" />} Running now: <b>{active.name}</b> · {active.organisation}
            {data.appliedAt && <span> · switched {ago(data.appliedAt)}</span>}
            {recent && <span className="ipk-now-hint"> · a colleague may be presenting it</span>}
          </p>
        )}
        {switching && (
          <p className="ipk-now is-recent" role="status">
            <Clock3 size={15} aria-hidden="true" /> Switching to <b>{switching.name}</b> now · started {ago(switching.since)}
            <span className="ipk-now-hint"> · the industries can be chosen again when it has finished</span>
          </p>
        )}
        {data && locked && (
          <p className="ipk-warn" role="status">
            <Lock size={15} aria-hidden="true" /> Changing the industry is locked. Step one: allow it in Admin › Industry (it stays allowed for up to two hours, or until the next switch). Step two: pick the edition here and confirm.
          </p>
        )}
        {liveCalls > 0 && (
          <p className="ipk-warn">
            <PhoneCall size={15} aria-hidden="true" /> A call is in progress: the industry can be switched when it has ended.
          </p>
        )}
        {error && !data && <p className="ipk-warn">{error}</p>}
        {!data && !error && <div className="ipk-loading">Loading the industries…</div>}
        {data && (
          <div className="ipk-grid">
            {editions.map((e) => (
              <Tile key={e.id} edition={e} on={e.id === data.active} focus={e.id === focus} blocked={blocked} locked={locked} onChoose={choose} />
            ))}
          </div>
        )}
        {confirming && (
          <div className="ipk-confirm" role="alertdialog" aria-labelledby="ipk-confirm-text">
            <TriangleAlert size={18} aria-hidden="true" />
            <p id="ipk-confirm-text">
              <b>{active?.name ?? "This edition"}</b> was switched on {ago(data.appliedAt)}: a colleague may be presenting it right now. Switching to <b>{confirming.name}</b> changes the screen for everyone on this link.
            </p>
            <button type="button" className="btn-hero" onClick={() => go(confirming)} data-perm="*">
              Switch to {confirming.name} <ArrowRight size={15} aria-hidden="true" />
            </button>
            <button type="button" className="btn-secondary" onClick={() => setConfirming(null)}>
              Cancel
            </button>
          </div>
        )}
        <footer className="ipk-foot">
          <span>Remembered on this device · switch again any time from Industry in the top bar.</span>
          {active && (
            <button type="button" className="btn-secondary" onClick={close}>
              Keep {active.name}
            </button>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
