// Documentation, parts 3 and 4: the Microsoft integrations and the console, page by page (the walkthrough film shows each page in
// its own chapter: film.js, sectionAt).
import { cards, dl, flow, go, h, note, p, steps, table, ul } from "./blocks.js";

export const INTEGRATIONS = {
  id: "integrations",
  title: "Microsoft integrations",
  intro: "How each Microsoft service is connected: all of them use the app's managed identity, and each one simply stays off when it is not configured.",
  sections: [
    {
      id: "teams",
      title: "Microsoft Teams",
      open: ["platform", "teams", "Platform › Microsoft Teams"],
      summary: "The AI workforce where the team already works: talk to the agents by name, decide approvals, get alerts and answers.",
      blocks: [
        flow([
          ["Teams client", "A person writes in a chat or a team channel"],
          ["Azure Bot Service", "The bot signs in as the app's managed identity (no secret), or as the identity set in Admin › Microsoft Teams"],
          ["The app", "Checks the signed token, finds who is writing and their roles"],
          ["An agent answers", "In its own card and persona, with live data and tools"],
        ]),
        h("Talk to the agents by name"),
        p(
          "Start a message with an agent's name, such as *Layla, how many rooms are free tonight?* or *Yousef, what's the chiller status?*. That agent answers in its own card with its picture, and the chat stays with it until you name another agent or say *back to the assistant*. *Who's on duty?* lists them all. Each agent works with live data (rooms, rates, bookings, missions, the building's sensors) and acts within its permissions in Access management: an agent that may not do something says who can and offers to hand over.",
        ),
        h("Rate changes with an approval"),
        steps([
          ["Ask for a rate", "*Layla, what is the Deluxe King rate tonight?* The agent reads it from the rate engine."],
          ["Ask for a change", "*Can you change it to 990 per night?* Within the agent's own limit (5% for Layla and Reem) and above the floor (80% of the rack rate), it changes the rate at once."],
          ["Beyond the limit", "The agent says it needs an approval and sends an Adaptive Card to the designated approver for **Rate changes**."],
          ["The approver decides", "**Approve** or **Reject**, with a comment, in Teams (or in the app)."],
          ["The agent completes", "It changes the rate, confirms by email with the approver in copy, tells the person who asked in Teams and, for a booking, the guest. A rejection is explained with what the agent can still do within its limit."],
        ]),
        h("The approval simulator, for demos"),
        p(
          "**Platform** › **Microsoft Teams** › **Approval simulator** shows the whole human-in-the-loop on one screen, for a Global Administrator giving a demo. Ask an AI agent for a rate change beyond its own limit, watch the Adaptive Card arrive on the approver's phone (drawn as Teams shows it; the real card goes to Teams too), press **Simulate Approve** or **Simulate Reject** as that person, and follow the mission while the agent changes the rate, confirms by email and reports back.",
        ),
        ul([
          "It is the same decision as the card's button in Teams: checked against the approver's role, recorded *in Microsoft Teams* and marked **simulated** in the activity log, with whoever pressed it in the audit trail.",
          "The card's own buttons on the phone work too, with a comment.",
          "Requests made in Microsoft 365 Copilot, Copilot Studio or by a connected system wait there as well, so any approval can be shown end to end.",
          "It presses buttons as someone else, so it works only in demo mode: with sign-in enforced (`ACCESS_REQUIRE_SIGN_IN=on`) it shows the card and the mission, and approvers decide for themselves.",
        ]),
        go([["platform", "teams:simulator", "Open the approval simulator"]]),
        h("Approvals, alerts and the daily digest"),
        ul([
          "**Approvals** are Adaptive Cards with Universal Actions (`Action.Execute` and refresh): Approve runs the console's own server code as that person, goes in the audit trail, and every copy of the card updates to show who decided.",
          "Cards go to the **designated approvers** for that kind of request (Access management › Approvers), else to people whose role's approval limit covers the amount, and **never to the person who asked**.",
          "**Alerts**: a mission that needs a person, a mission completed with its value, and a brief when a VIP checks in, to the people allowed to see them and to the team channels the app was added to.",
          "**Daily digest** at 18:00 by default.",
          "**Commands**: `help`, `status`, `missions`, `approvals`, `value`, and `assign <agent> <job>`, which gives an AI agent a job if your role allows it. Any other question goes to the assistant, which answers with its sources.",
        ]),
        h("What goes to Teams"),
        p("A Global Administrator chooses on **Platform** › **Microsoft Teams** (where the bot's connection, who has the app and the activity show too):"),
        table(
          ["Setting", "Default"],
          [
            ["Approvals", "On"],
            ["The autopilot's practice missions", "Off: practice missions stay out of Teams"],
            ["Missions that need a person", "On"],
            ["Missions completed", "On"],
            ["VIP arrivals", "On"],
            ["Daily digest (and its time)", "On, 18:00"],
            ["Personal chats", "On"],
            ["Team channels", "On"],
            ["Also in Microsoft 365 Copilot Chat", "Off (set on Platform › Microsoft 365 Copilot or Integration Hub › Copilot & MCP): on, the Teams app is also a custom engine agent in Copilot Chat"],
          ],
        ),
        h("Install the Teams app"),
        steps([
          ["Set up the bot", "A Global Administrator opens **Admin › Microsoft Teams**: the Azure Bot's app ID and how it signs in (the app's managed identity, another managed identity, or a single-tenant app registration whose secret, `TEAMS_BOT_SECRET`, is set on the same card, write-only, and kept in Key Vault), the tenant and the bot's name. **Check the bot** reads the Azure Bot (endpoint, app ID, Teams channel) and fixes a wrong endpoint, or gives the exact `az bot update` command when the app may not."],
          ["Download", "**Admin › Microsoft Teams** › **Download the app package** (also **Download the Teams app** on **Platform** › **Microsoft Teams**); **Is it in the organisation's catalog?** checks whether the latest version is uploaded. The manifest and icons are made from the brand; the descriptions and privacy and terms links can be changed there."],
          ["Upload", "In the Teams admin center (**Teams apps** › **Manage apps** › **Upload new app**) for everyone, or in Teams: **Apps** › **Manage your apps** › **Upload an app** › **Upload a custom app** › **Add**."],
          ["Check", "**Send me a test card** reaches your own chat with the bot. The Microsoft Teams tab shows the bot's connection and who has added the app. Approvers must have the app to receive cards."],
        ]),
        p(
          "**Admin › Microsoft Teams** also decides where approval cards go (each approver's own chat, a team channel picked from the teams the app is in, or both), what happens when no approver can be reached in Teams (wait in the app, or email them a link), reminders and the details a card shows, and which AI agents people may chat with in Teams. Whoever presses **Approve** or **Reject** is still checked against their own role. The wording of every card is in **Admin › Messages**.",
        ),
        note("info", "Every message from Teams carries a signed token that the app checks, and messages from other organisations are ignored."),
        go([
          ["admin", "area:microsoft-teams", "Admin › Microsoft Teams"],
          ["docs", "adm-teams", "Set up Microsoft Teams"],
        ]),
      ],
    },
    {
      id: "copilot-steps",
      title: "Microsoft 365 Copilot in three steps",
      open: ["platform", "m365", "Platform › Microsoft 365 Copilot"],
      summary: "The AI workforce as an agent in Microsoft 365 Copilot Chat: connect sign-in, download and publish the agent, then ask in plain words.",
      blocks: [
        steps([
          ["Connect sign-in", "**Platform** › **Microsoft 365 Copilot**, step 1. Choose **Each person signs in** (recommended: Copilot signs each person in with Microsoft Entra ID, and the agents act with that person's own role) or **One connector key** (for a pilot: everyone then acts as the key's owner). Register the server URL shown on the page in the Teams Developer Portal (**Tools** › **Microsoft Entra SSO client ID registration**, or **API key registration**) and paste the registration ID."],
          ["Download and publish", "Step 2: **Download the Copilot agent**, checked against Microsoft's schemas. Upload it for everyone in the **Microsoft 365 admin center** › **Settings** › **Integrated apps** › **Upload custom apps**, or try it yourself first in Teams (**Apps** › **Manage your apps** › **Upload an app**)."],
          ["Ask in Copilot", "Step 3: in Microsoft 365 Copilot Chat, choose the agent and ask in plain words, such as *How many rooms are free tonight?* or *Raise tonight's Deluxe Sea View King rate*. Anything above an agent's limit goes to the designated approver in Microsoft Teams. The page's starter questions copy with one click."],
        ]),
        p("Each step shows its live state (to do, ready or connected), and **What people see** shows an example conversation with tonight's live numbers. **Quicker: the Teams app in Copilot Chat** makes the Teams app a custom engine agent too: upload the updated Teams app and the same chats, cards and approvals appear in Copilot Chat."),
        note("info", "You need Microsoft 365 Copilot licences, or Copilot Chat with pay-as-you-go billing for agents, and a Teams or Global administrator to register sign-in and upload the agent. The Microsoft Entra app registration behind people's sign-in, and the organisations whose people may sign in, are set in **Admin › Copilot & MCP sign-in** (Global Administrators); connector keys are on **Integration Hub** › **Copilot & MCP** (below)."),
      ],
    },
    {
      id: "agent365-steps",
      title: "Microsoft Agent 365 in three steps",
      open: ["platform", "agent365", "Platform › Microsoft Agent 365"],
      summary: "Register the AI workforce in Microsoft Agent 365, Microsoft's control plane for AI agents, connect its tools and govern it with every other agent.",
      blocks: [
        steps([
          ["Register each agent", "**Platform** › **Microsoft Agent 365**, step 1: install the Agent 365 CLI (`dotnet tool install --global Microsoft.Agents.A365.DevTools.Cli`) and, from the repository, run the command the step shows (`pwsh scripts/agent365-register.ps1` with this deployment's tenant, address and MCP scope) as a Global Administrator of the Agent 365 tenant. It registers every AI agent of the running edition on its own, each with its own Microsoft Entra agent blueprint, agent identity and registration (`QNBN-Layla Blueprint`, `QNBN-Layla Identity`, `QNBN-Layla Agent`), so each one appears and is governed in the agent registry. It shows what it will register and asks first (`-DryRun` only shows it); `a365 setup all --agent-name QNBN-Layla` registers one agent."],
          ["Connect its tools", "Step 2: the same script registers this app's MCP server (a name starting with `ext_`, such as `ext_QNBNAIWorkforce`) with Microsoft Entra sign-in (EntraOAuth, the app's `access_as_user` scope) and declares its tools exactly as the server lists them, so Agent 365 calls them as the signed-in person, with their own role. Without people's sign-in, the page gives the connector-key variant (a key for **Agent 365** in the `X-API-Key` header). A tenant administrator then approves the new MCP server (**Microsoft 365 admin center** › **Agents** › **Tools** › **Requests**). During preview a registered MCP server can't be republished with other tools (an administrator can delete it in **Agents** › **Tools** › **Registry**), so register it while the edition you want is live."],
          ["Govern and observe", "Step 3: in the **Microsoft 365 admin center** › **Agents**, see the workforce in the agent registry and the agent map, choose who may use it, and apply Microsoft Entra, Purview and Defender policies. Every call still runs as a real person within their role, with approvals in Teams and a full audit trail. Connected with `scripts/agent365-connect.ps1`, each agent also acts only while your Microsoft Entra issues its agent identity a token: disable **QNBN-Karim Identity** (Entra admin center › **Entra ID** › **Agents** › **Agent identities**) or block it with Conditional Access, and within a minute Karim stops everywhere (his actions are denied, plans go around him, he says so); enable it and he is back. The page shows each identity live, with **Check now**."],
        ]),
        p("**In your agent registry** previews what administrators see: every agent with its agent ID, autonomy and tools. **Already in place for every agent** lists what Agent 365 governs that the workforce already has: an identity, permissions with limits, a person in the loop, tools on one MCP server and an audit trail."),
        note("info", "Microsoft Agent 365 is generally available (since May 2026) and licensed per user; Microsoft E5 is recommended. The commands copy with one click and already contain this app's address and tools."),
      ],
    },
    {
      id: "copilot",
      title: "Copilot & MCP: the details behind Copilot and Agent 365",
      open: ["integrations", "copilot", "Integration Hub › Copilot & MCP"],
      summary: "The same AI agents, rules and approvals inside Microsoft 365 Copilot, Copilot Studio, Agent 365 and other AI agents, through open standards (MCP and A2A).",
      blocks: [
        flow([
          ["Copilot or another agent", "Microsoft 365 Copilot, Copilot Studio, Agent 365, Azure AI Foundry, GitHub Copilot"],
          ["One governed front door", "Each call runs as a real person (signed in with Microsoft Entra ID, or a key's owner): their role, the agents' limits, the approvers"],
          ["The AI workforce", "The agent whose job it is answers or acts"],
          ["The operation", "Missions, work orders, calls, messages, Dynamics 365, Fabric"],
        ]),
        h("Three ways in"),
        cards([
          ["Microsoft 365 Copilot", "A declarative agent (Teams manifest 1.22, declarative agent v1.6, plugin v2.4) whose action is the app's MCP server. People sign in with Microsoft Entra ID single sign-on, so the agents act as each person. The Teams bot can also appear in Copilot Chat as a custom engine agent.", "Copilot"],
          ["Copilot Studio and Agent 365", "The MCP server at /mcp (Streamable HTTP, JSON-RPC 2.0, MCP sessions): a tool in Copilot Studio, a server in Agent 365's tooling gateway, or a server for GitHub Copilot. People sign in with Microsoft Entra ID (OAuth 2.0); systems use a connector key.", "MCP"],
          ["Agent to agent", "An Agent2Agent endpoint at /a2a with its agent card at /.well-known/agent-card.json: every AI agent is a skill other agents can send work to.", "A2A"],
        ]),
        h("The tools"),
        table(
          ["Tool", "What it does", "Key needs"],
          [
            ["hotel_status · network_status", "The operation right now: the hotel (rooms, arrivals, missions, approvals, the building) or, in the QNBN edition, the network (availability, incidents, circuits down or rerouted, 5G sites)", "Read"],
            ["list_agents", "The AI workforce: who is on duty and what each agent may do", "Read"],
            ["ask", "Any question about the business, answered from its systems with the sources (numbers are never guessed)", "Read"],
            ["rooms_available · room_rates · find_booking", "Hotel edition: rooms, rates and bookings, live", "Read"],
            ["check_feasibility · twin_what_if", "QNBN edition: whether a new link can be delivered and at what price; a response rehearsed on the 3D Digital Twin", "Read"],
            ["foresight · mission_status · pending_approvals", "What is likely next, missions, and what waits for a person", "Read"],
            ["list_processes", "The processes designed in the Designer, and what each needs to run", "Read"],
            ["request_work · confirm_plan", "Get anything done: the AI Orchestrator plans it with the agents, people and partners, and nothing runs until the plan is confirmed", "Ask and act"],
            ["run_process", "Run a designed process, for a Dynamics 365 record when it is about one", "Ask and act"],
            ["ask_agent · start_mission · change_room_rate", "Hotel edition: talk to an agent by name, get work started, change a rate (beyond the agent's limit, the approver decides in Teams)", "Ask and act"],
          ],
        ),
        h("Connect Microsoft 365 Copilot, with each person signed in"),
        steps([
          ["Secure the server", "Register an app in Microsoft Entra ID to secure the MCP server, and enter its client ID in **Admin › Copilot & MCP sign-in** (**Entra app (client) ID**). The deployment's `COPILOT_ENTRA_CLIENT_ID` is the starting point; what a Global Administrator saves there wins and applies at once."],
          ["Register single sign-on", "In the Teams developer portal, **Tools** › **Microsoft Entra SSO client ID registration**: the base URL is the server URL shown on the page, with that client ID. It gives a registration ID and an **Application ID URI**."],
          ["Update the app registration", "Add the Application ID URI to the app registration and under **More audiences** in **Admin › Copilot & MCP sign-in**, the redirect URI `https://teams.microsoft.com/api/platform/v1.0/oAuthConsentRedirect`, and the Microsoft Enterprise token store `ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b` as an authorised client application (**Expose an API**)."],
          ["Download and upload", "**Platform** › **Microsoft 365 Copilot** (or **Integration Hub** › **Copilot & MCP**): choose **Each person signs in**, paste the registration ID and press **Download the Copilot agent** (checked against Microsoft's schemas). Upload it in Teams (**Apps** › **Manage your apps**) or for everyone in the Microsoft 365 admin center."],
        ]),
        p("Copilot then signs each person in and sends their Microsoft Entra ID token with every call. The app checks it (signature, issuer, tenant, audience and expiry) and the agents act as that person, with their own role. **Admin › Copilot & MCP sign-in** also lists the organisations whose people may sign in (Microsoft 365 Copilot licensed in a partner's tenant), a scope every token must carry, the client apps allowed to ask for tokens and what people of other organisations may do until Access management gives them a role: nothing, or only see (a read-only role). They never get Global Administrator. **One connector key** is the alternative for a pilot: everyone who uses the agent then acts as the key's owner, so keep that key read-only."),
        h("Connect Copilot Studio, Agent 365 and other agents"),
        ul([
          "**Copilot Studio**: **Tools** › **Add a tool** › **Model Context Protocol** with the server URL, and **OAuth 2.0** with Microsoft Entra ID so each person acts as themselves (add `?client=studio` to the URL to label their requests), or the header `Authorization: Bearer <connector key>` for an agent that acts as a service account.",
          "**Agent 365**: **Platform** › **Microsoft Agent 365** gives the `a365` commands with this app's address and tools: `scripts/agent365-register.ps1` registers each AI agent on its own (its Microsoft Entra agent blueprint, identity and registration) and the MCP server (a name starting with `ext_`) with Microsoft Entra sign-in, so each person acts with their own role; a tenant administrator approves the server. **Agent 365 readiness** shows each agent's permissions, autonomy, tools and checks.",
          "**Agent to agent**: in Copilot Studio, **Add an agent** › **Agent2Agent** with the endpoint; Azure AI Foundry agents read the same agent card.",
        ]),
        h("Try it here"),
        p("**Try it as Copilot calls it** sends the same JSON-RPC request Microsoft 365 Copilot sends (`tools/call`) and shows the answer, as you: real data, real missions, real approvals in Teams. Every call, from Copilot or the console, is listed with who it ran as, how long it took and the mission it started."),
        note("key", "Every call runs as a real person. People signed in with Microsoft Entra ID act as themselves, with their own role. A connector key, meant for systems and automation, acts as the person who created it, with their role as it is now: a person who loses a role takes it from their keys too. Keys are kept only as hashes and can be read-only, each caller is limited to 60 requests a minute, revoking a key takes effect at once, each MCP session is its own conversation with the agents, and every call is audited. Missions record where they were asked, for example *Rate change asked in Microsoft 365 Copilot*.", "Governed by design"),
        go([
          ["integrations", "copilot", "Integration Hub › Copilot & MCP"],
          ["docs", "adm-teams", "Set up Microsoft Teams and Copilot"],
        ]),
      ],
    },
    {
      id: "signals",
      title: "Webhooks & signals",
      open: ["integrations", "webhooks", "Integration Hub › Webhooks & signals"],
      summary: "The systems a business already runs send signals, and the right AI agent starts the work in seconds.",
      blocks: [
        flow([
          ["A business system", "Power Automate, ServiceNow, Field Service, Shifts, OPERA, reviews"],
          ["Mapped or triaged", "The connector reads the system's JSON; anything in words goes to the AI's triage"],
          ["The right AI agent", "Leads the work or hands it to the colleague whose job it is"],
          ["The work", "A mission: work orders, calls, messages, approvals, all audited"],
        ]),
        table(
          ["Connector", "Signal", "Who acts"],
          [
            ["Dynamics 365 Field Service · Azure IoT Hub", "An in-room equipment fault", "Operations agent: work order, duty engineer called, guest informed"],
            ["ServiceNow", "A priority incident affecting a guest", "IT agent: diagnosis and on-call escalation"],
            ["Microsoft Forms · Power Automate", "A guest scores the stay 3 or less", "Guest Concierge: service recovery with the right team"],
            ["Flight status (Amadeus · FlightAware)", "An arriving guest's flight is delayed", "Transport agent: the pickup is rebooked"],
            ["Microsoft Shifts · Workday", "A sick call on today's roster", "People & HR agent: standby staff called until it is covered"],
            ["Oracle OPERA Cloud", "A late check-out request", "Front Office and Operations: priced, planned and answered"],
            ["Reviews (TripAdvisor · Google)", "A negative review by a guest in house", "AI triage: the cause fixed and the guest recovered"],
            ["Any system, in words", "Anything written", "AI triage: the right agent and playbook"],
          ],
        ),
        h("In the QNBN edition"),
        table(
          ["Connector", "Signal", "What happens"],
          [
            ["Network monitoring (Nokia NSP · Ciena · any NMS)", "An alarm on a cable, site or wavelength", "The network alarm is raised and its runbook starts at once"],
            ["ServiceNow (a client's NOC)", "An incident on a client's circuit", "A trouble ticket on the real circuit: a Dynamics 365 case, a Fabric row and a TMF621 event"],
            ["Any system, in words", "Anything written", "The alarm's runbook when it describes one; otherwise the AI Orchestrator's plan, for a person to confirm"],
          ],
        ),
        h("Connect a system"),
        steps([
          ["Create a connector key", "**Integration Hub** › **Copilot & MCP** › **Connector keys**, used by *Power Automate* or *A business system*, allowed to ask and act."],
          ["Point the system at its webhook", "`POST /api/signals/<connector>` with `Authorization: Bearer <connector key>`: a Power Automate or Logic Apps HTTP action, a ServiceNow business rule, an IoT Hub route or any webhook."],
          ["Send its JSON as it is", "The page shows each connector's sample and the whole HTTP request to copy."],
        ]),
        p("**Send a test signal** on any connector shows the path live: the signal, how it was read, the agent that took it and the mission it started, with the seconds it took. The page counts today's signals, the share acted on automatically, the time from signal to work and the staff time saved."),
        h("Events, actions and outbound webhooks"),
        p("Signals come in on this page; the Integration Hub's next pages cover the rest of the traffic. **Events** is everything that happens across the platform, live, with the catalog of event types that designed processes start on. **Actions** is everything the platform can do, for agents, processes, Copilot and people: who may run each one, **Try it**, and every run. **Outbound webhooks** send the platform's events to Power Automate, Logic Apps, ServiceNow or any HTTPS endpoint, signed and retried; creating or changing a subscription is the Global Administrator's."),
        note("tip", "On the hosted app a test signal starts real work, as in a live demo: the duty engineer's phone rings and emails go out. A laptop copy uses AI stand-ins for calls."),
        go([
          ["integrations", "events", "Integration Hub › Events"],
          ["integrations", "actions", "Integration Hub › Actions"],
          ["integrations", "outbound", "Integration Hub › Outbound webhooks"],
          ["docs", "v7-events", "Platform events (V7)"],
        ]),
      ],
    },
    {
      id: "exchange",
      title: "Outlook and Exchange Online",
      open: ["mail", "email", "Messages › Email"],
      summary: "The agents send from, and read, one shared mailbox. The app has no tenant-wide mail permission at all.",
      blocks: [
        flow([
          ["App's managed identity", "No tenant-wide mail permission"],
          ["RBAC for Applications", "Application Mail.Send and Application Mail.ReadWrite"],
          ["Administrative unit", "Contains one mailbox only"],
          ["The organisation's mailbox", "Set in Admin › Communications › Email: send, read and file, every minute"],
        ]),
        h("How access is granted"),
        p(
          "Exchange Online **RBAC for Applications** gives the app's identity the *Application Mail.Send* and *Application Mail.ReadWrite* roles, scoped to an administrative unit that contains only the concierge mailbox. A permission test shows `InScope = True` for the concierge mailbox and `False` for every other mailbox.",
        ),
        steps([
          ["Run the grant once", "An Exchange administrator runs `scripts/m365-mail-grant.ps1`. If the organisation has never been customised, add `-AllowOrganizationCustomization`: Exchange then needs about an hour before the roles can be assigned, and the script retries on its own. Running it again finds the roles and adds no duplicates."],
          ["Wait for Exchange", "Exchange applies application roles within 30 to 120 minutes. The app checks again every 10 minutes (every minute while an email waits) and starts sending from the mailbox by itself."],
          ["Confirm", "`GET /api/mail/quota` shows `exchange.state: \"ready\"`, and `GET /api/inbox` shows the mailbox being read."],
        ]),
        h("What the app does with email"),
        table(
          ["Email that arrives", "What happens"],
          [
            ["A reply to an agent's email", "Matched to its mission by the reference in the subject (`Ref WF-…`), and the mission acts on it"],
            ["A supplier's invoice", "Read by Document Intelligence (invoice model) and checked against its purchase order: approved, same supplier and sender, amount within 2% or QAR 10, not invoiced before"],
            ["A guest's own email", "Answered in the thread by the concierge, with the same tools as on the phone; a Frontier story can start this way"],
            ["Automatic and machine mail", "Ignored"],
            ["Every handled email", "Filed in the **Handled by AI agents** folder"],
          ],
        ),
        h("Sending, limits and the outbox"),
        ul([
          "With a mailbox set (**Admin › Communications** › Email), only the mailbox sends: until Exchange allows the app, emails wait in the outbox, never sent from another address. A copy without a mailbox sends with an ACS Email sender instead.",
          "Each service has a limit a minute and an hour (Exchange Online 30 emails a minute from a mailbox; an ACS Email domain as Azure allows it), set in the same place. Extra emails wait in the outbox (guest emails first) and go out automatically.",
          "In a demo, emails to people with no real address on file go to the inbox for people without an address (**Admin › Communications** › Email) unless a customer is set to **Deliver emails to this address** (Designer › Customers).",
          "An invoice is approved for payment only when the fixed checks pass, never because an email asks for it. Replies go only to a contact's known address, and emails are shown as plain text.",
        ]),
      ],
    },
    {
      id: "dynamics",
      title: "Dynamics 365",
      open: ["guests", "overview", "CRM"],
      summary: "Dynamics 365 is the system of record: guests, bookings, cases, conversations and hand-offs, kept in step in both directions.",
      blocks: [
        flow([
          ["Application user", "Dataverse Web API v9.2, Entra tokens, least-privilege roles"],
          ["Sales", "Guests as contacts, AI conversations, upsells as opportunities"],
          ["Customer Service", "Missions as cases with tasks and notes; the GuestBooking table"],
          ["Hand-offs", "To people, in a Guest Relations queue"],
        ]),
        table(
          ["Direction", "How", "Timing"],
          [
            ["App → Dynamics 365", "Event-driven writes: cases, tasks, notes, phone calls with their recordings linked, guest messages on the timeline", "Seconds after a change"],
            ["Dynamics 365 → app", "Polls for changes staff make in Dynamics 365", "Every 30 seconds"],
            ["Bookings", "Reconciles the GuestBooking table with the reservation ledger", "Every 10 minutes"],
          ],
        ),
        h("Where each record lives"),
        dl([
          ["Contacts (Sales)", "Every guest, with the AI conversations on the timeline. Phone numbers are masked."],
          ["Opportunities (Sales)", "Upsells the AI concierge won and corporate deals, in QAR."],
          ["Cases (Customer Service)", "Every mission is a case with its tasks, notes and recorded calls."],
          ["GuestBooking (custom table)", "Every reservation in the 300-room hotel, the same rows the console's reservation ledger shows."],
          ["Queues", "Hand-offs reach people in a Guest Relations queue, in Contact Center when it is configured."],
          ["Knowledge articles", "The same articles the AI concierge answers from."],
        ]),
        h("Data flow to Fabric"),
        p(
          "**Platform** › **Data flow** shows it live: Customer Service as the system of record, and events streaming to the Eventhouse, joined on case and booking keys. **Link to Microsoft Fabric** can add the CRM tables in OneLake. Steps not yet done appear honestly as recommended next steps.",
        ),
        h("Set it up"),
        p(
          "A Global Administrator connects the organisation's own Dynamics 365 in **Admin › Integrations**, with no code and no redeployment: **1 · Ask your administrator** (the request for the Dynamics 365 administrator, ready to copy or email: a non-production environment and the app's application user), **2 · Connect** (the environment addresses, **Test connection** with the app's identity, **Save**), **3 · Modules**, **4 · Check readiness**, **5 · Prepare** (creates what is missing, never in a production environment) and **6 · Data sources for the Designer**. **Apply now (restarts the app)** puts saved connections to work within about a minute; **Use the deployment's settings** goes back.",
        ),
        table(
          ["Modules", "Where they live", "What the app does"],
          [
            ["Customer Service, Sales, Contact Center", "Dataverse", "Reads and writes: cases, accounts, contacts, opportunities, orders, queues and hand-offs (a production environment is refused)"],
            ["Field Service, Customer Insights (Journeys and Data), Project Operations", "Dataverse (their own environment, or Customer Service's)", "Reads only: work orders and bookings, journeys and segments, customer profiles, projects and time"],
            ["Finance, Supply Chain Management, Commerce, Human Resources", "Finance and operations (one environment and legal entity)", "Reads only: vendors and invoices, purchase orders, products, warehouses and stock, stores, workers and positions"],
            ["Business Central", "Its tenant, environment and company", "Reads only: vendors, purchase orders and invoices, items and locations"],
          ],
        ),
        p(
          "Each module has a switch, a connection test with the app's identity, a readiness check (which tables or entities exist and can be read) and its own request for the administrator. A module that is off says so where it is used: a Designer list built on it, a Find step and a record trigger name it. **Data sources** turns any of them into a list the Designer's processes and the agents read: paste a Dynamics 365 view's link, or pick a table, a finance and operations data entity or a Business Central entity and its columns, preview the rows and save it.",
        ),
        ul([
          "`scripts/d365-setup`: the application user, roles, the GuestBooking table, the queue and the knowledge articles.",
          "`scripts/d365-history`: past cases and bookings, so the CRM has history on day one.",
          "`scripts/d365-dashboard`: the model-driven dashboard in Dynamics 365.",
          "Deployment settings (the starting point, which Admin › Integrations overrides): `D365_SALES_URL`, `D365_SERVICE_URL`, `D365_CONTACT_CENTER_URL` and `D365_HANDOFFS`.",
        ]),
        note("tip", "**Customers 360** adds a Copilot summary grounded only in that guest's records, and every record opens in Dynamics 365 with one click."),
        go([
          ["admin", "integrations", "Admin › Integrations"],
          ["docs", "adm-dynamics", "Set up Dynamics 365"],
        ]),
      ],
    },
    {
      id: "fabric",
      title: "Microsoft Fabric",
      open: ["fabric", "workspace", "Fabric"],
      summary: "Every event streams into a Fabric Eventhouse; history, live rows, the business case and AI-built reports all read from it with KQL.",
      blocks: [
        flow([
          ["App events", "Telemetry, missions, conversations, decisions: IDs and counts only"],
          ["Eventhouse HotelOps", "Kusto streaming ingestion every 10 seconds, keyless; 21 tables"],
          ["Timeline functions", "90 days of generated history plus today's live rows"],
          ["Business case", "Targets measured with KQL on the record"],
          ["AI report builder", "Plain words to read-only KQL, tested and repaired"],
        ]),
        h("What is streamed, and what is not"),
        p(
          "Rows hold IDs, counts and states. **Transcripts, message text and phone numbers never leave the app.** The 21 tables are: Telemetry, PlantState, Detections, MissionEvents, Missions, Conversations, Messages, CheckIns, Assets, DailyKpis, FleetHealth, Decisions, ValueEvents, Bookings, IntegrationEvents, FolioPostings, Procurement, GuestFeedback, Housekeeping, Workforce and AiUsage.",
        ),
        h("History and live rows together"),
        p(
          "Timeline functions such as `HotelKpis()` join 90 days of generated history, shifted to end yesterday, with today's live rows; each row says whether it is history or live. Reports, the business case and the assistant read these functions, so day one already has three months of trends.",
        ),
        h("Reports built by AI"),
        steps([
          ["Describe", "Write the report you want in plain words."],
          ["Plan", "The AI plans the tiles and visuals from the Eventhouse's live schema and the hotel's facts (300 rooms, hotel time, how vacancy, ADR and RevPAR are computed)."],
          ["Write and test KQL", "Each visual gets read-only KQL, run on the Eventhouse before the report is shown; a failing query is repaired up to twice."],
          ["Guard", "`kql-guard.js` allows reads only: control commands, plugins, other databases and query options are refused; at most 2,000 rows and 30 seconds."],
          ["Save", "**Save to My reports** keeps it; **KQL** on any visual shows the query."],
        ]),
        h("Set it up"),
        p("A Global Administrator connects the organisation's own Eventhouse in **Admin › Integrations** › **Microsoft Fabric**, step by step as for Dynamics 365: **Ask your administrator** (the request: a workspace with an Eventhouse and the database roles for the app's identity), **Connect** (the Query URI and the KQL database, **Test connection**, **Save**), **Check readiness** (the tables and functions the app needs, and what is missing), **Prepare** (creates what is missing) and **Data sources for the Designer** (a KQL query becomes a list the processes and agents read), then **Apply now**. The scripts do the same from a workstation:"),
        ul([
          "`scripts/fabric-setup`: the Eventhouse tables, mappings and timeline functions.",
          "`scripts/fabric-backfill`: the 90 days of history.",
          "`scripts/fabric-dashboard`: the Real-Time Dashboard in Fabric.",
          "Deployment settings (the starting point, which Admin › Integrations overrides): `FABRIC_QUERY_URI`, `FABRIC_DATABASE` and the workspace settings.",
        ]),
        go([
          ["admin", "integrations", "Admin › Integrations"],
          ["docs", "adm-fabric", "Set up Microsoft Fabric"],
        ]),
      ],
    },
    {
      id: "ai-services",
      title: "Azure AI services",
      open: ["platform", "estate", "Live architecture"],
      summary: "Realtime voice, reasoning, retrieval and document reading, each through Microsoft Foundry and Azure AI services, keyless.",
      blocks: [
        table(
          ["Service", "Used for"],
          [
            ["Azure AI Voice Live (Microsoft Foundry)", "Phone calls and the lobby avatar: realtime speech in and out with `gpt-realtime-1.5`, semantic turn detection, noise suppression, HD voices (Ava, Emma, Andrew, Brian, Aria, Jenny, Davis) and tools mid-conversation"],
            ["Azure OpenAI", "`gpt-5.6-luna` for chat on WhatsApp, SMS, email and Teams, routing and hand-overs, conversation summaries, the assistant, AI-built reports, drafted processes, agents and industry packs"],
            ["Embeddings", "`text-embedding-3-small` for the knowledge index"],
            ["Azure AI Search", "The knowledge base the agents answer from, filtered to the guest being served"],
            ["Azure AI Document Intelligence", "Passports at check-in (`prebuilt-idDocument`) and suppliers' invoices (invoice model)"],
            ["Transcription", "`gpt-4o-transcribe` for what callers say"],
          ],
        ),
        h("The assistant: Ask"),
        p(
          "**Ask** in the top bar (**Ctrl J**) answers questions in plain words. Azure OpenAI calls seven read-only tools (Azure AI Search, Fabric with KQL checked by the guard, Dynamics 365 Web API reads, the AI operations, the reservation ledger, the Designer and the sensors), up to six rounds and 45 seconds. Every fact carries a numbered source with the query that read it, figures in the answer are checked against the tools' data, and record text that reads like an instruction is passed to the model as quoted data.",
        ),
        note("key", "Grounding is the rule: facts come from AI Search and tools, never from the model's own memory."),
        h("Set it up and govern it"),
        p("A Global Administrator sets the AI services up in the app. **Admin › AI control center** holds the default text model, the embeddings model, Azure AI Search, Document Intelligence and more deployments, each with a check, and governs every AI call: which model each part of the app uses and its limits, usage and cost (with what Azure billed), a monthly budget and its alerts, prices, the Voice Live tuning, a playground, an advisor, and the switch that pauses AI everywhere but the essential parts. The Voice Live endpoint, the real-time voice and transcription models and the multilingual voice are in **Admin › Communications**."),
        go([
          ["admin", "area:ai-control-center", "Admin › AI control center"],
          ["docs", "v8-overview", "The AI control center"],
          ["docs", "adm-workforce", "Set up the AI workforce"],
        ]),
      ],
    },
  ],
};

export const CONSOLE = {
  id: "console",
  title: "The console, page by page",
  intro: "Every page in the order of the rail: what it is for, what you see, how to use it and why it exists.",
  sections: [
    {
      id: "shell",
      title: "Finding your way around",
      summary: "The rail on the left, the top bar and a few shortcuts reach everything; what each person sees follows their roles and the edition running.",
      blocks: [
        table(
          ["Rail group", "Pages"],
          [
            ["Overview", "Hotel today (Network today in the Telecommunications edition) · Services · Showcase · AI Orchestrator · AI command · AI workforce"],
            ["Agentic OS", "Foresight · Decision Room · Human in the loop · Integration Hub · Guardrails"],
            ["Operate", "3D Digital Twin · Live Operations · NOC · Operations center · Scenarios · Live studio"],
            ["Engage", "Messages · Conversations · CRM · Fabric"],
            ["Build", "Network planning · Designer · Platform"],
            ["Reuse & adopt", "Documentation · Deployment"],
            ["System (at the foot of the rail)", "Access management · Admin · About"],
          ],
        ),
        p("Some pages belong to an edition. **Services**, the **NOC** and **Network planning** are the Telecommunications edition's. **Live Operations** is QNBN's network on Azure Maps, and each other industry edition's own live map; the hotel has none. The **3D Digital Twin** shows in the hotel, in QNBN's edition and in the editions with a twin of their own. The **Showcase** shows only while the demo tools are on (**Admin › Platform**)."),
        h("The top bar"),
        p(
          "On every page: the page's group and title with a line on what it shows; the live status (the hotel's occupancy and rooms free tonight, QNBN's network availability over 30 days and the faults open, or another edition's own figures), live calls, missions running and the autopilot, each opening its page; then **Ask** (Ctrl J), **Search or jump to…** (Ctrl K), the **health dot**, the bell with the missions that need a person, the light or dark look (for you, in this browser), the **Admin** gear for those who may open Admin, and your account. The health dot is green when every service works and shows the number of open incidents; a Global Administrator opens **Admin › Monitoring & alerts** from it. There is no industry picker: industry changes are off for a deployment until a Global Administrator turns them on in **Admin › Industry**. On a smaller screen the bar keeps what matters most: words give way to icons, one step at a time.",
        ),
        h("Your account"),
        p(
          "The account menu shows your name, job title and photo from Microsoft Entra ID, the organisation and the account you signed in with. It has **View as…** for people who manage access (a preview of a colleague's roles, recorded in the audit log), **Access management** and **Admin settings** for those who may open them, and **Sign out**, which comes back to the console's sign-in page.",
        ),
        h("Signing in"),
        p(
          "The console's address opens its own sign-in page: the organisation's logo and colours over light running along bundles of fibre, the product's name, **Sign in with Microsoft** (Microsoft Entra ID) and six tiles on what the platform does, in the edition's words. With sign-in required, nothing else is reached without signing in: not the console's pages, its data or its live updates. After **Sign out** the page says *You've signed out*; when a session ends while someone is working it says *Your session ended*, and signing in again returns to the page they were on.",
        ),
        h("Who sees what"),
        p(
          "Each page needs a permission (for example *Dashboards and operations* or *CRM (Dynamics 365)*), so a person sees only the pages their roles allow. **About**, **Documentation** and **Deployment** are open to everyone. A Global Administrator can hide the pages and tabs the organisation doesn't use, for everyone (**Admin › Pages & tabs**: the rail, search and links leave them out; Access management, Admin and About always stay), and a custom role can list the pages and tabs its people see (**Access management** › **Roles**). If the page someone is on stops being theirs, the console moves to the first page they may open.",
        ),
        p(
          "Hiding is about what people are shown; what they may read or change stays with their permissions. With sign-in enforced, buttons a person may not use are disabled, and the server refuses the request anyway, reads included. Someone signed in with no role yet sees *You don't have access yet* and gets no data; **Check again** opens the console once an administrator gives them a role, and it also opens by itself.",
        ),
        go([
          ["docs", "adm-signin", "Sign-in and the first administrator"],
          ["admin", "area:pages-tabs", "Admin › Pages & tabs"],
        ]),
        h("Shortcuts and links"),
        ul([
          "**Ctrl K**: search pages, guests, missions and conversations.",
          "**Ctrl J**: ask the assistant.",
          "Links open a page directly: `?view=fabric&section=builder`, `?mission=WF-…`, `?guest=…`, and `?view=docs&section=tut-teams` for a part of this manual.",
          "When a call starts, a free console follows it to the **Live studio**.",
        ]),
      ],
    },
    {
      id: "page-hotel-today",
      title: "Hotel today",
      open: ["dashboard", "overview", "Hotel today"],
      summary: "The boardroom page and the duty manager's board: the whole enterprise on one screen.",
      blocks: [
        table(
          ["Page", "What it shows"],
          [
            ["Executive overview", "The day in numbers (occupancy, guests in house, arrivals and departures, ADR, RevPAR, room revenue and **AI value today**); a live tile per Microsoft service; occupancy and ADR for 30 nights; the last 30 days read from Fabric with KQL; guest mix; AI tokens by hour; VIP arrivals; missions by agent; autonomous signals; the latest Dynamics 365 writes; the business case; and Ask"],
            ["Front office board", "Arrivals and departures with live status, the agent roster, rooms tonight by type, the next 7 nights, the waitlist, **Rates tonight** with changes waiting for approval, and the **hotel clock and AI watch**"],
            ["Telecommunications edition", "**Network today** opens on an executive overview of QNBN in business terms: availability, fibre services, faults by priority, repair time (R6) and supply time (R5) against the CRA's targets, monthly revenue, orders in flight and AI value, each with the agents who delivered it; **The AI workforce today** (who is on shift, what they delivered, and the people, partners and clients they worked with); 30 days of faults and availability and 24 hours of fibre health; why fibre failed and the largest clients; revenue; orders by stage; the fault queue and each service line's missions. The queries, AI usage and Dynamics 365 sync behind it are on Platform › Microsoft Cloud. Beside it are the **CEO**, **CTO** and **Planning & growth** tabs (restricted to people whose role includes that dashboard's permission; **Admin › Dashboards** renames them and decides which are restricted) and the **Network operations board**"],
          ],
        ),
        h("How to use it"),
        ul([
          "Click any Microsoft Cloud tile to open its page; press **KQL** on the Fabric chart to see the query.",
          "On the board, **Next AI triggers** lists timed signals: press **Jump** to move the hotel clock to one and watch the agents act (Reem calls a late arrival two hours after the expected time; Yousef flags a room still occupied 30 minutes after check-out).",
          "**+15 min**, **+1 h**, **Back to 12:10** and **Use live time** control the demo clock; **AI watch on/off** pauses the timed triggers.",
          "**Admin** › **Home page** chooses which sections each page shows and in what order.",
        ]),
        note("info", "Why it exists: executives see AI value beside the hotel's own KPIs, and every number can be traced to the reservation ledger, the app's telemetry, Dynamics 365 or a KQL query in Fabric."),
        go([
          ["dashboard", "overview", "Open the Executive overview"],
          ["admin", "dashboards", "Admin › Dashboards"],
          ["docs", "v5-leaders", "A view for each leader"],
        ]),
      ],
    },
    {
      id: "page-services",
      title: "Services",
      open: ["services", null, "Services"],
      summary: "Telecommunications edition: QNBN's seven service lines, each delivered end to end by the AI workforce with QNBN's people, partners and clients.",
      blocks: [
        p("**Services** (Overview) opens on the day: missions today, what waits for a person, the value delivered today, people's hours returned, days saved, and who delivers QNBN's services. Below it, a card for each service line: its promise, live figures, the value stream from request to service with who acts at each stage, what happened on the line today and the clients it serves."),
        ul([
          "**See it end to end** opens a line stage by stage: who does what, where a person decides, where partners and the client come in, and what the agents take off people's hands.",
          "**Run it now** hands the line's story to the AI workforce as a real mission and follows it live, with the same agents, runbooks, approvals and guardrails as everywhere else.",
        ]),
        go([
          ["services", null, "Open Services"],
          ["docs", "v6-services", "Services (V6)"],
        ]),
      ],
    },
    {
      id: "page-showcase",
      title: "Showcase",
      open: ["showcase", null, "Showcase"],
      summary: "The demo booth, shown only while the demo tools are on: pick a story by who starts it, run it live in one click, and watch agents and people deliver it.",
      blocks: [
        p("**Showcase** (Overview) is a demo tool: it shows only while the demo tools are on (**Admin › Platform**), to people who may start missions. Pick a story by who starts it (**Customers & partners**, **Employees**, **Network & field**, called **Operations & field** outside QNBN's edition, or **Integrations**) and by how many take part (**One-to-one** or **Many parties**). One click runs it end to end on the real systems, and the panel follows it: what was sent, the plan, the missions and their calls, who the work waits for, and the outcome."),
        note("info", "**Reset for the next visitor** puts the network, the spare parts and the booth's open work back as they were. It needs *Reset the demo tools*, and the server refuses it, like every demo tool, while the demo tools are off. A customer's own deployment turns them off: no Showcase, booth QR code or visitor form."),
        go([
          ["showcase", null, "Open the Showcase"],
          ["admin", "platform", "Admin › Platform"],
          ["docs", "v5-demo", "A demo for QNBN's leadership"],
        ]),
      ],
    },
    {
      id: "page-orchestrator",
      title: "AI Orchestrator",
      open: ["orchestrator", null, "AI Orchestrator"],
      summary: "Your AI chief of staff: ask anything, then get it done with agents, people and partners, within your own permissions.",
      blocks: [
        p("**AI Orchestrator** (Overview) opens on a **Live situation brief** of the business, the command hub with everyone it works through, what **Needs your attention** and ready jobs to start from (**Give it a job**); your conversations are listed beside it (on a narrower screen, the bar above the chat opens **Conversations** and the **Context** as panels). Ask a question and it answers from the live systems with its sources. Give it a job and it gathers what it needs, proposes a plan with a verdict for you on every step (**Allowed**, **Needs a person** or **Blocked for you**), runs it when you confirm, follows the work live and closes the loop. Type **@** to bring in an agent, a person, a customer, a partner, an entity or a process."),
        h("Acting as you"),
        p("Beside the conversation, the **Acting as you** card says whom the plans run as: the signed-in person's Microsoft Entra photo, name, job title and account; their roles in plain words (through which group, until when); and what plans may do on their behalf, each yes or no: start work, place calls, send messages, approve (up to their limit), create agents and save processes. Plans never go beyond these, each agent's own permissions or the guardrails. Under **View as** the card reads **Acting as**, marked *Preview*: the plans confirmed then run with the colleague's roles, and the audit log says it was a preview."),
        go([
          ["orchestrator", null, "Open the AI Orchestrator"],
          ["docs", "orchestrator", "The AI Orchestrator (V2)"],
          ["docs", "v4-command", "The command hub (V4)"],
        ]),
      ],
    },
    {
      id: "page-ai-command",
      title: "AI command",
      open: ["command", null, "AI command"],
      summary: "Mission control for the agents: each agent's work, value and cost, and every operation as it happens.",
      blocks: [
        dl([
          ["Agents at work", "One card per agent: its job, what it is doing now (on a call, working on a step, waiting or available), today's operations and value, and its latest operations with their details."],
          ["Constellation", "The seven agents as the seven stars of Al Thuraya, the hotel's systems around them, and a pulse for every step an agent takes in a system."],
          ["Autopilot and signals", "About 50 hotel signals a day (no-show risks, overdue check-outs, landed flights, room issues, Wi-Fi reports, sick calls, IoT predictions, waitlist matches): who took each one, its status and the value created. The switch pauses the AI watch."],
          ["AI workforce today", "Missions completed, conversations, staff time returned, system updates, call minutes and the AI running cost, with the yearly value and **How calculated**."],
          ["Live operations", "Every operation as it happens: who did what, to whom and with what result. Click one for the full record: the email as sent, the message, the call with its summary and transcript, or the records a step changed."],
        ]),
        note("tip", "Practice runs are always labelled, so a rehearsal is never mistaken for live work. **Watch live** follows a background mission's practice call in the Live studio."),
      ],
    },
    {
      id: "page-workforce",
      title: "AI workforce",
      open: ["workforce", "model", "AI workforce"],
      summary: "Agents and people together: the operating model in one picture, and each agent's whole file in Agent 360.",
      blocks: [
        h("Operating model"),
        p(
          "Today's work from left to right: **signals and requests** come in, **agents act**, **people decide**, **systems of record** keep it (Dynamics 365 and Fabric), and the **value** it created. Then real examples (an agent asking a person to approve a purchase order, and how fast it was approved), **who does what** in every process as a RACI table, and the roster of agents with the people each works with.",
        ),
        h("Agent 360"),
        table(
          ["Tab", "What it holds"],
          [
            ["Profile", "Identity, voice, languages, instructions, skills, channels and every tool with the permission that governs it"],
            ["Jobs", "The jobs the agent can be given, and **Assign a job**"],
            ["Workflows", "The built-in missions it leads and the designed workflows it can take over, step by step"],
            ["Permissions & autonomy", "The same settings as Access management › AI agents: elevate or restrict with a reason"],
            ["Memory", "What it remembers about guests and contacts, with a preview of what it will recall next time; pin, edit or forget"],
            ["Human partners", "The people it works with and their part (accountable, consulted, informed), who approves its work and who helps"],
            ["Job rules", "Who may assign it work, from which sources and during which hours, enforced by the server"],
            ["Performance", "Today and the last 30 days: missions, actions, calls, messages, approvals asked and hand-offs, with history from Fabric"],
          ],
        ),
        note("tip", "**Assign a job** starts a live mission: pick a mission or designed workflow, who it is about, a priority, a due time and a note. The checks show what the server will verify before it starts."),
        h("Agent Knowledge"),
        p("The lessons the agents learned from their missions, proposed by the AI and approved by people, and the knowledge sources they answer from (added and refreshed in **Admin › Knowledge sources**). See **Learning** in What's new in V3."),
        go([
          ["workforce", "learning", "Agent Knowledge"],
          ["docs", "v3-learning", "Learning (V3)"],
        ]),
      ],
    },
    {
      id: "page-foresight",
      title: "Foresight",
      open: ["foresight", "predictions", "Foresight"],
      summary: "Ahead of the signal: what is likely to happen and the next best action, the goals the agents defend on their own, forecasts, anomalies and client health.",
      blocks: [
        table(
          ["Tab", "What it shows"],
          [
            ["Predictions", "What is likely to happen, why, the money at stake and the next best action; acting on one starts its runbook or mission (*Start missions and scenarios*)"],
            ["Goals", "Business targets the agents measure every minute and defend on their own; setting, changing or removing a goal is the Global Administrator's"],
            ["Forecasts", "The weeks ahead, with their confidence and backtests"],
            ["Anomalies", "What was unusual, explained by the day's incidents"],
            ["Client health", "Each client's health and risk at renewal"],
            ["Scorecard", "How well the models did against what really happened"],
          ],
        ),
        p("The **Foresight autopilot** lets the agents act on the likeliest risks on their own, within each agent's permissions and the guardrails (supervised agents hold for a person). Switching it on is the Global Administrator's."),
        go([
          ["foresight", "predictions", "Open Foresight"],
          ["docs", "v4-foresight", "Foresight (V4)"],
          ["docs", "v3-goals", "Goals (V3)"],
        ]),
      ],
    },
    {
      id: "page-decisions",
      title: "Decision Room",
      open: ["decisions", null, "Decision Room"],
      summary: "For a decision bigger than one agent's job: the agents bring the evidence and the costed options and argue them; a person with the authority decides.",
      blocks: [
        steps([
          ["Convene", "Write the question under **What has to be decided?** and press **Convene the panel**, or pick one of the examples. In the Telecommunications edition a major fibre cut convenes the panel by itself."],
          ["Deliberate", "The agents gather the **Evidence** from the live systems, cost the **Options** and argue them in **The panel debates**, each from its own lens; **How the decision was made** keeps the timeline, and the panel recommends an option with its confidence."],
          ["Decide", "Under **Decide**, a person with the authority picks an option (against the recommendation if they choose), adds a note for the team and presses **Decide: option …**. The AI Orchestrator then plans it with them (**Open the plan**)."],
        ]),
        p("Convening needs *Start missions and scenarios*; deciding needs *Approve and reject*, within the person's approval limit."),
        go([
          ["decisions", null, "Open the Decision Room"],
          ["docs", "v3-decisions", "The Decision Room (V3)"],
        ]),
      ],
    },
    {
      id: "page-humanloop",
      title: "Human in the loop",
      open: ["humanloop", "queue", "Human in the loop"],
      summary: "Whatever waits for a person reaches a named person on Teams, by email, SMS, WhatsApp or a phone call, and climbs a ladder (a reminder, the backup, the manager) until someone takes it.",
      blocks: [
        table(
          ["What waits", "When it comes here"],
          [
            ["Emails that need a person", "An email the agents could not take on by themselves: the sender is not on file, the AI Orchestrator answered without a plan, or its plan needs a person to fix it"],
            ["Approvals waiting for a decision", "An AI agent's request, a plan from an email or a purchase waiting for its approver: the first responder is the designated approver (Access management › Approvers)"],
            ["Missions that need a person", "A mission that stopped and waits for someone to retry, fix or cancel it"],
          ],
        ),
        table(
          ["Tab", "What it does"],
          [
            ["Waiting for people", "Each item with who was alerted, how, whether it reached them and what comes next. **I'll take it** stops the ladder; **Let … handle it** (an email, named after its agent) has the agent and the AI Orchestrator plan it and run it as you, within your role; **Resolved** closes it; **Escalate now** runs the next step at once"],
            ["Escalation rules", "One rule for each kind of item that waits, set out as below"],
            ["Channels", "**Escalations** on or off for everyone, each channel on or off with whether it can reach people now, and **Send me a test alert**"],
          ],
        ),
        h("Escalation rules"),
        p("**How the escalation rules work** explains a rule and its three roles once: the **First responder** (alerted first, usually whoever is on duty; for approvals it can be the designated approver from Access management › Approvers), the **Backup** and the **Manager** (the last step). Each rule then opens with one plain sentence of what will happen, which follows your edits, and a switch that turns the rule on or off."),
        steps([
          ["Who takes part", "A card for each person, found in Microsoft Entra ID: their photo, job title and account, the steps they are in and how the alerts can reach them. **Choose someone else** searches by name, account, job title or department (the app's directory, then Microsoft Graph for anyone who joined since its last sync). What is missing is flagged on the card, with **Add a mobile number** for the phone; **Use the same people as** copies another rule's people."],
          ["How and when", "The steps as a timeline: after how many minutes, if nobody has taken it, whom to alert and on which channels; move or remove a step, or **Add a step**. **Still nobody?** repeats the last step every so many minutes (12 times at most); **Once someone takes it**, the ladder stops and whoever took it is reminded by Teams and email after so many minutes."],
          ["Save", "Warnings sit on the step they concern, and **Save** stays off, saying why, while the rule can't be saved. **Discard changes** goes back to what is saved, and **Back to the defaults** to the edition's."],
        ]),
        p("The default ladder: the first responder on Teams and by email at once; 10 minutes later a text and a phone call; 10 minutes after that the backup (Teams, email and a call); 15 minutes later the manager (Teams, email and a call); then the last step every 30 minutes until someone takes it, and whoever takes it is reminded after an hour."),
        dl([
          ["Microsoft Teams", "A card with **Take it**, **Let the agents handle it** and **Resolved** (an approval sends its approval card). A button pressed on one copy updates every copy"],
          ["Email", "From the organisation's mailbox with the reference in the subject: a reply takes the item"],
          ["SMS and WhatsApp", "A short text with the link (WhatsApp delivers inside its 24-hour window only)"],
          ["Phone call", "An AI agent rings the person's own phone, says what waits and asks whether they can take it; the answer comes back to the item. The number is the one on the person's own contact (their name and work address in Designer › Contacts), never another contact's that shares their mailbox; **Add a mobile number** on the person's card creates or updates it"],
        ]),
        p("The AI command center shows the same queue in **Waiting for a person**, and an email that waits shows **Who has it** with the same buttons. A customer's email is a request for the desk, not a signal: Autopilot signals are the network's own predictions, which the agents act on without a person."),
        note("info", "Only Global Administrators change the rules and channels. Anyone who sees operations can take an item or mark it resolved; handing it to the agents or escalating it needs **Start missions and scenarios**. People are paged only while **Admin › Organisation › Page people when something waits for them** is on, and an item that already waited more than two hours when the ladder first saw it is not escalated until someone presses **Escalate now**.", "Who can do what"),
        go([
          ["humanloop", "rules", "Escalation rules"],
          ["docs", "adm-hitl", "Set up Human in the loop"],
        ]),
      ],
    },
    {
      id: "page-integrations",
      title: "Integration Hub",
      open: ["integrations", "overview", "Integration Hub"],
      summary: "How Copilot, partners' AI agents and business systems work with the workforce: doors on open standards, who is connected through each, what came through and what it got done, and the platform's events and actions.",
      blocks: [
        table(
          ["Page", "What it is for"],
          [
            ["Overview", "The doors into the workforce, who uses them and what came through"],
            ["Copilot & MCP", "Microsoft 365 Copilot, Copilot Studio and Agent 365: the tools, connector keys and a console to try them"],
            ["Partner agents (A2A)", "Other organisations' AI agents, both ways, every message governed"],
            ["TM Forum Open APIs", "Telecommunications edition: operators' OSS/BSS systems order, qualify, report faults and receive events"],
            ["Webhooks & signals", "Any business system's event becomes the right agent's work"],
            ["Events", "Everything that happens across the platform, live: the events processes start on and webhooks send"],
            ["Actions", "Everything the platform can do, for agents, processes, Copilot and people: who may run each one, **Try it**, and every run"],
            ["Outbound webhooks", "The platform's events sent to Power Automate, Logic Apps, ServiceNow or any HTTPS endpoint, signed and retried (Global Administrators set them up)"],
          ],
        ),
        table(
          ["Door", "Who comes in", "What they can do"],
          [
            ["Copilot & MCP", "Microsoft 365 Copilot, Copilot Studio, Agent 365, GitHub Copilot, Azure AI Foundry or any MCP client", "Read the operation and ask questions answered from the systems; have work planned by the AI Orchestrator and confirm it; run the Designer's processes"],
            ["Partner agents (A2A)", "Other organisations' AI agents (an operator's NOC, a contractor, an authority) and Copilot Studio or Foundry agents", "Write to the service desk in plain words: report a fault, ask about tickets and orders, ask for work. The workforce's agents ask partners' agents too, with personal details removed first"],
            ["TM Forum Open APIs", "Operators' OSS/BSS (QNBN edition)", "Qualify, order, report faults, read the service and resource inventory, raise alarms, and receive HMAC-signed events"],
            ["Webhooks & signals", "Any system that can call a webhook: an NMS, ServiceNow, Power Automate, IoT Hub", "Send what happened; the connector maps it (or the AI reads the words) and the right agent starts the work"],
          ],
        ),
        table(
          ["Overview", "What it shows"],
          [
            ["Who comes in, through which door", "Each door's parties (connector keys, people signed in from a Copilot, partner agents, event listeners, systems), the workforce and the systems of record the work lands in; a line carries dots while traffic flows"],
            ["The doors", "The standard and version, the endpoint, the sign-in, what callers can do (tools that act are marked) and today's figures"],
            ["Through the doors", "Every call, message, signal and event, in and out, newest first, with the mission, ticket or plan it produced; tests can be hidden"],
            ["The same controls on every door", "Acting as a person, permissions, approvals in Teams, guardrails, signed events, the rate limit and the audit trail, each with today's count"],
            ["Underneath", "The Microsoft Cloud services, live from the app's telemetry, with a link to Platform › Live architecture"],
          ],
        ),
        p("**Partner agents (A2A)** starts with **A partner's agent writes to the workforce**: the message goes to the workforce's own A2A endpoint exactly as a partner's agent sends it, and the reply, the actions the desk took and the mission come back. Below it is the Agent Mesh: the partners' agents the workforce asks, each conversation showing what was removed before it left."),
        note("info", "The partner agents in the demo are hosted by the app itself, each with its own agent card, and are reached over HTTP like any external agent. A real partner's agent is added by its agent card's URL and is labelled external.", "Demo partner agents"),
        go([
          ["integrations", "overview", "Integration Hub"],
          ["docs", "v4-integrations", "The Integration Hub (V4)"],
          ["docs", "v7-actions", "Platform actions (V7)"],
          ["docs", "v7-events", "Platform events (V7)"],
        ]),
      ],
    },
    {
      id: "page-guardrails",
      title: "Guardrails",
      open: ["guardrails", null, "Guardrails"],
      summary: "The rules every agent obeys, in plain words (ask a person, deny, redact): what each one would impact, one switch that pauses every agent, and a ledger of every time a rule stepped in.",
      blocks: [
        table(
          ["Part", "What it does"],
          [
            ["Autonomy is on", "**Pause every agent** (with a reason, if you like) makes every agent action wait for a person until **Resume autonomy**"],
            ["Guardrails", "Each rule of the edition with what it covers (its actions and agents), switched on or off, or deleted, and what it impacts: the agents, operations, Designer processes and running missions it touches, and how often it would have stepped in over the last 7 days"],
            ["Write a guardrail in plain words", "**Draft with AI** turns a sentence into a rule: its scope, anything it can't enforce, and what it would impact, before you **Save and enforce** it or **Discard** it"],
            ["Try a request", "Pick an agent, an action and an amount and press **Test it**: the agent's own permission, the final verdict and a link to the guardrail that decided"],
            ["The ledger", "Every time a guardrail applied, with the mission or the plan it touched"],
          ],
        ),
        p("Whatever a guardrail blocks, screens or sends to a person names it, with a link that opens it here: the answer the app gives, the mission step and its status, the plan, the approval card and the ledger."),
        note("info", "Writing, changing and deleting guardrails, and pausing every agent, are the Global Administrator's; anyone who sees operations can test a request and read what each rule impacts.", "Who can do what"),
        go([
          ["guardrails", null, "Open Guardrails"],
          ["docs", "v3-guardrails", "Guardrails and the autonomy switch (V3)"],
          ["docs", "adm-hitl", "Set up Human in the loop and guardrails"],
        ]),
      ],
    },
    {
      id: "page-live-hotel",
      title: "3D Digital Twin",
      open: ["twin", null, "3D Digital Twin"],
      summary: "A 3D digital twin that makes the invisible AI work visible: rooms, agents, missions and guests en route, all clickable.",
      blocks: [
        table(
          ["Lens", "What it shows"],
          [
            ["Operations", "300 rooms on 25 floors coloured by live state, the agents at their posts (Ready, Working, On a call), hand-offs as arcs, guests driving in from Hamad International, and the communications mast pulsing with calls and messages"],
            ["IoT & AI", "1,620 simulated sensors on 17 plant systems, reporting every 5 seconds. Each AI prediction shows its confidence, a Fabric trend and the money at stake; acting on one starts a predictive maintenance mission"],
            ["Energy", "24 simulated sub-meters at an illustrative tariff: the hotel's load, solar share, CO₂ and cooling cards comparing set-back of empty rooms with full cooling"],
          ],
        ),
        ul([
          "Click the tower's crown, a window, an agent or a car for its live status, and a list row to fly to it.",
          "**Analyse the hotel now** asks the AI facility analyst for the briefing a chief engineer would give the general manager.",
          "The asset registry is in Azure SQL; the readings are simulated and deterministic, so every rehearsal tells the same story; everything streams to Fabric.",
        ]),
        p("This is the hotel's twin. In the Telecommunications edition the page is the West Bay core exchange and its district, live and 72 hours ahead; the oil and gas, healthcare and banking editions have twins of their own, and **Admin › Displays** decides what each twin shows everyone."),
        go([
          ["twin", null, "Open the 3D Digital Twin"],
          ["docs", "v4-twin", "QNBN's 3D Digital Twin (V4)"],
        ]),
      ],
    },
    {
      id: "page-network",
      title: "Live Operations",
      open: ["network", null, "Live Operations"],
      summary: "QNBN's national fibre and 5G network across Qatar, live in 3D on Azure Maps, with the faults, their impact and the agents' response; in the other industry editions, the edition's own live map.",
      blocks: [
        p("**Live Operations** (Operate) shows the Telecommunications edition's network on Azure Maps: cables, places, 5G sites, splice closures and permits, the key figures, the **Incidents** with their missions, and **Impact now** (circuits down or on a diverse route, credits at risk, 5G sites off air, homes without fibre, the clients affected). Select anything for its live state and sensors, the AI's analysis (**Analyse**) and **Ask the AI Orchestrator to act on this**. **Fly to**, the map style (or **Schematic**, which needs no Azure Maps) and **Layers** sit at the foot of the map."),
        ul([
          "**Simulate a fault** and the fault buttons on what is selected are demo tools: while the demo tools are off the server refuses them, whatever Admin › Displays offers. **Back to normal** ends a simulated fault, and **Restore** marks a repair done.",
          "**Admin › Displays** decides what everyone sees: the layers and which start on, the map styles and views, the key figures, panels and buttons, the faults offered and where the camera starts.",
          "In the other industry editions the page is the edition's own live map: its sites, routes and what moves along them. The hotel has no Live Operations page.",
        ]),
        go([
          ["network", null, "Open Live Operations"],
          ["docs", "network-twin", "QNBN Live Operations (V2)"],
          ["docs", "v4-maps", "Azure Maps: weather and routes (V4)"],
        ]),
      ],
    },
    {
      id: "page-noc",
      title: "NOC",
      open: ["noc", "workforce", "NOC"],
      summary: "Telecommunications edition: the network operations centre's page, from the first alarm to the outage report.",
      blocks: [
        table(
          ["Tab", "What it shows"],
          [
            ["AI workforce", "The agents on shift, live: each agent's work, approvals on its cards, and the hand-offs between agents, people and partners"],
            ["Incidents & war room", "Major incidents, live: the fibre-cut runbook stage by stage, the impact by priority, splicing, crews, permits and the service credits"],
            ["Alarm console", "Every alarm the systems send, folded into root causes"],
            ["Fibre monitoring", "OTDR traces against their baseline, and a break located to the nearest manhole"],
            ["Change calendar", "Works, freezes and the conflicts between them, with a conflict-free window proposed"],
            ["Shift handover", "Written by the AI at 07:00 and 19:00 Doha and sent to the incoming duty manager"],
            ["Security", "Cyber, physical and plant: sign-in anomalies, operational technology alerts, central office access, power and cooling"],
          ],
        ),
        p("**Video wall** opens a full-screen mission-control wall for the NOC's screens. With the demo tools on, **Demo guide** gives a path for each person in the room."),
        go([
          ["noc", "workforce", "Open the NOC"],
          ["docs", "v5-noc", "The NOC (V5)"],
          ["docs", "v6-hand", "The actions on each page (V6)"],
        ]),
      ],
    },
    {
      id: "page-operations",
      title: "Operations center",
      open: ["operations", "agents", "Operations center"],
      summary: "What each agent did and the value it created, and every mission from trigger to completion.",
      blocks: [
        h("Agent operations"),
        p(
          "Every step each agent took, with the value created in QAR. Filter by agent, period (today, 3, 7 or 30 days), mission type, status and trigger (signal, conversation, operator, email, CRM); the filters run on the server. The 30-day history comes from Fabric, plus today's live work.",
        ),
        h("Mission ledger"),
        table(
          ["Part", "What it shows"],
          [
            ["Missions", "Each with its status: Starts after the conversation, Working, Call ready, Awaiting approval, Needs attention, Completed, Rejected or Cancelled"],
            ["Relay", "Step by step, who does what (an agent, the booking system or a person): Done, Working, Waiting, Stopped, Skipped, Preview or Next"],
            ["Calls", "Every call the mission needs, with its status and a button to place it now"],
            ["Documents", "The mission's business document (purchase order and approval, work order, incident, shift and roster, arrival case, room offer, check-out plan or scenario report) with its emails and WhatsApp messages"],
            ["Decisions", "Approve or reject, retry, or cancel (calls not yet placed are dropped; anything already sent stays sent)"],
          ],
        ),
        p("**New mission** starts one by hand: Room fault, Wi-Fi, Guest request, Shift gap or Designed. **When an agent calls** chooses whether AI stand-ins answer or real phones ring."),
        note("key", "The ledger answers the hardest question in the room: what exactly did the AI do?"),
      ],
    },
    {
      id: "page-scenarios",
      title: "Scenarios",
      open: ["scenarios", null, "Scenarios"],
      summary: "The story library: everyday situations ready to play, rehearsed by AI or live.",
      blocks: [
        ul([
          "More than 40 situations across the hotel (Frontier, front office, housekeeping, engineering, Wi-Fi, transport, dining, VIP guests, revenue, billing, service recovery and staffing), plus the scenarios you design.",
          "In QNBN's edition the library is QNBN's own. It opens on **Showcase · agents and people**, built from QNBN's live records: a client's message to the service desk (**Run it**: the client's text is simulated, everything after it is live) or an employee's request to the AI Orchestrator (**Open in the AI Orchestrator**: send it, review the plan and confirm it). The edition's processes follow by group, then the scenarios you design.",
          "Filter by area, by how it starts (**Guest calls in**, **Layla calls out**, **Lobby avatar**, **Back office**), by the agents involved or by tag.",
          "**AI rehearsal**: an AI voice plays the guest with the scenario's goal, details and mood, AI stand-ins answer the agents' calls, and nothing rings. Layla is the real agent with her real tools, so her hand-offs start real missions.",
          "**Live**: you play the guest on your phone or at the avatar, and the agents ring real phones. Live mode works only on the hosted app.",
          "Hand-offs run by themselves: after each conversation the app places the next agent's call after a short countdown.",
          "Each scenario is cast with a demo guest whose booking fits the story; when the story has moved on, the card says why it cannot run and the story comes back with the next demo day.",
        ]),
        p("The **Frontier** stories open the library. **Start it live** on a Frontier card shows how to start it from your own phone or mailbox on every channel: the number to call, the WhatsApp and SMS numbers (with the keyword for a shared number) and the email address with a ready subject and text."),
      ],
    },
    {
      id: "page-studio",
      title: "Live studio",
      open: ["studio", null, "Live studio"],
      summary: "The stage for live conversations: the walk-up avatar and AI phone calls, with every word and every action shown live.",
      blocks: [
        dl([
          ["Walk-up avatar concierge", "The hotel's Layla as a photoreal talking avatar in the lobby: hold to talk, in English or Arabic; visitors are identified by name, booking reference or a simulated key card tap."],
          ["Walk-up avatar assistant (Telecommunications)", "QNBN has no walk-in customers, so its avatar is the staff's assistant: it greets whoever is signed in by name, answers about the network, incidents, orders and clients from the live records and Dynamics 365 (it only reads), and turns what they ask it to do into a plan in the AI Orchestrator for them to check and confirm. **Admin › Live studio** can make it the service desk for clients' representatives instead. The other industry editions keep a front desk for visitors."],
          ["Passport self check-in", "The hotel's alone. The guest shows the passport's photo page to the camera; Document Intelligence reads it and the app checks the name against the booking, the arrival date, the expiry against the stay and the guest's age. The image is never stored."],
          ["Face ID check-in", "For the one booking with a face on file (the presenter's), **Check in with my face** opens a full-screen scanner that compares the camera with the photos on file on the device itself."],
          ["AI phone calls", "Pick a guest and a purpose (pre-arrival confirmation, check-in follow-up, check-out assistance or post-stay feedback): the guest's real phone rings from the hotel's number."],
          ["During the call", "The live transcript, every agent action in plain words (**Records updated**, **Multi-agent hand-off**), the booking flashing when the AI updates it, and the mission step being worked on."],
          ["After the call", "A saved card with the summary, and the mission's next call placed after a countdown when **Auto hand-off** is on."],
        ]),
        p("**Admin › Live studio** sets each edition's avatar: its badge, welcome line and the things to ask shown on the screen, its appearance (character, style and background), and for the hotel whether **Guest recognition by key card** and **Passport self check-in** are offered (switching self check-in off turns Face ID check-in off with it). For QNBN it sets who the avatar talks with and whether it hands work to the AI Orchestrator."),
        note("tip", "Callers can interrupt an agent at any time, but a quick *yeah* or *mm* does not cut it off."),
        go([["admin", "area:live-studio", "Admin › Live studio"]]),
      ],
    },
    {
      id: "page-messages",
      title: "Messages",
      open: ["mail", "email", "Messages"],
      summary: "Every message the agents send and answer: email, two-way WhatsApp and SMS.",
      blocks: [
        table(
          ["Tab", "What it shows"],
          [
            ["Email", "The inbox and outbox kept separate: branded emails from each agent (purchase orders, work orders, incident reports, confirmations, notices) with who each was meant for, where it was delivered and its mission; replies arriving in the concierge mailbox and what the agents did with them; the sending meter"],
            ["WhatsApp", "One thread per phone number with delivery ticks, verification, the 24-hour window (**Held** until the guest writes again), mission updates and templates; a colleague can answer any thread by hand"],
            ["SMS", "Texts through Infobip to Qatar and other countries, mission updates by text, and a **demo handset** that texts the hotel as any guest along the same production path"],
          ],
        ),
        note(
          "info",
          "Layla answers WhatsApp, SMS and email with the same tools as on the phone. Whom she answers on WhatsApp and SMS is set in **Admin › Communications** (**The AI concierge answers** for WhatsApp, **The AI concierge answers texts from** for SMS): by default the people on file (a guest's booking or a contact) and senders who proved who they are, otherwise anyone, or nobody. Other numbers are recorded for the team, and, as on email, an unknown sender proves who they are with the booking reference and last name before anything personal is shared.",
        ),
      ],
    },
    {
      id: "page-conversations",
      title: "Conversations",
      open: ["conversations", null, "Conversations"],
      summary: "The organisation's memory: every call and chat, recorded, transcribed and summarised by AI.",
      blocks: [
        ul([
          "Filters: All, Avatar, Phone, Agent calls, WhatsApp and SMS.",
          "A waveform player for calls (stereo: the agent on the left, everyone else on the right); click any transcript line to hear it.",
          "The AI summary: headline, summary, sentiment, languages, topics, key points, **what the AI arranged** and **next actions for the team**.",
          "Every tool the agent used, on a timeline, with the records it updated.",
          "Links to the guest, the mission and any three-way call participant; **Download .txt** exports the transcript.",
        ]),
        note("tip", "Recordings play here, and the Dynamics 365 phone call activity links to the same recording on the Azure file share."),
      ],
    },
    {
      id: "page-crm",
      title: "CRM",
      open: ["guests", "overview", "CRM"],
      summary: "Dynamics 365 Customer Service and Sales inside the console, read live from Dataverse.",
      blocks: [
        table(
          ["Page", "What it shows"],
          [
            ["Overview", "Customers, bookings, in house now, arrivals in 7 days, open cases, the Guest Relations queue, the pipeline and what the AI won; each tile opens the filtered records"],
            ["Customers 360", "The guest's full record (reservation, service bookings, bill, requests, AI conversations) beside the Dynamics 365 contact (timeline, cases, opportunities) and a **Copilot summary** grounded only in that guest's records"],
            ["Reservations", "Every booking in the hotel; **Source** switches between the app's ledger and the GuestBooking table in Dataverse"],
            ["Cases", "The mission cases and hand-offs to people, with priority, owner and queue"],
            ["Sales pipeline", "Upsells the AI won and corporate deals, in QAR"],
            ["Knowledge", "The knowledge articles the concierge answers from"],
            ["Activity", "What the agents write to Dynamics 365 as it happens"],
          ],
        ),
        note("info", "Nothing is copied into the console: each page queries Dataverse, and every record opens in Dynamics 365 with one click."),
      ],
    },
    {
      id: "page-fabric",
      title: "Fabric",
      open: ["fabric", "workspace", "Fabric"],
      summary: "The Eventhouse, the way Fabric shows it: tables, a KQL editor, the live stream, 22 reports and Build with AI.",
      blocks: [
        table(
          ["Page", "What it shows"],
          [
            ["Workspace", "The workspace items (Eventhouse, KQL database, Real-Time Dashboard, KQL queryset), every table with its rows and last ingestion, and the capacity"],
            ["Explore data", "A table browser: preview, schema, rows per day and the table's timeline function"],
            ["KQL queryset", "A read-only KQL editor with starter queries, **Ctrl+Enter**, table or chart results and CSV"],
            ["Real-time hub", "Live rows per minute and the newest business rows as the agents write them"],
            ["Report gallery", "22 reports in seven groups (executive, revenue and finance, front office and guests, operations, the AI workforce, technology, people) for 7, 30 or 90 days, **KQL** on every visual, CSV and print, and **Summarize with AI** with every quoted figure checked"],
            ["My reports", "The reports you built with AI and saved"],
            ["Build with AI", "Describe a report: the AI writes and tests the KQL and draws it"],
          ],
        ),
      ],
    },
    {
      id: "page-planning",
      title: "Network planning",
      open: ["planning", "design", "Network planning"],
      summary: "Telecommunications edition: a new connection from the route on the map to its acceptance test, every order against R5, capacity, shared-route risk, rollout and international capacity.",
      blocks: [
        table(
          ["Tab", "What it shows"],
          [
            ["Connection designer", "The route, loss budget, price and lead time of a new connection, then its order"],
            ["Order journey", "Every open order against R5, with its acceptance test"],
            ["Programmes", "Batch builds, site by site"],
            ["Capacity", "Fibres, ducts and the months to exhaustion"],
            ["Resilience", "The shared-route risk audit"],
            ["Rollout & demand", "Coverage against the national broadband plan, and the demand"],
            ["International", "GBI's subsea capacity"],
          ],
        ),
        p("On each tab the AI workforce plans, sells and builds: every piece of work has its agents' mission beside it. The thresholds and targets behind the page (capacity thresholds, the repair reserve, the growth window, build costs, the resilience audit's failure rates and rollout targets by year) are set in **Admin › Processes**."),
        go([
          ["planning", "design", "Open Network planning"],
          ["docs", "v5-planning", "Network planning (V5)"],
          ["admin", "area:processes", "Admin › Processes"],
          ["docs", "adm-processes", "Set up processes"],
        ]),
      ],
    },
    {
      id: "page-designer",
      title: "Designer",
      open: ["designer", null, "Designer"],
      summary: "No-code processes, the customers they serve, the people agents call and the agents themselves, saved in Azure SQL with Entra sign-in.",
      blocks: [
        table(
          ["Tab", "What you do there"],
          [
            ["Scenarios", "Design a process: trigger, lead agent, subject, steps and branches, as a form with a branch diagram or on the **Canvas**; or **Describe a process: the AI designs it**, or **Start from a ready-made process**"],
            ["Customers", "Every guest in the CRM, read live from Dynamics 365, plus the **demo guests** the agents can reach (**Make a demo guest**, or add yourself with your own mobile and email); **Client accounts** in the Telecommunications edition"],
            ["Vendors & partners", "The vendors and partners managed in Dynamics 365, which a process's **Choose a vendor** step ranks and books"],
            ["Contacts", "The people and partners the agents call: a real phone, an AI stand-in voice and behaviour, and **When an agent calls** (follow the mode, **Always real phone** or **Always AI stand-in**)"],
            ["Agent Studio", "The built-in agents and your own (**New agent**, or **Hire an agent for a process**, which drafts a new specialist and the process it runs from one description): identity, voice, personality, skills, autonomy, languages and memory, with **Try the agent**. Creating and editing AI agents is the Global Administrator's"],
          ],
        ),
        p("Designed processes run on the same engine as the built-in missions. See the **Designer reference** for triggers, step types and limits. Designing processes needs *Design processes*, which the General Manager and Process Designer roles hold."),
      ],
    },
    {
      id: "page-platform",
      title: "Platform",
      open: ["platform", "business", "Platform"],
      summary: "The platform behind the agents: the business case, live architecture, autonomy, the industries (while industry changes are on), trust, the Microsoft Cloud, Teams, Copilot and Agent 365. MCP, A2A and webhooks are on the Integration Hub.",
      blocks: [
        table(
          ["Tab", "What it shows"],
          [
            ["Business case", "Who it serves and the pain; six targets measured from Fabric (such as 80% of conversations resolved without a hand-off); the five steps a peer hotel follows to adopt it"],
            ["Live architecture", "A 3D map of every Azure, Microsoft 365, Dynamics 365 and Fabric resource in the region where it runs, with lenses for live traffic, health and alerts, performance (a latency target per integration, measured on each call) and AI (token use per service today)"],
            ["Autonomous operations", "Predict, decide, act and measure: fleet health with AI trend models, the decision log, the value delivered, and the switch that leaves shadow mode (a Global Administrator's)"],
            ["Industry studio", "Shown only while industry changes are on for the deployment (**Admin › Industry**): preview an edition's words before applying it, run as another edition (allowed first, then confirmed with the edition's name), let the AI draft one, and send a monitoring alarm to the running edition's runbooks"],
            ["Trust center", "Every service and the role the app holds there, the Responsible AI controls, models in use, data residency by region and one searchable, exportable audit trail"],
            ["Microsoft Cloud", "Each Microsoft service mapped to a step of the guest journey, with live counters"],
            ["Microsoft Teams", "The bot's connection, what goes to Teams, who has the app and what happened, with **Download the Teams app**; the approval simulator for demos. The bot itself is set up in **Admin › Microsoft Teams**"],
            ["Microsoft 365 Copilot", "The workforce in Copilot Chat in three steps (connect sign-in, download and publish the agent, ask), each with its live state, and an example conversation with tonight's numbers"],
            ["Microsoft Agent 365", "The workforce in Microsoft Agent 365 in three steps (register it, connect its tools, govern and observe), with the CLI commands and a preview of the agent registry"],
            ["Data flow", "Dynamics 365 as system of record and the events streaming to Fabric, joined on case and booking keys"],
          ],
        ),
        note("info", "Not to be confused with **Admin › Platform**: the Global Administrator's switch for the demo tools (the Showcase booth, its QR code and visitor form, simulated faults in Live Operations, the autopilot's simulated signals and the demo guide). A customer's own deployment turns them off; nothing there resets the organisation's records."),
        go([
          ["platform", "business", "Open Platform"],
          ["admin", "industry", "Admin › Industry"],
          ["admin", "platform", "Admin › Platform"],
          ["docs", "adm-org", "Organisation, industry and the production switches"],
        ]),
      ],
    },
    {
      id: "page-deploy",
      title: "Documentation and Deployment",
      open: ["deploy", null, "Deployment"],
      summary: "The Reuse & adopt group: the product manual, and how the solution is deployed again for another organisation.",
      blocks: [
        ul([
          "**Documentation** (this page) is the product manual: the complete walkthrough film (every page, recorded live on the production system) with chapters and a searchable transcript, how to set up and administer the platform in the app, tutorials and the full reference. **Print** saves it as a PDF.",
          "**Deployment** is the guide to the organisation's own private deployment: the topology (the console on its network only, data and AI on private endpoints, only the paths other services call published through Azure Front Door Premium with its firewall), the prerequisites, ten numbered steps from the jump host to a test alert through Front Door, every Azure resource, the settings, what to set up in Admin, security, and how to upgrade, roll back and watch it. The Azure Developer CLI, GitHub Actions and a workstation remain for evaluation and development.",
        ]),
        note("info", "The detail of every option is in the repository's TECHNICAL-REFERENCE.md; **Run and operate › Build and deploy** summarises it."),
      ],
    },
    {
      id: "page-access",
      title: "Access management",
      open: ["access", "overview", "Access management"],
      summary: "Microsoft Entra ID users and groups and their roles, the AI agents' own permissions, approvers and the audit log. Changing any of it is the Global Administrator's.",
      blocks: [
        table(
          ["Tab", "What it does"],
          [
            ["Overview", "Microsoft Entra ID as the identity provider (tenant, domain, users and groups, when the directory was last read), who this console acts as and whether sign-in is required, how many changing API routes need a named permission, the headline figures and an access review of risky assignments; **Sync now** reads users and groups through Microsoft Graph"],
            ["Users & groups", "People and Microsoft Entra security groups (never local passwords), and people of other organisations by account name (Microsoft 365 Copilot in a partner's tenant), with any role but Global Administrator. Give a role to a person or to a group, **Permanent** or **Time-bound** (1 hour to 90 days, or until a date and time, starting now or later) with a justification, then **Extend** or **End now**. A group's membership is read live from Microsoft Graph, nested groups included, so joining or leaving it in Entra counts within minutes. Each person shows their effective permissions, and **View the app as** them"],
            ["Roles", "Eleven built-in roles: eight from Global Administrator to Auditor / Viewer, and the *CEO dashboard*, *CTO dashboard* and *Planning & growth dashboard* roles (named as in Admin › Dashboards); approving roles carry a riyal limit (Front Office Manager 2,000; Operations Supervisor and AI Supervisor 5,000; Finance Approver 10,000). **New custom role** or **Clone**: the permissions it grants (never a setting: those are the Global Administrator's alone), an approval limit, and either every page its permissions open or only the pages, and their tabs, chosen. **Compare roles** puts two to four side by side"],
            ["Permissions matrix", "Every role against the 28 permissions in five areas (View, Dashboards, Operate, Configure, Administer), each with its risk and the API routes it guards, enforced on the server"],
            ["AI agents", "Each agent's autonomy level and its 19 operations: allowed, ask a person or denied, with limits for money (riyals, or a percentage for rates); changes from the defaults need a reason; and the agents' requests waiting for a person"],
            ["Approvers", "Named people for each kind of request: rate changes; discounts, waivers and refunds; purchase orders; guest compensation; anything else"],
            ["Audit log", "Role assignments and custom roles, the AI agents' permissions and job rules, approvals and jobs given, directory syncs, integrations, settings and **View as** sessions: who changed what, and when, searchable and exported as CSV"],
          ],
        ),
        note("tip", "**View as** shows the console with anyone's roles, which makes it easy to test a role before you assign it; with sign-in required only people who manage access may use it, and each switch is in the audit log. Separation of duties still holds: the server knows who is really at the keyboard."),
        go([
          ["access", "users", "Access management › Users & groups"],
          ["admin", "area:pages-tabs", "Admin › Pages & tabs"],
          ["docs", "adm-access", "Set up access"],
        ]),
      ],
    },
    {
      id: "page-admin",
      title: "Admin",
      open: ["admin", null, "Admin"],
      summary: "Everything the organisation sets up and changes itself, without code or a redeployment: Global Administrators only.",
      blocks: [
        p("Admin is in five groups. Every area is the **Global Administrator**'s alone (least privilege: no other role, built-in or custom, can hold these permissions), and every open console follows a change at once. Every change to Admin's settings is recorded in **Access management** › **Audit log** with who made it and when: a settings area's entry lists each field it changed, before and after. The areas that connect to a service offer a check or a test, run with the app's own identity."),
        table(
          ["Group", "Areas"],
          [
            ["Brand & look", "**Brand identity**, **Logos & imagery**, **Theme & colors**, **Home page**, **Dashboards** (rename Network today's tabs and restrict each one), **Terminology**, **Agents' pictures**, **Footer** (the organisation's line; the product credit and the Microsoft logo are fixed), **Organisation logos** (add any client or partner, from the app's records or Dynamics 365), **Pages & tabs** (hide the pages and tabs the organisation doesn't use, for everyone), **Displays** (what the 3D Digital Twin and Live Operations show), **Import / export / reset**"],
            ["AI workforce", "**Knowledge sources**, **Agents** (names, titles, pictures, instructions, voices and skills, per edition), **Skills** (the organisation's own), **Live studio** (the walk-up avatar), **AI control center** (the models and AI services with a check for each, which model each part of the app uses and its limits, usage and cost, the budget and its alerts, prices, Voice Live tuning, a playground, an advisor and governance), **AI value & ROI** (the organisation's own figures behind every value and saving)"],
            ["Processes & messages", "**Processes** (Telecommunications edition: service levels and credits, the working week and public holidays, how new orders come in from Dynamics 365 and run, the order journey, capacity planning, build costs, the resilience audit and rollout targets), **Messages** (the wording of every email, Teams card, SMS, WhatsApp message and call script)"],
            ["Integrations & channels", "**Integrations** (Dynamics 365 and its modules, and Microsoft Fabric, step by step: ask your administrator, connect, modules, check readiness, prepare, and the data sources the Designer reads, then apply), **Communications** (Azure Communication Services: the resource, phone numbers, SMS, WhatsApp, email domains and senders, the incoming events, with a setup checklist and a test for each), **Microsoft Teams** (the bot, the Teams app, approvals and agents in Teams), **Copilot & MCP sign-in** (who may sign in from Microsoft 365 Copilot, Copilot Studio and other MCP and A2A clients), **Connections** (the organisation's other systems' APIs), **Data & storage** (the Designer's Azure SQL database, Azure Maps and the Key Vault the integrations' keys are kept in)"],
            ["Organisation & operations", "**Organisation** (time zone and approvals, who is told and paged, reading the mailbox), **Monitoring & alerts** (every service's health, incidents and who is alerted), **Industry** (off for the deployment until switched on with a typed confirmation), **Platform** (the demo tools)"],
          ],
        ),
        note("info", "Keys and secrets are set in Admin by a Global Administrator, write-only, and kept in the organisation's own Key Vault: the areas say where each one comes from, never its value."),
        go([
          ["admin", null, "Open Admin"],
          ["docs", "adm-overview", "Set up and administer in the app"],
        ]),
      ],
    },
    {
      id: "page-about",
      title: "About",
      open: ["about", null, "About"],
      summary: "The solution guide for the edition running, beside the product manual (Documentation).",
      blocks: [
        ul([
          "**About** is the solution guide for the edition that runs. In the Telecommunications edition it is QNBN's own guide, in QNBN's words: its pages in the order of the rail (Overview, Agentic OS, Operate, Engage, Build, Reuse & adopt), its processes and its architecture, then how it works and why it matters. In the hotel (the reference edition), and the editions built on its pages, it is the presenter's guide: the app tab by tab, how it works, the demo storyline and why it matters. It uses the live agent names and terms, so it survives a rename.",
          "Every edition's guide ends with **Set up in the app**: what the organisation sets up and changes itself, in Admin and Access management.",
          "**Demo texts**: in the telecommunications (QNBN) edition, a small **(i)** under a text box fills in the words the recorded live walkthrough typed there (several to choose from where it typed more than one, such as the AI Orchestrator's question, its jobs and the MWC Doha request). Nothing is sent until you press the box's own button.",
          "For learning and reference, **Documentation** is the product manual (under Reuse & adopt in the rail).",
        ]),
      ],
    },
  ],
};
