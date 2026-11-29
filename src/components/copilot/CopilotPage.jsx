import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, CircleAlert, CircleCheck, CircleX, Copy, Download, ExternalLink, KeyRound, LoaderCircle, Network, Play, PlugZap, Send, ShieldCheck, Sparkles, Terminal, Trash2 } from "lucide-react";
import { api } from "../../api.js";
import { timeAgo } from "../../format.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import TeamsMark from "../teams/TeamsMark.jsx";
import { agent365Commands, REFERENCE } from "./copilot-shared.js";
import "./copilot.css";
import { agentDisplay, agentLine } from "../agentIdentity.js";

/**
 * Integration Hub › Copilot & MCP: the same AI workforce for Microsoft 365 Copilot (a declarative agent whose action is this app's
 * MCP server, or the Teams bot as a custom engine agent), Copilot Studio and Agent 365 (MCP), and other agents (A2A).
 * Shows the governed path every call takes, a console that calls the tools exactly as Copilot does, each agent's
 * readiness for Agent 365, the connector keys and the calls made. The Microsoft 365 Copilot and Microsoft Agent 365
 * pages (CopilotSteps.jsx) give the same integration as three steps each.
 */

const TRY_HOTEL = [
  { tool: "hotel_status", label: "The hotel right now", args: {} },
  { tool: "ask", label: "Ask a question", args: { question: "How many rooms are free tonight, and what is driving demand this week?" } },
  { tool: "ask_agent", label: "Ask an agent", args: { agent: "frontoffice", message: "How many rooms are free tonight, and which room type is selling best?" } },
  { tool: "room_rates", label: "Room rates", args: { room_type: "Deluxe Sea View King" } },
  { tool: "change_room_rate", label: "Change a rate", args: { room_type: "Deluxe Sea View King", new_rate: "", reason: "FIBA Basketball World Cup week: demand is up" } },
  { tool: "start_mission", label: "Get work started", args: { kind: "room_problem", guest: "1204", problem: "air_conditioning", details: "The guest says the air conditioning isn't cooling" } },
  { tool: "pending_approvals", label: "Approvals waiting", args: {} },
  { tool: "building_status", label: "The building", args: { focus: "warnings" } },
];
// QNBN's edition: the network, questions answered from its systems, work planned with the agents, the Designer's processes.
const TRY_TELECOM = [
  { tool: "network_status", label: "The network now", args: {} },
  { tool: "ask", label: "Ask a question", args: { question: "Which clients have open P1 or P2 trouble tickets, and when is each repair due?" } },
  { tool: "request_work", label: "Get something done", args: { request: "A client reports their Lusail tower links are down since 08:40: open the ticket on their circuit, have the fibre checked and dispatch the duty engineer." } },
  { tool: "check_feasibility", label: "Can QNBN connect it?", args: { from: "CO-WB", to: "DECC" } },
  { tool: "list_processes", label: "Designed processes", args: { search: "fibre cut" } },
  { tool: "pending_approvals", label: "Approvals waiting", args: {} },
];
// The telecom edition's server offers network_status in place of the hotel's tools.
const isTelecom = (view) => view.tools.some((t) => t.name === "network_status");
/** The console's examples for the running edition, among the tools the server offers. */
const presetsFor = (view) => (isTelecom(view) ? TRY_TELECOM : TRY_HOTEL).filter((t) => view.tools.some((x) => x.name === t.tool));
// What the tools reach, in each edition's words.
const OPERATION = {
  hotel: ["Rooms, rates and bookings", "Missions and work orders", "Calls, WhatsApp, SMS, email", "Building IoT sensors", "Dynamics 365 · Microsoft Fabric"],
  telecom: ["Clients, circuits, tickets and orders", "Missions, runbooks and field work", "Calls, WhatsApp, SMS, email", "The network and its plant sensors", "Dynamics 365 · Microsoft Fabric"],
};
// Tools whose arguments are plain text fields (the others have their own form).
const OWN_FORM = new Set(["ask_agent", "room_rates", "change_room_rate", "start_mission"]);
const FIELD = { question: ["Question", 500, true], request: ["What needs to be done", 1500, true], from: ["From (A-end)", 60], to: ["To (B-end)", 60], search: ["Words to look for", 60], entity: ["Cable, central office or circuit (optional)", 40], focus: ["What to look at", 20] };
const KINDS = { room_problem: "A problem in a room", wifi_problem: "A guest's Wi-Fi", guest_request: "Something for a guest", airport_transfer: "An airport transfer", late_checkout: "An overdue check-out", shift_cover: "Cover for a shift" };
const CLIENT_HINT = { m365: "Microsoft 365 Copilot", studio: "Copilot Studio", agent365: "Agent 365", foundry: "Azure AI Foundry", github: "GitHub Copilot", automate: "Power Automate", system: "A business system", other: "Another MCP client" };
const n = (value) => Number(value ?? 0).toLocaleString("en-US");
// A 20% rise (beyond the agents' own 5%), or a 20% cut near the room type's ceiling: both go to the approver.
const suggestRate = (room) => {
  if (!room) return "";
  const up = Math.ceil((room.current * 1.2) / 10) * 10;
  return String(!room.max || up <= room.max ? up : Math.max(room.min ?? 0, Math.floor((room.current * 0.8) / 10) * 10));
};

/** **bold** in an agent's answer, as Copilot shows it. */
function Rich({ text }) {
  return String(text ?? "")
    .split(/(\*\*[^*]+\*\*)/g)
    .map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>));
}

export function CopyField({ label, value, mono = true }) {
  const [done, setDone] = useState(false);
  const copy = () =>
    navigator.clipboard.writeText(value).then(() => {
      setDone(true);
      setTimeout(() => setDone(false), 1400);
    });
  return (
    <div className="cop-copy">
      {label && <span>{label}</span>}
      <code className={mono ? "is-mono" : undefined} title={value}>
        {value}
      </code>
      <button type="button" className="cop-icon-btn" onClick={copy} aria-label={`Copy ${label ?? "the value"}`} title="Copy">
        {done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </button>
    </div>
  );
}

function Flow({ view }) {
  const last = view.calls.find((c) => c.tool && c.kind !== "initialize");
  return (
    <section className="cop-flow" aria-label="How Copilot and other agents reach the AI workforce">
      <div className="cop-flow-col">
        <h4>Where people work with AI</h4>
        <ul className="cop-flow-list">
          <li>
            <Sparkles size={14} aria-hidden="true" /> Microsoft 365 Copilot
          </li>
          <li>
            <Sparkles size={14} aria-hidden="true" /> Copilot Studio
          </li>
          <li>
            <ShieldCheck size={14} aria-hidden="true" /> Agent 365
          </li>
          <li>
            <Network size={14} aria-hidden="true" /> Azure AI Foundry agents
          </li>
          <li>
            <Terminal size={14} aria-hidden="true" /> GitHub Copilot
          </li>
          <li>
            <TeamsMark size={13} mono /> Microsoft Teams
          </li>
        </ul>
      </div>
      <div className="cop-flow-link" aria-hidden="true">
        <span>MCP · A2A</span>
        <i />
      </div>
      <div className="cop-flow-col cop-flow-gate">
        <h4>One governed front door</h4>
        <ol>
          <li>
            <b>A real person</b> signed in with Entra ID, or a key's owner
          </li>
          <li>
            <b>Their role</b> in Access management
          </li>
          <li>
            <b>The agent's own limits</b>
          </li>
          <li>
            <b>Designated approver</b> in Microsoft Teams
          </li>
          <li>
            <b>Audit trail</b> and mission ledger
          </li>
        </ol>
        <div className="cop-flow-trust">
          <span>
            <KeyRound size={11} aria-hidden="true" /> Keys kept only as hashes
          </span>
          <span>
            <ShieldCheck size={11} aria-hidden="true" /> The app's own rules
          </span>
          <span>
            <TeamsMark size={11} mono /> Approvals in Teams
          </span>
        </div>
      </div>
      <div className="cop-flow-link" aria-hidden="true">
        <span>{view.tools.length} tools</span>
        <i />
      </div>
      <div className="cop-flow-col">
        <h4>The AI workforce</h4>
        <div className="cop-flow-faces">
          {view.agents.map((a) => (
            <span key={a.key} className="cop-face" title={agentLine(a)}>
              <Avatar look={agentLook(a)} />
              <small>{a.name}</small>
            </span>
          ))}
        </div>
        <p className="cop-flow-last">{last ? `Last: ${last.client} → ${last.tool} · ${timeAgo(last.at)}` : "No calls yet: try one below"}</p>
      </div>
      <div className="cop-flow-link" aria-hidden="true">
        <span>acts</span>
        <i />
      </div>
      <div className="cop-flow-col">
        <h4>The operation</h4>
        <ul className="cop-flow-list is-systems">
          {OPERATION[isTelecom(view) ? "telecom" : "hotel"].map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Console({ view, onOpenWorkflow }) {
  const presets = useMemo(() => presetsFor(view), [view]);
  const [pick, setPick] = useState(presets[0]?.tool);
  const [args, setArgs] = useState(presets[0]?.args ?? {});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [reply, setReply] = useState("");
  const room = view.rooms.find((r) => r.roomType === args.room_type);

  const choose = (tool) => {
    const preset = presets.find((t) => t.tool === tool);
    setPick(tool);
    setResult(null);
    setError(null);
    const next = { ...preset.args };
    if (tool === "change_room_rate") next.new_rate = suggestRate(view.rooms.find((x) => x.roomType === next.room_type));
    setArgs(next);
  };
  const set = (patch) => setArgs((a) => ({ ...a, ...patch }));
  const call = async (tool, callArgs) => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.copilotTry(tool, callArgs, "m365"));
    } catch (e) {
      if (!e.denied) setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const run = () =>
    call(
      pick,
      Object.fromEntries(
        Object.entries(args)
          .filter(([, v]) => v !== "" && v != null)
          .map(([k, v]) => [k, k === "new_rate" ? Number(v) : v]),
      ),
    );

  const r = result?.response?.result;
  const data = r?.structuredContent ?? null;
  const summary = r?.content?.[0]?.text?.split("\n\n")[0] ?? null;
  const mission = data?.mission ?? null;
  const shown = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== ""));
  return (
    <section className="cop-card cop-console" aria-label="Try it as Copilot calls it">
      <header className="cop-card-head">
        <Play size={16} aria-hidden="true" />
        <h3>Try it as Copilot calls it</h3>
        <span className="chip chip-info">Live · real data</span>
      </header>
      <p className="cop-note">A live tools/call, run as you.</p>
      <div className="cop-picks" role="tablist" aria-label="Tools">
        {presets.map((t) => (
          <button key={t.tool} type="button" role="tab" aria-selected={pick === t.tool} className={pick === t.tool ? "is-on" : undefined} onClick={() => choose(t.tool)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="cop-form">
        {pick === "ask_agent" && (
          <>
            <label>
              AI agent
              <select value={args.agent} onChange={(e) => set({ agent: e.target.value })}>
                {view.agents.map((a) => (
                  <option key={a.key} value={a.key}>
                    {agentLine(a)}
                  </option>
                ))}
              </select>
            </label>
            <label className="is-wide">
              Message
              <input type="text" maxLength={600} value={args.message} onChange={(e) => set({ message: e.target.value })} />
            </label>
          </>
        )}
        {["room_rates", "change_room_rate"].includes(pick) && (
          <label>
            Room type
            <select value={args.room_type} onChange={(e) => set({ room_type: e.target.value, ...(pick === "change_room_rate" ? { new_rate: suggestRate(view.rooms.find((x) => x.roomType === e.target.value)) } : {}) })}>
              {view.rooms.map((x) => (
                <option key={x.roomType} value={x.roomType}>
                  {x.roomType} · now QAR {n(x.current)}
                </option>
              ))}
            </select>
          </label>
        )}
        {pick === "change_room_rate" && (
          <>
            <label>
              New rate, QAR{room && Number(args.new_rate) > 0 ? ` (${Number(args.new_rate) >= room.current ? "+" : ""}${Math.round(((Number(args.new_rate) - room.current) / room.current) * 1000) / 10}%)` : ""}
              <input type="number" min="1" step="10" value={args.new_rate} onChange={(e) => set({ new_rate: e.target.value })} />
            </label>
            <label className="is-wide">
              Why
              <input type="text" maxLength={200} value={args.reason} onChange={(e) => set({ reason: e.target.value })} />
            </label>
          </>
        )}
        {pick === "start_mission" && (
          <>
            <label>
              Kind
              <select value={args.kind} onChange={(e) => set({ kind: e.target.value })}>
                {Object.entries(KINDS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {args.kind !== "shift_cover" && (
              <label>
                Guest or room
                <input type="text" maxLength={60} value={args.guest ?? ""} onChange={(e) => set({ guest: e.target.value })} />
              </label>
            )}
            <label className="is-wide">
              What is needed
              <input type="text" maxLength={300} value={args.details} onChange={(e) => set({ details: e.target.value })} />
            </label>
          </>
        )}
        {!OWN_FORM.has(pick) &&
          Object.keys(args).map((k) => {
            const [label, max, wide] = FIELD[k] ?? [k, 200];
            return (
              <label key={k} className={wide ? "is-wide" : undefined}>
                {label}
                <input type="text" maxLength={max} value={args[k] ?? ""} onChange={(e) => set({ [k]: e.target.value })} />
              </label>
            );
          })}
        <button type="button" className="btn-primary cop-run" onClick={run} disabled={busy} data-perm="integrations.manage">
          {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />} {busy ? "Calling…" : "Send as Copilot"}
        </button>
      </div>
      {error && (
        <p className="cop-result is-bad" role="alert">
          {error}
        </p>
      )}
      <div className="cop-wire">
        <div>
          <span className="cop-wire-label">
            <Sparkles size={12} aria-hidden="true" /> Copilot sends · POST /mcp
          </span>
          <pre>{JSON.stringify(result?.request ?? { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: pick, arguments: shown } }, null, 2)}</pre>
        </div>
        <div>
          <span className="cop-wire-label">
            <PlugZap size={12} aria-hidden="true" /> The workforce answers{result ? ` · ${n(result.ms)} ms` : ""}
          </span>
          {busy ? (
            <div className="cop-answer is-busy">
              <LoaderCircle size={16} className="spin" aria-hidden="true" /> {pick === "ask_agent" ? "The agent is working on it…" : "Working…"}
            </div>
          ) : r ? (
            <div className={`cop-answer${r.isError ? " is-bad" : ""}`}>
              {data?.agent?.key && (
                <span className="cop-answer-agent">
                  <Avatar look={agentLook(data.agent)} />
                  <span>
                    <b>{data.agent.name}</b> · {data.agent.title}
                  </span>
                </span>
              )}
              <p>
                <Rich text={data?.answer ?? summary} />
              </p>
              {data?.plan && (
                <div className="cop-plan">
                  <b>
                    Plan v{data.plan.version}
                    {data.plan.title ? ` · ${data.plan.title}` : ""}
                  </b>
                  <ol>
                    {data.plan.steps.map((s) => (
                      <li key={s.n} className={s.check === "blocked" ? "is-bad" : undefined}>
                        {s.title}
                        {s.agent ? <small> · {s.agent}</small> : null}
                        {s.check === "blocked" && s.why ? <small> · {s.why}</small> : null}
                      </li>
                    ))}
                  </ol>
                  {data.confirmWith && (
                    <button type="button" className="btn-primary" onClick={() => call("confirm_plan", { thread: data.confirmWith.thread, version: data.confirmWith.version })} disabled={busy || data.plan.canRun === false} data-perm="integrations.manage">
                      <Play size={14} aria-hidden="true" /> Confirm as Copilot (confirm_plan)
                    </button>
                  )}
                </div>
              )}
              {data?.thread && !data?.plan && (
                // The Orchestrator asked something first: answer it on the same thread, as an MCP client does.
                <form
                  className="cop-reply"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!reply.trim()) return;
                    call("request_work", { thread: data.thread, request: reply.trim() });
                    setReply("");
                  }}
                >
                  <input type="text" maxLength={1500} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={`Answer on thread ${data.thread}`} aria-label="Answer the AI Orchestrator" />
                  <button type="submit" className="btn-primary" disabled={busy || !reply.trim()} data-perm="integrations.manage">
                    <Send size={14} aria-hidden="true" /> Reply
                  </button>
                </form>
              )}
              {data?.sources?.length > 0 && <small className="cop-sources">Sources: {data.sources.map((s) => s.title || s.system).filter(Boolean).slice(0, 5).join(" · ")}</small>}
              {data?.missions?.length > 0 &&
                data.missions.map((m) => (
                  <button key={m.id} type="button" className="link-button" onClick={() => onOpenWorkflow?.(m.id)}>
                    <ExternalLink size={12} aria-hidden="true" /> Open mission {m.id}
                  </button>
                ))}
              {mission && (
                <button type="button" className="link-button" onClick={() => onOpenWorkflow?.(mission)}>
                  <ExternalLink size={12} aria-hidden="true" /> Open mission {mission}
                </button>
              )}
              <details>
                <summary>The JSON-RPC response</summary>
                <pre>{JSON.stringify(result.response, null, 2)}</pre>
              </details>
            </div>
          ) : (
            <div className="cop-answer is-empty">Choose a tool and press Send as Copilot.</div>
          )}
        </div>
      </div>
    </section>
  );
}

const CHECKS = [
  ["identity", "Identity to register"],
  ["permissions", "Permissions with limits"],
  ["humanInLoop", "A person in the loop"],
  ["tools", "Tools"],
  ["audit", "Audit trail"],
];

function Readiness({ view }) {
  const cmd = agent365Commands(view);
  const commands = [cmd.script, cmd.setup, cmd.register];
  return (
    <section className="cop-card cop-ready" aria-label="Agent 365 readiness">
      <header className="cop-card-head">
        <ShieldCheck size={16} aria-hidden="true" />
        <h3>Agent 365 readiness</h3>
        <span className="chip chip-ok">
          {view.agents.filter((a) => Object.values(a.checks).every(Boolean)).length} of {view.agents.length} ready
        </span>
      </header>
      <div className="cop-table" role="table" aria-label="AI agents">
        <div className="cop-tr is-head" role="row">
          <span role="columnheader">AI agent</span>
          <span role="columnheader" title="Allowed · with a person's approval · denied">
            Permissions
          </span>
          <span role="columnheader">Autonomy</span>
          <span role="columnheader">Tools</span>
          <span role="columnheader">Checks</span>
        </div>
        {view.agents.map((a) => (
          <div key={a.key} className="cop-tr" role="row">
            <span role="cell" className="cop-who">
              <Avatar look={agentLook(a)} />
              <span>
                <b>{agentDisplay(a).name}</b>
                <small>{agentDisplay(a).title}</small>
              </span>
            </span>
            <span role="cell" className="cop-perms" title={`${a.allowed} allowed · ${a.withApproval} with a person's approval · ${a.denied} denied`}>
              <i className="is-ok">{a.allowed}</i>
              <i className="is-warn">{a.withApproval}</i>
              <i className="is-bad">{a.denied}</i>
            </span>
            <span role="cell">{a.autonomy ?? "-"}</span>
            <span role="cell" title={a.tools.join(", ")}>
              {a.tools.length}
            </span>
            <span role="cell" className="cop-checks">
              {CHECKS.map(([k, label]) => (a.checks[k] ? <CircleCheck key={k} size={14} className="is-ok" aria-label={label} /> : <CircleX key={k} size={14} className="is-bad" aria-label={`${label}: missing`} />))}
            </span>
          </div>
        ))}
      </div>
      <h4>Register with Agent 365</h4>
      {commands.map((c) => (
        <CopyField key={c} value={c} />
      ))}
    </section>
  );
}

function Keys({ view, onChange }) {
  const [form, setForm] = useState({ name: "Power Automate · Operations", client: "automate", scope: "act" });
  const [busy, setBusy] = useState(null);
  const [created, setCreated] = useState(null);
  const [error, setError] = useState(null);
  const shared = view.clients.find((c) => c.key === form.client)?.shared ?? false;
  const create = async () => {
    setBusy("create");
    setError(null);
    try {
      setCreated(await api.copilotCreateKey(form));
      onChange();
    } catch (e) {
      if (!e.denied) setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const revoke = async (id) => {
    setBusy(id);
    setError(null);
    try {
      await api.copilotRevokeKey(id);
      if (created?.key.id === id) setCreated(null);
      onChange();
    } catch (e) {
      if (!e.denied) setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="cop-card cop-keys" aria-label="Connector keys">
      <header className="cop-card-head">
        <KeyRound size={16} aria-hidden="true" />
        <h3>Connector keys</h3>
        <span className="chip chip-muted">{view.today.activeKeys} active</span>
      </header>
      <p className="cop-note">For systems and automation; a key acts as its creator and is shown once.</p>
      <div className="cop-form">
        <label className="is-wide">
          Name
          <input type="text" maxLength={60} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
        </label>
        <label>
          Used by
          <select
            value={form.client}
            onChange={(e) => {
              const next = view.clients.find((c) => c.key === e.target.value);
              setForm((f) => ({ ...f, client: e.target.value, scope: next?.shared ? "read" : "act", name: `${CLIENT_HINT[e.target.value] ?? "Client"} · Operations` }));
            }}
          >
            {view.clients.map((c) => (
              <option key={c.key} value={c.key}>
                {CLIENT_HINT[c.key] ?? c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          May
          <select value={form.scope} onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value }))}>
            {view.scopes.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-primary cop-run" onClick={create} disabled={Boolean(busy)} data-perm="integrations.manage">
          {busy === "create" ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <KeyRound size={15} aria-hidden="true" />} Create key
        </button>
      </div>
      {shared && form.scope === "act" && (
        <p className="cop-state is-warn">
          <CircleAlert size={13} aria-hidden="true" /> Everyone who uses {CLIENT_HINT[form.client]} with this key will act as you. For each person to act as themselves, use Microsoft Entra ID sign-in.
        </p>
      )}
      {created && (
        <div className="cop-secret" role="status">
          <b>Copy the key now: it is not shown again.</b>
          <CopyField label="Key" value={created.secret} />
          {created.key.expiresAt && <small>Made from the open demo link without signing in: it works until {new Date(created.key.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}. Sign in to make a key without an end date.</small>}
          <small>Clients send it as a header: Authorization: Bearer atw_…</small>
        </div>
      )}
      {error && (
        <p className="cop-result is-bad" role="alert">
          {error}
        </p>
      )}
      <ul className="cop-list">
        {view.keys.map((k) => (
          <li key={k.id} className={k.status !== "active" ? "is-off" : undefined}>
            <KeyRound size={15} className={k.status === "active" ? "is-ok" : undefined} aria-hidden="true" />
            <span className="cop-list-main">
              <b>{k.name}</b>
              <small>
                {k.hint} · {k.scopeLabel} · as {k.createdBy}
                {k.shared && k.scope === "act" ? " for everyone who uses it" : ""} · {k.calls ? `${n(k.calls)} calls, last ${timeAgo(k.lastUsedAt)}` : "not used yet"}
                {k.expiresAt && k.status === "active" ? ` · made without signing in: works until ${new Date(k.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}
              </small>
            </span>
            {k.status === "active" ? (
              <button type="button" className="cop-icon-btn is-danger" onClick={() => revoke(k.id)} disabled={Boolean(busy)} aria-label={`Revoke ${k.name}`} title="Revoke" data-perm="integrations.manage">
                {busy === k.id ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
              </button>
            ) : (
              <span className="chip chip-muted">{k.status === "expired" ? "Expired" : "Revoked"}</span>
            )}
          </li>
        ))}
        {!view.keys.length && <li className="cop-empty">No keys yet: create one for each client that connects.</li>}
      </ul>
    </section>
  );
}

function Calls({ view, onOpenWorkflow }) {
  return (
    <section className="cop-card cop-calls" aria-label="Calls from Copilot and other agents">
      <header className="cop-card-head">
        <Network size={16} aria-hidden="true" />
        <h3>Calls from Copilot and other agents</h3>
        <span className="chip chip-info">{n(view.today.calls)} today</span>
      </header>
      <ul className="cop-list">
        {view.calls.map((c) => (
          <li key={c.id}>
            {c.ok ? <CircleCheck size={15} className="is-ok" aria-hidden="true" /> : <CircleX size={15} className="is-bad" aria-hidden="true" />}
            <span className="cop-list-main">
              <b>
                {c.client} → {c.tool ?? "connected"}
              </b>
              <small>
                {c.clock} · as {c.as}
                {c.org ? ` (${c.org})` : ""}
                {c.ms ? ` · ${n(c.ms)} ms` : ""}
                {c.summary ? ` · ${c.summary}` : ""}
              </small>
            </span>
            {c.missionId && (
              <button type="button" className="link-button" onClick={() => onOpenWorkflow?.(c.missionId)}>
                {c.missionId}
              </button>
            )}
          </li>
        ))}
        {!view.calls.length && <li className="cop-empty">No calls yet. Connect Copilot with a key, or use the console above.</li>}
      </ul>
    </section>
  );
}

function Doors({ view, onChange }) {
  const [mode, setMode] = useState("entra");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const valid = REFERENCE.test(ref.trim());
  const sso = mode === "entra";
  const download = `/api/copilot/agent-package?auth=${mode}${valid ? `&ref=${encodeURIComponent(ref.trim())}` : ""}`;
  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.teamsSettings({ copilot: !view.teamsApp.copilot });
      onChange();
    } catch (e) {
      if (!e.denied) setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cop-doors">
      <section className="cop-door">
        <span className="cop-door-num">1</span>
        <h3>Microsoft 365 Copilot</h3>
        <p>A declarative agent in Copilot that acts from the live operation{sso ? ", as the person asking" : ""}.</p>
        <div className="seg seg-mini cop-mode" role="radiogroup" aria-label="Who the agents act as">
          <button type="button" role="radio" aria-checked={sso} aria-pressed={sso} onClick={() => setMode("entra")}>
            Each person signs in
          </button>
          <button type="button" role="radio" aria-checked={!sso} aria-pressed={!sso} onClick={() => setMode("key")}>
            One connector key
          </button>
        </div>
        {sso ? (
          <>
            <p className={`cop-state is-${view.entra.on ? "ok" : "warn"}`}>
              {view.entra.on ? <ShieldCheck size={13} aria-hidden="true" /> : <CircleAlert size={13} aria-hidden="true" />}
              {view.entra.on ? `Microsoft Entra ID sign-in is on: the agents act as each person, with their own role` : "Microsoft Entra ID sign-in is not set up yet (Admin › Copilot & MCP sign-in, or COPILOT_ENTRA_CLIENT_ID in the deployment)"}
            </p>
            {view.entra.on && view.entra.external?.tenants?.length > 0 && (
              <small className="cop-fine" data-raw>
                Also people of {view.entra.external.tenants.length === 1 ? "another organisation" : `${view.entra.external.tenants.length} other organisations`} ({view.entra.external.tenants.join(", ")}): roles by account name in Access management, else {view.entra.external.defaultRole ?? "nothing until they are given one"}.
              </small>
            )}
            <details className="cop-more">
              <summary>Set-up steps</summary>
              <ol className="cop-steps">
                <li>Secure the server with a Microsoft Entra app registration; enter its client ID in Admin › Copilot & MCP sign-in (Entra app (client) ID).</li>
                <li>In the Teams developer portal (Tools › Microsoft Entra SSO client ID registration), register the server URL and that client ID.</li>
                <li>Add the Application ID URI it gives to the app registration and to More audiences in Admin › Copilot & MCP sign-in, then paste the registration ID here and upload the package.</li>
              </ol>
              <CopyField label="Redirect URI" value={view.entra.consentRedirect} />
              <CopyField label="Authorised client app" value={view.entra.tokenStore} />
            </details>
          </>
        ) : (
          <>
            <p className="cop-state is-warn">
              <CircleAlert size={13} aria-hidden="true" /> Everyone who uses the agent then acts as the key's owner: keep it read-only, or let people sign in.
            </p>
            <details className="cop-more">
              <summary>Set-up steps</summary>
              <ol className="cop-steps">
                <li>Create a connector key for Microsoft 365 Copilot (below).</li>
                <li>In the Teams developer portal (Tools › API key registration), register it for the server URL and paste the registration ID here.</li>
                <li>Upload the package in Teams (Apps › Manage your apps) or the Microsoft 365 admin center.</li>
              </ol>
            </details>
          </>
        )}
        <label className="cop-ref">
          {sso ? "Microsoft Entra SSO registration ID" : "API key registration ID"}
          <input type="text" value={ref} placeholder="From the Teams developer portal" onChange={(e) => setRef(e.target.value)} spellCheck={false} />
        </label>
        <a className={`btn-primary cop-download${valid ? "" : " is-template"}`} href={download} download>
          <Download size={15} aria-hidden="true" /> {valid ? "Download the Copilot agent" : "Download the agent template"}
        </a>
        <small className="cop-fine">
          Manifest {view.package.manifestVersion} · declarative agent {view.package.agentSchema} · plugin {view.package.pluginSchema} with an MCP runtime ({sso ? "OAuthPluginVault" : "ApiKeyPluginVault"}) · checked against Microsoft's schemas
        </small>
        <div className="cop-toggle-row">
          <span>
            <b>Also in Copilot Chat</b>
            <small>
              The Teams bot as a custom engine agent: the same chats, cards and approvals, as each person in Teams (Teams app {view.teamsApp.version}, manifest {view.teamsApp.manifestVersion}).
            </small>
          </span>
          <button type="button" role="switch" aria-checked={view.teamsApp.copilot} aria-label="Also in Microsoft 365 Copilot Chat" className={`cop-switch${view.teamsApp.copilot ? " is-on" : ""}`} onClick={toggle} disabled={busy} data-perm="integrations.manage">
            <i />
          </button>
        </div>
        {error && (
          <p className="cop-result is-bad" role="alert">
            {error}
          </p>
        )}
      </section>
      <section className="cop-door">
        <span className="cop-door-num">2</span>
        <h3>Copilot Studio and Agent 365</h3>
        <p>Add this MCP server as a tool in Copilot Studio, Agent 365, GitHub Copilot or Azure AI Foundry.</p>
        <CopyField label="Server URL" value={view.endpoints.mcp} />
        <ul className="cop-facts">
          <li>
            <b>Sign-in</b> {view.entra.on ? "Microsoft Entra ID (OAuth 2.0): each person, with their own role" : "Microsoft Entra ID (OAuth 2.0), once set up"}; or a connector key for systems
          </li>
          <li>
            <b>Transport</b> {view.server.transport}
          </li>
          <li>
            <b>Protocol</b> MCP {view.server.protocols.join(" · ")}
          </li>
          <li>
            <b>Tools</b> {view.tools.filter((t) => t.scope === "read").length} read · {view.tools.filter((t) => t.scope === "act").length} act
          </li>
        </ul>
        <div className="cop-tools">
          {view.tools.map((t) => (
            <span key={t.name} className={`cop-tool is-${t.scope}`} title={t.description}>
              {t.name}
            </span>
          ))}
        </div>
      </section>
      <section className="cop-door">
        <span className="cop-door-num">3</span>
        <h3>Agent to agent (A2A)</h3>
        <p>Other AI agents find the workforce from its agent card; each agent is a skill.</p>
        <CopyField label="Agent card" value={view.endpoints.agentCard} />
        <CopyField label="Endpoint" value={view.endpoints.a2a} />
        <div className="cop-skills">
          {view.agents.map((a) => (
            <span key={a.key} className="cop-skill">
              <Avatar look={agentLook(a)} />
              {a.name}
            </span>
          ))}
        </div>
        <a className="link-button cop-card-link" href={view.endpoints.agentCard} target="_blank" rel="noreferrer">
          <ExternalLink size={12} aria-hidden="true" /> Open the agent card
        </a>
      </section>
    </div>
  );
}
export default function CopilotPage({ onOpenWorkflow }) {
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
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [load]);
  const kpis = useMemo(
    () =>
      view
        ? [
            [n(view.agents.length), "AI agents available to Copilot"],
            [n(view.tools.length), "tools on the MCP server"],
            [n(view.today.calls), "calls from Copilot and agents today"],
            [n(view.today.activeKeys), "connected clients (keys)"],
          ]
        : [],
    [view],
  );

  if (!view)
    return (
      <div className="cop cop-loading">
        {error ? (
          `Could not load Copilot & MCP: ${error}`
        ) : (
          <>
            <LoaderCircle size={18} className="spin" aria-hidden="true" /> Loading Copilot & MCP…
          </>
        )}
      </div>
    );

  return (
    <div className="cop">
      <header className="cop-hero">
        <span className="cop-hero-mark" aria-hidden="true">
          <Sparkles size={28} />
        </span>
        <div className="cop-hero-text">
          <span className="cop-kicker">Microsoft 365 Copilot · Copilot Studio · Agent 365 · MCP · A2A</span>
          <h2>The same AI workforce, wherever people work with AI</h2>
          <p>Copilot and other AI agents call the workforce over MCP and A2A, as the signed-in person.</p>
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

      <Flow view={view} />
      <Doors view={view} onChange={load} />

      <div className="cop-row">
        <Console view={view} onOpenWorkflow={onOpenWorkflow} />
        <Readiness view={view} />
      </div>
      <div className="cop-row">
        <Keys view={view} onChange={load} />
        <Calls view={view} onOpenWorkflow={onOpenWorkflow} />
      </div>
      {!view.hosted && (
        <p className="cop-note cop-foot">
          <ArrowRight size={12} aria-hidden="true" /> Copilot reaches the app through its public address, and this server has none (PUBLIC_HOSTNAME). The console works all the same.
        </p>
      )}
    </div>
  );
}
