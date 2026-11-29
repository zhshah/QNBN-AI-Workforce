// Documentation, V9: everything logged, the NOC's alert operation and cases. The audit log every action lands in (kept in
// Azure SQL, sealed in a chain and verifiable), searched and reported on (Reports), roles given for a set time, which requests each approver receives, the NOC's
// alert centre with escalation, shifts and on-call, other monitoring tools sending their alerts and the NOC's reports, and
// cases: one business job carried across the customer, partners, suppliers and staff until it is verified and closed.
import { cards, flow, go, h, note, p, steps, table, ul } from "./blocks.js";

export const V9 = {
  id: "v9",
  title: "What's new in V9: audit, the alert centre and cases",
  intro: "V9 makes three commitments concrete. Everything people, AI agents, partners and the platform do is logged, kept in Azure SQL and verifiable, searchable in depth and reported on: who did what, security, access, AI usage and cost. The NOC runs a real alert operation: alerts from the network and from other monitoring tools, escalation to the people on shift, the AI triaging beside them and reports for the team. And a case carries one business job across the customer, partners, suppliers and staff, chasing what each one owes until the outcome is verified. Roles can also be given for a set time, and Access management shows which requests each approver receives.",
  sections: [
    {
      id: "v9-overview",
      title: "V9 at a glance",
      summary: "The audit log, time-bound roles, approvers by request, the NOC's alert centre, shifts, monitoring integrations, reports, cases and the integrations set up in the app.",
      blocks: [
        cards([
          ["Audit & logs", "Every sign-in, refusal, setting, action, approval, agent step, message, AI call, integration call, alert and export, in one log kept in Azure SQL, with a check that nothing was changed.", "Audit & logs"],
          ["Reports", "Security, access, administration, who did what, the AI agents, AI usage and cost, operations and compliance, for any period, exported, emailed and scheduled.", "Reports"],
          ["Roles for a set time", "A role given from a start to an end: it starts and ends by itself, and both moments are in the audit log.", "Access management"],
          ["Approvers by request", "Each kind of request the platform brings to a person, where it comes from and who receives it.", "Access management › Approvers"],
          ["Alert centre", "Every alert from the network and other monitoring tools, grouped, acknowledged, assigned, escalated and resolved, with its clocks and the AI's triage.", "NOC › Alert centre"],
          ["Shifts & on-call", "The crews, the rota, who is on call now and the work the people and agents of the shift share.", "NOC › Shifts & on-call"],
          ["Monitoring integrations", "Azure Monitor, Prometheus, Grafana, Zabbix, SolarWinds, Nagios, Splunk, ServiceNow, Datadog or any tool that can send JSON, each with its own address and token.", "NOC › Monitoring integrations"],
          ["NOC reports", "Alerts raised and resolved, time to acknowledge and to resolve, service levels, noisy resources, shifts and who handled what, sent or downloaded.", "NOC › NOC reports"],
          ["Cases", "One business job with every party in it, what each one owes by when, the chasing, the replies and the checks before it closes.", "Cases"],
          ["Integrations set up in the app", "Each integration's settings changed on its own card, the partners' keys kept in Key Vault, and phone numbers bought and released in the app.", "Admin › Communications"],
        ]),
        flow([
          ["An alert", "network or a monitoring tool"],
          ["Alert centre", "grouped, clocks running"],
          ["AI triage", "impact and runbook"],
          ["People on shift", "notified, escalated"],
          ["A case", "partners and suppliers"],
          ["Verified", "closed and logged"],
        ]),
        go([
          ["audit", null, "Open Audit & logs"],
          ["reports", "library", "Open Reports"],
          ["noc", "alerts", "Open the alert centre"],
          ["cases", "board", "Open Cases"],
        ]),
      ],
    },
    {
      id: "v9-audit",
      title: "Audit & logs: every action, kept in Azure SQL",
      open: ["audit", null, "Audit & logs"],
      summary: "What is logged, where it is kept, how its integrity is checked, how long it is kept and who reads it.",
      blocks: [
        p("**Audit & logs** is one log of everything that happens on the platform, whoever or whatever did it: a person, an AI agent, a partner, another system or the platform itself. Each entry says who, what, to what, when, from where (the address and the browser), how it ended and what it belongs to (the mission, case, alert or conversation that ties entries together)."),
        table(
          ["Log", "What it records"],
          [
            ["Sign-ins", "Signing in and out, with the browser and the address"],
            ["Security", "Every refusal: not signed in, a missing permission, a request from another site, a wrong token or key, too many requests; guardrails that stopped something"],
            ["Access", "Roles given, changed, ended or removed; custom roles; the agents' permissions; View as"],
            ["Administration", "Every saved setting with its values before and after; branding, dashboards, industry and platform switches"],
            ["Activity", "What people did: every change they made, the pages they opened (when switched on)"],
            ["AI agents", "Missions, agent jobs and platform actions the agents ran, step by step"],
            ["Approvals", "Requests for a decision, who decided and how, Human in the loop's escalations"],
            ["Cases", "Cases opened and closed, requests to parties, their replies, chasing, checks"],
            ["AI usage", "Each AI call's part of the app, model, tokens and outcome (switched on in the settings); never a prompt or an answer"],
            ["Communications", "Calls, emails, SMS, WhatsApp and Teams messages sent and received (who and when, never the content)"],
            ["Integrations", "Dynamics 365 and Fabric writes, connected systems, webhooks, MCP, A2A, the TM Forum APIs"],
            ["NOC", "Alerts raised, acknowledged, escalated and resolved; alarms, incidents and changes"],
            ["Data", "Exports, downloads, recordings and reports read"],
            ["System", "Start and stop, errors, health changes and the log's own checks and clean-ups"],
          ],
        ),
        h("How it is kept"),
        ul([
          "**In Azure SQL**, in the table `dbo.AuditLog` of the platform's database, written in batches within seconds. Entries are only ever added; nobody can change one from the app.",
          "**Nothing is lost when the database is out of reach**: entries wait in the app's data share and are written as soon as it answers.",
          "**Sealed in a chain**: each entry carries a fingerprint (SHA-256) of itself and of the one before it. **Verify integrity** recomputes the chain and names any entry that was changed or removed.",
          "**Kept for a year by default** (30 days to 10 years, in **Admin › Audit & logging**); older entries are removed once a day, and the removal itself is logged.",
          "**Never a secret**: tokens, keys and passwords are removed before an entry is kept, and messages, prompts and answers are never logged.",
          "**To Log Analytics too**: each entry is also written to the app's console log, which Container Apps sends to the Log Analytics workspace, for Microsoft Sentinel or long-term retention.",
        ]),
        h("Reading it"),
        ul([
          "Filter by log, outcome, severity, person or agent, time and text, or with a quick search, the advanced filters or a saved search (**Searching the audit trail**); open an entry for its full detail and everything else with the same reference.",
          "**Export CSV** downloads what the filters show; the export itself is logged.",
          "The **Auditor / Viewer** role reads every log (the **Audit & logs** permission); Global Administrators verify integrity and set what is logged.",
        ]),
        note("key", "**Admin › Audit & logging**: how long entries are kept, whether page views are logged, whether every read or only sensitive ones (exports, recordings, downloads) is logged, whether AI calls are logged, and the copy to the console log.", "Settings"),
        go([
          ["audit", null, "Open Audit & logs"],
          ["admin", "area:audit-logging", "Open Admin › Audit & logging"],
        ]),
      ],
    },
    {
      id: "v9-platform-reports",
      title: "Reports: who did what, security, AI usage and cost",
      open: ["reports", "library", "Reports"],
      summary: "Fourteen reports on the platform itself, from the audit log and the AI meter: for any period, against the period before, exported, printed, emailed and scheduled.",
      blocks: [
        p("**Reports** answers the questions auditors, security, IT and finance ask about the platform itself. Each report is worked out when it is run, from the audit log in Azure SQL (grouped in the database) and the AI meter, for the period chosen: 24 hours, 7 or 30 days, this month, last month, 90 days or from and to. It shows key figures with their change against the period before, the trend, tables and **findings**: what deserves a look, and why."),
        table(
          ["Report", "What it shows"],
          [
            ["Security overview", "Sign-ins and failed sign-ins, refused requests and why, high and critical events, the addresses they came from, people of other organisations, and the access review's risks"],
            ["Access & privileges", "The roles and who holds them, the Global Administrators and how they hold the role, time-bound and group assignments and when they end, AI agents with elevated permissions, and the period's access changes"],
            ["Administration changes", "Every setting, integration, page and agent changed, by whom and in which area, with changes made out of hours"],
            ["People activity", "Who did what: each person's actions, changes, refusals and failures, and when they were last active"],
            ["AI agents", "What each AI agent did, its failures and its most frequent actions"],
            ["AI usage", "AI calls, tokens and voice minutes by part of the app, model, agent, person and channel, per day"],
            ["AI cost & budget", "Spend per day, the costliest parts of the app, models and agents, the month's budget, forecast and state, and models without a price"],
            ["Approvals & human in the loop", "Requests for a decision, approved and rejected, escalations, by approver and by channel"],
            ["Communications", "Emails, SMS, WhatsApp, Teams messages and calls by channel, and what failed"],
            ["Integrations", "Calls to Dynamics 365, Fabric and the connected systems by integration and outcome, and each integration's state now"],
            ["System health", "Open incidents, incidents in the period and how long they lasted, services not working now, system errors over time"],
            ["NOC alerts", "Alerts raised and resolved, time to acknowledge and to resolve, service levels and the noisiest resources"],
            ["Data access & exports", "Exports, downloads and reports run and sent, by person"],
            ["Compliance summary", "Where the audit log is kept and for how long, its last integrity check and clean-up, what is logged, the routes covered by a permission, sign-in, other organisations and the Global Administrators"],
          ],
        ),
        h("Reading a report"),
        ul([
          "**Select a row or a finding** to open its entries in **Audit & logs**, with the filters already set: the person, the action, the address, the day.",
          "**Export CSV** downloads the whole report or one table; **Print / Save as PDF** prints the report alone.",
          "**Who did what** finds a person or an AI agent and shows what they did in the period: by kind of log, day, action, target and address, with their latest entries.",
          "Running, exporting and sending a report is itself logged (Data access & exports).",
        ]),
        h("Sending and scheduling"),
        ul([
          "**Email** sends a report's summary (key figures, findings and the top rows) to people found in Microsoft Entra ID or to addresses, with a link to the report in the app; nothing is attached.",
          "**Scheduled reports** sends a report daily, weekly or monthly at a set time, for the last 24 hours, 7 or 30 days, this month or last month; **Run now** sends it at once, and the recent deliveries show what went to whom.",
        ]),
        note("key", "Anyone with the **Audit & logs** permission (the **Auditor / Viewer** role and Global Administrators) runs and exports reports; **AI cost & budget** also needs **Finance figures**. Only Global Administrators email reports and schedule them.", "Who may run reports"),
        go([
          ["reports", "library", "Open Reports"],
          ["reports", "who", "Open Who did what"],
          ["reports", "schedules", "Open Scheduled reports"],
        ]),
      ],
    },
    {
      id: "v9-audit-search",
      title: "Searching the audit trail",
      open: ["audit", "all", "Audit & logs › All activity"],
      summary: "Quick searches, advanced filters, saved searches and a summary of what matches.",
      blocks: [
        ul([
          "**Quick searches**, one click each: failed sign-ins, refused requests, high and critical events, privileged changes, settings changes, Key Vault and secrets, AI agent failures, exports and downloads, other organisations.",
          "**Advanced filters**: who (people, AI agents, other organisations, the platform's services, connector keys, partners), the module that recorded it, the action, the target, the address it came from (the start of an IP address) and the reference that ties a job's entries together. Each filter shows as a chip; **Clear all** removes them.",
          "**Saved searches**: save the log and filters with a name, and share them with the other auditors; only the person who saved one (or a Global Administrator) changes or deletes it.",
          "**Summary** counts what matches by person or agent, action, target, module, address, outcome, severity, day or hour; select a row to see exactly its entries (the filters then match that value whole, shown as *is*, where a typed filter *contains* it).",
          "**Export CSV** exports exactly what the filters match; the export is logged.",
        ]),
        go([
          ["audit", "all", "Open Audit & logs"],
          ["reports", "who", "Open Who did what"],
        ]),
      ],
    },
    {
      id: "v9-timebound",
      title: "Roles for a set time",
      open: ["access", "users", "Access management › Users & groups"],
      summary: "Give a role from a start to an end; it starts and ends by itself, and both are logged.",
      blocks: [
        p("A role can be **permanent** or **time-bound**. A time-bound role lasts 1 hour, 4 hours, 8 hours, 1 day, 3 days, 7 days, 30 days or 90 days, or **Until…** a chosen date and time (at most 365 days), and starts **Now** or **Later**. It needs a justification."),
        ul([
          "**It starts and ends by itself.** Every check of a person's rights ignores a role outside its window. Within a minute of each start and end the platform records it in the audit log and tells every open console; the person is emailed when it starts and ends, and reminded before it ends, as **Admin › Organisation › Time-bound access** says. An ended assignment stays listed as **Expired**.",
          "**Extend or end it early** from the person's or the group's panel; both are logged.",
          "**Users & groups** shows each assignment's window and the time left; the access review lists standing privileged roles that could be time-bound.",
        ]),
        note("tip", "Give Global Administrator and the approving roles time-bound for project work or cover, and keep two or fewer standing Global Administrators.", "Least standing privilege"),
        go([["access", "users", "Open Users & groups"]]),
      ],
    },
    {
      id: "v9-approvers",
      title: "Approvers: who receives which request",
      open: ["access", "approvers", "Access management › Approvers"],
      summary: "Every kind of request the platform brings to a person, where it comes from and who decides it.",
      blocks: [
        p("**Access management › Approvers** lists each kind of request that waits for a person's decision: what it covers, examples, which pages and processes raise it, how approvers are told and who receives it. A request goes to its designated approvers, in order (the first who didn't ask for it gets the card, the next stands in); with none, to the people whose role allows them to approve it within their approval limit. Approval cards in Microsoft Teams and Human in the loop follow the same list."),
        table(
          ["Group", "Kinds of request"],
          [
            ["Commercial", "Rate changes · Discounts, waivers and refunds · Compensation and goodwill · New service orders"],
            ["Finance", "Purchase orders · Credits and credit notes (settling a billing dispute)"],
            ["Operations", "Central office access (a client's visit) · Approvals in processes and plans (designed processes and AI Orchestrator plans)"],
            ["AI agents & automation", "Agent actions and autonomous decisions · Anything else"],
          ],
        ),
        ul([
          "**The routing map** lists every kind of approval and decision in the platform and where it goes; selecting a kind opens its card.",
          "**A new kind with nobody nominated** follows the kind its requests went to before (new service orders and processes follow Anything else; credits and compensation follow Discounts), so nobody new can approve until a Global Administrator names them.",
          "Each card shows what waits now, what arrived in the last 30 days and what was decided, and which channels tell approvers.",
        ]),
        note("info", "Choose people from Microsoft Entra ID by name. Nobody approves their own request, and an approver's approval limit must cover the amount.", "Separation of duties"),
        go([["access", "approvers", "Open Approvers"]]),
      ],
    },
    {
      id: "v9-alerts",
      title: "The NOC's alert centre",
      open: ["noc", "alerts", "NOC › Alert centre"],
      summary: "Every alert in one place, from raised to resolved, with its clocks, the AI's triage and the people on shift.",
      blocks: [
        p("**NOC › Alert centre** is where the NOC works its alerts. They arrive from the network twin's incidents and runbook alarms, the TM Forum alarm API, connected systems' signals and the monitoring tools connected in **Monitoring integrations**, or are raised by hand. The same problem repeating is one alert with a count, not a flood."),
        table(
          ["Step", "What happens"],
          [
            ["Raised", "The alert gets its severity, the resource, site and service it concerns, and two clocks from its escalation policy: to acknowledge and to resolve"],
            ["Triaged by the AI", "The NOC agent looks at the impact on clients and circuits, related alerts and the runbook, and writes its summary and recommendation on the alert"],
            ["Acknowledged", "Someone takes it: the escalation timers stop"],
            ["Assigned", "To a person or an agent"],
            ["Escalated", "Not acknowledged in time, it goes to the next level of its policy, and people are notified on their channels"],
            ["Suppressed", "During maintenance: repeats are counted and nobody is notified, until the time set ends"],
            ["Resolved", "With how (fixed, false positive, duplicate, external, cleared by itself); a tool's own “resolved” resolves it too"],
          ],
        ),
        ul([
          "**Dashboard**: open, acknowledged, escalated, critical, breached and mine; by severity and by source; raised and resolved over the last 24 hours; today's times to acknowledge and resolve; who is on call.",
          "**The drawer**: the timeline, the AI's triage, related alerts on the same resource or segment, the incident, mission or case it is linked to, and its actions.",
          "**Several at once**: acknowledge, assign or resolve a selection.",
        ]),
        go([["noc", "alerts", "Open the alert centre"]]),
      ],
    },
    {
      id: "v9-escalation",
      title: "Escalation: how alerts reach people",
      open: ["noc", "alerts", "NOC › Alert centre"],
      summary: "Policies match alerts and notify level after level, by email, SMS, WhatsApp, Teams or a call.",
      blocks: [
        p("An **escalation policy** matches alerts by severity, source, tag or service, and sets the clocks and the levels. The first enabled policy that matches applies; a built-in policy covers everything else."),
        table(
          ["Level (built-in policy for critical and major)", "Who is notified", "When and how"],
          [
            ["1. On-call NOC engineer", "The engineer on call in the current shift", "At once · Teams, email, SMS"],
            ["2. Duty NOC manager", "The shift's duty manager", "After 15 minutes unacknowledged · Teams, email, SMS, a phone call"],
            ["3. NOC management", "The people with the Operations Supervisor role", "After 30 minutes, then every 30 minutes · Teams, email"],
          ],
        ),
        ul([
          "**Who** a level notifies: the on-call engineer, the duty manager, a role, a person or group from Microsoft Entra ID, an email address, a phone number or an AI agent.",
          "**How**: email, SMS, WhatsApp, Microsoft Teams or a phone call, through the channels set up in **Admin › Communications** and **Admin › Microsoft Teams**; a channel that isn't set up says so.",
          "**Test** sends a test notification to everyone a policy names, without escalating anything.",
          "Alerts also reach other systems as platform events (`alert.raised`, `alert.acknowledged`, `alert.escalated`, `alert.resolved`): an outbound webhook or a designed process can act on them.",
        ]),
        note("key", "Policies, rotas and monitoring integrations are changed by Global Administrators; the NOC acknowledges, assigns, escalates and resolves with the operations permissions.", "Who changes what"),
        note("warn", "**Notifying people is off until a Global Administrator turns it on** (Admin › NOC & alerts › Notify people), once **Shifts & on-call** names the organisation's real people: until then each notification is recorded on its alert, not sent, and the AI agents still triage. A policy's **Test** always sends.", "Before go-live"),
        go([
          ["noc", "alerts", "Open the alert centre"],
          ["admin", "area:noc-alerts", "Open Admin › NOC & alerts"],
        ]),
      ],
    },
    {
      id: "v9-shifts",
      title: "Shifts & on-call",
      open: ["noc", "oncall", "NOC › Shifts & on-call"],
      summary: "The crews and rota, who is on call now, swaps, and the work people and agents share in the shift.",
      blocks: [
        ul([
          "**Now and next**: the crew on shift, its duty manager and who is on call, and the next shift.",
          "**The rota**: day and night shifts over the next 14 days from the crews' rotation; a swap for one shift is recorded with its reason.",
          "**The crews**: their members from Microsoft Entra ID, their role (engineer, lead, duty manager) and who is on call.",
          "**This shift's work**: the alerts each person and each agent handled, triaged and resolved, and the share between people and agents.",
        ]),
        note("info", "Until an administrator saves a rota, the NOC's four crews and duty managers apply. The shift handover uses the same crews.", "To start with"),
        go([["noc", "oncall", "Open Shifts & on-call"]]),
      ],
    },
    {
      id: "v9-sources",
      title: "Monitoring integrations: other tools send their alerts",
      open: ["noc", "sources", "NOC › Monitoring integrations"],
      summary: "Connect a monitoring tool in the app: its own address and token, its format understood, its alerts in the alert centre.",
      blocks: [
        steps([
          ["Add a source", "**NOC › Monitoring integrations › Add**: its name and its kind (Azure Monitor, Prometheus Alertmanager, Grafana, Zabbix, SolarWinds, Nagios or Icinga, Splunk, ServiceNow, Datadog, or Generic JSON with the fields to read)."],
          ["Copy its address and token", "The source gets its own address, `https://<the platform's public address>/api/public/alerts/<source>`, and a token shown once. The platform keeps only a fingerprint of it."],
          ["Set up the tool", "Each kind has its steps: add a webhook (an Azure Monitor action group, an Alertmanager receiver, a Grafana contact point…) to that address with the token in the `X-Alert-Token` header, or in the address where the tool can't set a header."],
          ["Test", "**Test** reads the kind's sample (or your own payload) and shows the alerts it would raise; then fire a test from the tool. The source counts what it received, accepted and refused."],
          ["Map severities", "Map the tool's own severities to critical, major, minor, warning and info, and set the defaults: severity, tags and service."],
        ]),
        ul([
          "A tool's “resolved” or “OK” resolves the alert it raised.",
          "**Rotate** issues a new token; **Disable** refuses the source's calls.",
          "A wrong token, an unknown or disabled source and too many calls (600 a minute per source) are refused and logged in Security.",
        ]),
        note("warn", "With the platform private, the public entry (Azure Front Door) must publish `/api/public/alerts/*` for tools outside the network; tools inside it call the private address.", "Private networking"),
        go([["noc", "sources", "Open Monitoring integrations"]]),
      ],
    },
    {
      id: "v9-reports",
      title: "NOC reports",
      open: ["noc", "reports", "NOC › NOC reports"],
      summary: "The NOC's performance over 24 hours to 90 days, downloaded or emailed.",
      blocks: [
        ul([
          "**The figures**: alerts raised, resolved and open; mean time to acknowledge and to resolve; the share acknowledged and resolved within their service levels; escalated; false positives; triaged and resolved by agents and by people.",
          "**By** severity, source, shift and person or agent, the ten noisiest resources and the trend.",
          "**Download** as CSV or **Send** to the duty managers or chosen addresses.",
        ]),
        go([["noc", "reports", "Open NOC reports"]]),
      ],
    },
    {
      id: "v9-cases",
      title: "Cases: one business job across every party",
      open: ["cases", "board", "Cases"],
      summary: "The customer, partners, suppliers, staff and agents on one job, what each owes by when, chased until done and verified before it closes.",
      blocks: [
        p("A **case** is one business job from the request to the verified outcome: a service order, a fault, a complaint, a change or any request. It brings together the work already running for it (AI Orchestrator conversations, missions, alerts and the records in Dynamics 365) and everyone taking part: the customer, partners, suppliers, regulators, the organisation's people and its AI agents."),
        table(
          ["Part of a case", "What it does"],
          [
            ["Parties", "Who takes part, their role and organisation, and how to reach them: email, phone, WhatsApp or their own AI agent (A2A)"],
            ["Commitments", "What a party owes and by when, sent on their channel with a short reference (for example `Ref K7P3QA`)"],
            ["Chasing", "A reminder before it is due, a chase when it is due and then every few hours, within working hours; overdue, it is escalated to the case's owner"],
            ["Replies", "A reply by email, WhatsApp, SMS, A2A or the party's update link is matched by its reference, or by the sender to their latest request; its status, time and note are read, the commitment updated and a step waiting on it resumed"],
            ["Timeline", "Every message, reply, chase, hand-off, mission, alert and note, by whom"],
            ["Verification", "The checks for its kind (for a fault: service restored and tested, customer confirmed, root cause recorded) before it closes; closing without them needs a reason, which is logged"],
            ["Summary", "A paragraph for leaders, written by AI from the timeline"],
          ],
        ),
        ul([
          "**Where cases come from**: a plan confirmed in the AI Orchestrator, a process whose steps ask partners, suppliers or customers for something, a message the desks turn into work, an alert linked to a case, or **New case**.",
          "**Board**: open, waiting, at risk, overdue and resolved, and who the organisation is waiting on. **Parties & commitments**: each party's open and overdue commitments. **Performance**: on time, cycle time, chases, replies captured, by party and by kind.",
        ]),
        note("key", "**Admin › Cases & parties**: when to remind and chase, how many chases, working hours only, grace before overdue, escalation, how long an update link lasts, the risk window, response times by party role and the checks for each kind of case.", "Settings"),
        go([
          ["cases", "board", "Open Cases"],
          ["admin", "area:cases-parties", "Open Admin › Cases & parties"],
        ]),
      ],
    },
    {
      id: "v9-party-link",
      title: "Partners and suppliers answer without signing in",
      open: ["cases", "board", "Cases"],
      summary: "Replies on their own channel, or a secure update link for the party.",
      blocks: [
        p("Parties outside the organisation never sign in. They reply on the channel the request reached them on, keeping its reference, or open their **update link**: a page in the organisation's brand with what is asked of them, by when and its status, and a form to answer with a status (done, in progress, blocked), a time and a note."),
        ul([
          "A link belongs to one party of one case, expires (14 days by default) and can be revoked; it shows only what that party may see.",
          "Answers are recorded like any reply, logged, and resume the work waiting on them.",
        ]),
        note("warn", "With the platform private, the public entry (Azure Front Door) must publish `/api/public/party/*` for parties to open their links.", "Private networking"),
      ],
    },
    {
      id: "v9-integrations",
      title: "Integrations set up in the app: settings, keys and phone numbers",
      open: ["admin", "area:communications", "Admin › Communications"],
      summary: "Every integration's settings changed on its own card, the partners' keys set write-only and kept in Key Vault, and phone numbers searched, bought and released in Communications.",
      blocks: [
        p("A new deployment is configured in the app from start to finish, with nothing to change in code or in the deployment. The integration areas open on cards that say how each service stands, and each card is where its settings are added and changed."),
        table(
          ["What", "Where", "How"],
          [
            ["Settings", "Communications, Microsoft Teams, Data & storage, Copilot & MCP sign-in, Organisation", "**Edit** on a card opens its settings inside it, with **Save**, **Discard** and **Reset**; **Check** tests the saved settings with the app's identity"],
            ["Keys and secrets", "Where each one is used, or all of them in **Data & storage › Key Vault**", "**Set**, **Replace** or **Remove**, write-only: kept in the organisation's own Key Vault, and nobody can read one back"],
            ["Phone numbers", "**Communications › Phone numbers**", "**Add a number** searches what Azure sells and buys it once you type *buy*; **Release** gives one back"],
            ["Connections and webhooks", "**Admin › Connections**, **Integration Hub › Outbound webhooks**", "Each one's key set on its card, kept in Key Vault"],
          ],
        ),
        steps([
          ["Connect the vault", "**Admin › Data & storage › Key Vault**: **Connect a vault** with its URL (`https://<name>.vault.azure.net`), then **Check access**: reading and writing must both pass. The app's identity needs **Key Vault Secrets Officer** on the vault (the deployment's `-KeyVaultName` gives it)."],
          ["Set a key", "Where the key is used (the Infobip card, the bot's card, a connection) or in the Key Vault card's list: **Set**, paste the value and **Save in Key Vault**. The app uses it at once, and the field says **Set in the app · Key Vault**."],
          ["Add a phone number", "**Communications › Phone numbers › Add a number**: the country, the type, what it must do, an area code and how many, then **Search**. Azure holds the numbers it finds for about 15 minutes with their monthly cost; type *buy* and **Buy**, then choose the number for calls, texts or WhatsApp."],
        ]),
        ul([
          "A key set in the app wins over the deployment's variable of the same name; **Remove** brings the deployment's back, or leaves none. Every change is in the audit log, without its value.",
          "Which countries' numbers can be bought depends on the subscription's billing country, and Communication Services sells no Qatar numbers. Registering the WhatsApp channel (Meta's sign-up) stays in the Azure portal.",
        ]),
        note("warn", "With the platform private, the app reaches the vault over a private endpoint in subnet B, registered in the `privatelink.vaultcore.azure.net` zone.", "Private networking"),
        go([
          ["admin", "area:communications", "Open Admin › Communications"],
          ["admin", "area:data-storage", "Open Admin › Data & storage"],
          ["integrations", "outbound", "Open Outbound webhooks"],
        ]),
      ],
    },
    {
      id: "v9-tutorial",
      title: "Tutorial: from a monitoring alert to a closed case",
      summary: "Connect Azure Monitor, follow an alert through triage and escalation, involve a supplier and close the case.",
      blocks: [
        steps([
          ["Connect Azure Monitor", "**NOC › Monitoring integrations › Add**, kind Azure Monitor. Copy the address and token into an action group's webhook (common alert schema on), with the token in the address. **Test**."],
          ["An alert arrives", "Fire the alert rule: it appears in **Alert centre** with its clocks, and the NOC agent's triage is on it within a minute."],
          ["Escalation", "Leave it unacknowledged: the on-call engineer is notified, then the duty manager. **Acknowledge** stops the clock."],
          ["Bring in the supplier", "From the alert, **Open a case**: add the field contractor as a supplier and ask for the crew's arrival time by WhatsApp."],
          ["The reply", "The supplier answers on WhatsApp with the reference, or on the update link: the commitment shows done and the case's timeline has the reply."],
          ["Verify and close", "Tick the checks, resolve the alert and close the case. **Audit & logs**, filtered by the case's reference, shows every step."],
        ]),
        go([
          ["noc", "sources", "Open Monitoring integrations"],
          ["cases", "board", "Open Cases"],
          ["audit", null, "Open Audit & logs"],
        ]),
      ],
    },
  ],
};
