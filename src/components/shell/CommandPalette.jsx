import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Mail as MailIcon, MessageCircle, MessagesSquare, MessageSquareText, Search, UserRound, Workflow } from "lucide-react";
import { timeAgo } from "../../format.js";
import { useBranding } from "../../branding.jsx";
import { say } from "../../vocab.js";
import { DASHBOARD_TABS } from "../dashboard/Dashboard.jsx";
import { visibleHome } from "../dashboard/homeLayout.js";
import { OPERATIONS_TABS } from "../operations/Operations.jsx";
import { PLATFORM_TABS } from "../platform/Platform.jsx";
import { SITEMAP } from "../crm/Crm.jsx";
import { FABRIC_SITEMAP } from "../fabric/Fabric.jsx";
import { ACCESS_TABS } from "../access/Access.jsx";
import { WORKFORCE_TABS } from "../workforce/Workforce.jsx";
import Avatar, { agentLook } from "../Avatar.jsx";
import { STATUS, TYPE_ICON, agentOf } from "../team.js";
import { FORESIGHT_TABS, HUB_TABS, NAV_GROUPS, VIEWS, viewLabel } from "./nav.js";
import { agentDisplay, agentName } from "../agentIdentity.js";
import DemoText from "../DemoText.jsx";
import { DEMO } from "../demoTexts.js";

const MESSAGE_PAGES = [
  { id: "email", label: "Email", sub: "Emails the agents sent", icon: MailIcon },
  { id: "whatsapp", label: "WhatsApp", sub: "Guest chats with the AI concierge", icon: MessageCircle },
  { id: "sms", label: "SMS", sub: "Texts and the demo handset", icon: MessageSquareText },
];
const GROUPS = [
  { id: "views", name: "Views", limit: 16 },
  { id: "pages", name: "Pages", limit: 8 },
  { id: "agents", name: "Agent 360", limit: 6 },
  { id: "actions", name: "Actions", limit: 4 },
  { id: "guests", name: "Guests", limit: 6 },
  { id: "missions", name: "Missions", limit: 8 },
  { id: "conversations", name: "Conversations", limit: 5 },
];
// With nothing typed: the views, the actions, the latest missions and the featured guests.
const IDLE = { views: 16, actions: 4, missions: 5, guests: 5 };

const fold = (text) => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function item(group, key, fields) {
  // Found by what the screen shows (the edition's words) as well as by the hotel's.
  const text = `${fields.label} ${fields.sub ?? ""}`;
  return { group, key: `${group}:${key}`, ...fields, hay: fold(`${text} ${say(text)} ${fields.words ?? ""}`), name: fold(say(fields.label)) };
}

function buildItems({ terms, homePage, team, guests, workflows, conversations, actions, allowed }) {
  const items = [];
  for (const group of NAV_GROUPS) {
    for (const id of group.views.filter(allowed)) items.push(item("views", id, { kind: "view", id, label: viewLabel(id, terms), sub: VIEWS[id].subtitle, icon: VIEWS[id].icon, words: group.label, hint: group.label }));
  }
  const home = visibleHome(homePage);
  const pages = [
    ["dashboard", DASHBOARD_TABS.filter((t) => home[t.id].length)],
    ["operations", OPERATIONS_TABS],
    ["platform", PLATFORM_TABS],
    ["guests", SITEMAP.flatMap((g) => g.items)],
    ["fabric", FABRIC_SITEMAP.flatMap((g) => g.items)],
    ["mail", MESSAGE_PAGES],
    ["access", ACCESS_TABS],
    ["workforce", WORKFORCE_TABS],
    ["foresight", FORESIGHT_TABS],
    ["integrations", HUB_TABS],
  ].filter(([view]) => allowed(view));
  for (const [view, tabs] of pages) {
    const parent = viewLabel(view, terms);
    for (const t of tabs) items.push(item("pages", `${view}.${t.id}`, { kind: "page", view, section: t.id, label: t.label, sub: t.sub ? `${parent} · ${t.sub}` : parent, icon: t.icon, words: parent }));
  }
  // Each agent's Agent 360: its jobs, workflows, permissions, memory, people and job rules.
  if (allowed("workforce")) {
    for (const a of team?.agents ?? []) items.push(item("agents", a.key, { kind: "page", view: "workforce", section: `agent:${a.key}`, label: `${agentName(a)} · Agent 360`, sub: [agentDisplay(a).title, a.department].filter(Boolean).join(" · "), look: agentLook(a), words: `agent 360 ${a.key} ${a.name} ${a.title}` }));
  }
  for (const a of actions) items.push(item("actions", a.id, { kind: "action", ...a }));
  for (const g of guests) {
    const b = g.booking;
    items.push(
      item("guests", g.id, {
        kind: "guest",
        id: g.id,
        label: g.fullName,
        sub: [b.roomType, b.roomNumber && `room ${b.roomNumber}`, b.confirmation, g.loyalty?.tier].filter(Boolean).join(" · "),
        icon: UserRound,
        words: `${g.id} ${b.status}`,
      }),
    );
  }
  for (const w of workflows) {
    const lead = agentOf(team, w.lead);
    items.push(
      item("missions", w.id, {
        kind: "mission",
        id: w.id,
        label: w.title,
        sub: [lead?.name, w.statusText, w.id].filter(Boolean).join(" · "),
        icon: TYPE_ICON[w.type] ?? Workflow,
        words: `${w.guestName ?? ""} ${w.type} ${w.trigger ?? ""}`,
        hint: STATUS[w.status]?.[0],
        tone: STATUS[w.status]?.[1],
      }),
    );
  }
  for (const c of conversations) {
    const party = c.counterpart ?? c.guestName ?? "Visitor";
    items.push(
      item("conversations", c.id, {
        kind: "conversation",
        id: c.id,
        label: c.channel === "agent" ? `${c.agentName} → ${party}` : party,
        sub: [c.purposeLabel, c.agentName, timeAgo(c.startedAt)].filter(Boolean).join(" · "),
        icon: MessagesSquare,
        words: `${c.guestName ?? ""} ${c.channel}`,
      }),
    );
  }
  return items;
}

function score(entry, tokens) {
  let total = 0;
  for (const token of tokens) {
    if (!entry.hay.includes(token)) return 0;
    total += entry.name.startsWith(token) ? 4 : entry.name.includes(` ${token}`) ? 3 : entry.name.includes(token) ? 2 : 1;
  }
  return total;
}

/** The label with the first typed word marked. */
function Marked({ text, token }) {
  const at = token ? fold(text).indexOf(token) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + token.length)}</mark>
      {text.slice(at + token.length)}
    </>
  );
}

function Palette({ onClose, onSelect, team, guests, workflows, conversations, actions, allowed = () => true }) {
  const { terms, homePage } = useBranding();
  const [query, setQuery] = useState("");
  const [activeKey, setActiveKey] = useState(null);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const items = useMemo(() => buildItems({ terms, homePage, team, guests, workflows, conversations, actions, allowed }), [terms, homePage, team, guests, workflows, conversations, actions, allowed]);
  const tokens = fold(query).split(/\s+/).filter(Boolean);
  const groups = GROUPS.map((g) => {
    const own = items.filter((i) => i.group === g.id);
    const found = tokens.length
      ? own
          .map((entry) => ({ entry, rank: score(entry, tokens) }))
          .filter((r) => r.rank > 0)
          .sort((a, b) => b.rank - a.rank)
          .slice(0, g.limit)
          .map((r) => r.entry)
      : own.slice(0, IDLE[g.id] ?? 0);
    return { ...g, items: found };
  }).filter((g) => g.items.length);
  // What is typed can go to the assistant: first when it reads like a question, else after the matches.
  const asked = query.replace(/\s+/g, " ").trim();
  const askAction = actions.find((a) => a.id === "ask");
  if (askAction && asked.length >= 2) {
    const ask = { id: "ask", name: askAction.label, items: [item("ask", "query", { kind: "action", id: "ask", query: asked, label: `${askAction.label}: “${asked}”`, sub: "Answered from every system, with its sources", icon: askAction.icon })] };
    if (/\?$/.test(asked) || asked.split(" ").length >= 4) groups.unshift(ask);
    else groups.push(ask);
  }
  const flat = groups.flatMap((g) => g.items);
  const active = flat.find((i) => i.key === activeKey) ?? flat[0] ?? null;

  // The element that had focus gets it back when the palette closes.
  useEffect(() => {
    const before = document.activeElement;
    inputRef.current.focus();
    return () => before?.focus?.();
  }, []);

  useLayoutEffect(() => {
    if (active) listRef.current.querySelector(`[data-key="${CSS.escape(active.key)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (entry) => {
    onClose();
    onSelect(entry);
  };

  const onKeyDown = (event) => {
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (move && flat.length) {
      event.preventDefault();
      const at = active ? flat.indexOf(active) : -1;
      setActiveKey(flat[(at + move + flat.length) % flat.length].key);
    } else if (event.key === "Enter" && active && !active.disabled) {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "Tab") {
      event.preventDefault();
    }
  };

  return (
    <div className="cp-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="cp" role="dialog" aria-modal="true" aria-label="Search and jump to">
        <div className="cp-head">
          <Search size={18} aria-hidden="true" />
          <input
            ref={inputRef}
            className="cp-input"
            role="combobox"
            aria-expanded="true"
            aria-controls="cp-list"
            aria-autocomplete="list"
            aria-activedescendant={active ? `cp-${active.key}` : undefined}
            placeholder={`Jump to a view, ${terms.customer || "guest"}, mission or conversation, or ask a question…`}
            value={query}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveKey(null);
            }}
            onKeyDown={onKeyDown}
          />
          <DemoText
            inline
            texts={DEMO.search}
            onFill={(text) => {
              setQuery(text);
              setActiveKey(null);
              inputRef.current?.focus();
            }}
          />
          <kbd className="cp-key">Esc</kbd>
        </div>
        <div className="cp-list" id="cp-list" role="listbox" aria-label="Results" ref={listRef}>
          {groups.map((g) => (
            <div key={g.id} className="cp-group" role="group" aria-labelledby={`cp-g-${g.id}`}>
              <div className="cp-group-head" id={`cp-g-${g.id}`}>
                {g.id === "missions" && !tokens.length ? "Latest missions" : g.name}
              </div>
              {g.items.map((entry) => {
                const Icon = entry.icon ?? Search;
                return (
                  <div
                    key={entry.key}
                    id={`cp-${entry.key}`}
                    data-key={entry.key}
                    role="option"
                    aria-selected={entry === active}
                    aria-disabled={entry.disabled || undefined}
                    className={`cp-option${entry === active ? " is-active" : ""}`}
                    onMouseMove={() => entry !== active && setActiveKey(entry.key)}
                    onClick={() => !entry.disabled && choose(entry)}
                  >
                    <span className={`cp-icon${entry.look ? " is-face" : ""}`}>{entry.look ? <Avatar look={entry.look} /> : <Icon size={16} aria-hidden="true" />}</span>
                    <span className="cp-text">
                      <strong>{entry.group === "ask" ? entry.label : <Marked text={entry.label} token={tokens[0]} />}</strong>
                      {entry.sub && <small>{entry.sub}</small>}
                    </span>
                    {entry.hint && <span className={`cp-hint${entry.tone ? ` tone-${entry.tone}` : ""}`}>{entry.hint}</span>}
                    <CornerDownLeft className="cp-enter" size={14} aria-hidden="true" />
                  </div>
                );
              })}
            </div>
          ))}
          {!flat.length && (
            <p className="cp-empty">
              No matches for “{query.trim()}”. Try a view, a {terms.customer || "guest"}'s name, a booking reference or a mission number.
            </p>
          )}
        </div>
        <div className="cp-foot" aria-hidden="true">
          <span>
            <kbd className="cp-key">↑</kbd>
            <kbd className="cp-key">↓</kbd> move
          </span>
          <span>
            <kbd className="cp-key">↵</kbd> open
          </span>
          <span>
            <kbd className="cp-key">Esc</kbd> close
          </span>
          <span className="cp-count">{tokens.length ? `${flat.length} result${flat.length === 1 ? "" : "s"}` : "Type to search everything"}</span>
        </div>
      </div>
    </div>
  );
}

/** Ctrl/Cmd+K: jump to any view or page, a guest, a mission or a conversation, or run a console action. */
export default function CommandPalette({ open, ...props }) {
  return open ? <Palette {...props} /> : null;
}
