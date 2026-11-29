import { ClipboardList, LayoutDashboard } from "lucide-react";
import EditionOverview from "./EditionOverview.jsx";
import EditionBoard from "./EditionBoard.jsx";

const TABS = [
  { id: "overview", label: "Executive overview", sub: "The operation at a glance, live", icon: LayoutDashboard },
  { id: "board", label: "Operations board", sub: "Queues · clocks · status · stock", icon: ClipboardList },
];

/**
 * The home page of an industry edition built on the edition kit, in QNBN's design: the executive overview (live tiles
 * from its records, Dynamics 365 and Microsoft Fabric) and the operations board. `section` is kept by the app.
 */
export default function EditionHome({ section = "overview", onSection, onNavigate, team, config, ...props }) {
  const current = TABS.some((t) => t.id === section) ? section : "overview";
  return (
    <div className={`hotel-today net-today ed-today is-${current}`}>
      <div className="ht-bar">
        <div className="seg seg-light dz-tabs" role="tablist" aria-label="Today">
          {TABS.map(({ id, label, sub, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={current === id} aria-pressed={current === id} onClick={() => onSection?.(id)}>
              <Icon size={16} aria-hidden="true" />
              <span>
                <strong>{label}</strong>
                <small>{sub}</small>
              </span>
            </button>
          ))}
        </div>
        {current === "overview" && <p className="ht-note">Live from {config.hotelName}'s records, Dynamics 365 and Microsoft Fabric · click any tile to open it</p>}
      </div>
      {current === "overview" ? <EditionOverview team={team} config={config} onNavigate={onNavigate} {...props} /> : <EditionBoard team={team} onNavigate={onNavigate} />}
    </div>
  );
}
