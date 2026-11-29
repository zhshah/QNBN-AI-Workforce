// Documentation, V6: every QNBN service, run by the AI workforce. Every page hands its work to the agents as a real
// mission with its cast (agents, QNBN's people, partners' agents, clients) and value; the Services page; the CEO's and
// CTO's views in business terms; the NOC's AI workforce on shift; planning that plans, sells and builds; and the
// Designer and AI Orchestrator for any team: new steps, a QNBN process library, a co-designer, a test run, results,
// hiring an agent, Dynamics 365 records and saving a run as a process.
import { cards, flow, go, h, note, p, steps, table, ul } from "./blocks.js";

export const V6 = {
  id: "v6",
  title: "What's new in V6: every QNBN service, run by the AI workforce",
  intro: "This is not a dashboard and not another chatbot. V6 makes it plain on every page: AI agents work with QNBN's people, its partners and its clients to deliver QNBN's services end to end. Each panel shows what the AI workforce did, with whom and what it delivered, and hands the next piece of work to the agents as a real mission you can watch, approve and open.",
  sections: [
    {
      id: "v6-overview",
      title: "V6 at a glance",
      summary: "One way to hand any piece of work to the AI workforce, on every page; a Services page for QNBN's seven service lines; the CEO's and CTO's views in business terms; and builders for any team.",
      blocks: [
        p("Every action below starts a **real mission**: the same agents, runbooks, approvals and guardrails as the rest of the platform. The mission shows its **cast** (the agents, QNBN's people, partners' AI agents over A2A, the clients), its live steps with who acts on each, what waits for a person (approve or decline right on the card) and the value it delivers: revenue protected or recovered, credits avoided, days saved, hours returned."),
        cards([
          ["Services", "QNBN's seven service lines end to end, who acts at each stage, live figures, and Run it now: the whole story delivered by the agents with the people, partners and the client.", "Everyone"],
          ["Executive overview", "Every figure with the agents who delivered it, and the AI workforce today: who is on shift, what they delivered, and the people, partners and clients they worked with.", "Leadership"],
          ["CEO", "Decisions an agent prepared, value delivered with the missions behind it, customers at risk with the agents' save plans, growth the agents are working, and Ask the AI workforce.", "Chief Executive Officer"],
          ["CTO", "Each risk with the mission taking it down, decisions with business cases, fixes before they fail, engineering hours given back, field partners' scorecards, and control of the AI workforce.", "Chief Technology Officer"],
          ["NOC", "The AI workforce on shift, and the agents working every alarm, degrading fibre and change clash with the field, the partners and the clients.", "Duty NOC manager"],
          ["Planning", "Agents that prepare upgrades, offer and build fixes, turn demand into orders, run batches site by site, rescue late orders and sell spare capacity.", "Network planning manager"],
          ["Designer", "Parallel branches, waits, time limits with escalation, sub-processes and Dynamics 365 records; a QNBN process library; a co-designer; a safe test run; results; hiring an agent.", "Any team"],
          ["AI Orchestrator", "Dynamics 365 opportunities, work orders, cases, tasks, notes and accounts; QNBN's services and the agents' playbooks; who waits on whom; save a run as a process.", "Anyone"],
        ]),
        flow([
          ["Ask or detect", "a request, an alarm, a risk"],
          ["Agents plan", "and act"],
          ["People decide", "approvals, tasks"],
          ["Partners and clients", "over A2A, email, WhatsApp"],
          ["Delivered", "recorded in Dynamics 365"],
          ["Value", "QAR, days, hours"],
        ]),
        go([
          ["services", null, "Open Services"],
          ["dashboard", "overview", "Open the Executive overview"],
          ["noc", "workforce", "Open the NOC's AI workforce"],
        ]),
        note("key", "The executives' views speak business: the systems behind them (queries, AI usage, the Dynamics 365 sync) are on Platform › Microsoft Cloud.", "Business first"),
      ],
    },
    {
      id: "v6-services",
      title: "Services: every QNBN service, end to end",
      summary: "The seven service lines, who delivers each stage, live figures, and Run it now.",
      blocks: [
        p("**Services** (Overview) has a card for each of QNBN's service lines: its promise, live figures (clients, services, monthly revenue, orders in flight, availability, R5 or R6), the value stream with the faces and chips of who acts at each stage, today's missions and **Run it now**. Open a line for its stage-by-stage flow: who does what, where a person decides, where partners and the client come in, the hours and QAR returned."),
        table(
          ["Service line", "Run it now"],
          [
            ["Unified Government Network", "A new government site on the UGN: feasibility, Ashghal's permit over A2A, the build, acceptance and handover, with the ministry kept informed."],
            ["Operators and 5G backhaul", "A batch of 5G tower links for Ooredoo or Vodafone: the operator's NOC over A2A, the contractor's crews, night splicing approved, the operator updated."],
            ["Enterprise", "A new point-to-point link: the route and the price, the permits, Gulf FiberWorks, the set-up fee decision, the client's acceptance."],
            ["Private networks", "A campus network for a hospital or a university, delivered building by building."],
            ["Colocation", "Racks and access at a central office, allocated and approved, with the client's engineers' access."],
            ["FTTH rollout", "Connecting a new residential building: the developer, the survey and the operators."],
            ["International (GBI)", "International capacity for a carrier through Gulf Bridge International."],
          ],
        ),
        note("tip", "The stories change real demo records (an order moves on, an access request is filed): run each story once per audience or, while the demo tools are on, use Reset in the Showcase for the next visitor.", "Before a demo"),
        go([["services", null, "Open Services"]]),
      ],
    },
    {
      id: "v6-hand",
      title: "Hand it to the AI workforce: the actions on each page",
      summary: "Where each new action is, what the agents do, and who else is involved.",
      blocks: [
        table(
          ["Where", "Action", "Who works on it"],
          [
            ["NOC › AI workforce", "Each agent's live work, approvals on the cards, hand-offs between agents, people and partners", "Yousef, Karim, Layla, Rania, Amira, Sam, Aya, Basel, Ziad, Hana with the duty NOC manager"],
            ["NOC › Alarm console", "Let Yousef triage a root cause", "Yousef, Karim with Gulf FiberWorks, Basel with Ashghal on a cut, Rania to the clients, the duty NOC manager informed"],
            ["NOC › Fibre monitoring", "Fix it before it breaks (a degrading cable)", "Aya, Basel with Ashghal, Ziad books Gulf FiberWorks, the duty manager approves, Rania notifies the clients"],
            ["NOC › Change calendar", "Let the agents resolve a clash", "Yousef proposes windows, the change owners agree, the duty manager approves, the works move, Rania sends the notices"],
            ["NOC › Shift handover", "What the AI workforce did this shift", "In the handover, its email and its Teams card"],
            ["Planning › Capacity", "Prepare the upgrade", "Amira's business case, Reem's design, the CTO's approval, Ziad and Gulf FiberWorks, Lina tells the waiting operators"],
            ["Planning › Resilience", "Offer the fix · Build it", "The key account manager and Lina propose the diverse route; or the survey, Ashghal's permit, the contractor and the acceptance test"],
            ["Planning › Rollout & demand", "Turn demand into orders", "Lina with the developer and the operators, Karim books the surveys"],
            ["Planning › Programmes", "Run the batch with the agents", "Site by site in waves, with Ashghal, Gulf FiberWorks and the operator's NOC"],
            ["Planning › Order journey", "Let the agents deliver it", "Reem chases the blocker, Amira weighs the late-supply credit, the client is updated"],
            ["Planning › International", "Offer spare capacity", "Lina offers GBI capacity to carriers"],
            ["Network today › CEO", "Save plan · Pursue · Meeting brief · Recover revenue · CRA submission", "Lina, Layla, Amira, Aya and Reem with the key account managers, Finance, regulatory affairs, the client and the CRA's agent"],
            ["Network today › CTO", "Take a risk down · Approve a build · Fix before it fails · Risk review · Top five fixes · Capex case", "Aya, Ziad, Reem, Basel, Rania and Sam with the contractors, Ashghal, Kahramaa and the SOC"],
          ],
        ),
        note("key", "Each mission keeps its context: the alarm, cable, change, order, client or decision it is about. Its card appears beside that item wherever it is shown, and Ask and the AI Orchestrator can answer what the agents are doing on it.", "One mission, everywhere"),
      ],
    },
    {
      id: "v6-leaders",
      title: "The CEO and the CTO: business and operations, not systems",
      summary: "What changed on Network today's CEO and CTO tabs and on the Executive overview.",
      blocks: [
        h("CEO"),
        ul([
          "**Decisions for you**: each prepared by an agent with its recommendation and the facts; approve or decline on the card when a mission waits on you, or ask the agent to prepare it.",
          "**Today's AI workforce for QNBN**: what the agents are doing now and the notable missions as sentences of business outcome, each with who worked on it.",
          "**Value delivered this month**: revenue protected and recovered, credits avoided, days saved on orders and hours returned, each opening the work behind it.",
          "**Customers at risk** with the agents' save plans, and **growth** the agents are working, with Pursue it.",
          "**Ask the AI workforce**: a meeting brief, recover missing revenue, the CRA quarterly submission.",
        ]),
        h("CTO"),
        ul([
          "**Each risk driver** with the mission taking it down, or Hand to the AI workforce.",
          "**Decisions for the CTO**: upgrades and diverse routes with an agent's business case (capex, revenue at risk, payback); approving one starts the build.",
          "**Fixes before they fail**, **engineering work the agents carry** (hours given back), **field partners' scorecards** and **control of the AI workforce**: what each agent may do alone and what needs a person.",
        ]),
        h("Executive overview"),
        p("Every headline figure names the agents who delivered it, and **The AI workforce today** shows who is on shift, what they delivered and the people, partners and clients they worked with. The Microsoft Cloud tiles, AI usage, the queries behind the charts and the Dynamics 365 sync log moved to **Platform › Microsoft Cloud**."),
        go([
          ["dashboard", "executive", "The CEO's view"],
          ["dashboard", "technology", "The CTO's view"],
        ]),
      ],
    },
    {
      id: "v6-builders",
      title: "Build with the AI workforce: the Designer and the AI Orchestrator",
      summary: "New steps for connected, multi-agent processes; a QNBN process library; a co-designer; a safe test run; results; hiring an agent; Dynamics 365 records; and saving a run as a process.",
      blocks: [
        table(
          ["New in a process", "What it does"],
          [
            ["Do side by side", "Branches that run at the same time (two to six) and join when all, or the first, are done; the others stop cleanly."],
            ["Wait", "For a reply (an email, a message, a call, a partner's agent or a person's task), a time or a condition, with a time-out path."],
            ["Time limit", "On any step: when it is not done in time, the escalation goes to a person or an agent and is logged; the step carries on."],
            ["Run another process", "A sub-process as a child mission, linked to its parent, its outcome captured."],
            ["Update Dynamics 365", "Create or update an opportunity, work order, case, task, note or account fields, filled from earlier answers; a person approves large ones (opportunities over QAR 500,000, work orders over QAR 150,000). While Dynamics 365 is away the change waits and syncs later."],
          ],
        ),
        ul([
          "**The QNBN process library** (Designer › Templates): a ready multi-agent process for each service and situation, with the time it saves and who is involved.",
          "**The co-designer**: describe a process in a sentence and get a draft with the agents, people, partners, clients and the new steps.",
          "**Test run**: a simulation step by step, with who acts and what would be sent or written, and the problems found; nothing leaves the building.",
          "**Results**: runs, completion, average time, the slowest steps, hours returned and value for each process.",
          "**Hire an agent** (Agent Studio): one description drafts a new specialist and its process together, reviewed and saved together.",
          "**The AI Orchestrator** writes Dynamics 365 records, runs the agents' playbooks as workstreams, knows QNBN's service lines, shows **who waits on whom** while the work runs, and **saves a run as a process** with its version.",
        ]),
        go([
          ["designer", null, "Open the Designer"],
          ["orchestrator", null, "Open the AI Orchestrator"],
        ]),
      ],
    },
    {
      id: "v6-demo",
      title: "Tutorial: the AI workforce demo",
      summary: "The demo guide's five paths, each showing the agents at work with people, partners and clients.",
      blocks: [
        p("**Demo guide** (in the tab bars of Network today, the NOC and Network planning) now has five paths: the CEO, the CTO, the NOC manager, the network planning manager, and any team building its own processes."),
        steps([
          ["Open with the selling point", "Network today › Executive overview: the AI workforce today. Then Services › Enterprise › Run it now, and watch the mission deliver: the agents, Ashghal's agent, the contractor, the client, the approval on the card."],
          ["The CEO", "Network today › CEO: approve a decision an agent prepared, open the missions behind the value delivered, and hand a client's save plan to the agents."],
          ["The CTO", "Network today › CTO: hand a risk driver to the agents, then approve a build with its business case."],
          ["The NOC manager", "NOC › AI workforce; cut a Lusail trunk and let the agents run it; triage an alarm group; resolve tonight's change clash."],
          ["The planning manager", "Capacity › Prepare the upgrade; Rollout › Turn demand into orders; Programmes › Run the batch with the agents."],
          ["Any team", "Designer › a library process, a Test run, then the AI Orchestrator with Ooredoo's 12 tower links, saved as a process."],
        ]),
        note("tip", "Before you start, check Live Operations shows a healthy network (Back to normal ends a simulated fault) and Showcase › Reset puts the booth back (both are demo tools: Admin › Platform turns them on). For Fix it before it breaks, start Live Operations › Ras Laffan route degrading first.", "Before you start"),
        go([
          ["dashboard", "overview", "Open Network today"],
          ["services", null, "Open Services"],
        ]),
      ],
    },
  ],
};
