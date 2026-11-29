import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PanelLeftClose, PanelLeftOpen, QrCode } from "lucide-react";
import { effectiveChrome, headerWordmark, initials, smallEmblem, useBranding, useThemeMode } from "../../branding.jsx";
import { NAV_GROUPS, VIEWS, viewLabel } from "./nav.js";
import "./shell.css";

const PREF_KEY = "nav-rail";

function useMedia(query) {
  const subscribe = useCallback(
    (onChange) => {
      const list = matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}

/** The rail is expanded on wide screens unless the presenter chose otherwise (remembered); below 1366 px it shows icons only. */
export function useRail() {
  const [pref, setPref] = useState(() => localStorage.getItem(PREF_KEY));
  const wide = useMedia("(min-width: 1700px)");
  const roomy = useMedia("(min-width: 1366px)");
  const expanded = roomy && (pref ? pref === "expanded" : wide);
  const toggle = useCallback(() => {
    const next = expanded ? "collapsed" : "expanded";
    localStorage.setItem(PREF_KEY, next);
    setPref(next);
  }, [expanded]);
  return { expanded, canToggle: roomy, toggle };
}

const shortCount = (n) => (n > 999 ? "999+" : String(n));

/** Whether an emblem is a logo that carries the name (QNBN's, about 3:2) rather than a crest beside it (the hotel's, about 4:3). */
function useWideImage(src) {
  const [wide, setWide] = useState(null);
  const ref = useRef(null);
  const measure = useCallback(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth) setWide({ src, wide: img.naturalWidth >= img.naturalHeight * 1.4 });
  }, [src]);
  useEffect(measure, [measure]);
  return { ref, onLoad: measure, wide: wide?.src === src && wide.wide };
}

/** The organisation's emblem and wordmark; it also takes the presenter home. */
function RailBrand({ branding, onHome, tipProps }) {
  const { identity, edition } = branding;
  // The wordmark that reads on the rail as it is drawn now (the person's light or dark choice included).
  useThemeMode();
  const wordmark = headerWordmark(branding, effectiveChrome(branding));
  const emblem = smallEmblem(branding);
  const shape = useWideImage(emblem);
  // A logo that carries the name stands for it: the line beside it is the product (QNBN + "AI Workforce").
  const name = (shape.wide && identity.productName.replace(identity.shortName, "").trim()) || identity.shortName;
  // The line under the wordmark: what the organisation's name adds to it, or the industry edition.
  const sub = edition.id === "hospitality" ? identity.organizationName.replace(identity.shortName, "").replace(/^[\s·,-]+/, "").trim() : `${edition.name} edition`;
  return (
    <button type="button" className={`rail-brand${shape.wide ? " is-wide" : ""}`} onClick={onHome} aria-label={`${identity.organizationName}: home`} {...tipProps(identity.organizationName, identity.tagline)}>
      {emblem ? <img ref={shape.ref} onLoad={shape.onLoad} className="rail-emblem" src={emblem} alt="" width="205" height="160" /> : <span className="rail-monogram">{initials(identity.shortName)}</span>}
      <span className={`rail-lockup${wordmark && !shape.wide ? " has-wordmark" : ""}`} aria-hidden="true">
        {wordmark && !shape.wide ? <img className="rail-wordmark" src={wordmark} alt="" width="474" height="64" /> : <span className="rail-name" style={{ "--name-len": name.length }}>{name}</span>}
        {sub && <span className="rail-sub">{sub}</span>}
      </span>
    </button>
  );
}

/** The left navigation: the brand, the views grouped by purpose (those the identity may open) with their counts and alerts, and the fold toggle. */
export default function Rail({ view, onView, counts, alerts, live, expanded, canToggle, onToggle, allowed = () => true, onQr = null }) {
  const branding = useBranding();
  const { terms } = branding;
  const navRef = useRef(null);
  const [tip, setTip] = useState(null);

  // Folding or unfolding moves every item: a tooltip would point at the old place.
  useEffect(() => {
    setTip(null);
  }, [expanded, view]);

  // Folded rail: the label (and count) in a tooltip beside the icon.
  const tipProps = (label, extra) => {
    const show = (event) => {
      if (expanded) return;
      const box = event.currentTarget.getBoundingClientRect();
      setTip({ label, extra, top: box.top + box.height / 2, left: box.right + 12 });
    };
    const hide = () => setTip(null);
    return { onPointerEnter: show, onPointerLeave: hide, onFocus: show, onBlur: hide };
  };

  const onKeyDown = (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step && event.key !== "Home" && event.key !== "End") return;
    const items = [...navRef.current.querySelectorAll(".rail-item")];
    const at = items.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    items[event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (at + step + items.length) % items.length].focus();
  };

  const item = (id) => {
    const { icon: Icon } = VIEWS[id];
    const label = viewLabel(id, terms);
    const isLive = id === "studio" && live;
    const alert = alerts[id] ?? 0;
    const count = counts[id] ?? 0;
    const extra = isLive ? "Live call" : alert ? `${alert} need${alert === 1 ? "s" : ""} a person` : count ? `${count.toLocaleString("en-GB")} in total` : null;
    return (
      <button key={id} type="button" className="rail-item" aria-current={view === id ? "page" : undefined} aria-label={extra ? `${label}, ${extra.toLowerCase()}` : label} onClick={() => onView(id)} {...tipProps(label, extra)}>
        <Icon className="rail-icon" size={20} strokeWidth={1.75} aria-hidden="true" />
        <span className="rail-label">{label}</span>
        {isLive ? (
          <span className="rail-badge is-live" aria-hidden="true">
            Live
          </span>
        ) : alert > 0 ? (
          <span className="rail-badge is-alert" aria-hidden="true">
            {alert}
          </span>
        ) : (
          count > 0 && (
            <span className="rail-badge is-count" aria-hidden="true">
              {shortCount(count)}
            </span>
          )
        )}
      </button>
    );
  };

  const shown = NAV_GROUPS.map((g) => ({ ...g, views: g.views.filter(allowed) })).filter((g) => g.views.length);
  const groups = shown.filter((g) => !g.pinned);
  const pinned = shown.filter((g) => g.pinned);
  return (
    <div className={`app-rail${expanded ? " is-expanded" : ""}`}>
      <RailBrand branding={branding} onHome={() => onView("dashboard")} tipProps={tipProps} />
      <nav id="app-nav" className="rail-nav" aria-label="Main" ref={navRef} onKeyDown={onKeyDown}>
        <div className="rail-scroll" onScroll={() => setTip(null)}>
          {groups.map((group) => (
            <div key={group.id} className="rail-group" role="group" aria-labelledby={`rail-${group.id}`}>
              <span className="rail-heading" id={`rail-${group.id}`}>
                <span>{group.label}</span>
              </span>
              {group.views.map(item)}
            </div>
          ))}
        </div>
        {onQr && (
          <div className="rail-group is-pinned" role="group" aria-label="Visitors">
            <button type="button" className="rail-item rail-qr" aria-label="Scan to connect: show the QR code visitors scan to ask for a demo (Q)" onClick={onQr} {...tipProps("Scan to connect", "The QR code for visitors (Q)")}>
              <QrCode className="rail-icon" size={20} strokeWidth={1.75} aria-hidden="true" />
              <span className="rail-label">Scan to connect</span>
            </button>
          </div>
        )}
        {pinned.map((group) => (
          <div key={group.id} className="rail-group is-pinned" role="group" aria-label={group.label}>
            {group.views.map(item)}
          </div>
        ))}
      </nav>
      {canToggle && (
        <div className="rail-foot">
          <button type="button" className="rail-item rail-toggle" aria-label={expanded ? "Collapse the navigation" : "Expand the navigation"} aria-expanded={expanded} aria-controls="app-nav" onClick={onToggle} {...tipProps("Expand the navigation")}>
            {expanded ? <PanelLeftClose className="rail-icon" size={20} strokeWidth={1.75} aria-hidden="true" /> : <PanelLeftOpen className="rail-icon" size={20} strokeWidth={1.75} aria-hidden="true" />}
            <span className="rail-label">Collapse</span>
          </button>
        </div>
      )}
      {tip && !expanded && (
        <span className="rail-tip" style={{ top: tip.top, left: tip.left }} aria-hidden="true">
          {tip.label}
          {tip.extra && <small>{tip.extra}</small>}
        </span>
      )}
    </div>
  );
}
