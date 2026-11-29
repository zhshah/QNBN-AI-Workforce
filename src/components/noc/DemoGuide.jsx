import { useEffect, useState } from "react";
import { ArrowRight, Compass, Cpu, Crown, Map as MapIcon, PencilRuler, RadioTower, X } from "lucide-react";
import { demoToolsOn, useConsoleSettings } from "../shell/consoleSettings.js";
import "./demoGuide.css";

// One path per person in the room: each step opens the right page (view, section) and says what to show and say.
export const DEMO_PATHS = [
  {
    id: "ceo",
    label: "CEO",
    who: "Chief Executive Officer",
    icon: Crown,
    promise: "The business run by the AI workforce: what the agents delivered today, decisions they prepared for you, customers saved and money recovered.",
    steps: [
      { title: "The AI workforce today", view: "dashboard", section: "overview", say: "Network today › Executive overview: every figure with the agents who delivered it; who is on shift, what they delivered today, and the people, partners and clients they worked with. Click any mission to watch it." },
      { title: "Every service, end to end", view: "services", say: "Services: QNBN's seven service lines and who delivers each stage (agents, QNBN's people, partners' agents, clients). Press Run it now on Enterprise and watch Reem, Basel with Ashghal's agent and Gulf FiberWorks deliver it." },
      { title: "The CEO's morning", view: "dashboard", section: "executive", say: "Network today › CEO: the brief (switch to عربي and press Listen), decisions an agent prepared for you (approve one right on the card), and value delivered this month with the missions behind each figure." },
      { title: "Save a client at risk", view: "dashboard", section: "executive", say: "Customers at risk: hand the save plan to the AI workforce. Lina and Layla review the account, the key account manager gets a task, the client is invited to a service review, Amira checks goodwill and you approve it." },
      { title: "Recover missing revenue", view: "dashboard", section: "executive", say: "Ask the AI workforce › Find and recover missing revenue: Amira takes the findings, Finance approves, the clients are emailed, and the money shows as recovered." },
      { title: "The board pack", view: "dashboard", section: "executive", say: "Prepare the monthly board pack from live data: a QNBN PowerPoint and PDF, written by the AI workforce and emailed to the CEO's office." },
    ],
  },
  {
    id: "cto",
    label: "CTO",
    who: "Chief Technology Officer",
    icon: Cpu,
    promise: "Every risk with the mission taking it down, engineering hours given back, partners managed by agents, and you in control of what they may do.",
    steps: [
      { title: "Risk, and what the agents are doing about it", view: "dashboard", section: "technology", say: "Network today › CTO: the risk index; each driver shows who is taking it down. Hand a driver to the AI workforce and watch the mission start." },
      { title: "Approve a build", view: "dashboard", section: "technology", say: "Decisions for the CTO: an upgrade with Amira's business case (capex, revenue at risk, payback). Approve it: Ziad raises the order and books the contractor, Reem plans the build, Basel gets the permit from Ashghal's agent, Rania tells the clients." },
      { title: "Hours given back, partners and control", view: "dashboard", section: "technology", say: "Engineering work the agents carry, field partners' scorecards (Gulf FiberWorks, civil and MEP contractors, over A2A), and control of the AI workforce: what each agent does alone and what needs a person." },
      { title: "Fix a single point of failure", view: "planning", section: "resilience", say: "Shared-route risk: Offer the fix (the account manager and Lina propose the diverse route) or Build it (survey, Ashghal permit, Gulf FiberWorks, acceptance test)." },
      { title: "Security with Sam", view: "noc", section: "security", say: "Contain starts Sam's NCSA runbook with the SOC; the mission shows who acted and who confirmed." },
    ],
  },
  {
    id: "noc",
    label: "NOC manager",
    who: "Duty NOC manager",
    icon: RadioTower,
    promise: "The AI workforce on shift with you: agents work every alarm, fibre and change with the field, the partners and the clients; you decide.",
    steps: [
      { title: "The AI workforce on shift", view: "noc", section: "workforce", say: "NOC › AI workforce: every agent on shift with the duty NOC manager, what each is doing now, approvals on the cards and hand-offs live." },
      { title: "Cut a trunk", view: "noc", section: "incidents", say: "NOC › Incidents & war room: simulate a cut on a Lusail trunk and Let the agents run it: Yousef leads, Karim sends Gulf FiberWorks, Basel gets the Ashghal permit, Rania updates the clients, Amira tells the CRA." },
      { title: "Triage the alarm storm", view: "noc", section: "alarms", say: "Hundreds of alarms folded into root causes; Let Yousef triage one and watch the ticket, the crew and the client notices follow." },
      { title: "Fix a fibre before it breaks", view: "noc", section: "otdr", say: "Start Live Operations › Ras Laffan route degrading first. Then Fix it before it breaks: Aya confirms the trend, Basel checks permits with Ashghal, Ziad books the crew, you approve and Rania notifies the clients." },
      { title: "Resolve tonight's clash", view: "noc", section: "changes", say: "The calendar finds works on both paths of a critical circuit; Let the agents resolve it: the change owners agree a new window, you approve, the works move and the clients are told." },
      { title: "The handover and the wall", view: "noc", section: "handover", say: "The shift handover with what the AI workforce did this shift, sent on Teams and email; then the NOC video wall with the AI workforce on shift." },
    ],
  },
  {
    id: "planning",
    label: "Network planning",
    who: "Network planning manager",
    icon: MapIcon,
    promise: "Agents that plan, sell and build: business cases, upgrades, demand turned into orders and batches delivered site by site.",
    steps: [
      { title: "A new connection, delivered", view: "planning", section: "design", say: "Connection designer: Lusail central office to Lusail Marina with a diverse route; create the order and watch Reem's delivery mission with Ashghal and Gulf FiberWorks." },
      { title: "Prepare an upgrade", view: "planning", section: "capacity", say: "A cable running out: Prepare the upgrade. Amira builds the business case, Reem designs it, the CTO approves, Ziad books Gulf FiberWorks, Lina tells the operators waiting on it." },
      { title: "Turn demand into orders", view: "planning", section: "rollout", say: "Rollout & demand: pick Al Rayyan and Turn demand into orders. Lina contacts the developer and the operators, Karim books the surveys, opportunities are recorded." },
      { title: "Run a batch with the agents", view: "planning", section: "programmes", say: "Ooredoo's 5G tower links: Run the batch with the agents, site by site in waves, with Ashghal, Gulf FiberWorks and Ooredoo's NOC." },
      { title: "Rescue a late order", view: "planning", section: "orders", say: "Order journey: Let the agents deliver it. Reem chases the blocker, Amira weighs the late-supply credit, the client gets an honest update." },
    ],
  },
  {
    id: "builder",
    label: "Any team",
    who: "Process owners across QNBN",
    icon: PencilRuler,
    promise: "Anyone at QNBN builds a multi-agent process without code: ready templates per service, a co-designer, a safe test run, and agents hired for the job.",
    steps: [
      { title: "A process library per service", view: "designer", say: "Designer › Templates: a ready multi-agent process for each QNBN service and situation, with agents, people, partners, clients and Dynamics 365 steps." },
      { title: "Describe it in a sentence", view: "designer", say: "Describe a process in plain words; the AI co-designer drafts it with parallel branches, waits for replies, time limits with escalation and Dynamics 365 records." },
      { title: "Test it safely", view: "designer", say: "Test run: a simulation, step by step, who acts and what would be sent or written; nothing leaves the building." },
      { title: "One request to the AI Orchestrator", view: "orchestrator", say: "Ask: Ooredoo needs 12 new 5G tower links in Lusail by January. A full plan with Ashghal, Gulf FiberWorks and Dynamics 365 records; watch who waits on whom, then save it as a process." },
    ],
  },
];
/** The presenter's guide: a path for each person in the room, each step a click away (a demo tool: hidden while they are off). */
export default function DemoGuide({ onNavigate }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("ceo");
  const demo = demoToolsOn(useConsoleSettings());
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  if (!demo) return null;
  const current = DEMO_PATHS.find((p) => p.id === path) ?? DEMO_PATHS[0];
  return (
    <>
      <button type="button" className="aur-btn is-ghost dg-open" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <Compass size={15} aria-hidden="true" /> Demo guide
      </button>
      {open && (
        <div className="dg-scrim" role="presentation" onClick={() => setOpen(false)}>
          <aside className="dg-panel" role="dialog" aria-modal="true" aria-label="Demo guide" onClick={(e) => e.stopPropagation()}>
            <header className="dg-head">
              <div>
                <span className="aur-eyebrow">Demo guide</span>
                <h2>A path for each person in the room</h2>
              </div>
              <button type="button" className="dg-close" onClick={() => setOpen(false)} aria-label="Close the demo guide">
                <X size={18} aria-hidden="true" />
              </button>
            </header>
            <div className="dg-roles" role="tablist" aria-label="Who is in the room">
              {DEMO_PATHS.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" role="tab" aria-selected={path === id} className={path === id ? "is-on" : ""} onClick={() => setPath(id)}>
                  <Icon size={15} aria-hidden="true" /> {label}
                </button>
              ))}
            </div>
            <p className="dg-promise">
              <strong>{current.who}:</strong> {current.promise}
            </p>
            <ol className="dg-steps">
              {current.steps.map((s, i) => (
                <li key={`${current.id}-${i}`}>
                  <span className="dg-n">{i + 1}</span>
                  <div>
                    <strong>{s.title}</strong>
                    <p>{s.say}</p>
                  </div>
                  <button
                    type="button"
                    className="aur-btn dg-go"
                    onClick={() => {
                      onNavigate?.(s.view, s.section ?? null);
                      setOpen(false);
                    }}
                    aria-label={`Open: ${s.title}`}
                  >
                    Open <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ol>
          </aside>
        </div>
      )}
    </>
  );
}
