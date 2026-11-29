// How a process starts on its own: on the clock (at a time, or every few minutes, on the days chosen) or when something
// happens anywhere on the platform (an email arrives, a monitoring incident opens, an approval is decided…), with
// conditions on what happened and a limit on runs an hour. Both have an On/Off switch: off, it never starts on its own;
// under it, where the saved trigger stands (its next start, its last starts).
import { useEffect, useId, useRef, useState } from "react";
import { Activity, AlarmClock, Check, Filter, LoaderCircle, Plus, Search, Trash, X, Zap } from "lucide-react";
import { timeOfDay } from "../../format.js";
import { ENVELOPE_FIELDS } from "../integrations/eventsApi.js";
import { useEventCatalog } from "./catalogs.js";
import { designerApi } from "./designerApi.js";
import { ALL_DAYS, chosenEvents, DAYS, daysWords, EVENT_OPERATORS, EVENT_PLACEHOLDERS, isClockEvery, isEventType, minutesWords, NO_VALUE_OPS, presetOf } from "./powerRules.js";
import "./designerV7.css";

/** On or off: off, the process never starts on its own. */
export function ArmedSwitch({ armed, onChange, onText }) {
  return (
    <div className={`dw-armed${armed ? " is-on" : ""}`}>
      <button type="button" role="switch" aria-checked={armed} aria-label="Starts on its own" className="dw-switch" onClick={() => onChange(!armed)}>
        <span className="dw-switch-track" aria-hidden="true">
          <span className="dw-switch-thumb" />
        </span>
        <strong aria-hidden="true">{armed ? "On" : "Off"}</strong>
      </button>
      <small>{armed ? onText : "Off: it never starts on its own."}</small>
    </div>
  );
}

// Days are kept Monday first, as the server stores them.
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"];
const SUN_THU = ["mon", "tue", "wed", "thu", "sun"];

function DayChips({ days, onChange }) {
  const on = new Set(days);
  // At least one day stays chosen (none chosen would read as every day).
  const toggle = (d) => {
    if (on.has(d) && on.size === 1) return;
    onChange(on.has(d) ? days.filter((x) => x !== d) : ALL_DAYS.filter((x) => on.has(x) || x === d));
  };
  return (
    <div className="dw-days">
      <div className="dw-day-chips" role="group" aria-label="Days it runs">
        {DAYS.map((d) => (
          <button key={d.value} type="button" className="dw-day" aria-pressed={on.has(d.value)} aria-label={d.name} title={on.has(d.value) && on.size === 1 ? `${d.name}: it runs on at least one day` : d.name} onClick={() => toggle(d.value)}>
            {d.label}
          </button>
        ))}
      </div>
      <span className="dw-days-quick">
        <button type="button" className="link-button" onClick={() => onChange(ALL_DAYS)}>
          Every day
        </button>
        <button type="button" className="link-button" onClick={() => onChange(WEEKDAYS)}>
          Mon–Fri
        </button>
        <button type="button" className="link-button" onClick={() => onChange(SUN_THU)}>
          Sun–Thu
        </button>
      </span>
    </div>
  );
}

const EVERY = [5, 15, 30, 60, 240, 1440];
const everyLabel = (m) => (m === 1440 ? "1 day" : m >= 60 ? `${m / 60} h` : `${m} min`);

// ---------- where the saved trigger stands ----------
const STATUS_EVERY_MS = 60_000;

/** Where the saved process's trigger stands (its schedule, its event starts), read as it opens and every minute. */
function useTriggerStatus(saved) {
  const [status, setStatus] = useState(null);
  const id = saved?.scenarioId ?? null;
  const version = saved?.version ?? null;
  useEffect(() => {
    setStatus(null);
    if (!id) return undefined;
    let live = true;
    const read = () =>
      designerApi.triggerStatus(id).then(
        (s) => live && setStatus(s),
        () => live && setStatus(null),
      );
    read();
    const timer = setInterval(read, STATUS_EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [id, version]);
  return status;
}

const isoDay = (date) => date.toISOString().slice(0, 10);
/** A schedule's slot ("2026-11-27T08:00", the organisation's time) in words: "today at 08:00", "Fri 28 Nov at 08:00". */
function slotWords(key, timeZone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})$/.exec(String(key ?? ""));
  if (!m) return String(key ?? "");
  let today;
  try {
    today = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    today = isoDay(new Date());
  }
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const [y, mo, d] = today.split("-").map(Number);
  const offset = Math.round((day - Date.UTC(y, mo - 1, d)) / 86_400_000);
  if (offset === 0) return `today at ${m[4]}`;
  if (offset === 1) return `tomorrow at ${m[4]}`;
  if (offset === -1) return `yesterday at ${m[4]}`;
  return `${day.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })} at ${m[4]}`;
}

/** Under the switch: the saved trigger's next start and last starts (a schedule), or its starts in the last hour. */
function TriggerStatus({ saved, kind, nameOf = (t) => t }) {
  const status = useTriggerStatus(saved);
  const s = kind === "clock" ? status?.schedule : status?.events;
  if (!s) return null;
  const lines = [];
  if (kind === "clock") {
    if (s.armed && s.next) lines.push({ text: `Next start: ${slotWords(s.next, s.timeZone)}.` });
    const last = s.runs?.[0];
    if (last) lines.push(last.error ? { text: `The start ${slotWords(last.slot, s.timeZone)} failed: ${last.error}`, bad: true } : { text: `Last started ${slotWords(last.slot, s.timeZone)}${last.missionId ? ` (${last.missionId})` : ""}${last.missed ? `; ${last.missed} earlier ${last.missed === 1 ? "start was" : "starts were"} missed while the platform was stopped` : ""}.` });
    else if (s.armed) lines.push({ text: "It has not started yet." });
  } else {
    if (s.armed || s.lastHour) lines.push({ text: `${s.lastHour} of at most ${s.perHour} ${s.perHour === 1 ? "start" : "starts"} in the last hour.` });
    for (const r of (s.recent ?? []).slice(0, 3))
      lines.push({
        text: `${timeOfDay(r.at)} · ${nameOf(r.type)}: ${r.missionId ? `started ${r.missionId}` : r.skipped ? `not started (${r.skipped})` : r.error ? `could not start (${r.error})` : "started"}`,
        bad: Boolean(r.error),
        muted: Boolean(r.skipped),
      });
  }
  if (!lines.length) return null;
  return (
    <div className="dw-trigger-status" role="status" aria-live="polite">
      <Activity size={13} aria-hidden="true" />
      <div>
        {!saved.same && <small className="dw-trigger-status-note">As saved: your changes apply once you save.</small>}
        {lines.map((l, i) => (
          <span key={i} className={l.bad ? "is-bad" : l.muted ? "is-muted" : undefined} data-raw>
            {l.text}
          </span>
        ))}
      </div>
    </div>
  );
}

/** "At a time" (a time of day) or "Every N minutes", on the days chosen, and the switch. */
export function ClockTrigger({ trigger, onChange, saved = null }) {
  const every = isClockEvery(trigger);
  // No days chosen is every day (server/designer.js checkClock).
  const days = Array.isArray(trigger.days) && trigger.days.length ? trigger.days : ALL_DAYS;
  // Off until someone switches it on (a schedule saved before the switch existed too).
  const armed = trigger.armed === true;
  const put = (patch) => onChange({ type: "clock", at: every ? null : (trigger.at ?? "09:00"), every: every ? (Number(trigger.every) || 0) : null, days: Array.isArray(trigger.days) ? trigger.days : [], armed, ...patch });
  const when = every ? `every ${minutesWords(trigger.every)}` : `at ${trigger.at || "…"}`;
  return (
    <div className="dz-block dw-trigger">
      <div className="dz-block-head">
        <AlarmClock size={14} aria-hidden="true" /> Starts on the clock
        <small>On the platform's clock, on the days chosen.</small>
      </div>
      <div className="dw-trigger-row">
        <div className="seg seg-mini dz-seg" role="group" aria-label="How it repeats">
          <button type="button" aria-pressed={!every} onClick={() => every && put({ at: trigger.at || "09:00", every: null })}>
            At a time
          </button>
          <button type="button" aria-pressed={every} onClick={() => !every && put({ every: 60, at: null })}>
            Every N minutes
          </button>
        </div>
        {every ? (
          <span className="dw-num">
            <span>every</span>
            <input type="number" min="5" max="1440" step="5" value={trigger.every || ""} onChange={(e) => put({ every: Math.max(0, Math.round(Number(e.target.value) || 0)) })} aria-label="Minutes between runs" />
            <span>min</span>
          </span>
        ) : (
          <input className="dw-time" type="time" value={trigger.at ?? ""} onChange={(e) => put({ at: e.target.value })} aria-label="Time it starts" />
        )}
        {every && (
          <div className="dv-presets" role="group" aria-label="Every: quick choices">
            {EVERY.map((m) => (
              <button key={m} type="button" className="dv-preset" aria-pressed={Number(trigger.every) === m} onClick={() => put({ every: m })}>
                {everyLabel(m)}
              </button>
            ))}
          </div>
        )}
      </div>
      <DayChips days={days} onChange={(d) => put({ days: d.length === ALL_DAYS.length ? [] : d })} />
      <ArmedSwitch armed={armed} onChange={(a) => put({ armed: a })} onText={`On: it starts ${when}, ${daysWords(days)}.`} />
      {saved && <TriggerStatus saved={saved} kind="clock" />}
    </div>
  );
}

// ---------- when something happens ----------
const prefixOf = (type) => String(type).split(".")[0];

/** Every kind of event, by module, searchable; any number chosen (a whole module as "module.*"). */
function EventPicker({ events, selected, onToggle, onClose }) {
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = events.filter((e) => words.every((w) => `${e.title} ${e.description ?? ""} ${e.module} ${e.type}`.toLowerCase().includes(w)));
  const groups = [...shown.reduce((m, e) => m.set(e.module, [...(m.get(e.module) ?? []), e]), new Map())].sort(([a], [b]) => a.localeCompare(b));
  const nav = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
    const items = [...e.currentTarget.querySelectorAll("[data-pick]")];
    const at = items.indexOf(document.activeElement);
    if (!items.length || (at < 0 && e.key !== "ArrowDown")) return;
    e.preventDefault();
    const next = e.key === "ArrowDown" ? Math.min(items.length - 1, at + 1) : at - 1;
    if (next < 0) e.currentTarget.querySelector("input[type=search]")?.focus();
    else items[next].focus();
  };
  return (
    <div className="dw-picker" onKeyDown={nav}>
      <label className="dw-picker-search">
        <Search size={14} aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an event: email, incident, approval, mission…" aria-label="Find a kind of event" maxLength={80} autoFocus />
        <small>
          {shown.length} of {events.length}
        </small>
      </label>
      <div className="dw-picker-list">
        {groups.map(([module, items]) => {
          const prefixes = [...new Set(items.map((e) => prefixOf(e.type)))];
          const all = prefixes.length === 1 ? `${prefixes[0]}.*` : null;
          return (
            <div key={module} className="dw-picker-group" role="group" aria-label={module}>
              <span className="dw-picker-module">{module}</span>
              {all && !q && (
                <button type="button" data-pick className={`dw-picker-item is-all${selected.includes(all) ? " is-on" : ""}`} aria-pressed={selected.includes(all)} onClick={() => onToggle(all)}>
                  <span className="dw-picker-check" aria-hidden="true">
                    {selected.includes(all) && <Check size={12} />}
                  </span>
                  <span className="dw-picker-text">
                    <strong>Anything in {module}</strong>
                    <small>Every kind of {module} event, including new ones</small>
                  </span>
                </button>
              )}
              {items.map((e) => {
                const on = selected.includes(e.type);
                return (
                  <button key={e.type} type="button" data-pick className={`dw-picker-item${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => onToggle(e.type)}>
                    <span className="dw-picker-check" aria-hidden="true">
                      {on && <Check size={12} />}
                    </span>
                    <span className="dw-picker-text">
                      <strong>{e.title}</strong>
                      {e.description && <small>{e.description}</small>}
                    </span>
                    <span className="dw-event-stat">{e.count ? `${e.count.toLocaleString("en-US")} so far` : "none yet"}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
        {!shown.length && <p className="dz-muted dw-picker-none">No event matches “{q}”.</p>}
      </div>
      <div className="dw-picker-foot">
        <button type="button" className="btn-small" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}

/** "When something happens": the kinds of event, the conditions on its details, runs an hour, the switch. */
export function EventTrigger({ trigger, onChange, saved = null }) {
  const catalog = useEventCatalog();
  const listId = useId();
  const types = trigger.events ?? [];
  const where = trigger.where ?? [];
  const perHour = trigger.perHour ?? 20;
  const armed = trigger.armed === true;
  const [adding, setAdding] = useState(!types.length);
  const [typed, setTyped] = useState("");
  const addRef = useRef(null);
  // Closing the picker gives the focus back to the button that opened it.
  const closePicker = () => {
    setAdding(false);
    requestAnimationFrame(() => addRef.current?.focus());
  };
  const put = (patch) => onChange({ type: "event", at: null, events: types, where, perHour, armed, ...patch });
  const chosen = chosenEvents(trigger, catalog.list);
  const fields = [...new Map(chosen.flatMap((e) => e.fields).map((f) => [f.key, f])).values()];
  const fieldOf = (key) => fields.find((f) => f.key === key) ?? null;
  const sample = (key) => chosen.map((e) => e.sample?.[key]).find((v) => v !== undefined && v !== null && typeof v !== "object");
  const preset = presetOf(trigger);
  const suggest = [...(preset?.suggest ?? []).map((k) => fieldOf(k) ?? { key: k, label: k.charAt(0).toUpperCase() + k.slice(1), type: "text" }), ...fields].filter((f, i, all) => all.findIndex((x) => x.key === f.key) === i && !where.some((c) => c.field === f.key)).slice(0, 6);
  const setCond = (i, patch) => put({ where: where.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const addCond = (f) => {
    put({ where: [...where, { field: f?.key ?? "", op: f?.type === "number" ? "greater" : f?.type === "boolean" ? "equals" : f ? "contains" : "equals", value: "" }] });
    requestAnimationFrame(() => document.getElementById(`${listId}-${f ? "v" : "f"}${where.length}`)?.focus());
  };
  const nameOf = (t) => {
    const e = catalog.byType.get(t);
    if (e) return e.title;
    if (t.endsWith(".*")) return `Anything in ${catalog.list?.find((x) => prefixOf(x.type) === t.slice(0, -2))?.module ?? t.slice(0, -2)}`;
    return t;
  };
  return (
    <div className="dz-block dw-trigger">
      <div className="dz-block-head">
        <Zap size={14} aria-hidden="true" /> Starts when something happens
        <small>Anywhere on the platform: each event that matches starts one run of this process, with the event's details.</small>
      </div>
      <div className="dw-events">
        {types.map((t) => {
          const e = catalog.byType.get(t);
          return (
            <span key={t} className={`dw-event-chip${catalog.list && !e && !t.endsWith(".*") ? " is-unknown" : ""}`}>
              <span>
                <strong>{nameOf(t)}</strong>
                <small>
                  {e ? `${e.module}${e.count ? ` · ${e.count.toLocaleString("en-US")} so far` : " · none yet"}${e.last ? ` · last ${timeOfDay(e.last)}` : ""}` : t.endsWith(".*") ? "every kind of event of this module" : catalog.list ? "not in the catalogue" : t}
                </small>
                {e?.dropped > 0 && <em title="Held back because too many came at once (or one process kept starting another)">{e.dropped.toLocaleString("en-US")} held back</em>}
              </span>
              <button type="button" aria-label={`Remove “${nameOf(t)}”`} title="Remove" onClick={() => put({ events: types.filter((x) => x !== t) })}>
                <X size={13} aria-hidden="true" />
              </button>
            </span>
          );
        })}
        <button ref={addRef} type="button" className="btn-small" aria-expanded={adding} onClick={() => setAdding(!adding)}>
          <Plus size={13} aria-hidden="true" /> {types.length ? "Add or remove" : "Choose what starts it"}
        </button>
      </div>
      {adding &&
        (catalog.list ? (
          <EventPicker events={catalog.list} selected={types} onToggle={(t) => put({ events: types.includes(t) ? types.filter((x) => x !== t) : [...types, t] })} onClose={closePicker} />
        ) : catalog.error ? (
          <div className="dw-manual">
            <p className="dz-muted">{catalog.missing ? "The catalogue of events comes with the platform's next update: type the kind of event meanwhile." : `The catalogue of events can't be read right now (${catalog.error.message}): type the kind of event.`}</p>
            <div className="dw-manual-row">
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="email.received, or monitoring.* for all of a module's" maxLength={80} aria-label="Kind of event" />
              <button
                type="button"
                className="btn-small"
                disabled={!isEventType(typed.trim()) || types.includes(typed.trim())}
                onClick={() => {
                  put({ events: [...types, typed.trim()] });
                  setTyped("");
                }}
              >
                Add
              </button>
            </div>
          </div>
        ) : (
          <p className="dz-muted">
            <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading the catalogue of events…
          </p>
        ))}
      <div className="dw-conds">
        <div className="dw-conds-head">
          <Filter size={13} aria-hidden="true" /> {where.length ? "Only when" : "Every such event starts it"}
          <small>{where.length ? "Every condition must hold." : "Add a condition to start only for some of them."}</small>
        </div>
        {where.map((c, i) => {
          const known = fieldOf(c.field);
          return (
            <div key={i} className="dw-cond-row">
              <input id={`${listId}-f${i}`} list={listId} value={c.field} onChange={(e) => setCond(i, { field: e.target.value.trim() })} placeholder="detail, e.g. subject" maxLength={120} aria-label={`Condition ${i + 1}: the detail it checks`} title={known ? known.label : undefined} />
              <select value={c.op} onChange={(e) => setCond(i, { op: e.target.value, ...(NO_VALUE_OPS.has(e.target.value) ? { value: "" } : {}) })} aria-label={`Condition ${i + 1}: how it compares`}>
                {EVENT_OPERATORS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              {NO_VALUE_OPS.has(c.op) ? (
                <span className="dw-cond-none" />
              ) : (
                <input id={`${listId}-v${i}`} value={c.value ?? ""} onChange={(e) => setCond(i, { value: e.target.value })} placeholder={c.op === "in" ? "a, b, c" : sample(c.field) !== undefined ? `e.g. ${String(sample(c.field)).slice(0, 40)}` : "value"} maxLength={300} aria-label={`Condition ${i + 1}: the value`} />
              )}
              <button type="button" className="icon-link" title="Remove the condition" aria-label={`Remove condition ${i + 1}`} onClick={() => put({ where: where.filter((_, j) => j !== i) })}>
                <Trash size={14} aria-hidden="true" />
              </button>
            </div>
          );
        })}
        <datalist id={listId}>
          {fields.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
          {ENVELOPE_FIELDS.filter((f) => !fields.some((x) => x.key === f.key)).map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </datalist>
        {where.length < 10 && (
          <div className="dw-quick" role="group" aria-label="Add a condition">
            {suggest.map((f) => (
              <button key={f.key} type="button" className="dp-chip" onClick={() => addCond(f)}>
                <Plus size={11} aria-hidden="true" /> {f.label}
              </button>
            ))}
            <button type="button" className="link-button" onClick={() => addCond(null)}>
              {suggest.length ? "Another detail" : "Add a condition"}
            </button>
          </div>
        )}
      </div>
      <div className="dw-trigger-row">
        <span className="dw-num">
          <span>Start at most</span>
          <input type="number" min="1" max="120" step="1" value={perHour || ""} onChange={(e) => put({ perHour: Math.max(0, Math.min(120, Math.round(Number(e.target.value) || 0))) })} aria-label="Most runs an hour" />
          <span>runs an hour</span>
        </span>
        <small className="dz-hint">A guard against a flood of events: beyond it, no more runs start that hour.</small>
      </div>
      <ArmedSwitch armed={armed} onChange={(a) => put({ armed: a })} onText={`On: ${types.length ? "each matching event starts a run" : "choose what starts it"}, at most ${perHour} an hour.`} />
      {saved && <TriggerStatus saved={saved} kind="event" nameOf={(t) => catalog.byType.get(t)?.title ?? t} />}
      <div className="dw-ph" aria-label="What its steps can use">
        <span>Its steps can use</span>
        {EVENT_PLACEHOLDERS.map((p) => (
          <code key={p.key} title={p.label}>{`{${p.key}}`}</code>
        ))}
        {fields.map((f) => (
          <code key={f.key} title={`${f.label}${sample(f.key) !== undefined ? ` · e.g. ${String(sample(f.key)).slice(0, 60)}` : ""}`}>{`{record.${f.key}}`}</code>
        ))}
        {!fields.length && <small>and {"{record.<detail>}"} for each detail of the event.</small>}
      </div>
    </div>
  );
}
