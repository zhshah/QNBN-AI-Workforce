import { useRef } from "react";
import { PhoneOutgoing, ScanFace } from "lucide-react";
import { isActive } from "../../call/liveReducer.js";
import Stage, { onStage } from "./Stage.jsx";
import { ActionsFeed, GuestFocus, MissionFocus, TranscriptPanel } from "./LivePanels.jsx";
import TaskFlow from "./TaskFlow.jsx";

const MODES = [
  { id: "concierge", icon: ScanFace, label: "Walk-up avatar concierge", sub: "Face-to-face in the lobby" },
  { id: "phone", icon: PhoneOutgoing, label: "AI phone calls", sub: "Guests, colleagues & partners" },
];
// QNBN's avatar is its staff's assistant in the office (server/live-studio.js).
const STAFF_MODE = { id: "concierge", icon: ScanFace, label: "Walk-up avatar assistant", sub: "Staff ask it, by voice" };

export default function Studio({ hidden, mode, onMode, live, config, team, guests, conversation, workflow, clock, sessionRef, videoContainerRef, phoneDefaults, onStartConcierge, onStartPhone, onEnd, onOpenConversation, onNew, handoff, onStartHandoff, onOpenWorkflow, onNavigate }) {
  const studioRef = useRef(null);
  const active = isActive(live);
  const shown = onStage(live, mode) ? live : null;
  const staff = config.studio?.mode === "staff";
  const modes = staff ? [STAFF_MODE, MODES[1]] : MODES;

  return (
    <div ref={studioRef} className="studio" hidden={hidden}>
      <div className="studio-bar">
        <div className="seg seg-light" role="group" aria-label="Channel">
          {modes.map(({ id, icon: Icon, label, sub }) => (
            <button key={id} type="button" aria-pressed={mode === id} disabled={active && mode !== id} onClick={() => onMode(id)}>
              <Icon size={17} aria-hidden="true" />
              <span>
                <strong>{label}</strong>
                <small>{sub}</small>
              </span>
            </button>
          ))}
        </div>
        <p className="studio-tagline">
          {staff ? (
            <>
              {team.agents.length} AI agents: <strong>{config.agentName}</strong> answers staff from the live records and plans their work with the AI Orchestrator; the others phone partners and colleagues. Every conversation is recorded and summarised.
            </>
          ) : (
            <>
              {team.agents.length} AI agents: <strong>{config.agentName}</strong> talks to guests; the others phone partners and colleagues. Every call is recorded and summarised.
            </>
          )}
        </p>
      </div>

      <Stage
        mode={mode}
        live={live}
        config={config}
        team={team}
        guests={guests}
        conversation={conversation}
        sessionRef={sessionRef}
        videoContainerRef={videoContainerRef}
        phoneDefaults={phoneDefaults}
        onStartConcierge={onStartConcierge}
        onStartPhone={onStartPhone}
        onEnd={onEnd}
        onOpenConversation={onOpenConversation}
        onNew={onNew}
        fullscreenRef={studioRef}
        clock={clock}
        handoff={handoff}
        onStartHandoff={onStartHandoff}
        onOpenWorkflow={onOpenWorkflow}
        onNavigate={onNavigate}
      />

      <aside className="rail">
        <TranscriptPanel live={shown} config={config} />
        <ActionsFeed live={shown} />
      </aside>

      <div className="lower">
        {shown?.channel === "agent" && workflow ? <MissionFocus live={shown} workflow={workflow} team={team} /> : <GuestFocus live={shown} guests={guests} config={config} />}
        <TaskFlow live={shown} config={config} conversation={shown ? conversation : null} workflow={shown?.channel === "agent" ? workflow : null} handoff={handoff} team={team} clock={clock} />
      </div>
    </div>
  );
}
