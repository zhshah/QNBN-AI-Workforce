// Documentation, V7: one connected platform. Every module's actions in one governed catalog (agents, processes, the
// Orchestrator, the assistant and Copilot use the same ones), every module's moments as events (processes start on
// them, outside systems subscribe to them), AI agents that work out a job themselves with those tools, the Designer's
// new steps, error handling, triggers and versions, and Connections to the organisation's other systems.
import { cards, flow, go, note, p, steps, table, ul } from "./blocks.js";

export const V7 = {
  id: "v7",
  title: "What's new in V7: one connected platform, agents that do any job",
  intro: "V7 stitches every module together. Everything the platform can do is one catalog of actions, governed once; everything that happens is one stream of events. AI agents use the actions as tools to work out a job by themselves, designed processes run them and start on the events, and the organisation's other systems call in or listen out, all configured in the app.",
  sections: [
    {
      id: "v7-overview",
      title: "V7 at a glance",
      summary: "Platform actions, platform events, AI agent jobs, the Designer's new powers, Connections and outbound webhooks.",
      blocks: [
        cards([
          ["Platform actions", "Everything the platform can do (send a message, find or change a record, query Fabric, start a process, open a ticket, call a connected system…) defined once, with who may run it and which agent permission governs it.", "Integration Hub › Actions"],
          ["Platform events", "Every module's moments (a mission finished, an email arrived, an alarm was raised, an approval was decided, an incident opened…) in one live stream with a catalog of what each carries.", "Integration Hub › Events"],
          ["AI agent jobs", "Give an agent a goal: it works out the steps with the tools its skills give it, asks other agents, and returns structured results. Every tool it uses is checked.", "Agent 360 › Jobs · Designer"],
          ["Designer", "New steps (run a platform action, an AI agent job, set values), retries and an error route on any step, schedules, triggers on any event, and versions you can restore.", "Designer"],
          ["Connections", "The organisation's other systems' APIs, set up in Admin with the app's own identity or a secret kept in Key Vault, and tested.", "Admin › Connections"],
          ["Outbound webhooks", "Send chosen events to Power Automate, Logic Apps, ServiceNow or any HTTPS endpoint, signed, retried and logged.", "Integration Hub › Outbound webhooks"],
        ]),
        flow([
          ["Something happens", "an event"],
          ["A process starts", "its trigger"],
          ["An agent works", "with actions"],
          ["Every action checked", "role, permissions, guardrails"],
          ["People decide", "approvals"],
          ["Other systems hear", "webhooks"],
        ]),
        go([
          ["integrations", "actions", "Open the actions"],
          ["integrations", "events", "Open the events"],
          ["designer", "scenarios", "Open the Designer"],
        ]),
        note("key", "Nothing here widens what anyone may do. A person runs only what their role allows; an agent only what its permissions allow, tightened by the guardrails; settings are the Global Administrator's alone.", "Least privilege, everywhere"),
      ],
    },
    {
      id: "v7-actions",
      title: "Platform actions: everything the platform can do, governed once",
      summary: "One catalog the agents, the Designer, the AI Orchestrator, the assistant and Microsoft 365 Copilot share.",
      blocks: [
        p("Each action has its inputs and outputs, a risk (reads information, changes records, sends to people or outside systems, commits money), the **permission a person needs** to run it (Access management) and the **agent operation** that governs it when an AI agent runs it (Access management › AI agents, tightened by the guardrails). The catalog follows the edition: the Telecommunications edition adds network status, alarms, incidents, clients' services, orders, trouble tickets and NOC playbooks."),
        table(
          ["Who uses it", "How"],
          [
            ["AI agents", "As their tools in a job: the actions their skills give them, or the ones a process chooses for them"],
            ["Designer", "The step Run a platform action, with each input filled from earlier steps and its results kept for later ones"],
            ["AI Orchestrator", "Plans can include any action, or a whole agent job, and run once the person confirms"],
            ["Ask", "Reads across every module with the read actions the person may run"],
            ["Microsoft 365 Copilot", "Over MCP: list the actions and run one; anything that isn't a read needs the person's confirmation and is audited"],
          ],
        ),
        ul([
          "**Integration Hub › Actions** lists them by module with what each needs; **Try it** runs one as you (disabled, with the reason, when your role doesn't allow it).",
          "Every run is logged with who or which agent, from where, the outcome and how long it took; a person's changes go in the audit trail.",
          "A blocked or held action says why: the permission, the agent operation or the guardrail by name.",
        ]),
        go([["integrations", "actions", "Open the actions"]]),
      ],
    },
    {
      id: "v7-events",
      title: "Platform events: every module's moments, for processes and other systems",
      summary: "The live stream, the catalog, triggers on any event, and outbound webhooks.",
      blocks: [
        p("Missions, approvals, email, SMS, WhatsApp, calls, Human in the loop, Monitoring & alerts, guardrails, goals, foresight, the order intake, network alarms and incidents, signals coming in, knowledge sources, Teams and the platform actions all publish their moments as events. Each event carries a one-line summary, its subject, who did it and the mission it belongs to, so a mission's whole story can be read across modules."),
        table(
          ["Use", "Where"],
          [
            ["Watch them live, open one, follow a mission's events", "Integration Hub › Events"],
            ["Start a designed process on one, with conditions", "Designer › trigger When something happens (presets: an email arrives, a monitoring incident opens, an approval is decided, a mission fails)"],
            ["Send them to another system", "Integration Hub › Outbound webhooks"],
          ],
        ),
        ul([
          "Outbound webhooks are signed (HMAC-SHA256 with the subscription's secret, shown once), retried, logged, and paused after repeated failures until resumed. A Power Automate format comes with the JSON schema to paste into its HTTP trigger.",
          "Webhooks go to HTTPS addresses on the internet; private network addresses only when the subscription allows them (a private deployment's internal systems).",
          "Events never carry secrets, and message text only as a short snippet.",
        ]),
        note("info", "A process never starts on its own events, a trigger has a limit of runs an hour, and an event that sets off a chain of events stops a few steps deep: a process can't loop.", "No loops"),
        go([
          ["integrations", "events", "Open the events"],
          ["integrations", "outbound", "Open outbound webhooks"],
        ]),
      ],
    },
    {
      id: "v7-agents",
      title: "AI agents that do any job",
      summary: "Skills give tools; a job is worked out by the agent and checked at every step.",
      blocks: [
        p("A **skill** now grants tools: Email gives Send an email, Dynamics 365 cases gives Find, Create and Update records, Analytics gives Query Microsoft Fabric, Integrations gives Call a connected system, Network operations gives the network's status, alarms, incidents, tickets and playbooks. Global Administrators add the organisation's own skills in **Admin › Skills** (the actions they grant and guidance on using them) and give them to agents in Admin › Agents or the Agent Studio."),
        steps([
          ["A goal", "From a person (Agent 360 › Jobs), a designed process (the AI agent job step) or the AI Orchestrator's plan."],
          ["The agent works it out", "It reads the platform with its tools, asks other agents when it needs their knowledge, and acts with the tools its skills (or the process) give it."],
          ["Every tool is checked", "The agent's permissions and the guardrails, and the person's role when a person gave the job; a held or blocked action is reported, never worked around."],
          ["Results", "A summary and the results the job asked for (text, numbers, yes/no, lists), which a process uses in its next steps; the trace shows every tool call."],
        ]),
        note("tip", "Agent 360 › Jobs: give an agent a job in plain words and watch it work; its recent jobs stay there with their traces.", "Try it"),
        go([["workforce", null, "Open the AI workforce"]]),
      ],
    },
    {
      id: "v7-designer",
      title: "The Designer: actions, agent jobs, values, error handling, schedules and versions",
      summary: "Almost any workflow, without code.",
      blocks: [
        table(
          ["New", "What it does"],
          [
            ["Run a platform action", "Any action from the catalog, each input filled from earlier steps ({placeholders}); Keep turns its results into placeholders for later steps"],
            ["AI agent job", "A goal for an agent, the tools it may use (or its skills'), and the results it must return, which later steps use"],
            ["Set values", "Work out values: text with placeholders, or an expression starting with = (round, if, addDays, formatDate…)"],
            ["If this step fails", "On any step: retry up to 5 times with a wait between tries, then go to an error step"],
            ["Schedules", "At a time on chosen days, or every so many minutes, in the organisation's time zone; off until switched on"],
            ["When something happens", "Start on any platform event, with conditions and a limit of runs an hour; off until switched on"],
            ["Versions", "Every save is kept: see what changed and restore an earlier version"],
          ],
        ),
        ul([
          "Dynamics 365 created/changed triggers now start their processes (through the record watch).",
          "A step that was sending when the app restarted is confirmed from the message records, or marked as not confirmed and sent down its error route: it is never reported as done without proof.",
          "The AI co-designer knows every step, including the new ones, the actions of this edition and the event types.",
          "New templates: a monitoring incident investigated and told to the on-call team, a weekday morning brief, a client's email turned into a case, and calling an outside system.",
        ]),
        go([["designer", "scenarios", "Open the Designer"]]),
      ],
    },
    {
      id: "v7-connections",
      title: "Connections: the organisation's other systems",
      summary: "Outside APIs set up in Admin, called safely by processes and agents.",
      blocks: [
        p("**Admin › Connections** (Global Administrators) adds a system's API: its address, how the app signs in (none, an API key, a bearer token, a user name and password, the app's own Microsoft Entra identity, or a client secret) and what may be called (methods, paths). Its key or secret is set on the connection, write-only, and kept in the app's Key Vault under a name that starts with `CONNECTION_` (so a connection can never read the app's own keys); a connection can also name the deployment's variable of that name. Admin says where the key comes from, never its value. **Test** calls it and shows the answer."),
        ul([
          "Processes call a connection with Run a platform action › Call a connected system; agents with the Integrations skill, on connections that allow AI agents.",
          "Calls stay on the connection's own address: no redirects elsewhere, and no private network addresses unless the connection allows them.",
          "An agent calling a connected system needs a person's approval by default (Access management › AI agents › Call connected systems' APIs).",
        ]),
        go([["admin", "area:connections", "Open Admin › Connections"]]),
      ],
    },
    {
      id: "v7-tutorial",
      title: "Tutorial: a client's email becomes a case, with no code",
      summary: "An event trigger, an AI agent job, a condition and a platform action.",
      blocks: [
        steps([
          ["Start from the template", "Designer › Templates › Client email: classify it and open a case (or a new process with the trigger When something happens › When an email arrives, kept to emails that belong to no mission)."],
          ["The agent's job", "Read the email: the agent classifies it (a fault, an order, billing, a question or not for us), finds the client it comes from and judges its urgency. Results: Category, Client, Urgency."],
          ["A condition", "If Category equals “not for us”, end without a case; otherwise go on."],
          ["Open the case", "Run a platform action › Create a Dynamics 365 record: a case titled {record.subject} for {Client}, with {Urgency} as its priority; the case number becomes a value."],
          ["If it fails", "Retry twice, five minutes apart; then a person's task for the service desk to handle the email."],
          ["Switch it on", "Turn the trigger on and save. Each version is kept; send a test email and watch the mission, its agent's trace and the events it publishes."],
        ]),
        note("tip", "Add an outbound webhook for mission.completed and the organisation's ServiceNow or Power Automate hears about every case the agents open.", "Then connect it"),
        go([["designer", "scenarios", "Open the Designer"]]),
      ],
    },
  ],
};
