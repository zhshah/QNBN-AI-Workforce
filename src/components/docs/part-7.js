// Documentation, V4: the business thinks ahead and opens up. The 3D Digital Twin of the business with its what-if sandbox,
// Foresight (predictions, forecasts, anomalies, client health, the models' own scorecard and an autopilot), the Integration
// Hub with the TM Forum Open APIs, Azure Maps' weather and routes, and the AI tools that read all of it.
import { cards, code, flow, go, h, note, p, steps, table, ul } from "./blocks.js";

export const V4 = {
  id: "v4",
  title: "What's new in V4: a business that thinks ahead, open to every system",
  intro: "V3 gave the workforce agency under governance. V4 lets it see ahead and rehearse before it acts: a physical twin of the business with real physics, a predictive and prescriptive engine scored against what really happened, and the industry's own open APIs so any operator's systems plug in.",
  sections: [
    {
      id: "v4-overview",
      title: "V4 at a glance",
      summary: "Four capabilities: the business twin and its sandbox, Foresight, the Integration Hub with the TM Forum Open APIs, and Azure Maps' live weather and traffic, all readable by the AI.",
      blocks: [
        p("V1 reacts to **signals**, V2 adds **intent**, V3 adds **agency under governance**. V4 adds **foresight**: the workforce sees what is likely next, rehearses the response on a twin of the business before anyone acts, and works with any system through open standards."),
        cards([
          ["3D Digital Twin of the business", "West Bay core exchange and its district: client buildings, trunks, cages, racks, cooling, power, people and agents, with real physics, live and 72 hours ahead. A what-if sandbox compares every response before anyone acts.", "Telecommunications"],
          ["Foresight", "Predictions with probability, confidence, drivers, money at stake and the next best action; the goals the agents defend on their own; forecasts with their backtests; anomalies explained; client health and renewal risk; an autopilot that acts within the guardrails.", "Agentic OS"],
          ["Integration Hub", "Every system the workforce works with on one live map, the open standards it speaks, and a console for the TM Forum Open APIs with their signed webhook events.", "Agentic OS"],
          ["TM Forum Open APIs", "TMF620, 621, 622, 638, 639, 642 and 645 over QNBN's live records: an operator's OSS/BSS orders, reports faults, raises alarms and subscribes to events without custom glue.", "Telecommunications"],
          ["Azure Maps weather and routes", "The outside temperature drives the twin's cooling physics and Foresight's risks; live traffic gives field crews' drive times. Doha's climatology stands in when Maps does not answer.", "Microsoft Cloud"],
          ["AI tools", "Ask, the AI Orchestrator and Microsoft 365 Copilot read Foresight and rehearse on the twin, answering with tiles, charts and timelines.", "AI"],
          ["Aurora Prism look", "The light look is everyone's default: a floating night rail and glass header, a night masthead where aurora and fibre light move behind glass KPIs, live tiles in each service's colour. The dark mission-control look is one click away in the top bar; Admin sets the organisation's default. The design system and its prototype are kept in the repository's .open-design folder.", "Design"],
        ]),
        flow([
          ["Sense", "IoT, records, weather"],
          ["Foresee", "predict and explain"],
          ["Rehearse", "the twin's sandbox"],
          ["Act", "agents, people, partners"],
          ["Score", "what really happened"],
        ]),
        go([
          ["twin", null, "Open the 3D Digital Twin"],
          ["foresight", null, "Open Foresight"],
          ["integrations", null, "Open the Integration Hub"],
        ]),
        note("key", "Nothing changes on its own: a what-if is a sandbox; running a response starts the same runbook a person would, with its approvals; Foresight's autopilot acts only above its threshold, within each agent's permissions and the guardrails, and stops with Pause every agent.", "Unchanged principle"),
      ],
    },
    {
      id: "v4-twin",
      title: "The 3D Digital Twin of the business",
      summary: "The West Bay core exchange and its district, live and 72 hours ahead, with a sandbox to rehearse a response before anyone acts.",
      blocks: [
        p("In the Telecommunications edition **3D Digital Twin** opens the business, not a hotel: the **West Bay core exchange** (CO-WB) and the district it serves, including the **DECC**, MWC Doha's venue, on its two diverse feeds. It carries 711 live services worth QAR 15.2M a month for 40 clients."),
        table(
          ["Layer", "What it shows"],
          [
            ["District", "Twelve client buildings drawn as what they are (Ooredoo's cylindrical tower with its red crown, QatarEnergy's setback tower, QIIB's tapering tower, Dukhan Bank's twisted tower, the ministries in stone with colonnades and Qatar's flag, the Emiri Diwan's gold dome, beIN's media wall and dishes, the DECC with its MWC Doha sign) among the towers of West Bay; seven trunk cables with their state, traffic and the circuits on them"],
            ["Street level", "Six street fibre cabinets whose doors open when a crew works in them, the operators' 5G small cells on QNBN's fibre with their radio load, Kahramaa's substation, the depot's solar carport and electric vans, the route-patrol drone, traffic and MWC Doha's crowd on the DECC plaza. QNBN's crews work where its records say: field jobs for open tickets at their splice closures, planned works, and orders being spliced at a cabinet"],
            ["Exchange (X-ray)", "The equipment hall: DWDM, IP, OLT and ODF rows, the colocation cages of Ooredoo, Vodafone, Microsoft and others, and the meet-me frames"],
            ["Plant", "Four cooling units (three on duty, one standby), mains, two generators, UPS batteries and the diesel tank, with real physics: heat in from the racks, walls and sun; cooling that weakens as the outside air warms; batteries that drain; fuel that burns. The roof carries a 64 kWp solar array and the drone's dock"],
            ["IoT & predictive", "Every sensor in the district live (about 4,800: exchange plant, DAS listening points and OTDR on the fibre, manholes and closures, cabinets, small cells, energy meters, the clients' ONTs, the weather station and the fleet), with the last hour of each reading, the energy flowing from the grid and the sun to the exchange and the vans, and what the AI sees: a cabinet door seal letting sea air in, the DECC's small cells near their limit (a fronthaul upsell for the operator), dust on the solar panels. One click hands each to the AI Orchestrator. Predictive maintenance, days ahead: trend models on the network plant (the central office's CRAC units, UPS battery strings, generators and -48 V rectifiers, the fibre's splices and pressurised closures) give each asset's days to its limit, the chance of failing within 14 days and the failure cost against the planned job; the autonomy policy acts within its limits or asks a manager, and Let the agents fix it starts the mission (work order, parts order, the contractor called, the plan emailed). The orchestrator reads the same predictions"],
            ["People and agents", "Where the engineers, contractors and AI agents are and what they are doing"],
            ["Time machine", "Scrub 72 hours ahead: the forecast plant, the MWC traffic at the DECC (build-up day, three show days, keynote surges) and the risks Foresight sees"],
            ["Day and night", "In the light look every lens shows West Bay by day: in Network X-ray the towers turn into a glass model so the ducts, drawn in deep blue with the traffic running along them, read through the streets, and the sensors and energy flows take deeper colours. The dark look keeps the night throughout"],
          ],
        ),
        h("Rehearse before you act: the what-if sandbox"),
        steps([
          ["Choose a scenario", "A cooling unit trips and the standby does not start; mains lost and a generator fails to start; a trunk cut; an MWC keynote surge; an excavator next to a trunk."],
          ["See it play out", "The twin runs the scenario on its physics: the hall temperature minute by minute, the batteries, the services that go down, the credits at stake. Nothing real changes."],
          ["Compare the responses", "Every option side by side: the outcome, the spend, the downtime cost, the loss avoided and whether it needs approval. One is recommended."],
          ["Run it for real", "Run starts the same runbook a person would (with its calls, approvals and Dynamics 365 records); Restore puts the demo plant back."],
        ]),
        note("tip", "Ask the AI Orchestrator “What if CRAC-2 trips during the keynote?”: it rehearses it with twin_simulate, shows the options and plans the recommended one.", "In the demo"),
      ],
    },
    {
      id: "v4-foresight",
      title: "Foresight: what happens next, and what to do about it",
      summary: "Predictions with their reasons and next best actions, forecasts with honest backtests, anomalies explained, client health, the models' own record and an autopilot.",
      blocks: [
        p("Open **Foresight** in the Agentic OS group. Every prediction says how likely it is, how sure the model is, why (its drivers), what it would cost if nobody acts, and the **next best action** with the agent who owns it: one click starts it, plans it with the AI Orchestrator, or rehearses it on the twin."),
        table(
          ["Tab", "What it holds"],
          [
            ["Predictions", "The risk radar (how soon, how likely, how much is at stake) and the cards: the twin's cooling margin, the DECC's capacity on show days, dig permits near the cables, SLA clocks, late orders, overdue complaints, clients at risk at renewal; the building's equipment warnings in the Hospitality edition"],
            ["Forecasts", "Trouble tickets, service orders and complaints a day for the next weeks with an 80% band, and monthly recurring revenue; occupancy, revenue, arrivals and AI missions in the Hospitality edition"],
            ["Anomalies", "Days that broke from the pattern, each explained by the incident of the day, and live readings off their usual range"],
            ["Client health", "Each business client's health (0-100) from its complaints, availability, SLA breaches, tickets, disputes and overdue invoices, its risk at renewal and the revenue at stake"],
            ["Scorecard", "Each forecast backtested week by week and compared with the naive one (last week repeated); the dig-risk calibration learned from past permits; Foresight's own record as its predictions come due"],
          ],
        ),
        h("The models, honestly"),
        ul([
          "Forecasts: exponential smoothing with a weekday pattern; the smoothing is fitted to each series, one-off incidents are clipped so a cut does not bend next week, and counts get a count band that is never below zero.",
          "Backtests: each of the last six weeks forecast from only the days before it, scored on normal weeks, beside the naive forecast. Small, bursty series (a handful of complaints a week) say so: read their band rather than their line.",
          "Dig risk: the permit register's risk score did not separate strikes in the last 120 days, so each band is quoted at the strike rate it showed.",
        ]),
        h("The autopilot"),
        p("Off by default. Switched on, it acts on predictions from its threshold (60%), warning or critical, when the owner agent's autonomy allows acting, and never while the guardrails have paused the agents: it starts the runbook, the preventive step on the twin (put the standby cooling unit on duty) or the facility action. Every act is logged."),
      ],
    },
    {
      id: "v4-integrations",
      title: "The Integration Hub and the TM Forum Open APIs",
      summary: "The doors into the workforce on one page, and the telecom industry's standard APIs for an operator's OSS/BSS, with signed webhook events.",
      blocks: [
        p("Open **Integration Hub** in the Agentic OS group. The **overview** shows who comes in, through which door (Copilot & MCP, partner agents over A2A, the TM Forum Open APIs, webhooks), to the workforce and into which system of record, with a pulse along the line while traffic flows; each door's card gives its endpoint, sign-in, what callers can do and today's figures, and the feed lists everything that came through with the mission or ticket it produced. **TM Forum Open APIs** is the door for an operator's OSS/BSS:"),
        table(
          ["API", "Resource", "What an OSS/BSS does with it"],
          [
            ["TMF620 Product Catalog", "productOffering", "Reads QNBN's products and prices at the published tariffs"],
            ["TMF621 Trouble Ticket", "troubleTicket", "Reports a fault on a service (the AI workforce takes it), reads tickets with their SLA clock, resolves one"],
            ["TMF622 Product Ordering", "productOrder", "Orders a link: feasibility on the live network, the quote and the supply date, as a QNBN service order"],
            ["TMF638 Service Inventory", "service", "Reads each client's services, with whether they run, are degraded (on their diverse route) or failed now"],
            ["TMF639 Resource Inventory", "resource", "Reads central offices and fibre cables with their state, fibres, lit fibres and circuits"],
            ["TMF642 Alarm Management", "alarm", "An NMS raises an alarm: the matching runbook starts at once, as an SMS alarm does"],
            ["TMF645 Service Qualification", "checkServiceQualification", "Asks whether QNBN can serve two places: route, diverse route, permits, lead time and price"],
          ],
        ),
        p("They follow TMF630: attribute filters (`status=inProgress`, `relatedParty.id=ACC-QIIB`), `fields`, `offset` and `limit` with `X-Total-Count` and `X-Result-Count`, and TMF error bodies. Each API with events has a **hub**: a listener registers a callback and receives every event as a webhook signed with HMAC-SHA256 (`X-Signature-256`), retried once, paused after 20 failures. Callbacks must be public https addresses."),
        code(`curl -H "Authorization: Bearer $CONNECTOR_KEY" \\
  "https://<your-app>/tmf-api/troubleTicket/v4/troubleTicket?status=inProgress&limit=5"`),
        steps([
          ["Create a connector key", "Integration Hub › Copilot & MCP › Connector keys, client “An OSS/BSS (TM Forum Open APIs)”. The key acts as the person who created it, within their roles as they are now: reads need the operations view, new tickets, orders and alarms need Start missions, resolving needs Manage missions, listeners need Integrations. A read-only key can only read."],
          ["Try a call from the console", "The Integration Hub's TM Forum Open APIs page sends a call as a connected system would, as you: presets for a qualification at the DECC, open tickets, services down now, an order, a fault from ServiceNow and an NMS alarm."],
          ["Watch the events", "The built-in sandbox listener receives every ticket, order and alarm event and verifies its signature, so the deliveries show end to end before any OSS connects."],
        ]),
        note("warn", "On Azure Container Apps the sign-in in front of the console must leave /tmf-api open (infra/modules/app-auth.bicep lists it with /mcp and /api/signals): each call proves itself with its connector key.", "Hosting"),
      ],
    },
    {
      id: "v4-maps",
      title: "Azure Maps: weather and routes",
      summary: "The outside temperature in the twin's physics and Foresight's risks; live traffic for field crews' drive times.",
      blocks: [
        ul([
          "**Weather**: current conditions and a 72-hour hourly forecast for Doha. The twin's cooling capacity falls as the outside air warms, so a hot afternoon during MWC is a real risk Foresight can see.",
          "**Route**: a drive with live traffic from a crew's base to a site, for the arrival times the agents promise.",
          "**Keyless**: the app's managed identity holds Azure Maps Data Reader on the account (`infra/modules/maps.bicep`); results are cached, and after a failure Maps is retried five minutes later.",
          "**Fallbacks**: without Azure Maps, Doha's monthly climatology (coolest before dawn, warmest at 14:00) and a road estimate (1.35 times the straight line at city speeds) stand in, labelled as such.",
        ]),
      ],
    },
    {
      id: "v4-ai",
      title: "Ask, the AI Orchestrator and Copilot use them too",
      summary: "New tools read Foresight and rehearse on the twin, with visual answers; Microsoft 365 Copilot gets them over MCP.",
      blocks: [
        table(
          ["Tool", "Where", "What it answers"],
          [
            ["foresight", "Ask and the AI Orchestrator, every edition", "What is likely next with the money at stake and the next 72 hours; forecasts as line charts with their backtests; anomalies on a timeline; client health with its drivers"],
            ["twin_simulate", "Ask and the AI Orchestrator, Telecommunications", "A response rehearsed on the twin: if nobody acts, each option's outcome and cost, the recommended one, and the hall temperature minute by minute"],
            ["foresight · network_status · check_feasibility · twin_what_if", "MCP (Microsoft 365 Copilot, Copilot Studio, Agent 365, other agents)", "The same, in Copilot Chat: what is coming, the network now, whether QNBN can connect a site and at what price, and a rehearsed response"],
          ],
        ),
        note("tip", "The AI Orchestrator rehearses a response to a risk at the West Bay exchange with twin_simulate before it plans, and says what the plan avoids.", "In plans"),
      ],
    },
    {
      id: "v4-command",
      title: "The AI Orchestrator's command hub: delegate, involve people, verify, close the loop",
      summary: "One request becomes workstreams that run side by side, people get tasks like agents do, agents check the data mid-run, and the work ends only when the loop is closed.",
      blocks: [
        p("The AI Orchestrator opens on its **command hub**: itself at the centre, every agent around it with what it is doing now, and the colleagues, clients, partners, partners' AI agents and systems it works through. A plan draws the same hub for the job: who the Orchestrator delegates to, who and what each of them works with, and the step numbers on every line."),
        table(
          ["Capability", "What happens", "Where you see it"],
          [
            ["Workstreams", "A job with parts that can run at once is split into up to four workstreams, each its own mission led by its agent. A workstream that needs another's result starts when that step is done and receives what was captured.", "The plan's lanes A to D; the live lanes with their missions"],
            ["People's tasks", "A colleague gets a Microsoft Teams card (Done or Can't do it, with a note); a contact is told by SMS, WhatsApp or email. The work waits for their Done; their note is captured for the next steps. A supervisor can mark it done on their behalf.", "The step's Mark done button, the Operations center, Access management, Teams"],
            ["Data checks", "An agent asks the connected systems a question mid-run (Fabric, Dynamics 365, the network twin, QNBN's records); the answer, with its sources, feeds the steps after it.", "The step's answer and its source chips"],
            ["Verification", "The check that proves the work is done answers PASS, FAIL or UNCLEAR, weighing the systems and the team's own reports. A FAIL keeps the work with a person and nothing after it claims success; an UNCLEAR closes the loop only when a person confirmed the work themselves.", "The trace and the loop card"],
            ["Sub-agents", "When no agent has the skills, a just-in-time specialist is spawned for the job, least privilege, removed after it unless a saved process keeps it.", "Dashed nodes on the hub; the spawned sub-agents chip"],
            ["Loop closure", "When the work ends the Orchestrator checks what the missions really did: the client told, the work delivered, the records updated, approvals given, the result verified, nothing left open.", "Loop closed or still open, with evidence; the closing report"],
          ],
        ),
        note("key", "Every person's task is checked like any other action: the agent needs its Hand work to colleagues permission, the person marking it done needs a role that runs missions, and each decision is audited.", "Governed"),
        go([["orchestrator", null, "Open the AI Orchestrator"]]),
      ],
    },
    {
      id: "v4-qnbn",
      title: "QNBN, like for like: its tariffs, its SLA annex and its own processes",
      summary: "The Telecommunications edition prices, promises and works the way QNBN does.",
      blocks: [
        table(
          ["Product", "Tariff", "How it is priced"],
          [
            ["E2E P2P (P2P-2, CO-CO)", "R-02", "Set-up QAR 2,100 (CO-CO 3,500); monthly by radial distance band, under 5 km to 30 km; over 30 km a project analysis"],
            ["P2P-1F", "R-03", "One fibre from the client's site to a QNBN CO/PoP, up to 5 km: QAR 4,100 a month under 1.8 km, 6,800 to 5 km"],
            ["E2E C2C", "R-05", "Street cabinet rings for cameras and outdoor equipment; at least 100 links ordered together"],
            ["C2NSE", "R-06", "Sub-rings for national security equipment: QAR 330, 990 or 1,320 a month per link by length; 500 links; 5-year term"],
          ],
        ),
        ul([
          "The SLA annex: fault repair 90% within 24 working hours and 99% within 48; credits of 5, 10, 15 or 20% of the monthly charge by hours late; 5 to 30 free days for late supply; the exclusions (scheduled maintenance, force majeure, diversions a government agency asks for…).",
          "New processes: an RFTS alarm opens the trouble ticket on the client's behalf; MoI's C2NSE phase 3 to ready for service; a fibre diversion Ashghal asks for; QatarEnergy's supply-delay compensation; an access-to-information request (Law No. 9 of 2022); a vendor registration.",
          "The AI Orchestrator plans with these facts and QNBN's own words: trouble ticket, TT Web portal, RFTS, CO/PoP, sub-frame agreement, working days.",
        ]),
      ],
    },
    {
      id: "v4-tutorial",
      title: "Tutorial: the MWC demo with V4 in five minutes",
      summary: "From what is coming, to a rehearsed response, to an operator's system raising an alarm the workforce acts on.",
      blocks: [
        steps([
          ["Foresight", "Open Foresight: the radar shows what is coming (the cooling margin at the evening peak, digging near the trunks, SLA clocks, clients at risk at renewal). Open Scorecard: each forecast is backtested against the naive one, and the dig-risk calibration was learned from the permits."],
          ["Rehearse", "On the cooling card press its next best action: the 3D Digital Twin opens on the what-if. If nobody acts, the hall heats past its alarm and, unchecked, the racks shut down; with the standby unit started it stays near its set point."],
          ["Run it", "Press Run on the recommended option: the cooling runbook starts, the agents call the maintenance contractor and any spend goes for approval within the approver's limit."],
          ["Ask", "In the AI Orchestrator: “What should I worry about during MWC?” The answer comes with the tiles, the money at stake and the next 72 hours."],
          ["Connect an OSS", "Open the Integration Hub: the system map pulses with the calls. In the console send the NMS alarm on LUS-WB-02: the Lusail runbook starts, and the deliveries show the signed AlarmCreateEvent."],
        ]),
        go([
          ["foresight", null, "Start with Foresight"],
          ["twin", null, "Open the 3D Digital Twin"],
          ["integrations", null, "Open the Integration Hub"],
        ]),
      ],
    },
  ],
};
