// The 3D Digital Twin: a live 3D twin of the hotel where every room, AI agent, arriving guest, chauffeur and system can be clicked for
// its live status, with the guest's journey and the work in flight underneath. It is another view of the same data.
import { useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import {
  Activity,
  Antenna,
  Banknote,
  BedDouble,
  Bot,
  Building2,
  CalendarCheck,
  Car,
  Clapperboard,
  ConciergeBell,
  Fuel,
  Gauge,
  House,
  Leaf,
  LogOut,
  Luggage,
  Minus,
  PhoneCall,
  Plane,
  PlaneLanding,
  Plus,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Sun,
  Workflow,
  Zap,
} from "lucide-react";
import Avatar, { agentLook } from "../Avatar.jsx";
import { clockText, useHotelMinutes } from "../dashboard/Dashboard.jsx";
import { businessValue } from "../command/value.js";
import { HOTEL_TWIN_DISPLAY } from "../displays/defaults.js";
import { useDisplay, useOnStart, useRemembered } from "../displays/useDisplay.js";
import { FINAL, STATUS } from "../team.js";
import Scene, { agentTone, AIRPORT, HOME, MAST, ROAD_IN, TONE } from "./Scene.jsx";
import { agentStates, arrivalsOnRoad, BUILDINGS, buildRooms, journeyOf, progressOf, relayOf, ROOM_STATUS, stationsOf, windowPlace } from "./model.js";
import { AI_CORE, fmt, LENSES, PLACES } from "./facilityModel.js";
import { WALKERS } from "./Facility3D.jsx";
import { AICard, Analyst, AssetCard, EnergyCard, EnergyPanel, FacilityCard, FacilityLists, InsightCard, PersonCard } from "./FacilityPanels.jsx";
import { FabricCard } from "./FabricPanels.jsx";

const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const fullName = (g) => `${g.title} ${g.firstName} ${g.lastName}`.trim();
const STATE_LABEL = { idle: "Ready", working: "Working", call: "On a call" };
const ARRIVAL_LABEL = { expected: "On the way", due: "Due now", overdue: "Overdue", late_hold: "Late · held", arrived: "Arrived", no_show: "No-show" };
const ROOM_ORDER = ["issue", "overdue", "departing", "late", "inhouse", "departed"];
const JOURNEY_ICONS = [CalendarCheck, PhoneCall, PlaneLanding, BedDouble, ConciergeBell, LogOut];
const RECENT_MS = 90_000;

/** Today across the whole hotel: the reservation ledger's arrivals and departures plus the featured guests'. */
function hotelDay(hotel) {
  const k = hotel.kpis;
  const l = hotel.ledger;
  return {
    arrived: k.arrived + (l?.arrivedToday ?? 0),
    arrivals: k.arrived + k.arrivalsExpected + k.noShows + (l?.arrivalsToday ?? 0),
    expected: k.arrivalsExpected + (l ? l.arrivalsToday - l.arrivedToday : 0),
    departing: k.departuresDue + (l ? l.departuresToday - l.departedToday : 0),
  };
}

function Kpi({ icon: Icon, label, value, sub }) {
  return (
    <div className="twin-kpi">
      <span className="twin-kpi-icon">
        <Icon size={20} aria-hidden="true" />
      </span>
      <span className="twin-kpi-text">
        <small>{label}</small>
        <b>{value}</b>
        <em>{sub}</em>
      </span>
    </div>
  );
}

function Stat({ label, value, of, tone = "blue" }) {
  return (
    <div className="twin-stat">
      <small>{label}</small>
      <b>
        {value}
        {of != null && <span> / {of}</span>}
      </b>
      {of != null && (
        <span className={`twin-bar tone-${tone}`}>
          <i style={{ width: `${Math.min(100, (Number(value) / Math.max(1, of)) * 100)}%` }} />
        </span>
      )}
    </div>
  );
}

function Chip({ tone = "muted", children }) {
  return <span className={`twin-chip tone-${tone}`}>{children}</span>;
}

function MissionRow({ w, team, onOpenWorkflow }) {
  const lead = team.agents.find((a) => a.key === w.lead);
  const [label, tone] = STATUS[w.status] ?? [w.status, "info"];
  return (
    <button type="button" className="twin-mission" onClick={() => onOpenWorkflow(w.id)}>
      <span className="twin-mission-top">
        <b>{w.title}</b>
        <Chip tone={tone}>{label}</Chip>
      </span>
      <span className="twin-mission-meta">
        {lead?.name} · {w.statusText}
      </span>
      <span className="twin-bar tone-gold">
        <i style={{ width: `${progressOf(w) * 100}%` }} />
      </span>
    </button>
  );
}

function HotelCard({ ctx }) {
  const { hotel, config, states, workflows, value, team, facility } = ctx;
  const tonight = hotel.tonight;
  const day = hotelDay(hotel);
  const working = Object.values(states).filter((s) => s.state !== "idle").length;
  const inFlight = workflows.filter((w) => !FINAL.has(w.status));
  const busy = team.agents.find((a) => states[a.key]?.state === "call") ?? team.agents.find((a) => states[a.key]?.state === "working");
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon">
          <Building2 size={20} aria-hidden="true" />
        </span>
        <span>
          <small>Destination hotel · West Bay, Doha</small>
          <b>{config.hotelName}</b>
        </span>
      </div>
      <div className="twin-line">
        <Chip tone="ok">Operational</Chip>
        <span>
          {day.expected} arriving · {day.departing} departing · {inFlight.length} missions live
        </span>
      </div>
      <div className="twin-stats">
        <Stat label="Rooms sold tonight" value={tonight.sold} of={tonight.rooms} />
        <Stat label="AI agents working" value={working} of={team.agents.length} tone="green" />
        <Stat label="Arrivals today" value={day.arrived} of={day.arrivals} tone="amber" />
        {facility ? (
          <Stat label="Hotel systems healthy" value={facility.summary.ok} of={facility.summary.assets} tone="green" />
        ) : (
          <div className="twin-stat">
            <small>Conversations today</small>
            <b>{value.conversations}</b>
          </div>
        )}
      </div>
      <h4>Rooms tonight</h4>
      <ul className="twin-list">
        {tonight.byType.map((t) => (
          <li key={t.roomType}>
            <BedDouble size={15} aria-hidden="true" />
            <span>{t.roomType}</span>
            <b>{t.available}</b>
            <Chip tone={t.available === 0 ? "bad" : t.available <= 2 ? "warn" : "ok"}>{t.available === 0 ? "Sold out" : t.available <= 2 ? "Last rooms" : "Available"}</Chip>
          </li>
        ))}
      </ul>
      <h4>
        AI workforce <span>{working}/{team.agents.length} working</span>
      </h4>
      {busy ? (
        <p className="twin-activity">
          <b>{busy.name}</b> {states[busy.key].task}
        </p>
      ) : (
        <p className="twin-activity">All agents are ready. The AI watch starts missions on the hotel clock.</p>
      )}
      <h4>Windows</h4>
      <div className="twin-legend">
        {Object.entries(ROOM_STATUS).map(([key, s]) => (
          <span key={key}>
            <i style={{ background: s.color }} /> {s.label}
          </span>
        ))}
      </div>
    </>
  );
}

function GuestBlock({ guest, ctx }) {
  const { onOpenGuest } = ctx;
  const b = guest.booking;
  return (
    <div className="twin-guest">
      <button type="button" className="twin-guest-name" onClick={() => onOpenGuest(guest.id)} title="Open the guest record">
        {fullName(guest)}
      </button>
      <span>
        {guest.loyalty?.tier} · {b.confirmation} · {b.checkIn} → {b.checkOut}
      </span>
      {b.requests?.length > 0 && <span>{b.requests.length} request{b.requests.length === 1 ? "" : "s"} on file</span>}
    </div>
  );
}

function RoomCard({ room, ctx }) {
  const { guests, workflows, hotel, team, onOpenWorkflow } = ctx;
  const guest = room.guestId ? guests.find((g) => g.id === room.guestId) : null;
  const status = ROOM_STATUS[room.status];
  const missions = guest ? workflows.filter((w) => w.guestId === guest.id && !FINAL.has(w.status)) : [];
  const waitlist = !guest && room.status === "vacant" ? (hotel.waitlist ?? []).filter((e) => e.roomType === room.roomType && ["waiting", "match"].includes(e.status)) : [];
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon" style={{ background: status.color }}>
          <BedDouble size={20} aria-hidden="true" />
        </span>
        <span>
          <small>
            Room · floor {room.floor}
          </small>
          <b>Room {room.number}</b>
        </span>
      </div>
      <div className="twin-line">
        <Chip tone={status.tone}>{status.label}</Chip>
        <span>{room.roomType}</span>
      </div>
      {guest ? (
        <GuestBlock guest={guest} ctx={ctx} />
      ) : (
        <p className="twin-activity">
          {room.status === "occupied" ? "Occupied tonight: a reservation in the hotel's booking ledger." : "Free tonight."}
          {waitlist.length > 0 && ` ${waitlist[0].name} is on the waitlist for this room type: the Front Office agent can offer it.`}
        </p>
      )}
      {missions.map((w) => (
        <MissionRow key={w.id} w={w} team={team} onOpenWorkflow={onOpenWorkflow} />
      ))}
    </>
  );
}

function AgentCard({ agentKey, ctx }) {
  const { team, states, workflows, conversations, onOpenWorkflow, hotel } = ctx;
  const agent = team.agents.find((a) => a.key === agentKey);
  if (!agent) return null;
  const state = states[agent.key];
  const led = workflows.filter((w) => w.lead === agent.key);
  const talks = conversations.filter((c) => c.agentKey === agent.key && c.startedAt?.slice(0, 10) === hotel.date);
  const current = state.missionId ? workflows.find((w) => w.id === state.missionId) : null;
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-face" style={{ "--tone": agentTone(agent) }}>
          <Avatar look={agentLook(agent)} talking={state.state === "call"} />
        </span>
        <span>
          <small>{stationsOf(team)[agent.key]?.place}</small>
          <b>{agent.name}</b>
        </span>
      </div>
      <div className="twin-line">
        <Chip tone={state.state === "call" ? "bad" : state.state === "working" ? "warn" : "ok"}>{STATE_LABEL[state.state]}</Chip>
        <span>{agent.title}</span>
      </div>
      <p className="twin-activity">{state.task ?? agent.summary}</p>
      <div className="twin-stats">
        <Stat label="Missions led today" value={led.length} />
        <Stat label="Completed" value={led.filter((w) => w.status === "completed").length} />
        <Stat label="Conversations today" value={talks.length} />
        <Stat label="In flight" value={led.filter((w) => !FINAL.has(w.status)).length} />
      </div>
      {current && <MissionRow w={current} team={team} onOpenWorkflow={onOpenWorkflow} />}
    </>
  );
}

function ArrivalCard({ arrival, ctx }) {
  const { guests, workflows, team, onOpenWorkflow } = ctx;
  const guest = guests.find((g) => g.id === arrival.guestId);
  const mission = arrival.mission ? workflows.find((w) => w.id === arrival.mission.id) : null;
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon">
          <Car size={20} aria-hidden="true" />
        </span>
        <span>
          <small>Arriving today · {arrival.roomType}</small>
          <b>{arrival.name}</b>
        </span>
      </div>
      <div className="twin-line">
        <Chip tone={arrival.status === "overdue" ? "bad" : arrival.status === "late_hold" ? "warn" : "info"}>{ARRIVAL_LABEL[arrival.status]}</Chip>
        <span>
          {arrival.flight ? `${arrival.flight} · ` : ""}ETA {arrival.eta ?? "—"}
          {arrival.minutesLeft > 0 ? ` · in ${arrival.minutesLeft} min` : ""}
        </span>
      </div>
      {arrival.watchAt && <p className="twin-activity">The AI watch checks on this arrival at {arrival.watchAt} if the guest is not here.</p>}
      {guest && <GuestBlock guest={guest} ctx={ctx} />}
      {mission && <MissionRow w={mission} team={team} onOpenWorkflow={onOpenWorkflow} />}
    </>
  );
}

function MastCard({ ctx }) {
  const { calls, conversations, whatsapp, sms, emails, hotel } = ctx;
  const live = calls.live.filter((c) => c.status !== "ended");
  const today = conversations.filter((c) => c.startedAt?.slice(0, 10) === hotel.date);
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon">
          <Antenna size={20} aria-hidden="true" />
        </span>
        <span>
          <small>Calls & messages</small>
          <b>Every channel, live</b>
        </span>
      </div>
      <div className="twin-line">
        <Chip tone={live.length ? "bad" : "ok"}>{live.length ? `${live.length} call${live.length === 1 ? "" : "s"} live` : "Listening"}</Chip>
        <span>{today.length} conversations today</span>
      </div>
      <div className="twin-stats">
        <Stat label="Calls and avatar sessions" value={today.filter((c) => !["whatsapp", "sms"].includes(c.channel)).length} />
        <Stat label="Emails" value={emails.length} />
        <Stat label="WhatsApp messages" value={whatsapp?.messages.length ?? 0} />
        <Stat label="SMS texts" value={sms?.messages.length ?? 0} />
      </div>
      <ul className="twin-list">
        {live.map((c) => (
          <li key={c.id}>
            <PhoneCall size={15} aria-hidden="true" />
            <span>
              {c.agentName} ↔ {c.counterpart ?? c.guestName ?? "caller"}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function AirportCard({ ctx }) {
  const { hotel } = ctx;
  const flights = (hotel.arrivals ?? []).filter((a) => a.flight);
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon" style={{ background: "#8a1538" }}>
          <Plane size={20} aria-hidden="true" />
        </span>
        <span>
          <small>Inbound flights today</small>
          <b>Hamad International (DOH)</b>
        </span>
      </div>
      <ul className="twin-list">
        {flights.map((a) => (
          <li key={a.guestId}>
            <PlaneLanding size={15} aria-hidden="true" />
            <span>
              {a.flight} · {a.name}
            </span>
            <b>{a.eta}</b>
            <Chip tone={a.status === "arrived" ? "ok" : a.status === "overdue" ? "bad" : a.status === "no_show" ? "bad" : "info"}>{ARRIVAL_LABEL[a.status]}</Chip>
          </li>
        ))}
      </ul>
    </>
  );
}

function MissionCard({ w, ctx }) {
  const { team, onOpenWorkflow } = ctx;
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon">
          <Workflow size={20} aria-hidden="true" />
        </span>
        <span>
          <small>{w.label}</small>
          <b>{w.title}</b>
        </span>
      </div>
      <MissionRow w={w} team={team} onOpenWorkflow={onOpenWorkflow} />
    </>
  );
}

function Detail({ selection, ctx, lens }) {
  const { rooms, arrivals, workflows, facility } = ctx;
  if (selection.kind === "room") {
    const room = rooms.find((r) => r.key === selection.id);
    if (room) return <RoomCard room={room} ctx={ctx} />;
  }
  if (selection.kind === "agent") return <AgentCard agentKey={selection.id} ctx={ctx} />;
  if (selection.kind === "building") return <AgentCard agentKey={BUILDINGS.find((b) => b.key === selection.id)?.agent} ctx={ctx} />;
  if (selection.kind === "arrival") {
    const arrival = arrivals.find((a) => a.guestId === selection.id);
    if (arrival) return <ArrivalCard arrival={arrival} ctx={ctx} />;
  }
  if (selection.kind === "mission") {
    const w = workflows.find((x) => x.id === selection.id);
    if (w) return <MissionCard w={w} ctx={ctx} />;
  }
  if (selection.kind === "mast") return <MastCard ctx={ctx} />;
  if (selection.kind === "airport") return <AirportCard ctx={ctx} />;
  if (selection.kind === "person") return <PersonCard contactKey={selection.id} ctx={ctx} />;
  if (facility) {
    if (selection.kind === "asset") {
      const asset = facility.assets.find((a) => a.id === selection.id);
      if (asset) return <AssetCard asset={asset} ctx={ctx} />;
    }
    if (selection.kind === "insight") {
      const insight = facility.insights.find((i) => i.id === selection.id);
      if (insight) return <InsightCard insight={insight} ctx={ctx} />;
    }
    if (selection.kind === "ai") return <AICard ctx={ctx} />;
    if (selection.kind === "fabric") return <FabricCard ctx={ctx} />;
    if (lens === "iot") return <FacilityCard ctx={ctx} />;
    if (lens === "energy") return <EnergyCard ctx={ctx} />;
  }
  return <HotelCard ctx={ctx} />;
}

/** The guest's stay as a tracked journey, with the mission working for them right now. */
function Journey({ guest, ctx }) {
  const { team, onOpenWorkflow } = ctx;
  if (!guest) return null;
  const { steps, current, missions } = journeyOf(guest, ctx);
  const active = missions.find((w) => !FINAL.has(w.status)) ?? missions[0] ?? null;
  return (
    <section className="twin-journey" aria-label="Guest journey">
      <div className="twin-journey-main">
        <header>
          <Luggage size={17} aria-hidden="true" />
          <b>Guest journey</b>
          <span>
            {fullName(guest)} · {guest.booking.confirmation}
          </span>
        </header>
        <ol>
          {steps.map((s, i) => {
            const Icon = JOURNEY_ICONS[i];
            const state = i < current ? "done" : i === current ? "now" : "next";
            return (
              <li key={s.key} className={`is-${state}`}>
                <span className="twin-step-dot">
                  <Icon size={15} aria-hidden="true" />
                </span>
                <b>{s.label}</b>
                <small>{s.detail}</small>
              </li>
            );
          })}
        </ol>
      </div>
      {active ? (
        <button type="button" className="twin-journey-side" onClick={() => onOpenWorkflow(active.id)}>
          <small>{active.id}</small>
          <b>{active.title}</b>
          <Chip tone={(STATUS[active.status] ?? [])[1] ?? "info"}>{(STATUS[active.status] ?? [active.status])[0]}</Chip>
          <span>
            {team.agents.find((a) => a.key === active.lead)?.name} · {active.statusText}
          </span>
        </button>
      ) : (
        <div className="twin-journey-side is-quiet">
          <small>No mission</small>
          <b>Nothing needs the team</b>
          <span>The AI agents act when this guest calls, texts or the AI watch sees a problem.</span>
        </div>
      )}
    </section>
  );
}

function Lists({ tab, onTab, ctx, onSelect, selection, shown }) {
  const { rooms, team, states, workflows, arrivals, guests, onOpenWorkflow } = ctx;
  const demoRooms = rooms.filter((r) => r.guestId).sort((a, b) => ROOM_ORDER.indexOf(a.status) - ROOM_ORDER.indexOf(b.status));
  const missions = workflows.filter((w) => !FINAL.has(w.status) || Date.now() - Date.parse(w.updatedAt) < 10 * 60_000);
  const working = Object.values(states).filter((s) => s.state !== "idle").length;
  const tabs = [
    ["rooms", "Rooms", demoRooms.length],
    ["agents", "Agents", `${working}/${team.agents.length}`],
    ["missions", "Missions", missions.length],
    ["arrivals", "En route", arrivals.length],
  ].filter(([id]) => shown.includes(id));
  return (
    <section className="twin-lists" aria-label="Live lists">
      <div className="twin-tabs" role="tablist">
        {tabs.map(([id, label, count]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)}>
            {label} <span>{count}</span>
          </button>
        ))}
      </div>
      <ol className="twin-rows">
        {tab === "rooms" &&
          demoRooms.map((r) => {
            const guest = guests.find((g) => g.id === r.guestId);
            return (
              <li key={r.key}>
                <button type="button" className={selection.kind === "room" && selection.id === r.key ? "is-selected" : ""} onClick={() => onSelect({ kind: "room", id: r.key })}>
                  <i style={{ background: ROOM_STATUS[r.status].color }} />
                  <b>{r.number}</b>
                  <span>{guest ? fullName(guest) : r.roomType}</span>
                  <Chip tone={ROOM_STATUS[r.status].tone}>{ROOM_STATUS[r.status].label}</Chip>
                </button>
              </li>
            );
          })}
        {tab === "agents" &&
          team.agents.map((a) => (
            <li key={a.key}>
              <button type="button" className={selection.kind === "agent" && selection.id === a.key ? "is-selected" : ""} onClick={() => onSelect({ kind: "agent", id: a.key })}>
                <i style={{ background: agentTone(a) }} />
                <b>{a.name}</b>
                <span>{states[a.key].task ?? a.title}</span>
                <Chip tone={states[a.key].state === "call" ? "bad" : states[a.key].state === "working" ? "warn" : "ok"}>{STATE_LABEL[states[a.key].state]}</Chip>
              </button>
            </li>
          ))}
        {tab === "missions" &&
          (missions.length ? (
            missions.map((w) => (
              <li key={w.id}>
                <button type="button" onClick={() => onOpenWorkflow(w.id)}>
                  <i style={{ background: TONE[team.agents.find((a) => a.key === w.lead)?.tone] }} />
                  <b>{w.id}</b>
                  <span>{w.title}</span>
                  <span className="twin-bar tone-gold">
                    <i style={{ width: `${progressOf(w) * 100}%` }} />
                  </span>
                </button>
              </li>
            ))
          ) : (
            <li className="twin-empty">No mission running. Run one from Scenarios, or let the AI watch start one.</li>
          ))}
        {tab === "arrivals" &&
          (arrivals.length ? (
            arrivals.map((a) => (
              <li key={a.guestId}>
                <button type="button" className={selection.kind === "arrival" && selection.id === a.guestId ? "is-selected" : ""} onClick={() => onSelect({ kind: "arrival", id: a.guestId })}>
                  <i style={{ background: a.status === "overdue" ? "#c0392b" : "#2f6fb8" }} />
                  <b>{a.eta ?? "—"}</b>
                  <span>
                    {a.name} {a.flight ? `· ${a.flight}` : ""}
                  </span>
                  <Chip tone={a.status === "overdue" ? "bad" : a.status === "late_hold" ? "warn" : "info"}>{ARRIVAL_LABEL[a.status]}</Chip>
                </button>
              </li>
            ))
          ) : (
            <li className="twin-empty">No guest is on the way right now: arrivals due in the next three hours appear here.</li>
          ))}
      </ol>
    </section>
  );
}

const QUALITY_KEY = "twin-quality";
const LIST_TABS = ["rooms", "agents", "missions", "arrivals"];

export default function Twin({ team, config, hotel, guests, workflows, conversations, calls, whatsapp, sms, emails, facility, onOpenWorkflow, onOpenGuest }) {
  const minutes = useHotelMinutes(hotel?.clock);
  // What an administrator has the twin show (Admin › Displays); each person's rendering is remembered from there.
  const display = useDisplay("display.twin-hotel", HOTEL_TWIN_DISPLAY);
  const lenses = LENSES.filter((l) => display.lenses.includes(l.id));
  const startLens = lenses.some((l) => l.id === display.lens) ? display.lens : (lenses[0]?.id ?? "operations");
  const panels = new Set(display.panels);
  const shows = new Set(display.scene);
  const listTabs = LIST_TABS.filter((id) => display.lists.includes(id));
  const [selection, setSelection] = useState({ kind: "hotel" });
  const [focus, setFocus] = useState(null);
  const [tab, setTab] = useState("rooms");
  const [facilityTab, setFacilityTab] = useState("predictions");
  const [lens, setLens] = useState(startLens);
  const [quality, setQuality] = useRemembered(QUALITY_KEY, { start: display.quality, code: HOTEL_TWIN_DISPLAY.quality, read: (raw) => (raw === "fast" ? "fast" : "high"), remember: display.qualitySwitch });
  const api = useRef(null);
  const rooms = useMemo(() => (hotel ? buildRooms({ guests, hotel, workflows }) : []), [guests, hotel, workflows]);
  const states = useMemo(() => agentStates(team, workflows, calls.live), [team, workflows, calls.live]);
  const arrivals = useMemo(() => arrivalsOnRoad(hotel, minutes), [hotel, minutes]);
  const value = useMemo(() => businessValue({ workflows, guests, hotel, conversations, timeZone: config.timeZone }), [workflows, guests, hotel, conversations, config.timeZone]);
  const agentKeys = useMemo(() => new Set(team.agents.map((a) => a.key)), [team]);
  const now = Date.now();
  const relays = useMemo(
    () =>
      workflows
        .filter((w) => !FINAL.has(w.status) || now - Date.parse(w.updatedAt) < RECENT_MS)
        .slice(0, 6)
        .map((w) => {
          const room = w.guestId ? rooms.find((r) => r.guestId === w.guestId) : null;
          const target = room ? windowPlace(room.floor, room.slot).position : ["airport_transfer", "late_arrival"].includes(w.type) ? [AIRPORT[0], 1, AIRPORT[2]] : null;
          return { id: w.id, chain: relayOf(w, agentKeys), target, tone: team.agents.find((a) => a.key === w.lead)?.tone };
        })
        .filter((r) => r.chain.length > 1 || r.target),
    [workflows, rooms, agentKeys, team, Math.floor(now / 15_000)],
  );
  const limos = workflows.filter((w) => w.type === "airport_transfer" && !FINAL.has(w.status));
  const recent = (list) => (list ?? []).some((m) => now - Date.parse(m.createdAt) < 20_000);
  const liveCalls = calls.live.filter((c) => c.status !== "ended");
  const commsLive = liveCalls.length > 0 || recent(whatsapp?.messages) || recent(sms?.messages) || recent(emails);
  const flights = (hotel?.arrivals ?? []).filter((a) => a.flight && ["expected", "due", "overdue", "late_hold"].includes(a.status)).length;
  // An administrator moved the lens the twin opens on: there.
  useOnStart(startLens, () => (setLens(startLens), setSelection({ kind: "hotel" })));

  if (!hotel) return <div className="twin twin-loading">Loading the 3D digital twin…</div>;

  const ctx = { hotel, config, team, guests, workflows, conversations, calls, whatsapp, sms, emails, rooms, states, arrivals, value, facility, onOpenWorkflow, onOpenGuest };
  const focusOf = (s) => {
    if (s.kind === "room") {
      const r = rooms.find((x) => x.key === s.id);
      if (!r) return null;
      const [x, y, z] = windowPlace(r.floor, r.slot).position;
      return { position: [x, Math.min(y, 5), z], zoom: 44, shift: true };
    }
    if (s.kind === "agent") {
      const at = stationsOf(team)[s.id];
      return at ? { position: [at.x, 0.8, at.z], zoom: 40, shift: true } : null;
    }
    if (s.kind === "building") {
      const b = BUILDINGS.find((x) => x.key === s.id);
      return b ? { position: [b.x, 0.8, b.z], zoom: 38, shift: true } : null;
    }
    if (s.kind === "arrival") {
      const a = arrivals.find((x) => x.guestId === s.id);
      if (!a) return null;
      const p = ROAD_IN.getPointAt(a.t);
      return { position: [p.x, 0.5, p.z], zoom: 38, shift: true };
    }
    if (s.kind === "mast") return { position: [MAST[0], 5, MAST[2]], zoom: 34, shift: true };
    if (s.kind === "airport") return { position: AIRPORT, zoom: 36, shift: true };
    if (s.kind === "asset" && PLACES[s.id]) return { position: [PLACES[s.id][0], Math.min(PLACES[s.id][1], 5), PLACES[s.id][2]], zoom: 42, shift: true };
    if (s.kind === "insight") {
      const at = PLACES[facility?.insights.find((i) => i.id === s.id)?.assetId];
      return at ? { position: [at[0], Math.min(at[1], 5), at[2]], zoom: 40, shift: true } : null;
    }
    if (s.kind === "ai") return { position: [AI_CORE[0], 7, AI_CORE[2]], zoom: 34, shift: true };
    if (s.kind === "person") {
      const w = WALKERS.find((x) => x.key === s.id);
      return w ? { position: [w.route[1][0], 0.6, w.route[1][1]], zoom: 40, shift: true } : null;
    }
    return null;
  };
  const select = (s) => {
    setSelection(s);
    const next = focusOf(s);
    if (next) setFocus(next);
  };
  const pickLens = (id) => {
    setLens(id);
    setSelection({ kind: "hotel" });
  };
  ctx.select = select;
  ctx.selection = selection;
  const selectedGuestId =
    selection.kind === "room" ? rooms.find((r) => r.key === selection.id)?.guestId : selection.kind === "arrival" ? selection.id : selection.kind === "mission" ? workflows.find((w) => w.id === selection.id)?.guestId : null;
  const spotlight =
    guests.find((g) => g.id === selectedGuestId) ??
    guests.find((g) => g.id === workflows.find((w) => !FINAL.has(w.status) && w.guestId)?.guestId) ??
    guests.find((g) => g.id === arrivals.find((a) => a.status !== "overdue")?.guestId) ??
    guests.find((g) => g.booking.status === "CheckedIn") ??
    null;
  const working = Object.values(states).filter((s) => s.state !== "idle").length;
  const inFlight = workflows.filter((w) => !FINAL.has(w.status)).length;
  const f = facility;
  const diesel = f?.assets.find((a) => a.id === "diesel");
  const view = lens !== "operations" && !f ? "operations" : lens;
  const listTab = listTabs.includes(tab) ? tab : (listTabs[0] ?? "rooms");

  return (
    <div className={`twin lens-${view}`}>
      <Canvas className="twin-canvas" orthographic shadows dpr={quality === "high" ? [1, 1.75] : [1, 1.25]} gl={{ antialias: true, powerPreference: "high-performance" }} camera={{ position: [HOME.target[0] + HOME.offset[0], HOME.target[1] + HOME.offset[1], HOME.target[2] + HOME.offset[2]], zoom: HOME.zoom, near: 0.1, far: 400 }}>
        <Scene team={team} rooms={rooms} states={states} relays={view === "operations" && shows.has("missions") ? relays : []} arrivals={arrivals} limos={limos} selection={selection} focus={focus} onSelect={select} commsLive={commsLive} flights={flights} api={api} lens={view} facility={f} workflows={workflows} quality={quality} hour={minutes / 60} show={shows} idleSpinMs={display.idleSpin * 1000} />
      </Canvas>

      {panels.has("kpis") && (
        <div className="twin-kpis">
          {view === "iot" ? (
            <>
              <Kpi icon={Activity} label="Sensors streaming" value={f.sensors.toLocaleString("en-US")} sub={`${Math.round(f.readingsPerMinute / 1000)}K readings a minute · every ${Math.round(f.tickMs / 1000)} s`} />
              <Kpi icon={ShieldCheck} label="Systems healthy" value={`${f.summary.ok} / ${f.summary.assets}`} sub={`${f.summary.alert} act now · ${f.summary.watch} watch · ${f.summary.opportunity ?? 0} opportunities`} />
              <Kpi icon={Sparkles} label="At stake in AI warnings" value={qar(f.summary.atStakeQar)} sub={`${f.summary.open} open predictions${f.summary.capturedQar > 0 ? ` · ${qar(f.summary.capturedQar)} in warnings fixed` : ""}`} />
              <Kpi icon={Fuel} label="Diesel autonomy" value={`${diesel?.autonomyH ?? "—"} h`} sub={`Policy 24 h · tank ${Math.round((diesel?.fill ?? 0) * 100)}%${diesel?.refuelling ? " · refuelling" : ""}`} />
            </>
          ) : view === "energy" ? (
            <>
              <Kpi icon={Zap} label="Hotel load now" value={`${fmt(f.energy.loadKw)} kW`} sub={`Cooling plant ${fmt(f.energy.chillerKw)} kW · ${f.weather.outdoorC}°C outside`} />
              <Kpi icon={Sun} label="Solar now" value={`${fmt(f.energy.solarKw)} kW`} sub={`${f.energy.loadKw ? Math.round((f.energy.solarKw / f.energy.loadKw) * 1000) / 10 : 0}% of the load · ${fmt(f.energy.solarTodayKwh)} kWh today`} />
              <Kpi icon={Banknote} label="Energy cost today" value={qar(f.energy.costTodayQar)} sub={`${fmt(f.energy.todayKwh)} kWh so far today`} />
              <Kpi icon={Leaf} label="CO₂ avoided today" value={`${fmt(f.energy.co2AvoidedKg)} kg`} sub={`Grid emissions today ${fmt(f.energy.co2TodayKg)} kg`} />
            </>
          ) : (
            <>
              <Kpi icon={BedDouble} label="Rooms sold tonight" value={`${hotel.tonight.occupancy}%`} sub={`${hotel.tonight.sold} of ${hotel.tonight.rooms} rooms`} />
              <Kpi icon={PlaneLanding} label="Arrivals today" value={`${hotelDay(hotel).arrived} / ${hotelDay(hotel).arrivals}`} sub={`${hotel.kpis.late} late · ${hotel.kpis.noShows} no-show`} />
              <Kpi icon={Bot} label="AI agents at work" value={`${working} / ${team.agents.length}`} sub={`${liveCalls.length} call${liveCalls.length === 1 ? "" : "s"} live · ${inFlight} mission${inFlight === 1 ? "" : "s"}`} />
              {f ? (
                <Kpi icon={Activity} label="IoT sensors live" value={f.sensors.toLocaleString("en-US")} sub={`${f.summary.ok} of ${f.summary.assets} systems healthy · AI watching`} />
              ) : (
                <Kpi icon={Workflow} label="Conversations today" value={value.conversations} sub={`${value.missionsCompleted} missions completed`} />
              )}
            </>
          )}
        </div>
      )}

      {(lenses.length > 1 || display.qualitySwitch) && (
        <div className="twin-lens" role="tablist" aria-label="View">
          {lenses.length > 1 &&
            lenses.map((l) => (
              <button key={l.id} type="button" role="tab" aria-selected={view === l.id} disabled={l.id !== "operations" && !f} title={l.hint} onClick={() => pickLens(l.id)}>
                {l.id === "operations" ? <Building2 size={14} aria-hidden="true" /> : l.id === "iot" ? <Activity size={14} aria-hidden="true" /> : <Zap size={14} aria-hidden="true" />} {l.label}
                {l.id === "iot" && f?.summary.alert > 0 && <i className="twin-lens-dot" aria-hidden="true" />}
              </button>
            ))}
          {display.qualitySwitch && (
            <button type="button" className={`twin-quality${quality === "high" ? " is-on" : ""}`} aria-pressed={quality === "high"} title={quality === "high" ? "Cinematic rendering: glow, soft shadows, reflections. Click for the faster mode." : "Fast rendering. Click for cinematic rendering."} onClick={() => setQuality(quality === "high" ? "fast" : "high")}>
              <Clapperboard size={14} aria-hidden="true" /> {quality === "high" ? "Cinematic" : "Fast"}
            </button>
          )}
        </div>
      )}

      {panels.has("clock") && (
        <div className="twin-clock">
          <span className={liveCalls.length ? "is-live" : ""}>
            <i /> {liveCalls.length ? "Live" : "Watching"} {clockText(minutes)}
          </span>
          <span>
            <Gauge size={13} aria-hidden="true" /> {hotel.clock.mode === "live" ? "Doha time" : "Demo clock"}
          </span>
        </div>
      )}

      {panels.has("tools") && (
        <div className="twin-tools" role="toolbar" aria-label="View">
          <button type="button" onClick={() => api.current?.zoom(1.25)} title="Zoom in" aria-label="Zoom in">
            <Plus size={17} />
          </button>
          <button type="button" onClick={() => api.current?.zoom(0.8)} title="Zoom out" aria-label="Zoom out">
            <Minus size={17} />
          </button>
          <button type="button" onClick={() => api.current?.rotate(Math.PI / 4)} title="Rotate left" aria-label="Rotate left">
            <RotateCcw size={16} />
          </button>
          <button type="button" onClick={() => api.current?.rotate(-Math.PI / 4)} title="Rotate right" aria-label="Rotate right">
            <RotateCw size={16} />
          </button>
          <button
            type="button"
            onClick={() => {
              setSelection({ kind: "hotel" });
              api.current?.home();
            }}
            title="Whole hotel"
            aria-label="Whole hotel"
          >
            <House size={16} />
          </button>
        </div>
      )}

      {panels.has("card") && (
        <aside className="twin-card" aria-label="Selected">
          <Detail selection={selection} ctx={ctx} lens={view} />
        </aside>
      )}

      {panels.has("journey") && (view === "iot" ? <Analyst ctx={ctx} /> : view === "energy" ? <EnergyPanel ctx={ctx} /> : <Journey guest={spotlight} ctx={ctx} />)}
      {panels.has("lists") && (view === "operations" ? listTabs.length > 0 && <Lists tab={listTab} onTab={setTab} ctx={ctx} onSelect={select} selection={selection} shown={listTabs} /> : <FacilityLists tab={facilityTab} onTab={setFacilityTab} ctx={ctx} />)}

      {panels.has("hint") && (
        <span className="twin-hint">
          <Sparkles size={13} aria-hidden="true" /> {view === "iot" ? "Click any asset, beacon or person · the AI drone flies to what you select" : view === "energy" ? "Windows show cooling per room · particles show where the power comes from" : "Click any room, agent, car or building · drag to rotate · scroll to zoom"}
        </span>
      )}
    </div>
  );
}
