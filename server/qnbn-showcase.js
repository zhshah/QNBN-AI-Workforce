// QNBN's showcase in the scenario library (the Telecommunications edition): eleven stories where AI agents and people
// deliver together. Three start with a client: their representative calls, texts, writes on WhatsApp or emails QNBN's
// service desk (server/service-desk.js), and the AI Orchestrator plans the work with the agents, the people who approve
// and act, and the partners. Eight start with an employee who gives the AI Orchestrator a piece of work: the commercial
// director, facilities, the duty NOC manager, the network planning manager, the CTO and the CEO. Each sample is
// built from the client's live records (their real circuits, tickets and people), so what runs is real, not a script.
import { hotelClock } from "./clock.js";
import { representativesOf } from "./crm-people.js";
import { industry } from "./industry.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { qnbn } from "./qnbn.js";

const hhmmAgo = (minutes) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(Date.now() - minutes * 60_000));
const dayOf = (ms) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", weekday: "long", day: "numeric", month: "long" }).format(new Date(ms));

/** A client's primary representative (the one QNBN's CRM names first). */
function primaryOf(clientId) {
  const reps = representativesOf(clientId);
  const r = reps.find((x) => x.primary) ?? reps[0];
  return r ? { key: `rep:${r.id}`, name: r.name, first: r.name.split(" ")[0], role: r.role } : null;
}

/** One of Ooredoo's live 5G sites (mobile backhaul): the circuit a NOC would quote. */
function liveSite() {
  const c = qnbn.client("ACC-OOREDOO");
  const s = (c?.servicesList ?? []).filter((x) => x.status === "active" && x.product === "MBH" && /5G site/i.test(x.name));
  const pick = s[1] ?? s[0];
  return pick ? { id: pick.id, site: pick.name.replace(/^Ooredoo\s+/i, "").replace(/\s*·\s*/, " in ") } : { id: null, site: "a 5G site in West Bay" };
}

/** QatarEnergy's latest repair that ran past its deadline and earned a service credit (the last 30 days). */
function lateRepair() {
  let list = [];
  try {
    list = qnbn.tickets({ status: "resolved", client: "ACC-QE", days: 30, limit: 200 }).items ?? [];
  } catch {
    list = [];
  }
  const t = list.filter((x) => x.breach && x.creditQar > 0).sort((a, b) => Date.parse(b.resolvedAt ?? b.restoredAt ?? 0) - Date.parse(a.resolvedAt ?? a.restoredAt ?? 0))[0];
  if (!t) return null;
  const route = /cut ([A-Z]{2,4}-[A-Z]{2,4}-\d{2}) \(([^)]+)\)/.exec(t.title ?? "");
  return { id: t.id, route: route ? `${route[1]} (${route[2]})` : (t.service ?? "our circuit"), when: dayOf(Date.parse(t.openedAt ?? t.resolvedAt ?? Date.now())) };
}

/** A person of the pack in the directory, for the card: their name, role and organisation, and how they take part. */
function person(packKey, joins, how) {
  const c = CONTACTS[industry.contactKey(packKey)];
  return c ? { key: c.key, name: c.name, role: c.role ?? null, organisation: c.organisation ?? null, joins, how } : null;
}

const approval = (type, label, packKey) => {
  const c = CONTACTS[industry.contactKey(packKey)];
  return { type, label, people: c ? [c.name] : [], nominated: Boolean(c) };
};

function desk({ id, title, client, summary, story, people, approvals, tags, agents, value, say }) {
  const rep = primaryOf(client);
  if (!rep) return null;
  const s = say(rep);
  return {
    id,
    title,
    area: "showcase",
    entry: "desk",
    guestId: null,
    subject: { key: rep.key, name: rep.name, role: rep.role, organisation: qnbn.client(client)?.name ?? client },
    agents,
    tags: ["Showcase", "Client on any channel", ...tags],
    summary,
    ready: true,
    phoneReady: true,
    frontier: { mission: "qnbn_desk", story, people: people.filter(Boolean), approvals, samples: s, value, then: `On a call ${AGENTS.concierge.name} asks who is calling; in a text say your name and organisation (you write as ${rep.name}, ${rep.role}, at ${qnbn.client(client)?.short ?? client}). Emails go to the email desk and follow the same path.` },
  };
}

function ask({ id, title, who, summary, story, people, approvals, tags, agents, value, request }) {
  return {
    id,
    title,
    area: "showcase",
    entry: "orchestrator",
    guestId: null,
    subject: { key: null, name: who.name, role: who.role, organisation: "QNBN" },
    agents,
    tags: ["Showcase", "Employee asks the AI Orchestrator", ...tags],
    summary,
    ready: true,
    phoneReady: true,
    request,
    frontier: { mission: "qnbn_orchestrator", story, people: people.filter(Boolean), approvals, request, value },
  };
}

/** The showcase's stories, built now from QNBN's live records (none outside the Telecommunications edition). */
export function showcase() {
  if (industry.active().id !== "telecom") return [];
  const site = liveSite();
  const late = lateRepair();
  const since = hhmmAgo(25);
  return [
    desk({
      id: "qnbn-desk-site-down",
      title: "Ooredoo's NOC reports a 5G site off air",
      client: "ACC-OOREDOO",
      agents: ["concierge", "operations", "transport"],
      tags: ["Trouble ticket", "Approval in Teams", "Person in the loop"],
      summary: "Ooredoo's NOC duty manager tells the service desk a 5G site has no light. Layla identifies him from Dynamics 365, the AI Orchestrator opens the trouble ticket on the real circuit and sends him the reference at once, the duty NOC manager approves the site visit and the duty engineer restores it.",
      story: [
        "The client's NOC writes or calls on any channel. Layla, the AI service desk agent, identifies the person and their organisation from Dynamics 365 (name and organisation, or a reference they quote) and hands the fault to the AI Orchestrator.",
        "The AI Orchestrator finds the circuit at that site in the client's services, opens a P2 trouble ticket on it in QNBN's records and Dynamics 365, and texts and emails the reference straight away.",
        "Yousef checks the network monitoring and the fibre test system; the duty NOC manager approves the site visit in Microsoft Teams; the duty engineer gets the repair as a task, restores the circuit and marks it done.",
        "The restoration is verified against the repair deadline, the case is updated and the client gets the closing update.",
      ],
      people: [person("c_noc_manager", "person", "approves the site visit in Microsoft Teams or the app"), person("c_duty_engineer", "person", "gets the repair as a task (email and the app) and marks it done")],
      approvals: [approval("site_visit", "Site visit", "c_noc_manager")],
      value: "The ticket and the first update in about a minute, no call-back queue; the approver and the engineer stay in the loop, and every step is in Dynamics 365 and Microsoft Fabric.",
      say: (r) => ({
        call: `Hello, this is ${r.name} from Ooredoo's transmission NOC. Our ${site.site}${site.id ? `, circuit ${site.id},` : ""} has had no light since ${since}. The site is off air.`,
        message: `Hi, this is ${r.name} from Ooredoo's transmission NOC. Our ${site.site}${site.id ? ` (circuit ${site.id})` : ""} has had no light since ${since}: the site is off air. Please check urgently.`,
        sms: `${r.name}, Ooredoo NOC: ${site.site}${site.id ? ` (${site.id})` : ""} no light since ${since}, site off air. Please check urgently.`,
        email: { subject: `Fault: ${site.site} off air${site.id ? ` (${site.id})` : ""}`, text: `Hello,\n\nOur ${site.site}${site.id ? ` (circuit ${site.id})` : ""} has had no light since ${since} and the site is off air. Please open a ticket and check urgently.\n\nRegards,\n${r.name}\nOoredoo Transmission NOC` },
      }),
    }),
    desk({
      id: "qnbn-desk-rfo-credit",
      title: "QatarEnergy asks why a link was down and for its credit",
      client: "ACC-QE",
      agents: ["concierge", "operations", "finance"],
      tags: ["Reason for outage", "Service credit", "Approval in Teams"],
      summary: "QatarEnergy's telecoms superintendent asks for the reason-for-outage report on a repair that ran late and the service credit it earned. The AI Orchestrator rebuilds the timeline from the records, applies the service level annex, the duty NOC manager approves the credit and the report goes out by email.",
      story: [
        "The client asks on any channel, quoting the ticket. Layla identifies them and hands it to the AI Orchestrator.",
        "Yousef rebuilds the incident timeline from QNBN's records and Microsoft Fabric (alarm, dispatch, restoration, the cause and who caused it); Amira applies the service level annex to the hours past the deadline.",
        "The duty NOC manager approves the credit in Microsoft Teams; the client gets the reason-for-outage report and the credit by email, and Dynamics 365 records both.",
      ],
      people: [person("c_noc_manager", "person", "approves the service credit in Microsoft Teams or the app")],
      approvals: [approval("credit", "Service credit", "c_noc_manager")],
      value: "A reason-for-outage report and a credit in minutes instead of days, computed from the records and the contract, with a person's approval.",
      say: (r) => {
        const ref = late ? `ticket ${late.id}` : "last week's outage";
        const route = late ? ` on ${late.route}` : "";
        return {
          call: `Hello, this is ${r.name} from QatarEnergy. I need the reason-for-outage report for ${ref}${route}, and confirmation of the service credit, since the repair ran past our deadline.`,
          message: `Hello, this is ${r.name}, QatarEnergy. Please send the reason-for-outage report for ${ref}${route} and confirm the service credit: the repair ran past our deadline.`,
          sms: `${r.name}, QatarEnergy: please send the RFO for ${ref}${route} and confirm the service credit (repair ran late).`,
          email: { subject: `Reason for outage and service credit: ${late?.id ?? "recent outage"}`, text: `Hello,\n\nPlease send us the reason-for-outage report for ${ref}${route}${late ? ` (${late.when})` : ""} and confirm the service credit due under our agreement, as the repair ran past its deadline.\n\nRegards,\n${r.name}\nQatarEnergy` },
        };
      },
    }),
    desk({
      id: "qnbn-desk-co-access",
      title: "Microsoft needs escorted access to a central office this evening",
      client: "ACC-MSFT",
      agents: ["concierge", "operations"],
      tags: ["Central office access", "Approval in Teams", "Person in the loop"],
      summary: "Microsoft's datacenter network lead asks for escorted access to the West Bay central office this evening to replace a line card. The AI Orchestrator records the request, the central office facilities manager approves it and books the escort, and Microsoft gets the slot and the access rules.",
      story: [
        "The client asks on any channel. Layla identifies them and hands it to the AI Orchestrator.",
        "The AI Orchestrator records the access request against the client's equipment and checks the rules (escort, named engineers, IDs, the change freeze around works).",
        "The central office facilities manager approves the slot in Microsoft Teams and books the escort as a task; the client gets the slot, the escort's name and the access rules by email and text.",
      ],
      people: [person("c_co_facilities", "person", "approves the access in Microsoft Teams and books the escort")],
      approvals: [approval("access", "Central office access", "c_co_facilities")],
      value: "Access arranged in minutes, by the rules, with the facilities manager deciding and every visit on record.",
      say: (r) => ({
        call: `Hi, this is ${r.name} from Microsoft. We need escorted access to QNBN's West Bay central office this evening, 22:00 to 01:00, for two engineers to replace a line card on our central office link equipment.`,
        message: `Hi, this is ${r.name} from Microsoft. We need escorted access to the West Bay central office this evening, 22:00 to 01:00, for two engineers, to replace a line card on our central office link equipment.`,
        sms: `${r.name}, Microsoft: escorted access to West Bay CO this evening 22:00-01:00 for 2 engineers to replace a line card, please.`,
        email: { subject: "Escorted access to West Bay central office this evening", text: `Hello,\n\nWe need escorted access to the West Bay central office this evening, 22:00 to 01:00, for two engineers to replace a line card on our central office link equipment. Please confirm the slot and the escort.\n\nRegards,\n${r.name}\nMicrosoft` },
      }),
    }),
    ask({
      id: "qnbn-orc-renewals",
      title: "Commercial: renewals due in the next six months",
      who: { name: "Commercial director", role: "Asks the AI Orchestrator" },
      agents: ["frontoffice", "finance"],
      tags: ["Dynamics 365", "Tasks for people", "Approval in Teams"],
      summary: "A commercial director asks for every framework agreement due for renewal in six months to be prepared: the AI Orchestrator reads the agreements in Dynamics 365, gives each account manager a task, emails the clients' representatives and records it all.",
      story: ["The director writes one request in the AI Orchestrator.", "It reads the agreements and their notice dates in Dynamics 365 and the service record in Microsoft Fabric, then plans: a task for each account manager (the renewal pack), an email to each client's representative proposing a meeting, and the Dynamics 365 activities.", "The director reviews the plan and confirms it; any commercial offer waits for an approver in Microsoft Teams."],
      people: [],
      approvals: [],
      value: "A renewal programme planned and started from one request, with the people who own each client doing the parts only people should.",
      request: "Find the clients whose framework agreements reach their renewal notice date in the next six months. For each one, give the account manager a task to prepare the renewal pack with the last 12 months of service KPIs, email the client's primary representative to propose a renewal meeting, and record it in Dynamics 365. Any commercial offer needs my approval first.",
    }),
    ask({
      id: "qnbn-orc-plant",
      title: "Facilities: fix what the plant will fail in two weeks",
      who: { name: "Central office facilities manager", role: "Asks the AI Orchestrator" },
      agents: ["operations", "finance"],
      tags: ["Predictive maintenance", "Contractor", "Approval in Teams"],
      summary: "The facilities manager asks the AI Orchestrator to deal with everything the trend models say will reach its limit within two weeks: work orders, the contractors' windows and the parts, within the spend limit and with approval above it.",
      story: ["The manager writes one request in the AI Orchestrator.", "It reads the network plant's predictions (days to the limit, chance of failure, the job and the failure cost) and plans a job for each: the work order, the contractor called to agree the window, the parts ordered.", "Jobs above QAR 5,000 wait for an approver in Microsoft Teams; the manager gets the plan, and the 3D Digital Twin shows each asset fixed."],
      people: [person("c_mep_contractor", "person", "called by the agents to agree each window"), person("c_splicing_lead", "person", "called for the fibre jobs")],
      approvals: [{ type: "purchase", label: "Jobs above QAR 5,000", people: [], nominated: false }],
      value: "Failures prevented days ahead: planned jobs in the maintenance window instead of outages, at a fraction of the failure cost.",
      request: "Read the network plant's predictive maintenance. For every asset predicted to reach its limit within 14 days, raise the work order, agree the contractor's window and order the parts; anything above QAR 5,000 needs approval. Then send me the plan.",
    }),
    ask({
      id: "qnbn-orc-mwc",
      title: "NOC: MWC Doha readiness in 72 hours",
      who: { name: "Duty NOC manager", role: "Asks the AI Orchestrator" },
      agents: ["operations", "transport", "frontoffice"],
      tags: ["3D Digital Twin", "Operators", "Crews"],
      summary: "The NOC manager asks for MWC Doha to be made ready: the AI Orchestrator checks the DECC feeds against the expected peak on the 3D Digital Twin, puts a splicing crew and the duty engineer on standby, tells the operators with stands about the change freeze and reports back.",
      story: ["The manager writes one request in the AI Orchestrator.", "It rehearses the keynote surge on the 3D Digital Twin, books the standby crew with the contractor and the engineer as people's tasks, and emails the operators' representatives about the freeze on the DECC routes.", "The manager gets a readiness summary; anything that commits money waits for an approval."],
      people: [person("c_splicing_lead", "person", "books a standby splicing crew"), person("c_duty_engineer", "person", "on call for the venue, as a task")],
      approvals: [],
      value: "An event made ready in minutes across the twin, the field and the clients, with every commitment checked and on record.",
      request: "MWC Doha opens in 72 hours. Check the DECC feeds' capacity against the expected peak on the 3D Digital Twin, put a standby splicing crew and the duty engineer on call for the venue, tell the operators with stands (Ooredoo and Vodafone) about the change freeze on the DECC routes, and send me a readiness summary.",
    }),
    ask({
      id: "qnbn-orc-handover",
      title: "NOC: the shift handover and the repair clocks at risk",
      who: { name: "Duty NOC manager", role: "Asks the AI Orchestrator" },
      agents: ["operations", "transport", "concierge"],
      tags: ["Shift handover", "Repair clocks", "Change calendar"],
      summary: "Before the shift changes, the duty NOC manager asks for the handover: the AI Orchestrator reads the open incidents, the tickets that will pass the 24-working-hour repair target, the digging near trunks, degrading fibres and tonight's works and their conflicts, chases the crews on the tickets at risk, tells each client when to expect the repair and sends the handover.",
      story: [
        "The manager writes one request in the AI Orchestrator.",
        "It reads the NOC's shift handover, the trouble tickets against their repair deadlines, the network twin's risks and the change calendar's conflicts, then plans: the field crew chased on each ticket at risk, an update to each client's representative, and the handover to the incoming duty manager.",
        "The manager confirms the plan; the incoming manager gets the handover by email and Microsoft Teams and acknowledges it.",
      ],
      people: [person("c_noc_manager", "person", "receives the handover and acknowledges it"), person("c_duty_engineer", "person", "chased on the tickets at risk")],
      approvals: [],
      value: "A complete, consistent handover every shift, and every repair clock at risk acted on before it breaches.",
      request: "Prepare the shift handover for the incoming duty NOC manager: the open incidents and their next actions, every trouble ticket that will pass its repair deadline before the next shift, digging near our trunks, degrading fibres, and tonight's planned works with any conflicts on the change calendar. For each ticket at risk, chase the field crew and tell the client's representative when to expect the repair. Then send me the handover.",
    }),
    ask({
      id: "qnbn-orc-new-link",
      title: "Planning: a new dark-fibre link to Lusail Marina, designed and ordered",
      who: { name: "Network planning manager", role: "Asks the AI Orchestrator" },
      agents: ["frontoffice", "transport", "finance"],
      tags: ["Connection designer", "Diverse route", "Ashghal over A2A"],
      summary: "The network planning manager asks for a new 10G dark-fibre connection for Ooredoo to Lusail Marina with a diverse route. The AI Orchestrator designs both routes on the network (the access point with spare fibres, the lead-in, the loss budget and the price at the published tariff), places the service order, asks Ashghal for the road opening permit and sends Ooredoo the quote with the lead time.",
      story: [
        "The manager writes one request in the AI Orchestrator.",
        "It designs the connection: the main and the diverse route sharing no cable, the loss budget against QNBN's acceptance rule, the bill of quantities, the price at tariff R-02 and the lead time against R5.",
        "It places the service order, asks Ashghal's AI agent for the road opening permit over A2A, books the survey and emails Ooredoo's representative the quote; the order's journey then follows every gate to the OTDR acceptance test.",
      ],
      people: [],
      approvals: [],
      value: "A new connection designed, priced and ordered in minutes instead of weeks of back-and-forth, with the route, the risk and the money explained.",
      request: "Ooredoo needs a new 10G dark-fibre connection from the Lusail central office to Lusail Marina, with a diverse route. Design it: both routes, the loss budget and the price at the published tariff. Place the service order, ask Ashghal for the road opening permit, book the survey, and email Ooredoo's primary representative the quote with the lead time.",
    }),
    ask({
      id: "qnbn-orc-resilience",
      title: "Planning: circuits whose backup shares a cable",
      who: { name: "Network planning manager", role: "Asks the AI Orchestrator" },
      agents: ["operations", "frontoffice"],
      tags: ["Resilience audit", "Shared-route risk", "Tasks for people"],
      summary: "The planning manager asks for the shared-route audit: every protected circuit whose main and backup paths share a cable, a duct or a central office, the critical ones first (Hamad General Hospital among them), with a truly diverse route proposed for each and the account managers asked to offer it.",
      story: [
        "The manager writes one request in the AI Orchestrator.",
        "It reads the resilience audit (shared cables, parallel ducts, shared central offices, critical circuits with no backup), what a cut of each shared element would take down, and the proposed diverse routes with their cost.",
        "It plans a task for each account manager to offer the fix to their client and sends the manager the ranked list.",
      ],
      people: [],
      approvals: [],
      value: "The hidden single points of failure found before a cut finds them, each with a priced fix and an owner.",
      request: "Audit our protected circuits: find every circuit whose main and backup paths share a cable, a duct or a central office, starting with the critical ones such as Hamad General Hospital's. For each, propose a truly diverse route with its cost, and give each client's account manager a task to offer it. Send me the ranked list.",
    }),
    ask({
      id: "qnbn-orc-risk",
      title: "CTO: the network risk review",
      who: { name: "Chief Technology Officer", role: "Asks the AI Orchestrator" },
      agents: ["operations", "it"],
      tags: ["Risk index", "Security", "Predictive maintenance"],
      summary: "QNBN's CTO asks for the network risk review: the risk index and its drivers, single points of failure, degrading fibres and closures, digging near trunks, central office power and cooling and the open cyber and physical alerts, with the fixes for the top five planned and owned.",
      story: [
        "The CTO writes one request in the AI Orchestrator.",
        "It reads the technology and resilience view, the predictive maintenance pipeline and the security panel, ranks the risks and plans the fixes with owners and dates.",
        "The CTO gets the summary; anything that commits money waits for an approval.",
      ],
      people: [],
      approvals: [],
      value: "One review across the fibre, the plant and security, from live data, with every risk owned.",
      request: "Give me the network risk review: the risk index and its drivers, single points of failure on critical circuits, degrading fibres and closures, digging near our trunks, central office power and cooling, and the open cyber and physical security alerts. Plan the fixes for the top five risks with owners and dates, and send me the summary.",
    }),
    ask({
      id: "qnbn-orc-board",
      title: "CEO: this month's board pack",
      who: { name: "Chief Executive Officer", role: "Asks the AI Orchestrator" },
      agents: ["finance", "frontoffice"],
      tags: ["Board pack", "Customer health", "Revenue assurance"],
      summary: "QNBN's CEO asks for this month's board pack: revenue by segment against plan, network performance against the CRA targets, major incidents and their outage reports, customer health and the accounts at risk, revenue assurance, GBI's international capacity and the strategic programmes, emailed to his office with the decisions the board needs to take.",
      story: [
        "The CEO writes one request in the AI Orchestrator.",
        "It reads the executive view, client health, revenue assurance and international capacity, builds the board pack (PowerPoint and PDF) and drafts the decisions for the board.",
        "The pack goes to the CEO's office by email, and the CEO gets the three decisions in plain words.",
      ],
      people: [],
      approvals: [],
      value: "A board pack built from live data in minutes, every figure traceable to its source.",
      request: "Prepare this month's board pack: revenue by segment against plan, network performance against the CRA targets, the major incidents and their outage reports, customer health and the accounts at risk, the revenue assurance findings, GBI's international capacity and the strategic programmes. Email it to my office and give me the three decisions the board needs to take.",
    }),
  ].filter(Boolean);
}

/** What running a showcase story does: the client's message to the service desk, or the request for the orchestrator. */
export function showcaseRun(id) {
  const s = showcase().find((x) => x.id === id);
  if (!s) return null;
  if (s.entry === "desk") return { kind: "desk", key: s.subject.key, text: s.frontier.samples.sms, at: hotelClock.hhmm() };
  return { kind: "orchestrator", request: s.request };
}
