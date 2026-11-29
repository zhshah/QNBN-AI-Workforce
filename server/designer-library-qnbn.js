// QNBN's process library: one ready, multi-agent process for each of QNBN's services and for the situations its people
// meet every week. Each names the AI workforce that runs it (the seven agents and the edition's specialists, by their
// pack keys and refs), the people who decide or act (the pack's contacts), the partners' AI agents reached over A2A and
// the clients it serves, and uses the Designer's steps for side-by-side work, waits, SLA timers and Dynamics 365 records.
// A template opens in the editor as a new, unsaved process; designer-templates.js maps the keys to the installed ones.
import { TELECOM } from "./industry-telecom.js";

/** The gallery's groups: QNBN's service lines first (server/noc/services.js ids), then the work that spans them. */
export const LIBRARY_GROUPS = [
  { id: "ugn", name: "Government (UGN)", blurb: "The Unified Government Network: ministries and agencies" },
  { id: "operators", name: "Operators & 5G backhaul", blurb: "Wholesale fibre for Ooredoo and Vodafone Qatar" },
  { id: "enterprise", name: "Enterprise connectivity", blurb: "P2P, C2C and C2NSE links for businesses" },
  { id: "private", name: "Private networks", blurb: "Campuses for healthcare, real estate, energy and education" },
  { id: "colocation", name: "Colocation & central offices", blurb: "Racks, access and people in QNBN's central offices" },
  { id: "ftth", name: "Homes & buildings (FTTH)", blurb: "Fibre to new buildings, ready for every operator" },
  { id: "international", name: "International capacity (GBI)", blurb: "Subsea capacity through Gulf Bridge International" },
  { id: "network", name: "Network operations", blurb: "Faults, planned works and damage by others" },
  { id: "accounts", name: "Client accounts & billing", blurb: "Reviews, renewals and disputes" },
];

// An SLA timer on a step: not done in time, the escalation goes out and the step carries on.
const sla = (minutes, escalateTo, message) => ({ minutes, escalateTo, message });
const manual = { type: "manual" };
const none = { type: "none" };

const T = [];

T.push({
  key: "ugn-site",
  service: "ugn",
  situation: "New government site",
  value: { text: "Live about 9 working days sooner per site, 14 staff hours returned", days: 9, hours: 14 },
  tags: ["Side by side", "Waits for a reply", "SLA", "Dynamics 365", "Partners over A2A"],
  complexity: 5,
  scenario: {
    name: "New government site on the UGN",
    description: "A ministry needs a new site on the Unified Government Network. Aya plans the route on the network twin, Basel gets Ashghal's road-opening permit while Ziad books Gulf FiberWorks, the duty NOC manager approves the build, Reem agrees the access window with MCIT, Khalid runs the acceptance test and every milestone lands in Dynamics 365.",
    leadAgent: "frontoffice",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "aya", title: "Plan the route on the network twin", question: "Which central office and spare fibres can serve the new government site, is there a diverse path, and how many metres of new duct does it need?", capture: "Route plan", next: "s2" },
      { id: "s2", type: "d365record", agent: "frontoffice", title: "Open the build in Dynamics 365", op: "create", table: "workorder", fields: { title: "New UGN site for MCIT", description: "{Route plan}", worktype: "Civil works, cabling and splicing", site: "New government site", client: "ACC-MCIT" }, capture: "Site work order", next: "s3" },
      { id: "s3", type: "parallel", agent: "frontoffice", title: "Permit and crew, side by side", branches: ["s4", "s5"], join: "all", next: "s6" },
      { id: "s4", type: "partner", agent: "basel", partner: "ashghal-permits", title: "Get Ashghal's road-opening permit", message: "QNBN is connecting a new Unified Government Network site: {Route plan}. Which road-opening permit can you issue, from which date, and with what conditions (traffic management, working hours)?", capture: "Road permit", next: "join", sla: sla(120, "c_ashghal_engineer", "Ashghal's permit agent has not answered about the new UGN site for two hours: please help us get the road-opening permit.") },
      { id: "s5", type: "partner", agent: "ziad", partner: "gulf-fiberworks", title: "Book the civil works and splicing crew", message: "Please book a civil works and splicing crew for a new government site: {Route plan}. Confirm the earliest start, the crew and your work order number.", capture: "Crew booking", next: "join" },
      { id: "s6", type: "approval", agent: "ziad", title: "Approve the build of the new UGN site", op: "po.approve", amount: 48000, signOff: true, detail: "Civil works, cabling and splicing by Gulf FiberWorks: {Crew booking}. Permit: {Road permit}.", next: "s7", otherwise: "s14", sla: sla(60, "finance", "The build approval for the new UGN site has waited an hour: please remind the duty NOC manager.") },
      { id: "s7", type: "email", agent: "frontoffice", to: "c_mcit", subject: "Your new government site: plan and dates", message: "Dear {recipient},\n\nYour new site on the Unified Government Network is planned and approved.\nRoute: {Route plan}\nAshghal's permit: {Road permit}\nOur contractor: {Crew booking}\n\nPlease reply with the access window and the site contact for the build team.\n\n{agent}, QNBN Service Delivery", next: "s8" },
      { id: "s8", type: "wait", agent: "frontoffice", title: "Wait for MCIT's access window", for: "reply", from: "s7", timeoutMinutes: 1440, capture: "MCIT reply", next: "s9", timeout: "s13" },
      { id: "s9", type: "human", agent: "transport", to: "c_duty_engineer", title: "Run the acceptance test at the new site", message: "Bidirectional OTDR at 1310 and 1550 nm and insertion loss against the link budget on the new government site. Crew: {Crew booking}. Access: {MCIT reply} {Access window}. Work order: {Site work order link}", dueMinutes: 2880, channel: null, capture: "Acceptance results", next: "s10", otherwise: "s14", sla: sla(2880, "c_noc_manager", "The acceptance test at the new UGN site is two days late.") },
      { id: "s10", type: "d365record", agent: "frontoffice", title: "Close the build in Dynamics 365", op: "update", table: "workorder", match: { field: "title", value: "New UGN site for MCIT" }, fields: { status: "Completed", description: "Acceptance: {Acceptance results}" }, capture: "Build closed", next: "s11" },
      { id: "s11", type: "email", agent: "frontoffice", to: "c_mcit", subject: "Your new government site is ready for service", message: "Dear {recipient},\n\nYour new site is connected and tested: {Acceptance results}.\n\nIt is ready for your equipment today. The service desk (800 7626) answers 24/7.\n\n{agent}, QNBN Service Delivery", next: "s12" },
      { id: "s12", type: "end", status: "completed", summary: "New UGN site live for MCIT: {Acceptance results}" },
      { id: "s13", type: "call", agent: "frontoffice", contact: "c_mcit", title: "Agree the access window with MCIT", goal: "Agree the access window and the site contact for the build team at MCIT's new government site.", facts: "Route: {Route plan}\nPermit: {Road permit}\nCrew: {Crew booking}", script: "Say you are calling from QNBN Service Delivery about the new UGN site.\nAsk for an access window this week and the site contact.", outcomes: [{ label: "Window agreed", next: "s9" }, { label: "Not yet", next: "s14" }], capture: ["Access window"], noAnswer: "s14", partner: null, behaviour: "A busy programme manager: agrees next Sunday from 08:00 and names the site's facilities supervisor." },
      { id: "s14", type: "end", status: "needs_attention", summary: "The new UGN site needs Noor Al-Jaber, the key account manager" },
    ],
  },
});

T.push({
  key: "operator-towers",
  service: "operators",
  situation: "Operator 5G tower batch",
  value: { text: "About 3 weeks off a 12-tower batch, 40 staff hours returned", days: 15, hours: 40 },
  tags: ["Side by side", "Weekly updates", "SLA", "Dynamics 365", "Partners over A2A"],
  complexity: 5,
  scenario: {
    name: "Operator 5G tower batch: plan, permit, build and hand over",
    description: "Ooredoo orders a batch of 12 tower links for its 5G roll-out. Aya plans every tower on the network twin, Basel gets Ashghal's permits while Ziad books Gulf FiberWorks' crews, the duty NOC manager approves the build, Reem agrees the cut-over nights with Ooredoo's NOC agent over A2A and updates Ooredoo every week until all 12 are live, and every step is logged in Dynamics 365.",
    leadAgent: "frontoffice",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "aya", title: "Plan the 12 tower links", question: "For Ooredoo's batch of 12 new 5G towers: which central office and spare fibres serve each tower, which need new duct, and which have a diverse path?", capture: "Tower plan", next: "s2" },
      { id: "s2", type: "d365record", agent: "lina", title: "Record the order in Dynamics 365", op: "create", table: "opportunity", fields: { name: "Ooredoo 5G batch: 12 tower links", description: "{Tower plan}", estimatedvalue: "453600", stepname: "Ordered", client: "ACC-OOREDOO" }, capture: "Batch order", next: "s3" },
      { id: "s3", type: "parallel", agent: "frontoffice", title: "Permits and crews, side by side", branches: ["s4", "s5"], join: "all", next: "s6" },
      { id: "s4", type: "partner", agent: "basel", partner: "ashghal-permits", title: "Get Ashghal's permits for the new duct", message: "QNBN is connecting 12 new Ooredoo 5G towers: {Tower plan}. Which road-opening permits can you issue for the towers that need new duct, from which dates, and with what conditions?", capture: "Tower permits", next: "join", sla: sla(120, "c_ashghal_engineer", "Ashghal's permits for Ooredoo's 12 towers have waited two hours: please help.") },
      { id: "s5", type: "partner", agent: "ziad", partner: "gulf-fiberworks", title: "Book the crews in three waves", message: "Please book civil works and splicing crews for Ooredoo's 12 new 5G towers in three waves of four: {Tower plan}. Confirm the crews, the dates of each wave and your work order numbers.", capture: "Crew plan", next: "join" },
      { id: "s6", type: "approval", agent: "ziad", title: "Approve the build of 12 tower links", op: "po.approve", amount: 186000, signOff: true, detail: "Crews: {Crew plan}. Permits: {Tower permits}.", next: "s7", otherwise: "s17", sla: sla(60, "finance", "The build approval for Ooredoo's tower batch has waited an hour.") },
      { id: "s7", type: "d365record", agent: "ziad", title: "Raise the batch work order", op: "create", table: "workorder", fields: { title: "Ooredoo 5G batch: build 12 tower links", description: "Crews: {Crew plan}\nPermits: {Tower permits}", worktype: "Civil works and splicing", site: "12 Ooredoo 5G towers", client: "ACC-OOREDOO", vendor: "Gulf FiberWorks" }, capture: "Batch work order", next: "s8" },
      { id: "s8", type: "partner", agent: "frontoffice", partner: "ooredoo-noc", title: "Agree the cut-over nights with Ooredoo's NOC", message: "QNBN will connect your 12 new 5G towers in three waves: {Crew plan}. Which nights suit your cut-over for each wave, and who is your contact on site?", capture: "Cut-over nights", next: "s9" },
      { id: "s9", type: "email", agent: "lina", to: "c_ooredoo", subject: "Your 12 tower links: plan and dates", message: "Dear {recipient},\n\nYour batch of 12 tower links is planned and approved.\nPlan: {Tower plan}\nPermits: {Tower permits}\nCrews: {Crew plan}\nCut-over nights agreed with your NOC: {Cut-over nights}\n\nYou will hear from us every week until all 12 are live.\n\n{agent}, QNBN Wholesale", next: "s10" },
      { id: "s10", type: "wait", agent: "frontoffice", title: "A week of building", for: "time", minutes: 10080, next: "s11" },
      { id: "s11", type: "data", agent: "aya", title: "Check the batch's progress", question: "How many of Ooredoo's 12 tower links are built, spliced and OTDR-tested, and is any wave late?", capture: "Batch progress", next: "s12" },
      { id: "s12", type: "email", agent: "frontoffice", to: "c_ooredoo", subject: "Weekly update: your 12 tower links", message: "Dear {recipient},\n\nThis week on your batch: {Batch progress}\n\nThe next update comes in a week.\n\n{agent}, QNBN Service Delivery", next: "s13" },
      { id: "s13", type: "decide", agent: "frontoffice", title: "All 12 live?", question: "Are all 12 of Ooredoo's tower links built, tested and handed over?", routes: [{ label: "All live", when: "Every tower link passed its OTDR acceptance test and was handed over", next: "s14" }, { label: "Still building", when: "Any tower link is still being built or tested", next: "s10" }], capture: "Batch status" },
      { id: "s14", type: "d365record", agent: "ziad", title: "Close the batch work order", op: "update", table: "workorder", match: { field: "title", value: "Ooredoo 5G batch: build 12 tower links" }, fields: { status: "Completed", description: "{Batch progress}" }, capture: "Batch closed", next: "s15" },
      { id: "s15", type: "email", agent: "lina", to: "c_ooredoo", subject: "All 12 tower links are live", message: "Dear {recipient},\n\nAll 12 tower links of your 5G batch are built, tested and handed over: {Batch progress}.\n\nThank you for the smooth cut-over nights with your NOC.\n\n{agent}, QNBN Wholesale", next: "s16" },
      { id: "s16", type: "end", status: "completed", summary: "Ooredoo's 12 tower links are live: {Batch progress}" },
      { id: "s17", type: "end", status: "needs_attention", summary: "The build was not approved: Lina takes the batch back to Ooredoo with the account manager" },
    ],
  },
});

T.push({
  key: "enterprise-p2p",
  service: "enterprise",
  situation: "Enterprise P2P link",
  value: { text: "Quote the same day, live about 10 working days sooner", days: 10, hours: 9 },
  tags: ["Waits for a reply", "Follow-up call", "SLA", "Dynamics 365", "Partners over A2A"],
  complexity: 4,
  scenario: {
    name: "Enterprise P2P link: quote to activation",
    description: "Dukhan Bank asks for a point-to-point link between its head office and its disaster-recovery site. Aya checks feasibility, Amira prices it from the CRA-approved tariff, Lina sends the quote and calls when the bank is quiet, Ziad books the splicing with Gulf FiberWorks, Khalid runs the acceptance test, and the opportunity moves from quoted to won in Dynamics 365.",
    leadAgent: "lina",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "aya", title: "Check feasibility", question: "Is there spare fibre and a diverse path between Dukhan Bank's head office in West Bay and its disaster-recovery site, what is the radial distance band, and how much new build is needed?", capture: "Feasibility", next: "s2" },
      { id: "s2", type: "data", agent: "finance", title: "Price it from the tariff", question: "Price an E2E P2P link (R-02, two fibres) for Dukhan Bank from the CRA-approved tariff for this distance band: {Feasibility}. Give the set-up and the monthly charge in QAR.", capture: "Quote", next: "s3" },
      { id: "s3", type: "d365record", agent: "lina", title: "Open the opportunity in Dynamics 365", op: "create", table: "opportunity", fields: { name: "Dukhan Bank: P2P link head office to DR site", description: "Feasibility: {Feasibility}\nQuote: {Quote}", estimatedvalue: "75600", stepname: "Quoted", client: "ACC-DUKHAN" }, capture: "P2P opportunity", next: "s4" },
      { id: "s4", type: "email", agent: "lina", to: "c_dukhan", subject: "Your point-to-point link: feasibility and quote", message: "Dear {recipient},\n\nGood news: the link between your head office and your disaster-recovery site is feasible.\n{Feasibility}\n\nOur quote from the CRA-approved tariff: {Quote}\n\nReply to accept and we will book the build; the lead time is about 30 working days.\n\n{agent}, QNBN Enterprise Sales", next: "s5" },
      { id: "s5", type: "wait", agent: "lina", title: "Wait for the bank's answer", for: "reply", from: "s4", timeoutMinutes: 4320, capture: "Bank reply", next: "s6", timeout: "s13" },
      { id: "s6", type: "decide", agent: "lina", title: "Accepted?", question: "Has Dukhan Bank accepted the quote for its point-to-point link? Its reply: {Bank reply}", routes: [{ label: "Accepted", when: "The bank accepts the quote or asks to go ahead", next: "s7" }, { label: "Needs changes", when: "The bank asks for another price, route or date", next: "s14" }], capture: "Bank answer" },
      { id: "s7", type: "d365record", agent: "lina", title: "Mark the opportunity won", op: "update", table: "opportunity", match: { field: "name", value: "Dukhan Bank: P2P link head office to DR site" }, fields: { stepname: "Won", description: "Accepted: {Bank answer}" }, capture: "P2P won", next: "s8" },
      { id: "s8", type: "partner", agent: "ziad", partner: "gulf-fiberworks", title: "Book the splicing", message: "Please book splicing for a new point-to-point link for Dukhan Bank, head office to its disaster-recovery site: {Feasibility}. Confirm the date, the crew and your work order number.", capture: "Splicing booking", next: "s9", sla: sla(120, "c_procurement", "Gulf FiberWorks has not confirmed the splicing for Dukhan Bank's link in two hours.") },
      { id: "s9", type: "human", agent: "transport", to: "c_duty_engineer", title: "Run the acceptance test on the new link", message: "Bidirectional OTDR at 1310 and 1550 nm and insertion loss against the link budget on Dukhan Bank's new P2P link. Splicing: {Splicing booking}.", dueMinutes: 2880, channel: null, capture: "Acceptance results", next: "s10", otherwise: "s15", sla: sla(2880, "c_noc_manager", "The acceptance test on Dukhan Bank's link is two days late.") },
      { id: "s10", type: "d365record", agent: "lina", title: "Record the activation", op: "create", table: "note", fields: { subject: "Dukhan Bank P2P link activated", notetext: "{Acceptance results}" }, regarding: { table: "opportunity", id: "{P2P opportunity}" }, capture: "Activation note", next: "s11" },
      { id: "s11", type: "email", agent: "lina", to: "c_dukhan", subject: "Your point-to-point link is live", message: "Dear {recipient},\n\nYour link between the head office and the disaster-recovery site is live and tested: {Acceptance results}.\n\nThe service desk (800 7626) answers 24/7.\n\n{agent}, QNBN Enterprise Sales", next: "s12" },
      { id: "s12", type: "end", status: "completed", summary: "Dukhan Bank's P2P link is live: {Acceptance results}" },
      { id: "s13", type: "call", agent: "lina", contact: "c_dukhan", title: "Follow up on the quote", goal: "Find out whether Dukhan Bank accepts the quote for its point-to-point link, and what would help it decide.", facts: "Feasibility: {Feasibility}\nQuote: {Quote}", script: "Say you are calling from QNBN about the quote sent three days ago.\nAsk whether the bank wants to go ahead.", outcomes: [{ label: "Accepted", next: "s7" }, { label: "Needs changes", next: "s14" }], capture: ["Bank feedback"], noAnswer: "s14", partner: null, behaviour: "The head of IT infrastructure: likes the price and agrees to go ahead." },
      { id: "s14", type: "human", agent: "lina", to: "c_account_manager", title: "Rework the P2P offer with Dukhan Bank", message: "The bank asked for changes or did not answer: {Bank answer} {Bank feedback}. Agree the changes with the bank and tell Lina.", dueMinutes: 2880, channel: null, capture: "Account manager note", next: "s15", otherwise: "s15" },
      { id: "s15", type: "end", status: "needs_attention", summary: "Noor Al-Jaber, the key account manager, takes over Dukhan Bank's link" },
    ],
  },
});

T.push({
  key: "private-campus",
  service: "private",
  situation: "Private campus network",
  value: { text: "About 2 weeks sooner, 30 staff hours returned per campus", days: 10, hours: 30 },
  tags: ["Three teams side by side", "SLA", "Dynamics 365", "Partners over A2A"],
  complexity: 5,
  scenario: {
    name: "Private campus network: design, build and hand over",
    description: "Hamad Medical Corporation wants a private fibre network across a hospital campus. Aya designs the ring on the network twin; Basel (Ashghal's permits), Ziad (Gulf FiberWorks' crews) and Yousef (Kahramaa's power plans) then work side by side; the duty NOC manager approves, Khalid tests every link, Lina keeps HMC informed, and the deal and the build are tracked in Dynamics 365.",
    leadAgent: "lina",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "aya", title: "Design the campus ring", question: "Design a private dark-fibre ring across Hamad Medical Corporation's campus: which central office and spare fibres serve it, how many buildings, which diverse paths exist and how many metres of new duct are needed?", capture: "Campus design", next: "s2" },
      { id: "s2", type: "d365record", agent: "lina", title: "Open the opportunity in Dynamics 365", op: "create", table: "opportunity", fields: { name: "HMC campus private network", description: "{Campus design}", estimatedvalue: "420000", stepname: "Design", client: "ACC-HMC" }, capture: "Campus opportunity", next: "s3" },
      { id: "s3", type: "parallel", agent: "frontoffice", title: "Permits, crews and power, side by side", branches: ["s4", "s5", "s6"], join: "all", next: "s7" },
      { id: "s4", type: "partner", agent: "basel", partner: "ashghal-permits", title: "Permits for the campus ducts", message: "QNBN will build a private fibre ring on Hamad Medical Corporation's campus: {Campus design}. Which road-opening permits are needed at the campus entrances, from which dates and with what conditions?", capture: "Campus permits", next: "join", sla: sla(240, "c_ashghal_engineer", "Ashghal's permits for HMC's campus have waited four hours.") },
      { id: "s5", type: "partner", agent: "ziad", partner: "gulf-fiberworks", title: "Book the campus build crews", message: "Please book civil works, cabling and splicing crews for a private fibre ring on Hamad Medical Corporation's campus: {Campus design}. Hospital rules: no noisy work near the wards before 08:00. Confirm the crews, the dates and your work order number.", capture: "Campus crews", next: "join" },
      { id: "s6", type: "partner", agent: "operations", partner: "kahramaa-grid", title: "Check the campus power during the build", message: "QNBN will build a private fibre network on Hamad Medical Corporation's campus over the next three weeks. Are planned power outages scheduled at the campus or its substation, and when would mains be back?", capture: "Power check", next: "join" },
      { id: "s7", type: "approval", agent: "ziad", title: "Approve the campus build", op: "po.approve", amount: 310000, signOff: true, detail: "Crews: {Campus crews}. Permits: {Campus permits}. Power: {Power check}.", next: "s8", otherwise: "s14" },
      { id: "s8", type: "email", agent: "lina", to: "c_hmc", subject: "Your private campus network: design and plan", message: "Dear {recipient},\n\nYour private fibre ring is designed and approved.\nDesign: {Campus design}\nPermits: {Campus permits}\nBuild: {Campus crews}\nPower on the campus during the works: {Power check}\n\nWe will tell you before any work near the wards.\n\n{agent}, QNBN Private Networks", next: "s9" },
      { id: "s9", type: "d365record", agent: "ziad", title: "Raise the build work order", op: "create", table: "workorder", fields: { title: "HMC campus private network build", description: "Crews: {Campus crews}\nPermits: {Campus permits}\nPower: {Power check}", worktype: "Private network build", site: "Hamad Medical Corporation campus", client: "ACC-HMC", vendor: "Gulf FiberWorks" }, capture: "Campus work order", next: "s10" },
      { id: "s10", type: "human", agent: "transport", to: "c_duty_engineer", title: "Test every link of the campus ring", message: "Bidirectional OTDR and insertion loss on every link of HMC's campus ring, both directions of the ring. Build: {Campus crews}.", dueMinutes: 4320, channel: null, capture: "Campus acceptance", next: "s11", otherwise: "s14", sla: sla(4320, "c_noc_manager", "The acceptance tests on HMC's campus ring are three days late.") },
      { id: "s11", type: "d365record", agent: "lina", title: "Mark the opportunity won", op: "update", table: "opportunity", match: { field: "name", value: "HMC campus private network" }, fields: { stepname: "Won", description: "Accepted: {Campus acceptance}" }, capture: "Campus won", next: "s12" },
      { id: "s12", type: "email", agent: "lina", to: "c_hmc", subject: "Your private campus network is ready", message: "Dear {recipient},\n\nEvery link of your campus ring is built and tested: {Campus acceptance}.\n\nIt is ready for your equipment, and the service desk (800 7626) answers 24/7.\n\n{agent}, QNBN Private Networks", next: "s13" },
      { id: "s13", type: "end", status: "completed", summary: "HMC's private campus network is live: {Campus acceptance}" },
      { id: "s14", type: "end", status: "needs_attention", summary: "The campus build needs Noor Al-Jaber, the key account manager" },
    ],
  },
});

T.push({
  key: "colocation-access",
  service: "colocation",
  situation: "Colocation access",
  value: { text: "Access booked within the hour instead of the next day", days: 1, hours: 3 },
  tags: ["AI decision", "Waits for a reply", "SLA", "Dynamics 365"],
  complexity: 3,
  scenario: {
    name: "Colocation: a client's engineers into a central office",
    description: "Vodafone Qatar asks to send two engineers to its rack in the Lusail central office. Sam checks their clearance on the access list, Layla gets Peter Mwangi to book an escorted slot within the hour (the duty NOC manager hears if not), Vodafone confirms by text, Amira bills the escort and the visit is logged in Dynamics 365.",
    leadAgent: "concierge",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "it", title: "Check the engineers' clearance", question: "Are Vodafone Qatar's named engineers on the central office access list with valid security clearance, and is Vodafone's colocated rack in the Lusail central office?", capture: "Clearance check", next: "s2" },
      { id: "s2", type: "decide", agent: "it", title: "Cleared?", question: "Can Vodafone Qatar's engineers be given escorted access to the Lusail central office?", routes: [{ label: "Cleared", when: "Every named engineer is on the access list with valid clearance", next: "s3" }, { label: "Not cleared", when: "An engineer is missing from the list or a clearance has expired", next: "s12" }], capture: "Clearance decision" },
      { id: "s3", type: "human", agent: "concierge", to: "c_co_facilities", title: "Book an escorted slot at the Lusail central office", message: "Vodafone Qatar's engineers need escorted access to their rack at the Lusail central office. {Clearance check}. Book a slot and an escort, and reply with the time.", dueMinutes: 60, channel: null, capture: "Access slot", next: "s4", otherwise: "s13", sla: sla(60, "c_noc_manager", "Vodafone Qatar's access slot at the Lusail central office is still not booked after an hour.") },
      { id: "s4", type: "d365record", agent: "concierge", title: "Log the visit in Dynamics 365", op: "create", table: "task", fields: { subject: "Escort Vodafone Qatar's engineers at the Lusail central office", description: "{Access slot}\n{Clearance check}", scheduledend: "{Access slot}", client: "ACC-VODAFONE" }, capture: "Escort task", next: "s5" },
      { id: "s5", type: "sms", agent: "concierge", to: "c_vodafone", message: "QNBN: access to the Lusail central office is booked for your engineers: {Access slot}. Bring QIDs; Peter Mwangi escorts. Reply YES to confirm. {agent}", next: "s6" },
      { id: "s6", type: "wait", agent: "concierge", title: "Wait for Vodafone to confirm", for: "reply", from: "s5", timeoutMinutes: 240, capture: "Vodafone reply", next: "s7", timeout: "s11" },
      { id: "s7", type: "human", agent: "concierge", to: "c_co_facilities", title: "Confirm the visit is over and the rack is closed", message: "When Vodafone Qatar's engineers leave the Lusail central office, confirm the rack is closed and note what they did.", dueMinutes: 480, channel: null, capture: "Visit report", next: "s8", otherwise: "s13" },
      { id: "s8", type: "d365record", agent: "concierge", title: "Close the visit in Dynamics 365", op: "create", table: "note", fields: { subject: "Vodafone Qatar's visit to the Lusail central office", notetext: "{Visit report}" }, regarding: { table: "task", id: "{Escort task}" }, capture: "Visit note", next: "s9" },
      { id: "s9", type: "task", agent: "finance", title: "Bill the escorted access", detail: "Escorted access at the Lusail central office for Vodafone Qatar, per the colocation tariff: {Visit report}", next: "s10" },
      { id: "s10", type: "end", status: "completed", summary: "Vodafone Qatar's visit to the Lusail central office done: {Visit report}" },
      { id: "s11", type: "call", agent: "concierge", contact: "c_vodafone", title: "Confirm the access slot", goal: "Confirm that Vodafone Qatar's engineers will use the access slot at the Lusail central office: {Access slot}.", facts: "Slot: {Access slot}\nClearance: {Clearance check}", script: "Say you are calling from the QNBN service desk about the access slot.\nAsk them to confirm the time and the engineers' names.", outcomes: [{ label: "Confirmed", next: "s7" }, { label: "Needs another slot", next: "s3" }], capture: [], noAnswer: "s13", partner: null, behaviour: "Vodafone's network operations duty manager: confirms the slot and names the two engineers." },
      { id: "s12", type: "email", agent: "concierge", to: "c_vodafone", subject: "Access to the Lusail central office: what we need", message: "Dear {recipient},\n\nBefore your engineers can enter the Lusail central office we need: {Clearance check}\n\nReply with the missing details and we will book the slot at once.\n\n{agent}, QNBN Service Desk (24/7)", next: "s13" },
      { id: "s13", type: "end", status: "needs_attention", summary: "Vodafone Qatar's access needs Peter Mwangi or the duty NOC manager" },
    ],
  },
});

T.push({
  key: "ftth-building",
  service: "ftth",
  situation: "FTTH building connection",
  value: { text: "Ready for operators about a week sooner per building", days: 6, hours: 11 },
  tags: ["Side by side", "Same facts to every operator", "SLA", "Dynamics 365", "Partners over A2A"],
  complexity: 4,
  scenario: {
    name: "FTTH: connect a new residential building",
    description: "Msheireb Properties hands over a new residential tower. Aya finds the nearest street cabinet with spare GPON ports, Basel gets the permit for the lead-in duct while Ziad books Gulf FiberWorks, Msheireb confirms access to the telecom room, Khalid tests the riser, and Rania tells Ooredoo and Vodafone the same facts at the same time that the building is ready to sell, with Dynamics 365 tracking it all.",
    leadAgent: "frontoffice",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "aya", title: "Find the nearest splitter cabinet", question: "For Msheireb Properties' new residential tower in Msheireb Downtown: which street cabinet has spare GPON splitter ports, how long is the lead-in duct, and which central office serves it?", capture: "Building plan", next: "s2" },
      { id: "s2", type: "d365record", agent: "frontoffice", title: "Open the building in Dynamics 365", op: "create", table: "workorder", fields: { title: "FTTH: Msheireb residential tower", description: "{Building plan}", worktype: "Lead-in, riser and splitter", site: "Msheireb Downtown", client: "ACC-MSHEIREB" }, capture: "Building work order", next: "s3" },
      { id: "s3", type: "parallel", agent: "frontoffice", title: "Permit and crew, side by side", branches: ["s4", "s5"], join: "all", next: "s6" },
      { id: "s4", type: "partner", agent: "basel", partner: "ashghal-permits", title: "Permit for the lead-in duct", message: "QNBN will lay a fibre lead-in duct to a new residential tower in Msheireb Downtown: {Building plan}. Which permit can you issue, from which date and with what conditions?", capture: "Lead-in permit", next: "join", sla: sla(240, "c_ashghal_engineer", "Ashghal's permit for the Msheireb lead-in has waited four hours.") },
      { id: "s5", type: "partner", agent: "ziad", partner: "gulf-fiberworks", title: "Book the lead-in and riser cabling", message: "Please book a crew for a lead-in duct, riser cabling and splitter at a new residential tower in Msheireb Downtown: {Building plan}. Confirm the dates and your work order number.", capture: "Cabling booking", next: "join" },
      { id: "s6", type: "human", agent: "frontoffice", to: "c_msheireb", title: "Confirm access to the building's telecom room", message: "QNBN's crew ({Cabling booking}) needs access to the new tower's telecom room and riser. Please confirm the dates and who lets them in.", dueMinutes: 1440, channel: null, capture: "Telecom room access", next: "s7", otherwise: "s14", sla: sla(1440, "c_account_manager", "Msheireb Properties has not confirmed access to the telecom room for a day.") },
      { id: "s7", type: "human", agent: "transport", to: "c_duty_engineer", title: "Test the riser and the splitter", message: "OTDR on the lead-in and every riser fibre, and the splitter losses, at Msheireb's new tower. Access: {Telecom room access}.", dueMinutes: 2880, channel: null, capture: "Riser test", next: "s8", otherwise: "s14" },
      { id: "s8", type: "d365record", agent: "frontoffice", title: "Close the building's work order", op: "update", table: "workorder", match: { field: "title", value: "FTTH: Msheireb residential tower" }, fields: { status: "Completed", description: "{Riser test}" }, capture: "Building closed", next: "s9" },
      { id: "s9", type: "parallel", agent: "rania", title: "Tell both operators at the same time", branches: ["s10", "s11"], join: "all", next: "s12" },
      { id: "s10", type: "email", agent: "rania", to: "c_ooredoo", subject: "A new building is ready for FTTH in Msheireb Downtown", message: "Dear {recipient},\n\nMsheireb Properties' new residential tower is connected to QNBN's GPON network and tested: {Riser test}.\n\nYou can order ports for its residents from today. Every operator receives this notice at the same time.\n\n{agent}, QNBN Client Communications", next: "join" },
      { id: "s11", type: "email", agent: "rania", to: "c_vodafone", subject: "A new building is ready for FTTH in Msheireb Downtown", message: "Dear {recipient},\n\nMsheireb Properties' new residential tower is connected to QNBN's GPON network and tested: {Riser test}.\n\nYou can order ports for its residents from today. Every operator receives this notice at the same time.\n\n{agent}, QNBN Client Communications", next: "join" },
      { id: "s12", type: "email", agent: "frontoffice", to: "c_msheireb", subject: "Your building is connected", message: "Dear {recipient},\n\nYour new tower is connected and tested, and both operators can now sell fibre to its residents.\n\nThank you for the access to the telecom room.\n\n{agent}, QNBN Service Delivery", next: "s13" },
      { id: "s13", type: "end", status: "completed", summary: "Msheireb's residential tower is ready for FTTH: {Riser test}" },
      { id: "s14", type: "end", status: "needs_attention", summary: "The building needs Noor Al-Jaber, the key account manager" },
    ],
  },
});

T.push({
  key: "gbi-capacity",
  service: "international",
  situation: "International capacity (GBI)",
  value: { text: "Offer the same day instead of a week, live about 2 weeks sooner", days: 12, hours: 16 },
  tags: ["Waits for replies", "Side by side", "Dynamics 365", "Follow-up calls"],
  complexity: 5,
  scenario: {
    name: "International capacity: 100G to Mumbai over GBI",
    description: "Microsoft needs a 100G wavelength from Doha to Mumbai. Aya checks spare capacity on GBI's east segment, Lina reserves it with GBI's subsea NOC and calls when they are quiet, Amira prices it and the duty NOC manager approves the offer, Microsoft accepts, then Yousef patches the landing-station cross-connect while GBI lights the wavelength, Khalid tests it end to end and the deal moves to won in Dynamics 365.",
    leadAgent: "lina",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "aya", title: "Check spare capacity on GBI", question: "How much spare capacity does GBI's east segment (Doha to Oman and India) have for a 100G wavelength to Mumbai, and which port at the Doha cable landing station is free?", capture: "GBI capacity", next: "s2" },
      { id: "s2", type: "email", agent: "lina", to: "c_gbi_noc", subject: "Please hold a 100G wavelength Doha to Mumbai", message: "Dear {recipient},\n\nPlease hold a 100G wavelength from Doha to Mumbai for Microsoft for 30 days: {GBI capacity}.\n\nReply with the reservation reference and the earliest ready-for-service date.\n\n{agent}, QNBN Wholesale", next: "s3" },
      { id: "s3", type: "wait", agent: "lina", title: "Wait for GBI's reservation", for: "reply", from: "s2", timeoutMinutes: 720, capture: "GBI reservation", next: "s4", timeout: "s17" },
      { id: "s4", type: "data", agent: "finance", title: "Price the wavelength", question: "Price a 100G wavelength Doha to Mumbai on GBI for a three-year term for Microsoft: the monthly charge and the set-up in QAR, with the margin over GBI's cost. GBI: {GBI reservation} {Reservation reference}", capture: "Wavelength price", next: "s5" },
      { id: "s5", type: "d365record", agent: "lina", title: "Open the opportunity in Dynamics 365", op: "create", table: "opportunity", fields: { name: "Microsoft: 100G Doha to Mumbai over GBI", description: "{GBI capacity}\n{Wavelength price}", estimatedvalue: "480000", stepname: "Proposal", client: "ACC-MSFT" }, capture: "Wavelength opportunity", next: "s6" },
      { id: "s6", type: "approval", agent: "finance", title: "Approve the wavelength offer", op: "rate.change", amount: null, signOff: true, detail: "{Wavelength price}", next: "s7", otherwise: "s16" },
      { id: "s7", type: "email", agent: "lina", to: "c_microsoft", subject: "Your 100G wavelength to Mumbai: our offer", message: "Dear {recipient},\n\nWe can give you a 100G wavelength from Doha to Mumbai over Gulf Bridge International's subsea network.\nCapacity: {GBI capacity}\nOffer: {Wavelength price}\n\nReply to accept and we will light it; the capacity is held for 30 days.\n\n{agent}, QNBN Wholesale", next: "s8" },
      { id: "s8", type: "wait", agent: "lina", title: "Wait for Microsoft's answer", for: "reply", from: "s7", timeoutMinutes: 4320, capture: "Microsoft reply", next: "s9", timeout: "s18" },
      { id: "s9", type: "decide", agent: "lina", title: "Accepted?", question: "Has Microsoft accepted the offer for the 100G wavelength to Mumbai? Its reply: {Microsoft reply}", routes: [{ label: "Accepted", when: "Microsoft accepts or asks to go ahead", next: "s10" }, { label: "Not now", when: "Microsoft declines or asks to wait", next: "s16" }], capture: "Microsoft answer" },
      { id: "s10", type: "parallel", agent: "lina", title: "Cross-connect and light it, side by side", branches: ["s11", "s12"], join: "all", next: "s13" },
      { id: "s11", type: "task", agent: "operations", title: "Patch the cross-connect at the landing station", detail: "Doha cable landing station: patch the free port to Microsoft's rack. {GBI capacity}", next: "join" },
      { id: "s12", type: "email", agent: "lina", to: "c_gbi_noc", subject: "Please light the 100G wavelength for Microsoft", message: "Dear {recipient},\n\nMicrosoft has accepted: please light the reserved 100G wavelength from Doha to Mumbai and send the circuit ID.\n\n{agent}, QNBN Wholesale", next: "join" },
      { id: "s13", type: "human", agent: "transport", to: "c_duty_engineer", title: "Test the wavelength end to end", message: "Test the new 100G wavelength from the Doha landing station to Mumbai with GBI's NOC and record the results.", dueMinutes: 2880, channel: null, capture: "Wavelength test", next: "s14", otherwise: "s16" },
      { id: "s14", type: "d365record", agent: "lina", title: "Mark the opportunity won", op: "update", table: "opportunity", match: { field: "name", value: "Microsoft: 100G Doha to Mumbai over GBI" }, fields: { stepname: "Won", description: "Live: {Wavelength test}" }, capture: "Wavelength won", next: "s15" },
      { id: "s15", type: "email", agent: "lina", to: "c_microsoft", subject: "Your 100G wavelength to Mumbai is live", message: "Dear {recipient},\n\nYour wavelength from Doha to Mumbai is live and tested: {Wavelength test}.\n\nThe service desk (800 7626) answers 24/7.\n\n{agent}, QNBN Wholesale", next: "s19" },
      { id: "s16", type: "end", status: "needs_attention", summary: "Microsoft's wavelength needs the wholesale manager" },
      { id: "s17", type: "call", agent: "lina", contact: "c_gbi_noc", title: "Chase the reservation with GBI", goal: "Get GBI's subsea NOC to confirm the reservation of a 100G wavelength from Doha to Mumbai for Microsoft.", facts: "Capacity: {GBI capacity}", script: "Say you are calling from QNBN Wholesale about this morning's reservation request.\nAsk for the reference and the ready-for-service date.", outcomes: [{ label: "Reserved", next: "s4" }, { label: "No capacity", next: "s16" }], capture: ["Reservation reference"], noAnswer: "s16", partner: null, behaviour: "GBI's subsea NOC duty manager: confirms the reservation and gives a reference." },
      { id: "s18", type: "call", agent: "lina", contact: "c_microsoft", title: "Follow up on the offer", goal: "Find out whether Microsoft accepts the offer for a 100G wavelength from Doha to Mumbai.", facts: "Offer: {Wavelength price}", script: "Say you are calling from QNBN Wholesale about the offer sent three days ago.\nAsk whether Microsoft wants to go ahead.", outcomes: [{ label: "Accepted", next: "s10" }, { label: "Not now", next: "s16" }], capture: [], noAnswer: "s16", partner: null, behaviour: "Microsoft's datacenter network operations lead: accepts and asks for the circuit ID when it is ready." },
      { id: "s19", type: "end", status: "completed", summary: "Microsoft's 100G wavelength to Mumbai is live: {Wavelength test}" },
    ],
  },
});

T.push({
  key: "fibre-cut",
  service: "network",
  situation: "Fibre cut",
  value: { text: "Restored about 2 hours sooner, every client told within 15 minutes", days: 0, hours: 12 },
  tags: ["Three teams side by side", "SLA", "Runs another process", "Dynamics 365", "Partners over A2A"],
  complexity: 5,
  scenario: {
    name: "Fibre cut: restore, keep everyone told, recover the cost",
    description: "A cable is cut. Aya works out who is hit, then three teams work side by side: Yousef gets Gulf FiberWorks' crew moving and Karim brings Khalid to site; Basel finds the permit holder through Ashghal and stops the digging; Rania tells the Ministry of Interior and agrees the reroute with Ooredoo's NOC while Amira notifies the CRA. When service is back the case closes in Dynamics 365 and the cost-recovery claim starts as its own process.",
    leadAgent: "operations",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "aya", title: "Who is hit, and how badly", question: "Which cable is cut, how many services are down, which are on their diverse route, and which critical government and health circuits must be restored first?", capture: "Impact", next: "s2" },
      { id: "s2", type: "d365record", agent: "operations", title: "Open the major incident case", op: "create", table: "case", fields: { title: "Major incident: fibre cut", description: "{Impact}", prioritycode: "High", kind: "Major incident" }, capture: "Incident case", next: "s3" },
      { id: "s3", type: "parallel", agent: "operations", title: "Restore, protect and tell, side by side", branches: ["s4", "s6", "s8"], join: "all", next: "s11" },
      { id: "s4", type: "partner", agent: "operations", partner: "gulf-fiberworks", title: "Send the nearest splicing crew", message: "QNBN has a fibre cut: {Impact}. Dispatch your nearest splicing crew with a fusion splicer and an OTDR, critical fibres first, and confirm the ETA and the work order.", capture: "Crew ETA", next: "s5", sla: sla(30, "c_noc_manager", "No splicing crew is confirmed 30 minutes after the cut.") },
      { id: "s5", type: "sms", agent: "transport", to: "c_duty_engineer", message: "QNBN NOC: fibre cut. {Impact}. Gulf FiberWorks crew: {Crew ETA}. Please meet them on site with the route records. {agent}", next: "join" },
      { id: "s6", type: "partner", agent: "basel", partner: "ashghal-permits", title: "Find who was digging and get an emergency permit", message: "QNBN's cable is cut by excavation: {Impact}. Which permit holder is working there, and can you issue an emergency excavation permit for our repair crew now?", capture: "Permit holder", next: "s7" },
      { id: "s7", type: "email", agent: "basel", to: "c_civil_contractor", subject: "Stop digging near QNBN's fibre", message: "Dear {recipient},\n\nThe excavation under {Permit holder} has cut QNBN's fibre. Please stop work within 5 metres of our duct, secure the trench and keep the site as it is for our splicing crew.\n\n{agent}, QNBN Permits & Third-Party Damage", next: "join" },
      { id: "s8", type: "email", agent: "rania", to: "c_moi", subject: "Fibre cut: your circuits and our plan", message: "Dear {recipient},\n\nA third-party excavation cut one of our cables at {time}. Your critical circuits are restored first: {Impact}.\n\nWe will update you every 30 minutes until your service is back.\n\n{agent}, QNBN Client Communications", next: "s9", sla: sla(15, "c_noc_manager", "The Ministry of Interior has not had the first notice 15 minutes after the cut.") },
      { id: "s9", type: "partner", agent: "rania", partner: "ooredoo-noc", title: "Agree the reroute with Ooredoo's NOC", message: "QNBN has a fibre cut: {Impact}. Which of your sites ride this cable, and how much traffic can you move to your own paths until we restore?", capture: "Ooredoo reroute", next: "s10" },
      { id: "s10", type: "partner", agent: "finance", partner: "cra-reporting", title: "Notify the CRA of the major incident", message: "QNBN notifies a major incident: a fibre cut by third-party excavation. {Impact}. Critical government and health circuits are restored first; we will update you every 4 hours.", capture: "CRA reference", next: "join" },
      { id: "s11", type: "human", agent: "transport", to: "c_duty_engineer", title: "Confirm service is restored", message: "Confirm every fibre is spliced and the OTDR traces are clean. Crew: {Crew ETA}.", dueMinutes: 360, channel: null, capture: "Restoration report", next: "s12", otherwise: "s16", sla: sla(360, "c_noc_manager", "Service is not confirmed restored 6 hours after the cut.") },
      { id: "s12", type: "d365record", agent: "operations", title: "Close the incident case", op: "update", table: "case", match: { field: "title", value: "Major incident: fibre cut" }, fields: { statuscode: "Resolved", description: "Impact: {Impact}\nCrew: {Crew ETA}\nPermit holder: {Permit holder}\nOoredoo: {Ooredoo reroute}\nCRA: {CRA reference}\nRestored: {Restoration report}" }, capture: "Case closed", next: "s13" },
      { id: "s13", type: "email", agent: "rania", to: "c_moi", subject: "Your circuits are restored", message: "Dear {recipient},\n\nEvery circuit affected by the cut is restored and tested: {Restoration report}.\n\nThe reason-for-outage report follows within five working days.\n\n{agent}, QNBN Client Communications", next: "s14" },
      { id: "s14", type: "subprocess", agent: "finance", title: "Start the cost-recovery claim", scenario: "Third-party damage claim: recover the cost", inputs: { "Permit holder": "{Permit holder}", "Restoration report": "{Restoration report}" }, capture: "Claim", next: "s15" },
      { id: "s15", type: "end", status: "completed", summary: "Fibre cut restored: {Restoration report}. Claim: {Claim}" },
      { id: "s16", type: "end", status: "needs_attention", summary: "Restoration not confirmed: the duty NOC manager takes over" },
    ],
  },
});

T.push({
  key: "planned-works",
  service: "network",
  situation: "Planned works",
  value: { text: "Every client told in minutes, 6 staff hours returned per change", days: 1, hours: 6 },
  tags: ["AI decision", "Same facts to every client", "Waits for the window", "SLA", "Dynamics 365"],
  complexity: 5,
  scenario: {
    name: "Planned works: agree the window, tell every client, work safely",
    description: "Fibre has to be moved for a road project. Aya lists every client on the section, Kahramaa's agent confirms no power works clash, the duty NOC manager approves the change window, Rania tells Ooredoo, Vodafone and the Ministry of Interior the same facts at the same time, Ooredoo's NOC moves its traffic, Khalid does the works inside the window and everyone hears when it is done.",
    leadAgent: "operations",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "aya", title: "Who rides the section", question: "Which clients and circuits ride the fibre section to be moved, which are protected, and what would a 4-hour night window affect?", capture: "Affected clients", next: "s2" },
      { id: "s2", type: "partner", agent: "operations", partner: "kahramaa-grid", title: "Check for power works in the window", message: "QNBN plans fibre works next Tuesday from 01:00 to 05:00 near the Lusail central office. Are any planned power outages scheduled there in that window?", capture: "Power check", next: "s3" },
      { id: "s3", type: "decide", agent: "operations", title: "Is the window clear?", question: "Is the proposed window clear of power works, exam centres, state events and critical client activity? {Power check}", routes: [{ label: "Clear", when: "Nothing clashes with the window", next: "s4" }, { label: "Clash", when: "Power works or a critical client activity fall in the window", next: "s20" }], capture: "Window check" },
      { id: "s4", type: "approval", agent: "operations", title: "Approve the change window", op: "bms.control", amount: null, signOff: true, detail: "Affected: {Affected clients}. Power: {Power check}.", next: "s5", otherwise: "s20" },
      { id: "s5", type: "d365record", agent: "operations", title: "Log the change in Dynamics 365", op: "create", table: "case", fields: { title: "Planned works: fibre diversion", description: "{Affected clients}", prioritycode: "Normal", kind: "Planned works" }, capture: "Works case", next: "s6" },
      { id: "s6", type: "parallel", agent: "rania", title: "Tell every client at the same time", branches: ["s7", "s8", "s9"], join: "all", next: "s10" },
      { id: "s7", type: "email", agent: "rania", to: "c_ooredoo", subject: "Planned works: fibre diversion next Tuesday 01:00-05:00", message: "Dear {recipient},\n\nAt Ashghal's request QNBN will move one of its fibre sections next Tuesday from 01:00 to 05:00. Your circuits on it: {Affected clients}.\n\nProtected circuits stay up on their diverse route. We will tell you when the works are done.\n\n{agent}, QNBN Client Communications", next: "join" },
      { id: "s8", type: "email", agent: "rania", to: "c_vodafone", subject: "Planned works: fibre diversion next Tuesday 01:00-05:00", message: "Dear {recipient},\n\nAt Ashghal's request QNBN will move one of its fibre sections next Tuesday from 01:00 to 05:00. Your circuits on it: {Affected clients}.\n\nProtected circuits stay up on their diverse route. We will tell you when the works are done.\n\n{agent}, QNBN Client Communications", next: "join" },
      { id: "s9", type: "email", agent: "rania", to: "c_moi", subject: "Planned works: fibre diversion next Tuesday 01:00-05:00", message: "Dear {recipient},\n\nAt Ashghal's request QNBN will move one of its fibre sections next Tuesday from 01:00 to 05:00. Your circuits on it: {Affected clients}.\n\nProtected circuits stay up on their diverse route. We will tell you when the works are done.\n\n{agent}, QNBN Client Communications", next: "join" },
      { id: "s10", type: "partner", agent: "operations", partner: "ooredoo-noc", title: "Move Ooredoo's traffic before the works", message: "QNBN moves a fibre section next Tuesday from 01:00 to 05:00: {Affected clients}. Please move your traffic on it to your own paths by 00:45 and confirm.", capture: "Ooredoo traffic plan", next: "s11" },
      { id: "s11", type: "wait", agent: "operations", title: "Wait for the works window", for: "time", minutes: 2880, next: "s12" },
      { id: "s12", type: "human", agent: "transport", to: "c_duty_engineer", title: "Move the fibre inside the window", message: "Carry out the diversion between 01:00 and 05:00, then OTDR every moved fibre. Ooredoo: {Ooredoo traffic plan}.", dueMinutes: 240, channel: null, capture: "Works report", next: "s13", otherwise: "s20", sla: sla(240, "c_noc_manager", "The works are running past their 4-hour window.") },
      { id: "s13", type: "d365record", agent: "operations", title: "Close the works case", op: "update", table: "case", match: { field: "title", value: "Planned works: fibre diversion" }, fields: { statuscode: "Resolved", description: "{Works report}" }, capture: "Works closed", next: "s14" },
      { id: "s14", type: "parallel", agent: "rania", title: "Tell everyone it is done", branches: ["s15", "s16", "s17"], join: "all", next: "s18" },
      { id: "s15", type: "email", agent: "rania", to: "c_ooredoo", subject: "Planned works complete", message: "Dear {recipient},\n\nThe fibre diversion is complete and tested: {Works report}. Your traffic can move back.\n\n{agent}, QNBN Client Communications", next: "join" },
      { id: "s16", type: "email", agent: "rania", to: "c_vodafone", subject: "Planned works complete", message: "Dear {recipient},\n\nThe fibre diversion is complete and tested: {Works report}.\n\n{agent}, QNBN Client Communications", next: "join" },
      { id: "s17", type: "email", agent: "rania", to: "c_moi", subject: "Planned works complete", message: "Dear {recipient},\n\nThe fibre diversion is complete and tested: {Works report}.\n\n{agent}, QNBN Client Communications", next: "join" },
      { id: "s18", type: "end", status: "completed", summary: "Planned works done inside the window: {Works report}" },
      { id: "s20", type: "end", status: "needs_attention", summary: "The change window needs the duty NOC manager: {Window check}" },
    ],
  },
});

T.push({
  key: "service-review",
  service: "accounts",
  situation: "Quarterly service review",
  value: { text: "Review pack ready in minutes, 8 staff hours returned per client", days: 3, hours: 8 },
  tags: ["Waits for a reply", "AI decision", "Dynamics 365", "Person in the loop"],
  complexity: 4,
  scenario: {
    name: "Quarterly service review with a client",
    description: "Every quarter the Ministry of Communications and IT gets a review. Amira pulls the SLA figures and credits, Aya flags single-path sites and ageing cables, Rania sends the invitation and calls if MCIT is quiet, Noor Al-Jaber holds the meeting, and the minutes and any resilience proposal from Lina are recorded in Dynamics 365.",
    leadAgent: "finance",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "finance", title: "The quarter's figures", question: "For MCIT this quarter: availability against the SLA, P1 and P2 incidents with their restoration times, orders delivered late, service credits paid and open tickets.", capture: "Quarter figures", next: "s2" },
      { id: "s2", type: "data", agent: "aya", title: "Risks on MCIT's routes", question: "Which of MCIT's sites are on a single path, which of their cables show rising OTDR loss, and what would a diverse route cost?", capture: "Network risks", next: "s3" },
      { id: "s3", type: "d365record", agent: "finance", title: "Prepare the review in Dynamics 365", op: "create", table: "task", fields: { subject: "Quarterly service review with MCIT", description: "Figures: {Quarter figures}\nRisks: {Network risks}", scheduledend: "Next week", client: "ACC-MCIT" }, capture: "Review task", next: "s4" },
      { id: "s4", type: "email", agent: "rania", to: "c_mcit", subject: "Your quarterly service review with QNBN", message: "Dear {recipient},\n\nYour quarterly service review is ready.\nThe quarter: {Quarter figures}\nWhat we see on your routes: {Network risks}\n\nPlease reply with a time next week that suits you; Noor Al-Jaber, your key account manager, will lead it.\n\n{agent}, QNBN Client Communications", next: "s5" },
      { id: "s5", type: "wait", agent: "rania", title: "Wait for MCIT to choose a time", for: "reply", from: "s4", timeoutMinutes: 2880, capture: "MCIT reply", next: "s6", timeout: "s11" },
      { id: "s6", type: "human", agent: "finance", to: "c_account_manager", title: "Hold the review meeting with MCIT", message: "Lead MCIT's quarterly review ({MCIT reply} {Review time}). Figures: {Quarter figures}. Risks: {Network risks}. Note the actions agreed.", dueMinutes: 10080, channel: null, capture: "Review actions", next: "s7", otherwise: "s12" },
      { id: "s7", type: "d365record", agent: "finance", title: "Record the minutes", op: "create", table: "note", fields: { subject: "MCIT quarterly review: minutes", notetext: "{Review actions}", client: "ACC-MCIT" }, capture: "Minutes", next: "s8" },
      { id: "s8", type: "decide", agent: "finance", title: "A proposal to make?", question: "Do the review's actions call for a resilience or upgrade proposal to MCIT? {Review actions}", routes: [{ label: "Proposal", when: "Single-path sites or repeated incidents need a diverse route or an upgrade", next: "s9" }, { label: "No proposal", when: "The service met the SLA and no risk needs action", next: "s10" }], capture: "Proposal decision" },
      { id: "s9", type: "d365record", agent: "lina", title: "Open the proposal in Dynamics 365", op: "create", table: "opportunity", fields: { name: "MCIT: diverse routes for single-path sites", description: "{Network risks}\n{Review actions}", estimatedvalue: "96000", stepname: "Proposal", client: "ACC-MCIT" }, capture: "Proposal opportunity", next: "s10" },
      { id: "s10", type: "end", status: "completed", summary: "MCIT's quarterly review done: {Review actions}" },
      { id: "s11", type: "call", agent: "rania", contact: "c_mcit", title: "Agree a time for the review", goal: "Agree a time next week for MCIT's quarterly service review with Noor Al-Jaber.", facts: "Figures: {Quarter figures}", script: "Say you are calling from QNBN about the quarterly review invitation.\nOffer Sunday or Tuesday morning.", outcomes: [{ label: "Time agreed", next: "s6" }, { label: "Later", next: "s12" }], capture: ["Review time"], noAnswer: "s12", partner: null, behaviour: "MCIT's programme manager: picks Tuesday at 10:00 and asks for the incident list in advance." },
      { id: "s12", type: "end", status: "needs_attention", summary: "MCIT's review needs Noor Al-Jaber, the key account manager" },
    ],
  },
});

T.push({
  key: "renewal-risk",
  service: "accounts",
  situation: "Renewal at risk",
  value: { text: "Renewals at risk caught four months ahead, 10 staff hours returned", days: 0, hours: 10 },
  tags: ["Starts from Dynamics 365", "AI decision", "SLA", "Person in the loop"],
  complexity: 4,
  scenario: {
    name: "Renewal at risk: save the account",
    description: "For each framework agreement whose renewal notice falls in the next 120 days, Aya checks the client's availability and complaints and Amira judges whether the renewal is at risk. If it is, Lina opens a save plan in Dynamics 365, Noor Al-Jaber meets the client's sponsor within three days, the duty NOC manager approves the retention offer and the client gets it in writing.",
    leadAgent: "finance",
    trigger: { type: "record", record: { source: "contracts", filters: [{ field: "noticeBy", op: "within_next", value: "120" }], every: 1440, max: 3, armed: false } },
    subject: { type: "record", source: "contracts", recordId: null },
    industry: "telecom",
    steps: [
      { id: "s1", type: "data", agent: "aya", title: "Check the client's experience", question: "For {record.Client} ({record}): availability against the SLA, incidents and open complaints in the last 90 days, and anything that went wrong that their sponsor will remember.", capture: "Risk signals", next: "s2" },
      { id: "s2", type: "decide", agent: "finance", title: "Is the renewal at risk?", question: "Is the renewal of {record} at risk, given {Risk signals}?", routes: [{ label: "At risk", when: "Availability below the SLA, repeated P1 or P2 incidents, or open complaints", next: "s3" }, { label: "Healthy", when: "The service met the SLA and there are no open complaints", next: "s9" }], capture: "Renewal risk" },
      { id: "s3", type: "d365record", agent: "lina", title: "Open a save plan in Dynamics 365", op: "create", table: "opportunity", fields: { name: "Save plan: {record}", description: "{Renewal risk reason}\n{Risk signals}", estimatedvalue: "{record.Monthly value (QAR)}", stepname: "Save plan", client: "{record.Client}" }, capture: "Save plan", next: "s4" },
      { id: "s4", type: "human", agent: "lina", to: "c_account_manager", title: "Meet {record.Client}'s sponsor", message: "{Renewal risk reason}. Meet the client's sponsor within three days, hear what would keep them and agree the terms of a renewal.", dueMinutes: 4320, channel: null, capture: "Client feedback", next: "s5", otherwise: "s10", sla: sla(4320, "finance", "The sponsor meeting for {record} has not happened in three days.") },
      { id: "s5", type: "approval", agent: "finance", title: "Approve the retention offer", op: "rate.change", amount: null, signOff: true, detail: "{Client feedback}", next: "s6", otherwise: "s10" },
      { id: "s6", type: "d365record", agent: "lina", title: "Update the save plan", op: "update", table: "opportunity", match: { field: "name", value: "Save plan: {record}" }, fields: { stepname: "Offer sent", description: "{Client feedback}" }, capture: "Offer recorded", next: "s7" },
      { id: "s7", type: "email", agent: "lina", to: "record", subject: "Your renewal with QNBN", message: "Dear {recipient},\n\nThank you for meeting us. As agreed: {Client feedback}\n\nYour agreement {record} reaches its renewal notice date on {record.Notice by}. Your account manager will send the renewal papers this week.\n\n{agent}, QNBN Commercial", next: "s8" },
      { id: "s8", type: "end", status: "completed", summary: "Save plan for {record}: offer sent" },
      { id: "s9", type: "end", status: "completed", summary: "{record}: healthy, renewal on track" },
      { id: "s10", type: "end", status: "needs_attention", summary: "{record}: the retention needs the commercial director" },
    ],
  },
});

T.push({
  key: "billing-dispute",
  service: "accounts",
  situation: "Billing dispute",
  value: { text: "Disputes settled in days, not weeks; 5 staff hours returned each", days: 10, hours: 5 },
  tags: ["AI decision", "Waits for a reply", "SLA", "Dynamics 365"],
  complexity: 4,
  scenario: {
    name: "Billing dispute: investigate, agree and credit",
    description: "A client disputes an invoice. Layla acknowledges it, Amira opens the dispute case in Dynamics 365 and checks every charge against the circuits' dates, the tariff and the SLA credits, then either credits it once the duty NOC manager approves or explains the charge; if the client still disagrees within five working days, Noor Al-Jaber reviews it with them before it could reach the CRA.",
    leadAgent: "finance",
    trigger: manual,
    subject: { type: "record", source: "invoices", recordId: null },
    industry: "telecom",
    steps: [
      { id: "s1", type: "email", agent: "concierge", to: "record", subject: "We have your billing dispute on {record}", message: "Dear {recipient},\n\nWe have your dispute on invoice {record} for {record.Period}. Our billing team is checking every charge and will reply within three working days. Nothing is due on the disputed amount meanwhile.\n\n{agent}, QNBN Service Desk (24/7)", next: "s2" },
      { id: "s2", type: "d365record", agent: "finance", title: "Open the dispute case", op: "create", table: "case", fields: { title: "Billing dispute: {record}", description: "{record.Client} disputes {record} for {record.Period}: {record.Balance (QAR)} open.", prioritycode: "Normal", client: "{record.Client}", kind: "Billing dispute" }, capture: "Dispute case", next: "s3" },
      { id: "s3", type: "data", agent: "finance", title: "Check every charge", question: "For invoice {record} of {record.Client}: does every charge match the circuits' activation and cease dates, the approved tariff and the SLA credits due for {record.Period}?", capture: "Charge check", next: "s4" },
      { id: "s4", type: "decide", agent: "finance", title: "Is a credit due?", question: "Given {Charge check}, is a credit due to {record.Client} on {record}?", routes: [{ label: "Credit due", when: "A charge is wrong or an SLA credit was not applied", next: "s5" }, { label: "Charge correct", when: "Every charge matches the records and the tariff", next: "s9" }], capture: "Dispute finding" },
      { id: "s5", type: "approval", agent: "finance", title: "Approve the credit note", op: "fee.waive", amount: null, signOff: true, detail: "{Dispute finding reason}", next: "s6", otherwise: "s9" },
      { id: "s6", type: "d365record", agent: "finance", title: "Resolve the dispute case", op: "update", table: "case", match: { field: "title", value: "Billing dispute: {record}" }, fields: { statuscode: "Resolved", description: "Credit note approved: {Dispute finding reason}" }, capture: "Dispute resolved", next: "s7" },
      { id: "s7", type: "email", agent: "finance", to: "record", subject: "Your billing dispute on {record}: credit note", message: "Dear {recipient},\n\nYou were right: {Dispute finding reason}\n\nA credit note for the difference follows today and will show on your next invoice.\n\n{agent}, QNBN Billing", next: "s8" },
      { id: "s8", type: "end", status: "completed", summary: "Dispute on {record} settled with a credit note" },
      { id: "s9", type: "email", agent: "finance", to: "record", subject: "Your billing dispute on {record}: our findings", message: "Dear {recipient},\n\nWe checked every charge on {record}: {Charge check}\n\nIf you still disagree, reply within five working days and your key account manager will review it with you.\n\n{agent}, QNBN Billing", next: "s10" },
      { id: "s10", type: "wait", agent: "finance", title: "Five working days for a reply", for: "reply", from: "s9", timeoutMinutes: 7200, capture: "Client reply", next: "s11", timeout: "s13" },
      { id: "s11", type: "human", agent: "finance", to: "c_account_manager", title: "Review the dispute with {record.Client}", message: "{record.Client} still disagrees with {record}: {Client reply}. Our check: {Charge check}. Review it with them and agree the outcome. Case: {Dispute case link}", dueMinutes: 4320, channel: null, capture: "Joint review", next: "s12", otherwise: "s15", sla: sla(4320, "c_regulatory", "The dispute on {record} is unresolved after the joint review window: it may be referred to the CRA.") },
      { id: "s12", type: "d365record", agent: "finance", title: "Close the dispute after the review", op: "update", table: "case", match: { field: "title", value: "Billing dispute: {record}" }, fields: { statuscode: "Resolved", description: "Joint review: {Joint review}" }, capture: "Dispute closed", next: "s14" },
      { id: "s13", type: "d365record", agent: "finance", title: "Close the dispute: no reply", op: "update", table: "case", match: { field: "title", value: "Billing dispute: {record}" }, fields: { statuscode: "Resolved", description: "No reply within five working days: the charge stands. {Charge check}" }, capture: "Dispute lapsed", next: "s14" },
      { id: "s14", type: "end", status: "completed", summary: "Dispute on {record} closed" },
      { id: "s15", type: "end", status: "needs_attention", summary: "The dispute on {record} needs Hessa Al-Kubaisi, regulatory affairs" },
    ],
  },
});

T.push({
  key: "damage-claim",
  service: "network",
  situation: "Third-party damage claim",
  value: { text: "Claims raised the same week, more of the repair cost recovered", days: 20, hours: 7 },
  tags: ["Waits for a reply", "AI decision", "SLA", "Dynamics 365", "Partners over A2A"],
  complexity: 4,
  scenario: {
    name: "Third-party damage claim: recover the cost",
    description: "When a contractor damages QNBN's cable, Basel asks Ashghal's agent who held the permit, Amira totals the repair and the service credits, the duty NOC manager approves the claim, the contractor gets it in writing with seven days to answer, and if it is disputed Ashghal's project engineer is asked to enforce the permit conditions. The claim case lives in Dynamics 365.",
    leadAgent: "basel",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "partner", agent: "basel", partner: "ashghal-permits", title: "Who held the permit?", message: "QNBN's cable was damaged by excavation. Which permit holder was working at the location, under which permit, and were the permit's conditions near QNBN's duct followed?", capture: "Permit holder", next: "s2" },
      { id: "s2", type: "data", agent: "finance", title: "Total the cost", question: "What did the repair cost: crew hours, splices, spare cable, the emergency permit and the service credits paid to clients for this damage?", capture: "Repair cost", next: "s3" },
      { id: "s3", type: "d365record", agent: "basel", title: "Open the claim case", op: "create", table: "case", fields: { title: "Cost recovery: damage by {Permit holder}", description: "{Repair cost}", prioritycode: "Normal", kind: "Cost recovery" }, capture: "Claim case", next: "s4" },
      { id: "s4", type: "approval", agent: "finance", title: "Approve the claim", op: "charge.post", amount: null, signOff: true, detail: "Claim against {Permit holder}: {Repair cost}", next: "s5", otherwise: "s11" },
      { id: "s5", type: "email", agent: "basel", to: "c_civil_contractor", subject: "Claim for damage to QNBN's fibre", message: "Dear {recipient},\n\nDuring the works under {Permit holder}, QNBN's fibre was damaged. The cost of the repair and the service credits we paid: {Repair cost}.\n\nPlease confirm within seven days that you accept the claim, or tell us why not. Photos, OTDR traces and the permit record are available on request.\n\n{agent}, QNBN Permits & Third-Party Damage", next: "s6" },
      { id: "s6", type: "wait", agent: "basel", title: "Seven days for the contractor's answer", for: "reply", from: "s5", timeoutMinutes: 10080, capture: "Contractor reply", next: "s7", timeout: "s9" },
      { id: "s7", type: "decide", agent: "basel", title: "Accepted?", question: "Has the contractor accepted the claim for the damage to QNBN's fibre? Their reply: {Contractor reply}", routes: [{ label: "Accepted", when: "The contractor accepts the claim or offers to pay", next: "s8" }, { label: "Disputed", when: "The contractor disputes the claim or the amount", next: "s9" }], capture: "Contractor answer" },
      { id: "s8", type: "d365record", agent: "basel", title: "Settle the claim case", op: "update", table: "case", match: { field: "title", value: "Cost recovery: damage by {Permit holder}" }, fields: { statuscode: "Resolved", description: "Settled: {Contractor answer} {Ashghal ruling}" }, capture: "Claim settled", next: "s10" },
      { id: "s9", type: "human", agent: "basel", to: "c_ashghal_engineer", title: "Ask Ashghal to enforce the permit conditions", message: "The contractor under {Permit holder} has not accepted QNBN's claim for damage to its fibre: {Repair cost}. Please review the permit conditions and tell us your ruling.", dueMinutes: 4320, channel: "email", capture: "Ashghal ruling", next: "s8", otherwise: "s11", sla: sla(4320, "c_regulatory", "Ashghal has not ruled on the damage claim against {Permit holder} in three days.") },
      { id: "s10", type: "end", status: "completed", summary: "Claim against {Permit holder} settled: {Repair cost}" },
      { id: "s11", type: "end", status: "needs_attention", summary: "The claim against {Permit holder} needs the legal team" },
    ],
  },
});

T.push({
  key: "joiner-access",
  service: "colocation",
  situation: "New joiner's access to a central office",
  value: { text: "Ready on day one instead of the second week", days: 6, hours: 5 },
  tags: ["Side by side", "SLA", "Dynamics 365", "Person in the loop"],
  complexity: 3,
  scenario: {
    name: "New joiner: central office access on day one",
    description: "A new field engineer joins. Hana records the start date, then Sam sets up named accounts with multi-factor authentication while Peter Mwangi prepares the badge and the safety induction, side by side; Daniel Okoye signs off the access rights, and the duty NOC manager hears that the new joiner can enter the Lusail central office on day one, with every step logged in Dynamics 365.",
    leadAgent: "hr",
    trigger: manual,
    subject: none,
    industry: "telecom",
    steps: [
      { id: "s1", type: "task", agent: "hr", title: "Record the new joiner and the start date", detail: "New field engineer for the North & Lusail zone. Day one: next Sunday 07:00 at the Lusail central office.", next: "s2" },
      { id: "s2", type: "parallel", agent: "hr", title: "Accounts and badge, side by side", branches: ["s3", "s5"], join: "all", next: "s7" },
      { id: "s3", type: "task", agent: "it", title: "Create named accounts with MFA", detail: "NMS read-only, the fibre test system, GIS and the field app; multi-factor authentication through the jump host.", next: "s4" },
      { id: "s4", type: "d365record", agent: "it", title: "Log the accounts for review", op: "create", table: "task", fields: { subject: "Review the new joiner's access rights", description: "Accounts created: NMS read-only, fibre test system, GIS, field app. MFA on.", scheduledend: "Before day one" }, capture: "Access review task", next: "join" },
      { id: "s5", type: "human", agent: "hr", to: "c_co_facilities", title: "Prepare the badge and the safety induction", message: "A new field engineer starts next Sunday 07:00 at the Lusail central office. Prepare the access badge and book the safety induction (confined spaces, the summer midday work ban).", dueMinutes: 2880, channel: null, capture: "Badge", next: "s6", otherwise: "s6", sla: sla(1440, "c_noc_manager", "The new joiner's badge is not ready a day before the deadline.") },
      { id: "s6", type: "d365record", agent: "hr", title: "Log the badge", op: "create", table: "task", fields: { subject: "Badge and induction for the new joiner", description: "{Badge}", status: "Completed" }, capture: "Badge task", next: "join" },
      { id: "s7", type: "human", agent: "it", to: "c_soc_analyst", title: "Sign off the access rights", message: "Review the new joiner's accounts and central office badge ({Badge}) and sign off the security briefing.", dueMinutes: 1440, channel: null, capture: "Security sign-off", next: "s8", otherwise: "s10", sla: sla(1440, "c_noc_manager", "The new joiner's access rights are not signed off and day one is near.") },
      { id: "s8", type: "email", agent: "hr", to: "c_noc_manager", subject: "Your new field engineer is ready for day one", message: "Dear {recipient},\n\nYour new field engineer is ready: named accounts with MFA, the badge ({Badge}) and the security sign-off ({Security sign-off}).\n\nDay one: next Sunday 07:00 at the Lusail central office.\n\n{agent}, QNBN Workforce", next: "s9" },
      { id: "s9", type: "end", status: "completed", summary: "New joiner ready for day one: {Security sign-off}" },
      { id: "s10", type: "end", status: "needs_attention", summary: "The new joiner's access needs Daniel Okoye, the SOC lead" },
    ],
  },
});

// ---------- who works on each process ----------
const PACK_AGENTS = { ...Object.fromEntries(Object.entries(TELECOM.agents).map(([key, a]) => [key, a.name])), ...Object.fromEntries(TELECOM.specialists.map((s) => [s.ref, s.name])) };
const PACK_PEOPLE = Object.fromEntries(TELECOM.contacts.map((c) => [c.key, c]));
const OWN = "Qatar National Broadband Network";
/** The partners' AI agents the library reaches over A2A (server/agent-mesh.js ids), by the short name people use. */
export const PARTNER_NAMES = { "ashghal-permits": "Ashghal", "gulf-fiberworks": "Gulf FiberWorks", "kahramaa-grid": "Kahramaa", "cra-reporting": "the CRA", "ooredoo-noc": "Ooredoo's NOC", "vodafone-noc": "Vodafone's NOC" };
// People of partner organisations (contractors, authorities, GBI): partners, not clients, by the name people use.
const PARTNER_PEOPLE = { c_splicing_lead: "Gulf FiberWorks", c_mep_contractor: "Gulf MEP Services", c_civil_contractor: "Al Waab Civil Contracting", c_ashghal_engineer: "Ashghal", c_gbi_noc: "GBI", c_cra: "the CRA", c_new_vendor: "Doha Fibre Civil Works" };
const clientName = (c) => /\(([^)]{2,6})\)\s*$/.exec(c.organisation ?? "")?.[1] ?? c.organisation;

/**
 * Who a library process involves, by the pack's names: { agents: [{ ref, name }], people: [{ key, name, role }],
 * partners: [{ id, name, a2a, person }], customers: [{ key, name, organisation, person }]. Approvals count the duty NOC
 * manager, who decides QNBN's spend and change windows.
 */
export function involvedIn(scenario) {
  const steps = scenario?.steps ?? [];
  const agents = [...new Set([scenario?.leadAgent, ...steps.flatMap((s) => [s.agent, s.sla?.escalateTo])].filter((k) => PACK_AGENTS[k]))].map((ref) => ({ ref, name: PACK_AGENTS[ref] }));
  const keys = new Set(steps.flatMap((s) => [s.to, s.contact, s.partner?.contact, s.sla?.escalateTo].filter((k) => typeof k === "string" && PACK_PEOPLE[k])));
  if (steps.some((s) => s.type === "approval")) keys.add("c_noc_manager");
  const people = [];
  const partners = [];
  const customers = [];
  const partnerAt = (name) => partners.find((p) => p.name === name);
  for (const id of new Set(steps.filter((s) => s.type === "partner").map((s) => s.partner))) if (PARTNER_NAMES[id] && !partnerAt(PARTNER_NAMES[id])) partners.push({ id, name: PARTNER_NAMES[id], a2a: true, person: null });
  for (const key of keys) {
    const c = PACK_PEOPLE[key];
    if (c.organisation === OWN) people.push({ key, name: c.name, role: c.role });
    else if (PARTNER_PEOPLE[key]) {
      const known = partnerAt(PARTNER_PEOPLE[key]);
      if (known) known.person = c.name;
      else partners.push({ id: key, name: PARTNER_PEOPLE[key], a2a: false, person: c.name });
    } else customers.push({ key, name: clientName(c), organisation: c.organisation, person: c.name });
  }
  if (!customers.length && (scenario?.subject?.type === "record" || scenario?.trigger?.type === "record")) customers.push({ key: "record", name: "the client on the record", organisation: null, person: null });
  return { agents, people, partners, customers };
}

/** The library: { key, group, situation, value, tags, complexity, scenario, involved } in the gallery's order. */
export function qnbnLibrary() {
  const order = new Map(LIBRARY_GROUPS.map((g, i) => [g.id, i]));
  return T.map((t, i) => ({ ...structuredClone(t), group: LIBRARY_GROUPS.find((g) => g.id === t.service), involved: involvedIn(t.scenario), order: i }))
    .sort((a, b) => order.get(a.service) - order.get(b.service) || a.order - b.order)
    .map(({ order: _o, ...t }) => t);
}

export const LIBRARY_KEYS = T.map((t) => t.key);

