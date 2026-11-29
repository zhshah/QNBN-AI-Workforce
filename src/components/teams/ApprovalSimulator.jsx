import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BatteryFull, ChevronLeft, Circle, CircleCheck, CircleDashed, CircleMinus, CircleX, ExternalLink, Eye, Hourglass, LoaderCircle, MousePointerClick, Send, ShieldCheck, Signal, ThumbsDown, ThumbsUp, Wifi } from "lucide-react";
import { api } from "../../api.js";
import AdaptiveCard from "./AdaptiveCard.jsx";
import TeamsMark from "./TeamsMark.jsx";
import { agentLine } from "../agentIdentity.js";

/**
 * Platform › Microsoft Teams › Approval simulator: the whole human-in-the-loop on one screen for a demo. An AI agent is
 * asked for a rate change above its own limit (the real mission, policy check and designated approver), the card arrives
 * in the approver's Teams (drawn here as a phone; the real card goes to Teams too), Approve or Reject is pressed as that
 * person (the same decision as the card's button in Teams), and the mission's steps show what the agent does next.
 */

// [icon, tone, spins]: the same states as a mission's steps in the Operations drawer.
const STEP = {
  done: [CircleCheck, "ok"],
  running: [LoaderCircle, "info", true],
  working: [LoaderCircle, "info", true],
  claimed: [LoaderCircle, "info", true],
  waiting: [Hourglass, "warn"],
  held: [Hourglass, "warn"],
  preview: [Eye, "info"],
  skipped: [CircleMinus, "muted"],
  failed: [CircleX, "bad"],
  pending: [CircleDashed, "muted"],
};
const MISSION = {
  awaiting_approval: ["Waiting for approval", "warn"],
  working: ["Working", "info"],
  running: ["Working", "info"],
  completed: ["Completed", "ok"],
  rejected: ["Rejected", "bad"],
  needs_attention: ["Needs attention", "bad"],
  cancelled: ["Cancelled", "muted"],
};
const STATUS = { pending: ["Waiting", "warn"], approved: ["Approved", "ok"], rejected: ["Rejected", "bad"], expired: ["Closed", "muted"], cancelled: ["Cancelled", "muted"] };
const FINAL = new Set(["completed", "rejected", "cancelled", "needs_attention", "failed"]);
const n = (value) => Number(value ?? 0).toLocaleString("en-US");
const clockNow = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
/**
 * A rate a little beyond the agent's own limit, so the policy sends it to the approver; near the room type's ceiling, a
 * cut beyond the limit instead (it needs the approver too).
 */
const suggest = (room, agent) => {
  if (!room) return "";
  const step = ((agent?.limitPct ?? 10) + 12) / 100;
  const up = Math.ceil((room.current * (1 + step)) / 10) * 10;
  return !room.max || up <= room.max ? up : Math.max(room.min ?? 0, Math.floor((room.current * (1 - step)) / 10) * 10);
};
const initials = (name = "") =>
  name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

function Row({ item, active, onSelect }) {
  const [label, tone] = STATUS[item.status] ?? [item.status, "muted"];
  return (
    <li>
      <button type="button" className={`tms-sim-row${active ? " is-active" : ""}`} onClick={() => onSelect(item.key)} aria-pressed={active}>
        <span className="tms-sim-row-text">
          <small>
            {item.kicker}
            {item.agent ? ` · ${item.agent}` : ""}
          </small>
          <strong>{item.title}</strong>
        </span>
        <span className={`chip chip-${tone}`}>{item.simulated && item.status !== "pending" ? `${label} · simulated` : label}</span>
      </button>
    </li>
  );
}

export default function ApprovalSimulator({ appName, onOpenWorkflow }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [waitFor, setWaitFor] = useState(null);
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  const [form, setForm] = useState({ agent: "frontoffice", roomType: "", rate: "", reason: "FIBA Basketball World Cup week: demand is up" });

  const load = useCallback(
    () =>
      api.teamsSimulator().then(
        (v) => {
          setView(v);
          setError(null);
          return v;
        },
        (e) => setError(e.message),
      ),
    [],
  );

  const item = useMemo(() => {
    const items = view?.items ?? [];
    return items.find((i) => i.key === selected) ?? items.find((i) => i.status === "pending") ?? items[0] ?? null;
  }, [view, selected]);
  const agent = view?.agents.find((a) => a.key === form.agent) ?? view?.agents[0] ?? null;
  const room = view?.rooms.find((r) => r.roomType === form.roomType) ?? null;
  const missionLive = Boolean(item?.mission && !FINAL.has(item.mission.status));
  const fast = Boolean(waitFor) || (missionLive && item?.status !== "pending");

  useEffect(() => {
    load();
  }, [load]);
  // Live while the page is open: quicker while an agent is working on the approval shown.
  useEffect(() => {
    const timer = setInterval(load, fast ? 700 : 2500);
    return () => clearInterval(timer);
  }, [load, fast]);

  // The first time the rooms arrive: Deluxe Sea View King, at a rate a little past the agent's limit.
  useEffect(() => {
    if (!view || form.roomType) return;
    const first = view.rooms.find((r) => r.roomType === "Deluxe Sea View King") ?? view.rooms[0];
    const lead = view.agents.find((a) => a.key === form.agent) ?? view.agents[0];
    if (first) setForm((f) => ({ ...f, agent: lead?.key ?? f.agent, roomType: first.roomType, rate: String(suggest(first, lead)) }));
  }, [view, form.roomType, form.agent]);

  // The room's rate moved (an approval went through): suggest a new rate past the agent's limit again.
  const seenRate = useRef(null);
  useEffect(() => {
    if (!room) return;
    const now = `${room.roomType}:${room.current}`;
    if (seenRate.current?.startsWith(`${room.roomType}:`) && seenRate.current !== now) setForm((f) => ({ ...f, rate: String(suggest(room, agent)) }));
    seenRate.current = now;
  }, [room, agent]);

  // A request just made: show its card as soon as the agent has asked (the mission checks the policy first).
  useEffect(() => {
    if (!waitFor || !view) return;
    const asked = view.items.find((i) => i.missionId === waitFor);
    if (asked) {
      setSelected(asked.key);
      setWaitFor(null);
    }
  }, [view, waitFor]);

  const change = (patch) => {
    setForm((f) => {
      const next = { ...f, ...patch };
      if (patch.roomType || patch.agent) {
        const r = view?.rooms.find((x) => x.roomType === next.roomType);
        const a = view?.agents.find((x) => x.key === next.agent);
        next.rate = String(suggest(r, a));
      }
      return next;
    });
  };

  const ask = async () => {
    setBusy("ask");
    setNote(null);
    try {
      const r = await api.teamsSimulateRate({ agent: form.agent, roomType: form.roomType, rate: Number(form.rate), reason: form.reason });
      setWaitFor(r.missionId);
      setNote({ tone: "info", text: `${agent?.name ?? "The agent"} checked the rate policy: above its own limit, so it asked ${r.approver ?? "the approver"} in Microsoft Teams (${r.missionId}).` });
      await load();
    } catch (e) {
      if (!e.denied) setNote({ tone: "bad", text: e.message });
    } finally {
      setBusy(null);
    }
  };

  const decide = async (verb, comment = "") => {
    if (!item) return;
    setBusy(verb);
    setNote(null);
    try {
      const r = await api.teamsSimulateDecide(item.key, verb, comment);
      setNote({ tone: verb === "approve" ? "ok" : "warn", text: `${verb === "approve" ? "Approved" : "Rejected"} as ${r.decider}: the same decision as the button in Microsoft Teams. ${item.agent ?? "The agent"} carries on.` });
      await load();
    } catch (e) {
      if (!e.denied) setNote({ tone: "bad", text: e.message });
    } finally {
      setBusy(null);
    }
  };

  if (!view)
    return (
      <div className="tms-sim tms-sim-loading">
        {error ? (
          `Could not load the approval simulator: ${error}`
        ) : (
          <>
            <LoaderCircle size={18} className="spin" aria-hidden="true" /> Loading the approval simulator…
          </>
        )}
      </div>
    );

  const pending = view.items.filter((i) => i.status === "pending");
  const decided = view.items.filter((i) => i.status !== "pending").slice(0, 5);
  const canDecide = Boolean(view.demo) && item?.status === "pending" && Boolean(item.decider?.ok);
  const rate = Number(form.rate);
  const pct = room && rate > 0 ? Math.round(((rate - room.current) / room.current) * 1000) / 10 : null;
  const within = pct != null && agent?.limitPct != null && Math.abs(pct) <= agent.limitPct;
  const [missionLabel, missionTone] = item?.mission ? (MISSION[item.mission.status] ?? [item.mission.status, "muted"]) : [null, null];
  const deciderName = item?.decider?.name ?? item?.decided?.by ?? "The approver";

  return (
    <div className="tms-sim">
      <section className="tms-card tms-sim-ask" aria-label="An AI agent asks for approval">
        <header className="tms-card-head">
          <span className="tms-step">1</span>
          <h3>An AI agent asks for approval</h3>
        </header>
        <p className="tms-note">Ask an agent to change {view.night}'s room rate beyond its own limit, as a manager does in a Teams chat. The rate policy sends it to the designated approver in Microsoft Teams.</p>
        <div className="tms-sim-form">
          <label>
            AI agent
            <select value={form.agent} onChange={(e) => change({ agent: e.target.value })} disabled={Boolean(busy)}>
              {view.agents.map((a) => (
                <option key={a.key} value={a.key} disabled={a.mode === "deny"}>
                  {agentLine(a)}
                  {a.limitPct != null ? ` · moves rates ±${a.limitPct}% alone` : ""}
                </option>
              ))}
            </select>
          </label>
          <label>
            Room type
            <select value={form.roomType} onChange={(e) => change({ roomType: e.target.value })} disabled={Boolean(busy)}>
              {view.rooms.map((r) => (
                <option key={r.roomType} value={r.roomType}>
                  {r.roomType} · now QAR {n(r.current)}
                </option>
              ))}
            </select>
          </label>
          <label>
            New rate {view.night}
            <span className="tms-sim-money">
              <span>QAR</span>
              <input type="number" min="50" step="10" value={form.rate} onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))} disabled={Boolean(busy)} />
            </span>
            {pct != null && (
              <small className={within ? "is-ok" : "is-warn"}>
                {pct > 0 ? "+" : ""}
                {pct}% on QAR {n(room.current)} · {within ? `within ${agent.name}'s ${agent.limitPct}%: no approval needed` : `beyond ${agent?.name}'s ${agent?.limitPct ?? 0}%: goes to the approver`}
              </small>
            )}
          </label>
          <label>
            Why
            <input type="text" maxLength={200} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} disabled={Boolean(busy)} />
          </label>
          <button type="button" className="btn-primary" disabled={Boolean(busy) || !(rate > 0) || within} onClick={ask} data-perm="integrations.manage">
            {busy === "ask" ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />} Ask {agent?.name ?? "the agent"} to change it
          </button>
        </div>
        {note && (
          <p className={`tms-result is-${note.tone}`} role="status">
            {note.text}
          </p>
        )}
        <h4>Waiting for a decision · {pending.length}</h4>
        <ul className="tms-sim-list">
          {pending.map((i) => (
            <Row key={i.key} item={i} active={i.key === item?.key} onSelect={setSelected} />
          ))}
          {!pending.length && <li className="tms-empty">Nothing is waiting: ask an agent above.</li>}
        </ul>
        {decided.length > 0 && (
          <>
            <h4>Decided recently</h4>
            <ul className="tms-sim-list">
              {decided.map((i) => (
                <Row key={i.key} item={i} active={i.key === item?.key} onSelect={setSelected} />
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="tms-sim-device" aria-label="The approver's Microsoft Teams">
        <div className="tms-sim-device-head">
          <span className="tms-step">2</span>
          <strong>{deciderName}'s Microsoft Teams</strong>
          {item?.decider && <span className={`chip chip-${item.decider.hasApp ? "ok" : "warn"}`}>{item.decider.hasApp ? (view.enabled ? "Card sent to Teams" : "Has the app") : "No app yet: shown here"}</span>}
        </div>
        <div className="tms-phone">
          <div className="tms-phone-status">
            <b>{clockNow()}</b>
            <span aria-hidden="true">
              <Signal size={12} />
              <Wifi size={12} />
              <BatteryFull size={14} />
            </span>
          </div>
          <div className="tms-phone-head">
            <ChevronLeft size={18} aria-hidden="true" />
            <span className="tms-phone-app" aria-hidden="true">
              {initials(appName)}
            </span>
            <span className="tms-phone-title">
              <strong>{appName}</strong>
              <small>
                <TeamsMark size={11} mono /> App · chat with {deciderName}
              </small>
            </span>
          </div>
          <div className="tms-phone-chat">
            {item ? (
              <div className="tms-phone-msg">
                <span className="tms-phone-meta">
                  {appName} · {item.at ? new Date(item.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : clockNow()}
                </span>
                <AdaptiveCard key={`${item.key}:${item.status}`} card={item.card} busy={Boolean(busy)} onAction={canDecide ? ({ verb, data }) => (["approve", "reject"].includes(verb) ? decide(verb, data.comment ?? "") : load()) : null} />
              </div>
            ) : (
              <p className="tms-phone-empty">No approval yet. Ask an agent on the left: the card arrives here, as in Teams.</p>
            )}
          </div>
          <div className="tms-phone-compose" aria-hidden="true">
            Type a message
          </div>
        </div>
        <div className="tms-sim-decide">
          <button type="button" className="tms-sim-approve" disabled={!canDecide || Boolean(busy)} onClick={() => decide("approve")} data-perm="integrations.manage">
            {busy === "approve" ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <ThumbsUp size={16} aria-hidden="true" />} Simulate Approve
          </button>
          <button type="button" className="tms-sim-reject" disabled={!canDecide || Boolean(busy)} onClick={() => decide("reject")} data-perm="integrations.manage">
            {busy === "reject" ? <LoaderCircle size={16} className="spin" aria-hidden="true" /> : <ThumbsDown size={16} aria-hidden="true" />} Simulate Reject
          </button>
        </div>
        <p className="tms-note tms-sim-fineprint">
          <MousePointerClick size={12} aria-hidden="true" />
          {!view.demo
            ? "Sign-in is enforced, so the approver decides for themselves, in Microsoft Teams or in the app. This screen shows their card and the mission live."
            : item?.status === "pending" && item.decider && !item.decider.ok
              ? item.decider.reason
              : `Pressed as ${deciderName}: the same decision as the card's button in Teams, recorded “in Microsoft Teams”, marked simulated, with you in the audit trail. Cards already in Teams update too.`}
        </p>
      </section>

      <section className="tms-card tms-sim-next" aria-label="What the agent does next">
        <header className="tms-card-head">
          <span className="tms-step">3</span>
          <h3>What {item?.agent ?? "the agent"} does next</h3>
          {missionLabel && <span className={`chip chip-${missionTone}`}>{missionLabel}</span>}
        </header>
        {item?.decided && item.status !== "pending" && (
          <div className={`tms-sim-verdict is-${(STATUS[item.status] ?? [null, "muted"])[1]}`}>
            {item.status === "approved" ? <ShieldCheck size={18} aria-hidden="true" /> : <CircleX size={18} aria-hidden="true" />}
            <span>
              <strong>
                {(STATUS[item.status] ?? [item.status])[0]}
                {item.decided.by ? ` by ${item.decided.by}` : ""}
                {item.decided.via === "teams" ? " in Microsoft Teams" : ""}
                {item.decided.clock ? ` at ${item.decided.clock}` : ""}
              </strong>
              <small>
                {item.decided.comment ? `“${item.decided.comment}” · ` : ""}
                {item.simulated ? `Simulated from the console by ${item.simulated.by}` : "Decided by the approver"}
              </small>
            </span>
          </div>
        )}
        {item?.mission ? (
          <>
            <p className="tms-sim-mission">
              <strong>{item.mission.title}</strong>
              <button type="button" className="link-button" onClick={() => onOpenWorkflow?.(item.mission.id)}>
                <ExternalLink size={12} aria-hidden="true" /> {item.mission.id}
              </button>
              {item.mission.statusText && <small>{item.mission.statusText}</small>}
            </p>
            <ol className="tms-sim-steps">
              {item.mission.steps.map((s) => {
                const [Icon, tone, spins] = STEP[s.status] ?? [Circle, "muted"];
                return (
                  <li key={s.key} className={`is-${tone}`}>
                    <Icon size={16} className={spins ? "spin" : undefined} aria-hidden="true" />
                    <span>
                      <strong>{s.title}</strong>
                      {s.detail && <small>{s.detail}</small>}
                    </span>
                  </li>
                );
              })}
            </ol>
          </>
        ) : (
          <p className="tms-empty">{item ? "This approval has no mission: the decision is recorded and the agent is told." : "The mission's steps show here: the policy check, the approver's decision in Teams, then the agent's own work: changing the rate, confirming by email and telling the person who asked."}</p>
        )}
      </section>
    </div>
  );
}
