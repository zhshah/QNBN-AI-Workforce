import { useCallback, useEffect, useState } from "react";
import { ArrowRight, BadgeCheck, Check, CircleAlert, CircleCheck, Copy, Download, Eye, IdCard, KeyRound, LayoutGrid, LoaderCircle, MessageSquareText, PlugZap, Sparkles } from "lucide-react";
import { api } from "../../api.js";
import { timeAgo } from "../../format.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import TeamsMark from "../teams/TeamsMark.jsx";
import { CopyField } from "./CopilotPage.jsx";
import { agent365Commands, REFERENCE } from "./copilot-shared.js";
import "./copilot.css";
import "./copilot-steps.css";
import { agentDisplay, agentLine } from "../agentIdentity.js";

/**
 * Platform › Microsoft 365 Copilot and Platform › Microsoft Agent 365: how the AI workforce joins each, in three steps.
 * Every step has its real action (the Copilot agent package, the Agent 365 CLI commands with this app's address and
 * tools) and its live state. The details (connector keys, the tools, a console that calls them) are on Integration Hub › Copilot & MCP.
 */

const n = (value) => Number(value ?? 0).toLocaleString("en-US");
const isToday = (iso) => Boolean(iso) && new Date(iso).toDateString() === new Date().toDateString();
// Calls the test console made are labelled with the client they imitate: they are not real calls from it.
const callsFrom = (view, label) => view.calls.filter((c) => c.clientLabel === label && c.client !== "Test console");

function useCopilot() {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(
    () =>
      api.copilot().then(
        (v) => {
          setView(v);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [load]);
  return { view, error, load };
}

function useCopied() {
  const [copied, setCopied] = useState(null);
  const copy = (key, text) =>
    navigator.clipboard.writeText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied((k) => (k === key ? null : k)), 1400);
    });
  return [copied, copy];
}

function Loading({ what, error }) {
  return (
    <div className="cop cop-loading">
      {error ? (
        `Could not load ${what}: ${error}`
      ) : (
        <>
          <LoaderCircle size={18} className="spin" aria-hidden="true" /> Loading {what}…
        </>
      )}
    </div>
  );
}

function Hero({ mark, tone, kicker, title, lead, kpis }) {
  return (
    <header className={`cop-hero cst-hero is-${tone}`}>
      <span className={`cop-hero-mark cst-hero-mark is-${tone}`} aria-hidden="true">
        {mark}
      </span>
      <div className="cop-hero-text">
        <span className="cop-kicker">{kicker}</span>
        <h2>{title}</h2>
        <p>{lead}</p>
      </div>
      <div className="cop-kpis">
        {kpis.map(([value, label]) => (
          <div key={label} className="cop-kpi">
            <strong>{value}</strong>
            <small>{label}</small>
          </div>
        ))}
      </div>
    </header>
  );
}

const STATE_ICON = { ok: CircleCheck, todo: CircleAlert, next: ArrowRight };

function Step({ num, icon: Icon, kicker, title, state, children }) {
  const Mark = STATE_ICON[state.tone] ?? ArrowRight;
  return (
    <section className="cst-step" aria-label={`Step ${num}: ${title}`}>
      <header className="cst-step-head">
        <span className="cst-num" aria-hidden="true">
          {num}
        </span>
        <span className="cst-step-title">
          <small>{kicker}</small>
          <h3>{title}</h3>
        </span>
        <span className="cst-step-icon" aria-hidden="true">
          <Icon size={18} />
        </span>
      </header>
      <div className="cst-step-body">{children}</div>
      <footer className={`cst-step-state is-${state.tone}`}>
        <Mark size={14} aria-hidden="true" />
        <span>{state.text}</span>
      </footer>
    </section>
  );
}

/** Three steps side by side, an arrow between each. */
function Steps({ children }) {
  return (
    <div className="cst-steps">
      {children.map((step, i) => [
        i > 0 && (
          <span key={`arrow-${i}`} className="cst-arrow" aria-hidden="true">
            <ArrowRight size={18} />
          </span>
        ),
        <div key={`step-${i}`} className="cst-slot">
          {step}
        </div>,
      ])}
    </div>
  );
}

function Command({ label, value }) {
  const [copied, copy] = useCopied();
  return (
    <div className="cst-cmd">
      {label && <span className="cst-cmd-label">{label}</span>}
      <pre>{value}</pre>
      <button type="button" className="cop-icon-btn" onClick={() => copy("cmd", value)} aria-label={`Copy: ${label ?? "the command"}`} title="Copy">
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </button>
    </div>
  );
}

/** The latest calls from one client (Copilot, Agent 365): the tool, who it ran as, when, and what it said. */
function CallList({ calls, empty }) {
  if (!calls.length) return <p className="cst-empty">{empty}</p>;
  return (
    <ul className="cop-list cst-calls">
      {calls.slice(0, 6).map((c) => (
        <li key={c.id}>
          {c.ok ? <CircleCheck size={15} className="is-ok" aria-hidden="true" /> : <CircleAlert size={15} className="is-bad" aria-hidden="true" />}
          <span className="cop-list-main">
            <b>{c.tool ?? "connected"}</b>
            <small>
              {timeAgo(c.at)} · as {c.as}
              {c.org ? ` (${c.org})` : ""}
              {c.summary ? ` · ${c.summary}` : ""}
            </small>
          </span>
        </li>
      ))}
    </ul>
  );
}

function MoreLink({ onSection }) {
  return (
    <p className="cst-foot">
      <button type="button" className="link-button" onClick={() => onSection?.("copilot")}>
        <PlugZap size={12} aria-hidden="true" /> Integration Hub › Copilot & MCP: tools, connector keys, the agent card and a console
      </button>
    </p>
  );
}

// ---------------------------------------------------------------------------------------------------------------------

/** Platform › Microsoft 365 Copilot: the workforce as an agent in Copilot Chat, in three steps. */
export function M365CopilotPage({ onSection }) {
  const { view, error, load } = useCopilot();
  const [hotel, setHotel] = useState(null);
  const [mode, setMode] = useState("entra");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [copied, copy] = useCopied();
  useEffect(() => {
    let live = true;
    api.hotel().then(
      (h) => live && setHotel(h),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  if (!view) return <Loading what="Microsoft 365 Copilot" error={error} />;

  const sso = mode === "entra";
  const valid = REFERENCE.test(ref.trim());
  const download = `/api/copilot/agent-package?auth=${mode}${valid ? `&ref=${encodeURIComponent(ref.trim())}` : ""}`;
  const asked = callsFrom(view, "Microsoft 365 Copilot");
  const askedToday = asked.filter((c) => isToday(c.at)).length;
  const lead = view.agents.find((a) => a.key === "concierge") ?? view.agents[0];
  const desk = view.agents.find((a) => a.key === "frontoffice") ?? lead;
  const room = view.rooms.find((r) => r.roomType === "Deluxe Sea View King") ?? view.rooms[0] ?? null;
  const target = room ? Math.min(room.max ?? Infinity, Math.ceil((room.current * 1.15) / 10) * 10) : null;
  const pct = room && target ? Math.round(((target - room.current) / room.current) * 100) : 0;
  const free = hotel?.tonight?.available;
  const occupancy = hotel?.tonight ? Math.round(hotel.tonight.occupancy) : null;
  const starters = [
    "How many rooms are free tonight?",
    room && `What is tonight's rate for the ${room.roomType}?`,
    room && pct > 5 && `Raise tonight's ${room.roomType} rate to QAR ${n(target)}`,
    "Room 1204 says the air conditioning isn't cooling",
    "Which approvals are waiting for me?",
  ].filter(Boolean);
  const signIn = sso
    ? view.entra.on
      ? valid
        ? { tone: "ok", text: "Sign-in ready: each person acts with their own role" }
        : { tone: "next", text: "Sign-in is set up: paste the registration ID" }
      : { tone: "todo", text: "To do: an administrator registers Microsoft Entra ID sign-in" }
    : valid
      ? { tone: "ok", text: "Connector key registered" }
      : { tone: "todo", text: "To do: register a connector key for Copilot" };
  const toggle = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await api.teamsSettings({ copilot: !view.teamsApp.copilot });
      await load();
    } catch (e) {
      if (!e.denied) setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cop cst is-m365">
      <Hero
        tone="m365"
        mark={<Sparkles size={28} />}
        kicker="Microsoft 365 Copilot · declarative agent · Model Context Protocol"
        title="Your AI workforce in Microsoft 365 Copilot, in 3 steps"
        lead={`The same ${view.agents.length} agents in Copilot Chat, answering and acting within each person's role.`}
        kpis={[
          [n(view.agents.length), "AI agents in Copilot"],
          [n(view.tools.length), "tools Copilot can call"],
          [n(askedToday), "questions from Copilot today"],
          [view.entra.on ? "On" : "To do", "Microsoft Entra ID sign-in"],
        ]}
      />

      <Steps>
        {[
          <Step key="sign-in" num={1} icon={KeyRound} kicker="Once · Teams Developer Portal" title="Connect sign-in" state={signIn}>
            <p className="cst-lead">{sso ? "Each person signs in with Microsoft Entra ID and keeps their own role." : "One key for everyone, acting as its owner: keep it read-only."}</p>
            <div className="seg seg-mini cop-mode" role="radiogroup" aria-label="Who the agents act as">
              <button type="button" role="radio" aria-checked={sso} aria-pressed={sso} onClick={() => setMode("entra")}>
                Each person signs in
              </button>
              <button type="button" role="radio" aria-checked={!sso} aria-pressed={!sso} onClick={() => setMode("key")}>
                One connector key
              </button>
            </div>
            <ul className="cst-where">
              {sso ? (
                <li>Teams Developer Portal › Tools › Microsoft Entra SSO client ID registration, for this server URL</li>
              ) : (
                <>
                  <li>Create a connector key for Microsoft 365 Copilot on Integration Hub › Copilot & MCP</li>
                  <li>Teams Developer Portal › Tools › API key registration, for this server URL</li>
                </>
              )}
            </ul>
            <CopyField label="Server URL" value={view.endpoints.mcp} />
            <label className="cop-ref">
              {sso ? "Microsoft Entra SSO registration ID" : "API key registration ID"}
              <input type="text" value={ref} placeholder="From the Teams Developer Portal" onChange={(e) => setRef(e.target.value)} spellCheck={false} />
            </label>
          </Step>,
          <Step key="publish" num={2} icon={Download} kicker="Minutes · Microsoft 365 admin center" title="Download and publish" state={valid ? { tone: "ok", text: "Package ready with your registration ID" } : { tone: "next", text: "A template until the registration ID is added (step 1)" }}>
            <p className="cst-lead">The agent package, with this app's MCP server as its action.</p>
            <a className={`btn-primary cop-download${valid ? "" : " is-template"}`} href={download} download>
              <Download size={15} aria-hidden="true" /> {valid ? "Download the Copilot agent" : "Download the agent template"}
            </a>
            <ul className="cst-where">
              <li>For everyone: Microsoft 365 admin center › Settings › Integrated apps › Upload custom apps</li>
              <li>To try it yourself first: Teams › Apps › Manage your apps › Upload an app</li>
            </ul>
            <small className="cop-fine">
              Manifest {view.package.manifestVersion} · declarative agent {view.package.agentSchema} · plugin {view.package.pluginSchema} with an MCP action · checked against Microsoft's schemas
            </small>
          </Step>,
          <Step key="ask" num={3} icon={MessageSquareText} kicker="Every day · Copilot Chat" title="Ask in Copilot" state={asked.length ? { tone: "ok", text: `Connected · last question ${timeAgo(asked[0].at)}` } : { tone: "next", text: "Waiting for the first question from Copilot" }}>
            <p className="cst-lead">Choose {view.product} in Copilot Chat and ask:</p>
            <div className="cst-chips" aria-label="Things to ask (click to copy)">
              {starters.map((s, i) => (
                <button key={s} type="button" className={`cst-chip${copied === i ? " is-done" : ""}`} onClick={() => copy(i, s)} title="Copy">
                  {copied === i ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                  {s}
                </button>
              ))}
            </div>
          </Step>,
        ]}
      </Steps>

      <div className="cst-row">
        <section className="cst-card" aria-label="What people see in Copilot">
          <header className="cst-card-head">
            <Sparkles size={16} aria-hidden="true" />
            <h3>What people see</h3>
            <small>An example conversation, with tonight's live numbers</small>
          </header>
          <div className="cst-chat">
            <div className="cst-chat-top">
              <span className="cst-chat-logo" aria-hidden="true" />
              Copilot
              <span className="cst-chat-agent">
                <Sparkles size={12} aria-hidden="true" /> {view.product}
              </span>
            </div>
            <div className="cst-chat-body">
              <p className="cst-msg is-me">How many rooms are free tonight?</p>
              {lead && (
                <div className="cst-msg is-agent">
                  <Avatar look={agentLook(lead)} />
                  <span className="cst-msg-who">
                    {agentLine(lead)}
                  </span>
                  <p>{free != null ? `${n(free)} rooms are free tonight, so the hotel is ${occupancy}% full.` : "Tonight's rooms, straight from the hotel's systems."}</p>
                  <small className="cst-msg-src">Live from the hotel's systems</small>
                </div>
              )}
              {room && pct > 5 && desk && (
                <>
                  <p className="cst-msg is-me">
                    Raise tonight's {room.roomType} rate to QAR {n(target)}.
                  </p>
                  <div className="cst-msg is-agent">
                    <Avatar look={agentLook(desk)} />
                    <span className="cst-msg-who">
                      {desk.name} · {desk.title}
                    </span>
                    <p>
                      That's {pct}% above tonight's QAR {n(room.current)}, more than I may change on my own. I've sent it to the revenue approver in Microsoft Teams and will confirm as soon as they decide.
                    </p>
                    <small className="cst-msg-src">
                      <TeamsMark size={11} mono /> Approval in Microsoft Teams
                    </small>
                  </div>
                </>
              )}
            </div>
            <div className="cst-chat-input" aria-hidden="true">
              Message Copilot
            </div>
          </div>
        </section>

        <section className="cst-card" aria-label="Questions from Copilot">
          <header className="cst-card-head">
            <MessageSquareText size={16} aria-hidden="true" />
            <h3>From Copilot</h3>
            <span className="chip chip-info">{n(askedToday)} today</span>
          </header>
          <CallList calls={asked} empty="No questions from Copilot yet." />
          <div className="cop-toggle-row cst-quick">
            <span>
              <b>The Teams app in Copilot Chat</b>
              <small>The same chats, cards and approvals in Copilot Chat.</small>
              <a className="link-button" href="/api/teams/app-package" download>
                <Download size={12} aria-hidden="true" /> Download the Teams app
              </a>
            </span>
            <button type="button" role="switch" aria-checked={view.teamsApp.copilot} aria-label="Also in Microsoft 365 Copilot Chat" className={`cop-switch${view.teamsApp.copilot ? " is-on" : ""}`} onClick={toggle} disabled={busy} data-perm="integrations.manage">
              <i />
            </button>
          </div>
          {problem && (
            <p className="cop-result is-bad" role="alert">
              {problem}
            </p>
          )}
        </section>
      </div>
      <MoreLink onSection={onSection} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------

// An agent's Microsoft Entra agent identity in the organisation's tenant, as the app last found it.
const ENTRA = { active: ["chip-ok", "Active"], blocked: ["chip-bad", "Blocked by IT"], unknown: ["chip-warn", "Not checked"], unregistered: ["chip-muted", "Not registered"] };

function EntraChip({ entra }) {
  const [tone, label] = ENTRA[entra?.state] ?? ENTRA.unknown;
  const title =
    entra?.state === "active"
      ? `Microsoft Entra issued ${entra.name} Identity a token ${timeAgo(entra.checkedAt)}`
      : entra?.state === "unregistered"
        ? "Not registered in Microsoft Agent 365: scripts/agent365-register.ps1 -Only <its key>, then scripts/agent365-connect.ps1"
        : (entra?.detail ?? "Not checked yet");
  return (
    <span className={`chip ${tone}`} title={title}>
      {label}
    </span>
  );
}

/** Platform › Microsoft Agent 365: the workforce registered, connected and governed with every other agent, in three steps. */
export function Agent365Page({ onSection }) {
  const { view, error, load } = useCopilot();
  const [checking, setChecking] = useState(false);
  if (!view) return <Loading what="Microsoft Agent 365" error={error} />;

  const ready = view.agents.filter((a) => Object.values(a.checks).every(Boolean));
  const all = ready.length === view.agents.length;
  const cmd = agent365Commands(view);
  const key = view.keys.find((k) => k.client === "agent365" && k.status === "active");
  const calls = callsFrom(view, "Agent 365");
  const callsToday = calls.filter((c) => isToday(c.at)).length;
  // Live from the organisation's Microsoft Entra: each registered agent acts only while Entra issues its identity a token.
  const ids = view.agent365;
  const live = Boolean(ids?.enabled && ids.applies);
  const blocked = live ? view.agents.filter((a) => a.entra?.state === "blocked").map((a) => agentDisplay(a).name) : [];
  const checkNow = async () => {
    setChecking(true);
    try {
      await api.agent365Check();
      await load();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="cop cst is-a365">
      <Hero
        tone="a365"
        mark={<BadgeCheck size={28} />}
        kicker="Microsoft Agent 365 · Microsoft Entra Agent ID · Model Context Protocol"
        title="Govern the AI workforce with Microsoft Agent 365, in 3 steps"
        lead="Register the workforce in Microsoft's agent registry; IT governs it with every other agent."
        kpis={[
          [`${ready.length}/${view.agents.length}`, "agents ready to register"],
          [n(view.tools.length), "tools for Agent 365"],
          [n(callsToday), "calls from Agent 365 today"],
          live ? [`${ids.counts.active}/${ids.counts.registered}`, "agents Microsoft Entra lets act now"] : ["100%", "of calls audited"],
        ]}
      />

      <Steps>
        {[
          <Step key="register" num={1} icon={IdCard} kicker="Once · Agent 365 CLI" title="Register each agent" state={all ? { tone: "ok", text: `All ${view.agents.length} agents ready: identity, limits, approvals, tools and audit` } : { tone: "todo", text: `${ready.length} of ${view.agents.length} agents ready: give the others tools` }}>
            <p className="cst-lead">Every AI agent on its own: its blueprint, Microsoft Entra agent identity and registration.</p>
            <Command label="Install the Agent 365 CLI (.NET 8)" value={cmd.install} />
            <Command label={`Register all ${view.agents.length} agents and the MCP server (from the repository)`} value={cmd.script} />
            <Command label={`Or one agent at a time (${view.agents[0] ? agentDisplay(view.agents[0]).name : "the first"})`} value={cmd.setup} />
            <ul className="cst-where">
              <li>Run as a Global Administrator of the Agent 365 tenant: the script shows what it registers and asks first (-DryRun shows it only)</li>
            </ul>
          </Step>,
          <Step key="tools" num={2} icon={PlugZap} kicker="Once · bring your own MCP server" title="Connect its tools" state={cmd.entra ? { tone: "ok", text: "Ready: people sign in with Microsoft Entra ID" } : key ? { tone: "ok", text: `Agent 365 connector key active: ${key.name}` } : { tone: "todo", text: "To do: create a connector key for Agent 365" }}>
            <p className="cst-lead">This app's MCP server, with its {n(view.tools.length)} tools, under your administrators' control.</p>
            <Command label="Register the MCP server" value={cmd.register} />
            <ul className="cst-where">
              {cmd.entra ? <li>Agent 365 signs each person in with Microsoft Entra ID: they act with their own role here</li> : <li>The key goes in the X-API-Key header and acts as the person who created it</li>}
              <li>A tenant administrator approves the new MCP server before agents can use it (Agents › Tools › Requests)</li>
            </ul>
            {!cmd.entra && (
              <button type="button" className="link-button cst-link" onClick={() => onSection?.("copilot")}>
                <KeyRound size={12} aria-hidden="true" /> Create the Agent 365 connector key (Integration Hub › Copilot & MCP › Connector keys)
              </button>
            )}
          </Step>,
          <Step key="govern" num={3} icon={Eye} kicker="Every day · Microsoft 365 admin center" title="Govern and observe" state={blocked.length ? { tone: "todo", text: `Blocked by IT in Microsoft Entra now: ${blocked.join(", ")}` } : calls.length ? { tone: "ok", text: `Connected · ${n(callsToday)} calls today · last ${timeAgo(calls[0].at)}` } : { tone: "next", text: "Waiting for the first call from Agent 365" }}>
            <p className="cst-lead">Microsoft 365 admin center › Agents: who may use it, with Entra, Purview and Defender policies.</p>
            {live && (
              <ul className="cst-where">
                <li>Switch an agent off: Microsoft Entra admin center › Entra ID › Agents › Agent identities › its identity › Disable (or a Conditional Access policy). Within a minute it stops here everywhere; Enable brings it back</li>
              </ul>
            )}
          </Step>,
        ]}
      </Steps>

      <div className="cst-row">
        <section className="cst-card" aria-label="The workforce in the agent registry">
          <header className="cst-card-head">
            <LayoutGrid size={16} aria-hidden="true" />
            <h3>In your agent registry</h3>
            {live ? (
              <small>
                Live from Microsoft Entra Agent ID · checked {ids.checkedAt ? timeAgo(ids.checkedAt) : "soon"} ·{" "}
                <button type="button" className="link-button" onClick={checkNow} disabled={checking}>
                  {checking ? "Checking…" : "Check now"}
                </button>
              </small>
            ) : (
              <small>A preview of what administrators see once it is registered</small>
            )}
          </header>
          <div className="cst-admin">
            <div className="cst-admin-bar">
              <span className="cst-admin-logo" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
              Microsoft 365 admin center
              <span>Agents › All agents</span>
            </div>
            <div className="cop-table cst-reg" role="table" aria-label="AI agents">
              <div className="cop-tr is-head" role="row">
                <span role="columnheader">Agent</span>
                <span role="columnheader">Agent ID</span>
                <span role="columnheader">Autonomy</span>
                <span role="columnheader">Tools</span>
                <span role="columnheader">{live ? "Microsoft Entra" : "Status"}</span>
              </div>
              {view.agents.map((a) => {
                const ok = Object.values(a.checks).every(Boolean);
                return (
                  <div key={a.key} className="cop-tr" role="row">
                    <span role="cell" className="cop-who">
                      <Avatar look={agentLook(a)} />
                      <span>
                        <b>{agentDisplay(a).name}</b>
                        <small>{agentDisplay(a).title}</small>
                      </span>
                    </span>
                    <span role="cell" className="cst-id" title={a.identity}>
                      {a.identity}
                    </span>
                    <span role="cell">{a.autonomy ?? "-"}</span>
                    <span role="cell">{a.tools.length}</span>
                    <span role="cell">{live ? <EntraChip entra={a.entra} /> : <span className={`chip ${ok ? "chip-ok" : "chip-warn"}`}>{ok ? "Ready" : "Add tools"}</span>}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="cst-card" aria-label="Calls from Agent 365">
          <header className="cst-card-head">
            <BadgeCheck size={16} aria-hidden="true" />
            <h3>From Agent 365</h3>
            <span className={`chip ${all ? "chip-ok" : "chip-warn"}`}>
              {ready.length} of {view.agents.length} agents ready
            </span>
          </header>
          <CallList calls={calls} empty="No calls from Agent 365 yet." />
        </section>
      </div>
      <MoreLink onSection={onSection} />
    </div>
  );
}
