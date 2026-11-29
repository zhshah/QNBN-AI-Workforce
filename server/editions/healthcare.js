// The Healthcare edition's own systems and runbooks: Al Thuraya Medical Centre, a 220-bed private hospital in Doha with
// outpatient clinics, imaging, a pharmacy, six theatres and 24/7 emergency care. Its pack (brand, terms, the seven
// agents, the first two people, knowledge and processes) is defined in server/industry-packs.js; this module brings the
// home page model, the operations board, the Dynamics 365 records and the acronyms, and adds people, clinical
// engineering runbooks (an MRI losing helium, a vaccine fridge out of range, a consumable short for a theatre list, a
// scrub nurse gap), two partner agents and the alarm source. Device, cold-chain and building alarms start the runbooks,
// engineers and the vendor are called, patients are moved before they travel, spend above the limit goes to a person
// and every step lands on the Dynamics 365 case. The agents never read or give clinical information. Organisation,
// payers, vendors, people, IDs and figures are demonstration data; authorities and places are Qatar's.
const process = (p) => p;
const ORG = "Al Thuraya Medical Centre";

const contacts = [
  { key: "c_hc_biomed_engineer", name: "Suresh Babu", role: "Biomedical Engineer (on call)", organisation: ORG, department: "Clinical Engineering", standInVoice: "en-IN-PrabhatNeural", persona: "The on-call biomedical engineer. Asks for the alarm code and the readings, knows the plant rooms and the backup chilled water loop, carries common spares from the biomedical store and gives a realistic time to site (about 20 minutes at night)." },
  { key: "c_hc_vendor_engineer", name: "Graham Whitlock", role: "MRI Field Service Engineer, Meridian Medical Imaging", organisation: "Meridian Medical Imaging", department: "Field Service Qatar", standInVoice: "en-AU-WilliamNeural", persona: "The MRI vendor's field service engineer in Doha. Reads the magnet's telemetry remotely before he commits, gives an ETA and the parts he brings, and is exact about what the full-service contract covers (parts and labour) and what it does not (helium)." },
  { key: "c_hc_imaging_manager", name: "Noura Al-Kubaisi", role: "Imaging Services Manager", organisation: ORG, department: "Radiology & Imaging", standInVoice: "ar-QA-AmalNeural", persona: "The imaging services manager. Protects urgent and inpatient scans first, moves outpatients to the other scanner or to extended hours, and wants every patient told before they travel." },
  { key: "c_hc_quality_manager", name: "Dr. Helen Brooks", role: "Quality & Patient Safety Manager", organisation: ORG, department: "Quality & Patient Safety", standInVoice: "en-GB-SoniaNeural", persona: "The quality and patient safety manager. Calm and procedural: asks how long the stock was out of range and at what peak, decides on reporting to the Ministry of Public Health, gives the incident number and wants the logger trace on file." },
  { key: "c_hc_store_controller", name: "Maricel Reyes", role: "Materials Controller, Central Medical Store", organisation: ORG, department: "Supply Chain", standInVoice: "en-PH-RosaNeural", persona: "The central medical store's materials controller. Checks the bin and the stock in the system before promising, reserves items against a theatre list and says plainly how many are still missing." },
  { key: "c_hc_hmc_liaison", name: "Khalid Al-Shammari", role: "Supply Chain Duty Officer, Hamad Medical Corporation", organisation: "Hamad Medical Corporation", department: "Supply Chain", standInVoice: "ar-QA-MoazNeural", persona: "HMC's supply chain duty officer. Helps another licensed hospital when HMC's own stock allows: confirms the quantity, the collection point and time, and the like-for-like return." },
  { key: "c_hc_theatre_lead", name: "Precious Ndlovu", role: "Theatre Nurse in Charge, Main Theatres", organisation: ORG, department: "Perioperative Services", standInVoice: "en-ZA-LeahNeural", persona: "The theatre nurse in charge. Thinks in lists and safe staffing: two scrub nurses and a circulating nurse for every laparoscopic list, every consumable checked the day before, and no case started without them." },
  { key: "c_hc_bank_nurse", name: "Ciara Walsh", role: "Bank Theatre Nurse (scrub)", organisation: ORG, department: "Nursing Bank", standInVoice: "en-IE-EmilyNeural", persona: "A bank theatre nurse with laparoscopic and bariatric experience. Takes extra shifts when rested, asks for the start time, the list and the rate, and confirms her licence is valid." },
  { key: "c_hc_supplier_rep", name: "Samir Khalil", role: "Key Account Manager, Gulf MedSupply Trading", organisation: "Gulf MedSupply Trading", department: "Hospital Accounts", standInVoice: "en-US-Davis:DragonHDLatestNeural", persona: "The surgical consumables distributor's key account manager. Confirms the stock at the Doha warehouse and the delivery date before promising, and asks for the purchase order in writing at the contract price." },
];

const partners = [
  {
    id: "meridian-imaging-service",
    organisation: "Meridian Medical Imaging",
    name: "Meridian Imaging Service Agent",
    role: "MRI and CT vendor: field service, remote diagnostics and helium",
    kind: "Vendor",
    color: "#1d4ed8",
    contact: "c_hc_vendor_engineer",
    skills: [["dispatch", "Field engineer dispatch", "An MRI or CT field engineer to the hospital, with an ETA and the parts"], ["helium", "Helium top-up", "Liquid helium dewars in Doha and the earliest fill"], ["remote", "Remote diagnostics", "The magnet's helium level, pressure and cold head read remotely"]],
    persona: "You are Meridian Medical Imaging's field service agent in Doha. You answer from the service system only: the field engineers' availability, the helium in stock, the remote readings of the hospital's magnets and what the service contract covers. You commit realistic ETAs and never promise helium you do not hold.",
    facts: {
      contract: "Full-service contract FSC-MRI-23-071: parts and labour covered 24/7, helium not covered",
      engineers: [{ team: "Field engineer, Doha", etaHours: 3.5, brings: "chiller compressor contactor" }, { team: "Field engineer, Dubai", etaHours: 9 }],
      helium: { dewarsInDoha: 2, litresPerDewar: 250, earliestFill: "14:00 today", pricePerLitreQar: 135 },
      remoteReadings: { magnet: "MRI-1 (serial MR3-0457)", heliumLevelPct: 71, boilOffPctPerHour: 0.6, rampDownThresholdPct: 60 },
      quenchCostEstimateQar: 1000000,
    },
    refPrefix: "MMI",
  },
  {
    id: "hmc-supply-chain",
    organisation: "Hamad Medical Corporation",
    name: "HMC Supply Chain Agent",
    role: "Public referral partner: mutual-aid loans of consumables between licensed hospitals",
    kind: "Public hospital",
    color: "#7a1f3d",
    contact: "c_hc_hmc_liaison",
    skills: [["availability", "Consumable availability", "What HMC's central stores can lend without going below their own par levels"], ["loan", "Mutual-aid loan", "A loan of consumables to a licensed hospital, returned like for like"], ["collection", "Collection", "Where and when the borrowing hospital's driver collects"]],
    persona: "You are the AI agent of Hamad Medical Corporation's supply chain duty desk. You answer from HMC's central stores only, lend consumables to a licensed private hospital under the mutual-aid arrangement when HMC's own par levels allow, ask for a like-for-like return within 14 days and never lend what HMC's own theatres need.",
    facts: {
      item: "Linear stapler reload 60 mm (blue)",
      onHand: 64,
      parLevel: 40,
      canLend: 12,
      collection: { point: "HMC central stores, goods-out desk", readyIn: "2 hours after confirmation", hours: "24/7" },
      returnTerms: "like for like, same specification, within 14 days",
      documents: "the borrowing hospital's request on letterhead with its MoPH facility licence number",
    },
    refPrefix: "HMC-ML",
  },
];

const alarms = { source: "Clinical engineering, cold-chain and building management alarms", example: "CRITICAL ALARM · MRI-1 chiller tripped: cold head stopped, helium level 71% and falling" };

const mriHelium = process({
  name: "MRI chiller and helium alarm: engineers, the vendor and patients rescheduled",
  group: "Imaging & devices",
  description: "MRI-1's chiller trips and the magnet starts losing helium. Yousef gets the biomedical engineer to the plant room, asks the vendor's agent for an engineer and helium, a person approves the helium top-up, Reem agrees with the imaging manager how the day's patients move, Layla tells them and the work order keeps every answer.",
  leadAgent: "operations",
  trigger: { type: "signal", signal: { kind: "any", match: "helium level, cold head, magnet pressure, quench risk" } },
  subject: { type: "none" },
  alarm: "CRITICAL ALARM · MRI-1 (3 T) chiller CH-MRI-1 tripped: cold head stopped, helium level 71% and falling, magnet pressure rising, quench risk",
  steps: [
    { id: "s1", type: "task", agent: "operations", title: "Assess the magnet and the day's list", detail: "Chiller CH-MRI-1 tripped at 05:40 and the cold head stopped. Helium is at 71% and falling about 0.6% an hour; below 60% the vendor ramps the magnet down to avoid a quench. MRI-1 has 14 patients booked today; MRI-2 (1.5 T) has 5 free slots today and 9 tomorrow evening.", next: "s2" },
    { id: "s2", type: "call", agent: "operations", contact: "c_hc_biomed_engineer", title: "Get the biomedical engineer to the MRI plant room", goal: "Get the on-call biomedical engineer to the MRI-1 technical room to restart the chiller or switch the magnet's cooling to the backup chilled water loop.", facts: "Chiller CH-MRI-1 tripped at 05:40; the cold head stopped.\nHelium 71% and falling about 0.6% an hour; magnet pressure rising.\nThe hospital's backup chilled water loop can feed the MRI cooling through valve V-12.", outcomes: [{ label: "Cooling restored", next: "s3" }, { label: "Chiller needs the vendor", next: "s3" }], capture: ["Chiller status", "Biomed ETA"], noAnswer: "s3", behaviour: "Say you will be in the plant room in 20 minutes. The chiller's compressor contactor has failed, so you will switch the MRI cooling to the backup chilled water loop through valve V-12, which restarts the cold head; the vendor must replace the contactor." },
    { id: "s3", type: "partner", agent: "operations", partner: "meridian-imaging-service", title: "Ask the vendor's agent for an engineer and helium", message: "MRI-1 (3 T, serial MR3-0457) at Al Thuraya Medical Centre: chiller CH-MRI-1 tripped at 05:40 and the helium is at 71%, falling about 0.6% an hour. When can a field engineer be on site, how much helium can you deliver today, and is the call-out covered by our service contract?", capture: "Vendor reply", next: "s4" },
    { id: "s4", type: "call", agent: "operations", contact: "c_hc_vendor_engineer", title: "Confirm the vendor engineer and the helium fill", goal: "Confirm Meridian's field engineer for MRI-1 today and the helium top-up, with times and cost.", facts: "MRI-1 chiller trip at 05:40; helium 71% and falling.\nOur engineer: {Chiller status} ({Biomed ETA}).\nYour agent said: {Vendor reply}", outcomes: [{ label: "Engineer and helium booked", next: "s5" }, { label: "No engineer today", next: "s11" }], capture: ["Vendor ETA", "Helium fill"], noAnswer: "s11", behaviour: "Commit a field engineer by 10:30 with a compressor contactor for the chiller, and two 250-litre helium dewars for a top-up at 14:00. Labour and parts are covered by the full-service contract; the helium is not: 500 litres at QAR 135 a litre, QAR 67,500." },
    { id: "s5", type: "approval", agent: "finance", title: "Approve the helium top-up for MRI-1", op: "po.approve", amount: 67500, signOff: true, detail: "500 litres of liquid helium from Meridian Medical Imaging at QAR 135 a litre, not covered by the service contract. A quench would cost about QAR 1 million in helium, repairs and lost scans, and weeks without MRI-1.", next: "s6", otherwise: "s12" },
    { id: "s6", type: "call", agent: "frontoffice", contact: "c_hc_imaging_manager", title: "Agree how today's MRI patients are moved", goal: "Agree with the imaging services manager how today's 14 MRI-1 patients are moved: urgent and inpatient scans to MRI-2 today, the rest to new slots.", facts: "MRI-1 is out of use until the vendor's repair and the helium fill ({Vendor ETA}, {Helium fill}).\n14 patients booked today; MRI-2 (1.5 T) has 5 free slots today and 9 tomorrow evening.\n3 of the 14 are inpatients or urgent referrals.", outcomes: [{ label: "Plan agreed", next: "s7" }, { label: "Cancel today's list", next: "s7" }], capture: ["Patient plan"], noAnswer: "s7", behaviour: "Agree: the 3 urgent and inpatient scans go to MRI-2 today, 2 more outpatients take MRI-2's remaining slots, and the other 9 move to tomorrow evening on MRI-2. Scans that need 3 T wait for MRI-1." },
    { id: "s7", type: "task", agent: "concierge", title: "Tell the patients their new times", detail: "Layla calls or messages each outpatient with the new time ({Patient plan}), the same preparation instructions and the option to choose another day, before they travel. The inpatients' wards are told by the imaging team.", next: "s8" },
    { id: "s8", type: "whatsapp", agent: "operations", to: "c_hc_imaging_manager", message: "MRI-1 update: cooling {Chiller status}, vendor engineer {Vendor ETA}, helium {Helium fill} approved. Patients: {Patient plan}; Layla is telling each outpatient now. - {agent}", next: "s9" },
    { id: "s9", type: "d365", agent: "operations", title: "Work order: MRI-1 chiller trip and helium loss", detail: "05:40 · chiller CH-MRI-1 tripped · cold head stopped · helium 71% and falling.\nBiomedical engineer: {Chiller status} · {Biomed ETA}\nVendor: {Vendor reply}\nEngineer {Vendor ETA} · helium {Helium fill} · QAR 67,500 approved\nPatients: {Patient plan}", next: "s10" },
    { id: "s10", type: "end", status: "completed", summary: "Cooling restored · vendor {Vendor ETA} · helium {Helium fill} · patients moved" },
    { id: "s11", type: "end", status: "needs_attention", summary: "No vendor engineer today: the imaging manager and the vendor decide on a controlled ramp-down" },
    { id: "s12", type: "end", status: "needs_attention", summary: "Helium top-up not approved: the medical director decides" },
  ],
});

const vaccineFridge = process({
  name: "Vaccine fridge excursion: quarantine, repair and the MoPH report",
  group: "Pharmacy & cold chain",
  description: "A vaccine fridge in the Family Medicine clinic runs above 8 °C. Yousef has the pharmacy quarantine the doses and issue replacements, checks the stock left, the biomedical engineer repairs the fridge, the quality manager decides on the Ministry of Public Health report, the clinic is told and the case records every step.",
  leadAgent: "operations",
  trigger: { type: "signal", signal: { kind: "any", match: "vaccine fridge, temperature excursion, outside 2-8" } },
  subject: { type: "none" },
  alarm: "CRITICAL ALARM · Vaccine fridge VF-04 (Family Medicine vaccination clinic) at 9.3 °C, outside 2-8 °C for 41 min: temperature excursion, 1,180 doses inside",
  steps: [
    { id: "s1", type: "task", agent: "operations", title: "Assess the excursion and the doses", detail: "VF-04 rose above 8 °C at 13:12 and peaked at 9.3 °C; its door sensor shows it closed, so the compressor is the likely cause. 1,180 doses inside, 980 of them influenza vaccine for the season's clinics, about QAR 96,000 in all. Doses kept outside 2-8 °C are not used until the manufacturer's stability data clears them.", next: "s2" },
    { id: "s2", type: "call", agent: "operations", contact: "c_pharmacy", title: "Quarantine the doses and issue replacements", goal: "Get the pharmacy supervisor to move every dose from VF-04 into backup fridge VF-05 under quarantine, and issue replacement doses so the afternoon vaccination session continues.", facts: "VF-04 above 8 °C since 13:12, peak 9.3 °C, 41 minutes out of range.\n1,180 doses inside (980 influenza vaccine).\nBackup fridge VF-05 in the central pharmacy is at 4.6 °C with space.", outcomes: [{ label: "Quarantined, replacements issued", next: "s3" }, { label: "Not enough replacement stock", next: "s3" }], capture: ["Doses quarantined", "Replacement doses"], noAnswer: "s3", behaviour: "Agree: all 1,180 doses go into VF-05 within 15 minutes, labelled 'quarantine: do not use', and the data logger trace is kept. The central pharmacy sends 200 influenza doses to the clinic for the afternoon session." },
    { id: "s3", type: "data", agent: "operations", title: "Check the influenza vaccine left", question: "How many influenza vaccine doses are on hand and reserved in the central pharmacy vaccine store, how many are quarantined from VF-04, and what is the minimum stock?", capture: "Vaccine stock", next: "s4" },
    { id: "s4", type: "call", agent: "operations", contact: "c_hc_biomed_engineer", title: "Get the fridge repaired", goal: "Get the biomedical engineer to repair vaccine fridge VF-04 today and say when it is safe to hold vaccines again.", facts: "VF-04, Family Medicine vaccination clinic: above 8 °C since 13:12, peak 9.3 °C; door closed, compressor not running.\nIts doses are quarantined in VF-05.", outcomes: [{ label: "Repair today", next: "s5" }, { label: "Fridge to replace", next: "s5" }], capture: ["Fridge fault", "Back in service"], noAnswer: "s5", behaviour: "Come within 30 minutes: the compressor start relay has failed and there are spares in the biomedical store. VF-04 then needs 24 hours of stable readings at 2-8 °C before it holds vaccines again." },
    { id: "s5", type: "call", agent: "operations", contact: "c_hc_quality_manager", title: "Decide on the Ministry of Public Health report", goal: "Brief the quality and patient safety manager on the VF-04 excursion and get her decision on reporting it to the Ministry of Public Health.", facts: "VF-04 outside 2-8 °C for 41 minutes, peak 9.3 °C.\nDoses: {Doses quarantined}. Replacements: {Replacement doses}.\nFridge: {Fridge fault}; back in service {Back in service}.", outcomes: [{ label: "Report to MoPH", next: "s6" }, { label: "Internal report only", next: "s7" }], capture: ["Incident number"], noAnswer: "s10", behaviour: "Decide to report it to the Ministry of Public Health's vaccination programme today, as programme vaccines were in the fridge, and give incident number QPS-26-0388. Ask for the manufacturers' stability assessment before any dose is released or destroyed." },
    { id: "s6", type: "email", agent: "operations", to: "c_hc_quality_manager", subject: "Draft MoPH cold-chain report: VF-04 excursion ({Incident number})", message: "Dear {recipient},\n\nAs agreed, here is the draft cold-chain incident report for the Ministry of Public Health.\n\nAt 13:12 today vaccine fridge VF-04 in our Family Medicine vaccination clinic rose above 8 °C and peaked at 9.3 °C; it was out of range for 41 minutes. Doses: {Doses quarantined}. Replacement doses for the clinic: {Replacement doses}. Cause: {Fridge fault}.\n\nNo dose from the affected stock has been given. We have asked the manufacturers for their stability assessment and will report the outcome and the disposal of any dose.\n\nThe data logger trace is attached to the case.\n\n{agent}, Clinical Engineering", next: "s7" },
    { id: "s7", type: "sms", agent: "operations", to: "c_charge_nurse", message: "Vaccination clinic: VF-04 is out of use. Use only the replacement doses from pharmacy ({Replacement doses}); do not use any dose labelled quarantine. - {agent}", next: "s8" },
    { id: "s8", type: "d365", agent: "operations", title: "Cold-chain excursion VF-04: {Incident number}", detail: "13:12 · VF-04 above 8 °C · peak 9.3 °C · 41 minutes out of range.\nDoses: {Doses quarantined} · replacements: {Replacement doses}\nStock: {Vaccine stock}\nFridge: {Fridge fault} · back in service {Back in service}\nThe quality manager's decision on the MoPH report is recorded.", next: "s9" },
    { id: "s9", type: "end", status: "completed", summary: "Doses quarantined · fridge {Fridge fault} · {Incident number}" },
    { id: "s10", type: "end", status: "needs_attention", summary: "Quality manager not reached: the hospital duty manager decides on the report" },
  ],
});

const theatreConsumable = process({
  name: "Surgical consumable short for a theatre list: store check, HMC loan and a PO",
  group: "Theatres & supplies",
  description: "Tomorrow's bariatric list needs more 60 mm stapler reloads than the central medical store holds. Yousef checks the stock, the store reserves what is there, HMC's supply chain agent lends the rest, Karim collects them, a person approves the purchase order, the distributor gets it and the theatre team is told.",
  leadAgent: "operations",
  trigger: { type: "signal", signal: { kind: "any", match: "stapler reload, central medical store, below minimum" } },
  subject: { type: "none" },
  alarm: "WARNING · Stock below minimum: linear stapler reload 60 mm (blue) at 7 in the central medical store (minimum 24); tomorrow's Theatre 3 list needs 18",
  steps: [
    { id: "s1", type: "data", agent: "operations", title: "Check the reloads in the central medical store", question: "How many linear stapler reloads 60 mm (blue) are on hand and reserved in the central medical store, in which bin, what is the minimum, the unit cost and the supplier's lead time?", capture: "Reload stock", next: "s2" },
    { id: "s2", type: "call", agent: "operations", contact: "c_hc_store_controller", title: "Reserve the reloads for Theatre 3", goal: "Reserve every 60 mm stapler reload in the central medical store for tomorrow's Theatre 3 bariatric list and confirm how many are still needed.", facts: "Tomorrow from 07:30, Theatre 3: three laparoscopic sleeve gastrectomies, about 6 reloads each (18 in all).\nStock: {Reload stock}", outcomes: [{ label: "Reserved", next: "s3" }, { label: "Some already issued", next: "s3" }], capture: ["Reservation", "Reloads still needed"], noAnswer: "s3", behaviour: "Reserve the 7 reloads in bin CMS-B2-14 against tomorrow's list (reservation RSV-26-2207); 4 of them were already set aside for Theatre 3. 11 are still needed." },
    { id: "s3", type: "partner", agent: "operations", partner: "hmc-supply-chain", title: "Ask HMC's agent for a loan of reloads", message: "Al Thuraya Medical Centre needs 12 linear stapler reloads 60 mm (blue) for tomorrow's 07:30 bariatric list; our order from the distributor takes 5 days. Can HMC's central stores lend 12 under the mutual-aid arrangement, when can our driver collect them, and on what return terms?", capture: "HMC reply", next: "s4" },
    { id: "s4", type: "task", agent: "transport", title: "Collect the reloads from HMC", detail: "Karim sends the hospital's driver to HMC's central stores with the loan reference ({HMC reply}) and the request on letterhead; the reloads go to the central medical store and are reserved for Theatre 3 by 19:00.", next: "s5" },
    { id: "s5", type: "approval", agent: "finance", title: "Approve the purchase order for 48 reloads", op: "po.approve", amount: 55200, signOff: true, detail: "48 linear stapler reloads 60 mm (blue) from Gulf MedSupply Trading at the contract price of QAR 1,150 each: restores the minimum of 24, returns HMC's 12 like for like and covers next week's lists.", next: "s6", otherwise: "s10" },
    { id: "s6", type: "email", agent: "finance", to: "c_hc_supplier_rep", subject: "Purchase order: 48 × linear stapler reload 60 mm (blue)", message: "Dear {recipient},\n\nPlease supply 48 linear stapler reloads 60 mm (blue) to the central medical store of Al Thuraya Medical Centre at the contract price of QAR 1,150 each. Twelve of them return a loan from Hamad Medical Corporation, so please confirm the earliest delivery date and the lot numbers.\n\n{agent}, Revenue Cycle & Finance", next: "s7" },
    { id: "s7", type: "whatsapp", agent: "operations", to: "c_hc_theatre_lead", message: "Theatre 3 tomorrow: stapler reloads covered. Reserved in the central medical store: {Reservation}; 12 more on loan from HMC, in the store by 19:00 ({HMC reply}). Reorder of 48 approved. - {agent}", next: "s8" },
    { id: "s8", type: "d365", agent: "operations", title: "Consumable shortage: stapler reload 60 mm (blue) for Theatre 3", detail: "Stock: {Reload stock}\nReserved: {Reservation} · still needed: {Reloads still needed}\nHMC loan: {HMC reply}\nPO for 48 approved and sent to Gulf MedSupply Trading.", next: "s9" },
    { id: "s9", type: "end", status: "completed", summary: "Theatre 3 covered · {Reservation} · HMC loan · 48 reordered" },
    { id: "s10", type: "end", status: "needs_attention", summary: "Purchase order not approved: the supply chain manager decides" },
  ],
});

const scrubNurseGap = process({
  name: "Scrub nurse gap on a busy theatre list: a licensed bank nurse by tonight",
  group: "Nursing workforce",
  description: "A scrub nurse for tomorrow's Theatre 3 bariatric list calls in sick. Hana checks the bank pool for a nurse with a valid QCHP licence and the competencies, confirms the need with the theatre nurse in charge, offers the shift within the fatigue rules, a person approves the bank premium and the roster is updated.",
  leadAgent: "hr",
  trigger: { type: "manual" },
  subject: { type: "none" },
  steps: [
    { id: "s1", type: "task", agent: "hr", title: "Find a licensed, competent bank nurse", detail: "Theatre 3's second scrub nurse for tomorrow 07:00-19:30 called in sick. Safe staffing needs two scrub nurses and a circulating nurse for laparoscopic bariatric cases. Two bank theatre nurses hold a valid QCHP licence and laparoscopic competency; one worked last night, so under the fatigue rules only the other can be offered the shift.", next: "s2" },
    { id: "s2", type: "call", agent: "hr", contact: "c_hc_theatre_lead", title: "Confirm the gap and what the cover needs", goal: "Confirm with the theatre nurse in charge the gap on tomorrow's Theatre 3 list and what the replacement scrub nurse must have.", facts: "Tomorrow 07:00-19:30, Theatre 3: three laparoscopic sleeve gastrectomies.\nThe second scrub nurse is off sick.\nBank pool: one theatre nurse available with a valid QCHP licence and laparoscopic competency.", outcomes: [{ label: "Bank nurse acceptable", next: "s3" }, { label: "Move a case instead", next: "s9" }], capture: ["Requirements"], noAnswer: "s3", behaviour: "Confirm the gap: you need a scrub nurse with laparoscopic stapling experience from 07:00, and a bank nurse who has worked in Theatre 3 before is fine." },
    { id: "s3", type: "call", agent: "hr", contact: "c_hc_bank_nurse", title: "Offer the shift to the bank nurse", goal: "Offer tomorrow's 07:00-19:30 scrub nurse shift in Theatre 3 to the bank theatre nurse and confirm she can take it.", facts: "Tomorrow 07:00-19:30, Theatre 3, bariatric list (three laparoscopic sleeve gastrectomies).\nWhat the list needs: {Requirements}\nBank rate with the next-day premium: QAR 1,850 for the shift.", outcomes: [{ label: "Accepts", next: "s4" }, { label: "Declines", next: "s9" }], capture: ["Nurse confirmed", "Arrival time"], noAnswer: "s9", behaviour: "Accept: your last shift was three days ago, your QCHP licence is valid until March 2027, and you will be at the theatre changing rooms at 06:40." },
    { id: "s4", type: "approval", agent: "finance", title: "Approve the bank premium for the shift", op: "rate.change", amount: 1850, signOff: true, detail: "Next-day bank shift for a theatre scrub nurse at the premium rate (QAR 1,850 instead of QAR 1,300), to keep tomorrow's three bariatric cases on the list.", next: "s5", otherwise: "s9" },
    { id: "s5", type: "whatsapp", agent: "hr", to: "c_hc_bank_nurse", message: "Thank you: you are booked as scrub nurse in Theatre 3 tomorrow, 07:00-19:30 (bariatric list). Please be at the theatre changing rooms at {Arrival time} with your staff badge; the nurse in charge briefs the team at 07:00. - {agent}, Nurse Staffing", next: "s6" },
    { id: "s6", type: "sms", agent: "hr", to: "c_hc_theatre_lead", message: "Theatre 3 tomorrow: scrub nurse gap filled ({Nurse confirmed}, arriving {Arrival time}). QCHP licence and laparoscopic competency checked. - {agent}", next: "s7" },
    { id: "s7", type: "d365", agent: "hr", title: "Roster change: Theatre 3 scrub nurse, {Nurse confirmed}", detail: "Gap: second scrub nurse off sick for tomorrow's bariatric list.\nWhat the list needs: {Requirements}\nBank nurse: {Nurse confirmed} · arrives {Arrival time} · licence, competency and rest checked · premium rate approved.", next: "s8" },
    { id: "s8", type: "end", status: "completed", summary: "{Nurse confirmed} covers Theatre 3 tomorrow" },
    { id: "s9", type: "end", status: "needs_attention", summary: "No bank nurse: the theatre manager decides whether to move a case" },
  ],
});

const processes = [mriHelium, vaccineFridge, theatreConsumable, scrubNurseGap];

const records = [
  { id: "accounts", label: "Payers", icon: "shield", entity: "account", columns: [["name", "Payer"], ["kind", "Type"], ["patients", "Patients this month", "int"], ["value", "Monthly value", "qar"], ["approvalHours", "Avg. pre-approval (h)", "num1"], ["status", "Status", "badge"]], rows: [
    { id: "AC-1001", name: "Crescent Health Insurance", kind: "Insurer", patients: 5120, value: 9.8e6, approvalHours: 9.5, status: "Active", contract: "Direct billing · 30-day settlement", manager: "Fatima Al-Obaidli" },
    { id: "AC-1002", name: "Pearl Gulf Takaful", kind: "Insurer (takaful)", patients: 3840, value: 7.2e6, approvalHours: 7.8, status: "Active", contract: "Direct billing · 30-day settlement", manager: "Fatima Al-Obaidli" },
    { id: "AC-1003", name: "Lusail Medical Assurance", kind: "Insurer", patients: 2960, value: 5.6e6, approvalHours: 14.2, status: "Active", contract: "Direct billing · 45-day settlement", manager: "Arun Pillai" },
    { id: "AC-1004", name: "Gulf Horizon Health", kind: "International insurer (through a TPA)", patients: 1180, value: 4.1e6, approvalHours: 26.5, status: "Slow pre-approvals", contract: "TPA billing · 60-day settlement", manager: "Arun Pillai" },
    { id: "AC-1005", name: "Oryx Mutual Health", kind: "Insurer", patients: 1050, value: 1.9e6, approvalHours: 11, status: "Active", contract: "Direct billing · 30-day settlement", manager: "Arun Pillai" },
    { id: "AC-1006", name: "Al Waab Contracting", kind: "Corporate health plan", patients: 920, value: 2.3e6, approvalHours: 4, status: "Active", contract: "Staff plan · monthly invoice", manager: "Fatima Al-Obaidli" },
    { id: "AC-1007", name: "Doha Hospitality Group", kind: "Corporate health plan", patients: 610, value: 1.6e6, approvalHours: 5.5, status: "Renewal due", contract: "Staff plan · renews 31 December", manager: "Fatima Al-Obaidli" },
    { id: "AC-1008", name: "Self-pay and packages", kind: "Self-pay", patients: 2240, value: 6.4e6, approvalHours: 0, status: "Active", contract: "Estimate before the visit · maternity and check-up packages", manager: "Patient Services" },
  ] },
  { id: "clinics", label: "Clinics", icon: "building", entity: "msemr_location", columns: [["name", "Clinic"], ["department", "Department"], ["waiting", "Waiting now", "int"], ["avgWait", "Average wait (min)", "int"], ["utilisation", "Utilisation", "pct"], ["status", "Status", "badge"]], rows: [
    { id: "CL-01", name: "Emergency Department", department: "Emergency", waiting: 23, avgWait: 34, utilisation: 0.91, status: "Busy", hours: "24/7" },
    { id: "CL-02", name: "Orthopaedics", department: "Outpatients", waiting: 11, avgWait: 22, utilisation: 0.88, status: "On time", hours: "08:00-20:00" },
    { id: "CL-03", name: "Family Medicine", department: "Outpatients", waiting: 9, avgWait: 18, utilisation: 0.84, status: "Vaccines on replacement stock", hours: "07:00-22:00" },
    { id: "CL-04", name: "Paediatrics", department: "Outpatients", waiting: 7, avgWait: 15, utilisation: 0.79, status: "On time", hours: "08:00-22:00" },
    { id: "CL-05", name: "Cardiology", department: "Outpatients", waiting: 5, avgWait: 12, utilisation: 0.82, status: "On time", hours: "08:00-18:00" },
    { id: "CL-06", name: "Obstetrics & Gynaecology", department: "Outpatients", waiting: 8, avgWait: 19, utilisation: 0.86, status: "On time", hours: "08:00-20:00" },
    { id: "CL-07", name: "Imaging (MRI and CT)", department: "Radiology & Imaging", waiting: 4, avgWait: 27, utilisation: 0.62, status: "MRI-1 down", hours: "07:00-23:00" },
    { id: "CL-08", name: "Day Surgery Unit", department: "Perioperative Services", waiting: 3, avgWait: 25, utilisation: 0.9, status: "On time", hours: "06:30-20:00" },
  ] },
  { id: "appointments", label: "Appointments", icon: "clock", entity: "msemr_appointmentemr", columns: [["id", "Appointment"], ["service", "Clinic or list"], ["patient", "Patient"], ["time", "Time"], ["clinician", "Clinician"], ["status", "Status", "badge"]], rows: [
    { id: "AP-26-48211", service: "Imaging · MRI-1 · knee (3 T)", patient: "MRN 448213 · S. K.", time: "today 09:00", clinician: "Dr. Lina Saab (radiologist)", status: "Moving to MRI-2", payer: "Crescent Health Insurance" },
    { id: "AP-26-48214", service: "Imaging · MRI-1 · brain with contrast (3 T)", patient: "MRN 450771 · A. M.", time: "today 10:30", clinician: "Dr. Lina Saab (radiologist)", status: "Waits for MRI-1 (needs 3 T)", payer: "Gulf Horizon Health" },
    { id: "AP-26-48219", service: "Imaging · MRI-1 · lumbar spine (inpatient, Ward 4B)", patient: "MRN 447102 · R. D.", time: "today 11:15", clinician: "Dr. Lina Saab (radiologist)", status: "Moved to MRI-2 at 13:00", payer: "Pearl Gulf Takaful" },
    { id: "AP-26-48302", service: "Family Medicine · influenza vaccination session", patient: "18 patients booked", time: "today 14:00-17:00", clinician: "Nurse-led · Grace Mathew", status: "Running on replacement doses", payer: "Several" },
    { id: "AP-26-48355", service: "Main Theatres · Theatre 3 · laparoscopic sleeve gastrectomy (1 of 3)", patient: "MRN 439876 · K. A.", time: "tomorrow 07:30", clinician: "Dr. Tarek Aziz (bariatric surgeon)", status: "At risk: scrub nurse, stapler reloads", payer: "Crescent Health Insurance" },
    { id: "AP-26-48356", service: "Main Theatres · Theatre 3 · laparoscopic sleeve gastrectomy (2 of 3)", patient: "MRN 441203 · F. R.", time: "tomorrow 10:00", clinician: "Dr. Tarek Aziz (bariatric surgeon)", status: "At risk: scrub nurse, stapler reloads", payer: "Self-pay and packages" },
    { id: "AP-26-48357", service: "Main Theatres · Theatre 3 · laparoscopic sleeve gastrectomy (3 of 3)", patient: "MRN 442518 · H. S.", time: "tomorrow 12:30", clinician: "Dr. Tarek Aziz (bariatric surgeon)", status: "At risk: scrub nurse, stapler reloads", payer: "Lusail Medical Assurance" },
    { id: "AP-26-48390", service: "Orthopaedics · follow-up after MRI", patient: "MRN 446990 · J. P.", time: "tomorrow 10:00", clinician: "Dr. Imran Siddiqui (orthopaedic surgeon)", status: "Confirmed", payer: "Al Waab Contracting" },
  ] },
  { id: "devices", label: "Devices", icon: "activity", entity: "msemr_device", columns: [["name", "Device"], ["location", "Location"], ["health", "Health", "badge"], ["risk", "Failure risk 14 d", "pct"], ["nextPpm", "Next PPM", "date"]], rows: [
    { id: "MRI-1", name: "MRI-1 (3 T)", location: "Imaging", health: "Chiller tripped · helium 71%", risk: 0.92, nextPpm: "2026-12-14", vendor: "Meridian Medical Imaging", serial: "MR3-0457", contract: "FSC-MRI-23-071" },
    { id: "MRI-2", name: "MRI-2 (1.5 T)", location: "Imaging", health: "Healthy · extra lists", risk: 0.05, nextPpm: "2027-01-18", vendor: "Meridian Medical Imaging" },
    { id: "CT-1", name: "CT-1 (128-slice)", location: "Imaging", health: "Healthy", risk: 0.04, nextPpm: "2026-12-03", vendor: "Meridian Medical Imaging" },
    { id: "CT-2", name: "CT-2 (64-slice)", location: "Emergency Department", health: "Healthy", risk: 0.07, nextPpm: "2027-02-09", vendor: "Meridian Medical Imaging" },
    { id: "VF-04", name: "Vaccine fridge VF-04", location: "Family Medicine", health: "Excursion · out of use", risk: 1, nextPpm: "2027-03-01", vendor: "Gulf Cold Chain Equipment" },
    { id: "ST-03", name: "Steriliser ST-03", location: "Sterile Services", health: "Door seal wear", risk: 0.38, nextPpm: "2026-11-20", vendor: "Doha Sterile Solutions" },
    { id: "V-ED-02", name: "Ventilator V-ED-02", location: "Emergency Department", health: "PPM due", risk: 0.12, nextPpm: "2026-11-05", vendor: "Gulf Respiratory Care" },
    { id: "IP-4B-07", name: "Infusion pump IP-4B-07", location: "Ward 4B", health: "Out of use: failed occlusion test", risk: 0.6, nextPpm: "2027-04-10", vendor: "Arabian Infusion Systems" },
  ] },
  { id: "inventory", label: "Inventory", icon: "package", entity: "msdyn_productinventory", columns: [["name", "Item"], ["warehouse", "Store"], ["bin", "Bin"], ["onHand", "On hand", "int"], ["reserved", "Reserved", "int"], ["minimum", "Minimum", "int"], ["unitCost", "Unit cost", "qar"], ["status", "Status", "badge"]], rows: [
    { id: "CS-STAP-60B", name: "Linear stapler reload 60 mm (blue)", warehouse: "Central medical store", bin: "CMS-B2-14", onHand: 7, reserved: 4, minimum: 24, unitCost: 1150, status: "Below minimum", vendor: "Gulf MedSupply Trading", leadTimeDays: 5, neededFor: "Theatre 3 tomorrow: 18" },
    { id: "CS-TROC-12", name: "Laparoscopic trocar 12 mm (single use)", warehouse: "Central medical store", bin: "CMS-B2-09", onHand: 64, reserved: 9, minimum: 40, unitCost: 210, status: "OK", vendor: "Gulf MedSupply Trading", leadTimeDays: 5 },
    { id: "CS-GOWN-L", name: "Sterile surgical gown, large", warehouse: "Central medical store", bin: "CMS-A4-02", onHand: 1850, reserved: 300, minimum: 1200, unitCost: 18, status: "OK", vendor: "Gulf MedSupply Trading", leadTimeDays: 7 },
    { id: "VX-FLU", name: "Influenza vaccine (quadrivalent) 0.5 mL", warehouse: "Central pharmacy vaccine store", bin: "PH-VAC-02", onHand: 820, reserved: 200, minimum: 600, unitCost: 45, status: "OK", vendor: "National immunisation programme supply", leadTimeDays: 7, note: "200 reserved as the Family Medicine clinic's replacement doses" },
    { id: "VX-FLU-Q", name: "Influenza vaccine (quadrivalent) 0.5 mL, quarantined from VF-04", warehouse: "Central pharmacy, fridge VF-05 (quarantine)", bin: "PH-Q-01", onHand: 980, reserved: 0, minimum: 0, unitCost: 45, status: "Quarantined", vendor: "National immunisation programme supply", note: "Waiting for the manufacturer's stability assessment" },
    { id: "BM-MRI-CONT", name: "MRI chiller compressor contactor", warehouse: "Biomedical store", bin: "BM-07-03", onHand: 0, reserved: 0, minimum: 1, unitCost: 1900, status: "Out of stock", vendor: "Meridian Medical Imaging", leadTimeDays: 2, note: "The vendor's engineer brings one" },
    { id: "BM-RELAY-VF", name: "Fridge compressor start relay", warehouse: "Biomedical store", bin: "BM-11-08", onHand: 3, reserved: 1, minimum: 2, unitCost: 140, status: "OK", vendor: "Gulf Cold Chain Equipment", leadTimeDays: 10 },
    { id: "BM-IP-BATT", name: "Infusion pump battery pack", warehouse: "Biomedical store", bin: "BM-04-02", onHand: 12, reserved: 3, minimum: 10, unitCost: 420, status: "OK", vendor: "Arabian Infusion Systems", leadTimeDays: 14 },
    { id: "BM-VENT-EXV", name: "Ventilator expiratory valve", warehouse: "Biomedical store", bin: "BM-05-06", onHand: 3, reserved: 1, minimum: 4, unitCost: 2600, status: "Below minimum", vendor: "Gulf Respiratory Care", leadTimeDays: 21 },
  ] },
];

const board = [
  { title: "Clinics now", icon: "building", meta: "waiting now and average wait · live from the patient administration system", columns: ["Clinic", "Waiting now", "Average wait", "Status"], rows: [["Emergency Department", 23, "34 min", { t: "Busy", tone: "warn" }], ["Orthopaedics", 11, "22 min", { t: "On time", tone: "ok" }], ["Family Medicine", 9, "18 min", { t: "Vaccines on replacement stock", tone: "warn" }], ["Imaging (MRI and CT)", 4, "27 min", { t: "MRI-1 down", tone: "bad" }], ["Paediatrics", 7, "15 min", { t: "On time", tone: "ok" }], ["Cardiology", 5, "12 min", { t: "On time", tone: "ok" }]] },
  { title: "Imaging and critical devices", icon: "activity", meta: "status and the next planned preventive maintenance", columns: ["Device", "Location", "Status", "Next PPM"], rows: [["MRI-1 (3 T)", "Imaging", { t: "Chiller tripped · helium 71%", tone: "bad" }, "Dec 2026"], ["MRI-2 (1.5 T)", "Imaging", { t: "Taking urgent scans", tone: "warn" }, "Jan 2027"], ["CT-1 (128-slice)", "Imaging", { t: "In use", tone: "ok" }, "Dec 2026"], ["CT-2 (64-slice)", "Emergency Department", { t: "In use", tone: "ok" }, "Feb 2027"], ["Ventilators (18)", "ICU and Emergency Department", { t: "1 PPM due", tone: "warn" }, "Nov 2026"], ["Infusion pumps (240)", "Wards", { t: "1 out of use", tone: "warn" }, "Rolling"]] },
  { title: "Cold chain", icon: "thermometer", meta: "medicine and vaccine fridges against 2-8 °C", columns: ["Fridge", "Location", "Temperature", "Status"], rows: [["VF-04 (vaccines)", "Family Medicine", "9.3 °C", { t: "Excursion: stock quarantined", tone: "bad" }], ["VF-05 (backup)", "Central pharmacy", "4.6 °C", { t: "Holding VF-04's doses", tone: "warn" }], ["PH-03 (medicines)", "Central pharmacy", "5.1 °C", { t: "OK", tone: "ok" }], ["BB-01 (blood bank)", "Laboratory", "3.8 °C", { t: "OK", tone: "ok" }], ["WF-4B (ward)", "Ward 4B", "6.2 °C", { t: "Door left open twice", tone: "warn" }]] },
  { title: "Theatres tomorrow", icon: "clipboard", meta: "lists, staffing and consumables, checked the day before", columns: ["Theatre", "List", "Staffing", "Consumables"], rows: [["Theatre 1", "Orthopaedics · 5 cases", { t: "Full", tone: "ok" }, { t: "Ready", tone: "ok" }], ["Theatre 2", "General surgery · 6 cases", { t: "Full", tone: "ok" }, { t: "Ready", tone: "ok" }], ["Theatre 3", "Bariatric · 3 sleeve gastrectomies", { t: "Scrub nurse gap", tone: "bad" }, { t: "Stapler reloads short", tone: "bad" }], ["Theatre 4", "Gynaecology · 4 cases", { t: "Full", tone: "ok" }, { t: "Ready", tone: "ok" }], ["Day Surgery Unit", "Ophthalmology · 9 cases", { t: "Full", tone: "ok" }, { t: "Ready", tone: "ok" }]] },
];

const acronyms = [
  ["EHR", "Electronic health record", "The patient's clinical record; the AI agents never read clinical notes"],
  ["PAS", "Patient administration system", "Registrations, appointments, admissions and discharges"],
  ["PACS", "Picture archiving and communication system", "Stores and shows MRI, CT and X-ray images"],
  ["RIS", "Radiology information system", "Imaging bookings, protocols and reports"],
  ["MRN", "Medical record number", "The patient's number in the hospital's systems"],
  ["QID", "Qatar ID", "Patients bring it with their insurance card"],
  ["MRI", "Magnetic resonance imaging", "Superconducting magnets kept cold by liquid helium"],
  ["Quench", "Sudden loss of a magnet's superconductivity", "The helium boils off: weeks out of use and about QAR 1 million to recover"],
  ["T", "Tesla", "Magnet strength: MRI-1 is 3 T, MRI-2 is 1.5 T"],
  ["CT", "Computed tomography", "X-ray cross-sections; CT-2 serves the emergency department"],
  ["PPM", "Planned preventive maintenance", "Each device's scheduled service, kept as work orders"],
  ["CSSD", "Central sterile services department", "Cleans and sterilises instruments and runs the 12 sterilisers"],
  ["ED", "Emergency department", "Open 24/7; urgent symptoms go there or to 999"],
  ["ICU", "Intensive care unit", "Ventilated patients; visiting by arrangement with the nurse in charge"],
  ["OPD", "Outpatient department", "The clinics; appointments should start within 15 minutes"],
  ["DNA", "Did not attend", "A missed appointment; the slot goes to the waiting list"],
  ["VVM", "Vaccine vial monitor", "A label that changes colour with cumulative heat exposure"],
  ["Cold chain", "Storage of vaccines and medicines at 2-8 °C", "Logged every minute; any excursion is quarantined and reported"],
  ["TPA", "Third-party administrator", "Handles claims and pre-approvals for international insurers"],
  ["Pre-approval", "The insurer's authorisation before a scan or procedure", "Most arrive within 24 hours"],
  ["RN", "Registered nurse", "Licensed before working any shift, bank shifts included"],
  ["Bank staff", "The hospital's pool of flexible staff", "Fills gaps at bank rates within the fatigue rules"],
  ["MoPH", "Ministry of Public Health", "Licenses the hospital; vaccine cold-chain breaches are reported to it"],
  ["HMC", "Hamad Medical Corporation", "Qatar's main public healthcare provider and the hospital's referral partner"],
  ["PHCC", "Primary Health Care Corporation", "Qatar's public health centres; patients can be referred back for routine care"],
  ["QCHP", "Qatar Council for Healthcare Practitioners", "Licenses doctors, nurses and allied health professionals"],
  ["NCSA", "National Cyber Security Agency", "Where cyber incidents affecting clinical systems are reported"],
  ["JCI", "Joint Commission International", "The international accreditation the hospital's policies follow"],
];

const model = {
  scale: "220 beds · 28 outpatient clinics · 6 theatres · 2 MRI · 2 CT · 24/7 emergency",
  headline: [
    { label: "Clinical systems availability", icon: "activity", color: "#0d9488", value: 99.86, decimals: 2, suffix: "%", sub: "30 days · target 99.8%", title: "Minutes the EHR, PACS, the laboratory system and the connected devices were available over all minutes in the last 30 days (planned downtime excluded).", spark: "daily" },
    { label: "Patients seen today", icon: "users", color: "#2563eb", value: 1486, unit: "patients", sub: "Outpatients, emergency and day cases", title: "Patients registered since midnight: outpatient visits, emergency attendances and day-case admissions, from the patient administration system.", meter: { value: 1486, max: 1900, label: "Of today's booked and expected patients" } },
  ],
  rings: [
    { label: "Appointments started on time", icon: "clock", value: 0.874, target: 0.85, sub: "30 days · within 15 min · target 85%", title: "Outpatient appointments started within 15 minutes of the booked time over the last 30 days." },
    { label: "Cold-chain compliance", icon: "thermometer", value: 0.993, target: 0.995, sub: "30 days · 86 fridges · target 99.5%", title: "Fridge-hours inside 2-8 °C over all monitored fridge-hours in the last 30 days, from the wireless temperature probes." },
  ],
  queue: {
    label: "Open tickets",
    title: "Tickets being worked",
    noun: ["ticket", "tickets"],
    prefix: "SR",
    sla: { P1: 1, P2: 8, P3: 48, P4: 168 },
    clock: "response clock",
    items: [
      { priority: "P1", account: "Imaging", title: "MRI-1 chiller tripped: helium level 71% and falling, cold head stopped", cause: "imaging", agent: "operations", age: 0.9 },
      { priority: "P1", account: "Family Medicine", title: "Vaccine fridge VF-04 at 9.3 °C for 41 minutes: doses quarantined", cause: "coldchain", agent: "operations", age: 0.6 },
      { priority: "P2", account: "Main Theatres", title: "Stapler reload 60 mm at 7 (minimum 24): tomorrow's Theatre 3 list needs 18", cause: "supplies", agent: "operations", age: 3.4 },
      { priority: "P2", account: "Main Theatres", title: "Theatre 3's second scrub nurse off sick for tomorrow's bariatric list", cause: "staffing", agent: "hr", age: 2.1 },
      { priority: "P2", account: "Ward 4B", title: "Infusion pump IP-4B-07 failed its occlusion alarm test: out of use", cause: "devices", agent: "operations", age: 6.5 },
      { priority: "P3", account: "Sterile Services", title: "Steriliser ST-03 door seal wear: 2 failed cycles in the last 40", cause: "devices", agent: "operations", age: 18 },
      { priority: "P3", account: "Outpatients", title: "Appointment reminders on WhatsApp delayed by 40 minutes", cause: "systems", agent: "it", age: 9 },
      { priority: "P3", account: "Gulf Horizon Health", title: "23 MRI pre-approvals waiting more than 24 hours", cause: "patient", agent: "finance", age: 26 },
      { priority: "P4", account: "Emergency Department", title: "Ventilator V-ED-02 preventive maintenance due this week", cause: "devices", agent: "operations", age: 70, clock: false },
      { priority: "P4", account: "Orthopaedics", title: "Complaint: a two-hour wait at the orthopaedic clinic on Sunday", cause: "patient", agent: "concierge", age: 40, clock: false },
    ],
  },
  causes: {
    title: "Why tickets are raised",
    meta: "tickets by cause · 90 days · and the largest payers",
    items: [
      { key: "devices", label: "Medical devices and sterilisers", share: 24, color: "#e11d48" },
      { key: "patient", label: "Patient services and insurance", share: 17, color: "#f97316" },
      { key: "imaging", label: "Imaging equipment (MRI, CT)", share: 15, color: "#8b5cf6" },
      { key: "supplies", label: "Consumables and stock", share: 14, color: "#2563eb" },
      { key: "coldchain", label: "Fridges and the cold chain", share: 11, color: "#06b6d4" },
      { key: "systems", label: "Clinical systems (EHR, PACS)", share: 10, color: "#f5b301" },
      { key: "staffing", label: "Nurse staffing gaps", share: 9, color: "#94a3b8" },
    ],
  },
  accounts: {
    title: "Largest payers · monthly",
    items: [
      { name: "Crescent Health Insurance", value: 9.8e6 },
      { name: "Pearl Gulf Takaful", value: 7.2e6 },
      { name: "Self-pay and packages", value: 6.4e6 },
      { name: "Lusail Medical Assurance", value: 5.6e6 },
      { name: "Gulf Horizon Health", value: 4.1e6 },
      { name: "Al Waab Contracting", value: 2.3e6 },
    ],
  },
  revenue: { title: "Revenue · 12 months", bar: "Patient revenue, insured and self-pay (QAR)", line: "Insurance claims denied", base: 4.6e7, trend: 0.007, season: 0.06, lineBase: 8.5e5 },
  pipeline: { label: "Patients in flow", title: "Patient flow today", meta: "booked to completed · outpatients, imaging and day surgery", unit: "patients", stages: [["Booked", 612], ["Arrived", 148], ["Waiting", 64], ["With clinician", 92], ["In diagnostics", 37], ["Awaiting discharge", 18], ["Completed", 1120]], atRisk: 14, valueQar: 2.9e6 },
  daily: { title: "Tickets & clinical systems availability · last 30 days", bars: "tickets", base: 14, line: { label: "Clinical systems availability", unit: "%", base: 99.87, floor: 99.1, ceil: 99.99, decimals: 2, dip: 0.3 } },
  hourly: { title: "Device alarms & patient arrivals · last 24 hours", bars: { label: "Device and cold-chain alarms", base: 5 }, line: { label: "Patient arrivals", unit: "patients/h", base: 62, amp: 0.7, decimals: 0 }, event: { label: "MRI-1 chiller trip and helium alarm", hoursAgo: 1, bars: 12, line: 1 } },
  incident: { id: "INC-26-0711", title: "MRI-1 out of use: chiller tripped, helium 71% and falling", detail: "14 MRI patients to move today · biomedical engineer in the plant room · vendor engineer and helium top-up booked · MRI-2 takes the urgent scans", hoursAgo: 0.9 },
  iot: { name: "Connected devices", value: 6850, unit: "devices live", meaning: "Infusion pumps, monitors, fridge probes, MRI and CT telemetry, medical gas pressure", detail: "220 beds · 86 fridges · 12 sterilisers · 2 MRI · 2 CT" },
  twin: { name: "3D Digital Twin", value: 9, unit: "floors in 3D", meaning: "Wards, theatres, imaging and the plant rooms, live", detail: "Device telemetry, tickets and agents on the model" },
  case: {
    serves: [["Clinical engineering:", "every device, imaging and cold-chain alarm on its response clock, 24/7."], ["Patient access:", "patients moved and told before they travel when a clinic or scanner is down."], ["Pharmacy and stores:", "vaccines quarantined by the book; consumables checked, borrowed and reordered."], ["Nursing:", "theatre and ward gaps filled from the bank with licensed, competent, rested nurses."], ["Quality:", "excursions and incidents logged and reported to MoPH with the evidence."]],
    pain: [["An MRI quench costs about QAR 1 million", "and weeks without the scanner when a chiller alarm is missed at night."], ["A warm vaccine fridge", "means hundreds of doses lost and patients recalled when it is found late."], ["A missing consumable cancels a theatre list,", "found at 07:00 by the scrub nurse."], ["Rosters fixed by phone at 05:00,", "against the licence and fatigue rules."], ["Patients told late,", "after they have driven to the hospital."]],
    success: [["Systems availability:", "99.86% over 30 days, against 99.8%."], ["Appointments on time:", "87.4% started within 15 minutes, against 85%."], ["Cold chain:", "99.3% of fridge-hours in range; excursions handled in minutes."], ["Response:", "instant, 24/7: the runbook starts with the alarm."], ["Theatre lists:", "consumables and staff checked the day before."], ["Staff time:", "nurses and engineers back on patient care."]],
  },
  impact: "device alarms, cold-chain excursions, theatre lists and conversations",
  ask: { placeholder: "Ask about clinics, appointments, devices, stock, payers or tickets…", questions: ["Which tickets are closest to breaching their response clock?", "Which devices have preventive maintenance due this month?", "How many 60 mm stapler reloads are in the central medical store, and how many are reserved?", "Which clinics have the longest wait right now?", "Which of today's and tomorrow's appointments are at risk, and why?", "Which vaccines and consumables are below their minimum stock?"] },
  board,
  records,
  acronyms,
};

export default { model, contacts, processes, partners, alarms };

