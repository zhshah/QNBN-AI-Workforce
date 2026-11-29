import { config } from "./config.js";
import { telemetry } from "./telemetry.js";
import { AGENTS } from "./personas.js";
import { dayOf, workflows } from "./workflows.js";
import { liveCalls } from "./live-calls.js";
import { designer } from "./designer.js";
import { fabric } from "./fabric.js";
import { dynamics } from "./dynamics.js";
import { mailer } from "./mailer.js";
import { crm } from "./crm.js";
import { settings } from "./settings.js";
import { cloudHealth, NODE_RESOURCES } from "./cloud-health.js";

/**
 * The Live architecture map: every Azure, Microsoft 365, Dynamics 365 and Fabric resource the agents run on, how they
 * connect, and what each is doing right now. Topology comes from the app's own configuration (resource names from its
 * endpoints) and from what Azure says about the deployment's own resources (names, regions and plans, found by
 * server/cloud-health.js); live state from the app's telemetry, its integrations' own status and, where the app's
 * identity may read them, Azure Monitor metrics of the last 24 hours.
 */

const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};
const firstLabel = (url) => hostOf(url).split(".")[0] || null;
const D365_ENV = { sales: "d365-sales", service: "d365-service", contactCenter: "d365-cc" };
const DONE = new Set(["completed", "rejected", "cancelled", "failed"]);

// Where each resource runs and on which plan, as Azure reports the deployment's own resources (nothing until it is read).
const deployed = (nodeId) => {
  const key = NODE_RESOURCES[nodeId]?.[0];
  const r = key ? cloudHealth.info(key) : null;
  return r ? Object.fromEntries(Object.entries({ region: r.region, sku: r.plan, rg: r.resourceGroup }).filter(([, v]) => v)) : {};
};
/** A resource's name as Azure knows it, else what the app's settings call it, else nothing (not set up). */
const named = (key, fallback = null) => cloudHealth.info(key)?.name ?? fallback;
// Dataverse's region from its address (Power Platform datacenter regions: crm4.dynamics.com is Europe, crm15 the UAE…).
const DATAVERSE = { crm: "North America", crm2: "South America", crm3: "Canada", crm4: "Europe", crm5: "Asia Pacific", crm6: "Australia", crm7: "Japan", crm8: "India", crm9: "North America (GCC)", crm11: "United Kingdom", crm12: "France", crm14: "South Africa", crm15: "UAE", crm16: "Germany", crm17: "Switzerland", crm19: "Norway", crm20: "Singapore", crm21: "Korea", crm22: "Sweden" };
const dataverseRegion = (url) => (hostOf(url).endsWith(".dynamics.com") ? (DATAVERSE[hostOf(url).split(".")[1]] ?? null) : null);

// The names the 3D map writes on each resource (the full name is in its details).
const SHORT = {
  guests: "Guests",
  kiosk: "Lobby avatar",
  consoles: "Consoles",
  partners: "Staff & partners",
  "acs-calls": "ACS Calls",
  "acs-messaging": "SMS & WhatsApp",
  "acs-email": "ACS Email",
  eventgrid: "Event Grid",
  app: "AI agents runtime",
  identity: "Entra ID",
  files: "Azure Files",
  acr: "Registry",
  logs: "Log Analytics",
  voicelive: "Voice Live",
  openai: "GPT",
  embeddings: "Embeddings",
  search: "AI Search",
  docintel: "Doc Intelligence",
  sql: "Azure SQL",
  fabric: "Fabric Eventhouse",
  "d365-service": "Customer Service",
  "d365-sales": "Sales",
  "d365-cc": "Contact Center",
  m365: "Exchange Online",
};

// Performance targets the estate is held to (p95 of what the agents measure on every call).
const TARGETS = [
  { id: "openai", label: "AI reasoning (GPT) p95", max: 8000 },
  { id: "voicelive", label: "Voice Live session start p95", max: 3000 },
  { id: "search", label: "Knowledge search p95", max: 1500 },
  { id: "embeddings", label: "Embeddings p95", max: 1500 },
  { id: "d365-service", label: "Dynamics 365 Customer Service p95", max: 2500 },
  { id: "d365-sales", label: "Dynamics 365 Sales p95", max: 2500 },
  { id: "fabric-ingest", label: "Fabric streaming ingest p95", max: 3000 },
  { id: "sql", label: "Azure SQL p95", max: 1000 },
  { id: "acs-sms", label: "ACS messaging p95", max: 3000 },
];
const SEVERITY_WEIGHT = { Sev0: 0.6, Sev1: 0.45, Sev2: 0.25, Sev3: 0.12, Sev4: 0.05 };

/** The resources and how they connect (labels from the app's configuration, names and regions from Azure). */
function topology() {
  const ai = firstLabel(config.voiceLive.endpoint);
  const chatHost = firstLabel(config.chat.endpoint);
  const emb = firstLabel(config.embeddings.endpoint);
  const docIntel = firstLabel(config.docIntel.endpoint);
  const search = firstLabel(config.search.endpoint);
  const acs = firstLabel(config.acs.endpoint);
  const sqlServer = (config.designer.sqlServer || "").split(".")[0] || null;
  const d365 = (key) => firstLabel(config.dynamics[key]);
  // The AI resource Voice Live runs on serves the chat model and Document Intelligence too when they share its endpoint.
  const onFoundry = (label) => (label && label === ai ? named("foundry", label) : label);
  const emailDomain = config.email.sender.split("@")[1] || null;
  const node = (n) => ({ ...deployed(n.id), short: SHORT[n.id], ...n });
  const nodes = [
    // People and devices outside the cloud.
    node({ id: "guests", zone: "edge", kind: "people", label: "Guests & callers", sub: "Phone · WhatsApp · SMS · email", icon: "users" }),
    node({ id: "kiosk", zone: "edge", kind: "people", label: "Lobby avatar kiosk", sub: "Camera · microphone · passport scan", icon: "monitor" }),
    node({ id: "consoles", zone: "edge", kind: "people", label: "Operator consoles", sub: "Browsers · HTTPS, Origin-checked", icon: "laptop" }),
    node({ id: "partners", zone: "edge", kind: "people", label: "Staff & partners", sub: "Engineers · chauffeurs · suppliers", icon: "phone" }),
    // Azure Communication Services and eventing.
    node({ id: "acs-calls", zone: "comms", kind: "azure", label: "ACS Call Automation", sub: `PSTN ${config.acs.callerId || "number not set up"} · bidirectional media`, resource: named("acs", acs), type: "Communication Services", services: ["acs-calls"], icon: "phone-call" }),
    node({ id: "acs-messaging", zone: "comms", kind: "azure", label: "ACS SMS & WhatsApp", sub: "SMS · Advanced Messaging", resource: named("acs", acs), type: "Communication Services", services: ["acs-sms", "acs-whatsapp"], icon: "message" }),
    // ACS Email only sends on a copy without a Microsoft 365 mailbox: with one, every email goes out from the mailbox.
    ...(config.email.mailbox ? [] : [node({ id: "acs-email", zone: "comms", kind: "azure", label: "ACS Email", sub: emailDomain ?? "No sender set up", ...(emailDomain && (emailDomain.endsWith(".azurecomm.net") ? { sku: "Azure-managed domain" } : { sku: `Custom domain · ${emailDomain}` })), resource: named("email"), type: "Email Communication Services", services: ["acs-email"], icon: "mail" })]),
    node({ id: "eventgrid", zone: "comms", kind: "azure", label: "Event Grid → queues", sub: "Incoming calls · WhatsApp · SMS events", resource: named("eventgrid"), type: "Event Grid system topic", services: ["eventgrid", "queues"], icon: "zap" }),
    // The AI agents' runtime.
    node({ id: "app", zone: "core", kind: "azure", label: "AI agents runtime", sub: "Azure Container Apps · Node.js", resource: named("app", process.env.CONTAINER_APP_NAME?.trim() || null), type: "Container App", services: [], icon: "cpu" }),
    node({ id: "identity", zone: "core", kind: "azure", label: "Managed identity · Entra ID", sub: "Keyless access to every service", resource: named("identity"), type: "Managed identity", services: ["entra"], icon: "shield" }),
    node({ id: "files", zone: "core", kind: "azure", label: "Azure Files", sub: "Recordings · missions · messages", resource: named("files"), type: "Storage account", services: ["files"], icon: "folder" }),
    node({ id: "acr", zone: "core", kind: "azure", label: "Container Registry", sub: "Image of every release", resource: named("acr"), type: "Container Registry", services: [], icon: "box" }),
    node({ id: "logs", zone: "core", kind: "azure", label: "Log Analytics", sub: "Container logs · console", resource: named("logs"), type: "Log Analytics workspace", services: [], icon: "scroll" }),
    // Microsoft Foundry.
    node({ id: "voicelive", zone: "ai", kind: "azure", label: "Azure AI Voice Live", sub: `${config.voiceLive.model} · HD voices · avatar`, resource: named("foundry", ai), type: "AI Services (Foundry)", services: ["voicelive"], icon: "audio" }),
    node({ id: "openai", zone: "ai", kind: "azure", label: "Azure OpenAI · GPT", sub: `${config.chat.deployment || "chat model"} · tools · JSON`, resource: onFoundry(chatHost), type: "AI Services (Foundry)", services: ["openai"], icon: "sparkles" }),
    node({ id: "embeddings", zone: "ai", kind: "azure", label: "Azure OpenAI embeddings", sub: config.embeddings.deployment, resource: named("openai", onFoundry(emb)), type: "Azure OpenAI", services: ["embeddings"], icon: "binary" }),
    node({ id: "search", zone: "ai", kind: "azure", label: "Azure AI Search", sub: `Hybrid + vector RAG · ${config.search.index}`, resource: named("search", search), type: "AI Search", services: ["search"], icon: "search" }),
    node({ id: "docintel", zone: "ai", kind: "azure", label: "Document Intelligence", sub: "Passport ID model · self check-in", resource: onFoundry(docIntel), type: "AI Services (Foundry)", services: ["docintel", "speech"], icon: "scan" }),
    // Data.
    node({ id: "sql", zone: "data", kind: "azure", label: "Azure SQL Database", sub: "Designer · agents · scenarios · asset registry", resource: sqlServer, type: "SQL Database", services: ["sql"], icon: "database", db: config.designer.sqlDatabase || null }),
    node({ id: "fabric", zone: "fabric", kind: "fabric", label: "Microsoft Fabric Eventhouse", sub: `${fabric.database || "Not set up"} · Real-Time Intelligence`, resource: named("fabric"), type: "Fabric capacity", services: ["fabric-ingest", "fabric-query"], icon: "waves" }),
    // Microsoft business applications.
    ...Object.entries(D365_ENV)
      .filter(([key]) => config.dynamics[key])
      .map(([key, id]) => node({ id, zone: "d365", kind: "d365", label: { sales: "Dynamics 365 Sales", service: "Dynamics 365 Customer Service", contactCenter: "Dynamics 365 Contact Center" }[key], sub: { sales: "Contacts · AI conversations · upsells", service: "GuestBooking · cases · hand-offs · notes", contactCenter: "Hand-offs to people" }[key], resource: d365(key), type: "Dataverse environment", ...(dataverseRegion(config.dynamics[key]) ? { region: dataverseRegion(config.dynamics[key]) } : {}), services: [id], icon: "briefcase", env: key })),
    node({ id: "m365", zone: "m365", kind: "m365", label: "Microsoft 365 · Exchange", sub: config.email.mailbox || "No mailbox set up", resource: config.email.mailbox ? config.email.mailbox.split("@")[1] : null, type: "Exchange Online", region: "Microsoft 365", services: ["m365"], icon: "inbox" }),
  ];
  const has = new Set(nodes.map((n) => n.id));
  const edge = (from, to, label, services, extra = {}) => (has.has(from) && has.has(to) ? [{ id: `${from}>${to}`, from, to, label, services, ...extra }] : []);
  const edges = [
    ...edge("guests", "acs-calls", "Phone calls", ["acs-calls"]),
    ...edge("guests", "acs-messaging", "WhatsApp & SMS", ["acs-sms", "acs-whatsapp", "eventgrid"]),
    ...edge("acs-calls", "partners", "Agents phone staff & partners", ["acs-calls"]),
    ...edge("acs-calls", "eventgrid", "IncomingCall events", ["eventgrid"]),
    ...edge("acs-messaging", "eventgrid", "Message & delivery events", ["eventgrid"]),
    ...edge("eventgrid", "app", "Storage queues", ["queues", "eventgrid"]),
    ...edge("app", "acs-calls", "Call Automation · media stream", ["acs-calls"], { two: true }),
    ...edge("app", "acs-messaging", "Send SMS & WhatsApp", ["acs-sms", "acs-whatsapp"]),
    ...edge("app", "acs-email", "Send email", ["acs-email"]),
    ...edge("acs-email", "guests", "Email", ["acs-email"]),
    ...edge("consoles", "app", "Live console (WebSocket)", ["consoles"], { two: true }),
    ...edge("kiosk", "app", "Avatar session", ["kiosk"], { two: true }),
    ...edge("app", "voicelive", "Realtime voice (WebSocket)", ["voicelive"], { two: true }),
    ...edge("app", "openai", "GPT: tools, notes, briefings", ["openai"]),
    ...edge("app", "search", "RAG search", ["search"]),
    ...edge("search", "embeddings", "Vectors", ["embeddings"]),
    ...edge("app", "embeddings", "Embeddings", ["embeddings"]),
    ...edge("app", "docintel", "Passport reading", ["docintel", "speech"]),
    ...edge("app", "sql", "Designer data (TDS)", ["sql"]),
    ...edge("app", "files", "Data & recordings", ["files"]),
    ...edge("app", "identity", "Tokens", ["entra"]),
    ...edge("acr", "app", "Container image", []),
    ...edge("app", "logs", "Logs", []),
    ...edge("app", "fabric", "Streaming ingestion · KQL", ["fabric-ingest", "fabric-query"]),
    ...edge("app", "d365-service", "Bookings · cases · activities", ["d365-service"], { two: true }),
    ...edge("app", "d365-sales", "Contacts · conversations · upsells", ["d365-sales"], { two: true }),
    ...edge("app", "d365-cc", "Hand-offs", ["d365-cc"], { two: true }),
    ...edge("app", "m365", "Agent email (Graph)", ["m365"]),
    ...edge("m365", "guests", "Email in and out", ["m365"]),
  ];
  const appRegion = cloudHealth.info("app")?.region ?? null;
  return { nodes, edges, zones: ZONES.map((z) => (z.id === "core" && appRegion ? { ...z, label: `${z.label} · ${appRegion}` } : z)) };
}

const ZONES = [
  { id: "edge", label: "People & devices" },
  { id: "comms", label: "Azure Communication Services" },
  { id: "core", label: "Azure Container Apps" },
  { id: "ai", label: "Microsoft Foundry" },
  { id: "data", label: "Azure data" },
  { id: "fabric", label: "Microsoft Fabric" },
  { id: "d365", label: "Dynamics 365" },
  { id: "m365", label: "Microsoft 365" },
];

const WORST = { down: 3, degraded: 2, standby: 1, ok: 1, idle: 0, off: -1 };
const worst = (states) => states.reduce((w, s) => (WORST[s] > WORST[w] ? s : w), "idle");

class Estate {
  #topology = null;
  #fabricRows = [];
  consoles = 0;
  kiosks = 0;

  constructor() {
    // Drawn again when Azure has been read (the resources' names, regions and plans) or a setting changed an endpoint.
    cloudHealth.on("change", () => (this.#topology = null));
    settings.on("change", () => (this.#topology = null));
  }

  get topology() {
    this.#topology ??= topology();
    return this.#topology;
  }

  start() {
    // D365 hosts map to their environment, so each environment is its own node and edge.
    telemetry.mapHosts(Object.fromEntries(Object.entries(D365_ENV).filter(([key]) => config.dynamics[key]).map(([key, id]) => [hostOf(config.dynamics[key]), id])));
    cloudHealth.start();
  }

  #fabricRate() {
    const now = Date.now();
    const rows = fabric.stats.rows;
    this.#fabricRows.push({ at: now, rows });
    this.#fabricRows = this.#fabricRows.filter((x) => now - x.at < 5 * 60_000);
    const first = this.#fabricRows[0];
    return first && now - first.at > 10_000 ? Math.round(((rows - first.rows) / ((now - first.at) / 60_000)) * 10) / 10 : null;
  }

  /** What every resource and connection is doing now. */
  live() {
    const t = telemetry.snapshot();
    const s = (key) => t.services[key];
    const calls = liveCalls.list();
    const missions = workflows.list();
    const running = missions.filter((w) => !DONE.has(w.status));
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date());
    const d = dynamics.enabled ? dynamics.status() : null;
    const fstats = fabric.enabled ? fabric.stats : null;
    const exchange = mailer.exchange();
    const fabricPerMin = fstats ? this.#fabricRate() : null;
    const conversationsToday = crm.listConversations().filter((c) => c.startedAt?.slice(0, 10) === today).length;

    const nodes = {};
    for (const n of this.topology.nodes) {
      const svc = (n.services ?? []).map(s).filter(Boolean);
      let state = svc.length ? worst(svc.map((x) => x.state)) : n.services?.length ? "idle" : "ok";
      const perMinute = svc.reduce((sum, x) => sum + x.perMinute, 0);
      const p95 = svc.map((x) => x.p95).filter((v) => v != null);
      const lastError = svc.map((x) => x.lastError).filter(Boolean).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
      const stats = [];
      let note = null;
      const todayCalls = svc.reduce((sum, x) => sum + x.today.calls, 0);
      const tokens = svc.reduce((sum, x) => sum + x.today.tokensIn + x.today.tokensOut, 0);
      if (n.id === "app") {
        const p = t.process;
        stats.push(["CPU", `${p.cpuOfLimitPct ?? 0}% of ${p.cpus} vCPU`], ["Memory", `${p.rssMb} MB of ${p.memoryLimitMb} MB`], ["Event loop", `${p.loopDelayMs} ms (p99 ${p.loopP99Ms} ms)`], ["AI agents", `${Object.keys(AGENTS).length} · ${running.length} missions running`], ["Live calls", calls.length], ["Uptime", `${Math.round(p.uptimeSec / 60)} min`]);
        if (process.env.CONTAINER_APP_REVISION) note = `Revision ${process.env.CONTAINER_APP_REVISION}`;
        if (p.memoryPct > 90 || p.loopP99Ms > 500) state = "degraded";
      } else if (n.id === "voicelive") {
        const v = s("voicelive");
        stats.push(["Sessions open", v?.open ?? 0], ["Sessions today", v?.today.calls ?? 0], ["Tokens today", fmt(tokens)], ["Audio tokens", fmt((v?.today.audioIn ?? 0) + (v?.today.audioOut ?? 0))], ["Handshake p95", ms(v?.p95)]);
      } else if (n.id === "openai" || n.id === "embeddings") {
        stats.push(["Requests today", fmt(todayCalls)], ["Tokens today", fmt(tokens)], ["Latency p95", ms(p95[0])], ["Per minute", perMinute]);
      } else if (n.id === "search") {
        stats.push(["Queries today", fmt(todayCalls)], ["Latency p95", ms(p95[0])], ["Index", config.search.index]);
      } else if (n.id === "sql") {
        stats.push(["Connection", designer.status.source === "sql" ? "Connected" : designer.status.source === "cache" ? "Offline · cached copy" : "Not connected"], ["Requests today", fmt(todayCalls)], ["Latency p95", ms(p95[0])]);
        if (!designer.configured) state = "off";
        else if (designer.status.source !== "sql" && !designer.status.connecting) {
          state = "down";
          note = designer.status.error;
        }
      } else if (n.id === "fabric") {
        if (!fstats) state = "off";
        else {
          stats.push(["Rows streamed", fmt(fstats.rows)], ["Rows per minute", fabricPerMin ?? "…"], ["Tables", Object.keys(fstats.byTable).length], ["Queued", fstats.queued], ["Ingest p95", ms(s("fabric-ingest")?.p95)]);
          if (fstats.lastErrorAt && Date.now() - Date.parse(fstats.lastErrorAt) < 120_000 && (!fstats.lastAt || fstats.lastErrorAt > fstats.lastAt)) {
            state = "down";
            note = fstats.lastError;
          }
        }
      } else if (n.env && d) {
        const env = d.environments[n.env];
        const totals = env?.totals ?? {};
        if (!env) state = "off";
        else if (env.reconnecting) {
          // Not answering: the app goes on and its changes wait, like emails in the outbox while Exchange is away.
          state = "standby";
          note = `Reconnecting · ${d.sync?.waiting ? `${d.sync.waiting} change${d.sync.waiting === 1 ? "" : "s"} waiting to sync` : "nothing waiting to sync"}`;
        } else if (env.ok === false) {
          state = "down";
          note = env.error;
        }
        stats.push(["Requests today", fmt(todayCalls)], ["Latency p95", ms(p95[0])]);
        if (n.env === "service") {
          stats.push(["Bookings", fmt(totals.bookings)], ["Cases", fmt(totals.cases)], ["Hand-offs waiting", fmt(totals.waiting)]);
          const r = d.reconciled;
          if (r) stats.push(["Reconciled", r.drift ? `${r.drift} repaired · ${minutesAgo(r.at)}` : `in sync · ${minutesAgo(r.at)}`]);
        }
        if (n.env === "sales") stats.push(["Contacts", fmt(d.counts.guests)], ["Conversations", fmt(d.counts.conversations)], ["Upsells", fmt(d.counts.upsells)]);
        if (n.env === "contactCenter") stats.push(["Hand-offs", fmt(d.counts.handoffs)]);
      } else if (n.id === "m365") {
        if (!config.email.mailbox) state = "off";
        else if (exchange.state !== "ready") {
          state = "standby";
          note = exchange.state === "checking" ? "Checking the mailbox" : "Exchange isn't accepting the app's email yet · emails wait in the outbox";
        }
        stats.push(["Mailbox", config.email.mailbox || "—"], ["Transport", exchange.state === "ready" ? "Exchange Online" : "Waiting for Exchange Online"]);
      } else if (n.id === "acs-calls") {
        stats.push(["Live calls", calls.length], ["Operations today", fmt(todayCalls)], ["Answered/placed by", "the container app"]);
      } else if (n.id === "acs-messaging") {
        stats.push(["Sent today", fmt(todayCalls)], ["Latency p95", ms(p95[0])]);
      } else if (n.id === "acs-email") {
        const q = mailer.quota();
        stats.push(["Sent today", fmt(todayCalls)], ["Queued", q.queued], ["Transport", q.transport === "exchange" ? "Exchange Online" : "ACS Email"]);
      } else if (n.id === "eventgrid") {
        stats.push(["Events today", fmt(s("eventgrid")?.today.calls ?? 0)], ["Queue polls p95", ms(s("queues")?.p95)]);
        if (!config.hosted) {
          state = "standby";
          note = "Read once Communication Services is set up (Admin › Communications); until then calls are rehearsed with AI stand-ins";
        }
      } else if (n.id === "identity") {
        stats.push(["Tokens issued today", fmt(todayCalls)], ["Secrets in the app", "none (keyless)"]);
      } else if (n.id === "files") {
        stats.push(["Writes today", fmt(todayCalls)], ["Write p95", ms(p95[0])]);
      } else if (n.id === "docintel") {
        stats.push(["Requests today", fmt(todayCalls)], ["Latency p95", ms(p95[0])]);
      } else if (n.id === "consoles") {
        stats.push(["Connected now", this.consoles]);
        state = this.consoles ? "ok" : "idle";
      } else if (n.id === "guests") {
        stats.push(["Conversations today", conversationsToday], ["Live calls", calls.length]);
      } else if (n.id === "partners") {
        stats.push(["Mission calls live", calls.filter((c) => c.channel === "agent").length], ["Missions running", running.length]);
      } else if (n.id === "kiosk") {
        stats.push(["Avatar sessions open", this.kiosks]);
        state = this.kiosks ? "ok" : "idle";
      } else if (n.id === "acr" || n.id === "logs") {
        state = "ok";
      }
      // What Azure itself reports for the resources behind this node (state, Resource Health, alerts).
      const resources = cloudHealth.forNode(n.id);
      const azure = resources.length
        ? resources.map((r) => ({ key: r.key, name: r.name, type: r.type, state: r.state?.label ?? null, running: r.state?.ok ?? null, health: r.health?.state ?? null, firing: r.alerts.firing.length, rules: r.alerts.rules.length, plan: r.plan, location: r.location }))
        : null;
      const monitor = resources.find((r) => r.metrics)?.metrics ?? null;
      if (resources.some((r) => r.health?.state === "Unavailable")) {
        state = "down";
        note = `Azure Resource Health: ${resources.find((r) => r.health?.state === "Unavailable").health.summary ?? "unavailable"}`;
      } else if (state === "ok" || state === "idle") {
        const warn = resources.find((r) => r.health?.state === "Degraded" || r.alerts.firing.length);
        if (warn) {
          state = "degraded";
          note = warn.alerts.firing.length ? `Azure Monitor alert: ${warn.alerts.firing[0].name}` : `Azure Resource Health: ${warn.health.summary ?? "degraded"}`;
        }
      }
      nodes[n.id] = { state, perMinute, stats, note, lastError: state === "ok" || state === "idle" ? null : lastError, series: mergeSeries(svc), monitor, azure, tokens, p95: p95[0] ?? null };
    }

    const edges = {};
    for (const e of this.topology.edges) {
      const svc = e.services.map(s).filter(Boolean);
      let perMinute = svc.reduce((sum, x) => sum + x.perMinute, 0);
      if (e.services.includes("consoles")) perMinute = this.consoles ? 12 : 0;
      if (e.services.includes("kiosk")) perMinute = this.kiosks ? 30 : 0;
      if (e.id === "eventgrid>app") perMinute = s("eventgrid")?.perMinute ?? 0;
      const target = nodes[e.to]?.state;
      const source = nodes[e.from]?.state;
      const state = [target, source].includes("down") ? "down" : svc.length ? worst(svc.map((x) => x.state)) : "ok";
      edges[e.id] = { perMinute, state };
    }

    const integrations = Object.entries(nodes).filter(([id]) => this.topology.nodes.find((n) => n.id === id)?.kind !== "people");
    const counted = integrations.filter(([, n]) => n.state !== "off");
    const healthyCount = counted.filter(([, n]) => ["ok", "idle", "standby"].includes(n.state)).length;

    // Performance: each target the agents' own measurements can judge right now.
    const p = t.process;
    const performance = [
      { id: "cpu", label: "Agents runtime CPU", value: p.cpuOfLimitPct ?? 0, unit: "%", max: 70 },
      { id: "memory", label: "Agents runtime memory", value: p.memoryPct ?? null, unit: "%", max: 85 },
      { id: "loop", label: "Event loop p99", value: p.loopP99Ms ?? null, unit: "ms", max: 200 },
      ...TARGETS.map((x) => ({ id: x.id, label: x.label, value: s(x.id)?.p95 != null ? Math.round(s(x.id).p95) : null, unit: "ms", max: x.max })),
    ]
      .filter((x) => x.value != null)
      .map((x) => ({ ...x, ok: x.value <= x.max }));

    // One health score for the estate: integrations working, Azure Resource Health, alerts firing, performance.
    const cloud = cloudHealth.summary();
    const judged = cloud.healthCovered - cloud.health.Unknown;
    const alertPenalty = cloud.firing.reduce((sum, a) => sum + (SEVERITY_WEIGHT[a.severity] ?? 0.2), 0);
    const parts = [
      { id: "integrations", label: "Integrations working", weight: 35, score: counted.length ? healthyCount / counted.length : 1, detail: `${healthyCount} of ${counted.length} working` },
      { id: "availability", label: "Azure Resource Health", weight: 25, score: judged > 0 ? cloud.health.Available / judged : 1, detail: judged > 0 ? `${cloud.health.Available} of ${judged} resources available` : "Waiting for Azure" },
      { id: "alerts", label: "Azure Monitor alerts", weight: 20, score: Math.max(0, 1 - alertPenalty), detail: cloud.firing.length ? `${cloud.firing.length} firing` : `${cloud.rules.length} rules · none firing` },
      { id: "performance", label: "Performance targets", weight: 20, score: performance.length ? performance.filter((x) => x.ok).length / performance.length : 1, detail: `${performance.filter((x) => x.ok).length} of ${performance.length} met` },
    ];
    const score = Math.round(parts.reduce((sum, x) => sum + x.score * x.weight, 0));

    return {
      at: t.at,
      nodes,
      edges,
      health: { score, grade: score >= 95 ? "Excellent" : score >= 85 ? "Good" : score >= 70 ? "Fair" : "At risk", parts },
      performance,
      azure: {
        at: cloud.at,
        error: cloud.error,
        resources: cloud.resources,
        running: cloud.running,
        health: cloud.health,
        healthCovered: cloud.healthCovered,
        rules: cloud.rules.length,
        firing: cloud.firing,
        fired7d: cloud.fired7d,
      },
      totals: {
        healthy: healthyCount,
        integrations: counted.length,
        down: counted.filter(([, n]) => n.state === "down").map(([id]) => id),
        degraded: counted.filter(([, n]) => n.state === "degraded").map(([id]) => id),
        tokensToday: t.totals.tokensToday,
        tokensByHour: t.totals.tokensByHour,
        callsToday: t.totals.callsToday,
        errorsToday: t.totals.errorsToday,
        liveCalls: calls.length,
        missionsRunning: running.length,
        missionsToday: missions.filter((w) => dayOf(w.createdAt) === today).length,
        agents: Object.keys(AGENTS).length,
        fabricRows: fstats?.rows ?? 0,
        fabricPerMinute: fabricPerMin,
        d365Writes: Object.entries(t.services).filter(([k]) => k.startsWith("d365")).reduce((sum, [, x]) => sum + x.today.calls, 0),
        conversationsToday,
      },
      process: t.process,
      feed: t.feed,
      history: t.history,
      monitor: { at: cloud.at.slow, error: cloud.error },
      agents: Object.values(AGENTS).map((a) => ({ key: a.key, name: a.name, title: a.title, busy: running.some((w) => w.lead === a.key) || calls.some((c) => c.agentKey === a.key) })),
    };
  }

  view() {
    return { topology: this.topology, live: this.live() };
  }
}

function mergeSeries(services) {
  if (!services.length) return null;
  return services[0].series.map((_, i) => services.reduce((sum, x) => sum + (x.series[i]?.calls ?? 0), 0));
}
const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));
const minutesAgo = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : `${m} min ago`;
};
const ms = (v) => (v == null ? "—" : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);

export const estate = new Estate();
