// Documentation, V5: QNBN's network operations, planning and leadership on one platform. The NOC page (the major incident
// war room, the alarm console with correlation, OTDR fibre monitoring, the change calendar, the AI shift handover,
// security and the video wall), Network planning (the connection designer, the order journey against R5, programmes,
// capacity, the shared-route resilience audit, rollout and GBI's international capacity) and a view for each of QNBN's
// leaders on Network today (the CEO's, the CTO's and the planning manager's), with the demo guide.
import { cards, flow, go, h, note, p, steps, table, ul } from "./blocks.js";

export const V5 = {
  id: "v5",
  title: "What's new in V5: QNBN's NOC, network planning and leadership",
  intro: "V4 let the workforce see ahead. V5 puts it in the hands of the people who run a national fibre network: the duty NOC manager from the first alarm to the outage report, the network planning manager from a route on the map to an accepted connection, the CTO with risk measured and explained, and the CEO with the business, the customers and the board pack in one place. Microsoft and QNBN's multi-year agreement (MWC Doha 2025: a unified data platform, agentic AI, cybersecurity and customer-service excellence), made real.",
  sections: [
    {
      id: "v5-overview",
      title: "V5 at a glance",
      summary: "Two new pages in the Telecommunications edition, NOC and Network planning, and three new views on Network today: the CEO's, the CTO's and the planning manager's. Every figure comes from the live network twin and QNBN's records, every page is readable by the AI.",
      blocks: [
        p("A fibre cut, a new connection, a capacity question, a board meeting: each is now one page with its live data, the agents doing the work and the person deciding. The **NOC** page (Operate) is the network operations centre's; **Network planning** (Build) is the planning team's; **Network today** has a tab for each leader."),
        cards([
          ["NOC", "Major incidents and their war room, the alarm console that folds an alarm storm into one root cause, OTDR fibre monitoring that locates a break to the manhole, the change calendar with its conflicts, the AI shift handover, security, and the video wall.", "Duty NOC manager"],
          ["Network planning", "The connection designer (route, diverse route, loss budget, bill of quantities, tariff price, lead time), every order's journey against R5, batch programmes, fibre capacity and exhaustion, the shared-route resilience audit, rollout against the national broadband plan, and GBI's international capacity.", "Network planning manager"],
          ["CEO", "The AI's morning brief in English or Arabic (read aloud), revenue by segment against plan, service levels against the CRA's targets, client health and revenue at risk, revenue assurance, the strategic programmes, and the monthly board pack built from live data.", "Chief Executive Officer"],
          ["CTO", "The network risk index and its drivers, each with the mission taking it down; availability by ring and tier, MTTR and MTBF; predicted failures fixed before they fail; the decisions waiting for the CTO; control of the AI workforce; and security in brief.", "Chief Technology Officer"],
          ["Planning & growth", "Fibre use and the first cable to run out, circuits whose backup shares a cable, homes passed against target and the pipeline that needs new build, each a click from its page.", "Network planning manager"],
          ["Demo guide", "A path for each person in the room (CEO, CTO, NOC manager, network planning manager): each step opens the right page and says what to show.", "Presenter"],
        ]),
        flow([
          ["Detect", "RFTS, NMS, DAS, IoT"],
          ["Correlate", "one root cause"],
          ["Locate", "OTDR to the manhole"],
          ["Restore", "crews, permits, splicing"],
          ["Account", "RFO, credits, claim"],
        ]),
        go([
          ["noc", "incidents", "Open the NOC"],
          ["planning", "design", "Open Network planning"],
          ["dashboard", "executive", "Open the CEO's view"],
          ["dashboard", "technology", "Open the CTO's view"],
        ]),
        note("key", "The new pages act through the same agents, runbooks, approvals and guardrails as the rest of the platform: a war room's autopilot starts the incident's runbook, a new order starts Reem's delivery mission, a notice is sent by Rania, and every changing action needs its permission in Access management.", "Unchanged principle"),
      ],
    },
    {
      id: "v5-noc",
      title: "The NOC: from the first alarm to the outage report",
      summary: "The network operations centre's page: major incidents and their war room, the alarm console, OTDR fibre monitoring, the change calendar, the AI shift handover, security and the video wall.",
      blocks: [
        table(
          ["Tab", "What it does"],
          [
            ["Incidents & war room", "Every major incident with its live timer. The war room follows QNBN's fibre-cut runbook stage by stage (detected, acknowledged, located, crew dispatched, emergency dig permit, on site, excavated, splicing, tested, restored, outage report) with each stage's owner and target. It shows the impact by priority (life-safety and government circuits, operators' mobile backhaul, enterprise) with each circuit's backup state, splicing progress fibre by fibre, crews and their ETA, the Ashghal permit over A2A, and the service-credit exposure in QAR, ticking. Send update now (every 30 minutes for a P1), Notify the CRA, the reason-for-outage report with the credits per client, and the damage claim against the contractor. Let the agents run it starts the runbook and moves the stages on."],
            ["Alarm console", "Every alarm the systems send (RFTS fibre breaks, the operators' NMS over A2A, protection switches, 5G sites, DAS, closures, central office power), and the root-cause groups they fold into: one cut, hundreds of alarms, one incident, with the noise removed and the reasoning."],
            ["Fibre monitoring", "Every cable's OTDR trace at 1310 and 1550 nm against its commissioning baseline: splices at the closures, connectors, the attenuation slope and, when a fibre breaks, the reflection where it ends. The break locator turns the optical distance into route kilometres, the nearest manhole and an accuracy circle on the map, tighter when measured from both ends, with the permits nearby."],
            ["Change calendar", "Planned works, change requests and freezes night by night, with the conflicts found and a conflict-free window proposed for each: two works on one ring, works on both the main and the backup path of a critical circuit, a route serving an event or an exam centre during its freeze, short notice, a window outside 00:00–05:00. Move it, or have Rania send the notices."],
            ["Shift handover", "Written by the AI at 07:00 and 19:00 Doha (and on demand): the incidents and their next actions, the tickets about to pass their repair deadline, the risks on the network, tonight's works, the crews and what waits for a person; sent to the incoming duty manager by email and Microsoft Teams, who acknowledges it."],
            ["Security", "Sign-in anomalies on the network management system and the fibre test system (Microsoft Sentinel incidents), operational technology alerts (Defender for IoT), central office access anomalies and the plant's power and cooling. Contain starts the NCSA runbook."],
            ["Video wall", "A full-screen mission-control wall for the NOC's screens: the national network coloured by its state, the alarms, the repair clocks counting down, crews, tonight's works and the KPIs, rotating."],
          ],
        ),
        go([
          ["noc", "incidents", "Incidents & war room"],
          ["noc", "alarms", "Alarm console"],
          ["noc", "otdr", "Fibre monitoring"],
          ["noc", "changes", "Change calendar"],
          ["noc", "handover", "Shift handover"],
          ["noc", "security", "Security"],
        ]),
      ],
    },
    {
      id: "v5-planning",
      title: "Network planning: from a route on the map to an accepted connection",
      summary: "The connection designer, the order journey against R5, programmes, fibre capacity, the shared-route resilience audit, rollout and demand, and GBI's international capacity.",
      blocks: [
        table(
          ["Tab", "What it does"],
          [
            ["Connection designer", "Pick the two ends (a QNBN site, one of Qatar's places or coordinates). It finds the access point with spare fibres, the lead-in and its permits (Ashghal, Kahramaa, Baladiya, the building owner), the main route and a diverse route that shares no cable, the loss budget against QNBN's acceptance rule (0.3 dB per connector plus 0.7 dB/km) with the optic it needs, the bill of quantities and capex, the price at the published tariff (R-02 and its distance bands) and the lead time against R5. Open the proposal, then Create the order: the order is placed and Reem's delivery mission starts."],
            ["Order journey", "Every open order gate by gate against R5 (95% within 10 working days for a ready building) or its committed date: blockers, the predicted delivery, the late-supply risk and the free days owed, and who acts next. The OTDR acceptance test runs at its gate, both directions at both wavelengths, with its certificate."],
            ["Programmes", "Batch builds site by site, such as an operator's 5G tower links, with each site's stage, ETA and blockers and the programme's KPIs."],
            ["Capacity", "Fibres lit, reserved and spare on every cable, duct occupancy and closure trays, months to exhaustion from the order pipeline, and the upgrade that pays back."],
            ["Resilience", "Circuits whose main and backup paths share a cable, a duct, a central office or a landing station, and critical circuits with no backup, ranked; what a cut of the shared element takes down (on the model, never the live network) and the diverse route that fixes it, with its cost and the availability gained."],
            ["Rollout & demand", "Homes, buildings and towers passed and connected by municipality against the national broadband plan's targets, the demand on a map (opportunities, new developments, 5G towers without fibre, data centres) and a business case per area."],
            ["International", "Gulf Bridge International's subsea network on a map of the Gulf, with capacity and use per segment, the international circuits and their revenue, and a subsea fault: the reroute, the capacity lost and the repair ship's ETA."],
          ],
        ),
        go([
          ["planning", "design", "Connection designer"],
          ["planning", "orders", "Order journey"],
          ["planning", "capacity", "Capacity"],
          ["planning", "resilience", "Resilience"],
          ["planning", "rollout", "Rollout & demand"],
          ["planning", "international", "International"],
        ]),
      ],
    },
    {
      id: "v5-leaders",
      title: "A view for each leader: the CEO, the CTO and planning",
      summary: "Network today's new tabs: the CEO's business, customers and board pack; the CTO's technology and resilience; the planning manager's capacity, risk and rollout.",
      blocks: [
        h("CEO"),
        ul([
          "**Morning brief**: five to seven lines on the network, the customers, the money, the risks and the decisions of the day, written by the AI from live data, in English or Arabic, read aloud with Listen.",
          "**Revenue by segment against plan**: UGN and government, operators, enterprise, private fibre networks, colocation and international, with the pipeline.",
          "**Service levels**: availability, R5 and R6 against the CRA's targets, credits paid, major incidents and the reputational risk.",
          "**Client health**: each client's score with what drives it, revenue at risk, the action to take and the upsell signal (a diverse route for a critical client on a single path).",
          "**Revenue assurance**: services in service but not billed, billing after a cease, charges that differ from the tariff, avoidable credits, damage claims not raised; Recover sends the evidence to finance.",
          "**Board pack**: a QNBN-branded PowerPoint and its print version built from live data in about a minute, emailed to the CEO's office.",
        ]),
        h("CTO"),
        ul([
          "**Risk index** (0–100) with its drivers: degrading fibres, single points of failure, ageing assets, digging near trunks, central office plant and cyber.",
          "**Availability by ring and tier, MTTR and MTBF** over 12 weeks, fault causes, and the **predicted failures** with their days to failure and cost avoided.",
          "**Decisions for the CTO**: upgrades and diverse routes, each with the business case an agent prepared; approving one starts the build with the agents, the contractor and the permits.",
          "**Control of the AI workforce** (what each agent may do alone and what needs a person) and **security** in brief, a click from the NOC's Security tab.",
        ]),
        h("Planning & growth"),
        p("Fibre use and the first cable to run out, circuits with shared-route risk and critical circuits with no backup, homes passed against target and the pipeline value that needs new build, each opening its page in Network planning."),
        go([
          ["dashboard", "executive", "The CEO's view"],
          ["dashboard", "technology", "The CTO's view"],
          ["dashboard", "planning", "Planning & growth"],
        ]),
      ],
    },
    {
      id: "v5-demo",
      title: "Tutorial: a demo for QNBN's leadership",
      summary: "The demo guide's four paths and the Showcase stories for each person in the room.",
      blocks: [
        p("**Demo guide** (in the tab bar of Network today, the NOC and Network planning) gives a path for each person: each step opens the page and says what to show. The Showcase has a story for each of them, started with one request to the AI Orchestrator."),
        steps([
          ["The NOC manager", "Open the NOC video wall, then NOC › Incidents & war room and simulate a cut on a Lusail trunk. Show the alarm console folding the storm into one incident, the OTDR trace locating the break to its manhole, and the war room with Let the agents run it: the crew dispatched, the permit from Ashghal over A2A, splicing the critical circuits first, the clients updated, the credits ticking; then the outage report and the damage claim. Close with tonight's change conflicts and the shift handover."],
          ["The network planning manager", "Network planning › Connection designer: Lusail central office to Lusail Marina with a diverse route; open the proposal and create the order. Then the order journey and its acceptance test, capacity and the first cable to run out, the shared-route audit (Hamad General Hospital) and rollout against the national plan."],
          ["The CTO", "Network today › CTO: the risk index with the mission taking each driver down, and a decision approved on its card; then the resilience audit and the NOC's Security tab."],
          ["The CEO", "Network today › CEO: the morning brief in Arabic, read aloud; revenue by segment, the customers at risk and revenue assurance; then prepare the board pack and open it. Finish with Showcase › CEO: this month's board pack."],
        ]),
        note("tip", "Before the demo, check Live Operations shows a healthy network (Back to normal ends a simulated fault); the change calendar's conflicts and the predicted failures are always there.", "Before you start"),
        go([
          ["showcase", null, "Open the Showcase"],
          ["noc", "incidents", "Open the NOC"],
        ]),
      ],
    },
  ],
};
