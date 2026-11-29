// One-click examples for the Designer's two AI boxes, per industry edition: an agent to describe (Agent Studio) and a
// process to describe (Scenarios). Each names the edition's own agents and contacts, so the AI maps them exactly, and
// shows a different strength: several channels and languages, a spend limit with a person's approval, Dynamics 365,
// Microsoft Fabric, IoT, and two partners working on one problem. Agent texts stay within 600 characters and process
// texts within 1,200 (the boxes' limits).

export const AGENT_EXAMPLES = {
  hospitality: [
    {
      label: "Events & weddings",
      text: "An events and weddings agent that answers wedding and conference enquiries by phone, WhatsApp and email in English and Arabic, checks ballroom availability, builds a quote with catering per guest, opens a Dynamics 365 case for every enquiry, books a tasting with the chef, and asks the Director of Sales to approve any discount above 10% or any event above QAR 50,000.",
    },
    {
      label: "Guest recovery",
      text: "A guest recovery agent that reads every review and post-stay survey in English and Arabic, calls unhappy guests within the hour to apologise and fix the problem, offers gestures up to QAR 500 on its own and asks the Front Office Manager above that, records every case in Dynamics 365, and shares the week's trends from Microsoft Fabric.",
    },
    {
      label: "Energy & sustainability",
      text: "An energy and sustainability agent that watches the chillers, solar panels and EV chargers through the building's IoT sensors, predicts tomorrow's peak load from Microsoft Fabric, schedules pre-cooling before big events, raises a work order when equipment drifts, and asks the Chief Engineer before any change guests could feel.",
    },
  ],
  banking: [
    {
      label: "Mortgage advisor",
      text: "A mortgage advisor agent that answers home-loan questions by phone, WhatsApp and email in English and Arabic, checks a customer's eligibility against the bank's lending policy, books a branch appointment with a relationship manager, opens a Dynamics 365 case for every application, and asks the branch manager to approve any rate discount above 0.25%.",
    },
  ],
  retail: [
    {
      label: "Click and collect",
      text: "A click-and-collect agent that watches online orders, calls stores when an item is out of stock to find it in another branch, arranges same-day delivery with the delivery partner, messages customers on WhatsApp in English and Arabic, opens a Dynamics 365 case for every late order, and asks the store manager to approve refunds above QAR 1,000.",
    },
  ],
  healthcare: [
    {
      label: "Discharge coordinator",
      text: "A discharge coordinator agent that tracks the patients due to go home today, calls their families to arrange pick-up, books patient transport for those who need it, sends medication and follow-up appointment details by WhatsApp in English and Arabic, opens a Dynamics 365 case for any delay, and asks the charge nurse before changing a discharge time.",
    },
  ],
  telecom: [
    {
      label: "Major-incident communications",
      text: "A major-incident communications agent that watches the network for outages affecting government and enterprise customers, calls each affected customer's operations manager with an estimated fix time, sends updates every 30 minutes by email and WhatsApp, prepares the regulator's outage report, opens a Dynamics 365 case for each customer, and asks the duty NOC manager before sharing any root cause outside QNBN.",
    },
  ],
};

export const PROCESS_EXAMPLES = {
  hospitality: [
    {
      label: "Airport car no-show: two partners",
      text: "A guest calls the front desk before dawn: her airport chauffeur has not arrived and her flight leaves at 07:30. Karim calls Pearl Luxury Limousines to find the car. If it cannot reach the lobby within 10 minutes, he calls Omar Siddiqui at Doha Coach Lines to send a backup car straight away. Layla then sends the guest a WhatsApp with the driver, the car and the pickup time. If no car can be found, Karim calls the duty manager to send the hotel's own car. Finally Amira emails the finance manager to claim the no-show fee back from Pearl Luxury Limousines, and a Dynamics 365 task records the supplier failure for the next review.",
    },
    {
      label: "Laptop left behind",
      text: "A guest who checked out an hour ago calls: she left her laptop in her room and her flight leaves at 14:00. Layla asks Grace Otieno, the housekeeping supervisor, to search the room. If it is found, Karim books Pearl Luxury Limousines to rush it to Hamad International Airport, and Layla sends the guest a WhatsApp with the driver's name and where to meet him. If it is not found, the security control room checks the lost property log and the duty manager calls the guest back. Every case is recorded as a Dynamics 365 task.",
    },
    {
      label: "Banquet staff cover",
      text: "Two hours before a 300-guest wedding banquet, two waiters call in sick. Hana calls the standby staff, Maria Santos and Joseph Mensah, to offer the shift. If neither can come, she calls Leila Haddad, the HR manager, to approve agency staff. Hana then emails the Banquets & F&B team who is coming, and a Dynamics 365 task records the cover for payroll.",
    },
  ],
  banking: [
    {
      label: "Card blocked abroad",
      text: "When the fraud system blocks a customer's card abroad, Noor calls the customer to confirm the payments. If the customer recognises them, she calls Fraud & Card Operations to unblock the card and sends the customer a WhatsApp confirmation. If not, the card stays blocked, Amira emails the customer the dispute form, and Noor calls Mariam Al-Kaabi, the branch manager, to approve an emergency replacement card. A Dynamics 365 task records the case.",
    },
  ],
  retail: [
    {
      label: "Freezer about to fail",
      text: "When a freezer at West Bay Mall is predicted to fail tonight, Yousef calls Coolserv Refrigeration to book an engineer within two hours. If they cannot come in time, he calls Joseph Fernandes, the store manager, to move the frozen stock to the backup freezer and approve the transfer. Hana emails the night team the plan, and a Dynamics 365 task records the service visit.",
    },
  ],
  healthcare: [
    {
      label: "Vaccine fridge out of range",
      text: "When the vaccine fridge in Outpatients goes out of range, Yousef calls the Pharmacy Supervisor to move the doses to the backup fridge and quarantine any that went out of range. If the supervisor does not answer, he calls Grace Mathew, the charge nurse, to do it. Reem then emails the clinic the plan, Layla sends the patients booked for vaccination today a WhatsApp if their appointment must move, and a Dynamics 365 task records the incident.",
    },
  ],
  telecom: [
    {
      label: "Ooredoo's 5G tower batch: four partners",
      text: "When Ooredoo orders 12 tower links, plan them, get permits from Ashghal, book Gulf FiberWorks, keep Ooredoo updated weekly and log everything in Dynamics 365.",
    },
    {
      label: "Fibre cut to a hospital",
      text: "When a fibre cut takes down links to Hamad Medical Corporation, Karim calls Khalid Al-Marri, the duty field engineer, to go to the site. If he cannot be there within an hour, Karim calls Arjun Nair at Gulf FiberWorks to send a splicing crew. Layla calls Thomas George at Hamad Medical Corporation with the estimated fix time, Amira emails Dana Al-Khater at the CRA if the outage lasts more than four hours, and a Dynamics 365 task records the incident.",
    },
    {
      label: "Planned works: side by side, with time limits",
      text: "Before planned works on a fibre route, Yousef plans the change window, then at the same time gets the dig permit from Ashghal and books a Gulf FiberWorks crew. The duty NOC manager approves the window. Layla emails every affected client a week before and waits for their reply for two days. When the work is done, Yousef updates the case in Dynamics 365 and Layla tells the clients the route is back; if the crew has not confirmed within four hours, the duty NOC manager is told.",
    },
    {
      label: "Billing dispute with a reply",
      text: "When a client disputes an invoice, Amira checks the usage and the contract and opens a case in Dynamics 365. Reem proposes a credit note, which the duty NOC manager approves above QAR 20,000. Layla emails the client the outcome and waits up to three days for their answer; if they accept, Amira closes the case as resolved, and if they do not answer, Reem calls them.",
    },
  ],
};

/** "Hire an agent for this process": a specialist and the process it runs, in one description (600 characters at most). */
export const HIRE_EXAMPLES = {
  hospitality: [
    {
      label: "Wedding coordinator",
      text: "A wedding coordinator agent: when a wedding is booked it confirms the menu with the executive chef, books the florist and the band at the same time, sends the couple a weekly update by email, asks the Director of Sales to approve any discount above 10% and records everything in Dynamics 365.",
    },
  ],
  telecom: [
    {
      label: "Operator tower delivery",
      text: "An operator delivery agent for 5G tower batches: when Ooredoo orders tower links it plans them, gets the permits from Ashghal, books Gulf FiberWorks, keeps Ooredoo updated weekly and logs everything in Dynamics 365.",
    },
    {
      label: "Billing resolution",
      text: "A billing resolution agent: when a client disputes an invoice it checks the usage and the contract, proposes a credit note that the duty NOC manager approves above QAR 20,000, emails the client the outcome, waits for their answer and closes the case in Dynamics 365.",
    },
    {
      label: "New joiners at the central offices",
      text: "An onboarding agent for new joiners at the central offices: it requests their badge and system access, books their safety induction, tells their manager when they are ready and records the tasks in Dynamics 365.",
    },
    {
      label: "Damage cost recovery",
      text: "A cost recovery agent for fibre damaged by others: it gathers the evidence from the NOC, asks Ashghal who held the dig permit, raises the claim with the contractor, follows it up every week until it is paid and logs it in Dynamics 365.",
    },
  ],
};

/** The running edition's hire examples (an industry pack generated with AI gets the agent examples instead). */
export const hireExamples = (industry) => HIRE_EXAMPLES[industry?.id ?? "hospitality"] ?? agentExamples(industry);

/** The running edition's agent examples: its own, or for an industry pack generated with AI one in its own words. */
export const agentExamples = (industry) => AGENT_EXAMPLES[industry?.id ?? "hospitality"] ?? [genericAgent(industry)];

/**
 * The running edition's process examples: its own, or for an industry pack generated with AI one built from its own
 * words and agents and the organisation's own people (every edition has them), so every name the AI reads exists.
 */
export const processExamples = (industry, data) => PROCESS_EXAMPLES[industry?.id ?? "hospitality"] ?? genericProcess(industry, data);

const termsOf = (industry) => ({ customer: "customer", customers: "customers", ...industry?.terms });

function genericAgent(industry) {
  const t = termsOf(industry);
  return {
    label: `${t.customer[0].toUpperCase()}${t.customer.slice(1)} care`,
    text: `A ${t.customer} care agent for ${industry?.name ?? "the business"} that answers ${t.customers}' questions by phone, WhatsApp and email in English and Arabic, opens a Dynamics 365 case for every request, books follow-ups with the right team, sends the ${t.customer} a summary after each case, and asks the duty manager to approve any refund or goodwill gesture above QAR 1,000.`,
  };
}

function genericProcess(industry, data) {
  const t = termsOf(industry);
  const agent = (key) => data?.agents?.find((a) => a.key === key)?.name;
  const person = (key) => data?.contacts?.find((c) => c.key === key)?.name;
  const [desk, ops, money] = ["concierge", "operations", "finance"].map(agent);
  const [engineer, duty, finance] = ["duty_engineer", "duty_manager", "finance_manager"].map(person);
  if (![desk, ops, money, engineer, duty, finance].every(Boolean)) return [];
  return [
    {
      label: `Urgent ${t.customer} fault`,
      text: `When a ${t.customer} reports an urgent fault, ${desk} records it in Dynamics 365 and ${ops} calls ${engineer}, the duty engineer, to fix it. If they cannot be there within an hour, ${ops} calls ${duty}, the duty manager, to send another team. ${desk} then sends the ${t.customer} a WhatsApp with the plan and the arrival time, and if a refund above QAR 1,000 is due, ${money} emails ${finance}, the finance manager, to approve it.`,
    },
  ];
}
