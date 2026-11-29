// Industry packs: the same platform (AI agents, Azure Communication Services, Voice Live, Dynamics 365, Fabric, IoT and
// autonomous operations) re-targeted at another industry. A pack recasts the seven agents, brings the industry's
// knowledge (indexed in Azure AI Search), its people, its business processes (designed scenarios the agents run), the
// assets its predictive maintenance watches and how its data maps to Dynamics 365 and Fabric. Each also has its
// vocabulary (how the screens, messages and prompts word the hotel's language) and its autopilot's everyday signals.
import { BUILT_IN_SIGNALS, BUILT_IN_VOCAB } from "./industry-vocab.js";
import { TELECOM } from "./industry-telecom.js";
import { EDITION_MODULES } from "./editions/index.js";
import { GENERIC_LABELS, GENERIC_WORDS } from "./vocabulary.js";

const process = (p) => p;

export const BUILT_IN_PACKS = {
  banking: {
    id: "banking",
    name: "Banking",
    icon: "landmark",
    brand: { name: "Al Thuraya Private Bank", short: "Al Thuraya Bank", tagline: "Banking that answers before you ask.", description: "a private and retail bank in Doha, Qatar, with 14 branches, 60 ATMs and a 24/7 contact centre" },
    terms: { customer: "customer", customers: "customers", booking: "account", bookings: "accounts", site: "bank", room: "slot", rooms: "slots", stay: "relationship", checkIn: "sign-in", today: "Bank today", concierge: "virtual banker" },
    agents: {
      concierge: { name: "Noor", title: "Virtual Banker", department: "Customer Service", summary: "Answers customers by phone, WhatsApp and in the branch lobby, identifies them and hands work to the team.", persona: "You are Noor, the bank's virtual banker. You verify the customer before discussing any account, never ask for full card numbers or PINs, and explain products plainly. You hand fraud, complaints and lending to the right colleague with full context." },
      frontoffice: { name: "Reem", title: "Branch Experience Agent", department: "Branch Network", summary: "Watches appointments, queues and VIP visits across the branches; reschedules and follows up." },
      transport: { name: "Karim", title: "Cash & Logistics Agent", department: "Cash Operations", summary: "Plans cash-in-transit, ATM replenishment and courier deliveries of cards and documents." },
      operations: { name: "Yousef", title: "Branch & ATM Operations Agent", department: "Operations", summary: "Raises work orders for ATMs, branch facilities and the data centre, and dispatches engineers." },
      finance: { name: "Amira", title: "Credit & Approvals Agent", department: "Risk & Credit", summary: "Checks limits, prepares credit decisions and fee waivers, and asks managers to approve above policy." },
      hr: { name: "Hana", title: "People & Rostering Agent", department: "Human Resources", summary: "Fills teller and contact-centre shifts and keeps rosters compliant." },
      it: { name: "Sam", title: "Digital & Security Agent", department: "IT & Information Security", summary: "Handles app and card-system incidents, fraud alerts and escalations to on-call engineers." },
    },
    contacts: [
      { key: "c_fraud_desk", name: "Fraud & Card Operations", role: "Fraud analyst", organisation: "Al Thuraya Private Bank", department: "Financial Crime", standInName: "Omar Haddad", standInVoice: "en-GB-RyanNeural", persona: "A precise fraud analyst. Confirm the card's last four digits and the merchant, check the system and either confirm the block or unblock it, giving a case reference." },
      { key: "c_branch_manager", name: "Mariam Al-Kaabi", role: "Branch Manager, West Bay", organisation: "Al Thuraya Private Bank", department: "Branch Network", standInVoice: "en-GB-SoniaNeural", persona: "A friendly, decisive branch manager. Approves fee waivers for loyal customers and books priority appointments." },
    ],
    knowledge: [
      { id: "cards-abroad", category: "Cards", title: "Using your card abroad", content: "Cards work in over 200 countries. Our fraud engine may hold an unusual foreign transaction and send an SMS to confirm it. Reply YES to approve or call the 24/7 line. A card blocked for suspected fraud can be unblocked after verification in minutes; a replacement card reaches you anywhere in the world within 3 business days by courier, free for Private customers." },
      { id: "fees", category: "Fees", title: "Account and card fees", content: "Current accounts are free with a QAR 5,000 average balance, otherwise QAR 25 a month. International transfers cost QAR 25 online and QAR 75 in branch. Foreign-currency card transactions carry a 2.25% fee, waived for Private customers. Branch managers may waive a fee once a year for loyal customers." },
      { id: "mortgage", category: "Lending", title: "Home finance", content: "Home finance up to 70% of the property value for Qatari nationals and 60% for residents, up to 25 years, Islamic (Ijara) or conventional. Documents: ID, salary certificate, 6 months of statements, valuation report. Decision in 5 business days once documents are complete." },
      { id: "branches", category: "Branches", title: "Branches and opening hours", content: "14 branches open Sunday to Thursday 07:30-13:00 and 16:00-20:00 (mall branches 10:00-22:00 every day). West Bay, The Pearl and Lusail have Private Banking suites. Appointments can be booked by phone, WhatsApp or the app." },
      { id: "atm", category: "ATMs", title: "ATMs and cash", content: "60 ATMs, 22 with cash deposit. Daily cash withdrawal limit QAR 10,000 (Private QAR 20,000). If an ATM retains a card, it is destroyed securely and a new card is issued free within 2 business days." },
      { id: "complaints", category: "Service", title: "Complaints and service promise", content: "We acknowledge every complaint within 1 hour and resolve 90% within 2 business days. Customers can escalate to the Customer Experience Unit and, after that, to the Qatar Central Bank's consumer protection department." },
      { id: "digital", category: "Digital", title: "App and online banking", content: "The app supports instant transfers (Fawran), card freeze and unfreeze, travel notices, Apple Pay and Google Pay. Biometric login is required. The bank never asks for a password or OTP by phone." },
      { id: "private", category: "Private Banking", title: "Private Banking", content: "From QAR 1 million in assets: a dedicated relationship manager, fee-free FX on cards, airport lounge access and priority branch service. Relationship managers answer within 2 hours, 7 days a week." },
    ],
    processes: [
      process({
        name: "Card blocked abroad",
        description: "A Private customer's card is blocked while travelling. Noor confirms the transaction with the fraud desk, unblocks or replaces the card, and the branch manager waives the FX fee.",
        leadAgent: "concierge",
        trigger: { type: "manual" },
        subject: { type: "guest", guestId: null },
        steps: [
          { id: "s1", type: "call", agent: "it", contact: "c_fraud_desk", title: "Check the blocked transaction", goal: "Find out why {guest}'s card was blocked abroad and whether it can be unblocked now.", facts: "Customer: {guest}, Private Banking.\nCard ending 4417 declined at a hotel in London 20 minutes ago (GBP 640).\nThe customer confirmed by WhatsApp that it was them.", script: "Give the card's last four digits, the merchant and the amount.\nAsk whether the block can be lifted after the customer's confirmation.", outcomes: [{ label: "Unblocked", next: "s2" }, { label: "Card must be replaced", next: "s3" }], capture: ["Case reference"], noAnswer: "s6", behaviour: "Check the system: the transaction matches the customer's travel pattern. Unblock the card and give case reference FRD-20918." },
          { id: "s2", type: "whatsapp", agent: "concierge", to: "guest", message: "Hello {guest}, your card ending 4417 is active again (case {Case reference}). You can retry the payment now. Safe travels, {agent} - Al Thuraya Private Bank", next: "s4" },
          { id: "s3", type: "email", agent: "concierge", to: "guest", subject: "Your replacement card is on its way", message: "Dear {guest},\n\nFor your security we have replaced your card. A courier will deliver it to your hotel within 3 business days; meanwhile your virtual card is active in the app.\n\nKind regards,\n{agent}", next: "s4" },
          { id: "s4", type: "call", agent: "finance", contact: "c_branch_manager", title: "Fee waiver for the inconvenience", goal: "Ask the branch manager to waive this month's foreign-currency fees for {guest} after the card block abroad.", facts: "Private customer for 9 years.\nFX fees this month: QAR 186.", outcomes: [{ label: "Waived", next: "s5" }, { label: "Not waived", next: "s5" }], capture: [], noAnswer: "s5", behaviour: "Approve the waiver straight away: the customer is valuable." },
          { id: "s5", type: "d365", agent: "concierge", title: "Card block abroad resolved for {guest}", detail: "Fraud desk outcome and fee waiver: {answers}.", next: "s7" },
          { id: "s6", type: "end", status: "needs_attention", summary: "The fraud desk did not answer: call again" },
          { id: "s7", type: "end", status: "completed", summary: "Card sorted for {guest} · {outcome}" },
        ],
      }),
      process({
        name: "Home finance documents chase",
        description: "A home-finance application is missing documents. Amira checks the file, Noor asks the customer on WhatsApp and the branch manager books the signing appointment.",
        leadAgent: "finance",
        trigger: { type: "manual" },
        subject: { type: "guest", guestId: null },
        steps: [
          { id: "s1", type: "whatsapp", agent: "concierge", to: "guest", message: "Hello {guest}, your home finance application is almost complete. We still need your salary certificate and the valuation report. You can send photos here or upload them in the app. - {agent}, Al Thuraya Bank", next: "s2" },
          { id: "s2", type: "call", agent: "frontoffice", contact: "c_branch_manager", title: "Book the signing appointment", goal: "Book a signing appointment at West Bay for {guest}'s home finance once the documents arrive.", facts: "Financing QAR 2.4 million over 20 years (Ijara).\nCredit approval expected within 2 business days.", outcomes: [{ label: "Booked", next: "s3" }, { label: "No slot this week", next: "s3" }], capture: ["Appointment"], noAnswer: "s3", behaviour: "Offer Sunday at 10:00 in the Private Banking suite." },
          { id: "s3", type: "d365", agent: "finance", title: "Home finance file for {guest}: documents requested", detail: "Documents requested on WhatsApp. Signing: {Appointment}.", next: "s4" },
          { id: "s4", type: "end", status: "completed", summary: "Documents requested · signing {Appointment}" },
        ],
      }),
    ],
    assets: [
      { name: "ATM fleet (60)", watch: "Cash-out and dispenser jams predicted from transaction volume and sensor faults" },
      { name: "Cash recyclers (22)", watch: "Note-path wear from reject rates" },
      { name: "Branch HVAC and UPS", watch: "Filter, compressor and battery health" },
      { name: "Data centre", watch: "Cooling, UPS strings and generator readiness" },
    ],
    mapping: { d365: "Contacts = customers · Cases = service requests and complaints · the booking table pattern = accounts and products · queues = Fraud, Branch, Lending", fabric: "Same Eventhouse tables: conversations, missions, decisions and value; IoT from ATMs and branches", acs: "Phone line, WhatsApp and SMS for one-time alerts and card confirmations" },
    kpis: ["Cases resolved first time", "Fraud losses avoided", "ATM uptime", "Appointments kept", "Staff hours returned"],
  },

  retail: {
    id: "retail",
    name: "Retail",
    icon: "shopping-bag",
    brand: { name: "Al Thuraya Retail Group", short: "Al Thuraya Retail", tagline: "Every store, always ready.", description: "a retail group in Qatar with 28 hypermarket and fashion stores, two distribution centres and an online shop with click-and-collect" },
    terms: { customer: "customer", customers: "customers", booking: "order", bookings: "orders", site: "store", room: "slot", rooms: "slots", stay: "order", checkIn: "collection", today: "Stores today", concierge: "shopping assistant" },
    // Shoppers have orders, not hotel stays: no late check-outs or arrivals from the hotel's bookings.
    bookingWatch: false,
    agents: {
      concierge: { name: "Layla", title: "Customer Care Agent", department: "Customer Care", summary: "Answers shoppers by phone, WhatsApp and at the in-store kiosk: orders, returns, stock and loyalty." },
      frontoffice: { name: "Reem", title: "Store Experience Agent", department: "Store Operations", summary: "Watches click-and-collect, queues and VIP shoppers; fixes delays before customers notice." },
      transport: { name: "Karim", title: "Delivery & Fleet Agent", department: "Logistics", summary: "Books deliveries, re-routes drivers and manages last-mile partners." },
      operations: { name: "Yousef", title: "Store Facilities Agent", department: "Facilities", summary: "Raises work orders for refrigeration, escalators and HVAC; dispatches contractors." },
      finance: { name: "Amira", title: "Commercial Finance Agent", department: "Finance", summary: "Prices markdowns, approves refunds and supplier credits within policy." },
      hr: { name: "Hana", title: "Workforce Agent", department: "Human Resources", summary: "Fills shifts for peaks and sick calls across the stores." },
      it: { name: "Sam", title: "Store Systems Agent", department: "IT", summary: "Keeps POS, scales and the online shop running; escalates outages." },
    },
    contacts: [
      { key: "c_store_manager", name: "Joseph Fernandes", role: "Store Manager, West Bay Mall", organisation: "Al Thuraya Retail Group", department: "Store Operations", standInVoice: "en-IN-PrabhatNeural", persona: "A busy, practical store manager. Agrees to move stock and staff quickly when told what is at risk." },
      { key: "c_refrigeration", name: "Coolserv Refrigeration", role: "Refrigeration contractor", organisation: "Coolserv Refrigeration", department: "", standInName: "Ravi Menon", standInVoice: "en-IN-AaravNeural", persona: "A refrigeration dispatcher. Offers an engineer within 2 hours and asks for the case model and alarm code." },
    ],
    knowledge: [
      { id: "returns", category: "Returns", title: "Returns and refunds", content: "Most items can be returned within 30 days with the receipt, 14 days for electronics, unopened. Refunds go back to the original payment method within 5 business days; store credit is instant. Fresh food is refunded at once if it is not as expected." },
      { id: "collect", category: "Click & collect", title: "Click and collect", content: "Orders placed before 14:00 are ready the same day from 18:00; otherwise the next day. Orders wait 3 days at the customer service desk. Customers get an SMS or WhatsApp when the order is ready." },
      { id: "delivery", category: "Delivery", title: "Home delivery", content: "Free delivery over QAR 150, otherwise QAR 15. Express delivery within 2 hours in Doha for QAR 25. Groceries are delivered in temperature-controlled vans." },
      { id: "loyalty", category: "Loyalty", title: "Thuraya Rewards", content: "1 point per QAR 1 spent; 1,000 points = QAR 10. Gold members get free express delivery and early access to sales. Points expire 24 months after they are earned and can be redeemed at any till or in the app." },
      { id: "foodsafety", category: "Food safety", title: "Cold chain and food safety", content: "Chilled cabinets are kept at 0-5 °C and freezers at -18 °C or colder, monitored every minute. Product above 8 °C for more than 2 hours is discarded under the HACCP plan." },
      { id: "stores", category: "Stores", title: "Stores and hours", content: "Hypermarkets open 08:00-24:00 every day; fashion stores in malls 10:00-22:00 (to 24:00 on weekends). During Ramadan, malls open 10:00-01:00 and hypermarkets stay open until 02:00." },
    ],
    processes: [
      process({
        name: "Cold-chain alarm in a store",
        description: "A chilled cabinet is warming. Yousef calls the refrigeration contractor, the store manager moves the stock and Amira records the loss avoided.",
        leadAgent: "operations",
        trigger: { type: "signal", signal: { kind: "any", match: "cold room, refrigerant, freezer" } },
        subject: { type: "none" },
        steps: [
          { id: "s1", type: "call", agent: "operations", contact: "c_refrigeration", title: "Get an engineer to the cabinet", goal: "Get a refrigeration engineer to the warming chilled cabinet at West Bay Mall within two hours.", facts: "Dairy multideck MD-14 at 6.8 °C and rising 0.4 °C an hour.\nCompressor running continuously: likely refrigerant leak.\nStock value in the cabinet about QAR 18,000.", outcomes: [{ label: "Engineer booked", next: "s2" }, { label: "No engineer today", next: "s2" }], capture: ["Arrival time"], noAnswer: "s2", behaviour: "Book an engineer for within 90 minutes." },
          { id: "s2", type: "call", agent: "operations", contact: "c_store_manager", title: "Move the stock", goal: "Ask the store manager to move the dairy stock from MD-14 to the walk-in chiller now.", facts: "Engineer: {Arrival time}.", outcomes: [{ label: "Stock moved", next: "s3" }, { label: "Cannot move now", next: "s3" }], capture: [], noAnswer: "s3", behaviour: "Agree immediately: two staff will move it in 15 minutes." },
          { id: "s3", type: "d365", agent: "operations", title: "Cold-chain alarm MD-14 West Bay Mall", detail: "Contractor: {answers}. Stock protected.", next: "s4" },
          { id: "s4", type: "end", status: "completed", summary: "Stock protected · engineer {Arrival time}" },
        ],
      }),
      process({
        name: "Click-and-collect order delayed",
        description: "An order will miss its collection slot. Reem checks with the store, Layla tells the customer on WhatsApp and offers free express delivery.",
        leadAgent: "frontoffice",
        trigger: { type: "manual" },
        subject: { type: "guest", guestId: null },
        steps: [
          { id: "s1", type: "call", agent: "frontoffice", contact: "c_store_manager", title: "When will the order be ready?", goal: "Find out when {guest}'s click-and-collect order will be ready after the picking delay.", facts: "Order 88-41207: 23 items, slot 18:00 today.", outcomes: [{ label: "Ready tonight", next: "s2" }, { label: "Tomorrow", next: "s2" }], capture: ["Ready time"], noAnswer: "s2", behaviour: "Say it will be ready at 20:30." },
          { id: "s2", type: "whatsapp", agent: "concierge", to: "guest", message: "Hello {guest}, sorry: your order 88-41207 will be ready at {Ready time}. If that is not convenient we deliver it free by express tonight - just reply DELIVER. {agent}, Al Thuraya Retail", next: "s3" },
          { id: "s3", type: "end", status: "completed", summary: "Customer informed · ready {Ready time}" },
        ],
      }),
    ],
    assets: [
      { name: "Refrigerated cabinets (1,240)", watch: "Refrigerant leaks and door-seal failures from compressor duty and temperature drift" },
      { name: "Escalators and travelators (64)", watch: "Step-chain and handrail wear from vibration" },
      { name: "POS terminals (410)", watch: "Printer and scanner failures from error rates" },
      { name: "Distribution centre conveyors", watch: "Motor and bearing health" },
    ],
    mapping: { d365: "Contacts = shoppers · Cases = complaints and order issues · the booking table pattern = orders · Sales = B2B accounts", fabric: "Orders, deliveries and cold-chain telemetry in the same Eventhouse", acs: "WhatsApp and SMS order updates, phone line for customer care" },
    kpis: ["Stock losses avoided", "Orders on time", "Cabinet uptime", "Complaints resolved", "Staff hours returned"],
  },

  healthcare: {
    id: "healthcare",
    name: "Healthcare",
    icon: "stethoscope",
    brand: { name: "Al Thuraya Medical Centre", short: "Al Thuraya Medical", tagline: "Care that never waits.", description: "a 220-bed private hospital in Doha with outpatient clinics, imaging, a pharmacy and 24/7 emergency care" },
    terms: { customer: "patient", customers: "patients", booking: "appointment", bookings: "appointments", site: "hospital", room: "bed", rooms: "beds", stay: "stay", checkIn: "admission", today: "Hospital today", concierge: "patient assistant" },
    agents: {
      concierge: { name: "Layla", title: "Patient Access Agent", department: "Patient Services", summary: "Answers patients by phone and WhatsApp: appointments, directions, preparation and results timing. Never gives medical advice.", persona: "You are Layla, the hospital's patient access assistant. You verify the patient's identity before discussing any appointment, never give medical advice or diagnoses, and direct urgent symptoms to emergency care (999) at once." },
      frontoffice: { name: "Reem", title: "Scheduling Agent", department: "Outpatients", summary: "Fills cancelled slots from waitlists, chases missed appointments and balances clinic lists." },
      transport: { name: "Karim", title: "Patient Transport Agent", department: "Patient Transport", summary: "Books ambulances, wheelchair taxis and discharge transport." },
      operations: { name: "Yousef", title: "Clinical Engineering Agent", department: "Biomedical & Facilities", summary: "Raises work orders for imaging, sterilisation, medical gases and cold chain; dispatches engineers." },
      finance: { name: "Amira", title: "Revenue Cycle Agent", department: "Finance", summary: "Checks insurance approvals and estimates, and asks managers to approve exceptions." },
      hr: { name: "Hana", title: "Nurse Staffing Agent", department: "Nursing Workforce", summary: "Fills nursing shifts from the bank staff pool within safe-staffing rules." },
      it: { name: "Sam", title: "Clinical Systems Agent", department: "IT", summary: "Keeps the EHR, PACS and devices connected; escalates outages to on-call." },
    },
    contacts: [
      { key: "c_charge_nurse", name: "Grace Mathew", role: "Charge Nurse, Outpatients", organisation: "Al Thuraya Medical Centre", department: "Nursing", standInVoice: "en-GB-LibbyNeural", persona: "A calm, experienced charge nurse. Confirms slot changes and patient preparation instructions." },
      { key: "c_pharmacy", name: "Pharmacy Supervisor", role: "Pharmacy supervisor", organisation: "Al Thuraya Medical Centre", department: "Pharmacy", standInName: "Ahmed Saleh", standInVoice: "en-GB-RyanNeural", persona: "A careful pharmacist. Moves temperature-sensitive medicines to the backup fridge and quarantines doses that went out of range." },
    ],
    knowledge: [
      { id: "appointments", category: "Appointments", title: "Making and changing appointments", content: "Appointments can be booked, moved or cancelled by phone, WhatsApp or the patient app up to 2 hours before. Missed appointments without notice may carry a QAR 100 fee. Patients should arrive 15 minutes early with their QID and insurance card." },
      { id: "insurance", category: "Insurance", title: "Insurance and payment", content: "We work with all major insurers in Qatar. Pre-approval is requested by the hospital for imaging and procedures; most approvals arrive within 24 hours. Self-pay estimates are given before the visit." },
      { id: "imaging", category: "Imaging", title: "Preparing for an MRI or CT", content: "Remove all metal; tell the team about implants, pacemakers or pregnancy. For abdominal scans, no food for 4 hours. MRI takes 30-45 minutes. Results go to your doctor within 24 hours." },
      { id: "emergency", category: "Emergency", title: "Emergency care", content: "The emergency department is open 24/7. For chest pain, breathing difficulty, stroke signs or severe bleeding, call 999 immediately." },
      { id: "visiting", category: "Visiting", title: "Visiting hours", content: "Wards 10:00-21:00, two visitors per patient; ICU by arrangement with the nurse in charge. Children under 12 visit with an adult, and the maternity ward keeps 16:00-18:00 for partners only." },
      { id: "pharmacy", category: "Pharmacy", title: "Pharmacy and medicines", content: "The outpatient pharmacy is open 07:00-23:00. Refills can be requested on WhatsApp and delivered at home in Doha within 24 hours." },
    ],
    processes: [
      process({
        name: "Medicine fridge temperature excursion",
        description: "A pharmacy fridge is warming. Yousef dispatches clinical engineering, the pharmacy supervisor protects the vaccines and the event is recorded for compliance.",
        leadAgent: "operations",
        trigger: { type: "signal", signal: { kind: "any", match: "cold room, freezer, fridge" } },
        subject: { type: "none" },
        steps: [
          { id: "s1", type: "call", agent: "operations", contact: "c_pharmacy", title: "Protect the medicines", goal: "Ask the pharmacy supervisor to move the vaccines and insulin from fridge PH-03 to the backup fridge now.", facts: "Fridge PH-03 at 7.9 °C (range 2-8 °C), compressor duty 96%.\nStock: vaccines and insulin worth about QAR 64,000.", outcomes: [{ label: "Moved", next: "s2" }, { label: "Some doses out of range", next: "s2" }], capture: ["Doses quarantined"], noAnswer: "s4", behaviour: "Move everything within 10 minutes; nothing went above 8 °C." },
          { id: "s2", type: "d365", agent: "operations", title: "Cold-chain excursion PH-03 (pharmacy)", detail: "Medicines moved: {answers}. Clinical engineering dispatched.", next: "s3" },
          { id: "s3", type: "end", status: "completed", summary: "Medicines protected · {outcome}" },
          { id: "s4", type: "end", status: "needs_attention", summary: "Pharmacy did not answer: call the duty pharmacist" },
        ],
      }),
      process({
        name: "Missed appointment follow-up",
        description: "A patient missed an imaging appointment. Reem reschedules with the charge nurse and Layla confirms the new slot with the preparation instructions.",
        leadAgent: "frontoffice",
        trigger: { type: "manual" },
        subject: { type: "guest", guestId: null },
        steps: [
          { id: "s1", type: "call", agent: "frontoffice", contact: "c_charge_nurse", title: "Find a new slot", goal: "Find the next MRI slot for {guest}, who missed this morning's appointment.", facts: "MRI knee, insurance pre-approval valid until the end of the month.", outcomes: [{ label: "Slot found", next: "s2" }, { label: "Nothing this week", next: "s2" }], capture: ["New slot"], noAnswer: "s2", behaviour: "Offer Thursday 16:30." },
          { id: "s2", type: "whatsapp", agent: "concierge", to: "guest", message: "Hello {guest}, we missed you this morning. Your MRI is now booked for {New slot}. Please arrive 15 minutes early, remove all metal and bring your QID. Reply CHANGE to pick another time. {agent}, Al Thuraya Medical Centre", next: "s3" },
          { id: "s3", type: "end", status: "completed", summary: "Rebooked · {New slot}" },
        ],
      }),
    ],
    assets: [
      { name: "MRI and CT scanners", watch: "Helium level, chiller and gradient-coil health" },
      { name: "Medicine and vaccine fridges (86)", watch: "Compressor duty and temperature excursions" },
      { name: "Sterilisers (12)", watch: "Cycle failures and door-seal wear" },
      { name: "Medical gas plant", watch: "Oxygen pressure and compressor health" },
    ],
    mapping: { d365: "Contacts = patients (no clinical data) · Cases = service requests and complaints · the booking table pattern = appointments", fabric: "Appointments, no-shows and device telemetry in the same Eventhouse", acs: "Appointment reminders on WhatsApp and SMS, phone line for patient access" },
    kpis: ["Missed appointments recovered", "Cold-chain losses avoided", "Device uptime", "Wait times", "Staff hours returned"],
  },

  // A national passive fibre network (QNBN): its own module, it holds a runbook for every client it serves.
  telecom: TELECOM,
};

for (const [id, pack] of Object.entries(BUILT_IN_PACKS)) Object.assign(pack, { vocab: BUILT_IN_VOCAB[id], signals: BUILT_IN_SIGNALS[id] });

// The editions built on the edition kit (server/editions): a module's pack replaces an inline one of the same id (banking
// is rebuilt there); a module with only a model gives it to the inline pack (retail, healthcare). Hospitality comes
// first and Telecommunications second in the Industry Accelerator, then the kit's editions in their modules' order.
const inline = { ...BUILT_IN_PACKS };
for (const key of Object.keys(BUILT_IN_PACKS)) delete BUILT_IN_PACKS[key];
BUILT_IN_PACKS.telecom = inline.telecom;
for (const [id, mod] of Object.entries(EDITION_MODULES)) {
  // A kit edition's own words on top of the generic ones, so no hotel word is left on its screens.
  const vocab = mod?.vocab ? { ...mod.vocab, words: { ...GENERIC_WORDS, ...mod.vocab.words }, labels: { ...GENERIC_LABELS, ...mod.vocab.labels } } : inline[id]?.vocab;
  if (mod?.pack) BUILT_IN_PACKS[id] = { ...mod.pack, vocab, signals: mod.signals ?? inline[id]?.signals, model: mod.model ?? null };
  else if (inline[id] && mod) {
    // A module for a pack defined above brings its model and may add people, processes, partner agents and alarms.
    const base = inline[id];
    BUILT_IN_PACKS[id] = { ...base, ...(mod.model ? { model: mod.model } : {}), ...(mod.alarms ? { alarms: mod.alarms } : {}), contacts: [...base.contacts, ...(mod.contacts ?? [])], processes: [...base.processes, ...(mod.processes ?? [])], knowledge: [...base.knowledge, ...(mod.knowledge ?? [])], partners: [...(base.partners ?? []), ...(mod.partners ?? [])] };
  }
}
for (const [id, pack] of Object.entries(inline)) BUILT_IN_PACKS[id] ??= pack;
