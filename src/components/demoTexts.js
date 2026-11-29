// What was typed into each text box during the recorded live walkthrough of the QNBN console on production
// (explainer/script/walk-live, 30 October 2026) and the MWC Doha takes (explainer/script/mwc-takes.mjs, 31 October and
// 1 November 2026). The (i) under each box (DemoText.jsx) fills these in, so a presenter repeats a demo already known to
// work on this data: the same clients, circuits, people and records. A box typed into more than once lists each text.

// The MWC Doha hero request (take m1), the answer if the AI Orchestrator asks first, and the call alone (take m6).
const MWC_REQUEST =
  "GSMA needs 40G and 12 dark-fibre pairs at the DECC for MWC Doha within 72 hours: patching on the existing DECC to West Bay route, 12 joints, no excavation. Run it in parallel: check the capacity on the network twin; get Gulf FiberWorks' quote over A2A, have it approved, then book their splicing crew; have Karim call Peter Mwangi to confirm escorted access at the DECC; email GSMA the confirmed plan. When Peter confirms on site that the 12 pairs are patched and OTDR-tested, move SO-26-4216 to Handover in Dynamics 365, then verify it before you close it.";

export const DEMO = {
  // Search and jump to (chapter 0)
  search: "Ooredoo",
  // AI Orchestrator (chapter 2, and the MWC Doha takes)
  orchestrator: [
    { label: "Ask a question", text: "Which framework agreements need a renewal decision in the next six months, and what are they worth?" },
    { label: "Give a job · Ooredoo P1", text: "Ooredoo reports the Lusail Marina tower link is down. Open a P1 trouble ticket on their circuit, send our duty field engineer Khalid Al-Marri to restore it, and email Ooredoo's NOC the ticket number. Plan it now, do not ask me questions." },
    { label: "MWC Doha · GSMA's 40G", text: MWC_REQUEST },
    { label: "MWC Doha · if it asks first", text: "Patching on the existing DECC to West Bay route, 12 joints. Plan it now." },
    { label: "MWC Doha · Karim calls Peter", text: "Have Karim call Peter Mwangi now to confirm escorted access at the DECC tomorrow, 8 to noon, for Gulf FiberWorks' splicing crew on GSMA's MWC Doha job. Only this one call, nothing else." },
    // Spare parts and field dispatch (QNBN's inventory, kept live in Dynamics 365), planned on the local copy 1 November 2026.
    { label: "Faulty line card · stock, dispatch, reorder", text: "MAJOR ALARM: OLT-LUS-03 line card 4 failed at Lusail CO, about 412 GPON homes offline. Check the spare GPON OLT line cards in every store, reserve one at the store nearest Lusail CO, have Karim call our duty engineer Khalid Al-Marri to collect it and swap the card, issue the card to him, email Ooredoo and Vodafone the ETA, and if the spares fall below their minimum, have Amira reorder two from the vendor. Plan it now, do not ask me questions." },
  ],
  // A person's task in a running plan: Mark done with a note (chapter 2, and the MWC Doha take)
  taskNote: [
    { label: "Ooredoo P1 · Khalid on site", text: "On site, splice repaired, link restored.", who: /khalid/i },
    { label: "MWC Doha · Peter on site", text: "On site at the DECC: all 12 dark-fibre pairs patched, OTDR-tested and handed over.", who: /peter/i },
    { label: "MWC Doha · escorted access", text: "Escorted access confirmed for the crew." },
  ],
  // Decision Room (chapter 6)
  decisionTopic: "Should we replace the SH-DK-01 cable section this quarter instead of next year, after repeated cuts on it?",
  decisionNote: "Go with the panel. Keep the clients on the diverse route informed every hour.",
  // Guardrails (chapter 9): the pause, a guardrail in plain words, and a request tried against the rules
  pauseReason: "Network change freeze for the walkthrough",
  guardrail: "Agents must ask a finance approver before sending a client a credit note above QAR 10,000.",
  guardrailTrial: { label: "Amira approves QAR 150,000", text: "150000", agent: "finance", op: "po.approve" },
  // Messages, the SMS demo handset (chapter 15, and the MWC Doha take)
  sms: { text: "Hi, is there any network outage in West Bay or Lusail right now?", from: "G2001" },
  // CRM, Inventory tab: what a spare part is reserved for (the faulty line card story)
  partFor: "TT-26 · OLT-LUS-03 card 4 replacement, Lusail CO",
  // Microsoft Fabric, Build with AI (chapter 18)
  fabricReport: "Missions per day by agent over the last 30 days, the value the AI agents created, and what the AI cost to run",
  // Designer, Agent Studio (chapter 19)
  agentBrief: "A wayleave renewals agent who tracks expiring wayleave agreements with landowners and Ashghal, calls them to agree the renewal, and asks a manager to approve any fee above QAR 15,000.",
  agentQuestion: "What would you never do without approval?",
  // Documentation (chapter 21)
  docsSearch: "human in the loop",
  // Admin, Knowledge sources (chapter 24): a note the agents read, and a question tried against the index
  knowledgeNote: {
    name: "Planned works policy",
    text: "QNBN planned works policy: planned works on government circuits are scheduled only between 01:00 and 05:00 Doha time, with ten working days' notice to the client and to the CRA. Emergency works are exempt but must be reported to the client within one hour.",
  },
  knowledgeQuestion: "When can planned works on government circuits be scheduled?",
};
