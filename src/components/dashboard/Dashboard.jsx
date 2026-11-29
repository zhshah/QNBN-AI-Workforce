import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  AlarmClock,
  ArrowRight,
  BadgePercent,
  BedDouble,
  Bot,
  CircleCheck,
  Clock3,
  DoorOpen,
  FastForward,
  GitBranch,
  Hourglass,
  LayoutDashboard,
  LoaderCircle,
  LogIn,
  PhoneCall,
  PlaneLanding,
  RotateCcw,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { api } from "../../api.js";
import { useBranding } from "../../branding.jsx";
import { money, plural, shortDate } from "../../format.js";
import { agentOf, TYPE_ICON } from "../team.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import ExecutiveOverview from "./ExecutiveOverview.jsx";
import { boardLayout, panelColumns, visibleHome } from "./homeLayout.js";
import { clockText, useHotelMinutes } from "./hotelClock.js";

export { clockText, useHotelMinutes };

const qar = (amount) => money(amount, "QAR");

/** Remembers the last value and reports the change for a few seconds, so KPI moves are visible to an audience. */
function useDelta(value) {
  const last = useRef(value);
  const [delta, setDelta] = useState(null);
  useEffect(() => {
    if (value === last.current) return;
    const change = value - last.current;
    last.current = value;
    if (!Number.isFinite(change) || change === 0) return;
    setDelta(change);
    const timer = setTimeout(() => setDelta(null), 6000);
    return () => clearTimeout(timer);
  }, [value]);
  return delta;
}

// "No-show charge · Mr X" rows counted by kind: "2 no-show charges · 1 late check-out".
function revenueSources(rows) {
  const counts = new Map();
  for (const row of rows) {
    const kind = row.label.split(" · ")[0].toLowerCase();
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts].map(([kind, count]) => plural(count, kind)).join(" · ");
}

function Kpi({ icon: Icon, label, value, format = (v) => v, sub, tone = "blue", goodWhen = "up" }) {
  const delta = useDelta(value);
  const good = delta != null && (goodWhen === "up" ? delta > 0 : delta < 0);
  return (
    <div className={`kpi tone-${tone}${delta != null ? " kpi-moved" : ""}`}>
      <span className="kpi-icon">
        <Icon size={18} aria-hidden="true" />
      </span>
      <div className="kpi-body">
        <span className="kpi-label">{label}</span>
        <strong className="kpi-value">
          {format(value)}
          {delta != null && (
            <em className={`kpi-delta ${good ? "delta-good" : "delta-bad"}`}>
              {delta > 0 ? "+" : "−"}
              {format(Math.abs(delta))}
            </em>
          )}
        </strong>
        <span className="kpi-sub" title={sub}>
          {sub}
        </span>
      </div>
    </div>
  );
}

const ARRIVAL_STATUS = {
  expected: ["Expected", "info"],
  due: ["Running late", "warn"],
  overdue: ["Overdue", "bad"],
  late_hold: ["Late arrival · room held", "warn"],
  arrived: ["Checked in", "ok"],
  no_show: ["No-show · room released", "bad"],
};

const DEPARTURE_STATUS = {
  due: ["Check-out 12:00", "info"],
  check_out_time: ["Check-out time", "warn"],
  overdue: ["Room not vacated", "bad"],
  late_checkout: ["Late check-out", "warn"],
  departed: ["Checked out", "ok"],
};

const lateBy = (minutes) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}` : `${minutes} min`);

function Board({ hotel, team, onOpenWorkflow, onStart }) {
  const reem = agentOf(team, "frontoffice");
  const yousef = agentOf(team, "operations");
  const ledger = hotel.ledger;
  return (
    <section className="panel board" aria-label="Arrivals and departures today">
      <header className="panel-head">
        <PlaneLanding size={16} aria-hidden="true" /> Arrivals & departures today
        <span className="panel-sub" title="The featured guests below; the whole hotel's arrivals and departures come from the reservation ledger">
          {shortDate(hotel.date)}
          {ledger ? ` · featured guests · whole hotel ${ledger.arrivalsToday + hotel.arrivals.length} arrivals, ${ledger.departuresToday + hotel.departures.length} departures` : ""}
        </span>
      </header>
      <ol className="board-rows">
        {hotel.departures.map((d) => {
          const [label, tone] = DEPARTURE_STATUS[d.status] ?? [d.status, "muted"];
          return (
            <li key={`d-${d.guestId}`} className={`board-row row-${tone}`}>
              <span className="board-time">
                <DoorOpen size={14} aria-hidden="true" /> 12:00
              </span>
              <span className="board-main">
                <strong>{d.name}</strong>
                <small>
                  Departing · room {d.roomNumber} · {d.roomType} · <span className={`tier tier-${d.tier.toLowerCase()}`}>{d.tier}</span>
                </small>
              </span>
              <span className="board-state">
                <span className={`chip chip-${tone}`}>{d.status === "late_checkout" ? `Late check-out ${d.until}` : label}</span>
                <BoardMission mission={d.mission} fallback={["due", "check_out_time"].includes(d.status) ? `${yousef?.name} checks at ${d.watchAt}` : null} onOpen={onOpenWorkflow} />
                {!d.mission && ["check_out_time", "overdue"].includes(d.status) && (
                  <button type="button" className="btn-small" onClick={() => onStart({ type: "late_checkout", guestId: d.guestId })}>
                    <PhoneCall size={13} aria-hidden="true" /> Check now
                  </button>
                )}
              </span>
            </li>
          );
        })}
        {hotel.arrivals.map((a) => {
          const [label, tone] = ARRIVAL_STATUS[a.status] ?? [a.status, "muted"];
          return (
            <li key={`a-${a.guestId}`} className={`board-row row-${tone}`}>
              <span className="board-time">
                <LogIn size={14} aria-hidden="true" /> {a.eta ?? "—"}
              </span>
              <span className="board-main">
                <strong>{a.name}</strong>
                <small>
                  {a.roomType} · {plural(a.nights, "night")}
                  {a.flight ? ` · ${a.flight}` : ""} · <span className={`tier tier-${a.tier.toLowerCase()}`}>{a.tier}</span>
                </small>
              </span>
              <span className="board-state">
                <span className={`chip chip-${tone}`}>
                  {label}
                  {a.minutesLate ? ` · ${lateBy(a.minutesLate)}` : ""}
                </span>
                <BoardMission mission={a.mission} fallback={["expected", "due"].includes(a.status) && a.eta ? `${reem?.name} calls at ${a.watchAt}` : null} onOpen={onOpenWorkflow} />
                {!a.mission && ["due", "overdue"].includes(a.status) && (
                  <button type="button" className="btn-small" onClick={() => onStart({ type: "late_arrival", guestId: a.guestId })}>
                    <PhoneCall size={13} aria-hidden="true" /> Call now
                  </button>
                )}
              </span>
            </li>
          );
        })}
        {hotel.arrivals.length + hotel.departures.length === 0 && <li className="panel-empty">No arrivals or departures today.</li>}
      </ol>
    </section>
  );
}

function BoardMission({ mission, fallback, onOpen }) {
  if (mission) {
    return (
      <button type="button" className="board-mission" onClick={() => onOpen(mission.id)} title={mission.statusText}>
        {mission.status === "completed" ? <CircleCheck size={13} aria-hidden="true" /> : <LoaderCircle size={13} className="spin" aria-hidden="true" />}
        <span>{mission.statusText}</span>
      </button>
    );
  }
  return fallback ? (
    <span className="board-watch" title={fallback}>
      <Bot size={13} aria-hidden="true" /> <span>{fallback}</span>
    </span>
  ) : null;
}

function Inventory({ hotel }) {
  const { tonight, forecast } = hotel;
  return (
    <section className="panel inventory" aria-label="Rooms tonight" style={{ "--types": tonight.byType.length }}>
      <header className="panel-head">
        <BedDouble size={16} aria-hidden="true" /> Rooms tonight
        <span className="panel-sub">
          {tonight.sold} of {tonight.rooms} sold
        </span>
      </header>
      <ul className="inv-rows">
        {tonight.byType.map((t) => (
          <InventoryRow key={t.roomType} type={t} />
        ))}
      </ul>
      <div className="forecast-head">Occupancy · next 7 nights</div>
      <div className="forecast" aria-label="Occupancy, next 7 nights">
        {forecast.map((n, i) => (
          <div key={n.night} className={`fc-bar${i === 0 ? " is-tonight" : ""}`} title={`${shortDate(n.night)}: ${n.sold}/${n.rooms} (${n.occupancy}%)`}>
            <span className="fc-pct">{Math.round(n.occupancy)}%</span>
            <span className="fc-col">
              {/* Scaled from 50% so a released room-night is visible. */}
              <span className="fc-fill" style={{ height: `${Math.max(4, (n.occupancy - 50) * 2)}%` }} />
            </span>
            <span className="fc-day">{i === 0 ? "Tonight" : shortDate(n.night).split(" ")[0]}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function InventoryRow({ type }) {
  const delta = useDelta(type.available);
  const pct = (type.sold / type.rooms) * 100;
  return (
    <li className={`inv-row${delta != null ? " inv-moved" : ""}`}>
      <span className="inv-name">{type.roomType}</span>
      <span className="inv-track">
        <span className="inv-fill" style={{ width: `${pct}%` }} />
      </span>
      <span className={`inv-free${type.available === 0 ? " is-soldout" : ""}`}>
        {type.available === 0 ? "Sold out" : `${type.available} free`}
        {delta != null && <em className={delta > 0 ? "delta-good" : "delta-bad"}>{delta > 0 ? `+${delta}` : delta}</em>}
      </span>
    </li>
  );
}

const WAITLIST_STATUS = { waiting: ["Waiting · sold out", "muted"], match: ["Room free: offer now", "ok"], offering: ["Offering", "live"], booked: ["Booked", "ok"], declined: ["Declined", "muted"] };

const signedPct = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;

/** Tonight's rate per room type (the best available rate, or the change an agent made), the changes and the approvals they wait for. */
function Rates({ hotel, onOpenWorkflow }) {
  const r = hotel.rates;
  if (!r) return null;
  return (
    <section className="panel rates" aria-label="Rates tonight">
      <header className="panel-head">
        <BadgePercent size={16} aria-hidden="true" /> Rates tonight
        <span className="panel-sub" title={`Best available rate: the rack rate, ${r.policy.demand}. The floor is ${Math.round(r.policy.floorShare * 100)}% of the rack rate.`}>
          {r.changedToday ? plural(r.changedToday, "change") + " today" : "best available rate"}
        </span>
      </header>
      <ul className="rate-rows">
        {r.types.map((t) => (
          <RateRow key={t.roomType} type={t} />
        ))}
      </ul>
      {r.pending.map((p) => (
        <button key={p.missionId} type="button" className="rate-pending" onClick={() => onOpenWorkflow(p.missionId)} title={`${p.requester ?? "Someone"} asked ${p.agentName} in Microsoft Teams`}>
          <Hourglass size={13} aria-hidden="true" />
          <span>
            <strong>
              {p.kind === "booking" ? `${p.guestName} · ${p.ref}` : `${p.roomType} · ${p.nightsText}`}: {qar(p.current)} → {qar(p.rate)} ({signedPct(p.changePct)})
            </strong>
            <small>
              Waiting for {p.approver ?? "an approver"} · {p.agentName} asked at {p.clock}
            </small>
          </span>
        </button>
      ))}
      {r.changes.length > 0 && (
        <div className="rate-changes">
          <span className="triggers-head">Rate changes</span>
          {r.changes.slice(0, 4).map((c) => (
            <button key={c.id} type="button" className="rate-change" onClick={() => c.missionId && onOpenWorkflow(c.missionId)} disabled={!c.missionId}>
              <span className="rate-change-time">{c.clock}</span>
              <span className="rate-change-text">
                <strong>
                  {c.kind === "booking" ? `${c.guestName} · ${c.ref}` : `${c.roomType} · ${c.nightsText}`} · {qar(c.rate)}
                </strong>
                <small>
                  {c.kind === "booking" ? `was ${qar(c.before.booking)}` : `was ${qar(Object.values(c.before)[0])}`} · {c.agentName}
                  {c.requestedBy?.name ? ` for ${c.requestedBy.name}` : ""} · {c.approvedBy ? `approved by ${c.approvedBy.name}${c.approvedBy.via === "teams" ? " in Teams" : ""}` : "within its own limit"}
                </small>
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function RateRow({ type: t }) {
  const delta = useDelta(t.rate);
  const uplift = Math.round(((t.bar - t.base) / t.base) * 100);
  const why = `Rack rate ${qar(t.base)}${t.demandPct ? ` · +${t.demandPct}% demand` : ""}${t.weekend ? " · +8% weekend" : ""} · floor ${qar(t.floor)}`;
  return (
    <li className={`rate-row${t.changed ? " is-changed" : ""}${delta != null ? " inv-moved" : ""}`} title={t.changed ? `Changed by ${t.changed.agentName}${t.changed.approvedBy ? `, approved by ${t.changed.approvedBy}` : ""} · ${why}` : why}>
      <span className="rate-name">
        <strong>{t.roomType}</strong>
        <small>
          {t.occupancy}% sold · {t.unsold} left
        </small>
      </span>
      <span className="rate-value">
        <span>
          {t.waiting > 0 && <Hourglass size={12} className="rate-flag" aria-label="A change waits for the designated approver" />}
          {qar(t.rate)}
        </span>
        <small>{t.changed ? `was ${qar(t.changed.before)}` : uplift > 0 ? `rack +${uplift}%` : "rack rate"}</small>
      </span>
    </li>
  );
}

function Waitlist({ hotel, team, onStart, onOpenWorkflow }) {
  const reem = agentOf(team, "frontoffice");
  return (
    <section className="panel waitlist" aria-label="Waitlist">
      <header className="panel-head">
        <Users size={16} aria-hidden="true" /> Waitlist
        <span className="panel-sub">{hotel.waitlist.length}</span>
      </header>
      <ul className="wl-rows">
        {hotel.waitlist.map((e) => {
          const [label, tone] = WAITLIST_STATUS[e.status] ?? [e.status, "muted"];
          return (
            <li key={e.id} className={`wl-row${e.status === "match" ? " is-match" : ""}`}>
              <div className="wl-main">
                <strong>{e.name}</strong>
                <small>
                  {e.roomType} · tonight · {plural(e.nights, "night")} · up to {qar(e.maxRate)}
                </small>
              </div>
              <span className={`chip chip-${tone}`}>{label}</span>
              {e.status === "match" && (
                <button type="button" className="btn-primary wl-offer" onClick={() => onStart({ type: "waitlist_offer", entryId: e.id })}>
                  <PhoneCall size={14} aria-hidden="true" /> {reem?.name} offers the room
                </button>
              )}
              {e.mission && (
                <button type="button" className="board-mission" onClick={() => onOpenWorkflow(e.mission.id)} title={e.mission.statusText}>
                  {e.mission.status === "completed" ? <CircleCheck size={13} aria-hidden="true" /> : <LoaderCircle size={13} className="spin" aria-hidden="true" />} <span>{e.mission.statusText}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ClockCard({ hotel, team, minutes, onClock, onOpenWorkflow }) {
  const { clock, scenarios, watch } = hotel;
  const [busy, setBusy] = useState(false);
  const change = (body) => async () => {
    setBusy(true);
    try {
      await onClock(body);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel clock-card" aria-label="Hotel clock and AI watch">
      <header className="panel-head">
        <Clock3 size={16} aria-hidden="true" /> Hotel clock
        <span className="panel-sub">{clock.mode === "demo" ? "demo time" : "live Doha time"}</span>
      </header>
      <div className="clock-face">
        <span className="clock-time">
          {clockText(minutes).slice(0, 2)}
          <i>:</i>
          {clockText(minutes).slice(3)}
        </span>
        <div className="clock-buttons">
          <button type="button" className="btn-secondary" disabled={busy} onClick={change({ action: "advance", minutes: 15 })}>
            +15 min
          </button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={change({ action: "advance", minutes: 60 })}>
            +1 h
          </button>
        </div>
      </div>
      <label className="watch-toggle">
        <input type="checkbox" checked={clock.autopilot && !clock.watchHeld} disabled={clock.watchHeld} onChange={(e) => onClock({ action: "autopilot", enabled: e.target.checked })} />
        <span>
          <strong>{clock.watchHeld ? "AI watch held · showcase day" : `AI watch ${clock.autopilot ? "on" : "off"}`}</strong>
          <small>
            {clock.watchHeld
              ? "The autopilot runs the day: the AI watch starts nothing, and no call the system starts by itself rings a real phone."
              : `Agents act on their own: ${agentOf(team, "frontoffice")?.name} calls guests ${hotel.rules.arrivalGraceMinutes / 60} h after their arrival time; ${agentOf(team, "operations")?.name} flags rooms still occupied ${hotel.rules.checkoutGraceMinutes} min after check-out; timed Designer scenarios start at their time.`}
          </small>
        </span>
      </label>
      <div className="triggers">
        <span className="triggers-head">Next AI triggers</span>
        {scenarios.length === 0 && <span className="triggers-empty">No more triggers today.</span>}
        {scenarios.map((s) => {
          const Icon = { late_arrival: AlarmClock, late_checkout: DoorOpen, designed: GitBranch }[s.kind] ?? AlarmClock;
          return (
            <div key={`${s.kind}-${s.label}-${s.guest}`} className="trigger">
              <span className="trigger-time">{s.at}</span>
              <span className="trigger-text">
                <Icon size={13} aria-hidden="true" /> {s.label}
                {s.guest ? ` · ${s.guest}` : ""}
                <small>{s.agent} acts</small>
              </span>
              <button type="button" className="btn-small" disabled={busy} onClick={change({ action: "set", time: clockText(s.minutes) })} title={`Jump the hotel clock to ${clockText(s.minutes)}`}>
                <FastForward size={13} aria-hidden="true" /> Jump
              </button>
            </div>
          );
        })}
      </div>
      {watch.length > 0 && (
        <div className="watch-log">
          <span className="triggers-head">Started by the AI watch</span>
          {watch.map((w) => {
            const Icon = TYPE_ICON[w.type] ?? Bot;
            const lead = agentOf(team, w.lead);
            return (
              <button key={w.id} type="button" className={`watch-item tone-${lead?.tone ?? "slate"}`} onClick={() => onOpenWorkflow(w.id)}>
                <span className="watch-icon">
                  <Icon size={13} aria-hidden="true" />
                </span>
                <span className="watch-text">
                  <strong>
                    {w.clock} · {lead?.name}
                  </strong>
                  <small>{w.statusText}</small>
                </span>
                <ArrowRight size={13} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
      <div className="clock-foot">
        <button type="button" className="link-button" disabled={busy} onClick={change({ action: "reset" })}>
          <RotateCcw size={12} aria-hidden="true" /> Back to 12:10
        </button>
        <button type="button" className="link-button" disabled={busy || clock.mode === "live"} onClick={change({ action: "live" })}>
          Use live time
        </button>
      </div>
    </section>
  );
}

/** The AI agents, on one row: each with its department while they all fit, names only when the departments would wrap the strip (the department then shows in the tooltip). */
function TeamStrip({ agents }) {
  const ref = useRef(null);
  const [compact, setCompact] = useState(false);
  const roster = agents.map((a) => `${a.name}·${a.department}`).join("|");
  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip) return undefined;
    const fit = () => {
      // The row's width with every department shown, measured before the browser paints; the strip is then put back.
      const wasCompact = strip.classList.contains("is-compact");
      strip.classList.remove("is-compact");
      const chips = [...strip.children];
      const gap = parseFloat(getComputedStyle(strip).columnGap) || 0;
      const needed = chips.reduce((sum, chip) => sum + chip.getBoundingClientRect().width, 0) + gap * Math.max(0, chips.length - 1);
      if (wasCompact) strip.classList.add("is-compact");
      setCompact(needed > strip.clientWidth + 0.5);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(strip);
    let live = true;
    document.fonts?.ready.then(() => live && fit());
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [roster]);
  return (
    <div ref={ref} className={`team-strip${compact ? " is-compact" : ""}`} aria-label="AI agent team">
      {agents.map((a) => (
        <span key={a.key} className={`team-chip tone-${a.tone}`} title={compact ? [a.department, a.summary].filter(Boolean).join(" · ") : a.summary}>
          <Avatar look={agentLook(a)} /> {a.name}
          <small>{a.department}</small>
        </span>
      ))}
    </div>
  );
}

/** The front office board: the sections chosen in Admin → Home page (arrivals and departures, rooms tonight, the waitlist, the hotel clock and the AI watch). */
function FrontOfficeBoard({ hotel, team, config, sections, onOpenWorkflow }) {
  const minutes = useHotelMinutes(hotel?.clock);
  const [error, setError] = useState(null);
  if (!hotel) return <section className="panel empty-state">Loading the hotel dashboard…</section>;
  const { tonight, kpis } = hotel;
  // Starting a mission is enough: its first call is dialled by the auto-call prompt as soon as it is ready.
  const run = (fn) => async (body) => {
    setError(null);
    try {
      await fn(body);
    } catch (err) {
      setError(err.message);
    }
  };
  const { side, rows } = boardLayout(sections);
  const part = {
    kpis: () => (
      <div key="kpis" className="kpis">
        <Kpi icon={TrendingUp} label="Occupancy tonight" value={tonight.occupancy} format={(v) => `${Math.round(v * 10) / 10}%`} sub={`${tonight.sold} of ${tonight.rooms} rooms sold`} tone="blue" goodWhen="up" />
        <Kpi icon={BedDouble} label="Rooms free tonight" value={tonight.available} sub={tonight.byType.filter((t) => t.available === 0).length ? `${tonight.byType.filter((t) => t.available === 0).length} room types sold out` : "All room types on sale"} tone="green" />
        <Kpi icon={LogIn} label="Arrivals today" value={kpis.arrivalsExpected} sub={`${kpis.arrived} checked in · ${kpis.late} late`} tone="teal" />
        <Kpi icon={AlarmClock} label="No-shows" value={kpis.noShows} sub={`${plural(kpis.roomNightsReleased, "room-night")} released`} tone="orange" />
        <Kpi icon={Wallet} label="Revenue protected by AI" value={kpis.revenueProtected} format={qar} sub={kpis.revenue.length ? revenueSources(kpis.revenue) : "No-shows, resales, late check-outs"} tone="violet" />
      </div>
    ),
    team: () => <TeamStrip key="team" agents={team.agents} />,
    arrivals: () => <Board key="arrivals" hotel={hotel} team={team} onOpenWorkflow={onOpenWorkflow} onStart={run(api.startMission)} />,
    rooms: () => <Inventory key="rooms" hotel={hotel} />,
    waitlist: () => <Waitlist key="waitlist" hotel={hotel} team={team} onStart={run(api.startMission)} onOpenWorkflow={onOpenWorkflow} />,
    rates: () => <Rates key="rates" hotel={hotel} onOpenWorkflow={onOpenWorkflow} />,
    clock: () => <ClockCard key="clock" hotel={hotel} team={team} minutes={minutes} onClock={(body) => api.clock(body).catch((err) => setError(err.message))} onOpenWorkflow={onOpenWorkflow} />,
  };

  return (
    <div className={`dashboard${side ? " has-side" : ""}`}>
      <div className="db-main">
        {rows.map((row) =>
          row.kind === "band" ? (
            part[row.items[0].id]()
          ) : (
            <div key={`row-${row.columns[0][0].id}`} className="db-row" style={{ "--cols": panelColumns(row) }}>
              {row.columns.map((column) =>
                column.length > 1 ? (
                  <div key={column.map((s) => s.id).join("+")} className="db-stack">
                    {column.map((s) => part[s.id]())}
                  </div>
                ) : (
                  part[column[0].id]()
                ),
              )}
            </div>
          ),
        )}
      </div>
      {side && part.clock()}
      <p className="dash-foot">
        {error ? (
          <span className="form-error">{error}</span>
        ) : (
          `${config.hotelName} · ${tonight.rooms} rooms · occupancy and availability come from the reservation ledger and the featured guests' bookings, and update the moment an agent books, releases or re-assigns a room.`
        )}
      </p>
    </div>
  );
}

export const DASHBOARD_TABS = [
  { id: "overview", label: "Executive overview", sub: "The enterprise at a glance", icon: LayoutDashboard },
  { id: "board", label: "Front office board", sub: "Arrivals · departures · AI watch", icon: PlaneLanding },
];

/**
 * Hotel today: the executive overview (default) and the front office board, each with the sections chosen in Admin →
 * Home page (a page with none leaves the tabs). `section` is kept by the app, so a call that switches to the studio
 * brings the presenter back to the same page.
 */
export default function Dashboard({ section = "overview", onSection, onNavigate, ...props }) {
  const { homePage } = useBranding();
  const shown = visibleHome(homePage);
  const tabs = DASHBOARD_TABS.filter((t) => shown[t.id].length);
  const current = tabs.some((t) => t.id === section) ? section : tabs[0].id;
  return (
    <div className={`hotel-today is-${current}`}>
      <div className="ht-bar">
        <div className="seg seg-light dz-tabs" role="tablist" aria-label="Hotel today">
          {tabs.map(({ id, label, sub, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={current === id} aria-pressed={current === id} onClick={() => onSection?.(id)}>
              <Icon size={16} aria-hidden="true" />
              <span>
                <strong>{label}</strong>
                <small>{sub}</small>
              </span>
            </button>
          ))}
        </div>
        {current === "overview" && (
          <p className="ht-note">
            Live from the hotel's systems, Dynamics 365 and Microsoft Fabric · click any tile to open it
          </p>
        )}
      </div>
      {current === "overview" ? <ExecutiveOverview {...props} sections={shown.overview} onNavigate={onNavigate} /> : <FrontOfficeBoard {...props} sections={shown.board} />}
    </div>
  );
}
