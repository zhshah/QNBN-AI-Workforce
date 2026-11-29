import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { auditLog } from "./audit-log.js";
import { chatJson } from "./azure.js";
import { hotelClock } from "./clock.js";
import { config } from "./config.js";
import { callbackBase, consoleBase } from "./addresses.js";
import { crm, isAutopilot } from "./crm.js";
import { guardrails } from "./guardrails.js";
import { industry } from "./industry.js";
import { NETWORK, networkTwin } from "./network-twin.js";
import { AGENTS } from "./personas.js";
import { qnbn } from "./qnbn.js";
import { CLIENTS, hash, seeded } from "./qnbn-data.js";
import { secretValue } from "./secrets.js";
import { readJson, writeQueue } from "./store.js";

/**
 * The Agent Mesh: the workforce's agents work with partner organisations' AI agents (another operator's NOC, the roads
 * authority's permits desk, a contractor's dispatch, the power utility, the regulator; a hotel's transport, airline and
 * suppliers) over the Agent2Agent protocol (A2A): each partner publishes an agent card and answers JSON-RPC
 * `message/send` with a task, its status and artifacts. The demo's partner agents are served by this app at
 * /a2a/partners/<id> and reached over HTTP like any external agent; a real partner's agent is added by its card's URL.
 * Everything sent passes the data-boundary guardrails first, and every exchange is kept with its request, reply,
 * timing and what was removed.
 */

const FILE = path.join(import.meta.dirname, "..", "data", "agent-mesh.json");
const MAX_EXCHANGES = 300;
const TIMEOUT_MS = 45_000;
const PROTOCOL = "0.3.0";
// The key the demo's partner agents accept from this app (they live in the same process; a real partner has its own):
// MESH_KEY, set in the app (Key Vault) or the deployment's, read when it is used; else one made as the app starts.
const STARTUP_KEY = randomBytes(24).toString("base64url");
const meshKey = () => secretValue("MESH_KEY").trim() || STARTUP_KEY;

const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const nowIso = () => new Date().toISOString();
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const segmentsIn = (text) => [...new Set(String(text ?? "").toUpperCase().match(/\b[A-Z]{2,4}-[A-Z]{2,4}-\d{2}\b/g) ?? [])];
const skill = (id, name, description, examples = []) => ({ id, name, description, tags: [id], examples });
// The demo partners this app hosts sit behind sign-in, on the console's address; partners' own agents fetch this
// workforce's card from outside the network (the callback address).
const baseUrl = () => consoleBase();

// ---------------- the partner agents (demo), by edition ----------------

const TELECOM_PARTNERS = [
  {
    id: "ooredoo-noc",
    organisation: "Ooredoo",
    name: "Ooredoo NOC Agent",
    role: "Transmission NOC of Qatar's largest mobile and fixed operator",
    kind: "Operator",
    color: "#e4002b",
    contact: "c_ooredoo",
    skills: [skill("impact", "Service impact", "Which of Ooredoo's 5G sites and links ride a QNBN cable, and what is down now", ["Which of your sites are hit by the cut on LUS-WB-02?"]), skill("reroute", "Traffic reroute", "Move Ooredoo's traffic to its own diverse paths while QNBN repairs", ["Can you move traffic off WB-MS-01 for six hours?"])],
    persona: "You are the AI agent of Ooredoo's transmission NOC. You care about your customers' mobile service: you confirm which of your sites are affected, how much traffic you can move to your own microwave and diverse fibre, and you ask QNBN for a restoration time and updates every hour.",
  },
  {
    id: "vodafone-noc",
    organisation: "Vodafone Qatar",
    name: "Vodafone NOC Agent",
    role: "Network operations of Vodafone Qatar",
    kind: "Operator",
    color: "#e60000",
    contact: "c_vodafone",
    skills: [skill("impact", "Service impact", "Which of Vodafone's sites and enterprise links are on a QNBN cable"), skill("reroute", "Traffic reroute", "Shift traffic to backup paths during QNBN works")],
    persona: "You are the AI agent of Vodafone Qatar's network operations centre. You confirm the impact on your network, say what you can reroute, and ask for the restoration time and a reason-for-outage report.",
  },
  {
    id: "ashghal-permits",
    organisation: "Public Works Authority (Ashghal)",
    name: "Ashghal Permits Agent",
    role: "Road works and excavation permits desk",
    kind: "Authority",
    color: "#7a5c00",
    contact: "c_ashghal_engineer",
    skills: [skill("permits", "Permits near a route", "Active and coming excavation permits near a location or cable, with the holder and the works", ["Which permits are active near WB-MS-01?"]), skill("stop-work", "Stop-work notice", "Ask a permit holder to stop digging near critical fibre"), skill("emergency", "Emergency excavation permit", "Approve emergency excavation to repair a cut, within the hour")],
    persona: "You are the AI agent of Ashghal's permits desk. You answer from the permit register only, name the permit holder and the works, can issue a stop-work notice to a contractor and approve an emergency excavation permit for a repair (with a reference number).",
  },
  {
    id: "gulf-fiberworks",
    organisation: "Gulf FiberWorks",
    name: "Gulf FiberWorks Dispatch Agent",
    role: "Fibre splicing and civil works contractor",
    kind: "Contractor",
    color: "#0b7a75",
    contact: "c_splicing_lead",
    skills: [skill("crews", "Crew availability", "Which splicing crews are free, where, and their ETA to a site"), skill("dispatch", "Dispatch a crew", "Send a splicing crew with fusion splicer and OTDR to a fault, with an ETA", ["Dispatch a crew to the cut at Lusail now"]), skill("quote", "Emergency works quote", "A price for emergency excavation, cable and splicing")],
    persona: "You are the dispatch agent of Gulf FiberWorks, QNBN's splicing and civil works contractor. You commit crews with realistic ETAs, confirm the work order number, and quote emergency works at your framework rates (call-out QAR 4,500, splicing QAR 650 per fibre joint, excavation QAR 1,200 per metre).",
  },
  {
    id: "kahramaa-grid",
    organisation: "Kahramaa",
    name: "Kahramaa Grid Agent",
    role: "Qatar General Electricity & Water Corporation, grid operations",
    kind: "Utility",
    color: "#0057a8",
    contact: null,
    skills: [skill("outages", "Planned outages", "Planned and unplanned power outages at a site"), skill("restore", "Restoration time", "When the mains will be back at a substation or building")],
    persona: "You are the AI agent of Kahramaa's grid operations. You report planned and unplanned outages and give restoration times; you never promise more than your field teams can do.",
  },
  {
    id: "cra-reporting",
    organisation: "Communications Regulatory Authority (CRA)",
    name: "CRA Compliance Agent",
    role: "The regulator's incident and quality-of-service desk",
    kind: "Regulator",
    color: "#5b2a86",
    contact: "c_cra",
    skills: [skill("notify", "Major incident notification", "Receive an operator's major incident notification and give its reference"), skill("qos", "QoS reporting", "Acknowledge quarterly R5 and R6 submissions")],
    persona: "You are the AI agent of the Communications Regulatory Authority's compliance desk. You acknowledge major incident notifications with a reference, remind the operator of the reason-for-outage report within 5 working days, and confirm what the regulator expects next.",
  },
];

const HOTEL_PARTNERS = [
  {
    id: "karwa-limousine",
    organisation: "Mowasalat (Karwa)",
    name: "Karwa Limousine Agent",
    role: "Limousine and taxi dispatch",
    kind: "Transport",
    color: "#7a1f3d",
    contact: null,
    skills: [skill("book", "Book a car", "A limousine or a taxi for a guest, with the car and ETA", ["A limousine to Hamad International Airport at 18:30"]), skill("eta", "Car ETA", "Where a booked car is and when it arrives")],
    persona: "You are the AI dispatch agent of Mowasalat's Karwa limousines. You confirm bookings with a car type, plate number and ETA, and say when no car is free.",
  },
  {
    id: "qatar-airways",
    organisation: "Qatar Airways",
    name: "Qatar Airways Groups Agent",
    role: "Groups and crew accommodation desk",
    kind: "Airline",
    color: "#5c0632",
    contact: null,
    skills: [skill("flight", "Flight status", "Arrival and departure times of a flight"), skill("groups", "Group changes", "Changes to a group or crew booking")],
    persona: "You are the AI agent of Qatar Airways' groups and crew accommodation desk. You give flight times and group arrival changes, and confirm changes to crew room blocks.",
  },
  {
    id: "doha-linen",
    organisation: "Doha Linen Services",
    name: "Doha Linen Supply Agent",
    role: "Laundry and linen supplier",
    kind: "Supplier",
    color: "#2f6b3a",
    contact: null,
    skills: [skill("deliver", "Urgent delivery", "Linen and towels delivered within hours"), skill("stock", "Stock", "What is in stock today")],
    persona: "You are the AI agent of Doha Linen Services. You confirm urgent deliveries with quantities, a delivery window and a price at contract rates.",
  },
  {
    id: "visit-qatar",
    organisation: "Visit Qatar",
    name: "Visit Qatar Experiences Agent",
    role: "Experiences, events and tickets",
    kind: "Tourism",
    color: "#8a1538",
    contact: null,
    skills: [skill("events", "Events and tickets", "What is on in Doha and tickets for it"), skill("tours", "Tours", "Desert safaris, dhow cruises and museum tours with availability")],
    persona: "You are the AI agent of Visit Qatar's experiences desk. You recommend and book experiences that are really available, with times and prices.",
  },
];

// ---------------- an edition's own partner agents (its industry pack's `partners`) ----------------

/** A pack's partner agents, as the mesh serves them (their facts are the pack's, with a reference made for the day). */
function packPartners(pack) {
  return (pack?.partners ?? []).map((p) => ({ ...p, edition: pack.id, skills: (p.skills ?? []).map((s) => (Array.isArray(s) ? skill(s[0], s[1], s[2], s[3] ?? []) : s)) }));
}
const allPackPartners = () => industry.packs().flatMap(packPartners);
const servedPartners = () => [...TELECOM_PARTNERS, ...HOTEL_PARTNERS, ...allPackPartners()];

function editionFacts(p, text) {
  const day = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  const rand = seeded(hash(`${p.id}:${day}:${clip(text, 40)}`));
  return { ...p.facts, ...(p.refPrefix ? { reference: `${p.refPrefix}-${day.slice(2, 4)}-${String(1000 + Math.floor(rand() * 8999))}` } : {}) };
}

// ---------------- what each demo partner knows (its own systems, read only) ----------------

function telecomFacts(id, text) {
  const asked = segmentsIn(text);
  const down = networkTwin.downSegments?.() ?? [];
  const segs = asked.length ? asked : down;
  const day = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  const rand = seeded(hash(`${id}:${day}:${segs.join(",")}`));
  if (id === "ooredoo-noc" || id === "vodafone-noc") {
    const client = CLIENTS.find((c) => (id === "ooredoo-noc" ? /ooredoo/i : /vodafone/i).test(c.name));
    const impact = segs.length ? qnbn.impactOf(segs) : null;
    const mine = impact?.clients.find((c) => c.id === client?.id) ?? null;
    return { network: client?.name, cablesAsked: segs, onQnbn: mine ? { servicesDown: mine.down, onDiverseRoute: mine.rerouted, critical: mine.critical, monthlyChargesQar: mine.mrcQar } : "no services on these cables", cellSitesAffected: impact ? Math.round(impact.cellSites * (id === "ooredoo-noc" ? 0.6 : 0.3)) : 0, ownReroutePct: Math.round(55 + rand() * 35), microwaveBackupSites: Math.round(2 + rand() * 6), escalation: "updates every hour until restored; reason-for-outage report within 5 working days" };
  }
  if (id === "ashghal-permits") {
    const now = Date.now();
    const permits = qnbn
      .permits({})
      .filter((p) => (segs.length ? segs.includes(p.segment) : p.risk >= 0.6) && Date.parse(p.endsAt) > now - 86_400_000)
      .sort((a, b) => b.risk - a.risk)
      .slice(0, 6)
      .map((p) => ({ permit: p.id, holder: p.holder, works: p.project, cable: p.segment, state: p.state, from: p.startsAt?.slice(0, 10), to: p.endsAt?.slice(0, 10), distanceFromFibreM: p.distanceM, risk: p.risk }));
    return { register: "Ashghal excavation permit register", cablesAsked: segs, permits, emergencyPermit: { canIssue: true, withinMinutes: 45, reference: `EXC-${day.slice(2, 4)}-${4000 + Math.floor(rand() * 900)}` }, stopWork: { canIssue: true } };
  }
  if (id === "gulf-fiberworks") {
    const jobs = qnbn.jobs({ days: 1 }).filter((j) => /Gulf FiberWorks/.test(j.contractor ?? ""));
    const busy = new Set(jobs.filter((j) => j.status !== "done").map((j) => j.crew));
    const crews = ["Gulf FiberWorks splicing crew A", "Gulf FiberWorks splicing crew B", "Gulf FiberWorks night crew C"].map((crew, i) => ({ crew, status: busy.has(crew) ? "on a job" : "available", base: ["Doha (Salwa Road yard)", "Lusail", "Al Wakrah"][i], etaMinutes: busy.has(crew) ? Math.round(90 + rand() * 60) : Math.round(28 + rand() * 30), kit: "fusion splicer, OTDR, 200 m spare cable, closure kit" }));
    return { contractor: "Gulf FiberWorks", crews, workOrder: `GFW-WO-${day.slice(2, 4)}${String(1000 + Math.floor(rand() * 8999))}`, rates: { callOutQar: 4500, splicePerJointQar: 650, excavationPerMetreQar: 1200, nightSurchargePct: 25 } };
  }
  if (id === "kahramaa-grid") {
    const sites = NETWORK.sites.filter((x) => /CO$|central office/i.test(`${x.id} ${x.name}`));
    const pick = sites.length ? sites[Math.floor(rand() * sites.length)] : null;
    return { planned: [{ area: pick?.name ?? "Al Rayyan substation 7", from: `${day} 01:00`, to: `${day} 04:00`, reason: "Transformer maintenance" }], unplanned: [], typicalRestoreMinutes: 75 };
  }
  if (id === "cra-reporting") {
    return { reference: `CRA-INC-${day.slice(0, 4)}-${String(100 + Math.floor(rand() * 899))}`, rules: ["Notify a major incident within 1 hour", "Updates every 4 hours until restored", "Reason-for-outage report within 5 working days", "Quarterly R5/R6 report by the 15th of the next month"] };
  }
  return {};
}

function hotelFacts(id, text) {
  const day = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
  const rand = seeded(hash(`${id}:${day}:${clip(text, 40)}`));
  if (id === "karwa-limousine") return { carsFree: Math.round(3 + rand() * 6), types: ["Lexus ES (sedan)", "GMC Yukon (SUV)", "Mercedes V-Class (van)"], etaToWestBayMin: Math.round(12 + rand() * 14), booking: `KRW-${String(10000 + Math.floor(rand() * 89999))}`, plate: `${Math.floor(100000 + rand() * 899999)}`, priceToAirportQar: 220 };
  if (id === "qatar-airways") {
    const flights = String(text).toUpperCase().match(/\bQR\s?\d{2,4}\b/g) ?? ["QR 1"];
    return { flights: flights.slice(0, 3).map((f) => ({ flight: f.replace(/\s/g, " "), status: rand() < 0.7 ? "On time" : `Delayed ${Math.round(20 + rand() * 70)} min`, terminal: "Hamad International, arrivals hall" })), crewBlockRooms: Math.round(8 + rand() * 20) };
  }
  if (id === "doha-linen") return { inStock: { bathTowels: 1800, bedSheetsKing: 950, bathrobes: 420 }, nextDelivery: `${day} ${rand() < 0.5 ? "14:00-16:00" : "17:00-19:00"}`, priceList: { bathTowelQar: 9, kingSheetQar: 14, bathrobeQar: 22 } };
  if (id === "visit-qatar") return { tonight: [{ experience: "Dhow cruise from Al Corniche", time: "19:30", seats: Math.round(4 + rand() * 12), priceQar: 180 }, { experience: "Desert safari with dinner (Sealine)", time: "15:00", seats: Math.round(2 + rand() * 8), priceQar: 450 }, { experience: "Museum of Islamic Art late opening", time: "18:00", seats: 40, priceQar: 50 }] };
  return {};
}

// ---------------- the mesh ----------------

class AgentMesh extends EventEmitter {
  #exchanges = [];
  #external = [];
  #write = writeQueue(FILE, "agent-mesh");

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) {
      this.#exchanges = data.exchanges ?? [];
      this.#external = data.external ?? [];
    }
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, exchanges: this.#exchanges.slice(0, MAX_EXCHANGES), external: this.#external }, null, 1));
  }

  /** The demo's partner agents for the active edition, then partners added by their card's URL. */
  partners() {
    const own = industry.active().id === "telecom" ? TELECOM_PARTNERS : industry.active().id === "hospitality" ? HOTEL_PARTNERS : packPartners(industry.active());
    return [...own.map((p) => ({ ...p, hosted: true, url: `${baseUrl()}/a2a/partners/${p.id}` })), ...this.#external.map((p) => ({ ...p, hosted: false }))];
  }

  partner(id) {
    return this.partners().find((p) => p.id === id) ?? null;
  }

  /** Whether a partner agent exists in any edition (a designed step keeps its partner when the edition changes). */
  known(id) {
    return [...servedPartners(), ...this.#external].find((p) => p.id === id) ?? null;
  }

  /** A partner's A2A agent card (served at /a2a/partners/<id>/.well-known/agent-card.json). */
  card(id) {
    const p = servedPartners().find((x) => x.id === id);
    if (!p) return null;
    return {
      protocolVersion: PROTOCOL,
      name: p.name,
      description: `${p.role}. ${p.organisation}'s AI agent (a demo partner agent hosted by ${config.hotel.product || "the AI Workforce"}).`,
      url: `${baseUrl()}/a2a/partners/${p.id}`,
      preferredTransport: "JSONRPC",
      version: "1.0.0",
      provider: { organization: p.organisation, url: baseUrl() },
      capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
      defaultInputModes: ["text/plain", "application/json"],
      defaultOutputModes: ["text/plain", "application/json"],
      securitySchemes: { meshKey: { type: "http", scheme: "bearer", description: "The key the partner issued to this organisation" } },
      security: [{ meshKey: [] }],
      skills: p.skills,
    };
  }

  // ---------- the partner's side: answering message/send ----------

  /** A JSON-RPC request to a hosted partner agent: { status, body }. */
  async handle(id, body, authorization) {
    const p = servedPartners().find((x) => x.id === id);
    const rpcError = (code, message, status = 200) => ({ status, body: { jsonrpc: "2.0", id: body?.id ?? null, error: { code, message } } });
    if (!p) return rpcError(-32001, "No such agent", 404);
    if (authorization !== `Bearer ${meshKey()}`) return rpcError(-32003, "This agent only answers its registered partners (bearer key)", 401);
    if (body?.jsonrpc !== "2.0" || body?.method !== "message/send") return rpcError(-32601, "Method not found (message/send is supported)");
    const message = body.params?.message;
    const text = (message?.parts ?? []).filter((x) => x.kind === "text").map((x) => x.text).join("\n").slice(0, 3000);
    const data = (message?.parts ?? []).find((x) => x.kind === "data")?.data ?? null;
    if (!text.trim()) return rpcError(-32602, "The message has no text part");
    const facts = p.facts ? editionFacts(p, text) : industry.active().id === "telecom" || TELECOM_PARTNERS.includes(p) ? telecomFacts(p.id, `${text} ${JSON.stringify(data ?? {})}`) : hotelFacts(p.id, text);
    let answer;
    try {
      answer = await chatJson(
        [
          { role: "system", content: `${p.persona}\nYou answer another organisation's AI agent (${config.hotel.name}) over the A2A protocol. Use ONLY these facts from your own systems; never invent numbers, names or references beyond them:\n${JSON.stringify(facts)}\nBe brief and businesslike (2-4 sentences). Commit only to what the facts allow. Return JSON only: {"reply": "your answer", "state": "completed" | "input-required" | "rejected", "data": {the key facts you committed to: references, ETAs, counts, prices}}` },
          { role: "user", content: `${text}${data ? `\nData: ${JSON.stringify(data).slice(0, 1500)}` : ""}` },
        ],
        { maxTokens: 1200, timeoutMs: 30_000 },
      );
    } catch (error) {
      console.warn(`[mesh] ${p.id} answered from its facts only:`, error.message);
      answer = { reply: `${p.name}: request received. ${Object.entries(facts).slice(0, 3).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v).slice(0, 160) : v}`).join("; ")}.`, state: "completed", data: facts };
    }
    const state = ["completed", "input-required", "rejected"].includes(answer?.state) ? answer.state : "completed";
    const contextId = message?.contextId || newId("ctx");
    return {
      status: 200,
      body: {
        jsonrpc: "2.0",
        id: body.id ?? null,
        result: {
          kind: "task",
          id: newId("task"),
          contextId,
          status: { state, timestamp: nowIso(), message: { kind: "message", role: "agent", messageId: newId("msg"), contextId, parts: [{ kind: "text", text: clip(answer?.reply, 1200) || "Received." }] } },
          artifacts: [{ artifactId: newId("art"), name: `${p.organisation} answer`, parts: [{ kind: "data", data: answer?.data && typeof answer.data === "object" ? answer.data : {} }] }],
        },
      },
    };
  }

  // ---------- our side: sending to a partner ----------

  /**
   * Sends a partner agent a request from one of our agents: screened by the guardrails, posted as A2A message/send,
   * kept as an exchange. Returns the reply text, its data and the exchange.
   */
  async send({ partner: partnerId, text, data = null, from = null, missionId = null, threadId = null, by = null, purpose = "request", contextId = null }) {
    const p = this.partner(partnerId);
    if (!p) throw Object.assign(new Error(`No partner agent ${clip(partnerId, 40)}`), { status: 404 });
    const customers = industry.active().id === "telecom" ? CLIENTS.flatMap((c) => [c.name, c.name.replace(/\s*\([^)]*\)\s*$/, ""), c.short]) : crm.list().filter((g) => !isAutopilot(g)).map((g) => g.fullName);
    const screened = guardrails.screen(text, { agent: from, keep: [p.organisation, p.organisation.split(" (")[0]], customers });
    for (const policy of screened.policies) guardrails.note({ kind: "screen", agent: from, op: "partner.request", mode: "redact", policy, reason: `${screened.removed.length} item${screened.removed.length === 1 ? "" : "s"} removed before sending to ${p.name}`, what: clip(text, 120), missionId, threadId, by, detail: screened.removed.slice(0, 6) });
    const request = { jsonrpc: "2.0", id: newId("rpc"), method: "message/send", params: { message: { kind: "message", role: "user", messageId: newId("msg"), contextId: contextId ?? (missionId || threadId || newId("ctx")), parts: [{ kind: "text", text: screened.text }, ...(data ? [{ kind: "data", data }] : [])] }, metadata: { from: { organisation: config.hotel.name, agent: from ? (AGENTS[from]?.name ?? from) : "AI Orchestrator" }, purpose } } };
    const exchange = { id: newId("A2A"), at: nowIso(), clock: hotelClock.hhmm(), partner: p.id, partnerName: p.name, organisation: p.organisation, from, fromName: from ? (AGENTS[from]?.name ?? from) : "AI Orchestrator", purpose, missionId, threadId, by, text: screened.text, original: screened.removed.length ? clip(text, 600) : null, removed: screened.removed, request: null, response: null, reply: null, data: null, state: "working", ms: null, error: null };
    this.#exchanges.unshift(exchange);
    this.#exchanges.length = Math.min(this.#exchanges.length, MAX_EXCHANGES);
    this.emit("exchange", exchange);
    const started = Date.now();
    try {
      const url = p.hosted ? `http://127.0.0.1:${config.port}/a2a/partners/${p.id}` : p.url;
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", ...(p.hosted ? { Authorization: `Bearer ${meshKey()}` } : p.key ? { Authorization: `Bearer ${p.key}` } : {}) }, body: JSON.stringify(request), signal: AbortSignal.timeout(TIMEOUT_MS) });
      const json = await response.json().catch(() => null);
      if (!json) throw new Error(`HTTP ${response.status}: not a JSON-RPC answer`);
      if (json.error) throw new Error(`${json.error.message ?? "error"} (${json.error.code})`);
      const result = json.result ?? {};
      const message = result.kind === "message" ? result : result.status?.message;
      const reply = (message?.parts ?? []).filter((x) => x.kind === "text").map((x) => x.text).join("\n");
      const out = Object.assign({}, ...(result.artifacts ?? []).flatMap((a) => (a.parts ?? []).filter((x) => x.kind === "data").map((x) => x.data)));
      Object.assign(exchange, { request: JSON.stringify(request).slice(0, 4000), response: JSON.stringify(json).slice(0, 6000), reply: clip(reply, 1500) || "(no text)", data: out, state: result.status?.state ?? "completed", ms: Date.now() - started });
    } catch (error) {
      Object.assign(exchange, { request: JSON.stringify(request).slice(0, 4000), state: "failed", error: clip(error.message, 300), ms: Date.now() - started });
    }
    this.#save();
    this.emit("exchange", exchange);
    // The request out and the reply in, as one entry: the partner, the purpose and how it ended (never the words exchanged).
    const failed = exchange.state === "failed";
    auditLog.record({
      category: "integration",
      action: failed ? `${p.name} did not answer an A2A request` : `Exchanged an A2A request and reply with ${p.name}`,
      outcome: failed ? "failure" : exchange.state === "rejected" ? "info" : "success",
      actor: from ? { kind: "agent", name: AGENTS[from]?.name ?? from, id: from } : by ? { kind: "person", name: String(by?.name ?? by).slice(0, 120) } : { kind: "agent", name: "AI Orchestrator" },
      target: `${p.name} (${p.organisation})`,
      detail: [`${exchange.id} · ${purpose}`, failed ? exchange.error : `the partner's answer: ${exchange.state}`, `${exchange.ms} ms`, exchange.removed?.length ? `${exchange.removed.length} item${exchange.removed.length === 1 ? "" : "s"} removed by the data-boundary guardrails before sending` : null, p.hosted ? null : "a partner added by its agent card"].filter(Boolean).join(" · "),
      source: "agent-mesh",
      correlationId: missionId ?? threadId ?? undefined,
      data: { exchangeId: exchange.id, partner: p.id, purpose, state: exchange.state, ms: exchange.ms, redacted: exchange.removed?.length ?? 0, missionId, threadId },
    });
    if (exchange.state === "failed") throw Object.assign(new Error(`${p.name} did not answer: ${exchange.error}`), { status: 502, exchange });
    return { reply: exchange.reply, data: exchange.data, state: exchange.state, exchange };
  }

  /** A real partner's A2A agent, added by its card's URL (read once, kept with the key it issued). */
  async register({ url, key = null, by }) {
    let base;
    try {
      base = new URL(String(url ?? "").trim());
    } catch {
      throw Object.assign(new Error("Give the agent's base URL or its agent card URL"), { status: 400 });
    }
    if (base.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(base.hostname)) throw Object.assign(new Error("A partner's agent must be reached over HTTPS"), { status: 400 });
    const cardUrl = /agent(-card)?\.json$/.test(base.pathname) ? base.toString() : `${base.toString().replace(/\/+$/, "")}/.well-known/agent-card.json`;
    const response = await fetch(cardUrl, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(15_000) }).catch((error) => ({ ok: false, statusText: error.message }));
    if (!response.ok) throw Object.assign(new Error(`Could not read the agent card at ${cardUrl}: ${response.status ?? ""} ${response.statusText ?? ""}`.trim()), { status: 502 });
    const card = await response.json().catch(() => null);
    if (!card?.name || !card?.url) throw Object.assign(new Error("That is not an A2A agent card (it needs a name and a url)"), { status: 422 });
    const id = `ext-${String(card.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30)}`;
    const entry = { id, organisation: clip(card.provider?.organization ?? new URL(card.url).hostname, 80), name: clip(card.name, 80), role: clip(card.description, 200), kind: "External", color: "#475569", contact: null, skills: (card.skills ?? []).slice(0, 8).map((s) => skill(clip(s.id, 40), clip(s.name, 60), clip(s.description, 200))), url: card.url, key: key ? String(key).slice(0, 500) : null, cardUrl, addedBy: clip(by, 80), addedAt: nowIso() };
    this.#external = [...this.#external.filter((x) => x.id !== id), entry];
    this.#save();
    this.emit("exchange", null);
    return { ...entry, key: entry.key ? "(kept)" : null };
  }

  unregister(id) {
    const before = this.#external.length;
    this.#external = this.#external.filter((x) => x.id !== id);
    if (before === this.#external.length) throw Object.assign(new Error("Only partners added by URL can be removed"), { status: 409 });
    this.#save();
  }

  exchanges({ missionId = null, threadId = null, limit = 60 } = {}) {
    return this.#exchanges.filter((e) => (!missionId || e.missionId === missionId) && (!threadId || e.threadId === threadId)).slice(0, limit);
  }

  view() {
    const today = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
    // Each edition's partners keep their own conversations.
    const here = new Set(this.partners().map((p) => p.id));
    const mine = this.#exchanges.filter((e) => here.has(e.partner));
    const todays = mine.filter((e) => new Date(Date.parse(e.at) + 3 * 3_600_000).toISOString().slice(0, 10) === today);
    const done = todays.filter((e) => e.ms != null && e.state !== "failed");
    return {
      edition: industry.active().id,
      protocol: `A2A ${PROTOCOL} · JSON-RPC 2.0 message/send`,
      self: { name: `${config.hotel.product || "AI Workforce"} (${config.hotel.name})`, card: `${callbackBase()}/.well-known/agent-card.json` },
      agents: Object.values(AGENTS).map((a) => ({ key: a.key, name: a.name, title: a.title, department: a.department ?? null })),
      partners: this.partners().map(({ persona, key, ...p }) => ({ ...p, card: p.hosted ? `${baseUrl()}/a2a/partners/${p.id}/.well-known/agent-card.json` : p.cardUrl, exchanges: this.#exchanges.filter((e) => e.partner === p.id).length, lastAt: this.#exchanges.find((e) => e.partner === p.id)?.at ?? null })),
      exchanges: mine.slice(0, 80),
      stats: { today: todays.length, partners: new Set(todays.map((e) => e.partner)).size, avgMs: done.length ? Math.round(done.reduce((s, e) => s + e.ms, 0) / done.length) : null, redacted: todays.reduce((s, e) => s + (e.removed?.length ?? 0), 0), failed: todays.filter((e) => e.state === "failed").length },
    };
  }

  async reset() {
    this.#exchanges = [];
    await this.#save();
    this.emit("exchange", null);
  }
}

export const agentMesh = new AgentMesh();
// The key in use as the app started (the tests' partner calls).
export const MESH_KEY_FOR_TESTS = meshKey();
