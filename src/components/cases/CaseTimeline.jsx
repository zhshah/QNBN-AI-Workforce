import { useMemo, useState } from "react";
import { Activity, ArrowRightLeft, ArrowUpRight, BellRing, CircleCheckBig, CirclePlus, ClipboardList, FileText, History, Inbox, LoaderCircle, MessageSquareReply, NotebookPen, Send, ShieldCheck, Siren, Sparkles, StickyNote, Workflow } from "lucide-react";
import { casesApi } from "./casesApi.js";
import { ActorMark, clock, dateKey, day, partyOrg, plural, shortOrg, stamp } from "./casesKit.jsx";

const KINDS = {
  created: { label: "Opened", icon: CirclePlus },
  "message-out": { label: "Sent", icon: Send },
  "message-in": { label: "Received", icon: Inbox },
  commitment: { label: "Request", icon: ClipboardList },
  chase: { label: "Chase", icon: BellRing },
  reply: { label: "Reply", icon: MessageSquareReply },
  handoff: { label: "Hand-off", icon: ArrowRightLeft },
  status: { label: "Status", icon: Activity },
  note: { label: "Note", icon: StickyNote },
  mission: { label: "Mission", icon: Workflow },
  alert: { label: "Alert", icon: Siren },
  record: { label: "Record", icon: FileText },
  verification: { label: "Verification", icon: ShieldCheck },
  closed: { label: "Closed", icon: CircleCheckBig },
};
const FILTERS = [
  { id: "all", label: "Everything" },
  { id: "talk", label: "Messages", kinds: ["message-out", "message-in", "reply", "chase", "commitment"] },
  { id: "work", label: "Work", kinds: ["created", "mission", "handoff", "record", "alert", "status", "verification", "closed"] },
  { id: "notes", label: "Notes", kinds: ["note"] },
];
const BY = { agent: "AI agent", external: "Outside party", person: "Person", system: "System" };
const PAGE = 40;

/** What a reference in an entry opens: a mission, an alert, an AI Orchestrator conversation; others only when the text lacks them. */
function refAction(ref, text, { onNavigate, onOpenWorkflow }) {
  if (!ref) return null;
  if (/^WF-/i.test(ref)) return { label: `Open mission ${ref}`, icon: Workflow, go: () => onOpenWorkflow?.(ref) };
  if (/^AL-/i.test(ref)) return { label: `Open alert ${ref}`, icon: Siren, go: () => onNavigate?.("noc", "alerts") };
  if (/^TH-/i.test(ref))
    return {
      label: "Open the conversation",
      icon: Sparkles,
      go: () => {
        sessionStorage.setItem("orc.thread", ref);
        onNavigate?.("orchestrator");
      },
    };
  return String(text ?? "").includes(ref) ? null : { label: ref };
}

function dayTitle(key, entry, now) {
  const today = dateKey(new Date(now).toISOString());
  const yesterday = dateKey(new Date(now - 86_400_000).toISOString());
  return key === today ? "Today" : key === yesterday ? "Yesterday" : day(entry.at);
}

/** Everything that happened, newest first, in one stream: people, AI agents, outside parties and systems. */
export default function CaseTimeline({ kase, team, now, act, busy, onNavigate, onOpenWorkflow }) {
  const [filter, setFilter] = useState("all");
  const [text, setText] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const parties = useMemo(() => new Map((kase.parties ?? []).map((p) => [p.id, p])), [kase.parties]);
  const entries = useMemo(() => [...(kase.timeline ?? [])].map((e, i) => ({ ...e, i })).sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.i - a.i), [kase.timeline]);
  const kinds = FILTERS.find((f) => f.id === filter)?.kinds ?? null;
  const shown = kinds ? entries.filter((e) => kinds.includes(e.kind)) : entries;
  const page = shown.slice(0, limit);
  const days = [];
  for (const e of page) {
    const key = dateKey(e.at);
    if (days.at(-1)?.key !== key) days.push({ key, items: [] });
    days.at(-1).items.push(e);
  }
  const counts = Object.fromEntries(FILTERS.map((f) => [f.id, f.kinds ? entries.filter((e) => f.kinds.includes(e.kind)).length : entries.length]));
  const addNote = async (e) => {
    e.preventDefault();
    const note = text.trim();
    if (!note) return;
    const result = await act("note", () => casesApi.note(kase.id, note), { ok: "Note added", fail: "The note was not added" });
    if (result) setText("");
  };

  return (
    <section className="cas-panel-card cas-timeline" aria-labelledby="cas-tl-h">
      <header className="cas-card-head">
        <span className="cas-head-icon">
          <History size={15} aria-hidden="true" />
        </span>
        <div className="cas-card-title">
          <h3 id="cas-tl-h">Timeline</h3>
          <p>{plural(entries.length, "entry", "entries")}: people, AI agents, outside parties and systems</p>
        </div>
        <div className="cas-seg is-small" role="radiogroup" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={filter === f.id} onClick={() => (setFilter(f.id), setLimit(PAGE))}>
              {f.label}
              <span className="cas-seg-count">{counts[f.id]}</span>
            </button>
          ))}
        </div>
      </header>
      <form className="cas-note-box" onSubmit={addNote}>
        <NotebookPen size={15} aria-hidden="true" className="cas-note-icon" />
        <label className="cas-sr" htmlFor="cas-note">
          A note for the team
        </label>
        <textarea
          id="cas-note"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={1}
          maxLength={2000}
          placeholder="Add a note for the team: a call, a decision, what you agreed…"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) addNote(e);
          }}
        />
        <button type="submit" className="btn-secondary cas-btn-sm" disabled={!text.trim() || busy === "note"} data-perm="view.operations">
          {busy === "note" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : null} Add note
        </button>
      </form>
      {page.length ? (
        days.map(({ key, items }) => (
          <div key={key} className="cas-tl-day">
            <h4 className="cas-tl-date">{dayTitle(key, items[0], now)}</h4>
            <ol className="cas-tl-list">
              {items.map((e) => {
                const K = KINDS[e.kind] ?? KINDS.status;
                const Icon = K.icon;
                const party = e.partyId ? parties.get(e.partyId) : null;
                const ref = refAction(e.ref, e.text, { onNavigate, onOpenWorkflow });
                const RefIcon = ref?.icon ?? ArrowUpRight;
                return (
                  <li key={`${e.at}-${e.i}`} className={`cas-tl-item is-${e.kind} by-${e.byKind ?? "system"}`}>
                    <span className="cas-tl-node" title={K.label}>
                      <Icon size={13} aria-hidden="true" />
                    </span>
                    <div className="cas-tl-body">
                      <div className="cas-tl-meta">
                        <ActorMark entry={e} party={party} team={team} size={20} />
                        <b>{e.by || "The platform"}</b>
                        {e.byKind === "external" && party ? <span className="cas-tl-tag is-external">{shortOrg(partyOrg(party))}</span> : e.byKind === "agent" ? <span className="cas-tl-tag is-agent">{BY.agent}</span> : null}
                        <span className="cas-tl-kind">{K.label}</span>
                        <time dateTime={e.at} title={stamp(e.at)}>
                          {clock(e.at)}
                        </time>
                      </div>
                      <p className="cas-tl-text">{e.text}</p>
                      {ref &&
                        (ref.go ? (
                          <button type="button" className="cas-chip is-link" onClick={ref.go}>
                            <RefIcon size={12} aria-hidden="true" /> {ref.label}
                          </button>
                        ) : (
                          <span className="cas-chip is-ref">{ref.label}</span>
                        ))}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        ))
      ) : (
        <p className="cas-quiet">{filter === "all" ? "Nothing has happened on this case yet." : "Nothing of this kind yet."}</p>
      )}
      {shown.length > limit && (
        <button type="button" className="cas-more-btn" onClick={() => setLimit((n) => n + PAGE)}>
          Show {Math.min(PAGE, shown.length - limit)} earlier
        </button>
      )}
    </section>
  );
}
