// Documentation, V3: the Agentic OS. Goals (a page of Foresight), the Decision Room, partners' agents over A2A (the
// Integration Hub's second page), learning (a page of the AI workforce) and guardrails, the Telecommunications edition's
// business backbone in Microsoft Fabric and Dynamics 365, the Aurora look and a tutorial.
import { cards, dl, flow, go, h, meta, note, p, steps, table, ul } from "./blocks.js";

export const V3 = {
  id: "v3",
  title: "What's new in V3: the Agentic OS",
  intro: "Beyond reacting to signals and answering requests: agents that pursue goals, argue decisions with evidence, work with other organisations' agents, learn from every mission, all under rules people write and can switch off at once.",
  sections: [
    {
      id: "v3-overview",
      title: "V3 at a glance",
      summary: "Five capabilities on top of the AI Orchestrator, the same in every industry edition, and the Telecommunications edition's business data in Microsoft Fabric and Dynamics 365.",
      blocks: [
        p("V1 reacted to **signals** (a call, an email, a sensor, an alarm). V2 added **intent** (a person asks the AI Orchestrator and the workforce delivers). V3 adds **agency under governance**: the workforce pursues outcomes by itself, decides with evidence, cooperates with other organisations' agents and gets better from its own work, inside guardrails people set in plain words."),
        p("Each capability lives where its work happens, so the Agentic OS group has four pages: **Foresight** (predictions and the **Goals** the agents defend), the **Decision Room**, the **Integration Hub** (systems, standards and **Partner agents** over A2A) and **Guardrails**. What the agents learned is a page of the **AI workforce**, and every finished mission shows its own lessons."),
        cards([
          ["Goals", "Business targets the agents defend on their own (Foresight › Goals): measured every minute from the live systems, forecast, traced to the records that drive them; the owner agent proposes the fix or launches it itself.", "Foresight"],
          ["Decision Room", "For a decision bigger than one agent's job: evidence from the live systems, options costed with the contracts' own penalties, a panel of agents debating from their lenses, a recommendation; a person with the authority decides. A major fibre cut convenes it by itself, and the decision waits first in the AI Orchestrator's brief.", "Agentic OS"],
          ["Partner agents (A2A)", "Your agents work with other organisations' AI agents over the open Agent2Agent protocol: another operator's NOC, the permits authority, a contractor, the regulator (Integration Hub › Partner agents).", "Integration Hub"],
          ["Learning", "After every mission the AI writes a retrospective and proposes lessons; people approve them (AI workforce › Agent Knowledge); approved lessons shape the next plans and decisions.", "AI workforce"],
          ["Organisation logos", "Clients' and partners' logos are read from their official websites and kept with the app's data (Admin › Organisation logos): the CRM, the Agent Mesh, the Integration Hub and the AI Orchestrator's hub show them from there, initials where a site has none.", "Admin"],
          ["Knowledge sources", "Administrators add websites, documents (PDF, Word, PowerPoint, Excel, images) and notes: Azure AI Document Intelligence reads them, Azure AI Search indexes their passages, and every agent cites them. Internal sources stay with staff; customer-facing ones also reach the phone, WhatsApp, SMS and email agents (Admin › Knowledge sources).", "Admin"],
          ["Guardrails", "The organisation's rules in plain words, enforced on every agent; data redacted before it leaves; one switch pauses every agent's autonomy; a ledger of each time a rule stepped in.", "Agentic OS"],
          ["QNBN's business backbone", "2,286 fibre services, tickets with SLA clocks, orders, incidents, revenue and permits, and the B2B side of QNBN's framework agreement (complaints, invoices, billing disputes, renewals, planned works, central office access, service reviews, damage claims) in Dynamics 365 and Microsoft Fabric, live.", "Telecommunications"],
          ["Visual answers", "Answers drawn from the data the AI read: KPI tiles, maps of the network, impact graphs, timelines and charts; a live situation brief to start, the next questions and jobs to end.", "AI Orchestrator"],
          ["Aurora", "An enterprise light look by default and a dark mission-control one: each person switches with the top bar's sun and moon button, Admin sets everyone's default. Glass, motion and data-dense pages in both.", "Design"],
        ]),
        flow([
          ["Sense", "signals, sensors and goals"],
          ["Decide", "evidence, options, debate"],
          ["Act", "agents, people and partners' agents"],
          ["Govern", "guardrails on every action"],
          ["Learn", "retrospectives and lessons"],
        ]),
        go([
          ["foresight", "goals", "Open Foresight › Goals"],
          ["decisions", null, "Open the Decision Room"],
          ["integrations", "partners", "Open the partner agents"],
          ["workforce", "learning", "Open AI workforce › Agent Knowledge"],
          ["guardrails", null, "Open Guardrails"],
        ]),
        note("key", "The model proposes, the server decides, people approve. A guardrail can only tighten what roles and agent permissions allow; nothing an agent learns changes its behaviour until a person approves the lesson; a decision is taken by a person within their approval limit.", "Unchanged principle"),
      ],
    },
    {
      id: "v3-goals",
      title: "Goals: business targets the agents defend on their own",
      summary: "Set a goal on a business measure and give it to an agent; it is measured, forecast and defended every minute (Foresight › Goals).",
      blocks: [
        p("Open **Foresight** and its **Goals** page: Foresight says what is likely to happen, Goals say where the business must stay. A goal is a measure, a target, an owner agent and an autonomy: **Propose** (the owner suggests interventions and a person launches them) or **Act** (the owner launches them itself, as missions every guardrail, permission and approval still applies to). Foresight's header shows how many goals need attention."),
        table(
          ["Edition", "Measures"],
          [
            ["Telecommunications", "R6 repair within 24 and 48 working hours, R5 supply within 10 working days, faults within 4 hours of their deadline, orders at risk, service credits this quarter, 30-day availability, high-risk digging near the cables"],
            ["Hospitality", "Occupancy tonight, open equipment warnings, value at stake in them"],
            ["Every edition", "Missions waiting for a person, value the workforce created today"],
          ],
        ),
        h("What happens every minute"),
        steps([
          ["Measure", "The value is read from the live systems (QNBN's records, the reservation ledger, the building's sensors, the missions)."],
          ["Forecast", "A weighted trend over the recent readings says where it is heading in an hour."],
          ["Find the drivers", "The records behind it: the tickets closest to their repair deadline, the orders about to slip, the digging near a cable, the equipment warnings."],
          ["Intervene", "For each driver the owner proposes a flow (for example: re-prioritise the ticket, ask Gulf FiberWorks' agent for the nearest crew over A2A, record it in Dynamics 365). Launch it, plan it with the AI Orchestrator or dismiss it."],
        ]),
        note("tip", "The Telecommunications edition starts with “No fault breaches its repair deadline today” on Act: Yousef escalates tickets close to their deadline by himself. Every launch shows in the Operations center with the trigger “Goal (autonomous)”.", "In the demo"),
        go([["foresight", "goals", "Open Foresight › Goals"]]),
      ],
    },
    {
      id: "v3-decisions",
      title: "The Decision Room: decisions argued by agents, taken by people",
      summary: "For a decision that matters, the agents gather evidence, cost the options, debate them and recommend; a person decides and the AI Orchestrator plans it.",
      blocks: [
        p("Use it for a decision bigger than one agent's job, where every option costs money or carries risk. Open **Decision Room** and write what has to be decided, or pick an example. In the Telecommunications edition a major fibre cut convenes it by itself: the incident in **Live Operations** shows **Decision ready**, and the decision waits first in the AI Orchestrator's situation brief."),
        dl([
          ["Evidence", "Read from the live systems: the cut's impact (services down and on their diverse route, clients, critical circuits), dig permits on the cable, the last 90 days of incidents in Microsoft Fabric, crews, the regulator's measures and the approved lessons that fit."],
          ["Options", "Three distinct options from the AI analyst with their time to restore, direct cost, risk and customer impact. In the Telecommunications edition the **service credits** and **SLA breaches** are recomputed from QNBN's SLA rules for each option, never guessed."],
          ["Debate", "A panel of agents argues from its lens: Operations (restore fast and safely), Finance (cost, credits, recovery), Customer (the clients' experience) and Risk & compliance (safety, security, the regulator). Each votes with a confidence; those who disagree answer each other."],
          ["Recommendation", "The panel's choice, how confident it is, the rationale and what would change it. A what-if slider reruns the SLA math for another restoration time."],
          ["Decision", "Taken by a person with “Approve and reject” and an approval limit covering the option's cost. It becomes a conversation in the AI Orchestrator that plans the chosen option (partners' agents included) for that person to confirm."],
        ]),
        go([["decisions", null, "Open the Decision Room"]]),
      ],
    },
    {
      id: "v3-mesh",
      title: "Partner agents: other organisations' agents over A2A",
      summary: "The workforce's agents cooperate with other organisations' AI agents over the open Agent2Agent protocol, with every message governed (Integration Hub › Partner agents).",
      blocks: [
        p("When a mission needs another organisation, its agent asks theirs instead of a phone call or an email chain. Each partner publishes an **agent card** (its skills and endpoint) and answers JSON-RPC **message/send** with a task, its status and artifacts. The demo's partner agents are hosted by this app at `/a2a/partners/<id>` and reached over HTTP with a bearer key like any external agent; a real partner's agent is added by its card's URL."),
        table(
          ["Edition", "Partner agents"],
          [
            ["Telecommunications", "Ooredoo NOC, Vodafone NOC, Ashghal permits, Gulf FiberWorks dispatch, Kahramaa grid, CRA compliance"],
            ["Hospitality", "Karwa limousines, Qatar Airways groups, Doha Linen Services, Visit Qatar experiences"],
          ],
        ),
        h("Where partners' agents work"),
        ul([
          "**AI Orchestrator**: it asks a partner while it plans (ask_partner) and adds **partner steps** to plans for real requests.",
          "**Designer**: the **Partner agent (A2A)** step; its reply is kept for later steps, e.g. `{Crew ETA}` in the client's email.",
          "**Goals**: interventions ask the contractor's agent for a crew or Ashghal's agent to caution a dig.",
          "**Integration Hub › Partner agents**: a live graph, every exchange with its redactions and the raw JSON-RPC, and a composer to ask a partner directly. On the Hub's system map, a partner's agent opens here.",
        ]),
        note("info", "The data-boundary guardrail screens everything before it leaves: phone numbers, email addresses and other customers' names are removed (the partner's own name stays). Each removal is in the guardrails' ledger.", "Governed by default"),
        go([["integrations", "partners", "Open the partner agents"]]),
      ],
    },
    {
      id: "v3-learning",
      title: "Learning: a workforce that gets better, under people's control",
      summary: "Retrospectives after every mission, lessons proposed by the AI and approved by people, used where they fit (AI workforce › Agent Knowledge).",
      blocks: [
        steps([
          ["A mission ends", "The AI reads what happened: who did what, how long it took, what was blocked, which partner helped."],
          ["Retrospective", "What worked and what slowed it, in a sentence each."],
          ["Lessons", "At most two rules of the form “When …, do …”, grounded in the mission. Similar ones are merged (“seen 3 times”)."],
          ["A person decides", "Approve, edit, reject or later retire. Nothing changes before approval."],
          ["Used", "Approved lessons that fit a request are given to the AI Orchestrator and the Decision Room, and every use is counted."],
        ]),
        p("The lessons wait in **AI workforce › Agent Knowledge**, and each finished mission in the Operations center shows **What the AI learned from this mission** with a link there. People can also **teach** the agents a lesson directly. Each edition starts with a few built-in lessons drawn from its history."),
        p("Beside the lessons, **Knowledge sources** are what the agents read: a website (the page and up to 20 pages it links to, robots.txt respected, read again daily), a document (Azure AI Document Intelligence turns PDF, Word, PowerPoint, Excel and images into text) or a note. Each is cut into passages and indexed in Azure AI Search, and the answers cite the source and its page. An **internal** source grounds Ask, the AI Orchestrator and the agents' own work; a **customer-facing** one also the phone, WhatsApp, SMS and email agents. Only people with the **Knowledge sources** permission (Global Administrator) add, refresh or remove them, and each change is in the audit trail."),
        go([
          ["workforce", "learning", "Open AI workforce › Agent Knowledge"],
          ["admin", "knowledge", "Open Admin › Knowledge sources"],
        ]),
      ],
    },
    {
      id: "v3-guardrails",
      title: "Guardrails and the autonomy switch",
      summary: "Rules in plain words, enforced as code on every agent; data redacted before it leaves; every agent paused at once.",
      blocks: [
        p("Open **Guardrails**. Write a rule in plain words (“Agents must ask the Head of Service Assurance before waiving more than QAR 25,000”): the AI drafts it as a guardrail, you review the operations, agents, amounts, hours and data it covers, then save it. It is enforced wherever the platform checks what an agent may do: a plan's verdict, a mission's step, a call, an approval and messages to partners' agents."),
        table(
          ["Effect", "What happens"],
          [
            ["Ask a person", "The action waits for a person's approval (in the app or Microsoft Teams)."],
            ["Deny", "The agent may not; a plan step is blocked with the reason. Where a plan already asks a designated person to sign off, that person decides instead."],
            ["Redact", "Data is removed from messages to partners' agents before they leave."],
          ],
        ),
        dl([
          ["Only tighter", "A guardrail never allows what a role or an agent's permissions do not."],
          ["Try a request", "Pick an agent, an action and an amount: see the agent's own permission and the final verdict."],
          ["The autonomy switch", "**Pause every agent** makes every action that can wait for a person wait, at once, everywhere; the autopilot, autonomous operations and goals start nothing. A banner shows across the console until someone with the autonomy permission resumes."],
          ["The ledger", "Every time a guardrail changed what an agent did: when, which policy, which agent and mission, and why, with a link to the mission or the plan it changed."],
        ]),
        go([["guardrails", null, "Open Guardrails"]]),
      ],
    },
    {
      id: "v3-qnbn-data",
      title: "QNBN's business backbone: Dynamics 365, Microsoft Fabric and the telecom pages",
      summary: "Real business data behind the Telecommunications edition, the same in the app, the CRM and the data platform.",
      blocks: [
        p("The Telecommunications edition is built around QNBN's published services and rules: point-to-point and central-office links, mobile backhaul, cabinet rings, GPON wholesale and colocation at the published tariffs; the SLA annex (fault repair within 24 working hours, 12 or 6 calendar hours for enhanced and critical clients, service credits of 5 to 20% of the monthly charge) and the regulator's R5 and R6 measures."),
        dl([
          ["Dynamics 365", "The **QNBN Network Operations** app and solution: fibre services and service orders as tables, QNBN columns on accounts, contacts, cases and opportunities, alternate keys on every QNBN ID. A cut becomes a parent case with one child case per client; tickets close with their repair time and credits; orders move through their stages. Complaints and billing disputes are cases too, beside tables for invoices, framework agreements, planned works, central office access, service reviews and damage claims (see the next section). Every client is a full record on the **QNBN Client 360** form: account number, legal name, industry, ownership and listing, employees and revenue, head office and billing address, tier and account manager, the framework agreement with its current term and renewal notice date, monthly and annual value, latest order number, balances and availability; its people with roles and escalation levels; a support entitlement for the term; and a timeline of service reviews, account calls and renewal and collection tasks. QNBN's products are in a price list in Qatari riyals, and the app refreshes each account's figures every six hours and after its records change."],
          ["Microsoft Fabric", "The **NetworkOps** KQL database beside HotelOps: RFTS fibre telemetry every minute, alarms, tickets, incidents, orders, services, revenue, dig permits and field jobs, with 90 days of history; nine telecom reports; KQL written by the AI for NetworkOps."],
          ["Network today", "The home page: KPIs, the trouble-ticket queue with repair-time clocks, the regulator's gauges, the order pipeline, revenue, fault causes, incidents and digging."],
          ["Clients", "Clients, fibre services, orders, tickets and incidents, and the client-service tabs: complaints, billing, agreements, planned works, site access, service reviews and damage claims, with their details and actions."],
          ["Ask and the AI Orchestrator", "query_network reads QNBN's records (client 360, tickets, orders, quotes, feasibility, impact); query_crm reads the QNBN app in Dynamics 365 (a client's full record with its contract, people, entitlement and timeline; renewals due within a number of months; the product catalogue); query_fabric writes KQL for NetworkOps."],
        ]),
        go([
          ["dashboard", null, "Open Network today"],
          ["guests", null, "Open Clients"],
          ["fabric", null, "Open Fabric"],
        ]),
      ],
    },
    {
      id: "v3-qnbn-b2b",
      title: "QNBN as a B2B business: complaints, billing, contracts and access",
      summary: "QNBN's clients are organisations under a framework agreement, so the edition holds their complaints, invoices, disputes, renewals, planned works, central office visits and reviews, and its agents act on them.",
      blocks: [
        p("QNBN does not serve consumers: its clients are the licensed operators, government entities and enterprises, and the people who call or write are their representatives (NOC engineers, IT and facilities managers, procurement). The records follow QNBN's published **Master Services Framework Agreement** and its quality-of-service reports, so a question like *How many service complaints were registered in the last 7 days?* is answered from QNBN's own records, never from a hotel's."),
        table(
          ["Record", "What it holds", "The rule behind it"],
          [
            ["Complaints", "From the clients' representatives by the website form, email, the technical support line, the account manager, the monthly review or the CRA: repair time, repeated faults, late delivery, planned works, credits, invoicing, access, outage updates, account management, crew conduct; each traced to its ticket, order, invoice or works", "Acknowledged within 1 working day, resolved within 10; then senior management, the CEOs and the CRA"],
            ["Invoices and payments", "Monthly invoices by product family with set-up, service credits and late-payment charges; payments with or without a remittance advice", "Cut-off on the 27th, due 30 days after issue, late-payment charges from the 15th day after the due date"],
            ["Billing disputes", "The invoice, the reason, the amount disputed, the outcome and the credit note", "Notified within 30 days of the invoice; the undisputed part is paid on time; 30 days to settle"],
            ["Framework agreements", "One Master Services Framework Agreement per client and a sub-framework agreement per product family, with both representatives", "Five-year term, renewed for five unless notice is served a year before expiry"],
            ["Planned works", "Scheduled maintenance on a cable or at a central office, the clients and services affected, the notice given and the outcome", "Ten working days' notice; its interruptions are excused outages"],
            ["Central office access", "Colocated clients' visits to their equipment, the decision and the visit", "Two working days ahead, emergencies through the duty NOC manager, only where the client has equipment"],
            ["Service reviews", "Monthly or quarterly with each client: tickets, breaches, R5 and R6, availability, credits, complaints, CSAT, NPS, forecast and actions", "Representatives review forecasts, service levels and invoice discrepancies at least monthly"],
            ["Damage claims", "Claims against the contractors whose works cut a cable, with the dig permit and the evidence", "Repair cost, credits paid and investigation recovered from the party at fault"],
          ],
        ),
        h("Where they live"),
        dl([
          ["The app", "**Clients** has a tab for each record type, with a summary (complaints in the last 7 days, receivables by age, renewal decisions due), details and actions; **Network today** shows the client-service picture. The page opens on the Dynamics 365 app bar (the organisation, whether it is connected, **Open in Dynamics 365**) with the live counts read from Dynamics 365; every tab has **Open the list in Dynamics 365** (its QNBN view), and every record opens in Dynamics 365 by its QNBN ID."],
          ["Dynamics 365", "Complaints and billing disputes are cases (Case kind, category, severity, channel, resolve-by date, escalation, root cause, disputed amount) with views for open complaints and disputes; invoices, framework agreements, planned works, central office access, service reviews and damage claims are tables in the QNBN Network Operations app. They change live as the records move."],
          ["Microsoft Fabric", "NetComplaints(), NetInvoices(), NetPayments(), NetDisputes(), NetAgreements(), NetWorks(), NetAccess(), NetReviews() and NetClaims() in NetworkOps. Invoices, payments, disputes, agreements and reviews keep their calendar dates."],
          ["Ask and the AI Orchestrator", "query_network has views for complaints, complaint handling, billing, invoices, disputes, agreements, works, access, reviews and claims; query_crm reads the complaint and dispute cases, invoices and agreements in Dynamics 365; query_fabric writes KQL on the new functions."],
        ]),
        h("Agents that act on the records"),
        p("A confirmed plan can register or move a complaint, notify or settle a billing dispute, request or decide central office access, move planned works, open a trouble ticket or move an order: **record** steps. Each one is checked twice: before the plan is confirmed (the person's roles, the agent's permission, that the record exists) and when it runs (QNBN's own rules: a dispute more than 30 days after the invoice is refused, access is refused where the client has no equipment). Settling a dispute with a credit note needs an approver within their limit."),
        p("The autopilot's day follows suit: in this edition it runs a different dozen of QNBN's signal-triggered runbooks each day (fibre cuts, closures taking water, central offices on batteries, client links down) and the headquarters' sensor predictions, never guests' arrivals, check-outs or hotel shifts."),
        note("key", "Move planned works without a number of days and they go to the first window that gives every client the full 10 working days' notice, and the clients are notified again.", "Good to know"),
        go([
          ["guests", "complaints", "Open the complaints"],
          ["guests", "billing", "Open billing"],
          ["orchestrator", null, "Ask the AI Orchestrator"],
        ]),
      ],
    },
    {
      id: "v3-designer-data",
      title: "The Designer on business data: Dynamics 365 lists, vendors and the AI studio",
      summary: "Processes built without code on the records in Dynamics 365: find records and act on each, choose the best vendor and raise its work order, decide with the AI, start by themselves when a record matches, and rehearse on today's data before anyone is contacted.",
      blocks: [
        p("A process can work on the organisation's own records instead of one guest or one call. Each step below is chosen from **Add a step**, in the step list or on the canvas, and every step is validated the same way as the others."),
        dl([
          ["Find in Dynamics 365", "A list (client accounts, framework agreements, open cases, service orders, invoices, vendors and partners, vendor work orders, or guests in the hotel edition), a few conditions (*Notice by is within the next 120 days*, *Days overdue is more than 30*), an order and how many to keep. The preview under the conditions shows what matches today, read live from Dynamics 365, with each record's link. Later steps use the list as {Renewals due} and its size as {Renewals due count}. The organisation's own data sources join the lists: a Dynamics 365 view by its link, a table with chosen columns, or a Microsoft Fabric KQL query, added by a Global Administrator in **Admin** › **Integrations** › **Data sources**."],
          ["For each record", "The same email, SMS, WhatsApp, Dynamics 365 task or note for every record found, written with the record's own fields ({record.Agreement}, {record.Notice by}). Messages go to each record's contact: a client's primary representative, a vendor's primary contact or the guest."],
          ["Choose a vendor", "The vendors and partners are accounts in Dynamics 365 with their category, status, agreement and annual cap, call-out and hourly rates, insurance and trade licence dates, security clearance and people, and a **Vendor Work Order** table. The step ranks the vendors of a category by rating, punctuality, response and cost (best overall, fastest, lowest cost or preferred first), leaves out those on hold, onboarding, uninsured or not available around the clock, raises the work order (in a process about a case or an order, with its ticket or order number) and keeps the vendor for later steps: reach them as **The chosen vendor** and use {Vendor ETA} or {Vendor work order}. A step that comes back after a decline or no answer tries the next vendor; with none left the **When none is available** route runs."],
          ["AI decision", "The agent weighs everything captured so far and the record's fields, takes one of two to four routes and says why ({Decision reason}). If the AI cannot answer, the first route is taken, so put the cautious one first."],
          ["Record triggers", "**When a Dynamics 365 record matches** starts the process by itself for each new record of a list that meets its conditions (a vendor whose compliance is not valid, an invoice 45 days overdue), on a schedule, at most a few per look. The first look after arming only notes what already matches; **Look now** starts the current matches as the person who asks."],
          ["Vendors & partners", "A Designer tab with the vendors from Dynamics 365: who is ready to dispatch, compliance to act on, open work orders, spend against caps and ratings, each vendor's agreement, certificates, people and recent work orders, and the ranking the agents would use for a job."],
        ]),
        h("The AI studio"),
        dl([
          ["Change it with AI", "Say what to change (*if the vendor does not answer, try the next one; when none is left the duty manager takes over*). The steps it added or changed are marked until you save, and **Undo** puts the process back."],
          ["Review", "A score out of 100 for robustness, human oversight, business data, communication and automation, the findings (dead ends, calls without a no-answer route, vendors without a fallback, spend without an approval, customers never told) and the AI's advice; **Fix with AI** applies a finding."],
          ["Rehearse on live data", "The process walked once on today's data: it reads Dynamics 365, ranks the vendors and lets the AI decide, but contacts nobody and writes nothing. It shows who does what in order (AI agents, vendors, people, systems), the time end to end and the time saved against doing it by hand."],
        ]),
        note("key", "Start from **Start from a ready-made process**: a renewal campaign, a fibre-cut dispatch with vendor fallback, a vendor compliance watch and an overdue-invoice chase in Telecommunications; a VIP arrival with florist and limousine, a cooling fault with the fastest HVAC contractor and the compliance watch in the hotel.", "Good to know"),
        go([["designer", null, "Open the Designer"]]),
      ],
    },
    {
      id: "v3-visual-answers",
      title: "Visual answers: the AI shows what it read",
      summary: "The AI Orchestrator and Ask answer with KPI tiles, maps of the network, impact graphs, timelines and charts built from the systems' own data, then suggest what to ask and do next.",
      blocks: [
        p("Every tool the AI calls returns the data it read and the visuals that show it (server/visuals.js, server/visuals-network.js). The model never draws a figure: it places the visuals in its answer where they belong and says what they mean. Where a chatbot lists numbers, the answer here reads like a briefing page."),
        table(
          ["Visual", "What it shows", "Where it comes from"],
          [
            ["KPI tiles", "The figures that answer the question, each with a tone (healthy, watch, at risk) and a hint; they count up as the answer arrives", "Every telecom view: complaints, billing, tickets, the network, a cable or a central office"],
            ["Map of the network", "Qatar drawn from the fibre-coverage cells and every cable, with what the question is about on top: the cable, its closures, the dig permits and their risk zones, a fault pulsing, the diverse route. The camera flies in from all of Qatar, and Open in Live Operations opens the 3D twin on it", "network_status (a cable, central office, circuit, closure or 5G site, or the whole network), permits, impact, planned works"],
            ["Impact graph", "What one failure takes with it: the clients around the cable or site, each ring split between services down and services on their diverse route, critical services marked, and the totals (services, 5G sites, homes, credits if restored in 8 hours)", "QNBN's own impact model, for a what-if or a cut now"],
            ["Timeline", "Dig permits, planned works, incidents, central office visits or renewal notice dates in time, with now marked", "network_status, works, access, agreements, incidents"],
            ["Charts and tables", "Donuts of shares, rankings, columns over time, combos, and the rows themselves", "Every tool, and Microsoft Fabric's KQL results"],
          ],
        ),
        h("A conversation, not a chat"),
        dl([
          ["The situation brief", "A new conversation opens on the live picture: KPI tiles, the network on a map (for a hotel, the next two weeks' occupancy and ADR) and the few things that need you now (an incident, digging near a trunk, an escalated complaint, an overdue client, works on short notice). Each one is a click away from the question about it."],
          ["Watch it work", "While the AI works, the systems it reaches light up one by one (Live Operations, QNBN records, Microsoft Fabric, Dynamics 365, partners' agents over A2A) with what each returned."],
          ["The verdict first", "Every answer opens with its verdict in one line, then the visuals, then what to do about it, citing its sources."],
          ["What next", "Each answer ends with jobs the AI could plan (nothing runs until you confirm the plan) and the questions people usually ask next."],
          ["Evidence on demand", "The systems read, the steps and the time sit under each answer; its sources and the reasoning trail open when asked for."],
          ["Speak", "The microphone in the composer takes your voice (Edge and Chrome)."],
        ]),
        note("key", "The server builds every visual from the same data the AI read, so a tile or a slice is never a figure the model made up. An answer shows at most one map, one set of tiles, one impact graph and one timeline.", "Grounded by design"),
        steps([
          ["Open the AI Orchestrator", "Press **New request**: the situation brief reads the network and QNBN's records."],
          ["Click the digging card", "*Digging … m from LUS-WB-02* asks *What is the risk to LUS-WB-02 this week?* The systems light up, then the answer arrives with its tiles, the cable on the map with the permits, what a cut would take out and the permits' timeline."],
          ["Open the map", "**Open in Live Operations** opens the 3D twin on LUS-WB-02."],
          ["Act", "Press one of the suggested jobs: the AI Orchestrator plans it with agents, people and partners, checked against your permissions."],
        ]),
        go([["orchestrator", null, "Open the AI Orchestrator"]]),
      ],
    },
    {
      id: "v3-b2b-tutorial",
      title: "Tutorial: a client complains, the workforce fixes it",
      summary: "From a business question to a governed fix, in five minutes, on QNBN's client-service records.",
      blocks: [
        meta([
          ["Time", "5 minutes"],
          ["Edition", "Telecommunications"],
          ["Pages", "Ask, Clients, AI Orchestrator, Dynamics 365, Fabric"],
        ]),
        steps([
          ["Ask", "In **Ask**, type *How many service complaints were registered in the last 7 days?*, then *give me a list*. The answer cites QNBN's records and shows the table."],
          ["Open the complaint", "In **Clients · Complaints**, open Baladiya's complaint about planned works on short notice: the client said, the clock to resolve, and the works it refers to."],
          ["Hand it to the AI Orchestrator", "Ask: *Baladiya complained that the road-works diversion near Education City gives them too little notice. Move the works so they get the full notice, update their complaint and tell them.* The plan has record steps (move the works, resolve the complaint) and an email to their representative; every step shows its verdict."],
          ["Confirm and watch", "Press **Confirm**: Reem moves the works, Amira resolves the complaint with the root cause, the email goes out. The complaint is resolved in the app and the case in Dynamics 365."],
          ["Money", "Ask *Which clients have overdue invoices, and how much is overdue?* and open **Clients · Billing**: receivables by age, the open disputes, and a dispute raised on an invoice older than 30 days is refused with the clause."],
          ["Trends", "Ask *In Fabric, how many complaints were registered each month over the last 90 days, and how many were escalated?*: the KQL runs on NetComplaints()."],
        ]),
      ],
    },
    {
      id: "v3-tutorial",
      title: "Tutorial: the MWC demo path in seven minutes",
      summary: "A fibre cut handled end to end by agents, people and partners' agents, decided with evidence and governed throughout.",
      blocks: [
        meta([
          ["Time", "7 minutes"],
          ["Edition", "Telecommunications"],
          ["Pages", "Live Operations, Decision Room, AI Orchestrator, Integration Hub, Foresight, AI workforce, Guardrails"],
        ]),
        steps([
          ["Cut a cable", "In **Live Operations**, simulate the Lusail trunk cut. The network turns red, clients are hit, the restoration mission starts and the major incident opens with one ticket per client (and a parent case in Dynamics 365)."],
          ["Watch the panel convene", "On the incident, press **Decision ready** (or open the **Decision Room**): the evidence arrives, three options are costed with the SLA credits, Yousef, Amira, Layla and Sam debate, and the panel recommends."],
          ["Decide", "Choose the option and press **Decide**. Open the plan: the AI Orchestrator has asked Ashghal's, Gulf FiberWorks' and Ooredoo's agents over A2A and proposes a plan with partner steps and approvals. Confirm it."],
          ["See the partners work", "Open **Integration Hub › Partner agents**: the links glow as messages flow; open an exchange to show the JSON-RPC and what the guardrails removed."],
          ["Goals on their own", "Open **Foresight › Goals**: “No fault breaches its repair deadline” shows Yousef's own interventions."],
          ["Learning", "Open the finished mission: **What the AI learned from this mission** shows the retrospective and the lessons waiting for approval; approve one in **AI workforce › Agent Knowledge**."],
          ["Governance", "Open **Guardrails**, write a rule in plain words, then press **Pause every agent**: the banner appears and every action waits for a person. Resume."],
        ]),
        note("tip", "Run the designed process “Major fibre cut: Ashghal, the contractor, Ooredoo and the CRA over A2A” from the Designer for the same story in 30 seconds without the debate.", "Shorter version"),
      ],
    },
  ],
};
