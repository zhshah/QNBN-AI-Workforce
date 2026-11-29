import { useMemo, useState } from "react";
import { ArrowLeftRight, Bot, CalendarDays, CircleX, Moon, Pencil, Phone, Plus, Repeat, Sun, Trash2, UserRound, Users } from "lucide-react";
import { useLive } from "../../../api.js";
import { alertsApi } from "./alertsApi.js";
import { onCallOf, roleLabel } from "./alertForms.jsx";
import Policies from "./Policies.jsx";
import { AgentAvatar, agentName, Btn, Card, CrewTag, crewTone, dohaTime, Empty, ErrorNote, Field, Modal, Note, num, PersonAvatar, relative, Skeleton, SplitBar, Toggle, useCoalesced, useGate, useNow, useRead } from "./alertsKit.jsx";

const ROLES = [
  ["duty-manager", "Duty manager"],
  ["lead", "Shift lead"],
  ["engineer", "NOC engineer"],
];
const DOHA_DAY = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
const DOHA_NUM = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** The crew the rotation puts on a date's day or night shift (two days per crew, as server/noc/shifts.js counts it). */
function plannedCrew(pattern, date, slot) {
  const rotation = pattern?.rotation ?? [];
  const n = rotation.length;
  if (!n || !pattern?.anchorDate) return null;
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${pattern.anchorDate}T00:00:00Z`)) / 86_400_000);
  if (!Number.isFinite(days)) return null;
  const block = Math.floor((((days % (2 * n)) + 2 * n) % (2 * n)) / 2);
  return slot === "day" ? rotation[block % n] : rotation[(block + n - 1) % n];
}

/**
 * Shifts and on-call: who is on duty now and next, the 14-day rota (day and night), the crews with their duty
 * managers and on-call engineers, swaps for a shift, the escalation policies that decide who is called for what,
 * and the split of this shift's work between people and the AI agents.
 */
export default function OnCall() {
  const gate = useGate();
  const now = useNow(30_000);
  const shifts = useRead(() => alertsApi.shifts(), [], { pollMs: 300_000 });
  const workload = useRead(() => alertsApi.workload(), [], { pollMs: 120_000 });
  const reloadShifts = useCoalesced(() => (shifts.reload(), workload.reload()), 400);
  const reloadWork = useCoalesced(workload.reload, 1500);
  useLive("noc.shifts.updated", reloadShifts);
  useLive("noc.alerts.updated", reloadWork);
  const [swap, setSwap] = useState(null);
  const [rota, setRota] = useState(false);
  const data = shifts.data;
  const crews = data?.crews ?? [];
  const manage = gate("missions.manage");
  const admin = gate("*");

  return (
    <div className="nal nal-oncall">
      {shifts.error && !data ? (
        <ErrorNote error={shifts.error} onRetry={shifts.reload} title="The rota could not be read" />
      ) : (
        <>
          <div className="nal-oncall-top">
            <ShiftCard title="On duty now" shift={data?.now} crews={crews} now={now} current />
            <ShiftCard title="Next shift" shift={data?.next} crews={crews} now={now} />
            <Workload state={workload} />
          </div>

          <Card
            icon={CalendarDays}
            title="Rota · the next 14 days"
            sub={data ? `Day ${data.pattern?.dayStart ?? "07:00"} · night ${data.pattern?.nightStart ?? "19:00"} · ${data.timeZone === "Asia/Qatar" ? "Doha time" : (data.timeZone ?? "")}${data.pattern?.rotation?.length ? ` · rotation ${data.pattern.rotation.join(" → ")}` : ""}` : "Day and night shifts by crew"}
            actions={
              <Btn icon={Pencil} gate={admin} disabled={!data} onClick={() => setRota(true)}>
                Edit the rota
              </Btn>
            }
          >
            {data ? <Schedule data={data} now={now} manage={manage} onSwap={setSwap} /> : <Skeleton rows={3} />}
          </Card>

          <Card icon={Users} title="Crews" sub="Members, roles and who carries the on-call phone" className="nal-crews-card">
            {data ? (
              <div className="nal-crews">
                {crews.map((c) => (
                  <article key={c.id} className={`nal-crew-card ${crewTone(c.id, crews)}${data.now?.crew?.id === c.id ? " is-on" : ""}`}>
                    <header>
                      <CrewTag crew={c} crews={crews} />
                      {data.now?.crew?.id === c.id && <span className="nal-pill is-ok">On duty</span>}
                      {data.next?.crew?.id === c.id && <span className="nal-pill is-info">Next</span>}
                      <small className="nal-muted">{num(c.members.length)} people</small>
                    </header>
                    <ul>
                      {c.members.map((m) => (
                        <li key={m.id ?? m.name}>
                          <PersonAvatar id={m.id} name={m.name} size={28} />
                          <span>
                            <strong>{m.name}</strong>
                            <small>
                              {roleLabel(m.role)}
                              {m.phone ? ` · ${m.phone}` : ""}
                            </small>
                          </span>
                          {m.onCall && (
                            <span className="nal-oncall-flag" title="Carries the on-call phone">
                              <Phone size={11} aria-hidden="true" /> On call
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
                {!crews.length && <Empty compact title="No crews yet">A Global Administrator sets up the crews in Edit the rota.</Empty>}
              </div>
            ) : (
              <Skeleton rows={4} />
            )}
          </Card>
        </>
      )}

      <Policies crews={crews} />

      {swap && <SwapDialog swap={swap} crews={crews} onClose={() => setSwap(null)} onSaved={(view) => (shifts.setData(view), setSwap(null), reloadShifts())} />}
      {rota && data && <RotaEditor data={data} onClose={() => setRota(false)} onSaved={(view) => (shifts.setData(view), setRota(false), reloadShifts())} />}
    </div>
  );
}

/** A shift: its crew, hours, duty manager and the people on call. */
function ShiftCard({ title, shift, crews, now, current = false }) {
  if (!shift)
    return (
      <Card icon={current ? Users : Repeat} title={title} className="nal-shift-card">
        <Skeleton rows={3} />
      </Card>
    );
  const SlotIcon = shift.slot === "night" ? Moon : Sun;
  const span = Math.max(1, Date.parse(shift.endsAt) - Date.parse(shift.startsAt));
  const done = Math.max(0, Math.min(1, (now - Date.parse(shift.startsAt)) / span));
  const others = (shift.members ?? []).filter((m) => m.role !== "duty-manager" && !onCallOf(shift).some((o) => (o.id ?? o.name) === (m.id ?? m.name)));
  return (
    <Card icon={current ? Users : Repeat} title={title} className={`nal-shift-card${current ? " is-now" : ""}`} sub={current ? `Hands over ${relative(shift.endsAt, now)}` : `Starts ${relative(shift.startsAt, now)}`}>
      <div className="nal-shift-crew">
        <CrewTag crew={shift.crew} crews={crews} size="lg" />
        <span className="nal-duty-slot">
          <SlotIcon size={14} aria-hidden="true" /> {shift.slot === "night" ? "Night" : "Day"} · {dohaTime(shift.startsAt)}–{dohaTime(shift.endsAt)}
        </span>
      </div>
      {current && (
        <div className="nal-duty-progress" role="img" aria-label={`${Math.round(done * 100)}% of the shift done`}>
          <span style={{ width: `${done * 100}%` }} />
        </div>
      )}
      <div className="nal-shift-people">
        {shift.dutyManager && (
          <div className="nal-shift-person is-dm">
            <PersonAvatar id={shift.dutyManager.id} name={shift.dutyManager.name} size={current ? 40 : 34} ring={current ? "ok" : null} />
            <span>
              <strong>{shift.dutyManager.name}</strong>
              <small>Duty manager</small>
            </span>
          </div>
        )}
        {onCallOf(shift).map((p) => (
          <div key={p.id ?? p.name} className="nal-shift-person">
            <PersonAvatar id={p.id} name={p.name} size={current ? 34 : 30} />
            <span>
              <strong>{p.name}</strong>
              <small>
                <Phone size={11} aria-hidden="true" /> On call · {roleLabel(p.role) || "engineer"}
              </small>
            </span>
          </div>
        ))}
      </div>
      {current && others.length > 0 && (
        <div className="nal-shift-others">
          <span className="nal-muted">Also on shift</span>
          <span className="nal-stack">
            {others.map((m) => (
              <span key={m.id ?? m.name} title={`${m.name} · ${roleLabel(m.role)}`}>
                <PersonAvatar id={m.id} name={m.name} size={24} />
              </span>
            ))}
          </span>
        </div>
      )}
    </Card>
  );
}

/** This shift's work: what people and the AI agents handled. */
function Workload({ state }) {
  const w = state.data;
  // byPeople/byAgents are shares in percent; actions are the counts behind them.
  const counted = w?.split?.actions;
  const people = counted ? counted.people : (w?.split?.byPeople ?? 0);
  const agents = counted ? counted.agents : (w?.split?.byAgents ?? 0);
  const share = (n) => (counted && counted.total ? ` · ${Math.round((100 * n) / counted.total)}%` : "");
  return (
    <Card icon={Bot} title="This shift's work" sub="People and AI agents" className="nal-work-card">
      {w ? (
        <>
          <SplitBar
            label="Alerts handled this shift"
            parts={[
              { key: "people", label: "By people", value: people, text: `${num(people)}${share(people)}`, tone: "people" },
              { key: "agents", label: "By AI agents", value: agents, text: `${num(agents)}${share(agents)}`, tone: "agents" },
            ]}
          />
          <div className="nal-work-cols">
            <ul className="nal-work-list" aria-label="People">
              {(w.people ?? []).slice(0, 5).map((p) => (
                <li key={p.id ?? p.name}>
                  <PersonAvatar id={p.id} name={p.name} size={22} />
                  <span className="nal-work-name">{p.name}</span>
                  <span className="nal-work-figs" title={`${p.open} open · ${p.acknowledged} acknowledged · ${p.resolved} resolved`}>
                    <b>{num(p.resolved)}</b> resolved · {num(p.open)} open
                  </span>
                </li>
              ))}
              {!w.people?.length && <li className="nal-muted">No alert handled by people yet.</li>}
            </ul>
            <ul className="nal-work-list is-agents" aria-label="AI agents">
              {(w.agents ?? []).slice(0, 4).map((g) => (
                <li key={g.key}>
                  <AgentAvatar agent={g.key} size={22} />
                  <span className="nal-work-name">{agentName(g.key) || g.name}</span>
                  <span className="nal-work-figs" title={`${g.triaged} triaged · ${g.resolved} resolved · ${g.missions} missions`}>
                    <b>{num(g.triaged)}</b> triaged · {num(g.resolved)} resolved
                  </span>
                </li>
              ))}
              {!w.agents?.length && <li className="nal-muted">No AI agent has worked an alert yet.</li>}
            </ul>
          </div>
        </>
      ) : state.error ? (
        <ErrorNote error={state.error} compact title="Not available" onRetry={state.reload} />
      ) : (
        <Skeleton rows={4} />
      )}
    </Card>
  );
}

/** The 14 days: day and night rows, a crew per cell; a swap marks the cell. */
function Schedule({ data, now, manage, onSwap }) {
  const crews = data.crews ?? [];
  const byId = Object.fromEntries(crews.map((c) => [c.id, c]));
  const current = data.now;
  const currentDate = current ? new Intl.DateTimeFormat("en-CA", { timeZone: data.timeZone || "Asia/Qatar", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(current.startsAt)) : null;
  return (
    <div className="nal-rota">
      <div className="nal-rota-scroll">
        <table className="nal-rota-table">
          <caption className="nal-sr">Crews on the day and night shifts for the next 14 days</caption>
          <thead>
            <tr>
              <th scope="col">
                <span className="nal-sr">Shift</span>
              </th>
              {data.schedule.map((d) => (
                <th key={d.date} scope="col" className={`${d.date === data.schedule[0]?.date ? "is-today" : ""}${d.overridden ? " is-swapped" : ""}`} title={d.overridden ? "A shift on this day was swapped" : undefined}>
                  <span>{DOHA_DAY(d.date)}</span>
                  <b>
                    {DOHA_NUM(d.date)}
                    {d.overridden && <ArrowLeftRight size={11} aria-label="swapped" className="nal-rota-swap" />}
                  </b>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {["day", "night"].map((slot) => (
              <tr key={slot}>
                <th scope="row">
                  {slot === "day" ? <Sun size={13} aria-hidden="true" /> : <Moon size={13} aria-hidden="true" />} {slot === "day" ? "Day" : "Night"}
                </th>
                {data.schedule.map((d) => {
                  const crew = byId[d[slot]] ?? { id: d[slot], name: d[`${slot}Name`] ?? (d[slot] ? `Crew ${d[slot]}` : "–") };
                  const isNow = current && d.date === currentDate && current.slot === slot;
                  // Marked per shift when the API says which one was swapped; otherwise the day's header carries the mark.
                  const swap = d.overrides?.[slot] ?? ((slot === "day" ? d.overriddenDay : d.overriddenNight) ? {} : null);
                  const marked = Boolean(swap);
                  const label = `${slot === "day" ? "Day" : "Night"} shift ${DOHA_DAY(d.date)} ${DOHA_NUM(d.date)}: ${crew.name}${marked ? ` (swapped${swap.reason ? `: ${swap.reason}` : ""}${swap.by ? `, by ${swap.by}` : ""})` : ""}`;
                  return (
                    <td key={d.date} className={`${isNow ? "is-now" : ""}${marked ? " is-swapped" : ""}`}>
                      <button type="button" className={`nal-rota-cell ${crewTone(crew.id, crews)}`} aria-label={`${label}. ${manage.ok ? "Swap this shift" : manage.why}`} title={manage.ok ? `${label} · swap this shift` : `${label} · ${manage.why}`} aria-disabled={!manage.ok || undefined} onClick={() => manage.ok && onSwap({ date: d.date, slot, crewId: crew.id, planned: plannedCrew(data.pattern, d.date, slot) ?? crew.id, swap })}>
                        {marked ? <ArrowLeftRight size={11} aria-hidden="true" className="nal-rota-swap" /> : <i aria-hidden="true" />}
                        <span>{crew.name}</span>
                        {isNow && <em>Now</em>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="nal-rota-legend">
        {crews.map((c) => (
          <CrewTag key={c.id} crew={c} crews={crews} size="sm" />
        ))}
        <span className="nal-rota-key">
          <ArrowLeftRight size={12} aria-hidden="true" /> swapped for one shift
        </span>
        {manage.ok ? <span className="nal-muted">Select a shift to swap its crew.</span> : <span className="nal-muted">{manage.why}</span>}
      </div>
    </div>
  );
}

/** A swap for one shift (missions.manage); choosing the rotation's own crew puts the shift back on the rota. */
function SwapDialog({ swap, crews, onClose, onSaved }) {
  const [crewId, setCrewId] = useState(swap.crewId);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await alertsApi.override({ date: swap.date, slot: swap.slot, crewId, reason: reason.trim() }));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const changed = crewId !== swap.crewId;
  const back = changed && crewId === swap.planned;
  return (
    <Modal
      title={`Swap the ${swap.slot} shift on ${DOHA_DAY(swap.date)} ${DOHA_NUM(swap.date)}`}
      sub={swap.swap ? `Swapped already${swap.swap.reason ? `: ${swap.swap.reason}` : ""}${swap.swap.by ? ` (${swap.swap.by})` : ""}. Choose the crew on the rota to undo it.` : "For this shift only: the rota stays as it is."}
      icon={ArrowLeftRight}
      onClose={onClose}
      width={500}
      footer={
        <>
          <button type="button" className="nal-btn is-ghost" onClick={onClose}>
            Cancel
          </button>
          <Btn tone="primary" busy={busy} disabled={!changed || !reason.trim()} title={!changed ? "Choose another crew" : !reason.trim() ? "Give a reason" : undefined} onClick={save}>
            {back ? "Put it back on the rota" : "Swap the shift"}
          </Btn>
        </>
      }
    >
      <div className="nal-form">
        <div className="nal-field">
          <span className="nal-field-label">Crew</span>
          <div className="nal-crew-pick" role="radiogroup" aria-label="Crew">
            {crews.map((c) => (
              <button key={c.id} type="button" role="radio" aria-checked={crewId === c.id} className={`nal-crew-option ${crewTone(c.id, crews)}`} onClick={() => setCrewId(c.id)}>
                <CrewTag crew={c} crews={crews} />
                <small>{c.members.find((m) => m.role === "duty-manager")?.name ?? `${num(c.members.length)} people`}</small>
                {c.id === swap.planned ? <em>On the rota</em> : c.id === swap.crewId ? <em>Working it now</em> : null}
              </button>
            ))}
          </div>
        </div>
        <Field label="Reason" hint="Kept with the swap and in the audit log.">
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Crew C covers for Crew A's training day" data-autofocus />
        </Field>
        {error && (
          <Note tone="bad" icon={CircleX}>
            {error}
          </Note>
        )}
      </div>
    </Modal>
  );
}

/** The rota: crews, their members and roles, and the rotation pattern (Global Administrator). */
function RotaEditor({ data, onClose, onSaved }) {
  const [crews, setCrews] = useState(() => (data.crews ?? []).map((c) => ({ ...c, members: c.members.map((m) => ({ ...m })) })));
  const [pattern, setPattern] = useState(() => ({ dayStart: "07:00", nightStart: "19:00", rotation: [], anchorDate: new Date().toISOString().slice(0, 10), ...(data.pattern ?? {}) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const ids = crews.map((c) => c.id);
  const rotation = (pattern.rotation ?? []).filter((id) => ids.includes(id));
  const problems = useMemo(() => {
    const out = [];
    if (!crews.length) out.push("Add at least one crew.");
    if (crews.some((c) => !c.name.trim())) out.push("Every crew needs a name.");
    if (crews.some((c) => c.members.some((m) => !m.name.trim()))) out.push("Every member needs a name.");
    if (!/^\d{2}:\d{2}$/.test(pattern.dayStart) || !/^\d{2}:\d{2}$/.test(pattern.nightStart)) out.push("Shift starts are times such as 07:00.");
    if (!rotation.length) out.push("Put at least one crew in the rotation.");
    return out;
  }, [crews, pattern, rotation.length]);
  const setCrew = (i, patch) => setCrews((list) => list.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  const setMember = (i, j, patch) => setCrews((list) => list.map((c, k) => (k === i ? { ...c, members: c.members.map((m, n) => (n === j ? { ...m, ...patch } : m)) } : c)));
  const addCrew = () => {
    const letter = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find((l) => !ids.includes(l)) ?? `X${crews.length + 1}`;
    setCrews((list) => [...list, { id: letter, name: `Crew ${letter}`, members: [] }]);
    setPattern((p) => ({ ...p, rotation: [...(p.rotation ?? []), letter] }));
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await alertsApi.saveRota({ crews: crews.map((c) => ({ ...c, name: c.name.trim(), members: c.members.map((m) => ({ ...m, name: m.name.trim() })) })), pattern: { ...pattern, rotation } }));
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Edit the rota"
      sub="The crews, who is in them and how they rotate. Swaps already made for single shifts stay."
      icon={CalendarDays}
      onClose={onClose}
      width={860}
      className="nal-rota-editor"
      footer={
        <>
          {problems.length > 0 && <span className="nal-foot-hint">{problems[0]}</span>}
          <button type="button" className="nal-btn is-ghost" onClick={onClose}>
            Cancel
          </button>
          <Btn tone="primary" busy={busy} disabled={problems.length > 0} onClick={save}>
            Save the rota
          </Btn>
        </>
      }
    >
      <div className="nal-form">
        <div className="nal-form-grid is-4">
          <Field label="Day shift starts">
            <input type="time" value={pattern.dayStart} onChange={(e) => setPattern((p) => ({ ...p, dayStart: e.target.value }))} />
          </Field>
          <Field label="Night shift starts">
            <input type="time" value={pattern.nightStart} onChange={(e) => setPattern((p) => ({ ...p, nightStart: e.target.value }))} />
          </Field>
          <Field label="Rotation starts on" hint="The first crew works the day shift that day.">
            <input type="date" value={pattern.anchorDate} onChange={(e) => setPattern((p) => ({ ...p, anchorDate: e.target.value }))} />
          </Field>
          <div className="nal-field">
            <span className="nal-field-label">Rotation order</span>
            <div className="nal-rotation">
              {rotation.map((id, i) => (
                <span key={`${id}-${i}`} className={`nal-rotation-step ${crewTone(id, crews)}`}>
                  <i aria-hidden="true" />
                  {id}
                  <button type="button" aria-label={`Move ${id} earlier`} disabled={i === 0} onClick={() => setPattern((p) => ({ ...p, rotation: rotation.map((x, k) => (k === i - 1 ? id : k === i ? rotation[i - 1] : x)) }))}>
                    ‹
                  </button>
                  <button type="button" aria-label={`Move ${id} later`} disabled={i === rotation.length - 1} onClick={() => setPattern((p) => ({ ...p, rotation: rotation.map((x, k) => (k === i + 1 ? id : k === i ? rotation[i + 1] : x)) }))}>
                    ›
                  </button>
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className="nal-rota-crews">
          {crews.map((c, i) => (
            <fieldset key={c.id} className={`nal-rota-crew ${crewTone(c.id, crews)}`}>
              <legend>
                <i aria-hidden="true" />
                <input aria-label={`Crew ${c.id} name`} value={c.name} maxLength={40} onChange={(e) => setCrew(i, { name: e.target.value })} />
                <Toggle label="In the rotation" checked={rotation.includes(c.id)} onChange={(on) => setPattern((p) => ({ ...p, rotation: on ? [...rotation, c.id] : rotation.filter((x) => x !== c.id) }))} />
                <button type="button" className="nal-icon-btn" aria-label={`Remove ${c.name}`} title="Remove the crew" onClick={() => (setCrews((list) => list.filter((_, k) => k !== i)), setPattern((p) => ({ ...p, rotation: rotation.filter((x) => x !== c.id) })))}>
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </legend>
              <table className="nal-mini-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Role</th>
                    <th>Phone</th>
                    <th>On call</th>
                    <th>
                      <span className="nal-sr">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {c.members.map((m, j) => (
                    <tr key={`${m.id ?? "new"}-${j}`}>
                      <td>
                        <span className="nal-member-name">
                          <PersonAvatar id={m.id} name={m.name} size={22} />
                          <input aria-label="Name" value={m.name} maxLength={80} onChange={(e) => setMember(i, j, { name: e.target.value })} />
                        </span>
                      </td>
                      <td>
                        <select aria-label="Role" value={m.role} onChange={(e) => setMember(i, j, { role: e.target.value })}>
                          {ROLES.map(([v, l]) => (
                            <option key={v} value={v}>
                              {l}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input aria-label="Phone" value={m.phone ?? ""} maxLength={24} placeholder="+974…" onChange={(e) => setMember(i, j, { phone: e.target.value || undefined })} />
                      </td>
                      <td>
                        <Toggle label={`${m.name} on call`} hideLabel checked={Boolean(m.onCall)} onChange={(on) => setMember(i, j, { onCall: on })} />
                      </td>
                      <td>
                        <button type="button" className="nal-icon-btn" aria-label={`Remove ${m.name}`} onClick={() => setCrew(i, { members: c.members.filter((_, n) => n !== j) })}>
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" className="nal-link" onClick={() => setCrew(i, { members: [...c.members, { id: null, name: "", upn: null, role: "engineer", onCall: false }] })}>
                <UserRound size={13} aria-hidden="true" /> Add a member
              </button>
            </fieldset>
          ))}
        </div>
        <button type="button" className="nal-btn is-ghost is-sm nal-add" onClick={addCrew}>
          <Plus size={13} aria-hidden="true" /> Add a crew
        </button>
        {error && (
          <Note tone="bad" icon={CircleX}>
            {error}
          </Note>
        )}
      </div>
    </Modal>
  );
}
