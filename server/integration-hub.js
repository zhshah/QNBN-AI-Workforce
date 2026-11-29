// The Integration Hub: how other organisations and their systems work with the AI workforce. The doors are open
// standards: MCP (Microsoft 365 Copilot, Copilot Studio, Agent 365, GitHub Copilot, Azure AI Foundry), A2A (partners' AI
// agents, both ways), the TM Forum Open APIs (operators' OSS/BSS, in the Telecommunications edition) and webhooks (any
// business system). For each door: who is connected, what came through it today and what that got done. Then one feed of
// everything that came through, the controls every door shares, and the Microsoft Cloud services underneath (live from the
// app's own telemetry).
import { agentAccess } from "./agent-access.js";
import { agentMesh } from "./agent-mesh.js";
import { config } from "./config.js";
import { copilot } from "./copilot.js";
import { dynamicsHealth } from "./d365-health.js";
import { guardrails } from "./guardrails.js";
import { industry } from "./industry.js";
import { AGENTS } from "./personas.js";
import { qnbn } from "./qnbn.js";
import { signalHub } from "./signal-hub.js";
import { telemetry } from "./telemetry.js";
import { tmf } from "./tmf.js";

const MINUTE = 60_000;
const LIVE = 15 * MINUTE;
const RANK = { down: 3, degraded: 2, ok: 1, idle: 0 };

// The Microsoft Cloud services underneath, each from the telemetry keys that measure it.
const CLOUD = [
  { id: "openai", label: "Azure OpenAI", sub: "Reasoning for every agent", group: "ai", icon: "brain", keys: ["openai", "foundry"] },
  { id: "voicelive", label: "Azure AI Voice Live", sub: "Real-time voice on calls", group: "ai", icon: "mic", keys: ["voicelive", "speech"] },
  { id: "search", label: "Azure AI Search", sub: "Grounding in records and runbooks", group: "ai", icon: "search", keys: ["search", "embeddings"] },
  { id: "docintel", label: "Document Intelligence", sub: "Invoices, permits, passports", group: "ai", icon: "file", keys: ["docintel"] },
  { id: "d365", label: "Dynamics 365", sub: "Customer Service · Sales · Field Service", group: "business", icon: "building", keys: ["d365", "d365-sales", "d365-service", "d365-cc"] },
  { id: "m365", label: "Microsoft 365", sub: "Outlook mailbox · Graph", group: "business", icon: "mail", keys: ["m365"] },
  { id: "teams", label: "Microsoft Teams", sub: "Approvals · alerts · chat", group: "business", icon: "teams", keys: ["teams"] },
  { id: "fabric", label: "Microsoft Fabric", sub: "Eventhouse · real-time analytics", group: "data", icon: "database", keys: ["fabric-ingest", "fabric-query"] },
  { id: "sql", label: "Azure SQL", sub: "Agents, processes, runbooks", group: "data", icon: "server", keys: ["sql"] },
  { id: "maps", label: "Azure Maps", sub: "Weather · live traffic routes", group: "data", icon: "map", keys: ["maps"] },
  { id: "acs-voice", label: "ACS voice", sub: "AI phone calls in and out", group: "channels", icon: "phone", keys: ["acs-calls", "eventgrid"] },
  { id: "acs-messaging", label: "ACS SMS & email", sub: "Notifications and replies", group: "channels", icon: "message", keys: ["acs-sms", "acs-email"] },
  { id: "whatsapp", label: "WhatsApp & SMS", sub: "Infobip · two-way", group: "channels", icon: "whatsapp", keys: ["infobip", "acs-whatsapp"] },
];
// Where the work that comes through the doors lands: the systems of record (the map's right-hand side).
const RECORDS = ["d365", "m365", "teams", "fabric", "sql", "search"];

// Which door a connector key is for, by its client.
const MCP_CLIENTS = new Set(["m365", "studio", "agent365", "github", "foundry", "other"]);
const SYSTEM_CLIENTS = new Set(["automate", "system"]);
const CONSOLE = "Test console";

const sum = (xs) => xs.reduce((a, b) => a + (b ?? 0), 0);
const within = (iso, ms) => Number.isFinite(Date.parse(iso)) && Date.now() - Date.parse(iso) < ms;
const latest = (...isos) => isos.filter((x) => Number.isFinite(Date.parse(x))).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};
const dayOf = (at) => new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone ?? "Asia/Qatar" }).format(new Date(at));
const groupBy = (xs, key) => {
  const out = new Map();
  for (const x of xs) {
    const k = key(x);
    if (k) out.set(k, [...(out.get(k) ?? []), x]);
  }
  return out;
};

/** One service from its telemetry keys: the worst state, traffic summed, the slowest p95, the latest error. */
function measured(def, services) {
  const parts = def.keys.map((k) => services[k]).filter(Boolean);
  const state = parts.reduce((s, p) => (RANK[p.state] > RANK[s] ? p.state : s), "idle");
  return {
    id: def.id,
    label: def.label,
    sub: def.sub,
    group: def.group,
    icon: def.icon,
    state,
    perMinute: sum(parts.map((p) => p.perMinute)),
    calls15m: sum(parts.map((p) => p.calls15m)),
    errors15m: sum(parts.map((p) => p.errors15m)),
    p95: parts.length ? Math.max(0, ...parts.map((p) => p.p95 ?? 0)) || null : null,
    today: sum(parts.map((p) => p.today?.calls)),
    lastError: parts.map((p) => p.lastError).find(Boolean) ?? null,
  };
}

/** Someone at the other end of a door: "live" (traffic in 15 minutes), "connected" (set up, quiet) or "ready" (nobody yet). */
const party = (id, name, sub, { state = "connected", count = null, unit = null, kind, hosted = false, go = null }) => ({ id, name, sub, state, count, unit, kind, hosted, go });
const keyParty = (k) => party(`key:${k.id}`, k.name, `${k.clientLabel} · ${k.scopeLabel.toLowerCase()} · acts as ${k.createdBy}`, { state: within(k.lastUsedAt, LIVE) ? "live" : "connected", count: k.calls ?? 0, unit: "calls", kind: "key" });

export function integrationHub() {
  const snap = telemetry.snapshot();
  const services = snap.services ?? {};
  const t = tmf.view();
  const c = copilot.view();
  const s = signalHub.view();
  const m = agentMesh.view();
  const g = guardrails.view();
  const telecom = industry.active().id === "telecom";
  const today = dayOf(Date.now());

  const calls = (c.calls ?? []).filter((r) => r.kind !== "initialize");
  const real = calls.filter((r) => r.client !== CONSOLE);
  const keys = (c.keys ?? []).filter((k) => k.status === "active");
  const partners = m.partners ?? [];
  const exchanges = m.exchanges ?? [];
  const listeners = (t.listeners ?? []).filter((l) => !l.sandbox);
  const byKind = c.today?.byKind ?? {};
  const missionsBy = c.today?.missionsBy ?? {};
  const acts = new Set((c.tools ?? []).filter((x) => x.scope === "act").map((x) => x.name));
  const lastOf = (rows) => rows[0]?.at ?? null;

  // ---- the doors ----

  // MCP: Copilot and other AI assistants. Parties: their connector keys, and the Copilots people signed in from.
  const mcpRows = real.filter((r) => r.kind === "mcp");
  const signedIn = groupBy(
    mcpRows.filter((r) => r.signedIn && dayOf(r.at) === today),
    (r) => r.clientLabel,
  );
  const mcpParties = [
    ...keys.filter((k) => MCP_CLIENTS.has(k.client)).map(keyParty),
    ...[...signedIn].map(([label, rows]) => party(`entra:${label}`, label, `${new Set(rows.map((r) => r.as)).size} people signed in with Microsoft Entra ID`, { state: rows.some((r) => within(r.at, LIVE)) ? "live" : "connected", count: rows.length, unit: "calls today", kind: "people" })),
  ];
  const mcp = {
    id: "mcp",
    tab: "copilot",
    name: "Copilot & MCP",
    standard: `Model Context Protocol ${c.server?.protocols?.[0] ?? ""} · Streamable HTTP`.trim(),
    who: "Microsoft 365 Copilot, Copilot Studio, Agent 365, GitHub Copilot, Azure AI Foundry or any MCP client",
    endpoint: c.endpoints?.mcp ?? null,
    auth: c.entra?.on ? "Microsoft Entra ID sign-in (acts as the person) or a connector key (acts as its creator)" : "A connector key, acting as the person who created it",
    can: (c.tools ?? []).map((x) => ({ name: x.name, title: x.title, act: x.scope === "act" })),
    received: byKind.mcp ?? 0,
    work: sum(Object.entries(c.today?.byTool ?? {}).filter(([name]) => acts.has(name)).map(([, n]) => n)),
    figures: [
      [byKind.mcp ?? 0, "tool calls today"],
      [sum(Object.entries(c.today?.byTool ?? {}).filter(([name]) => acts.has(name)).map(([, n]) => n)), "asked to act"],
      [missionsBy.mcp ?? 0, "missions started"],
    ],
    last: lastOf(calls.filter((r) => r.kind === "mcp")),
    parties: mcpParties.length ? mcpParties : ["m365", "studio", "agent365"].map((k) => party(`ready:${k}`, (c.clients ?? []).find((x) => x.key === k)?.label ?? k, "Ready: add the agent package or a connector key", { state: "ready", kind: "ready" })),
  };

  // A2A: partners' AI agents, both ways. Parties: the partner agents (hosted here for the demo, or external by their card)
  // and the agents that called this workforce's own agent card.
  const a2aIn = real.filter((r) => r.kind === "a2a");
  const callersIn = groupBy(a2aIn, (r) => r.client);
  const a2a = {
    id: "a2a",
    tab: "partners",
    name: "Partner agents · A2A",
    standard: m.protocol ?? "A2A · JSON-RPC 2.0",
    who: telecom ? "Operators' NOC agents, contractors' and authorities' agents, Copilot Studio and Azure AI Foundry agents" : "Partners' agents (transport, suppliers, travel), Copilot Studio and Azure AI Foundry agents",
    endpoint: c.endpoints?.a2a ?? null,
    card: c.endpoints?.agentCard ?? null,
    auth: c.entra?.on ? "A connector key or a Microsoft Entra ID token" : "A connector key, acting as the person who created it",
    can: telecom
      ? [
          { title: "Report a fault on a circuit, in plain words" },
          { title: "Ask about its organisation's tickets, orders and circuits" },
          { title: "Ask for work: the service desk hands it to the right agents and teams" },
          { title: `Be asked: QNBN's agents ask ${partners.slice(0, 3).map((p) => p.organisation ?? p.name).join(", ") || "partners' agents"}` },
        ]
      : [
          { title: "Message an agent by name, or the Concierge" },
          { title: "Ask about rooms, rates, bookings and the building" },
          { title: "Ask for work: the agent starts it and says what happens next" },
          { title: `Be asked: the agents ask ${partners.slice(0, 3).map((p) => p.organisation ?? p.name).join(", ") || "partners' agents"}` },
        ],
    received: byKind.a2a ?? 0,
    work: (missionsBy.a2a ?? 0) + (m.stats?.today ?? 0),
    figures: [
      [byKind.a2a ?? 0, "messages in today"],
      [m.stats?.today ?? 0, "asked of partners"],
      [m.stats?.redacted ?? 0, "personal details removed"],
    ],
    last: latest(lastOf(calls.filter((r) => r.kind === "a2a")), exchanges[0]?.at),
    parties: [
      ...partners.map((p) => party(`partner:${p.id}`, p.organisation ?? p.name, `${p.name}${p.hosted ? " · demo agent hosted here" : " · external agent"}`, { state: within(p.lastAt, LIVE) ? "live" : "connected", count: p.exchanges ?? 0, unit: "messages", kind: "partner", hosted: Boolean(p.hosted), go: `partners:${p.id}` })),
      ...[...callersIn].map(([client, rows]) => party(`a2a-in:${client}`, client, "Calls this workforce's agent card", { state: rows.some((r) => within(r.at, LIVE)) ? "live" : "connected", count: rows.length, unit: "messages", kind: "caller" })),
    ],
  };

  // TM Forum Open APIs: an operator's OSS/BSS orders, qualifies, reports faults and listens to events, system to system.
  const tmfRows = (t.calls ?? []).filter((x) => x.via !== "console");
  const tmfDoor = telecom
    ? {
        id: "tmf",
        tab: "tmf",
        name: "TM Forum Open APIs",
        standard: "TMF630 REST · Open API v4 · HMAC-signed events",
        who: "Operators' OSS/BSS: ordering, assurance and inventory systems",
        endpoint: t.base ?? null,
        internalEndpoint: t.internalBase ?? null,
        auth: "A connector key for an OSS/BSS; events signed HMAC-SHA256 to each listener",
        can: (t.apis ?? []).map((a) => ({ name: a.id, title: `${a.id} ${a.name}`, act: a.operations?.some((o) => /POST|PATCH/i.test(o)) ?? false })),
        received: t.stats?.callsToday ?? 0,
        work: (t.stats?.writesToday ?? 0) + (t.stats?.deliveredToday ?? 0),
        figures: [
          [t.stats?.callsToday ?? 0, "API calls today"],
          [t.stats?.writesToday ?? 0, "tickets, orders and alarms"],
          [t.stats?.deliveredToday ?? 0, "events delivered"],
        ],
        last: latest(lastOf(t.calls ?? []), t.deliveries?.[0]?.at),
        parties: (() => {
          const out = [
            ...keys.filter((k) => k.client === "oss").map(keyParty),
            ...listeners.map((l) => party(`hook:${l.id}`, hostOf(l.callback), `Listens to ${l.api} events${l.paused ? " · paused" : ""}`, { state: l.paused ? "ready" : within(l.lastAt, LIVE) ? "live" : "connected", count: (l.delivered ?? 0) + (l.failed ?? 0), unit: "events", kind: "listener" })),
          ];
          return out.length ? out : [party("ready:oss", "An operator's OSS/BSS", "Ready: create a connector key for it", { state: "ready", kind: "ready" })];
        })(),
        callers: tmfRows.length,
      }
    : null;

  // Webhooks: any business system sends what happened; the connector maps it (or the AI triages words) to the agent's work.
  const fired = (s.connectors ?? []).filter((x) => x.today > 0);
  const hooks = {
    id: "webhooks",
    tab: "webhooks",
    name: "Webhooks & signals",
    standard: "HTTPS · JSON as the system sends it",
    who: [...new Set((s.connectors ?? []).flatMap((x) => String(x.via ?? "").split(" · ")))].filter((x) => x && !/^any |^email|^chat|^a webhook/i.test(x)).slice(0, 6).join(", ") || "Any system that can call a webhook",
    endpoint: s.endpoint ?? null,
    internalEndpoint: s.internalEndpoint ?? null,
    auth: "A connector key, acting as the person who created it",
    can: (s.connectors ?? []).map((x) => ({ name: x.key, title: x.name, act: true })),
    received: s.today?.signals ?? 0,
    work: (s.today?.acted ?? 0) + (s.today?.planned ?? 0) + (s.today?.records ?? 0),
    figures: [
      [s.today?.signals ?? 0, "signals today"],
      [(s.today?.acted ?? 0) + (s.today?.planned ?? 0) + (s.today?.records ?? 0), "turned into work"],
      [s.today?.minutesSaved ?? 0, "staff minutes saved"],
    ],
    last: lastOf(s.signals ?? []),
    parties: (() => {
      const out = [
        ...keys.filter((k) => SYSTEM_CLIENTS.has(k.client)).map(keyParty),
        ...fired.map((x) => party(`signal:${x.key}`, x.name, x.via, { state: within(x.last?.at, LIVE) ? "live" : "connected", count: x.today, unit: "today", kind: "system" })),
      ];
      return out.length ? out : (s.connectors ?? []).slice(0, 3).map((x) => party(`ready:${x.key}`, x.name, `Ready: ${x.via}`, { state: "ready", kind: "ready" }));
    })(),
  };

  const doors = [mcp, a2a, tmfDoor, hooks].filter(Boolean).map((d) => ({ ...d, state: within(d.last, LIVE) ? "live" : "open" }));

  // ---- everything that came through, newest first ----

  const toolTitle = Object.fromEntries((c.tools ?? []).map((x) => [x.name, x.title]));
  const feed = [
    ...calls.map((r) => ({ id: r.id, at: r.at, door: r.kind === "a2a" ? "a2a" : "mcp", dir: "in", party: r.client === CONSOLE ? `${r.clientLabel} (test console)` : r.client, as: r.org ? `${r.as} (${r.org})` : r.as, what: r.kind === "a2a" ? "Message to the desk" : (toolTitle[r.tool] ?? r.tool), detail: r.summary ?? null, ok: r.ok !== false, missionId: r.missionId ?? null, record: null, test: r.client === CONSOLE })),
    ...exchanges.map((e) => ({ id: e.id, at: e.at, door: "a2a", dir: "out", party: e.organisation ?? e.partnerName, as: e.fromName, what: `Asked ${e.partnerName}`, detail: e.reply ?? e.text ?? null, ok: e.state !== "failed", missionId: e.missionId ?? null, record: e.threadId ?? null, test: false })),
    ...(telecom ? (t.calls ?? []) : []).map((x, i) => ({ id: `TMF-${Date.parse(x.at)}-${i}`, at: x.at, door: "tmf", dir: "in", party: x.caller, as: null, what: `${x.method} ${x.api ?? x.path}`, detail: x.name ?? x.path, ok: x.status < 400, status: x.status, missionId: null, record: x.ref ?? null, test: x.via === "console" })),
    ...(telecom ? (t.deliveries ?? []) : []).map((d) => ({ id: d.id, at: d.at, door: "tmf", dir: "out", party: d.target, as: null, what: d.eventType, detail: d.title ?? null, ok: Boolean(d.ok), missionId: null, record: null, test: Boolean(d.test) })),
    ...(s.signals ?? []).map((x) => ({ id: x.id, at: x.at, door: "webhooks", dir: "in", party: x.connectorName, as: x.by, what: x.title, detail: x.summary ?? null, ok: x.status !== "failed", status: x.status, missionId: x.missionId ?? null, record: x.record ?? null, test: Boolean(x.test) })),
  ]
    .filter((r) => Number.isFinite(Date.parse(r.at)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 40);

  // ---- the controls every door shares ----

  const waiting = agentAccess.requests().filter((r) => r.status === "pending").length;
  const refused = (c.today?.failed ?? 0) + (telecom ? (t.stats?.errorsToday ?? 0) : 0);
  const governance = [
    { id: "identity", title: "Acts as a person", line: "A key acts as the person who created it, within that person's roles; Copilot users sign in as themselves.", figure: keys.length, label: "active keys" },
    { id: "rbac", title: "Permissions", line: "A read-only key only reads; acting needs a key that may act and the person's permission.", figure: refused, label: "refused or failed today" },
    { id: "approvals", title: "People approve", line: "Above an agent's limit, the designated person decides in Microsoft Teams.", figure: waiting, label: "waiting for a person" },
    { id: "guardrails", title: "Guardrails", line: "Personal details are removed before a message leaves for a partner's agent.", figure: g.stats?.redacted ?? 0, label: "removed today" },
    telecom && { id: "signed", title: "Signed events", line: "Each event to a listener is HMAC-SHA256 signed; failures retry, then pause.", figure: listeners.length, label: "listeners" },
    { id: "audit", title: "Rate limit & audit", line: `${c.limits?.perMinute ?? 60} calls a minute per key; every call is audited with who it acted as.`, figure: c.today?.calls ?? 0, label: "calls audited today" },
  ].filter(Boolean);

  // ---- the Microsoft Cloud underneath ----

  const systems = CLOUD.map((def) => measured(def, services));
  // Dynamics 365 does not answer: the workforce goes on and its changes wait to sync, so it is reconnecting, not down.
  const crm = dynamicsHealth.view();
  if (crm.state === "reconnecting") Object.assign(systems.find((x) => x.id === "d365"), { state: "reconnecting", status: `Reconnecting · ${crm.waiting ? `${crm.waiting} change${crm.waiting === 1 ? "" : "s"} waiting to sync` : "nothing waiting to sync"}`, waiting: crm.waiting, lastError: null });
  const live = systems.filter((x) => x.calls15m > 0).length;
  const connected = doors.flatMap((d) => d.parties).filter((p) => p.state !== "ready").length;
  // A partner agent's first message for the console: an operator's NOC reporting a fault on one of its own circuits.
  const circuit = telecom ? (qnbn.services({ client: "ACC-OOREDOO", status: "active", limit: 1 }).items[0] ?? null) : null;

  return {
    at: new Date().toISOString(),
    edition: industry.active().id,
    organisation: config.hotel.name,
    workforce: { name: telecom ? "QNBN AI Workforce" : `${config.hotel.product || "AI Workforce"}`, agents: Object.keys(AGENTS).length },
    kpis: {
      received: sum(doors.map((d) => d.received)),
      work: sum(doors.map((d) => d.work)),
      parties: connected,
      doors: doors.length,
      refused,
    },
    doors,
    feed,
    governance,
    records: RECORDS.map((id) => systems.find((x) => x.id === id)).filter(Boolean),
    systems,
    totals: { systems: systems.length, live, perMinute: sum(systems.map((x) => x.perMinute)), calls15m: sum(systems.map((x) => x.calls15m)), callsToday: snap.totals?.callsToday ?? 0, errorsToday: snap.totals?.errorsToday ?? 0, attention: systems.filter((x) => x.state === "down" || x.state === "degraded").length },
    standards: {
      tmf: telecom ? { apis: t.apis.length, calls24h: t.stats.calls24h, delivered24h: t.stats.delivered24h, listeners: t.listeners.length } : null,
      mcp: { tools: c.tools?.length ?? 0, callsToday: c.today?.calls ?? 0, activeKeys: c.today?.activeKeys ?? 0, endpoint: c.endpoints?.mcp ?? null },
      a2a: { partners: partners.length, exchangesToday: m.stats?.today ?? 0, card: c.endpoints?.agentCard ?? null },
      signals: { connectors: s.connectors?.length ?? 0, signalsToday: s.today?.signals ?? 0, acted: s.today?.acted ?? 0 },
    },
    tmf: telecom ? t : { enabled: false, edition: t.edition },
    samples: {
      a2a: telecom
        ? `This is Ooredoo's NOC agent. Our circuit ${circuit?.id ?? "at the West Bay exchange"} has had no light since 08:40 and our monitoring shows it down. Please open a trouble ticket and tell us when it will be repaired.`
        : "This is Qatar Airways' crew desk agent. Twelve of our crew land at 23:40 tonight: please confirm their late check-in and a transfer from the airport.",
    },
  };
}
