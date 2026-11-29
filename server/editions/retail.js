// The Retail edition's own systems and runbooks: Al Thuraya Retail Group, 28 hypermarket and fashion stores in Qatar,
// two distribution centres and an online shop with click-and-collect. Its pack (brand, terms, the seven agents, the
// first two people, knowledge and processes) is defined in server/industry-packs.js; this module brings the home page
// model, the operations board, the Dynamics 365 records and the acronyms, and adds people, store runbooks (a cold room
// failing, card payments down, a promoted line out of stock, containers held at the port), two partner agents and the
// alarm source. Cold-chain probes, store systems and footfall sensors start the runbooks, contractors and the acquirer
// are called, customers hear the same facts at the same time, spend above the limit goes to a person and every step
// lands on the Dynamics 365 case. Organisation, suppliers, customers, partners, people, IDs and figures are
// demonstration data; authorities and places are Qatar's.
const process = (p) => p;
const ORG = "Al Thuraya Retail Group";

const contacts = [
  { key: "c_rt_hypermarket_manager", name: "Nasser Al-Marri", role: "Store Manager, Lusail Hypermarket", organisation: ORG, department: "Store Operations", standInVoice: "ar-QA-MoazNeural", persona: "The store manager of Lusail Hypermarket, the group's busiest store. Decisive on the shop floor: moves stock and staff at once when told the temperature and the value at risk, asks how long the engineer will be and keeps the HACCP log signed." },
  { key: "c_rt_food_safety", name: "Dr. Hanan Khoury", role: "Food Safety & Quality Manager", organisation: ORG, department: "Quality Assurance", standInVoice: "ar-QA-AmalNeural", persona: "The group's food safety and quality manager. Applies the HACCP plan exactly: asks for the probe readings and how long the product was above 8 °C, decides what is kept and what is discarded, and keeps the record ready for a food inspection." },
  { key: "c_rt_pos_technician", name: "Rowena Santos", role: "Store Systems Field Technician (on call)", organisation: ORG, department: "IT · Store Systems", standInVoice: "en-PH-RosaNeural", persona: "The on-call store systems technician. Asks which tills and which error code, carries pre-configured spare tills, PIN pads and 4G backup terminals in the van and gives a realistic ETA through Doha's evening traffic." },
  { key: "c_rt_acquirer_lead", name: "Daniel Okafor", role: "Merchant Services Manager, Gulf Merchant Payments", organisation: "Gulf Merchant Payments", department: "Merchant Services", standInVoice: "en-NG-AbeoNeural", persona: "The card acquirer's merchant services manager. Confirms what the processor sees for each merchant ID, gives an incident reference and a restore time, offers stand-in authorisation and 4G backup terminals, and sends the reason-for-outage report within 2 working days." },
  { key: "c_rt_dc_controller", name: "Vikram Rao", role: "Inventory Controller, Birkat Al Awamer DC", organisation: ORG, department: "Supply Chain", standInVoice: "en-IN-AaravNeural", persona: "The inventory controller of the Birkat Al Awamer distribution centre. Checks the stock and the bin in the warehouse system before promising, reserves units against a transfer order and puts them on the next store shuttle (10:00, 14:00 and 18:00)." },
  { key: "c_rt_category_manager", name: "Rania Mansour", role: "Category Manager, Electronics", organisation: ORG, department: "Buying & Merchandising", standInVoice: "en-US-EmmaMultilingualNeural", persona: "The electronics category manager who owns the weekend promotion. Wants every store's shelf full before the evening peak, agrees transfers from the DC and sets reorder quantities from the sell-through, at the supplier's framework price." },
  { key: "c_rt_supplier_kam", name: "Kevin Liu", role: "Key Account Manager, Shenzhen Brightview Electronics", organisation: "Shenzhen Brightview Electronics", department: "Gulf Accounts", standInVoice: "en-CA-LiamNeural", persona: "The own-label TV maker's key account manager for the Gulf. Confirms stock at the regional hub, the earliest shipment and the framework price, and asks for every purchase order in writing." },
  { key: "c_rt_forwarder_ops", name: "Peter Mwangi", role: "Operations Supervisor, Gulf Gate Logistics", organisation: "Gulf Gate Logistics", department: "Hamad Port Operations", standInVoice: "en-KE-ChilembaNeural", persona: "The freight forwarder's operations supervisor at Hamad Port. Knows each container's status and hold reason, books customs inspection slots and trucks, and quotes priority handling at the tariff before committing." },
  { key: "c_rt_b2b_buyer", name: "Aoife Brennan", role: "Purchasing Manager, Pearl Hospitality Group", organisation: "Pearl Hospitality Group", department: "Purchasing", standInVoice: "en-IE-EmilyNeural", persona: "The purchasing manager of four hotels in West Bay and Lusail, a B2B account with a weekly dry-goods delivery. Accepts a short delay with notice and a substitute, and wants the new delivery date in writing." },
];

const partners = [
  {
    id: "gulf-merchant-payments",
    organisation: "Gulf Merchant Payments",
    name: "Gulf Merchant Payments Agent",
    role: "Card acquirer and payment processor for the stores' tills",
    kind: "Payment processor",
    color: "#0f766e",
    contact: "c_rt_acquirer_lead",
    skills: [["status", "Authorisation status", "What the processor sees for a store's merchant ID and terminals: errors, cause and restore time"], ["stand-in", "Stand-in authorisation", "Approve card payments offline up to a floor limit while a store's link is down"], ["backup", "Backup terminals", "4G standalone card terminals delivered to a store"]],
    persona: "You are the AI agent of Gulf Merchant Payments, the card acquirer for Al Thuraya Retail Group's tills. You answer from the processor's monitoring only: what you see for the store's merchant ID, the cause, the restore time and the incident reference. You can switch on stand-in authorisation up to the floor limit and send 4G backup terminals; you never share other merchants' data.",
    facts: {
      merchant: "Al Thuraya Retail Group · 28 stores · merchant group 4471-0028",
      host: "Authorisation host up: 99.98% of other merchants' payments approved",
      affected: [{ store: "West Bay Mall", merchantId: "4471-0028-07", terminals: 16, failing: 14, error: "host timeout (response code 91)", since: "18:52", cause: "the store's leased line to our payment gateway is dropping packets after a router fault at the line provider's exchange" }],
      restoreEstimate: "about 60 minutes, by moving the store to our 4G backup path",
      standIn: { available: true, floorLimitQar: 500, maxHours: 6 },
      backupTerminals: { inDoha: 12, deliveryMinutes: 45 },
      outageReport: "reason for outage within 2 working days",
    },
    refPrefix: "GMP",
  },
  {
    id: "gulf-gate-logistics",
    organisation: "Gulf Gate Logistics",
    name: "Gulf Gate Logistics Agent",
    role: "Freight forwarder and customs broker at Hamad Port",
    kind: "Logistics",
    color: "#b45309",
    contact: "c_rt_forwarder_ops",
    skills: [["containers", "Container status", "Where a container is at Hamad Port: discharged, held, inspected or released"], ["clearance", "Customs clearance", "The hold reason, inspection slots and the clearance time"], ["delivery", "Delivery to the DC", "Trucks and delivery slots from Hamad Port to the distribution centres"]],
    persona: "You are Gulf Gate Logistics' AI agent, the freight forwarder and customs broker of Al Thuraya Retail Group at Hamad Port. You answer from the container tracking and the customs status only, give the earliest inspection and delivery slots you can really book, and quote priority handling at your tariff before committing.",
    facts: {
      shipment: "Bill of lading GGL-SH-26-7741 · Orient Rice Traders · basmati rice 10 kg · 3 × 40 ft containers (5,400 bags)",
      containers: [{ id: "GGLU 482915-3", status: "Discharged · held for customs inspection" }, { id: "GGLU 482920-1", status: "Discharged · held for customs inspection" }, { id: "GGLU 482934-8", status: "Discharged · held for customs inspection" }],
      holdReason: "selected for a physical inspection and a food sample test",
      inspectionSlots: [{ slot: "tomorrow 08:00", type: "priority" }, { slot: "in 3 days, 10:00", type: "standard" }],
      releaseAfterInspectionHours: 6,
      delivery: { trucks: 3, to: "Birkat Al Awamer DC", earliest: "tomorrow 16:00 if inspected at 08:00", driveMinutes: 40 },
      freeStorageEnds: "tomorrow 23:59",
      tariff: { priorityInspectionQar: 4800, deliveryPerTruckQar: 1650, storagePerContainerPerDayQar: 350 },
    },
    refPrefix: "GGL",
  },
];

const alarms = { source: "Store systems, cold-chain and footfall sensors", example: "CRITICAL ALARM · Lusail Hypermarket walk-in cold room CR-02 at 9.6 °C: refrigeration rack RK-2 compressor tripped" };

const coldRoom = process({
  name: "Cold room failure at a hypermarket: engineer, stock moved and food safety",
  group: "Cold chain & facilities",
  description: "A walk-in cold room at Lusail Hypermarket warms after its rack compressor trips. The store moves the stock, Yousef checks the spare compressor and dispatches the refrigeration contractor, Karim sends a reefer trailer, the food safety manager decides under HACCP, a person approves the repair and the work order keeps every answer.",
  leadAgent: "operations",
  trigger: { type: "signal", signal: { kind: "any", match: "walk-in cold room, refrigeration rack, discharge pressure" } },
  subject: { type: "none" },
  alarm: "CRITICAL ALARM · Lusail Hypermarket walk-in cold room CR-02 at 9.6 °C (limit 5 °C): refrigeration rack RK-2 compressor 2 tripped on high discharge pressure",
  steps: [
    { id: "s1", type: "task", agent: "operations", title: "Assess the cold room and the stock at risk", detail: "CR-02 (dairy and chilled meat) at 9.6 °C and rising 0.4 °C every 10 minutes since compressor 2 on rack RK-2 tripped at 06:52. About QAR 410,000 of chilled stock inside. Under the HACCP plan, product above 8 °C for more than 2 hours is discarded: CR-02 passed 8 °C at 07:05.", next: "s2" },
    { id: "s2", type: "call", agent: "operations", contact: "c_rt_hypermarket_manager", title: "Move the most sensitive stock now", goal: "Get the Lusail Hypermarket store manager to move the fresh meat and dairy from cold room CR-02 into cold room CR-01 and the backup chillers now.", facts: "CR-02 at 9.6 °C (limit 5 °C): rack RK-2 compressor 2 tripped at 06:52.\nAbout QAR 410,000 of chilled stock inside; product above 8 °C for more than 2 hours is discarded (CR-02 passed 8 °C at 07:05).\nCR-01 is at 3.1 °C with free space.", outcomes: [{ label: "Stock being moved", next: "s3" }, { label: "Not enough space", next: "s3" }], capture: ["Stock moved", "Space left"], noAnswer: "s3", behaviour: "Agree at once: six staff move the fresh meat and dairy into CR-01 within 30 minutes. There is room for about two-thirds of it, so ask for a reefer trailer for the rest." },
    { id: "s3", type: "data", agent: "operations", title: "Check the spare rack compressor", question: "Is a 15 kW semi-hermetic rack compressor in stock at the facilities spares store of the Birkat Al Awamer DC, in which bin, and is one already reserved?", capture: "Spares check", next: "s4" },
    { id: "s4", type: "call", agent: "operations", contact: "c_refrigeration", title: "Dispatch the refrigeration engineer", goal: "Get a Coolserv refrigeration engineer to Lusail Hypermarket to restore walk-in cold room CR-02 within two hours.", facts: "Walk-in cold room CR-02, Lusail Hypermarket: 9.6 °C. Rack RK-2 compressor 2 tripped on high discharge pressure at 06:52 (alarm code HP-2); compressor 1 runs alone at full load.\nSpare compressor: {Spares check}\nStock: {Stock moved}", outcomes: [{ label: "Engineer dispatched", next: "s5" }, { label: "No engineer within two hours", next: "s11" }], capture: ["Engineer ETA", "Likely fault"], noAnswer: "s11", behaviour: "Dispatch an engineer to arrive within 75 minutes. A trip on high discharge pressure is most likely a failed condenser fan motor, so he brings one; if the compressor itself has failed he collects the spare from the Birkat Al Awamer DC. Quote the emergency call-out and repair at up to QAR 38,400." },
    { id: "s5", type: "task", agent: "transport", title: "Send a reefer trailer for the overflow", detail: "Reefer trailer RT-07, set to 2 °C, leaves the Industrial Area fresh DC for Lusail Hypermarket to hold the chilled stock cold room CR-01 cannot take. Space left in CR-01: {Space left}.", next: "s6" },
    { id: "s6", type: "call", agent: "operations", contact: "c_rt_food_safety", title: "Get the food safety decision", goal: "Get the food safety manager's decision, under the HACCP plan, on the dairy and meat that was in cold room CR-02.", facts: "CR-02 passed 8 °C at 07:05 and peaked at 9.6 °C.\nStock moved: {Stock moved}\nEngineer: {Engineer ETA} · likely fault: {Likely fault}", outcomes: [{ label: "Probe and keep what is in range", next: "s7" }, { label: "Discard the cold room's stock", next: "s7" }], capture: ["Food safety decision", "Stock discarded"], noAnswer: "s7", behaviour: "Decide: probe every pallet; anything that was above 8 °C for more than 2 hours is discarded and recorded in the HACCP log, the rest goes back on sale. Expect about QAR 26,000 of fresh mince and soft cheese to be discarded." },
    { id: "s7", type: "approval", agent: "finance", title: "Approve the emergency refrigeration repair", op: "po.approve", amount: 38400, signOff: true, detail: "Coolserv Refrigeration emergency call-out and repair of rack RK-2 at Lusail Hypermarket, above the QAR 25,000 facilities limit. Stock protected: about QAR 384,000 of the QAR 410,000 that was in CR-02.", next: "s8", otherwise: "s12" },
    { id: "s8", type: "whatsapp", agent: "operations", to: "c_rt_hypermarket_manager", message: "CR-02 update: Coolserv engineer {Engineer ETA} (likely {Likely fault}), repair approved. Reefer trailer RT-07 is on its way for the overflow. Food safety: {Food safety decision}. Please keep the HACCP log signed every 30 minutes until CR-02 is below 5 °C. - {agent}", next: "s9" },
    { id: "s9", type: "d365", agent: "operations", title: "Work order: cold room CR-02, Lusail Hypermarket (rack RK-2)", detail: "Alarm 06:52 · CR-02 peaked at 9.6 °C · compressor 2 tripped on high discharge pressure.\nSpare compressor: {Spares check}\nStock moved: {Stock moved} · reefer trailer RT-07 for the overflow\nEngineer: {Engineer ETA} · {Likely fault}\nFood safety: {Food safety decision} · discarded: {Stock discarded}", next: "s10" },
    { id: "s10", type: "end", status: "completed", summary: "Stock moved · engineer {Engineer ETA} · {Food safety decision}" },
    { id: "s11", type: "end", status: "needs_attention", summary: "No refrigeration engineer within two hours: the facilities manager calls the standby contractor" },
    { id: "s12", type: "end", status: "needs_attention", summary: "Repair not approved: the facilities manager decides the repair route" },
  ],
});

const cardOutage = process({
  name: "Card payments down at a mall store: the acquirer, backup terminals and the store",
  group: "Store systems",
  description: "Most tills at the West Bay Mall store decline cards at the evening peak. Sam checks the store and the spares, asks the acquirer's agent what it sees, the store manager keeps card customers on the working tills, a technician brings 4G backup terminals and the acquirer is asked in writing for its reason-for-outage report.",
  leadAgent: "it",
  trigger: { type: "signal", signal: { kind: "any", match: "card payments failing, host timeout, tills declining, payment outage" } },
  subject: { type: "none" },
  alarm: "MAJOR ALARM · Card payments failing at West Bay Mall: 14 of 16 tills declining with host timeout since 18:52; cash and loyalty points only",
  steps: [
    { id: "s1", type: "task", agent: "it", title: "Scope the outage", detail: "Since 18:52, 14 of the 16 tills at West Bay Mall decline cards with a host timeout (response code 91); tills 3 and 9 still approve. Cash, loyalty points, the store network and the online shop work, so the fault is on the payment path. Evening peak: about QAR 38,000 an hour of card sales at risk.", next: "s2" },
    { id: "s2", type: "data", agent: "it", title: "Check the store and the spares", question: "What are the West Bay Mall store's sales and footfall today against plan, and how many pre-configured spare POS tills and 4G backup routers are in stock at the IT depot of the Birkat Al Awamer DC?", capture: "Store and spares", next: "s3" },
    { id: "s3", type: "partner", agent: "it", partner: "gulf-merchant-payments", title: "Ask the acquirer's agent what it sees", message: "Since 18:52, 14 of the 16 tills at our West Bay Mall store (merchant ID 4471-0028-07) decline cards with a host timeout. What do you see for this merchant ID, what is the cause and the restore time, and can you switch on stand-in authorisation for the store now?", capture: "Acquirer reply", next: "s4" },
    { id: "s4", type: "call", agent: "it", contact: "c_store_manager", title: "Keep the store selling", goal: "Keep the West Bay Mall store selling until card payments are back: card customers to the two working tills and staff telling the queues.", facts: "Since 18:52, 14 of 16 tills decline cards with a host timeout; tills 3 and 9 still approve.\nThe acquirer says: {Acquirer reply}\nA technician is coming with 4G backup terminals.", outcomes: [{ label: "Working tills on cards", next: "s5" }, { label: "Queues too long", next: "s5" }], capture: ["Tills taking cards", "Queue now"], noAnswer: "s5", behaviour: "Agree at once: tills 3 and 9 take card payments only, two staff tell the queues where to pay by card, and about 40 customers are queuing now." },
    { id: "s5", type: "call", agent: "it", contact: "c_rt_pos_technician", title: "Dispatch the store systems technician", goal: "Get the on-call store systems technician to West Bay Mall with 4G backup terminals and a spare 4G router.", facts: "West Bay Mall: 14 of 16 tills decline cards (host timeout) since 18:52.\nAcquirer: {Acquirer reply}\nStore: {Tills taking cards} · {Queue now}\nSpares: {Store and spares}", outcomes: [{ label: "On the way", next: "s6" }, { label: "Cannot go now", next: "s10" }], capture: ["Technician ETA"], noAnswer: "s10", behaviour: "Say you are on the way from the IT depot with four 4G backup terminals and a spare 4G router, about 30 minutes, and that you can move the store's payment traffic to the 4G path once the acquirer agrees." },
    { id: "s6", type: "sms", agent: "it", to: "c_store_manager", message: "West Bay Mall cards: technician {Technician ETA} with four 4G backup terminals. Keep tills 3 and 9 on cards until then. - {agent}, Store Systems", next: "s7" },
    { id: "s7", type: "email", agent: "it", to: "c_rt_acquirer_lead", subject: "West Bay Mall (MID 4471-0028-07): card outage since 18:52", message: "Dear {recipient},\n\nSince 18:52 today 14 of the 16 tills at our West Bay Mall store have declined cards with a host timeout. Your agent confirmed: {Acquirer reply}\n\nPlease keep stand-in authorisation on until the store is back on its primary path, confirm the restore time, and send the reason-for-outage report within 2 working days.\n\n{agent}, Al Thuraya Retail Store Systems", next: "s8" },
    { id: "s8", type: "d365", agent: "it", title: "Store systems incident: card payments at West Bay Mall", detail: "18:52 · 14 of 16 tills · host timeout (response code 91).\nStore and spares: {Store and spares}\nAcquirer: {Acquirer reply}\nStore: {Tills taking cards} · queue {Queue now}\nTechnician: {Technician ETA}\nIf the acquirer reports a security cause, report it to the National Cyber Security Agency (NCSA).", next: "s9" },
    { id: "s9", type: "end", status: "completed", summary: "Cards on {Tills taking cards} · technician {Technician ETA} · outage report requested" },
    { id: "s10", type: "end", status: "needs_attention", summary: "No technician on the way: the IT duty manager sends the standby technician" },
  ],
});

const promotionStockOut = process({
  name: "Promoted TV out of stock in a store: DC check, transfer and reorder",
  group: "Stock & supply",
  description: "The weekend promotion's 65-inch TV is gone from the shelf at Al Rayyan Hypermarket. Reem checks the stock in the DC and the store, the DC reserves units and puts them on the next shuttle, the category manager sets the reorder, a person approves the purchase order and the supplier gets it in writing.",
  leadAgent: "frontoffice",
  trigger: { type: "signal", signal: { kind: "any", match: "promotion stock-out, promoted line, shelf gap" } },
  subject: { type: "none" },
  alarm: "WARNING · Promotion stock-out: own-label 65-inch 4K TV at 0 on the shelf at Al Rayyan Hypermarket (weekend promotion, 31 sold yesterday)",
  steps: [
    { id: "s1", type: "data", agent: "frontoffice", title: "Check the TV's stock in the DC and the store", question: "How many own-label 65-inch 4K TVs are on hand and reserved at the Birkat Al Awamer DC and at Al Rayyan Hypermarket, in which bin, what is the minimum, the unit cost and the supplier's lead time?", capture: "TV stock", next: "s2" },
    { id: "s2", type: "call", agent: "frontoffice", contact: "c_rt_dc_controller", title: "Reserve and transfer TVs to Al Rayyan", goal: "Reserve 24 own-label 65-inch 4K TVs at the Birkat Al Awamer DC for Al Rayyan Hypermarket and put them on today's 14:00 store shuttle.", facts: "Al Rayyan Hypermarket has none left on the shelf; the weekend promotion runs until Saturday and the store sold 31 yesterday.\nStock: {TV stock}", outcomes: [{ label: "Reserved and on the shuttle", next: "s3" }, { label: "Fewer units available", next: "s3" }], capture: ["Transfer order", "Units transferred"], noAnswer: "s10", behaviour: "Reserve 24 TVs from bin BA-E-07-02 against transfer order TO-26-30418 and load them on the 14:00 shuttle, at the store by 15:30. That leaves 12 unreserved at the DC, below its minimum of 30." },
    { id: "s3", type: "task", agent: "transport", title: "Confirm the shuttle and the store's receiving slot", detail: "Transfer {Transfer order} ({Units transferred} TVs) on the 14:00 shuttle from the Birkat Al Awamer DC. Al Rayyan Hypermarket's receiving bay is booked for 15:30 so the TVs are on the shelf before the evening peak.", next: "s4" },
    { id: "s4", type: "call", agent: "frontoffice", contact: "c_rt_category_manager", title: "Agree the reorder with the category manager", goal: "Agree the reorder quantity for the own-label 65-inch 4K TV with the electronics category manager, so the promotion does not run dry in the other stores.", facts: "Stock: {TV stock}\nTransfer to Al Rayyan: {Transfer order}, {Units transferred} units.\nThe promotion runs until Saturday; 12 stores carry the TV.", outcomes: [{ label: "Reorder agreed", next: "s5" }, { label: "No reorder", next: "s8" }], capture: ["Reorder quantity"], noAnswer: "s8", behaviour: "Agree a reorder of 120 TVs at the framework price of QAR 1,390 each, delivered to the Birkat Al Awamer DC within 10 days, and ask that customers who missed one are offered the promotion price when it is back." },
    { id: "s5", type: "approval", agent: "finance", title: "Approve the purchase order for 120 TVs", op: "po.approve", amount: 166800, signOff: true, detail: "120 own-label 65-inch 4K TVs from Shenzhen Brightview Electronics at the framework price of QAR 1,390 each: restores the DC's minimum of 30 and covers the rest of the promotion.", next: "s6", otherwise: "s11" },
    { id: "s6", type: "email", agent: "finance", to: "c_rt_supplier_kam", subject: "Purchase order: own-label 65-inch 4K TV for the Birkat Al Awamer DC", message: "Dear {recipient},\n\nPlease supply own-label 65-inch 4K TVs to the Birkat Al Awamer distribution centre as agreed with our category manager ({Reorder quantity}), at the framework price of QAR 1,390 each, delivered within 10 days.\n\nPlease confirm the shipment date and send the advance shipping notice when they leave your hub.\n\n{agent}, Al Thuraya Retail Commercial Finance", next: "s7" },
    { id: "s7", type: "sms", agent: "frontoffice", to: "c_rt_category_manager", message: "65-inch TV: {Units transferred} on the 14:00 shuttle to Al Rayyan ({Transfer order}); reorder approved and sent to Shenzhen Brightview. - {agent}", next: "s8" },
    { id: "s8", type: "d365", agent: "frontoffice", title: "Promotion stock-out: own-label 65-inch 4K TV, Al Rayyan Hypermarket", detail: "Stock: {TV stock}\nTransfer: {Transfer order} · {Units transferred} units on the 14:00 shuttle, on the shelf by 15:30\nReorder: {Reorder quantity}", next: "s9" },
    { id: "s9", type: "end", status: "completed", summary: "{Units transferred} TVs to Al Rayyan ({Transfer order}) · reorder {Reorder quantity}" },
    { id: "s10", type: "end", status: "needs_attention", summary: "The DC did not answer: the supply chain duty manager arranges the transfer" },
    { id: "s11", type: "end", status: "needs_attention", summary: "Purchase order not approved: the category manager decides the reorder" },
  ],
});

const portDelay = process({
  name: "Supplier containers held at Hamad Port: forwarder, DC stock and B2B customers",
  group: "Suppliers & logistics",
  description: "Three containers of basmati rice are held for a customs inspection at Hamad Port while the DC runs below its minimum. Karim asks the forwarder's agent for the hold and the earliest slots, books a priority inspection and trucks, a person approves the cost, the B2B customers hear the new date in writing and the DC plans its receiving.",
  leadAgent: "transport",
  trigger: { type: "manual" },
  subject: { type: "none" },
  steps: [
    { id: "s1", type: "task", agent: "transport", title: "Size the delay", detail: "Orient Rice Traders' 3 × 40 ft containers of basmati rice 10 kg (5,400 bags, bill of lading GGL-SH-26-7741) were discharged at Hamad Port yesterday and are held for a customs inspection. The DC is below its minimum and two B2B customers' weekly orders include the rice.", next: "s2" },
    { id: "s2", type: "partner", agent: "transport", partner: "gulf-gate-logistics", title: "Ask the forwarder's agent for the hold and the slots", message: "Our three containers of basmati rice from Orient Rice Traders (bill of lading GGL-SH-26-7741) are held at Hamad Port. Why are they held, what is the earliest inspection slot, when can they be released, and when can three trucks deliver them to the Birkat Al Awamer DC?", capture: "Forwarder reply", next: "s3" },
    { id: "s3", type: "data", agent: "transport", title: "Check the rice stock at the DC", question: "How many bags of basmati rice 10 kg are on hand and reserved at the Birkat Al Awamer DC, what is the minimum, and which open B2B orders are waiting for it?", capture: "Rice stock", next: "s4" },
    { id: "s4", type: "call", agent: "transport", contact: "c_rt_forwarder_ops", title: "Book the priority inspection and the trucks", goal: "Book the priority customs inspection and three trucks to deliver the basmati rice containers to the Birkat Al Awamer DC as soon as they are released.", facts: "Containers GGLU 482915-3, GGLU 482920-1 and GGLU 482934-8 (basmati rice, Orient Rice Traders).\nYour agent said: {Forwarder reply}\nDC stock: {Rice stock}", outcomes: [{ label: "Slot and trucks booked", next: "s5" }, { label: "Only the standard slot", next: "s5" }], capture: ["Inspection slot", "Delivery time", "Handling cost"], noAnswer: "s10", behaviour: "Book the priority inspection tomorrow at 08:00 and three trucks for 16:00 tomorrow, at the DC by 17:00. Priority handling and delivery cost QAR 9,750: the inspection QAR 4,800 and three trucks at QAR 1,650." },
    { id: "s5", type: "approval", agent: "finance", title: "Approve the priority inspection and delivery", op: "po.approve", amount: 9750, signOff: true, detail: "Gulf Gate Logistics: priority customs inspection (QAR 4,800) and three trucks to the Birkat Al Awamer DC (QAR 4,950). Avoids port storage after the free period (QAR 350 per container a day) and empty rice shelves in the stores.", next: "s6", otherwise: "s11" },
    { id: "s6", type: "email", agent: "concierge", to: "c_rt_b2b_buyer", subject: "Your weekly order: basmati rice 10 kg delayed by customs", message: "Dear {recipient},\n\nThe basmati rice in your weekly order is in containers held for a routine customs inspection at Hamad Port. The inspection is booked for {Inspection slot} and the rice reaches our distribution centre {Delivery time}; the rest of your order is delivered as planned.\n\nWe will deliver the rice the next morning at no extra charge. If you need some sooner, we can send 5 kg bags from store stock at the same price per kilo: just reply to this email.\n\n{agent}, Al Thuraya Retail Customer Care", next: "s7" },
    { id: "s7", type: "whatsapp", agent: "transport", to: "c_rt_dc_controller", message: "Basmati rice 10 kg: inspection {Inspection slot}, 3 trucks at the DC {Delivery time}. Please hold two receiving doors and allocate the B2B orders first, then the stores. - {agent}", next: "s8" },
    { id: "s8", type: "d365", agent: "transport", title: "Inbound delay: basmati rice containers at Hamad Port (GGL-SH-26-7741)", detail: "Forwarder: {Forwarder reply}\nDC stock: {Rice stock}\nInspection {Inspection slot} · delivery {Delivery time} · {Handling cost} approved\nB2B customers told in writing; DC receiving booked.", next: "s9" },
    { id: "s9", type: "end", status: "completed", summary: "Rice at the DC {Delivery time} · B2B customers told" },
    { id: "s10", type: "end", status: "needs_attention", summary: "The forwarder did not answer: the logistics manager calls Gulf Gate Logistics" },
    { id: "s11", type: "end", status: "needs_attention", summary: "Priority handling not approved: standard inspection slot, the stores and customers are told" },
  ],
});

const processes = [coldRoom, cardOutage, promotionStockOut, portDelay];

const records = [
  { id: "accounts", label: "Accounts", icon: "building", entity: "account", columns: [["name", "Account"], ["segment", "Segment"], ["manager", "Account manager"], ["value", "Monthly value", "qar"], ["status", "Status", "badge"]], rows: [
    { id: "AC-1001", name: "Thuraya Rewards Gold members", segment: "Loyalty", manager: "Loyalty team", value: 46.8e6, status: "Active", customers: 41200, terms: "Free express delivery · early access to sales" },
    { id: "AC-1002", name: "Thuraya Rewards Blue members", segment: "Loyalty", manager: "Loyalty team", value: 128.5e6, status: "Active", customers: 512000, terms: "1 point per QAR 1 · 1,000 points = QAR 10" },
    { id: "AC-1003", name: "SouqLink Marketplace", segment: "Marketplace partner", manager: "Karan Malhotra", value: 4.6e6, status: "Active", terms: "Commission 12% · weekly settlement" },
    { id: "AC-1004", name: "Pearl Hospitality Group", segment: "B2B · hotels", manager: "Maha Al-Nuaimi", value: 3.1e6, status: "Rice delivery delayed", terms: "Weekly delivery · 45 days credit", nextOrder: "88-41260" },
    { id: "AC-1005", name: "Darb Quick Commerce", segment: "Marketplace partner · quick commerce", manager: "Karan Malhotra", value: 2.9e6, status: "Active", terms: "Commission 9% · picked in 6 stores" },
    { id: "AC-1006", name: "Al Sadd Catering Services", segment: "B2B · catering", manager: "Maha Al-Nuaimi", value: 2.4e6, status: "Rice delivery delayed", terms: "Twice-weekly delivery · 30 days credit", nextOrder: "88-41263" },
    { id: "AC-1007", name: "Gulf Petrochem Services", segment: "Corporate gifting · staff vouchers", manager: "Omar Saeed", value: 1.3e6, status: "Active", terms: "Gift cards of QAR 100 and QAR 500" },
    { id: "AC-1008", name: "Lusail Contracting Co.", segment: "Corporate gifting · hampers", manager: "Omar Saeed", value: 0.9e6, status: "Proposal: National Day hampers", terms: "1,800 hampers for 18 December" },
  ] },
  { id: "stores", label: "Stores", icon: "map-pin", entity: "msdyn_functionallocation", columns: [["name", "Store"], ["area", "Area"], ["format", "Format"], ["footfall", "Footfall today", "int"], ["sales", "Sales today", "qar"], ["vsPlan", "Vs plan", "pct"], ["status", "Status", "badge"]], rows: [
    { id: "ST-101", name: "Lusail Hypermarket", area: "Lusail", format: "Hypermarket", footfall: 9840, sales: 1462000, vsPlan: 0.94, status: "Cold room CR-02 alarm", manager: "Nasser Al-Marri", tills: 42, cabinets: 118, hours: "08:00-24:00" },
    { id: "ST-102", name: "Al Rayyan Hypermarket", area: "Al Rayyan", format: "Hypermarket", footfall: 10420, sales: 1518000, vsPlan: 1.03, status: "Promoted TV out of stock", manager: "Imran Qureshi", tills: 44, cabinets: 124, hours: "08:00-24:00" },
    { id: "ST-103", name: "Al Wakrah Hypermarket", area: "Al Wakrah", format: "Hypermarket", footfall: 8130, sales: 1176000, vsPlan: 1.02, status: "Trading", manager: "Ahmed Fathy", tills: 36, cabinets: 102, hours: "08:00-24:00" },
    { id: "ST-104", name: "Abu Hamour Hypermarket", area: "Abu Hamour", format: "Hypermarket", footfall: 7690, sales: 1094000, vsPlan: 0.99, status: "Trading", manager: "Suresh Nambiar", tills: 34, cabinets: 96, hours: "08:00-24:00" },
    { id: "ST-105", name: "Al Gharrafa Hypermarket", area: "Al Gharrafa", format: "Hypermarket", footfall: 6950, sales: 968000, vsPlan: 1.01, status: "Trading", manager: "Mona Abdelrahman", tills: 30, cabinets: 88, hours: "08:00-24:00" },
    { id: "ST-106", name: "Umm Salal Hypermarket", area: "Umm Salal", format: "Hypermarket", footfall: 4960, sales: 662000, vsPlan: 0.97, status: "Escalator E-2 stopped", manager: "Bilal Hussain", tills: 24, cabinets: 70, hours: "08:00-24:00" },
    { id: "ST-107", name: "Al Khor Hypermarket", area: "Al Khor", format: "Hypermarket", footfall: 5230, sales: 712000, vsPlan: 1.01, status: "Two staff short for the weekend", manager: "Jomon Thomas", tills: 26, cabinets: 74, hours: "08:00-24:00" },
    { id: "ST-108", name: "West Bay Mall", area: "West Bay", format: "Supermarket & fashion", footfall: 6340, sales: 842000, vsPlan: 0.88, status: "Card payments down", manager: "Joseph Fernandes", tills: 16, cabinets: 38, hours: "10:00-22:00" },
    { id: "ST-109", name: "Lusail Mall fashion", area: "Lusail", format: "Fashion", footfall: 3920, sales: 412000, vsPlan: 1.06, status: "Fitting-room A/C fault", manager: "Sara Al-Khater", tills: 10, hours: "10:00-22:00" },
    { id: "ST-110", name: "Al Wakrah Mall fashion", area: "Al Wakrah", format: "Fashion", footfall: 2880, sales: 286000, vsPlan: 0.96, status: "Trading", manager: "Grace Okoro", tills: 8, hours: "10:00-22:00" },
    { id: "ST-111", name: "The Pearl fashion", area: "The Pearl", format: "Fashion", footfall: 2140, sales: 331000, vsPlan: 1.08, status: "Trading", manager: "Elena Petrova", tills: 6, hours: "10:00-22:00" },
    { id: "ST-112", name: "Msheireb fashion", area: "Msheireb", format: "Fashion", footfall: 1960, sales: 238000, vsPlan: 0.93, status: "Trading", manager: "Hassan Jaber", tills: 6, hours: "10:00-22:00" },
  ] },
  { id: "orders", label: "Online orders", icon: "clipboard", entity: "salesorder", columns: [["id", "Order"], ["customer", "Customer"], ["store", "Store"], ["fulfilment", "Fulfilment"], ["promise", "Promised"], ["value", "Value", "qar"], ["status", "Status", "badge"]], rows: [
    { id: "88-41207", customer: "R. Menon (Gold)", store: "West Bay Mall", fulfilment: "Click and collect", promise: "today 18:00", value: 642, status: "Picking delayed", items: 23 },
    { id: "88-41231", customer: "A. Al-Kaabi", store: "Lusail Hypermarket", fulfilment: "Click and collect", promise: "today 19:00", value: 418, status: "At risk: chilled lines in CR-02", items: 31 },
    { id: "88-41244", customer: "S. Pereira (Gold)", store: "Al Rayyan Hypermarket", fulfilment: "Click and collect", promise: "today 20:00", value: 1839, status: "Waiting for the 65-inch TV transfer", items: 2 },
    { id: "88-41252", customer: "M. Haddad", store: "Al Wakrah Hypermarket", fulfilment: "Express 2 h", promise: "today 13:30", value: 286, status: "Out for delivery", items: 14 },
    { id: "88-41260", customer: "Pearl Hospitality Group", store: "Birkat Al Awamer DC", fulfilment: "B2B delivery", promise: "tomorrow 07:00", value: 38450, status: "Rice short: containers held at Hamad Port", items: 64 },
    { id: "88-41263", customer: "Al Sadd Catering Services", store: "Birkat Al Awamer DC", fulfilment: "B2B delivery", promise: "tomorrow 06:30", value: 24180, status: "Rice short: containers held at Hamad Port", items: 41 },
    { id: "88-41275", customer: "N. Khan", store: "Lusail Mall fashion", fulfilment: "Click and collect", promise: "tomorrow 12:00", value: 735, status: "Ready to collect", items: 4 },
    { id: "88-41281", customer: "L. Santos", store: "The Pearl fashion", fulfilment: "Home delivery", promise: "tomorrow 10:00-12:00", value: 512, status: "Packed", items: 3 },
  ] },
  { id: "suppliers", label: "Suppliers", icon: "truck", entity: "msdyn_vendor", columns: [["name", "Supplier"], ["category", "Category"], ["origin", "Ships from"], ["fillRate", "Fill rate", "pct"], ["otif", "OTIF", "pct"], ["status", "Status", "badge"]], rows: [
    { id: "SU-301", name: "Gulf Fresh Dairy Co.", category: "Dairy and chilled", origin: "Qatar", fillRate: 0.97, otif: 0.96, status: "OK", nextDelivery: "daily 05:00 to the fresh DC" },
    { id: "SU-302", name: "Al Waha Poultry Farms", category: "Fresh poultry", origin: "Qatar", fillRate: 0.95, otif: 0.93, status: "OK", nextDelivery: "daily 04:30 to the fresh DC" },
    { id: "SU-303", name: "Orient Rice Traders", category: "Rice and staples", origin: "India, via Hamad Port", fillRate: 0.91, otif: 0.82, status: "Containers held at Hamad Port", nextDelivery: "3 × 40 ft held for a customs inspection", openPo: "PO-26-11872" },
    { id: "SU-304", name: "Shenzhen Brightview Electronics", category: "Own-label TVs and small appliances", origin: "China, via Hamad Port", fillRate: 0.88, otif: 0.84, status: "Watch", nextDelivery: "1 × 40 ft of small appliances in 12 days", openPo: "PO-26-11910" },
    { id: "SU-305", name: "Nile Valley Produce", category: "Fruit and vegetables", origin: "Egypt, reefers via Hamad Port", fillRate: 0.93, otif: 0.89, status: "OK", nextDelivery: "2 reefers tomorrow 06:00" },
    { id: "SU-306", name: "Anatolia Textiles", category: "Fashion: winter collection", origin: "Türkiye, by air and sea", fillRate: 0.96, otif: 0.92, status: "OK", nextDelivery: "22 cartons tomorrow" },
    { id: "SU-307", name: "Coolserv Refrigeration", category: "Refrigeration service and spares", origin: "Qatar", fillRate: 0.94, otif: 0.9, status: "Engineer dispatched to Lusail", nextDelivery: "on call 24/7 · 2-hour response" },
    { id: "SU-308", name: "Doha Store Systems", category: "Tills, PIN pads and scales", origin: "Qatar", fillRate: 0.98, otif: 0.95, status: "OK", nextDelivery: "6 spare tills on order" },
  ] },
  { id: "inventory", label: "Inventory", icon: "package", entity: "msdyn_productinventory", columns: [["name", "Item"], ["warehouse", "Warehouse or store"], ["bin", "Bin"], ["onHand", "On hand", "int"], ["reserved", "Reserved", "int"], ["minimum", "Minimum", "int"], ["unitCost", "Unit cost", "qar"], ["status", "Status", "badge"]], rows: [
    { id: "SKU-TV65-DC", name: "Own-label 65-inch 4K TV", warehouse: "Birkat Al Awamer DC", bin: "BA-E-07-02", onHand: 36, reserved: 0, minimum: 30, unitCost: 1390, status: "OK", vendor: "Shenzhen Brightview Electronics", leadTimeDays: 10, promotion: "Weekend promotion at QAR 1,799 (was QAR 2,199) under a MoCI permit to Saturday" },
    { id: "SKU-TV65-RYN", name: "Own-label 65-inch 4K TV", warehouse: "Al Rayyan Hypermarket", bin: "RYN-SF-E12 (shop floor)", onHand: 0, reserved: 1, minimum: 12, unitCost: 1390, status: "Out of stock", vendor: "Shenzhen Brightview Electronics", leadTimeDays: 10, note: "Click-and-collect order 88-41244 is waiting for one" },
    { id: "SKU-RICE10-DC", name: "Basmati rice 10 kg", warehouse: "Birkat Al Awamer DC", bin: "BA-A-02-01", onHand: 1840, reserved: 620, minimum: 2500, unitCost: 62, status: "Below minimum", vendor: "Orient Rice Traders", leadTimeDays: 35, inbound: "5,400 bags held at Hamad Port" },
    { id: "SKU-CHKN-FDC", name: "Fresh whole chicken 1 kg", warehouse: "Industrial Area fresh DC", bin: "FD-C3-04", onHand: 3200, reserved: 1150, minimum: 1500, unitCost: 14, status: "OK", vendor: "Al Waha Poultry Farms", leadTimeDays: 1 },
    { id: "SKU-MILK2-FDC", name: "Fresh milk 2 L", warehouse: "Industrial Area fresh DC", bin: "FD-C1-02", onHand: 5400, reserved: 2300, minimum: 3000, unitCost: 9, status: "OK", vendor: "Gulf Fresh Dairy Co.", leadTimeDays: 1 },
    { id: "SP-RACK-15KW", name: "Rack compressor 15 kW, semi-hermetic", warehouse: "Facilities spares, Birkat Al Awamer DC", bin: "FS-03-01", onHand: 1, reserved: 0, minimum: 1, unitCost: 17800, status: "At minimum", vendor: "Coolserv Refrigeration", leadTimeDays: 21 },
    { id: "SP-COND-FAN", name: "Condenser fan motor (refrigeration rack)", warehouse: "Facilities spares, Birkat Al Awamer DC", bin: "FS-03-06", onHand: 4, reserved: 0, minimum: 3, unitCost: 2350, status: "OK", vendor: "Coolserv Refrigeration", leadTimeDays: 14 },
    { id: "SP-POS-TILL", name: "POS till, pre-configured spare", warehouse: "IT depot, Birkat Al Awamer DC", bin: "IT-01-03", onHand: 6, reserved: 2, minimum: 8, unitCost: 6900, status: "Below minimum", vendor: "Doha Store Systems", leadTimeDays: 12 },
    { id: "SP-4G-ROUTER", name: "4G backup router (store payments)", warehouse: "IT depot, Birkat Al Awamer DC", bin: "IT-02-05", onHand: 9, reserved: 0, minimum: 6, unitCost: 1450, status: "OK", vendor: "Doha Store Systems", leadTimeDays: 7 },
  ] },
];

const board = [
  { title: "Stores now", icon: "building", meta: "the busiest stores · live from the tills and the sensors", columns: ["Store", "Footfall today", "Sales vs plan", "Status"], rows: [["Lusail Hypermarket", 9840, "94%", { t: "Cold room CR-02 alarm", tone: "bad" }], ["Al Rayyan Hypermarket", 10420, "103%", { t: "65-inch TV out of stock", tone: "warn" }], ["Al Wakrah Hypermarket", 8130, "102%", { t: "Trading", tone: "ok" }], ["West Bay Mall", 6340, "88%", { t: "Card payments down", tone: "bad" }], ["Umm Salal Hypermarket", 4960, "97%", { t: "Escalator E-2 stopped", tone: "warn" }], ["Lusail Mall fashion", 3920, "106%", { t: "Trading", tone: "ok" }]] },
  { title: "Cold chain", icon: "thermometer", meta: "cold rooms and cabinets outside their range, and their neighbours", columns: ["Unit", "Store", "Temperature", "Status"], rows: [["Cold room CR-02", "Lusail Hypermarket", "9.6 °C", { t: "Compressor tripped", tone: "bad" }], ["Cold room CR-01", "Lusail Hypermarket", "3.1 °C", { t: "Taking CR-02's stock", tone: "warn" }], ["Dairy multideck MD-14", "West Bay Mall", "4.2 °C", { t: "Back in range", tone: "ok" }], ["Freezer FZ-06", "Al Wakrah Hypermarket", "-19.4 °C", { t: "OK", tone: "ok" }], ["Chilled chamber 3", "Industrial Area fresh DC", "1.8 °C", { t: "OK", tone: "ok" }]] },
  { title: "Stock watch", icon: "package", meta: "promoted lines, fast movers and spares against their minimum", columns: ["Item", "Location", "On hand", "Status"], rows: [["Own-label 65-inch 4K TV", "Al Rayyan Hypermarket", 0, { t: "Out of stock", tone: "bad" }], ["Own-label 65-inch 4K TV", "Birkat Al Awamer DC", 36, { t: "Transfer possible", tone: "info" }], ["Basmati rice 10 kg", "Birkat Al Awamer DC", 1840, { t: "Below minimum", tone: "bad" }], ["Rack compressor 15 kW", "Facilities spares", 1, { t: "At minimum", tone: "warn" }], ["POS till, pre-configured spare", "IT depot", 6, { t: "Below minimum", tone: "warn" }]] },
  { title: "Inbound supply", icon: "truck", meta: "deliveries due at the distribution centres", columns: ["Supplier", "Load", "Due", "Status"], rows: [["Orient Rice Traders", "3 × 40 ft · basmati rice", "Held at Hamad Port", { t: "Customs inspection", tone: "bad" }], ["Gulf Fresh Dairy Co.", "14 pallets · chilled dairy", "Daily 05:00", { t: "Delivered", tone: "ok" }], ["Nile Valley Produce", "2 reefers · fruit", "Tomorrow 06:00", { t: "On time", tone: "ok" }], ["Shenzhen Brightview Electronics", "1 × 40 ft · small appliances", "In 12 days", { t: "Vessel en route", tone: "info" }], ["Anatolia Textiles", "22 cartons · winter collection", "Tomorrow", { t: "On time", tone: "ok" }]] },
];

const acronyms = [
  ["OSA", "On-shelf availability", "Share of the range found on the shelf by the hourly gap scans; the target is 97%"],
  ["OTIF", "On time in full", "Supplier deliveries that arrive in their slot with every line complete"],
  ["DC", "Distribution centre", "Birkat Al Awamer (ambient, electronics and spares) and the Industrial Area fresh DC"],
  ["SKU", "Stock-keeping unit", "One product in one size or pack: the unit stock is counted in"],
  ["POS", "Point of sale", "The tills, scanners, scales and PIN pads: 410 tills across the stores"],
  ["SCO", "Self-checkout", "Customer-operated tills with a weighing scale"],
  ["MID", "Merchant ID", "The acquirer's number for each store's card payments"],
  ["PIN pad", "Card payment terminal at the till", "Reads chip, contactless cards and mobile wallets"],
  ["EMV", "Europay, Mastercard and Visa chip standard", "The card standard every PIN pad is certified for"],
  ["PCI DSS", "Payment Card Industry Data Security Standard", "The rules for handling card data on tills and store networks"],
  ["Stand-in", "Offline authorisation by the acquirer", "Approves card payments up to a floor limit while a store's link is down"],
  ["HACCP", "Hazard analysis and critical control points", "The food safety plan: chilled 0-5 °C, discard after more than 2 hours above 8 °C"],
  ["FEFO", "First expired, first out", "Fresh stock is picked by expiry date, not by arrival"],
  ["C&C", "Click and collect", "Online orders picked in store and collected at the service desk"],
  ["ATV", "Average transaction value", "Sales divided by the number of receipts"],
  ["LFL", "Like-for-like sales", "Growth from stores open a year or more"],
  ["WOC", "Weeks of cover", "How long the stock lasts at the current rate of sale"],
  ["MOQ", "Minimum order quantity", "The smallest order a supplier accepts"],
  ["PO", "Purchase order", "Above QAR 25,000 a person approves it"],
  ["TO", "Transfer order", "Moves stock between the DCs and the stores on the store shuttles"],
  ["ASN", "Advance shipping notice", "The supplier's notice of what is on the truck or in the container"],
  ["GRN", "Goods received note", "Confirms what arrived at the DC or the store"],
  ["BL", "Bill of lading", "The shipping document for a sea container"],
  ["3PL", "Third-party logistics", "Freight forwarding, customs brokerage and trucking partners"],
  ["Reefer", "Refrigerated container or trailer", "Carries chilled and frozen goods at a set temperature"],
  ["MoCI", "Ministry of Commerce and Industry", "Consumer protection: promotions run under its permit and advertised prices are honoured"],
  ["GTA", "General Tax Authority", "Excise tax on tobacco, energy drinks and carbonated drinks is filed with it"],
  ["QFZ", "Qatar Free Zones", "Free zones near Hamad Port and the airport, used for import consolidation"],
  ["NCSA", "National Cyber Security Agency", "Where cyber incidents affecting the stores' systems are reported"],
];

const model = {
  scale: "28 stores · 2 distribution centres · 410 tills · 1,240 refrigerated cabinets",
  headline: [
    { label: "Store systems availability", icon: "cpu", color: "#0d9488", value: 99.71, decimals: 2, suffix: "%", sub: "30 days · target 99.5%", title: "Minutes the tills, card payments, scales and the online shop were up over the minutes the stores were open in the last 30 days.", spark: "daily" },
    { label: "Sales today", icon: "wallet", color: "#2563eb", value: 8640000, unit: "QAR", sub: "28 stores and online · after returns", title: "Net sales since the stores opened today, from the tills and the online shop, after returns.", meter: { value: 8640000, max: 10200000, label: "Of today's plan" } },
  ],
  rings: [
    { label: "On-shelf availability", icon: "package", value: 0.964, target: 0.97, sub: "7 days · gap scans · target 97%", title: "Lines of the range found on the shelf by the hourly gap scans over the last 7 days, against the 97% target." },
    { label: "Click-and-collect on time", icon: "timer", value: 0.957, target: 0.95, sub: "30 days · target 95%", title: "Click-and-collect orders ready at the service desk by their promised time over the last 30 days." },
  ],
  queue: {
    label: "Open store tickets",
    title: "Store tickets being worked",
    noun: ["store ticket", "store tickets"],
    prefix: "TKT",
    sla: { P1: 2, P2: 8, P3: 48, P4: 168 },
    clock: "SLA clock",
    items: [
      { priority: "P1", account: "Lusail Hypermarket", title: "Walk-in cold room CR-02 at 9.6 °C: rack RK-2 compressor tripped on high discharge pressure", cause: "refrigeration", agent: "operations", age: 0.8 },
      { priority: "P1", account: "West Bay Mall", title: "Card payments failing on 14 of 16 tills: host timeout since 18:52", cause: "pos", agent: "it", age: 0.4 },
      { priority: "P2", account: "Al Rayyan Hypermarket", title: "Promoted 65-inch 4K TV out of stock on the shelf: transfer from the DC", cause: "stock", agent: "frontoffice", age: 2.6 },
      { priority: "P2", account: "Orient Rice Traders", title: "3 containers of basmati rice held for a customs inspection at Hamad Port", cause: "supplier", agent: "transport", age: 5.2 },
      { priority: "P2", account: "Umm Salal Hypermarket", title: "Escalator E-2 stopped: step-chain tension fault", cause: "equipment", agent: "operations", age: 7.4 },
      { priority: "P3", account: "88-41207", title: "Click-and-collect order 88-41207 picking delayed: 23 items for the 18:00 slot", cause: "fulfilment", agent: "frontoffice", age: 3.5 },
      { priority: "P3", account: "Al Wakrah Hypermarket", title: "Self-checkout SCO-4 scale out of calibration tolerance", cause: "pos", agent: "it", age: 16 },
      { priority: "P3", account: "Lusail Mall fashion", title: "Fitting-room air conditioning blowing warm air: 26 °C", cause: "equipment", agent: "operations", age: 21 },
      { priority: "P4", account: "Birkat Al Awamer DC", title: "Conveyor C-7 motor bearing temperature trending up", cause: "equipment", agent: "operations", age: 52, clock: false },
      { priority: "P4", account: "Al Khor Hypermarket", title: "Two store assistants short for the weekend promotion", cause: "staffing", agent: "hr", age: 64, clock: false },
    ],
  },
  causes: {
    title: "Why store tickets are raised",
    meta: "store tickets by cause · 90 days · and the largest accounts",
    items: [
      { key: "refrigeration", label: "Refrigeration and cold chain", share: 24, color: "#e11d48" },
      { key: "pos", label: "Tills, card payments and scales", share: 19, color: "#f97316" },
      { key: "stock", label: "Stock-outs and replenishment", share: 17, color: "#8b5cf6" },
      { key: "fulfilment", label: "Online orders and click-and-collect", share: 14, color: "#2563eb" },
      { key: "equipment", label: "Escalators, air conditioning and doors", share: 12, color: "#06b6d4" },
      { key: "supplier", label: "Supplier and port delays", share: 9, color: "#f5b301" },
      { key: "staffing", label: "Staffing gaps", share: 5, color: "#94a3b8" },
    ],
  },
  accounts: {
    title: "Largest B2B and partner accounts · monthly",
    items: [
      { name: "SouqLink Marketplace", value: 4.6e6 },
      { name: "Pearl Hospitality Group", value: 3.1e6 },
      { name: "Darb Quick Commerce", value: 2.9e6 },
      { name: "Al Sadd Catering Services", value: 2.4e6 },
      { name: "Gulf Petrochem Services", value: 1.3e6 },
      { name: "Lusail Contracting Co.", value: 0.9e6 },
    ],
  },
  revenue: { title: "Sales · 12 months", bar: "Net sales, stores and online (QAR)", line: "Markdowns and waste", base: 3.08e8, trend: 0.005, season: 0.09, lineBase: 4.2e6 },
  pipeline: { label: "Online orders in flight", title: "Online orders in flight", meta: "placed to collected or delivered · today", unit: "orders", stages: [["Placed", 214], ["Picking", 168], ["Packed", 96], ["Ready to collect", 143], ["Out for delivery", 72], ["Completed today", 1186]], atRisk: 23, valueQar: 1.86e6 },
  daily: { title: "Store incidents & systems availability · last 30 days", bars: "store incidents", base: 9, line: { label: "Store systems availability", unit: "%", base: 99.72, floor: 98.6, ceil: 99.98, decimals: 2, dip: 0.35 } },
  hourly: { title: "Cold-chain alerts & online orders · last 24 hours", bars: { label: "Cold-chain alerts", base: 3 }, line: { label: "Online orders", unit: "orders/h", base: 104, amp: 0.55, decimals: 0 }, event: { label: "Cold room CR-02 tripped at Lusail Hypermarket", hoursAgo: 1, bars: 14, line: 1 } },
  incident: { id: "INC-26-0418", title: "Lusail Hypermarket: walk-in cold room CR-02 at 9.6 °C after a rack compressor trip", detail: "About QAR 410,000 of chilled stock at risk · stock moving to CR-01 · refrigeration engineer on the way · HACCP 2-hour limit at 09:05", hoursAgo: 0.8 },
  iot: { name: "Store sensors", value: 18600, unit: "sensors live", meaning: "Cabinet and cold-room probes, till health, footfall counters and energy meters", detail: "28 stores · 2 DCs · 1,240 cabinets · 410 tills" },
  twin: { name: "3D Digital Twin", value: 28, unit: "stores in 3D", meaning: "Each store's floor, cold rooms, tills and escalators, live", detail: "Sensors, store tickets and agents on the model" },
  case: {
    serves: [["Store operations:", "every cold-chain, till and equipment alarm on its SLA clock, in all 28 stores."], ["Supply chain:", "stock checked in the DCs and stores in seconds, transferred and reordered before the shelf is empty."], ["Customers:", "told about a late order before they ask, by WhatsApp, SMS, email or phone."], ["Facilities:", "refrigeration and escalator contractors dispatched with the fault and the part."], ["Commercial finance:", "spend above the limit, waste and markdowns decided by a person, with the facts."]],
    pain: [["A failed cold room costs QAR 400,000+", "in discarded stock when nobody acts within the 2-hour HACCP limit."], ["Card payments down at the evening peak", "send customers to the next store: about QAR 38,000 an hour at a mall store."], ["Promoted lines run out on the shelf", "while the DC holds the stock: nobody checks until customers complain."], ["Containers held at the port", "are found late, and B2B customers hear it from the driver."], ["The same update to stores and suppliers,", "by phone, at different times."]],
    success: [["Systems availability:", "99.7% over 30 days, against 99.5%."], ["On-shelf availability:", "96.4% in the gap scans, closing on the 97% target."], ["Click-and-collect:", "95.7% ready by the promised time, against 95%."], ["Response:", "instant, 24/7: the runbook starts with the alarm."], ["Stock:", "every DC and store position checked and reserved in minutes."], ["Staff time:", "store managers back on the shop floor."]],
  },
  impact: "cold-chain alarms, tills, stock-outs and conversations",
  ask: { placeholder: "Ask about stores, online orders, stock, suppliers, store tickets or the cold chain…", questions: ["Which store tickets are closest to breaching their SLA?", "How many 65-inch TVs are at the Birkat Al Awamer DC, and how many are reserved?", "Which stores are below their sales plan today?", "Which click-and-collect orders are at risk today?", "Which suppliers are below 90% OTIF?", "Which store equipment spares are below their minimum stock?"] },
  board,
  records,
  acronyms,
};

export default { model, contacts, processes, partners, alarms };

