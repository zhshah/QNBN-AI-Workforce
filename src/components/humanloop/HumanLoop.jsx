// Human in the loop: whatever waits for a person, who has been alerted and what comes next. Three pages: the queue (take
// an item, hand an email to the agents, mark it resolved, escalate it now), the escalation rules (who is alerted, on
// which channels and after how long: administrators) and the channels (on or off, and whether each reaches people now).
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Clock3, ExternalLink, Hand, LoaderCircle, Plus, Repeat2, RotateCcw, Save, Search, Send, ShieldCheck, Trash2, TriangleAlert, Undo2, UserCheck } from "lucide-react";
import { api } from "../../api.js";
import { can, useAccess, visibleTabs } from "../access/accessStore.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import { Lead, Note, num } from "../agentic/agenticKit.jsx";
import { HUMANLOOP_TABS } from "../shell/nav.js";
import { AttemptMark, CaseActions, CHANNEL_LABEL, ChannelIcon, KIND_LABEL, KindIcon, nowLine, STATUS_TONE, useHumanLoop, waited } from "./parts.jsx";
import PersonPhoto from "./PersonPhoto.jsx";
import { APPROVER, CHANNEL_KEYS, channelsFor, draftOf, isDirty, listWords, MAX_MINUTES, MAX_STEPS, minutesWords, namesOf, nomineesOf, peopleFrom, personFor, problems, reachNotes, ROLE_HINT, ROLE_ORDER, ROLE_WORDS, stepLine, stepNotes, stepsFor, summary, whole } from "./ruleWords.js";
import "../agentic/agentic.css";
import "./humanloop.css";

const FILTERS = [
  { id: "open", label: "Open" },
  { id: "email", label: "Emails" },
  { id: "approval", label: "Approvals" },
  { id: "mission", label: "Missions" },
  { id: "all", label: "All, with resolved" },
];
const OPEN = new Set(["waiting", "taken", "handing", "handed"]);

// ---------- the queue ----------

/** The ladder for an item: each step's people and channels, the steps already run and the one that comes next. */
function Ladder({ c }) {
  return (
    <ol className="hl-ladder" aria-label="Escalation ladder">
      {c.ladder.map((s) => {
        const next = c.status === "waiting" && s.index === Math.min(c.level, c.levels - 1) && c.nextAt;
        return (
          <li key={s.index} className={s.done ? "is-done" : next ? "is-next" : ""}>
            <span className="hl-step-n">{s.index + 1}</span>
            <span className="hl-step-body">
              <b>{s.people.join(" or ") || s.role}</b>
              <small>
                {s.role} ·{" "}
                {s.channels.map((ch) => (
                  <i key={ch} title={CHANNEL_LABEL[ch]}>
                    <ChannelIcon channel={ch} size={11} />
                  </i>
                ))}
              </small>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Everything that happened, newest first: each alert (who, how, whether it reached them) and the item's milestones. */
function History({ c }) {
  const rows = [
    ...c.attempts.map((a) => ({ key: a.id, at: a.at, clock: a.clock, attempt: a })),
    ...c.timeline.filter((t) => t.type !== "opened").map((t, i) => ({ key: `t${i}`, at: t.at, clock: t.clock, note: t })),
  ].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  return (
    <ol className="hl-history">
      {rows.map((r) =>
        r.attempt ? (
          <li key={r.key}>
            <time>{r.clock}</time>
            <AttemptMark a={r.attempt} />
            <span>
              <b>
                {r.attempt.channel ? <ChannelIcon channel={r.attempt.channel} size={12} /> : null} {r.attempt.reminder ? "Reminder to " : ""}
                {r.attempt.person.name}
              </b>{" "}
              {r.attempt.role && r.attempt.role !== "taken" ? <small>({r.attempt.role === "owner" ? "first responder" : r.attempt.role})</small> : null}
              {r.attempt.detail ? <small> · {r.attempt.detail}</small> : null}
            </span>
          </li>
        ) : (
          <li key={r.key} className={`is-${r.note.type}`}>
            <time>{r.clock}</time>
            <UserCheck size={13} className="hl-mark is-info" aria-hidden="true" />
            <span>{r.note.text}</span>
          </li>
        ),
      )}
    </ol>
  );
}

function CaseCard({ c, focused, onChanged, onNavigate, onOpenWorkflow, onOpenDetail }) {
  const [open, setOpen] = useState(focused);
  useEffect(() => {
    if (focused) setOpen(true);
  }, [focused]);
  const openSource = () => {
    if (c.source.type === "mission") onOpenWorkflow?.(c.source.id);
    else if (c.source.type === "inbound") onOpenDetail?.({ kind: "inbound", id: c.source.id });
    else onNavigate?.("access", "agents");
  };
  const missions = c.handed?.missionIds ?? [];
  return (
    <article id={`hl-${c.id}`} className={`aur-card hl-case is-${c.status}${focused ? " is-focus" : ""}`}>
      <header className="hl-case-head">
        <span className={`hl-kind is-${c.kind}`}>
          <KindIcon kind={c.kind} size={12} /> {KIND_LABEL[c.kind]}
        </span>
        <span className={`chip chip-${STATUS_TONE[c.status]}`}>{c.statusLabel}</span>
        <span className="hl-age">
          <Clock3 size={12} aria-hidden="true" /> {c.clock} · {c.status === "resolved" ? "resolved" : `waiting ${waited(c.minutes)}`}
        </span>
        <code>{c.id}</code>
      </header>
      <h3>{c.title}</h3>
      <div className="hl-why">
        {c.agent && <Avatar look={agentLook(c.agent)} />}
        <p>
          <b>{c.agent?.name ?? "The agents"}</b> · {c.why}
          {c.detail && c.detail !== c.why ? <small>{c.detail}</small> : null}
        </p>
      </div>
      {c.status !== "resolved" && <Ladder c={c} />}
      <p className={`hl-now is-${c.status}`}>{nowLine(c)}</p>
      {(missions.length > 0 || c.handed?.threadId) && (
        <p className="hl-links">
          {missions.map((id) => (
            <button key={id} type="button" className="link-button" onClick={() => onOpenWorkflow?.(id)}>
              <ExternalLink size={11} aria-hidden="true" /> {id}
            </button>
          ))}
          {c.handed?.threadId && (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                sessionStorage.setItem("orc.thread", c.handed.threadId);
                onNavigate?.("orchestrator");
              }}
            >
              <ExternalLink size={11} aria-hidden="true" /> The plan · {c.handed.threadId}
            </button>
          )}
        </p>
      )}
      <footer className="hl-case-foot">
        <CaseActions c={c} onDone={onChanged} withNote />
        <span className="hl-case-tools">
          <button type="button" className="link-button" onClick={openSource}>
            Open the {KIND_LABEL[c.kind].toLowerCase()}
          </button>
          <button type="button" className="link-button" onClick={() => setOpen((x) => !x)} aria-expanded={open}>
            {open ? "Hide" : "Show"} the alerts ({c.attempts.filter((a) => a.channel).length})
          </button>
        </span>
      </footer>
      {open && <History c={c} />}
    </article>
  );
}

function Queue({ data, focus, refresh, onNavigate, onOpenWorkflow, onOpenDetail }) {
  const [filter, setFilter] = useState("open");
  const list = useMemo(() => {
    const cases = data.cases;
    if (filter === "all") return cases;
    if (filter === "open") return cases.filter((c) => OPEN.has(c.status));
    return cases.filter((c) => c.kind === filter && OPEN.has(c.status));
  }, [data.cases, filter]);
  useEffect(() => {
    if (!focus) return;
    const t = setTimeout(() => document.getElementById(`hl-${focus}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
    return () => clearTimeout(t);
  }, [focus]);
  const focusIsResolved = focus && data.cases.find((c) => c.id === focus)?.status === "resolved";
  useEffect(() => {
    if (focusIsResolved) setFilter("all");
  }, [focusIsResolved]);
  return (
    <>
      <div className="hl-filters" role="tablist" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? "is-on" : undefined} onClick={() => setFilter(f.id)}>
            {f.label}
            {f.id !== "all" ? <i>{data.cases.filter((c) => OPEN.has(c.status) && (f.id === "open" || c.kind === f.id)).length}</i> : null}
          </button>
        ))}
      </div>
      {list.length ? (
        <div className="hl-cases">
          {list.map((c) => (
            <CaseCard key={c.id} c={c} focused={c.id === focus} onChanged={refresh} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} onOpenDetail={onOpenDetail} />
          ))}
        </div>
      ) : (
        <Note>{filter === "all" ? "Nothing has waited for a person yet." : "Nothing waits for a person here. An email the agents cannot take on, an approval or a mission that stops comes here, and its named person is alerted."}</Note>
      )}
    </>
  );
}

// ---------- the rules ----------

let stepSeq = 0;
// Each step keeps an ID of its own while it is edited (moved, removed), never sent to the server.
const withIds = (draft) => ({ ...draft, steps: draft.steps.map((s) => ({ ...s, id: `s${++stepSeq}` })) });
const channelOff = (key, data) => data.channels.find((ch) => ch.key === key)?.on === false;
const reaches = (p, key) => (key === "teams" ? p.teams : key === "email" ? p.email : key === "call" ? p.call : p.phone);
const toggled = (list, key) => CHANNEL_KEYS.filter((k) => (k === key ? !list.includes(k) : list.includes(k)));
const reachOf = (p) => [p.teams && "Teams", p.email && "email", p.call ? "calls" : p.phone && "texts"].filter(Boolean).join(", ");
const savedAt = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/**
 * Who a rule names, found by typing: colleagues in Microsoft Entra ID by name, account, job title or department (the app's
 * directory, then Graph for anyone newer) and the organisation's own people. Without a search it offers the people the
 * Teams app reaches first. `onChange(ref, person)` gives whoever was picked from a search too, until the page's own list
 * (read every few seconds) has them.
 */
function PersonSelect({ value, onChange, people, approver, disabled, label, autoFocus = false, onCancel = null }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState(null);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef(null);
  const listId = useId();
  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) {
      setFound(null);
      return undefined;
    }
    let stale = false;
    setSearching(true);
    const timer = setTimeout(() => {
      api.humanLoopFindPeople(q).then(
        (r) => !stale && setFound(r),
        (e) => !stale && setFound({ people: [], error: e.message }),
      ).finally(() => !stale && setSearching(false));
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [q]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => !box.current?.contains(e.target) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const local = q.length ? people.filter((p) => words.every((w) => [p.name, p.role, p.account].filter(Boolean).join(" ").toLowerCase().includes(w))) : people.slice(0, 8);
  const results = found ? [...found.people, ...local.filter((p) => !found.people.some((f) => f.ref === p.ref))].slice(0, 20) : local.slice(0, 20);
  const none = [{ ref: "", name: "Nobody", none: true }, ...(approver ? [{ ref: APPROVER, name: "The designated approver", role: "Access management › Approvers", none: true }] : [])];
  // Typing puts the matches first, so Enter takes the best one.
  const options = q.length ? [...results, ...none] : [...none, ...results];
  const optionId = (i) => `${listId}-o${i}`;
  const choose = (p) => {
    onChange(p.ref, p.ref && p.ref !== APPROVER ? p : null);
    setOpen(false);
    setQuery("");
  };
  const onKey = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (e.key === "Enter" && open) {
      e.preventDefault();
      if (options[active]) choose(options[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (open) setOpen(false);
      else onCancel?.();
    } else if (e.key === "Tab") setOpen(false);
  };
  return (
    <div className={`hl-person-box${open ? " is-open" : ""}`} ref={box}>
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && options[active] ? optionId(active) : undefined}
        aria-label={`${label}: search people in Microsoft Entra ID`}
        value={query}
        placeholder="Search by name, account, job title or department"
        disabled={disabled}
        autoFocus={autoFocus}
        onFocus={() => {
          setOpen(true);
          setActive(0);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKey}
      />
      {searching ? <LoaderCircle size={14} className="spin hl-person-icon" aria-hidden="true" /> : <Search size={14} className="hl-person-icon" aria-hidden="true" />}
      {open && (
        <ul className="hl-person-list" id={listId} role="listbox" aria-label={label}>
          {options.map((p, i) => (
            <li key={p.ref || "nobody"} id={optionId(i)} role="option" aria-selected={p.ref === value} className={i === active ? "is-active" : undefined} onPointerDown={(e) => e.preventDefault()} onClick={() => choose(p)} onPointerEnter={() => setActive(i)}>
              <span className="hl-option-mark" aria-hidden="true">
                {p.ref === APPROVER ? <ShieldCheck size={14} /> : p.none ? null : <PersonPhoto person={p} size={24} />}
              </span>
              <span className="hl-option-text">
                <strong>{p.name}</strong>
                {!p.none && (
                  <small>
                    {[p.role, p.department, p.account].filter(Boolean).join(" · ") || (p.kind === "contact" ? "The organisation's own people" : "")}
                    {` · ${reachOf(p) || "no channel"}`}
                  </small>
                )}
                {p.none && p.role && <small>{p.role}</small>}
              </span>
            </li>
          ))}
          {q.length >= 2 && !searching && found && !found.people.length && !local.length && <li className="hl-person-empty">Nobody in Microsoft Entra ID matches “{q}”.</li>}
          {found?.graph === "unavailable" && <li className="hl-person-empty">Microsoft Graph couldn't be searched: showing the app's copy of the directory.</li>}
          {found?.error && <li className="hl-person-empty">{found.error}</li>}
          {q.length < 2 && <li className="hl-person-empty">Type two letters or more to search everyone in Microsoft Entra ID.</li>}
        </ul>
      )}
    </div>
  );
}

/** The fix for a missing mobile number, where the warning is: saved at once with the person's contact. */
function PhoneFix({ person, onSaved }) {
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const inputId = useId();
  if (!open)
    return (
      <button type="button" className="link-button hl-fix" data-perm="humanloop.manage" onClick={() => (setOpen(true), setNumber(""), setError(null))}>
        {person.phone ? "Set their number again" : "Add a mobile number"}
      </button>
    );
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.humanLoopPhone(person.ref, number);
      setOpen(false);
      onSaved?.();
    } catch (err) {
      if (!err.denied) setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="hl-phone-fix" onSubmit={save} onKeyDown={(e) => e.key === "Escape" && !busy && setOpen(false)}>
      <label htmlFor={inputId}>{person.name}'s mobile number</label>
      <span className="hl-phone-row">
        <input id={inputId} type="tel" inputMode="tel" autoComplete="off" value={number} onChange={(e) => setNumber(e.target.value)} placeholder="+97455512345" autoFocus />
        <button type="submit" className="aur-btn is-small" disabled={busy || !number.trim()} data-perm="humanloop.manage">
          {busy ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Save size={13} aria-hidden="true" />} Save the number
        </button>
        <button type="button" className="aur-btn is-small is-ghost" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </span>
      <small>Saved at once with their contact (Designer › Contacts): the agents use it whenever they text or call them.</small>
      {error && (
        <small className="hl-fix-error" role="alert">
          {error}
        </small>
      )}
    </form>
  );
}

/** How a person can be reached: the Teams app, an email address and a mobile number; what a step needs and they lack stands out. */
function Reach({ p, needs }) {
  const items = [
    { key: "teams", ok: p.teams, yes: "Teams app", no: "No Teams app", uses: ["teams"] },
    { key: "email", ok: p.email, yes: "Email", no: "No email address", uses: ["email"] },
    { key: "sms", ok: p.phone, yes: p.phoneHint ?? "Mobile number", no: "No mobile number", uses: ["sms", "whatsapp", "call"] },
  ];
  return (
    <ul className="hl-reach-list" aria-label={`How ${p.name} can be reached`}>
      {items.map((x) => (
        <li key={x.key} className={x.ok ? "is-ok" : x.uses.some((c) => needs.includes(c)) ? "is-missing" : "is-off"}>
          <ChannelIcon channel={x.key} size={12} /> {x.ok ? x.yes : x.no}
        </li>
      ))}
    </ul>
  );
}

/**
 * Who the designated approver is now: the people Access management › Approvers names, with the kinds of approval each
 * decides and their photos. Read only by people who may see Access management (anyone else keeps the card's words).
 */
function ApproverPeople() {
  const { me } = useAccess();
  const mayRead = Boolean(me) && ["view.access", "access.manage", "access.agents"].some((permission) => can(permission));
  const [nominees, setNominees] = useState(null);
  useEffect(() => {
    if (!mayRead) return undefined;
    let live = true;
    api.approvers().then(
      (view) => live && setNominees(nomineesOf(view)),
      () => live && setNominees(null),
    );
    return () => {
      live = false;
    };
  }, [mayRead]);
  if (!mayRead || !nominees) return null;
  if (!nominees.length) return <p className="hl-who-note">Nobody is nominated in Access management › Approvers yet.</p>;
  return (
    <ul className="hl-approvers" aria-label="Nominated in Access management › Approvers">
      {nominees.slice(0, 4).map((n) => (
        <li key={n.ref}>
          <PersonPhoto person={n} size={26} />
          <span>
            <b>{n.name}</b>
            <small>{n.kinds.join(", ")}</small>
          </span>
        </li>
      ))}
      {nominees.length > 4 && <li className="hl-approvers-more">and {nominees.length - 4} more</li>}
    </ul>
  );
}

/** One of the rule's three people: who they are, how they can be reached, what is missing (and its fix), and the search to change them. */
function WhoCard({ role, label, rule, draft, data, ctx, manage, onPick, refresh }) {
  const [changing, setChanging] = useState(false);
  const changeButton = useRef(null);
  const backToButton = useRef(false);
  // After a pick (or Keep), keyboard focus goes back to "Choose someone else".
  useEffect(() => {
    if (!backToButton.current) return;
    backToButton.current = false;
    changeButton.current?.focus();
  });
  const stop = () => {
    backToButton.current = true;
    setChanging(false);
  };
  const p = personFor(draft.people[role], ctx);
  const steps = stepsFor(role, draft);
  const needs = channelsFor(role, draft).filter((c) => !channelOff(c, data));
  const notes = reachNotes(p, needs);
  return (
    <li className={`hl-who-card is-${role}${p ? "" : " is-empty"}`}>
      <header className="hl-who-head">
        <span className={`hl-role is-${role}`}>{label}</span>
        <small>{steps.length ? `${steps.length > 1 ? "Steps" : "Step"} ${listWords(steps.map(String))}` : "In no step"}</small>
      </header>
      {p ? (
        <div className="hl-who-person">
          {p.approver ? (
            <span className="hl-who-badge" aria-hidden="true">
              <ShieldCheck size={17} />
            </span>
          ) : (
            <PersonPhoto person={p} size={38} />
          )}
          <span>
            <b>{p.name}</b>
            <small>{p.approver ? "Whoever Access management › Approvers names for that kind of request" : [p.role, p.account].filter(Boolean).join(" · ") || (p.kind === "contact" ? "The organisation's own people" : "")}</small>
          </span>
        </div>
      ) : (
        <p className="hl-who-none">{steps.length ? `Nobody yet: choose someone, or ${steps.length > 1 ? "steps" : "step"} ${listWords(steps.map(String))} can't alert anyone.` : "Nobody yet."}</p>
      )}
      {p?.approver && <ApproverPeople />}
      {p && !p.approver && !p.unknown && <Reach p={p} needs={needs} />}
      {p?.unknown && (
        <p className="hl-who-note is-warn">
          <TriangleAlert size={12} aria-hidden="true" /> <span>Not in the directory now: choose someone else.</span>
        </p>
      )}
      {notes.map((n) => (
        <div key={n.text} className="hl-who-note is-warn">
          <TriangleAlert size={12} aria-hidden="true" /> <span>{n.text}.</span>
          {n.fix === "phone" && manage && <PhoneFix person={p} onSaved={refresh} />}
        </div>
      ))}
      {p && !steps.length && <p className="hl-who-note">No step alerts the {ROLE_WORDS[role]} yet: add one under How and when.</p>}
      {manage &&
        (changing || !p ? (
          <div className="hl-who-pick">
            <PersonSelect
              label={`${label} for ${rule.label}`}
              value={draft.people[role] ?? ""}
              people={data.people}
              approver={rule.kind === "approval" && role === "owner"}
              autoFocus={changing}
              onCancel={p ? stop : null}
              onChange={(ref, person) => {
                onPick(role, ref, person);
                stop();
              }}
            />
            {changing && p && (
              <button type="button" className="link-button" onClick={stop}>
                Keep {p.approver ? "the designated approver" : p.name}
              </button>
            )}
          </div>
        ) : (
          <button type="button" ref={changeButton} className="link-button hl-who-change" onClick={() => setChanging(true)}>
            <Search size={12} aria-hidden="true" /> Choose someone else
          </button>
        ))}
    </li>
  );
}

/** A step on the timeline: when, who and how in words, then (for administrators) its settings and what will not reach its person. */
function StepNode({ i, draft, data, ctx, manage, count, onStep, onMove, onRemove, refresh }) {
  const s = draft.steps[i];
  const line = stepLine(i, draft, ctx);
  const notes = stepNotes(i, draft, ctx);
  const person = personFor(draft.people[s.to], ctx);
  const names = namesOf(draft, ctx);
  const tone = notes.some((n) => n.tone === "bad") ? " is-bad" : notes.length ? " is-warn" : "";
  const nameFor = (role) => {
    const p = personFor(draft.people[role], ctx);
    return !p ? "nobody chosen yet" : p.approver ? "the designated approver" : (names[p.ref] ?? p.name);
  };
  return (
    <li className={`hl-tl-step${tone}`}>
      <span className="hl-tl-dot" aria-hidden="true">
        {i + 1}
      </span>
      <div className="hl-tl-card">
        <p className="hl-tl-line">
          <b>{line.when}</b>
          {line.condition && <span className="hl-tl-if">{line.condition}</span>}
        </p>
        <p className="hl-tl-what">
          {line.action} <span>{line.how}</span>
        </p>
        {manage && (
          <div className="hl-tl-edit">
            <label className="hl-tl-field">
              <span>Who</span>
              <select value={s.to} onChange={(e) => onStep(i, { to: e.target.value })} aria-label={`Step ${i + 1}: who it alerts`}>
                {ROLE_ORDER.map((role) => (
                  <option key={role} value={role}>
                    {data.roles[role]} · {nameFor(role)}
                  </option>
                ))}
              </select>
            </label>
            <label className="hl-tl-field">
              <span>Wait</span>
              <span className="hl-tl-wait">
                <input type="number" inputMode="numeric" min="0" max={MAX_MINUTES} step="1" value={s.after} onChange={(e) => onStep(i, { after: e.target.value })} aria-label={`Step ${i + 1}: minutes to wait ${i === 0 ? "after it starts waiting" : `after step ${i}`}`} />
                <em>min {i === 0 ? "after it starts waiting" : `after step ${i}`}</em>
              </span>
            </label>
            <div className="hl-tl-field">
              <span aria-hidden="true">How</span>
              <span className="hl-channel-picks" role="group" aria-label={`Step ${i + 1}: channels`}>
                {data.channels.map((ch) => {
                  const on = s.channels.includes(ch.key);
                  const missing = on && person && !person.approver && !person.unknown && !reaches(person, ch.key);
                  const off = channelOff(ch.key, data);
                  return (
                    <button
                      key={ch.key}
                      type="button"
                      aria-pressed={on}
                      className={[on && "is-on", off && "is-off", missing && "is-missing"].filter(Boolean).join(" ") || undefined}
                      title={`${ch.label}${off ? ": switched off on the Channels page" : missing ? `: can't reach ${person.name}` : ""}`}
                      onClick={() => onStep(i, { channels: toggled(s.channels, ch.key) })}
                    >
                      <ChannelIcon channel={ch.key} size={12} /> {ch.label.replace("Microsoft ", "")}
                    </button>
                  );
                })}
              </span>
            </div>
            <span className="hl-tl-tools">
              <button type="button" className="hl-icon" disabled={i === 0} onClick={() => onMove(i, -1)} aria-label={`Move step ${i + 1} earlier`} title="Earlier">
                <ArrowUp size={13} />
              </button>
              <button type="button" className="hl-icon" disabled={i === count - 1} onClick={() => onMove(i, 1)} aria-label={`Move step ${i + 1} later`} title="Later">
                <ArrowDown size={13} />
              </button>
              <button type="button" className="hl-icon" disabled={count === 1} onClick={() => onRemove(i)} aria-label={`Remove step ${i + 1}`} title="Remove the step">
                <Trash2 size={13} />
              </button>
            </span>
          </div>
        )}
        {notes.length > 0 && (
          <ul className="hl-tl-notes">
            {notes.map((n) => (
              <li key={n.text} className={`is-${n.tone}`}>
                <TriangleAlert size={12} aria-hidden="true" /> <span>{n.text}.</span>
                {n.fix === "phone" && manage && person && <PhoneFix person={person} onSaved={refresh} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

/** "Use the same people as" another rule: its saved people, chosen and then copied (a select alone acts on every arrow key). */
function CopyPeople({ others, onCopy }) {
  const [from, setFrom] = useState("");
  const id = useId();
  return (
    <span className="hl-copy">
      <label htmlFor={id}>Use the same people as</label>
      <select id={id} value={from} onChange={(e) => setFrom(e.target.value)}>
        <option value="">another rule…</option>
        {others.map((r) => (
          <option key={r.kind} value={r.kind}>
            {r.label}
          </option>
        ))}
      </select>
      <button type="button" className="aur-btn is-small is-ghost" disabled={!from} onClick={() => (onCopy(from), setFrom(""))}>
        Copy
      </button>
    </span>
  );
}

/**
 * One escalation rule as a flow: what it is for and the whole of it in one sentence, then who takes part (three people,
 * each with how they can be reached and the fix for what is missing) and how and when they are alerted (a timeline of
 * steps). Changes stay a draft until Save; Discard goes back to what is saved.
 */
function RuleCard({ rule, data, others, refresh }) {
  useAccess();
  const manage = can("humanloop.manage");
  const [draft, setDraft] = useState(() => withIds(draftOf(rule)));
  const [extra, setExtra] = useState({});
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [copied, setCopied] = useState(null);
  const stamp = `${rule.updatedAt ?? ""}|${rule.custom}|${JSON.stringify(rule.people)}`;
  useEffect(() => {
    setDraft(withIds(draftOf(rule)));
    setCopied(null);
  }, [stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  const ctx = { people: data.people, channels: data.channels, extra, saved: Object.values(rule.people) };
  const dirty = isDirty(draft, draftOf(rule));
  const blockers = problems(draft);
  const headId = `hl-rule-${rule.kind}`;
  const set = (patch) => {
    setDone(null);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const setStep = (i, patch) => set({ steps: draft.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const move = (i, by) => {
    const steps = [...draft.steps];
    const [s] = steps.splice(i, 1);
    steps.splice(i + by, 0, s);
    set({ steps });
  };
  const addStep = () => {
    const last = draft.steps.at(-1)?.to ?? "owner";
    const to = ROLE_ORDER[Math.min(ROLE_ORDER.indexOf(last) + 1, ROLE_ORDER.length - 1)];
    set({ steps: [...draft.steps, { id: `s${++stepSeq}`, after: 15, to, channels: ["teams", "email"] }] });
  };
  const pick = (role, ref, person) => {
    if (person) setExtra((x) => ({ ...x, [person.ref]: person }));
    set({ people: { ...draft.people, [role]: ref } });
  };
  const copyFrom = (kind) => {
    const source = others.find((r) => r.kind === kind);
    if (!source) return;
    const { people, kept } = peopleFrom(source, rule.kind);
    const next = { ...draft.people, ...people };
    set({ people: next });
    setCopied({ from: source.label, kept, same: ROLE_ORDER.every((role) => (next[role] ?? "") === (draft.people[role] ?? "")) });
  };
  const run = async (what, work) => {
    setBusy(what);
    setError(null);
    try {
      await work();
      setDone(what);
      refresh();
    } catch (e) {
      if (!e.denied) setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const save = () => run("saved", () => api.humanLoopRule(rule.kind, { enabled: draft.enabled, people: draft.people, steps: draft.steps.map((s) => ({ after: Number(s.after), to: s.to, channels: s.channels })), repeat: Number(draft.repeat), remind: Number(draft.remind) }));
  const reset = () => run("reset", () => api.humanLoopResetRule(rule.kind));
  const discard = () => {
    setDraft(withIds(draftOf(rule)));
    setError(null);
    setCopied(null);
    setDone(null);
  };
  const repeat = whole(draft.repeat) ? Number(draft.repeat) : 0;
  const remind = whole(draft.remind) ? Number(draft.remind) : 0;
  const state = busy ? { tone: "info", text: busy === "saved" ? "Saving…" : "Going back to the defaults…" } : dirty ? (blockers.length ? { tone: "bad", text: `Before saving: ${blockers[0]}${blockers.length > 1 ? ` (and ${blockers.length - 1} more)` : ""}` } : { tone: "warn", text: "Unsaved changes" }) : done === "saved" ? { tone: "ok", text: "Saved" } : done === "reset" ? { tone: "ok", text: "Back to the edition's defaults" } : null;
  return (
    <section className={`aur-card hl-rule${dirty ? " is-dirty" : ""}${draft.enabled ? "" : " is-off"}`} aria-labelledby={headId}>
      <header className="aur-card-head hl-rule-head">
        <span className={`hl-rule-icon is-${rule.kind}`} aria-hidden="true">
          <KindIcon kind={rule.kind} size={16} />
        </span>
        <div>
          <h2 id={headId}>{rule.label}</h2>
          <small className="aur-card-sub">{rule.detail}</small>
        </div>
        <span className={`chip chip-${dirty ? "warn" : draft.enabled ? "ok" : "muted"}`}>{dirty ? "Unsaved changes" : draft.enabled ? "On" : "Off"}</span>
        <button type="button" role="switch" aria-checked={draft.enabled} aria-label={`${rule.label}: ${draft.enabled ? "on" : "off"}`} title={manage ? "Switch the rule on or off, then save" : undefined} className="ag-toggle" disabled={!manage} onClick={() => set({ enabled: !draft.enabled })} />
      </header>
      <div className="aur-card-body">
        <p className="hl-summary" aria-live="polite">
          {summary(rule, draft, ctx)}
        </p>

        <section className="hl-part" aria-labelledby={`${headId}-who`}>
          <header className="hl-part-head">
            <span className="hl-part-n" aria-hidden="true">
              1
            </span>
            <div>
              <h3 id={`${headId}-who`}>Who takes part</h3>
              <small>Each person is found in Microsoft Entra ID; their card shows how the alerts can reach them.</small>
            </div>
            {manage && others.length > 0 && <CopyPeople others={others} onCopy={copyFrom} />}
          </header>
          {copied && (
            <p className="hl-copied" role="status">
              {copied.same ? `This rule already has the same people as ${copied.from}` : `The people of ${copied.from} are copied here`}
              {copied.kept.length ? `, except the ${listWords(copied.kept.map((r) => ROLE_WORDS[r]))}: the designated approver stays with approvals` : ""}.{copied.same ? "" : " Save to keep them."}
            </p>
          )}
          <ul className="hl-who-cards">
            {ROLE_ORDER.map((role) => (
              <WhoCard key={role} role={role} label={data.roles[role]} rule={rule} draft={draft} data={data} ctx={ctx} manage={manage} onPick={pick} refresh={refresh} />
            ))}
          </ul>
        </section>

        <section className="hl-part" aria-labelledby={`${headId}-how`}>
          <header className="hl-part-head">
            <span className="hl-part-n" aria-hidden="true">
              2
            </span>
            <div>
              <h3 id={`${headId}-how`}>How and when</h3>
              <small>One step at a time until someone takes it; each step waits after the one before it.</small>
            </div>
          </header>
          <ol className="hl-timeline">
            {draft.steps.map((s, i) => (
              <StepNode key={s.id} i={i} draft={draft} data={data} ctx={ctx} manage={manage} count={draft.steps.length} onStep={setStep} onMove={move} onRemove={(j) => set({ steps: draft.steps.filter((_, k) => k !== j) })} refresh={refresh} />
            ))}
            {manage && draft.steps.length < MAX_STEPS && (
              <li className="hl-tl-add">
                <button type="button" className="link-button" onClick={addStep}>
                  <Plus size={13} aria-hidden="true" /> Add a step
                </button>
              </li>
            )}
            <li className="hl-tl-step hl-tl-end">
              <span className="hl-tl-dot" aria-hidden="true">
                <Repeat2 size={13} />
              </span>
              <div className="hl-tl-card">
                <p className="hl-tl-line">
                  <b>Still nobody?</b>
                </p>
                <p className="hl-tl-what">{repeat ? `The last step runs again every ${minutesWords(repeat)} until someone takes it (12 times at most).` : "Nothing more is sent: it stays at the top of Waiting for people until someone takes it."}</p>
                {manage && (
                  <label className="hl-tl-field is-inline">
                    <span>Repeat the last step every</span>
                    <span className="hl-tl-wait">
                      <input type="number" inputMode="numeric" min="0" max={MAX_MINUTES} step="1" value={draft.repeat} onChange={(e) => set({ repeat: e.target.value })} aria-label="Repeat the last step every how many minutes (0: don't repeat)" />
                      <em>min · 0: don't repeat</em>
                    </span>
                  </label>
                )}
              </div>
            </li>
            <li className="hl-tl-step hl-tl-end is-taken">
              <span className="hl-tl-dot" aria-hidden="true">
                <Hand size={13} />
              </span>
              <div className="hl-tl-card">
                <p className="hl-tl-line">
                  <b>Once someone takes it</b>
                </p>
                <p className="hl-tl-what">The ladder stops. {remind ? `If it's still open after ${minutesWords(remind)}, whoever took it is reminded by Teams and email.` : "Nobody is reminded later."}</p>
                {manage && (
                  <label className="hl-tl-field is-inline">
                    <span>Remind them after</span>
                    <span className="hl-tl-wait">
                      <input type="number" inputMode="numeric" min="0" max={MAX_MINUTES} step="1" value={draft.remind} onChange={(e) => set({ remind: e.target.value })} aria-label="Remind whoever took it after how many minutes (0: no reminder)" />
                      <em>min · 0: no reminder</em>
                    </span>
                  </label>
                )}
              </div>
            </li>
          </ol>
        </section>

        {error && <Note tone="bad">{error}</Note>}
        <footer className="hl-rule-foot">
          {manage ? (
            <>
              <button type="button" className="aur-btn is-small" disabled={!dirty || Boolean(busy) || blockers.length > 0} onClick={save} data-perm="humanloop.manage">
                {busy === "saved" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Save size={13} aria-hidden="true" />} Save
              </button>
              <button type="button" className="aur-btn is-small is-ghost" disabled={!dirty || Boolean(busy)} onClick={discard}>
                <Undo2 size={13} aria-hidden="true" /> Discard changes
              </button>
              {rule.custom && (
                <button type="button" className="aur-btn is-small is-ghost" disabled={Boolean(busy)} onClick={reset} data-perm="humanloop.manage">
                  <RotateCcw size={13} aria-hidden="true" /> Back to the defaults
                </button>
              )}
              <span className={`hl-save-state${state ? ` is-${state.tone}` : ""}`} role="status">
                {state?.text ?? ""}
              </span>
            </>
          ) : (
            <small className="aur-muted">Administrators change these rules (Access management: Human in the loop).</small>
          )}
          <small className="aur-muted hl-stamp">{rule.custom ? `Saved by ${rule.updatedBy ?? "an administrator"}${rule.updatedAt ? ` · ${savedAt(rule.updatedAt)}` : ""}` : "The edition's defaults"}</small>
        </footer>
      </div>
    </section>
  );
}

/** The rules page's legend: how a rule works and the three roles, said once. */
function RulesGuide({ data }) {
  const off = data.channels.filter((ch) => ch.on === false);
  return (
    <section className="aur-card hl-guide" aria-labelledby="hl-guide-title">
      <div className="aur-card-body">
        <h2 id="hl-guide-title">How the escalation rules work</h2>
        <p>When something waits for a person, its rule alerts the people it names one step at a time until someone takes it: with one press in Teams or the app, a reply to the alert email, or a yes on the phone call. Taking it stops the ladder.</p>
        <dl className="hl-roles">
          {ROLE_ORDER.map((role) => (
            <div key={role}>
              <dt>
                <span className={`hl-role is-${role}`}>{data.roles[role]}</span>
              </dt>
              <dd>
                {ROLE_HINT[role]}
                {role === "owner" ? ". For approvals, it can be the designated approver (Access management › Approvers)." : "."}
              </dd>
            </div>
          ))}
        </dl>
        <p className="hl-guide-foot">
          {off.length ? `${listWords(off.map((ch) => ch.label))} ${off.length === 1 ? "is" : "are"} switched off on the Channels page, so the steps skip ${off.length === 1 ? "it" : "them"}.` : "Every channel is on (Channels page)."} A mobile number is kept with the person's contact in Designer › Contacts.
        </p>
      </div>
    </section>
  );
}

// ---------- the channels ----------

function Channels({ data, refresh }) {
  useAccess();
  const manage = can("humanloop.manage");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [test, setTest] = useState(null);
  const save = async (input, key) => {
    setBusy(key);
    setError(null);
    try {
      await api.humanLoopSettings(input);
      refresh();
    } catch (e) {
      if (!e.denied) setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const sendTest = async () => {
    setBusy("test");
    setError(null);
    setTest(null);
    try {
      setTest(await api.humanLoopTest());
    } catch (e) {
      if (!e.denied) setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="aur-card hl-channels">
      <header className="aur-card-head">
        <UserCheck size={16} aria-hidden="true" />
        <h2>Escalations</h2>
        <button type="button" role="switch" aria-checked={data.settings.enabled} aria-label="Escalations on or off" className="ag-toggle" disabled={!manage || busy === "all"} onClick={() => save({ enabled: !data.settings.enabled }, "all")} />
        <span className="aur-card-sub">{data.settings.enabled ? "On: people are alerted as the rules say" : "Off: items wait in the queue and nobody is alerted"}</span>
      </header>
      <div className="aur-card-body">
        <ul className="hl-channel-list">
          {data.channels.map((ch) => (
            <li key={ch.key} className={ch.on ? "is-on" : undefined}>
              <span className="hl-channel-icon">
                <ChannelIcon channel={ch.key} size={16} />
              </span>
              <span className="hl-channel-text">
                <b>{ch.label}</b>
                <small>{ch.detail}</small>
              </span>
              <span className={`chip chip-${ch.ready ? "ok" : "muted"}`}>{ch.ready ? "Can reach people" : "Not ready"}</span>
              <button type="button" role="switch" aria-checked={ch.on} aria-label={`${ch.label} on or off`} className="ag-toggle" disabled={!manage || busy === ch.key} onClick={() => save({ channels: { [ch.key]: !ch.on } }, ch.key)} />
            </li>
          ))}
        </ul>
        {error && <Note tone="bad">{error}</Note>}
        <div className="aur-actions">
          <button type="button" className="aur-btn is-small is-ghost" disabled={!manage || busy === "test"} onClick={sendTest} data-perm="humanloop.manage">
            {busy === "test" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />} Send me a test alert
          </button>
          {test && (
            <span className="hl-test">
              {test.results.map((r) => (
                <span key={r.channel} className={r.ok ? "is-ok" : "is-bad"}>
                  <ChannelIcon channel={r.channel} size={12} /> {r.label}: {r.detail}
                </span>
              ))}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------- the page ----------

export default function HumanLoop({ section, onSection, onNavigate, onOpenWorkflow, onOpenDetail }) {
  const { data, error, refresh } = useHumanLoop(10_000);
  const [page, focusId = null] = String(section ?? "queue").split(":");
  const tabs = visibleTabs("humanloop", HUMANLOOP_TABS);
  const tab = tabs.some((t) => t.id === page) ? page : (tabs[0]?.id ?? "queue");
  const focus = page === "case" ? focusId : null;
  if (error && !data) return <Note tone="bad">{error}</Note>;
  if (!data) return <div className="ag-thinking"><span className="aur-orb is-busy" /> Loading…</div>;
  const s = data.stats;
  return (
    <div className="ag-page hl-page">
      <Lead icon={UserCheck} title="Human in the loop" use="Whatever waits for a person reaches a named person, and climbs the ladder until someone takes it.">
        <span className={`aur-badge ${s.waiting ? "is-warn" : "is-ok"}`}>{num(s.waiting)} waiting</span>
        <span className="aur-badge is-info">{num(s.withPeople)} with people</span>
        <span className="aur-badge is-ai">{num(s.withAgents)} handed to the agents</span>
        <span className="aur-badge">{s.medianTakeMinutes == null ? "No item taken today" : `Taken in ${s.medianTakeMinutes} min (median, today)`}</span>
        <span className="aur-badge">
          {num(s.reachedToday)} of {num(s.alertsToday)} alerts reached people today
        </span>
      </Lead>
      {!data.alerts.on && <Note tone="info">{data.alerts.detail}</Note>}
      {!data.settings.enabled && <Note tone="warn">Escalations are off: items wait in the queue and nobody is alerted (Channels).</Note>}
      <nav className="ag-tabs" role="tablist" aria-label="Human in the loop">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => onSection?.(t.id)} title={t.sub}>
            <t.icon size={15} aria-hidden="true" /> {t.label}
            {t.id === "queue" && <i>{num(s.waiting + s.withPeople)}</i>}
          </button>
        ))}
      </nav>
      {tab === "queue" && <Queue data={data} focus={focus} refresh={refresh} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} onOpenDetail={onOpenDetail} />}
      {tab === "rules" && (
        <div className="hl-rules">
          <RulesGuide data={data} />
          {data.rules.map((r) => (
            <RuleCard key={r.kind} rule={r} data={data} others={data.rules.filter((x) => x.kind !== r.kind)} refresh={refresh} />
          ))}
        </div>
      )}
      {tab === "channels" && <Channels data={data} refresh={refresh} />}
    </div>
  );
}

