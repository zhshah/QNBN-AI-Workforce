// Ready-made processes that show what the Designer can do with business data: each reads Dynamics 365 (clients'
// agreements, invoices, cases, vendors), acts on every record it finds, chooses vendors with a fallback to the next
// one, decides with the AI and keeps a person in the loop. A template opens in the editor as a new, unsaved scenario;
// the people it names are the edition's own (a pack's contact keys become the installed ones). The Telecommunications
// edition adds QNBN's process library (server/designer-library-qnbn.js): one multi-agent process per service and
// situation, grouped by service in the gallery. Every edition also has processes where an AI agent works a job out,
// platform actions send, write and call other systems, and a schedule or a platform event starts them.
import { industry } from "./industry.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { editionOf } from "./vendors.js";
import { checkScenario } from "./designer.js";
import { involvedIn, LIBRARY_GROUPS, qnbnLibrary } from "./designer-library-qnbn.js";
import { listActions } from "./platform-actions.js";

const TELECOM = [
  {
    key: "renewals",
    value: { text: "Every renewal letter and account task out in minutes, not a week" },
    tags: ["Dynamics 365", "For each", "Email", "Tasks"],
    complexity: 3,
    scenario: {
      name: "Renewal campaign from Dynamics 365",
      description: "Finds every framework agreement whose renewal notice falls in the next 120 days, writes to each client's primary representative, gives the account managers a task per client in Dynamics 365 and briefs the commercial lead.",
      leadAgent: "finance",
      trigger: { type: "manual" },
      subject: { type: "none" },
      steps: [
        { id: "s1", type: "crm", agent: "finance", title: "Find the renewals due", source: "contracts", filters: [{ field: "noticeBy", op: "within_next", value: "120" }], sort: { field: "noticeBy", dir: "asc" }, limit: 10, capture: "Renewals due", next: "s2", otherwise: "s6" },
        { id: "s2", type: "each", agent: "finance", title: "Write to each client", list: "Renewals due", channel: "email", subject: "Your QNBN framework agreement {record.Agreement}: renewal notice by {record.Notice by}", message: "Dear {recipient},\n\nYour Master Services Framework Agreement {record.Agreement} reaches its renewal notice date on {record.Notice by}; the current term ends on {record.Term ends}. It covers {record.Services} services at {record.Monthly value (QAR)} a month.\n\nYour account manager will call you this week to agree the renewal and any changes you need. Nothing changes in your services meanwhile.\n\nWith regards,\nQNBN Commercial", max: 10, capture: "Letters sent", next: "s3" },
        { id: "s3", type: "each", agent: "finance", title: "A renewal task per client in Dynamics 365", list: "Renewals due", channel: "task", subject: "Renewal proposal: {record.Client} ({record.Agreement})", message: "Notice of non-renewal is due by {record.Notice by}; the term ends {record.Term ends}. Current value {record.Monthly value (QAR)} a month for {record.Services} services. Prepare the renewal pack and call the client representative ({record.Client representative}).", max: 10, capture: "Tasks raised", next: "s4" },
        { id: "s4", type: "email", agent: "finance", to: "c_account_manager", subject: "{Renewals due count} framework agreements reach their renewal notice date", message: "Dear {recipient},\n\nThese agreements reach their renewal notice date in the next 120 days: {Renewals due}.\n\nEach client has had a letter and each account has a renewal task in Dynamics 365.", next: "s5" },
        { id: "s5", type: "end", status: "completed", summary: "Renewal campaign: {Letters sent} letters and {Tasks raised} tasks for {Renewals due count} agreements" },
        { id: "s6", type: "end", status: "completed", summary: "No renewal notice falls in the next 120 days" },
      ],
    },
  },
  {
    key: "dispatch",
    value: { text: "A crew dispatched in minutes, with the next vendor ready if one declines" },
    tags: ["Vendor", "Fallback", "Work order", "Client SMS"],
    complexity: 4,
    scenario: {
      name: "Fault: dispatch the best splicing vendor, with fallback",
      description: "For a fault case: ranks the splicing vendors in Dynamics 365 on response, punctuality, rating and cost, raises the work order, calls the first choice and moves to the next if it declines or does not answer, then tells the client; with no vendor left, the duty NOC manager takes over.",
      leadAgent: "transport",
      trigger: { type: "manual" },
      subject: { type: "record", source: "cases", recordId: null },
      steps: [
        { id: "s1", type: "vendor", agent: "transport", title: "Choose the splicing vendor", category: "Fibre splicing & restoration", service: "", area: "", strategy: "fastest", security: false, allDay: true, workOrder: true, capture: "Splicing crew", next: "s2", otherwise: "s6" },
        {
          id: "s2",
          type: "call",
          agent: "transport",
          contact: "pick:Splicing crew",
          title: "Dispatch {Splicing crew}",
          goal: "Get {Splicing crew} to send a splicing crew to the fault on {record} now, and agree the arrival time.",
          facts: "Case: {record}\nWork order: {Splicing crew work order}\nContracted response: {Splicing crew ETA}",
          script: "Introduce yourself as QNBN's field dispatch agent.\nGive the case and the work order number.\nAsk them to confirm a crew and an arrival time.",
          outcomes: [
            { label: "Crew dispatched", next: "s3" },
            { label: "Declined", next: "s1" },
          ],
          capture: ["Arrival time"],
          noAnswer: "s1",
          behaviour: "A busy dispatcher: confirms a crew and an arrival time in about 45 minutes.",
        },
        { id: "s3", type: "sms", agent: "transport", to: "record", message: "QNBN update on {record}: a splicing crew from {Splicing crew} is on the way, arriving around {Arrival time}. Work order {Splicing crew work order}.", next: "s4" },
        { id: "s4", type: "email", agent: "transport", to: "c_noc_manager", subject: "Vendor dispatched: {Splicing crew} for {record}", message: "Dear {recipient},\n\n{Splicing crew} is on the way to {record} (arrival around {Arrival time}, work order {Splicing crew work order}). The client has been told.", next: "s5" },
        { id: "s5", type: "end", status: "completed", summary: "{Splicing crew} dispatched for {record}: work order {Splicing crew work order}, arriving {Arrival time}" },
        { id: "s6", type: "human", agent: "transport", to: "c_noc_manager", title: "No splicing vendor available for {record}", message: "Every splicing vendor is unavailable, on hold or already tried: send QNBN's own field team.", dueMinutes: 30, channel: "sms", capture: "", next: "s7", otherwise: "s7" },
        { id: "s7", type: "end", status: "needs_attention", summary: "No vendor available for {record}: the duty NOC manager takes over" },
      ],
    },
  },
  {
    key: "compliance",
    value: { text: "No vendor works on QNBN's network with an expired certificate" },
    tags: ["Record trigger", "Vendor", "AI decision", "Person in the loop"],
    complexity: 4,
    scenario: {
      name: "Vendor compliance watch",
      description: "Starts by itself for each vendor whose insurance or trade licence is expiring or missing in Dynamics 365: asks the vendor for the renewed certificates, lets the AI decide whether to put it on hold, and gives procurement the task when it should be.",
      leadAgent: "finance",
      trigger: { type: "record", record: { source: "vendors", filters: [{ field: "compliance", op: "not_equals", value: "Valid" }], every: 1440, max: 3, armed: false } },
      subject: { type: "record", source: "vendors", recordId: null },
      steps: [
        { id: "s1", type: "email", agent: "finance", to: "record", subject: "Compliance documents needed: {record}", message: "Dear {recipient},\n\nOur vendor records show your compliance as “{record.Compliance}”: insurance expires on {record.Insurance expires} and the trade licence on {record.Trade licence expires}.\n\nPlease send the renewed certificates within seven days so that we can keep dispatching work to you.\n\nWith regards,\nQNBN Procurement", next: "s2" },
        {
          id: "s2",
          type: "decide",
          agent: "finance",
          title: "On hold or not?",
          question: "Should {record} be put on hold until its certificates are renewed?",
          routes: [
            { label: "Put on hold", when: "A certificate has expired or is missing", next: "s3" },
            { label: "Keep active", when: "Every certificate is still valid for more than 14 days, or the vendor is a preferred one with no alternative in its category", next: "s4" },
          ],
          capture: "Compliance decision",
        },
        { id: "s3", type: "human", agent: "finance", to: "c_procurement", title: "Put {record} on hold in Dynamics 365", message: "{Compliance decision reason}. Set the vendor status to On hold until the certificates arrive.", dueMinutes: 240, channel: "email", capture: "", next: "s5", otherwise: "s5" },
        { id: "s4", type: "end", status: "completed", summary: "{record}: reminder sent, stays active ({Compliance decision reason})" },
        { id: "s5", type: "end", status: "completed", summary: "{record}: on hold until the certificates are renewed" },
      ],
    },
  },
  {
    key: "collections",
    value: { text: "Overdue invoices chased the same day, largest first" },
    tags: ["Dynamics 365", "For each", "Collections"],
    complexity: 3,
    scenario: {
      name: "Overdue invoices: chase and escalate",
      description: "Finds the invoices more than 30 days overdue in Dynamics 365, largest first, writes to each client's accounts contact and gives each account a collection task.",
      leadAgent: "finance",
      trigger: { type: "manual" },
      subject: { type: "none" },
      steps: [
        { id: "s1", type: "crm", agent: "finance", title: "Find the overdue invoices", source: "invoices", filters: [{ field: "daysOverdue", op: "greater", value: "30" }], sort: { field: "balance", dir: "desc" }, limit: 10, capture: "Overdue invoices", next: "s2", otherwise: "s5" },
        { id: "s2", type: "each", agent: "finance", title: "Remind each client", list: "Overdue invoices", channel: "email", subject: "Overdue invoice {record.Invoice} ({record.Balance (QAR)})", message: "Dear {recipient},\n\nInvoice {record.Invoice} for {record.Period} was due on {record.Due on}, and {record.Balance (QAR)} is still open ({record.Days overdue} days).\n\nPlease arrange payment, or tell us if any line is in dispute so that we can look into it.\n\nWith regards,\nQNBN Billing", max: 10, capture: "Reminders sent", next: "s3" },
        { id: "s3", type: "each", agent: "finance", title: "A collection task per account", list: "Overdue invoices", channel: "task", subject: "Collect {record.Balance (QAR)} on {record.Invoice}", message: "{record.Client}: {record.Days overdue} days overdue. Call accounts payable and agree a payment date; late-payment charges apply under the framework agreement.", max: 10, capture: "Tasks raised", next: "s4" },
        { id: "s4", type: "end", status: "completed", summary: "Chased {Overdue invoices count} overdue invoices: {Reminders sent} reminders, {Tasks raised} tasks" },
        { id: "s5", type: "end", status: "completed", summary: "No invoice is more than 30 days overdue" },
      ],
    },
  },
];

const HOTEL = [
  {
    key: "vip",
    tags: ["Vendor", "Fallback", "Work order", "Guest WhatsApp"],
    complexity: 4,
    scenario: {
      name: "VIP arrival: florist and limousine from Dynamics 365",
      description: "For a guest: chooses the preferred florist for the room flowers, then the best limousine company from Dynamics 365 with a work order, calls it and moves to the next if it declines, and welcomes the guest on WhatsApp with the chauffeur's details.",
      leadAgent: "concierge",
      trigger: { type: "manual" },
      subject: { type: "guest", guestId: null },
      steps: [
        { id: "s1", type: "vendor", agent: "concierge", title: "Choose the florist", category: "Florist & décor", service: "", area: "", strategy: "preferred", security: false, allDay: false, workOrder: false, capture: "Florist", next: "s2", otherwise: "s3" },
        { id: "s2", type: "email", agent: "concierge", to: "pick:Florist", subject: "Room flowers for {guest}, room {room}", message: "Dear {recipient},\n\nPlease prepare a welcome arrangement for our guest {guest} in room {room} before arrival today.\n\nThank you,\nGuest Relations", next: "s3" },
        { id: "s3", type: "vendor", agent: "transport", title: "Choose the limousine company", category: "Luxury transport", service: "", area: "", strategy: "best", security: false, allDay: true, workOrder: true, capture: "Limousine", next: "s4", otherwise: "s6" },
        {
          id: "s4",
          type: "call",
          agent: "transport",
          contact: "pick:Limousine",
          title: "Book {Limousine}",
          goal: "Book an airport pickup for {guest} today and get the chauffeur's name and the pickup time.",
          facts: "Guest: {guest}\nWork order: {Limousine work order}",
          script: "Introduce yourself as the hotel's transport coordinator.\nAsk for an S-Class airport pickup today.\nConfirm the chauffeur's name and the pickup time.",
          outcomes: [
            { label: "Confirmed", next: "s5" },
            { label: "Declined", next: "s3" },
          ],
          capture: ["Pickup time", "Driver name"],
          noAnswer: "s3",
          behaviour: "Confirms quickly and gives a chauffeur's name and a pickup time.",
        },
        { id: "s5", type: "whatsapp", agent: "concierge", to: "guest", message: "Welcome, {guest}! Your chauffeur {Driver name} from {Limousine} will meet you at the airport at {Pickup time}. Fresh flowers are waiting in room {room}.", next: "s7" },
        { id: "s6", type: "human", agent: "concierge", to: "front_office_manager", title: "Arrange the limousine for {guest} by hand", message: "No limousine company could take the booking.", dueMinutes: 30, channel: "sms", capture: "", next: "s7", otherwise: "s7" },
        { id: "s7", type: "end", status: "completed", summary: "{guest}: flowers by {Florist}, pickup by {Limousine} at {Pickup time}" },
      ],
    },
  },
  {
    key: "hvac",
    tags: ["Vendor", "Approval", "Fallback"],
    complexity: 4,
    scenario: {
      name: "Room too hot: the fastest HVAC contractor",
      description: "For a guest's cooling fault: chooses the fastest 24×7 HVAC contractor in Dynamics 365, approves the call-out, calls it and moves to the next if it declines, and tells the guest when the technician arrives; with no contractor, the duty engineer goes.",
      leadAgent: "operations",
      trigger: { type: "manual" },
      subject: { type: "guest", guestId: null },
      steps: [
        { id: "s1", type: "vendor", agent: "operations", title: "Choose the HVAC contractor", category: "HVAC & cooling", service: "", area: "", strategy: "fastest", security: false, allDay: true, workOrder: true, capture: "Contractor", next: "s2", otherwise: "s5" },
        { id: "s2", type: "approval", agent: "operations", title: "Call-out for {Contractor} to room {room}", op: "po.approve", amount: 650, signOff: false, detail: "Call-out fee under the maintenance agreement", next: "s3", otherwise: "s5" },
        {
          id: "s3",
          type: "call",
          agent: "operations",
          contact: "pick:Contractor",
          title: "Call {Contractor}",
          goal: "Get a technician to room {room} within the hour to fix the cooling.",
          facts: "Room {room}\nWork order: {Contractor work order}",
          script: "Introduce yourself as the hotel's operations agent.\nGive the room and the work order.\nAsk for the technician's arrival time.",
          outcomes: [
            { label: "Coming", next: "s4" },
            { label: "Declined", next: "s1" },
          ],
          capture: ["Arrival time"],
          noAnswer: "s1",
          behaviour: "Sends a technician and gives an arrival time.",
        },
        { id: "s4", type: "sms", agent: "concierge", to: "guest", message: "We are sorry about the temperature in room {room}, {guest}. A technician from {Contractor} arrives at {Arrival time}.", next: "s6" },
        { id: "s5", type: "human", agent: "operations", to: "duty_engineer", title: "Fix the cooling in room {room}", message: "No contractor is available or the call-out was declined.", dueMinutes: 30, channel: "sms", capture: "", next: "s6", otherwise: "s6" },
        { id: "s6", type: "end", status: "completed", summary: "Cooling in room {room}: {Contractor} arriving {Arrival time}" },
      ],
    },
  },
  {
    key: "compliance",
    tags: ["Record trigger", "Vendor", "AI decision"],
    complexity: 3,
    scenario: {
      name: "Vendor compliance watch",
      description: "Starts by itself for each partner whose insurance or trade licence is expiring or missing in Dynamics 365: asks for the renewed certificates and lets the AI decide whether finance should put it on hold.",
      leadAgent: "finance",
      trigger: { type: "record", record: { source: "vendors", filters: [{ field: "compliance", op: "not_equals", value: "Valid" }], every: 1440, max: 3, armed: false } },
      subject: { type: "record", source: "vendors", recordId: null },
      steps: [
        { id: "s1", type: "email", agent: "finance", to: "record", subject: "Compliance documents needed: {record}", message: "Dear {recipient},\n\nOur partner records show your compliance as “{record.Compliance}”: insurance expires on {record.Insurance expires} and the trade licence on {record.Trade licence expires}. Please send the renewed certificates within seven days.\n\nWith regards,\nFinance", next: "s2" },
        {
          id: "s2",
          type: "decide",
          agent: "finance",
          title: "On hold or not?",
          question: "Should {record} be put on hold until its certificates are renewed?",
          routes: [
            { label: "Put on hold", when: "A certificate has expired or is missing", next: "s3" },
            { label: "Keep active", when: "Every certificate is still valid for more than 14 days", next: "s4" },
          ],
          capture: "Compliance decision",
        },
        { id: "s3", type: "human", agent: "finance", to: "finance_manager", title: "Put {record} on hold in Dynamics 365", message: "{Compliance decision reason}.", dueMinutes: 240, channel: "email", capture: "", next: "s5", otherwise: "s5" },
        { id: "s4", type: "end", status: "completed", summary: "{record}: reminder sent, stays active" },
        { id: "s5", type: "end", status: "completed", summary: "{record}: on hold until the certificates are renewed" },
      ],
    },
  },
];

// ---------- AI agents' jobs, platform actions, schedules and events ----------
// Every edition's: an AI agent works a job out with its tools, platform actions send, write and call other systems, and
// a schedule or a platform event starts the process. Offered once the platform's actions they use are loaded
// (server/actions/), and never armed: they start on their own only when someone turns their trigger on.
const PLATFORM_GROUP = { id: "platform", name: "AI agents & platform actions", blurb: "Agent jobs, platform actions, schedules and events" };
// Who they reach, by edition (a pack's contact keys: the installed ones replace them): who is on call for the platform,
// who reads the morning brief and who takes over a client's email the agents could not log.
const PLATFORM_PEOPLE = {
  telecom: { oncall: "c_noc_manager", leaders: "c_ceo_office", service: "c_account_manager" },
  hospitality: { oncall: "it_oncall", leaders: "duty_manager", service: "front_office_manager" },
  banking: { oncall: "c_bk_payments_engineer", leaders: "c_bk_cash_ops_manager", service: "c_bk_contact_centre" },
  retail: { oncall: "c_rt_pos_technician", leaders: "c_rt_hypermarket_manager", service: "c_store_manager" },
  healthcare: { oncall: "c_hc_biomed_engineer", leaders: "c_hc_quality_manager", service: "c_charge_nurse" },
};
const WORKING_WEEK = ["sun", "mon", "tue", "wed", "thu"];

function platformTemplates(edition) {
  const people = PLATFORM_PEOPLE[edition] ?? PLATFORM_PEOPLE.hospitality;
  return [
    {
      key: "incident-investigate",
      value: { text: "Every incident investigated and the on-call team told in Microsoft Teams within a minute" },
      tags: ["Event", "AI agent", "Microsoft Teams", "If it fails"],
      complexity: 3,
      actions: ["health.status", "mission.list", "knowledge.search", "message.teams"],
      scenario: {
        name: "Monitoring incident: investigate and tell the on-call team",
        description: "When Monitoring & alerts opens an incident, the IT agent checks the platform's health, the missions running and the knowledge, works out the impact and the first thing to do, and tells the on-call team in Microsoft Teams. If Teams does not take the message after two more tries, the mission waits for a person.",
        leadAgent: "it",
        trigger: { type: "event", events: ["monitoring.incident-opened"], where: [], perHour: 10, armed: false },
        subject: { type: "none" },
        steps: [
          {
            id: "s1",
            type: "agent",
            agent: "it",
            title: "Investigate the incident",
            goal: "Monitoring opened incident {record.incidentId}: {record.service} is {record.state} ({record.severity}). What the check found: {record.detail}.\nFind out what it affects: the platform's health, the missions running or waiting that depend on it, and what the knowledge says about this service. Say the impact in one or two sentences and the first thing the on-call team should do.",
            actions: ["health.status", "mission.list", "knowledge.search"],
            knowledge: true,
            outputs: [
              { label: "Impact", type: "text", description: "What the incident affects, in one or two sentences" },
              { label: "First action", type: "text", description: "The first thing the on-call team should do" },
            ],
            maxSteps: 6,
            next: "s2",
            otherwise: "s2",
          },
          { id: "s2", type: "action", agent: "it", title: "Tell the on-call team in Teams", action: "message.teams", inputs: { to: `contact:${people.oncall}`, title: "{record.service} is {record.state}: incident {record.incidentId}", message: "{record.detail}\n\nImpact: {Impact}\nFirst action: {First action}\n\nWhat {agent} found: {Investigate the incident}" }, outputs: [], retry: { times: 2, delayMinutes: 2 }, onError: "s4", next: "s3" },
          { id: "s3", type: "end", status: "completed", summary: "{record.service} incident: the on-call team was told in Microsoft Teams" },
          { id: "s4", type: "end", status: "needs_attention", summary: "{record.service} is {record.state} and Microsoft Teams did not take the message: tell the on-call team" },
        ],
      },
    },
    {
      key: "morning-brief",
      value: { text: "The leadership starts every working day with the figures, without anyone compiling them" },
      tags: ["Schedule", "AI agent", "Email", "Retries"],
      complexity: 3,
      actions: ["mission.list", "health.status", "value.summary", "goals.status", "message.email"],
      scenario: {
        name: "Morning brief for the leadership",
        description: "Every working day at 08:00 the operations agent reads the missions, the platform's health, the value delivered and the goals, writes a short brief and emails it to the leadership. If the email does not go out, it tries twice more five minutes apart, then a person takes over.",
        leadAgent: "operations",
        trigger: { type: "clock", at: "08:00", every: null, days: WORKING_WEEK, armed: false },
        subject: { type: "none" },
        steps: [
          { id: "s1", type: "set", agent: "operations", title: "Date the brief", values: [{ label: "Brief date", value: '=formatDate(today(), "EEEE d MMMM yyyy")' }], next: "s2" },
          {
            id: "s2",
            type: "agent",
            agent: "operations",
            title: "Prepare the brief",
            goal: "Prepare the leadership's morning brief for {Brief date}: the missions running, waiting for a person or needing attention, the platform's health, the value delivered so far and where the goals stand. Keep it to five to eight short lines: the figures first, then what needs a decision today.",
            actions: ["mission.list", "health.status", "value.summary", "goals.status"],
            knowledge: false,
            outputs: [{ label: "Brief", type: "text", description: "The brief: five to eight short lines, the figures first, then what needs a decision today" }],
            maxSteps: 8,
            onError: "s5",
            next: "s3",
          },
          { id: "s3", type: "action", agent: "operations", title: "Email the brief", action: "message.email", inputs: { to: `contact:${people.leaders}`, subject: "Morning brief: {Brief date}", message: "Good morning,\n\n{Brief}\n\n{agent}, Operations" }, outputs: [], retry: { times: 2, delayMinutes: 5 }, onError: "s5", next: "s4" },
          { id: "s4", type: "end", status: "completed", summary: "Morning brief for {Brief date} sent" },
          { id: "s5", type: "end", status: "needs_attention", summary: "The morning brief for {Brief date} was not sent: a person takes over" },
        ],
      },
    },
    {
      key: "client-email-case",
      value: { text: "Every client's email read, classified and logged as a case in a minute" },
      tags: ["Event", "AI agent", "Condition", "Dynamics 365", "Retries"],
      complexity: 4,
      actions: ["contact.find", "crm.find", "crm.create"],
      scenario: {
        name: "Client email: classify it and open a case",
        description: "When an email that belongs to no mission arrives, the service agent reads it, classifies it, finds the client it comes from and says how urgent it is; unless it is not for the service desk, it opens a case in Dynamics 365 with that priority. If the case can't be written after two more tries, a person handles the email.",
        leadAgent: "concierge",
        trigger: { type: "event", events: ["email.received"], where: [{ field: "missionId", op: "is_empty", value: "" }], perHour: 30, armed: false },
        subject: { type: "none" },
        steps: [
          {
            id: "s1",
            type: "agent",
            agent: "concierge",
            title: "Read the email",
            goal: "An email arrived from {record.fromName} ({record.from}) with the subject “{record.subject}”. It starts: “{record.snippet}”.\nClassify it as a fault, an order, billing, a question, or not for us (advertising, a newsletter, an automatic reply). Find the client it comes from in the records, by the sender's address or company. Say how urgent it is: high when a service is down or something is due today, else normal or low.",
            actions: ["contact.find", "crm.find"],
            knowledge: true,
            outputs: [
              { label: "Category", type: "text", description: "fault, order, billing, question or not for us" },
              { label: "Client", type: "text", description: "The client's name as the records have it; empty when the sender is not a client on file" },
              { label: "Urgency", type: "text", description: "high, normal or low" },
            ],
            maxSteps: 6,
            onError: "s6",
            next: "s2",
          },
          { id: "s2", type: "condition", agent: "concierge", title: "Not for the service desk?", field: "Category", operator: "equals", value: "not for us", next: "s5", otherwise: "s3" },
          { id: "s3", type: "action", agent: "concierge", title: "Open the case", action: "crm.create", inputs: { table: "case", fields: '{"title": "{record.subject}", "client": "{Client}", "priority": "{Urgency}", "description": "Email from {record.fromName} ({record.from}), read as {Category}: {record.snippet}"}' }, outputs: [{ label: "Case number", from: "id" }], retry: { times: 2, delayMinutes: 5 }, onError: "s6", next: "s4" },
          { id: "s4", type: "end", status: "completed", summary: "Case {Case number} opened: {Category}, {Urgency} urgency" },
          { id: "s5", type: "end", status: "completed", summary: "Not for the service desk: no case opened for “{record.subject}”" },
          { id: "s6", type: "human", agent: "concierge", to: people.service, title: "Handle the email from {record.fromName}", message: "The AI agent could not log this email as a case: “{record.subject}” from {record.fromName} ({record.from}). Please read it in the mailbox and open the case yourself.", next: "s7", otherwise: "s7" },
          { id: "s7", type: "end", status: "completed", summary: "A person handled the email from {record.fromName}" },
        ],
      },
    },
    {
      key: "outside-system",
      value: { text: "Another system's answer recorded in Dynamics 365 without anyone copying it across" },
      tags: ["Connected system", "Values", "Dynamics 365", "Retries"],
      complexity: 3,
      actions: ["connection.call", "crm.update"],
      scenario: {
        name: "Call an outside system and record the answer",
        description: "Calls a connected system's API (Admin › Connections), works out what to record from its answer and writes it on the case in Dynamics 365. Each call is tried twice more five minutes apart before a person is asked to look. Set the connection, the path and the case to yours.",
        leadAgent: "it",
        trigger: { type: "manual" },
        subject: { type: "none" },
        steps: [
          { id: "s1", type: "action", agent: "it", title: "Ask the partner's system", action: "connection.call", inputs: { connection: "Partner system", method: "GET", path: "/api/status" }, outputs: [{ label: "Partner status", from: "json.status" }, { label: "HTTP status", from: "status" }], retry: { times: 2, delayMinutes: 5 }, onError: "s5", next: "s2" },
          { id: "s2", type: "set", agent: "it", title: "Prepare the update", values: [{ label: "Checked at", value: '=formatDate(now(), "d MMM yyyy, HH:mm")' }, { label: "Partner says", value: '=coalesce({Partner status}, "no status in its answer")' }], next: "s3" },
          { id: "s3", type: "action", agent: "it", title: "Record the answer on the case", action: "crm.update", inputs: { table: "case", matchField: "title", matchValue: "Partner escalation", fields: '{"description": "Checked with the partner\'s system on {Checked at}: {Partner says} (HTTP {HTTP status})."}' }, outputs: [{ label: "Case updated", from: "id" }], retry: { times: 2, delayMinutes: 5 }, onError: "s6", next: "s4" },
          { id: "s4", type: "end", status: "completed", summary: "The partner's system says {Partner says}: recorded on case {Case updated}" },
          { id: "s5", type: "end", status: "needs_attention", summary: "The partner's system did not answer: {Ask the partner's system}" },
          { id: "s6", type: "end", status: "needs_attention", summary: "The answer could not be recorded on the case: {Record the answer on the case}" },
        ],
      },
    },
  ];
}

/** The scenario with each action's "contact:<key>" recipient as its step's `to` (what the gallery lists as involved). */
const withRecipients = (scenario) => ({ ...scenario, steps: scenario.steps.map((s) => (s.type === "action" && /^contact:/.test(s.inputs?.to ?? "") ? { ...s, to: s.inputs.to.slice(8) } : s)) });

// ---------- the edition's own keys ----------
// When an edition's specialist is not in the team (its pack not installed here), the closest of the seven stands in.
const STAND_IN = { aya: "operations", basel: "transport", lina: "frontoffice", ziad: "transport", rania: "concierge" };
const isContactKey = (key) => typeof key === "string" && /^[a-z][a-z0-9_]+$/.test(key) && !["guest", "record"].includes(key);

/** The team's key for an agent a pack names by its key or a specialist's ref (installed as x_<ref>, keyed by its name). */
export function agentKeyOf(ref) {
  if (typeof ref !== "string" || !ref || AGENTS[ref]) return ref;
  const specialist = (industry.active().specialists ?? []).find((sp) => sp.ref === ref);
  if (!specialist) return ref;
  const installed = Object.values(AGENTS).find((a) => a.custom && a.name === specialist.name && (!a.industry || a.industry === industry.active().id));
  if (installed) return installed.key;
  if (AGENTS[`x_${ref}`]) return `x_${ref}`;
  return STAND_IN[ref] && AGENTS[STAND_IN[ref]] ? STAND_IN[ref] : ref;
}

/** The directory key of a person a pack names by its own key (the installed contact), else the key as it is. */
const contactKeyOf = (key) => (isContactKey(key) && CONTACTS[industry.contactKey(key)] ? industry.contactKey(key) : key);

/** A pack's contact keys and specialist refs become the installed ones (the edition's people and agents). */
function localise(scenario) {
  const standIns = [];
  const agent = (ref) => {
    const key = agentKeyOf(ref);
    if (STAND_IN[ref] && key === STAND_IN[ref] && ref !== key) standIns.push(ref);
    return key;
  };
  const escalate = (key) => (AGENTS[key] || STAND_IN[key] ? agent(key) : contactKeyOf(key));
  const steps = scenario.steps.map((s) => ({
    ...s,
    ...(s.agent ? { agent: agent(s.agent) } : {}),
    ...(s.to ? { to: contactKeyOf(s.to) } : {}),
    ...(s.contact ? { contact: contactKeyOf(s.contact) } : {}),
    ...(typeof s.inputs?.to === "string" && s.inputs.to.startsWith("contact:") ? { inputs: { ...s.inputs, to: `contact:${contactKeyOf(s.inputs.to.slice(8))}` } } : {}),
    ...(s.partner && typeof s.partner === "object" ? { partner: { ...s.partner, contact: contactKeyOf(s.partner.contact) } } : {}),
    ...(s.sla?.escalateTo ? { sla: { ...s.sla, escalateTo: escalate(s.sla.escalateTo) } } : {}),
  }));
  return { scenario: { ...scenario, leadAgent: agent(scenario.leadAgent), steps }, standIns: [...new Set(standIns)] };
}

// ---------- the engine's steps ----------
// The step types a template may use that this server's engine checks (server/designer.js): each is probed once with a
// tiny process. A template using one the engine does not know yet is offered simplified (downgrade), never broken.
const PROBES = {
  parallel: [
    { id: "s1", type: "parallel", agent: "concierge", title: "Probe", branches: ["s2", "s3"], join: "all", next: "s9" },
    { id: "s2", type: "task", agent: "concierge", title: "A", next: "join" },
    { id: "s3", type: "task", agent: "concierge", title: "B", next: "join" },
  ],
  wait: [{ id: "s1", type: "wait", agent: "concierge", title: "Probe", for: "time", minutes: 5, next: "s9" }],
  subprocess: [{ id: "s1", type: "subprocess", agent: "concierge", title: "Probe", scenario: "Another process", inputs: {}, capture: "Probe", next: "s9" }],
  d365record: [{ id: "s1", type: "d365record", agent: "concierge", title: "Probe", op: "create", table: "task", fields: { subject: "Probe" }, capture: "Probe", next: "s9" }],
};
let gaps = null;

/** The newer step types this server's engine does not know (empty once server/designer.js checks them all). */
export function engineGaps() {
  if (gaps) return gaps;
  const known = (steps) => {
    try {
      checkScenario({ name: "Probe", leadAgent: "concierge", trigger: { type: "manual" }, subject: { type: "none" }, steps: [...steps, { id: "s9", type: "end", status: "completed", summary: "" }] }, "SC-000000");
      return true;
    } catch (error) {
      return !(error.errors ?? [error.message]).some((e) => /^Step 1: unknown step type/.test(String(e)));
    }
  };
  gaps = new Set(Object.entries(PROBES).filter(([, steps]) => !known(steps)).map(([type]) => type));
  return gaps;
}

const RECORD_NOUN = { opportunity: "opportunity", workorder: "work order", case: "case", task: "task", note: "note", account: "client account" };
const fieldLines = (fields) => Object.entries(fields ?? {}).map(([k, v]) => `${k}: ${v}`).join("\n");

/**
 * A process the engine can run today: the steps it does not know become the nearest it does (side-by-side branches run
 * one after the other, a wait or a sub-process becomes the lead agent's task, a Dynamics 365 record a Dynamics 365 task).
 * Returns { scenario, simplified: [types] }.
 */
export function downgrade(scenario, missing = engineGaps()) {
  const used = new Set(scenario.steps.map((s) => s.type));
  const simplified = [...missing].filter((t) => used.has(t));
  if (!simplified.length) return { scenario, simplified };
  const steps = scenario.steps.map((s) => ({ ...s }));
  const byId = new Map(steps.map((s) => [s.id, s]));
  const lead = scenario.leadAgent;
  if (missing.has("parallel"))
    for (const p of steps.filter((s) => s.type === "parallel")) {
      // Each branch's end (its route to "join") goes on to the next branch; the last one to where the join went.
      const starts = (p.branches ?? []).filter((b) => byId.has(b));
      starts.forEach((start, i) => {
        const onward = starts[i + 1] ?? p.next ?? "";
        const seen = new Set();
        const walk = (id) => {
          const s = byId.get(id);
          if (!s || seen.has(id)) return;
          seen.add(id);
          for (const key of ["next", "otherwise", "noAnswer", "timeout"]) if (s[key] === "join") s[key] = onward;
          for (const list of [s.outcomes, s.routes]) for (const o of list ?? []) if (o.next === "join") o.next = onward;
          for (const next of [s.next, s.otherwise, s.noAnswer, s.timeout, ...(s.outcomes ?? []).map((o) => o.next), ...(s.routes ?? []).map((o) => o.next)]) if (next && next !== onward) walk(next);
        };
        walk(start);
      });
      const titles = starts.map((b) => byId.get(b)?.title).filter(Boolean);
      Object.assign(p, { type: "task", agent: p.agent || lead, title: p.title || "Several pieces of work", detail: `One after the other: ${titles.join("; ") || "each branch"}.`, next: starts[0] ?? p.next ?? "" });
      delete p.branches;
      delete p.join;
    }
  for (const s of steps) {
    if (missing.has("wait") && s.type === "wait") {
      const what = s.for === "reply" ? `Waits for the reply to step ${steps.findIndex((x) => x.id === s.from) + 1}` : s.for === "condition" ? `Waits until ${s.until}` : `Waits ${s.minutes} minutes`;
      Object.assign(s, { type: "task", agent: s.agent || lead, title: s.title || "Wait", detail: what });
      for (const key of ["for", "from", "minutes", "until", "timeoutMinutes", "timeout", "capture"]) delete s[key];
    } else if (missing.has("subprocess") && s.type === "subprocess") {
      Object.assign(s, { type: "task", agent: s.agent || lead, title: s.title || `Run “${s.scenario}”`, detail: `Runs the process “${s.scenario}”${Object.keys(s.inputs ?? {}).length ? ` with ${fieldLines(s.inputs)}` : ""}.` });
      for (const key of ["scenario", "inputs", "capture", "otherwise"]) delete s[key];
    } else if (missing.has("d365record") && s.type === "d365record") {
      const noun = RECORD_NOUN[s.table] ?? "record";
      Object.assign(s, { type: "d365", agent: s.agent || lead, title: (s.title || `${s.op === "update" ? "Update" : "Create"} the ${noun}`).slice(0, 120), detail: `${s.op === "update" ? `Update the ${noun} whose ${s.match?.field} is “${s.match?.value}”` : `Create a ${noun}`}:\n${fieldLines(s.fields)}`.slice(0, 800) });
      for (const key of ["op", "table", "fields", "match", "regarding", "capture", "otherwise"]) delete s[key];
    }
  }
  return { scenario: { ...scenario, steps }, simplified };
}

// The gallery's group for the edition's classic data templates (after QNBN's service lines).
const DATA_GROUP = { telecom: { id: "data", name: "Dynamics 365 & vendors", blurb: "Lists, vendors and record triggers in Dynamics 365" }, hospitality: { id: "data", name: "Ready-made processes", blurb: "Dynamics 365 lists, vendors and AI decisions" } };

/**
 * The running edition's templates, the Telecommunications edition's QNBN library first, grouped by service, then the
 * classic data templates and the AI agents' and platform actions' ones (when the platform's actions they use are here):
 * { key, name, description, tags, complexity, steps, scenario, group, value, situation, involved, library, simplified, standIns }.
 */
export function templatesFor(edition = industry.active().id) {
  const telecom = editionOf(edition) === "telecom";
  const classic = (telecom ? TELECOM : HOTEL).map((t) => ({ ...t, group: DATA_GROUP[telecom ? "telecom" : "hospitality"], involved: telecom ? involvedIn(t.scenario) : null, library: false }));
  const library = telecom ? qnbnLibrary().map((t) => ({ ...t, library: true })) : [];
  const available = new Set(listActions({ edition }).map((a) => a.id));
  const platform = platformTemplates(edition)
    .filter((t) => t.actions.every((id) => available.has(id)))
    .map((t) => ({ ...t, group: PLATFORM_GROUP, involved: telecom ? involvedIn(withRecipients(t.scenario)) : null, library: false }));
  return [...library, ...classic, ...platform].map((t) => {
    const local = localise(structuredClone(t.scenario));
    const { scenario, simplified } = downgrade(local.scenario);
    return { key: t.key, name: t.scenario.name, description: t.scenario.description, tags: t.tags, complexity: t.complexity, steps: scenario.steps.length, scenario, group: t.group ?? null, value: t.value?.text ?? null, situation: t.situation ?? null, involved: t.involved ?? null, library: t.library, simplified, standIns: local.standIns };
  });
}

/** The gallery's groups, in order (QNBN's service lines, the work that spans them, the classic data templates, then the AI agents' and platform actions'). */
export const TEMPLATE_GROUPS = [...LIBRARY_GROUPS, DATA_GROUP.telecom, PLATFORM_GROUP];

export const TEMPLATE_SETS = { telecom: TELECOM, hospitality: HOTEL };
